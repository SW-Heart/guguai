import { createHash } from 'node:crypto';
import { GPT_IMAGE_26_MODEL_ID, GPT_IMAGE_26_YK_MAX_REFERENCES, GPT_IMAGE_26_YK_UPSTREAM_MODEL, gptImage26YkSize } from '../lib/gpt-image-26.mjs';
import { SEEDREAM_55_MODEL_ID, SEEDREAM_55_YK_MAX_REFERENCES, SEEDREAM_55_YK_UPSTREAM_MODEL, seedream55YkSize } from '../lib/seedream.mjs';
import { isPreconnectFailure, transportErrorCodes, transportErrorDiagnostics } from './transport.mjs';

// Models this adapter can draw, with the YK model name, the size the channel
// expects and how many reference images it reads.
const YK_IMAGE_MODELS = Object.freeze({
  [GPT_IMAGE_26_MODEL_ID]:Object.freeze({
    label:'GPT Image 2.6', upstreamModel:GPT_IMAGE_26_YK_UPSTREAM_MODEL, maxReferences:GPT_IMAGE_26_YK_MAX_REFERENCES,
    size:task => gptImage26YkSize(task.size || '1:1', task.quality || '1k'),
  }),
  [SEEDREAM_55_MODEL_ID]:Object.freeze({
    label:'Seedream 5.5', upstreamModel:SEEDREAM_55_YK_UPSTREAM_MODEL, maxReferences:SEEDREAM_55_YK_MAX_REFERENCES,
    size:task => seedream55YkSize(task.size || '1:1', task.quality),
  }),
});

const SUCCEEDED = new Set(['succeeded', 'completed', 'success', 'done']);
// partial_failed only finishes a batch; with one image it is decided by
// whether that image has a URL.
const PARTIAL = new Set(['partial_failed']);
const FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'rejected', 'expired']);

