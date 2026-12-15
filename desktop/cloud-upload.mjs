// Uploads one local file to cloud storage: ask the server for an upload link,
// send the file to storage, then have the server confirm it. Network hiccups
// are retried quietly, an unfinished upload is always released so it does not
// block later uploads, and errors carry wording the user can act on.

import { isChromiumNetworkError } from './media-download.mjs';

export const uploadFailedMessage = '素材上传失败，请检查网络后重试';
export const uploadBusyMessage = '素材上传较慢，请稍后再试';
export const uploadProcessingMessage = '素材仍在处理中，请稍后重试';

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class UploadError extends Error {
  constructor(message, { retryable = false, detail = '' } = {}) {
    super(message);
    this.name = 'UploadError';
    this.retryable = retryable;
    this.detail = detail;
  }
}

// Runs at most `limit` tasks at once; the rest wait in order.
export function createConcurrencyLimit(limit) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= limit || !waiting.length) return;
    active += 1;
    const { task, resolve, reject } = waiting.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => { active -= 1; next(); });
  };
  return task => new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); next(); });
}

async function readError(response) {
  const detail = await response.json().catch(() => null);
  return String(detail?.error || '').slice(0, 300);
}

async function send(run, step) {
  try { return await run(); }
  catch (error) {
    if (error instanceof UploadError) throw error;
    throw new UploadError(uploadFailedMessage, { retryable:true, detail:`${step}: ${error?.message || error}` });
  }
}

// How long to wait before asking again: the server's Retry-After when given,
// otherwise a growing pause.
export function uploadWaitMs(response, wait, fallbackMs = [2000, 5000, 10000, 20000]) {
  const seconds = Number(response.headers?.get?.('Retry-After'));
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(60, seconds) * 1000;
  return fallbackMs[Math.min(wait, fallbackMs.length - 1)];
}

async function initUpload({ request, payload, sleep, log, waitBudgetMs }) {
  let waited = 0;
  for (let wait = 0; ; wait += 1) {
    const response = await send(() => request('/api/files/uploads/init', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:payload }), 'init');
    if (response.ok) return response.json();
    const message = await readError(response);
    if (response.status === 429) {
      // Earlier uploads are still finishing or the per-minute allowance is used
      // up; both clear by themselves, so wait instead of failing.
      const delay = uploadWaitMs(response, wait);
      if (waited + delay > waitBudgetMs) throw new UploadError(uploadBusyMessage, { detail:`init 429 after ${waited}ms: ${message}` });
      log('upload slot busy', { status:429, wait:delay });
      await sleep(delay);
      waited += delay;
      continue;
    }
    // Size, type and sign-in problems come back with wording meant for the user.
    if (response.status >= 400 && response.status < 500 && message) throw new UploadError(message, { detail:`init ${response.status}` });
    throw new UploadError(uploadFailedMessage, { retryable:response.status >= 500, detail:`init ${response.status}: ${message}` });
  }
}

async function confirmUpload({ request, uploadId, sleep }) {
  const id = encodeURIComponent(uploadId);
  const response = await send(() => request(`/api/files/uploads/${id}/complete`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:'{}' }), 'complete');
  if (!response.ok) {
    const message = await readError(response);
    if (response.status === 410 || response.status >= 500) throw new UploadError(uploadFailedMessage, { retryable:true, detail:`complete ${response.status}: ${message}` });
    throw new UploadError(message || uploadFailedMessage, { detail:`complete ${response.status}` });
  }
  let result = await response.json();
  if (response.status !== 202 && result.status !== 'verifying') return result;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await sleep(Math.min(1500, 300 * (attempt + 1)));
    const status = await send(() => request(`/api/files/uploads/${id}`), 'status');
    if (!status.ok) {
      await status.body?.cancel().catch(() => {});
      throw new UploadError(uploadProcessingMessage, { detail:`status ${status.status}` });
    }
    result = await status.json();
    if (result.status === 'completed' && result.asset) return result.asset;
    if (result.status === 'failed') throw new UploadError('文件验证失败，请重新选择文件', { detail:'status failed' });
    if (result.status === 'expired') throw new UploadError(uploadFailedMessage, { retryable:true, detail:'status expired' });
  }
  throw new UploadError(uploadProcessingMessage, { detail:'still verifying' });
}

async function releaseUpload(request, uploadId, log) {
  try {
    const response = await request(`/api/files/uploads/${encodeURIComponent(uploadId)}/cancel`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:'{}' });
    await response.body?.cancel().catch(() => {});
  } catch (error) { log('upload release failed', { uploadId, message:error?.message }); }
}

/**
 * @param {object} options
 * @param {string} options.payload JSON body for the upload request (name, mimeType, size, sha256).
 * @param {Blob} options.body File contents; read again on each attempt.
 * @param {(pathname: string, init?: object) => Promise<Response>} options.request Signed-in server request.
 * @param {(url: string, init: object) => Promise<Response>} options.put Sends the file to storage.
 * @param {(url: string, init: object) => Promise<Response>} [options.putFallback] Second network stack,
 *   tried once when `put` fails inside Chromium's network layer (HTTP/2 resets and the like).
 * @param {() => void} [options.checkActive] Throws when the result is no longer wanted.
 * @returns {Promise<{ asset: object, reused: boolean }>}
 */
export async function uploadToCloud({
  payload, body, request, put, putFallback,
  checkActive = () => {}, sleep = defaultSleep, log = () => {},
  // Spans about half a minute so a short network drop is ridden out quietly.
  retryDelaysMs = [1500, 4000, 10000, 20000], waitBudgetMs = 180_000,
}) {
  for (let attempt = 0; ; attempt += 1) {
    let uploadId = '';
    let confirmed = false;
    try {
      const intent = await initUpload({ request, payload, sleep, log, waitBudgetMs });
      checkActive();
      if (intent.mode === 'reuse' && intent.asset) return { asset:intent.asset, reused:true };
      if (String(intent.method || '').toUpperCase() !== 'PUT' || !intent.uploadUrl || !intent.uploadId) {
        throw new UploadError(uploadFailedMessage, { detail:'invalid upload response' });
      }
      uploadId = intent.uploadId;
      const init = { method:'PUT', headers:intent.headers || {}, body };
      const stored = await send(async () => {
        try { return await put(intent.uploadUrl, init); }
        catch (error) {
          if (!putFallback || !isChromiumNetworkError(error)) throw error;
          log('upload switching network stack', { message:error?.message });
          return putFallback(intent.uploadUrl, init);
        }
      }, 'put');
      await stored.body?.cancel().catch(() => {});
      if (!stored.ok) throw new UploadError(uploadFailedMessage, { retryable:true, detail:`put ${stored.status}` });
      checkActive();
      const asset = await confirmUpload({ request, uploadId, sleep });
      confirmed = true;
      if (!asset?.id) throw new UploadError(uploadFailedMessage, { detail:'missing asset' });
      return { asset, reused:false };
    } catch (error) {
      if (uploadId && !confirmed) await releaseUpload(request, uploadId, log);
      if (!(error instanceof UploadError)) throw error;
      log('upload attempt failed', { attempt:attempt + 1, retryable:error.retryable, detail:error.detail });
      if (!error.retryable || attempt >= retryDelaysMs.length) throw error;
      await sleep(retryDelaysMs[attempt]);
      checkActive();
    }
  }
}
