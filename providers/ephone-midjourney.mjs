import { isPreconnectFailure, transportErrorCodes } from './transport.mjs';
import { causedByUserInput, channelBusy } from '../lib/generation-failure-code.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { midjourneyPrompt } from './midjourney-prompt.mjs';
import { withoutCostlyParameters } from './ttapi-image.mjs';

const PROVIDER = 'ephone';
// Fast mode draws a group in well under a minute. One that takes this long is stuck.
export const EPHONE_MAX_POLL_MS = 3 * 60_000;

/**
 * Midjourney through ePhone, the last backup of V9. imagine creates one job of four
 * single pictures; there is no grid. Only fast mode is used ($0.06 a group): relax
 * costs $0.024 but accepted 1 of 50 jobs on December 30, 2026.
 */
export function createEphoneMidjourneyProvider({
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
    if (typeof dependency !== 'function') throw new TypeError(`ePhone Midjourney 适配器缺少 ${name} 依赖`);
  }
  const root = `${String(baseUrl || '').replace(/\/+$/, '')}/midjourney`;
  const authorization = `Bearer ${String(apiKey || '').trim()}`;
  const limitMs = Math.min(EPHONE_MAX_POLL_MS, imageMaxPollDurationMs || EPHONE_MAX_POLL_MS);
  const terminal = (message, taskId) => Object.assign(new Error(message), { provider:PROVIDER, ...(taskId ? { providerTaskId:taskId } : {}), upstreamTerminal:true });

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false } = {}) {
    const remaining = () => videoPollRemainingMs(pollStartedAt, limitMs);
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
        state = await fetchJson(`${root}/task/${encodeURIComponent(taskId)}`, {
          headers:{ Authorization:authorization },
          signal:remainingMs > 0 ? videoPollRequestSignal('图片', taskId, pollStartedAt, limitMs, 60_000) : AbortSignal.timeout(60_000),
        });
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) throw Object.assign(error, { provider:PROVIDER, providerTaskId:taskId, upstreamTerminal:true });
        if (remaining() <= 0) throw videoPollTimeoutError('图片', taskId);
        consecutiveErrors += 1;
        const detail = upstreamRequestErrorDetail(error);
        await hooks.onPollError?.({ consecutiveErrors, detail });
        console.error('[image] ePhone Midjourney poll transport failure; task remains active', { taskId, consecutiveErrors, detail });
        if (pollOnce) return { pending:true, provider:PROVIDER, taskId };
        continue;
      }
      // submitted and in_progress; only these two are final.
      const status = String(state?.status || '').trim().toLowerCase();
      if (status === 'success') {
        // A picture its review held back is an empty string.
        const urls = (Array.isArray(state.images) ? state.images : []).filter(item => typeof item === 'string' && /^https?:\/\//.test(item));
        if (urls.length < 4) throw terminal('图片任务已完成，但没有返回全部图片', taskId);
        return { provider:PROVIDER, taskId, url:urls[0], urls };
      }
      if (status === 'failure') {
        const failure = terminal(errorMessage(state.fail_reason, '图片生成失败'), taskId);
        // A job that ran out of time upstream is drawn again only once.
        if (/time(?:d )?\s?out/i.test(failure.message)) failure.pollTimedOut = true;
        throw failure;
      }
      if (pollOnce) {
        if (remaining() <= 0) throw videoPollTimeoutError('图片', taskId);
        return { pending:true, provider:PROVIDER, taskId };
      }
    }
  }

  async function createImage(task, refs = [], hooks = {}) {
    if (!midjourneyModel(task.modelId || task.model)) throw terminal('当前图片模型暂不可用');
    // --thinking costs 2.5 times as much and --hd twice, so neither is ever sent.
    const prompt = withoutCostlyParameters(midjourneyPrompt(task, refs, { thinking:false, styleReferences:true }));
    const taskId = await trackProviderSubmission((async () => {
      const signal = AbortSignal.timeout(submitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        try {
          created = await fetchJson(`${root}/imagine`, {
            method:'POST',
            headers:{ Authorization:authorization, 'Content-Type':'application/json' },
            body:JSON.stringify({ prompt, speed:'fast' }),
            signal,
          });
          break;
        } catch (error) {
          const status = Number(error.upstreamStatus);
          const preconnect = isPreconnectFailure(error);
          // 429: the queue is full and the job was not accepted.
          const safeToRetry = preconnect || status === 429;
          const phase = error.requestPhase || (preconnect ? 'connect' : 'request');
          task.submissionAttempts = [...(task.submissionAttempts || []), {
            generationAttempt:(Number(task.generationRetryCount) || 0) + 1,
            attempt, at:new Date().toISOString(), phase, codes:transportErrorCodes(error), safeToRetry,
          }].slice(-20);
          // Only errors reach the issue center; a refusal of the user's own input or a busy channel is not one.
          console[causedByUserInput(error, task) || channelBusy(error) ? 'warn' : 'error']('[image] ePhone Midjourney submission failure', { generationId:task.id, attempt, phase, safeToRetry, detail:upstreamRequestErrorDetail(error) });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          // A response may have been lost after acceptance. Never replay it.
          if (!safeToRetry && (!status || [408, 409, 425].includes(status))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider:PROVIDER, submissionUncertain:true });
          }
          throw error;
        }
      }
      const id = String(created?.task_id || '');
      if (!id) throw Object.assign(new Error('图片任务没有返回任务 ID，提交结果待核对'), { provider:PROVIDER, submissionUncertain:true });
      await hooks.onSubmitted?.({ provider:PROVIDER, taskId:id });
      return id;
    })());
    if (hooks.deferPolling) return { pending:true, provider:PROVIDER, taskId };
    return pollImage(taskId, hooks, videoPollStartedAt(task));
  }

  return { createImage, pollImage };
}