// YK only accepts a UUID as Idempotency-Key. Derive it from the task and its
// retry count so a resubmission after a lost response joins the same job.
export function ykIdempotencyKey(task) {
  const hex = createHash('sha256').update(`gugu-yk-image:${task.id}:${Number(task.generationRetryCount) || 0}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function errorText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return String(value.message || value.msg || value.code || '');
}

function jobState(value) {
  const job = Array.isArray(value?.jobs) ? value.jobs[0] : null;
  const url = [value?.data?.[0]?.url, job?.url].find(item => typeof item === 'string' && item.trim()) || '';
  const status = String(value?.status || job?.status || '').toLowerCase();
  const settled = PARTIAL.has(status) ? (url ? 'succeeded' : 'failed') : status;
  return { id:String(value?.id || ''), status:settled, url:url.trim(), error:errorText(job?.error) || errorText(value?.error) };
}

/**
 * YK image jobs. With "Prefer: respond-async" a POST answers 202 with a batch
 * id, polled at /v1/jobs/{id} until it succeeds or fails; a finished image may
 * also come back directly.
 */
export function createYkImageProvider({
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
  imageSubmitTimeoutMs = 360_000,
  pollIntervalMs = 3_000,
  errorMessage,
  upstreamRequestErrorDetail,
} = {}) {
  for (const [name, dependency] of Object.entries({ fetchJson, trackProviderSubmission, sleep, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, errorMessage, upstreamRequestErrorDetail })) {
    if (typeof dependency !== 'function') throw new TypeError(`YK 图片适配器缺少 ${name} 依赖`);
  }
  const root = String(baseUrl || '').trim().replace(/\/+$/, '');
  const apiBase = /\/v1$/i.test(root) ? root : `${root}/v1`;
  const authorization = () => `Bearer ${String(apiKey || '').trim()}`;
  const failure = (state, taskId) => Object.assign(new Error(errorMessage(state.error, '图片生成失败')), { provider:'yk', providerTaskId:taskId, upstreamTerminal:true });

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false } = {}) {
    let consecutiveErrors = 0;
    let firstRequest = true;
    for (;;) {
      let remainingMs = videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs);
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw videoPollTimeoutError('图片', taskId);
      if (!(firstRequest && immediate)) {
        await sleep(Math.min(pollIntervalMs, Math.max(1, remainingMs)));
        remainingMs = videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs);
      }
      firstRequest = false;
      let value;
      try {
        value = await fetchJson(`${apiBase}/jobs/${encodeURIComponent(taskId)}`, {
          headers:{ Authorization:authorization() },
          signal:remainingMs > 0
            ? videoPollRequestSignal('图片', taskId, pollStartedAt, imageMaxPollDurationMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403, 404].includes(Number(error.upstreamStatus))) {
          throw Object.assign(error, { provider:'yk', providerTaskId:taskId, upstreamTerminal:true });
        }
        if (videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs) <= 0) throw videoPollTimeoutError('图片', taskId);
        consecutiveErrors += 1;
        await hooks.onPollError?.({ consecutiveErrors, detail:upstreamRequestErrorDetail(error) });
        console.error('[image] YK poll transport failure; task remains active', { taskId, consecutiveErrors, detail:upstreamRequestErrorDetail(error) });
        if (pollOnce) return { pending:true, provider:'yk', taskId };
        continue;
      }
      const state = jobState(value);
      if (SUCCEEDED.has(state.status)) {
        if (!state.url) throw Object.assign(new Error('图片任务已完成，但没有返回结果地址'), { provider:'yk', providerTaskId:taskId, upstreamTerminal:true });
        return { provider:'yk', taskId, url:state.url };
      }
      if (FAILED.has(state.status)) throw failure(state, taskId);
      if (pollOnce) return { pending:true, provider:'yk', taskId };
    }
  }

  async function createImage(task, refs = [], hooks = {}) {
    const model = YK_IMAGE_MODELS[task.modelId || task.model];
    if (!model) throw Object.assign(new Error('当前图片模型暂不可用'), { provider:'yk', upstreamTerminal:true });
    const size = model.size(task);
    if (!size) throw Object.assign(new Error(`${model.label} 不支持该画面比例或清晰度`), { provider:'yk', upstreamTerminal:true });
    const upstreamModel = task.imageUpstreamModelId || model.upstreamModel;
    const images = refs.slice(0, model.maxReferences);
    const payload = {
      model:upstreamModel, prompt:task.prompt, size, n:1, response_format:'url',
      ...(images.length ? { image_urls:images } : {}),
    };
    const endpoint = `${apiBase}/images/${images.length ? 'edits' : 'generations'}`;
    const idempotencyKey = ykIdempotencyKey(task);
    const submission = await trackProviderSubmission((async () => {
      const startedAt = Date.now();
      const signal = AbortSignal.timeout(imageSubmitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        const requestStartedAt = Date.now();
        try {
          created = await fetchJson(endpoint, {
            method:'POST',
            headers:{ Authorization:authorization(), 'Content-Type':'application/json', Prefer:'respond-async', 'Idempotency-Key':idempotencyKey },
            body:JSON.stringify(payload),
            signal,
          });
          break;
        } catch (error) {
          const status = Number(error.upstreamStatus);
          // The idempotency key makes a replay join the original job, so a
          // lost response or a gateway hiccup can be retried safely.
          const safeToRetry = isPreconnectFailure(error) || !status || [408, 425, 429, 500, 502, 503, 504].includes(status);
          const phase = error.requestPhase || (isPreconnectFailure(error) ? 'connect' : 'request');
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
          const rejected = status >= 400 && status < 500 && !safeToRetry;
          (rejected ? console.warn : console.error)(`[image] YK submission ${rejected ? 'rejected' : 'transport failure'}`, {
            generationId:task.id, model:task.modelId || task.model, upstreamModel, attempt, phase, safeToRetry, ...diagnostics,
            detail:upstreamRequestErrorDetail(error),
          });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          // 409 means a job under this key already exists with other
          // parameters, so the image may still be drawn: never refund it blind.
          if (!status || [408, 409, 425].includes(status)) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider:'yk', submissionUncertain:true });
          }
          throw error;
        }
      }
      const state = jobState(created);
      if (SUCCEEDED.has(state.status) && state.url) return { provider:'yk', taskId:state.id, url:state.url };
      if (FAILED.has(state.status)) throw failure(state, state.id);
      if (!state.id) throw Object.assign(new Error('图片任务没有返回任务编号'), { provider:'yk', submissionUncertain:true });
      await hooks.onSubmitted?.({ provider:'yk', taskId:state.id });
      if (hooks.deferPolling) return { pending:true, provider:'yk', taskId:state.id };
      return state.id;
    })());
    if (submission?.pending || submission?.url) return submission;
    return pollImage(submission, hooks, videoPollStartedAt(task));
  }

  return { createImage, pollImage };
}
