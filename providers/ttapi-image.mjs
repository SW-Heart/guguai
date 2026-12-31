import { isPreconnectFailure, transportErrorCodes } from './transport.mjs';
import { causedByUserInput, channelBusy, generationFailureCode, refusedExclusions } from '../lib/generation-failure-code.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { midjourneyPrompt, parseMidjourneyPrompt } from './midjourney-prompt.mjs';
import { drawnAsV82, isV82Backup } from './tuzi-midjourney.mjs';

const FAILED = new Set(['FAILED', 'FAILURE', 'ERROR', 'CANCELLED', 'CANCELED', 'REJECTED']);
// TTAPI ends and refunds a job after this many seconds. It stays below our own
// 10-minute limit so an unfinished job is settled upstream before we give up.
const JOB_TIMEOUT_SECONDS = 540;
// Relax jobs wait in a slower queue: TTAPI's longest limit, and a little more
// here so it settles the job before we give up.
const RELAX_JOB_TIMEOUT_SECONDS = 1200;
const RELAX_MAX_POLL_DURATION_MS = 21 * 60_000;
const COPY_GRACE_MS = 60_000;
// Redrawing a masked area has no other channel, so each new attempt of a job
// uses the next speed mode instead of repeating one that just failed. When relax
// has no accounts (5 of 5 tries on 2026-12-30) the same attempt goes on in fast.
// TTAPI draws turbo as fast for V8.2 and Niji 8, at the price of fast.
export const MASKED_EDIT_MODES = ['fast', 'relax', 'fast', 'turbo'];
export const maskedEditMode = task => MASKED_EDIT_MODES[Math.min(Math.max(0, Number(task?.generationRetryCount) || 0), MASKED_EDIT_MODES.length - 1)];
// The channel has nobody to draw in this mode; the job was not accepted.
const NOBODY_TO_DRAW = /no available accounts|resources? (?:is|are) (?:currently |temporarily )?unavailable/i;
const isRelax = modelId => midjourneyModel(modelId)?.ttapiMode === 'relax';
// 429: too many requests; 499: our queue on TTAPI is full. The job was not
// accepted in either case, so submitting again cannot draw it twice.
const BUSY_STATUSES = [429, 499];

/**
 * Midjourney through TTAPI: imagine creates one job of four images, fetch
 * reads it back. images[] holds the four single pictures in grid order
 * (top left, top right, bottom left, bottom right); cdnImage is the grid.
 */
// --thinking costs far more on this channel and must never reach it, however it
// was typed (--thinking=high, "cat,--thinking") or wherever (the negative
// prompt). --hd is sent only for a 2K job. Links are left alone.
export function withoutCostlyParameters(prompt, { hd = false } = {}) {
  const costly = hd ? /(?:-{2,}|^[—–]+)think[a-z]*(?:[=:][^\s,，。;；]*)?/gi : /(?:-{2,}|^[—–]+)(?:think[a-z]*|hd(?![a-z0-9]))(?:[=:][^\s,，。;；]*)?/gi;
  return prompt.split(/\s+/).map(word => /^https?:\/\//i.test(word) ? word
    : word.replace(costly, '')).filter(Boolean).join(' ');
}

