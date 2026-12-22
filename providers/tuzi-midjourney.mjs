import { isPreconnectFailure, transportErrorCodes } from './transport.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { midjourneyPrompt } from './midjourney-prompt.mjs';

// Relax costs a fraction of the other modes here and draws as fast as they do.
const MODE = 'relax';
// 1: accepted; 21: the task already exists; 22: accepted and queued.
const ACCEPTED_CODES = new Set([1, 21, 22]);
// The account's queue is full; the job was not accepted.
const QUEUE_FULL_CODE = 23;

// Tuzi drops words it does not like without saying so. Listing them in the log
// explains a picture that ignores part of its description.
function removedWords(before, after) {
  const words = text => String(text || '').split(/\s+/).filter(word => word && !/^https?:\/\//i.test(word));
  const left = new Map();
  for (const word of words(after)) left.set(word, (left.get(word) || 0) + 1);
  return words(before).filter(word => {
    const count = left.get(word) || 0;
    if (count) left.set(word, count - 1);
    return !count;
  });
}

/**
 * Midjourney through Tuzi: imagine creates one job of four images, fetch reads
 * it back. imageUrl is the grid; imageUrls[] holds the four single pictures in
 * grid order (top left, top right, bottom left, bottom right).
 */
export function createTuziMidjourneyProvider({
  baseUrl,
  apiKey,
  fetchJson,
  trackProviderSubmission,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  imageMaxPollDurationMs,
  submitTimeoutMs = 180_000,
  pollIntervalMs = 6_000,
  upstreamRequestErrorDetail,
  errorMessage,
} = {}) {
  for (const [name, dependency] of Object.entries({ fetchJson, trackProviderSubmission, sleep, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, upstreamRequestErrorDetail, errorMessage })) {
    if (typeof dependency !== 'function') throw new TypeError(`Tuzi Midjourney 适配器缺少 ${name} 依赖`);
  }
  const root = `${String(baseUrl || '').replace(/\/+$/, '')}/${MODE}/mj`;
  const authorization = `Bearer ${String(apiKey || '').trim()}`;
  const terminal = (message, extra = {}) => Object.assign(new Error(message), { provider:'tuzi', upstreamTerminal:true, ...extra });

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false } = {}) {
    const remaining = () => videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs);
    let consecutiveErrors = 0;
    let firstRequest = true;
    for (;;) {
      let remainingMs = remaining();
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw videoPollTimeoutError('图片', taskId);
      if (!(firstRequest && immediate)) {
        await sleep(Math.min(pollIntervalMs, Math.max(1, remainingMs)));
        remainingMs = remaining();
      }
      firstRequest = false;
      let state;
      try {
        state = await fetchJson(`${root}/task/${encodeURIComponent(taskId)}/fetch`, {
          headers:{ Authorization:authorization },
          signal:remainingMs > 0
            ? videoPollRequestSignal('图片', taskId, pollStartedAt, imageMaxPollDurationMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) throw Object.assign(error, { provider:'tuzi', providerTaskId:taskId, upstreamTerminal:true });
        if (remaining() <= 0) throw videoPollTimeoutError('图片', taskId);
        consecutiveErrors += 1;
        const detail = upstreamRequestErrorDetail(error);
        await hooks.onPollError?.({ consecutiveErrors, detail });
        console.error('[image] Tuzi Midjourney poll transport failure; task remains active', { taskId, consecutiveErrors, detail });
        if (pollOnce) return { pending:true, provider:'tuzi', taskId };
        continue;
      }
      // The status stays empty while the job waits; only these two are final.
      const status = String(state?.status || '').trim().toUpperCase();
      if (status === 'SUCCESS') {
        const removed = removedWords(state.prompt, state.properties?.finalPrompt || state.promptEn || state.prompt);
        if (removed.length) console.warn('[image] Tuzi Midjourney removed words from the prompt', { taskId, removed:removed.slice(0, 20) });
        const urls = (Array.isArray(state.imageUrls) ? state.imageUrls : []).map(item => item?.url || item).filter(item => typeof item === 'string' && /^https?:\/\//.test(item));
        // A draft job returns 24 single images and no grid; the first four are kept.
        if (!state.imageUrl) throw terminal('图片任务已完成，但没有返回结果地址', { providerTaskId:taskId });
        return { provider:'tuzi', taskId, url:state.imageUrl, ...(urls.length >= 4 ? { urls:urls.slice(0, 4) } : {}) };
      }
      if (status === 'FAILURE') {
        const failure = terminal(errorMessage(state.failReason || state.description, '图片生成失败'), { providerTaskId:taskId });
        // A job that ran out of time upstream is drawn again only once.
        if (/time(?:d )?\s?out/i.test(failure.message)) failure.pollTimedOut = true;
        throw failure;
      }
      await hooks.onProgress?.({ progress:Number.parseInt(state?.progress, 10) || 0 });
      if (pollOnce) {
        if (remaining() <= 0) throw videoPollTimeoutError('图片', taskId);
        return { pending:true, provider:'tuzi', taskId };
      }
    }
  }

  async function createImage(task, refs = [], hooks = {}) {
    if (!midjourneyModel(task.modelId || task.model)) throw terminal('当前图片模型暂不可用');
    const body = JSON.stringify({ prompt:midjourneyPrompt(task, refs, { styleReferences:true }) });
    const submission = await trackProviderSubmission((async () => {
      const signal = AbortSignal.timeout(submitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        try {
          created = await fetchJson(`${root}/submit/imagine`, {
            method:'POST',
            headers:{ Authorization:authorization, 'Content-Type':'application/json' },
            body,
            signal,
          });
          break;
        } catch (error) {
          const status = Number(error.upstreamStatus);
          const preconnect = isPreconnectFailure(error);
          const safeToRetry = preconnect || status === 429;
          const phase = error.requestPhase || (preconnect ? 'connect' : 'request');
          task.submissionAttempts = [...(task.submissionAttempts || []), {
            generationAttempt:(Number(task.generationRetryCount) || 0) + 1,
            attempt, at:new Date().toISOString(), phase, codes:transportErrorCodes(error), safeToRetry,
          }].slice(-20);
          console.error('[image] Tuzi Midjourney submission failure', { generationId:task.id, attempt, phase, safeToRetry, detail:upstreamRequestErrorDetail(error) });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          // A response may have been lost after acceptance. Never replay it.
          if (!safeToRetry && (!status || [408, 409, 425].includes(status))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider:'tuzi', submissionUncertain:true });
          }
          throw error;
        }
      }
      const code = Number(created?.code);
      if (created?.code !== undefined && !ACCEPTED_CODES.has(code)) {
        throw terminal(errorMessage(created.description || created.message, '图片任务提交失败'), code === QUEUE_FULL_CODE ? { upstreamStatus:429 } : {});
      }
      const taskId = String(created?.result || '');
      if (!taskId) throw Object.assign(new Error('图片任务没有返回任务 ID，提交结果待核对'), { provider:'tuzi', submissionUncertain:true });
      await hooks.onSubmitted?.({ provider:'tuzi', taskId });
      if (hooks.deferPolling) return { pending:true, provider:'tuzi', taskId };
      return taskId;
    })());
    if (submission?.pending) return submission;
    return pollImage(submission, hooks, videoPollStartedAt(task));
  }

  return { createImage, pollImage };
}
