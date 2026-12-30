import { fetchRemoteMedia, sniffMediaType } from '../lib/remote-media.mjs';
import { SEEDREAM_55_DIW_MAX_REFERENCES, SEEDREAM_55_DIW_UPSTREAM_MODEL, SEEDREAM_55_MODEL_ID, seedream55DiwOutput } from '../lib/seedream.mjs';
import { isPreconnectFailure, transportErrorCodes, transportErrorDiagnostics } from './transport.mjs';

const EXTENSIONS = Object.freeze({ 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp' });
const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;

/**
 * DIW draws Seedream 5.5 synchronously: one POST returns the finished image URL
 * after about 90 seconds. Edits take the reference pictures as uploaded files,
 * not links, so they are fetched here first.
 */
export function createDiwImageProvider({
  baseUrl,
  apiKey,
  fetchJson,
  trackProviderSubmission,
  sleep,
  imageSubmitTimeoutMs = 360_000,
  upstreamRequestErrorDetail,
  fetchReference = fetchRemoteMedia,
} = {}) {
  for (const [name, dependency] of Object.entries({ fetchJson, trackProviderSubmission, sleep, upstreamRequestErrorDetail })) {
    if (typeof dependency !== 'function') throw new TypeError(`DIW 图片适配器缺少 ${name} 依赖`);
  }
  const apiBase = String(baseUrl || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  const authorization = () => `Bearer ${String(apiKey || '').trim()}`;

  async function referenceFile(url, index) {
    try {
      const { buffer } = await fetchReference(url, { maxBytes:MAX_REFERENCE_BYTES, timeoutMs:60_000 });
      const type = sniffMediaType(buffer);
      if (!EXTENSIONS[type]) throw new Error('图片格式无法识别');
      return new File([buffer], `reference-${index + 1}.${EXTENSIONS[type]}`, { type });
    } catch (error) {
      // Nothing was submitted, and the other channels read the link themselves.
      throw Object.assign(new Error(`参考图片准备失败：${error.message}`, { cause:error }), { provider:'diw', upstreamTerminal:true, referenceFetchFailed:true });
    }
  }

  async function createImage(task, refs = []) {
    const output = (task.modelId || task.model) === SEEDREAM_55_MODEL_ID ? seedream55DiwOutput(task.size || '1:1', task.quality) : null;
    if (!output) throw Object.assign(new Error('Seedream 5.5 不支持该画面比例或清晰度'), { provider:'diw', upstreamTerminal:true });
    const upstreamModel = task.imageUpstreamModelId || SEEDREAM_55_DIW_UPSTREAM_MODEL;
    const fields = { model:upstreamModel, prompt:task.prompt, n:1, aspect_ratio:output.aspectRatio, resolution:output.resolution, response_format:'url' };
    let request;
    if (refs.length) {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
      const files = await Promise.all(refs.slice(0, SEEDREAM_55_DIW_MAX_REFERENCES).map(referenceFile));
      for (const file of files) form.append('image', file);
      request = { endpoint:`${apiBase}/v1/images/edits`, headers:{}, body:form };
    } else request = { endpoint:`${apiBase}/v1/images/generations`, headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(fields) };

    return trackProviderSubmission((async () => {
      const startedAt = Date.now();
      const signal = AbortSignal.timeout(imageSubmitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        const requestStartedAt = Date.now();
        try {
          created = await fetchJson(request.endpoint, { method:'POST', headers:{ Authorization:authorization(), ...request.headers }, body:request.body, signal });
          break;
        } catch (error) {
          const safeToRetry = isPreconnectFailure(error);
          const phase = error.requestPhase || (safeToRetry ? 'connect' : 'request');
          const diagnostics = {
            elapsedMs:Date.now() - startedAt, requestElapsedMs:Date.now() - requestStartedAt,
            timeoutMs:imageSubmitTimeoutMs, deadlineAborted:signal.aborted,
            ...(signal.aborted ? { abortReason:signal.reason?.name || 'AbortError' } : {}),
            ...transportErrorDiagnostics(error),
          };
          task.submissionAttempts = [...(task.submissionAttempts || []), {
            generationAttempt:(Number(task.generationRetryCount) || 0) + 1,
            attempt, upstreamModel, at:new Date().toISOString(), phase, codes:transportErrorCodes(error), safeToRetry, ...diagnostics,
          }].slice(-20);
          console.error('[image] DIW submission failure', {
            generationId:task.id, model:SEEDREAM_55_MODEL_ID, upstreamModel, attempt, phase, safeToRetry, ...diagnostics,
            detail:upstreamRequestErrorDetail(error),
          });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          // The image may still be generated after a lost response. Never replay it.
          if (!safeToRetry && (!error.upstreamStatus || [408, 409, 425].includes(error.upstreamStatus))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider:'diw', submissionUncertain:true });
          }
          // Never reached the channel, so another one can take the job.
          throw safeToRetry ? Object.assign(error, { provider:'diw', upstreamTerminal:true }) : error;
        }
      }
      const url = created?.data?.[0]?.url;
      if (!url) throw Object.assign(new Error('Seedream 5.5 没有返回图片地址'), { provider:'diw', submissionUncertain:true });
      // The address can come back relative to the channel's own site. It needs no key.
      return { provider:'diw', taskId:'', url:new URL(url, `${apiBase}/`).toString() };
    })());
  }

  return { createImage };
}