export function createTtapiImageProvider({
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
  notifyVideoProgress,
  upstreamRequestErrorDetail,
  errorMessage,
} = {}) {
  for (const [name, dependency] of Object.entries({ fetchJson, trackProviderSubmission, sleep, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, notifyVideoProgress, upstreamRequestErrorDetail, errorMessage })) {
    if (typeof dependency !== 'function') throw new TypeError(`TTAPI 图片适配器缺少 ${name} 依赖`);
  }
  const root = `${String(baseUrl || '').replace(/\/+$/, '')}/midjourney/v1`;
  // Redrawing the transparent part of a picture is a separate API with its own job list.
  const maskedRoot = root.replace(/v1$/, 'image-edits');
  const terminal = (message, taskId) => Object.assign(new Error(message), { provider:'ttapi', ...(taskId ? { providerTaskId:taskId } : {}), upstreamTerminal:true });

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false, modelId = '', masked = false } = {}) {
    const maxPollDurationMs = isRelax(modelId) ? Math.max(RELAX_MAX_POLL_DURATION_MS, imageMaxPollDurationMs) : imageMaxPollDurationMs;
    let consecutiveErrors = 0;
    let firstRequest = true;
    for (;;) {
      let remainingMs = videoPollRemainingMs(pollStartedAt, maxPollDurationMs);
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw videoPollTimeoutError('图片', taskId);
      if (!(firstRequest && immediate)) {
        await sleep(Math.min(pollIntervalMs, Math.max(1, remainingMs)));
        remainingMs = videoPollRemainingMs(pollStartedAt, maxPollDurationMs);
      }
      firstRequest = false;
      let state;
      try {
        state = await fetchJson(`${masked ? maskedRoot : root}/fetch?jobId=${encodeURIComponent(taskId)}`, {
          headers:{ 'TT-API-KEY':apiKey },
          signal:remainingMs > 0
            ? videoPollRequestSignal('图片', taskId, pollStartedAt, maxPollDurationMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) throw Object.assign(error, { provider:'ttapi', providerTaskId:taskId, upstreamTerminal:true });
        if (videoPollRemainingMs(pollStartedAt, maxPollDurationMs) <= 0) throw videoPollTimeoutError('图片', taskId);
        consecutiveErrors += 1;
        const detail = upstreamRequestErrorDetail(error);
        await hooks.onPollError?.({ consecutiveErrors, detail });
        console.error('[image] TTAPI poll transport failure; task remains active', { taskId, consecutiveErrors, detail });
        if (pollOnce) return { pending:true, provider:'ttapi', taskId };
        continue;
      }
      const status = String(state?.status || '').trim().toUpperCase();
      const result = state?.data && typeof state.data === 'object' ? state.data : {};
      // There, images[] are Midjourney's own links, which refuse to be downloaded. cdnImages[]
      // are copies on TTAPI; now and then the job ends before they exist, or without them.
      const pictures = (Array.isArray(masked ? result.cdnImages : result.images) ? masked ? result.cdnImages : result.images : []).filter(item => typeof item === 'string' && /^https?:\/\//.test(item));
      const copied = !masked || (pictures.length === 4 && !pictures.some(item => /^https?:\/\/cdn\.midjourney\.com\//i.test(item)));
      const awaitingCopies = !copied && Date.now() - Date.parse(result.finishTime) < COPY_GRACE_MS;
      if (status === 'SUCCESS' && !awaitingCopies) {
        if (!copied) throw terminal('图片任务已完成，但没有返回可下载的图片', taskId);
        const url = masked ? pictures[0] : result.cdnImage || result.discordImage;
        if (!url) throw terminal('图片任务已完成，但没有返回结果地址', taskId);
        return { provider:'ttapi', taskId, url, ...(pictures.length === 4 ? { urls:pictures } : {}) };
      }
      if (FAILED.has(status)) {
        const failure = terminal(errorMessage(state.message || result.message, '图片生成失败'), taskId);
        // A job that ran out of time upstream is drawn again only once.
        if (/time(?:d )?\s?out/i.test(failure.message)) failure.pollTimedOut = true;
        throw failure;
      }
      await notifyVideoProgress(hooks, state);
      if (pollOnce) {
        if (videoPollRemainingMs(pollStartedAt, maxPollDurationMs) <= 0) throw videoPollTimeoutError('图片', taskId);
        return { pending:true, provider:'ttapi', taskId };
      }
    }
  }

  async function createImage(task, refs = [], hooks = {}) {
    const model = midjourneyModel(task.modelId || task.model);
    if (!model) throw terminal('当前图片模型暂不可用');
    // Edits run in fast mode, and only a retried masked one in others: relax takes minutes, and Niji 8 only comes here to be edited.
    const editing = Boolean(task.midjourneyOptions?.edit), relax = isRelax(model.id) && !editing;
    if (editing && refs.length <= (Number(task.midjourneyOptions.styleReferenceCount) || 0) && !parseMidjourneyPrompt(task.prompt).edits.length) throw terminal('参考图片准备失败：角色图已不存在');
    const masked = Boolean(task.midjourneyOptions?.masked);
    // A V9 job drawn by V8.2 because nobody draws V9: relax, or fast when relax has no accounts.
    // It keeps the usual time limit, as V8.2 took under 4 minutes in relax.
    const asV82 = !editing && isV82Backup(task);
    const payload = { prompt:withoutCostlyParameters(midjourneyPrompt(asV82 ? drawnAsV82(task) : task, refs, { thinking:false, styleReferences:editing }), { hd:task.midjourneyOptions?.resolution === '2k' }), mode:editing ? 'fast' : asV82 ? 'relax' : model.ttapiMode, timeout:relax ? RELAX_JOB_TIMEOUT_SECONDS : JOB_TIMEOUT_SECONDS };
    if (masked) { delete payload.timeout; Object.assign(payload, { image:refs[0], type:'edit', mode:maskedEditMode(task) }); }
    const submission = await trackProviderSubmission((async () => {
      const signal = AbortSignal.timeout(submitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        try {
          created = await fetchJson(masked ? `${maskedRoot}/submit` : `${root}/imagine`, {
            method:'POST',
            headers:{ 'TT-API-KEY':apiKey, 'Content-Type':'application/json' },
            body:JSON.stringify(payload),
            signal,
          });
          break;
        } catch (error) {
          const status = Number(error.upstreamStatus);
          if ((masked || asV82) && payload.mode === 'relax' && status === 400 && NOBODY_TO_DRAW.test(error.message) && attempt < maxSubmitAttempts) {
            payload.mode = 'fast';
            continue;
          }
          const preconnect = isPreconnectFailure(error);
          const safeToRetry = preconnect || BUSY_STATUSES.includes(status);
          const phase = error.requestPhase || (preconnect ? 'connect' : 'request');
          task.submissionAttempts = [...(task.submissionAttempts || []), {
            generationAttempt:(Number(task.generationRetryCount) || 0) + 1,
            attempt, at:new Date().toISOString(), phase, codes:transportErrorCodes(error), safeToRetry,
          }].slice(-20);
          // Only errors reach the issue center; a refusal of the user's own input or a busy channel is not one.
          console[causedByUserInput(error, task) || channelBusy(error) ? 'warn' : 'error']('[image] TTAPI submission failure', { generationId:task.id, attempt, phase, safeToRetry, detail:upstreamRequestErrorDetail(error) });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          if (!safeToRetry && (!status || [408, 409, 425].includes(status))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider:'ttapi', submissionUncertain:true });
          }
          // A setting V9 takes and V8.2 does not is no fault of the user.
          if (asV82 && !refusedExclusions({ error:error.message }) && generationFailureCode({ error:error.message }) === 'UNSUPPORTED_PARAMETER') throw Object.assign(terminal('图片任务提交失败'), { cause:error });
          throw error;
        }
      }
      if (FAILED.has(String(created?.status || '').toUpperCase())) throw terminal(errorMessage(created.message, '图片任务提交失败'));
      const taskId = String(created?.data?.jobId || created?.jobId || '');
      if (!taskId) throw Object.assign(new Error('图片任务没有返回任务 ID，提交结果待核对'), { provider:'ttapi', submissionUncertain:true });
      await hooks.onSubmitted?.({ provider:'ttapi', taskId });
      if (hooks.deferPolling) return { pending:true, provider:'ttapi', taskId };
      return taskId;
    })());
    if (submission?.pending) return submission;
    return pollImage(submission, hooks, videoPollStartedAt(task), { modelId:relax ? model.id : '', masked });
  }

  return { createImage, pollImage };
}
