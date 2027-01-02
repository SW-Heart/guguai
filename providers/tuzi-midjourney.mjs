import { isPreconnectFailure, transportErrorCodes } from './transport.mjs';
import { causedByUserInput, channelBusy, generationFailureCode, refusedExclusions, refusedPromptWording } from '../lib/generation-failure-code.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { midjourneyPrompt, parseMidjourneyPrompt } from './midjourney-prompt.mjs';

// Relax costs about a sixth of turbo and draws about as quickly, so it is the usual mode.
// Turbo (¥0.301 per job) and then fast, which costs more, are backup channels of their own.
export const TUZI_TURBO_MODE = 'turbo';
export const TUZI_FAST_MODE = 'fast';
// Peak-time backups of V9, on Tuzi, Apilio and TTAPI: the job is drawn by V8.2, in relax and then in fast mode. Users have been told
// that V9 falls back to V8.2 at peak times.
export const TUZI_V82_RELAX = 'v8.2-relax';
export const TUZI_V82_FAST = 'v8.2-fast';
export const tuziMidjourneyMode = task => task?.imageUpstreamModelId === TUZI_V82_FAST ? TUZI_FAST_MODE
  : [TUZI_TURBO_MODE, TUZI_FAST_MODE].includes(task?.imageUpstreamModelId) ? task.imageUpstreamModelId : 'relax';
export const isV82Backup = task => [TUZI_V82_RELAX, TUZI_V82_FAST].includes(task?.imageUpstreamModelId);
export const drawnAsV82 = task => ({ ...task, modelId:'midjourney-v8.2', midjourneyOptions:{ ...task.midjourneyOptions, version:'8.2' } });
// Apilio speaks the same interface under its own address. It draws V8.2 only (V9 is refused).
export const APILIO_PROVIDER = 'apilio';
// So does the gateway of our own account, which draws through Discord. It returns the grid alone.
export const MJAPI_PROVIDER = 'mjapi';
export const apilioMidjourneyMode = task => `mj-${tuziMidjourneyMode(task)}`;
// 1: accepted; 21: the task already exists; 22: accepted and queued.
const ACCEPTED_CODES = new Set([1, 21, 22]);
// The account's queue is full; the job was not accepted.
const QUEUE_FULL_CODE = 23;
// What a follow-up on one picture of a group presses: a pattern for a button's label or customId.
const FOLLOW_UP_BUTTONS = {
  upscale:/^Upscale \(Subtle\)$|::upsample_4k::/, vary:/::high_variation::/,
  left:/::pan_left::/, right:/::pan_right::/, up:/::pan_up::/, down:/::pan_down::/,
};
const followUpOf = task => task.image4k || task.midjourneyAction;
// V9 relax refuses about half of the jobs for its rate limit, at once and without accepting them, and often
// takes the same job seconds later (December 2026). A new group is sent again every 4 seconds or so, for
// about 25 seconds in all, before the next channel gets it.
export const RELAX_SUBMIT_TRIES = 7;
const relaxRetryDelayMs = () => 3_500 + Math.round(Math.random() * 1_000);
const rateLimited = error => Number(error?.upstreamStatus) === 400 && !error.submissionUncertain && generationFailureCode({ error:String(error.message || '') }) === 'RATE_LIMITED';
// A group is drawn within 2 minutes, a 2K one within 3.5 (780 jobs, December 2026).
// One that takes longer is stuck, so the next channel gets its turn. Follow-ups are
// two jobs in a row that no other channel can take: they keep the general limit.
// Apilio's relax mode takes 2 to 3 minutes for a standard group, so it gets twice as long; its fast mode takes about one.
// Our own account took up to 200 seconds in relax with six jobs at once (January 2027), and a job may first wait in line for 3 minutes.
export const tuziMidjourneyMaxPollMs = task => followUpOf(task) ? undefined
  : ((task.midjourneyOptions?.resolution === '2k' ? 4 : 3) * ([APILIO_PROVIDER, MJAPI_PROVIDER].includes(task.provider) && tuziMidjourneyMode(task) === 'relax' ? 2 : 1)
    + (task.provider === MJAPI_PROVIDER && tuziMidjourneyMode(task) === 'relax' ? 3 : 0)) * 60_000;
// Apilio can go on reporting a finished group as in progress for minutes (December 2026:
// drawn in 100 seconds, still "96%" after 6 minutes). Moving on then pays for it twice, so
// a relax job that is nearly done gets until here.
const APILIO_NEARLY_DONE_MAX_POLL_MS = 10 * 60_000;
const NEARLY_DONE_PROGRESS = 90;
const followUpButton = task => FOLLOW_UP_BUTTONS[task.image4k ? 'upscale' : task.midjourneyAction.direction || task.midjourneyAction.kind];
// The original job, or the action on it, is no longer there.
const GONE = /task_?no(?:t)?_?found|action is not available/i;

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

// The words it has been seen to drop. It cuts them out of hyphenated words too:
// "blood-spattered" becomes "-spattered", which Midjourney takes for an unknown
// parameter and refuses. With a space instead the rest stays an ordinary word.
const DROPPED_WORDS = 'blood|thick|bare|clothes|wound|crotch|intimate|seductive|petite|sultry|crack|sensual|sensuality|corpse|voluptuous';
const DROPPED_BEFORE_HYPHEN = new RegExp(`(?<![\\w-])(${DROPPED_WORDS})[-‐‑–—]+(?=[a-z])`, 'gi');

/** The prompt with those hyphens written as spaces; links and parameter names stay as they are. */
export const withoutStrandedHyphens = prompt => String(prompt || '').replace(/\S+/g,
  word => /^--|:\/\//.test(word) ? word : word.replace(DROPPED_BEFORE_HYPHEN, '$1 '));

/** The prompt without any hyphen inside a word, for when a word not listed above was cut out of one. */
export const withoutWordHyphens = prompt => String(prompt || '').replace(/\S+/g,
  word => /^--|:\/\//.test(word) ? word : word.replace(/(?<=[\p{L}\p{N}])[-‐‑–—]+(?=\p{L})/gu, ' '));

/**
 * Midjourney through Tuzi: imagine creates one job of four images, fetch reads
 * it back. imageUrl is the grid; imageUrls[] holds the four single pictures in
 * grid order (top left, top right, bottom left, bottom right).
 */
export function createTuziMidjourneyProvider({
  baseUrl,
  apiKey,
  mode = 'relax',
  provider = 'tuzi',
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
  const name = { [APILIO_PROVIDER]:'Apilio', [MJAPI_PROVIDER]:'Own' }[provider] || 'Tuzi';
  const root = `${String(baseUrl || '').replace(/\/+$/, '')}/${mode}/mj`;
  const authorization = `Bearer ${String(apiKey || '').trim()}`;
  const terminal = (message, extra = {}) => Object.assign(new Error(message), { provider, upstreamTerminal:true, ...extra });

  // A setting V9 takes and V8.2 does not is no fault of the user: the next channel may draw V9 again.
  // A refused word in what to leave out is refused by every version.
  const settingV82Lacks = error => !refusedExclusions({ error:error.message }) && !error.submissionUncertain && generationFailureCode({ error:error.message }) === 'UNSUPPORTED_PARAMETER'
    ? terminal('图片任务提交失败', { cause:error, ...(error.providerTaskId ? { providerTaskId:error.providerTaskId } : {}) }) : error;

  // Waits for one job and returns its final state, or { pending:true }.
  async function pollJob(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false, maxPollMs = imageMaxPollDurationMs } = {}) {
    const usualLimitMs = Math.min(maxPollMs, imageMaxPollDurationMs);
    const nearlyDoneLimitMs = provider === APILIO_PROVIDER && mode === 'mj-relax'
      ? Math.max(usualLimitMs, Math.min(APILIO_NEARLY_DONE_MAX_POLL_MS, imageMaxPollDurationMs)) : usualLimitMs;
    let limitMs = usualLimitMs;
    const remaining = () => videoPollRemainingMs(pollStartedAt, limitMs);
    let lastState;
    // What the channel last said is the only clue to why a job got stuck.
    const timedOut = () => {
      console.warn(`[image] ${name} Midjourney job timed out`, { taskId, mode, limitMs, status:lastState?.status ?? null, progress:lastState?.progress ?? null, failReason:lastState?.failReason || '', description:lastState?.description || '', startTime:lastState?.startTime ?? null });
      return Object.assign(videoPollTimeoutError('图片', taskId), { neverStarted:!Number(lastState?.startTime) });
    };
    let consecutiveErrors = 0;
    let firstRequest = true;
    for (;;) {
      let remainingMs = remaining();
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw timedOut();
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
            ? videoPollRequestSignal('图片', taskId, pollStartedAt, limitMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        lastState = state;
        limitMs = Number(state?.startTime) > 0 && Number.parseInt(state?.progress, 10) >= NEARLY_DONE_PROGRESS ? nearlyDoneLimitMs : usualLimitMs;
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) throw Object.assign(error, { provider, providerTaskId:taskId, upstreamTerminal:true });
        // A failed check does not tell how far the job is: the next one that gets through decides.
        limitMs = nearlyDoneLimitMs;
        if (remaining() <= 0) throw timedOut();
        consecutiveErrors += 1;
        const detail = upstreamRequestErrorDetail(error);
        await hooks.onPollError?.({ consecutiveErrors, detail });
        console.error(`[image] ${name} Midjourney poll transport failure; task remains active`, { taskId, consecutiveErrors, detail });
        if (pollOnce) return { pending:true, provider, taskId };
        continue;
      }
      // The status stays empty while the job waits; only these two are final.
      const status = String(state?.status || '').trim().toUpperCase();
      if (status === 'SUCCESS') {
        if (!state.imageUrl) throw terminal('图片任务已完成，但没有返回结果地址', { providerTaskId:taskId });
        return state;
      }
      if (status === 'FAILURE') {
        const failure = terminal(errorMessage(state.failReason || state.description, '图片生成失败'), { providerTaskId:taskId });
        // A job that ran out of time upstream is drawn again only once.
        if (/time(?:d )?\s?out/i.test(failure.message)) failure.pollTimedOut = true;
        throw failure;
      }
      await hooks.onProgress?.({ progress:Number.parseInt(state?.progress, 10) || 0 });
      if (pollOnce) {
        if (remaining() <= 0) throw timedOut();
        return { pending:true, provider, taskId };
      }
    }
  }

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), options = {}) {
    // Apilio names an unknown setting only after accepting the job. A V9 job there was drawn as V8.2.
    const state = await pollJob(taskId, hooks, pollStartedAt, options)
      .catch(error => { throw provider === APILIO_PROVIDER && options.modelId === 'midjourney' ? settingV82Lacks(error) : error; });
    if (state.pending) return state;
    // Discord leaves out settings at their default and writes others its own way; words are never removed there.
    const removed = provider === MJAPI_PROVIDER ? [] : removedWords(state.prompt, state.properties?.finalPrompt || state.promptEn || state.prompt);
    if (removed.length) console.warn(`[image] ${name} Midjourney removed words from the prompt`, { taskId, removed:removed.slice(0, 20) });
    return groupResult(taskId, state);
  }

  function groupResult(taskId, state) {
    const urls = (Array.isArray(state.imageUrls) ? state.imageUrls : []).map(item => item?.url || item).filter(item => typeof item === 'string' && /^https?:\/\//.test(item));
    // Our own account returns only the grid, which is cut up later in full size.
    const complete = urls.length === 4 || provider === MJAPI_PROVIDER;
    // A draft job returns 24 single images and no grid.
    return {
      provider, taskId, url:state.imageUrl, ...(urls.length >= 4 ? { urls } : {}),
      ...(complete && [1, 2, 3, 4].every(number => buttonOf(state, `U${number}`)) ? { upscalable:true } : {}),
    };
  }

  const buttonOf = (state, button) => (Array.isArray(state?.buttons) ? state.buttons : [])
    .find(item => item?.customId && (button instanceof RegExp ? button.test(item.customId) || button.test(item.label || '') : item.label === button))?.customId || '';

  // Sends one job and hands back its ID.
  // willReword(error) says that a refusal is answered with a reworded prompt, so it is no failure yet.
  async function submitJob(task, action, payload, hooks, { willReword = () => false } = {}) {
    const body = JSON.stringify(payload);
    return trackProviderSubmission((async () => {
      const signal = AbortSignal.timeout(submitTimeoutMs);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        try {
          created = await fetchJson(`${root}/submit/${action}`, {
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
          // Only errors reach the issue center; a refusal of the user's own input or a busy channel is not one.
          console[causedByUserInput(error, task) || channelBusy(error) || willReword(error) ? 'warn' : 'error'](`[image] ${name} Midjourney submission failure`, { generationId:task.id, action, attempt, phase, safeToRetry, detail:upstreamRequestErrorDetail(error) });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          // A response may have been lost after acceptance. Never replay it.
          if (!safeToRetry && (!status || [408, 409, 425].includes(status))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), { provider, submissionUncertain:true });
          }
          throw error;
        }
      }
      const code = Number(created?.code);
      if (created?.code !== undefined && !ACCEPTED_CODES.has(code)) {
        throw terminal(errorMessage(created.description || created.message, '图片任务提交失败'), code === QUEUE_FULL_CODE ? { upstreamStatus:429 } : {});
      }
      const taskId = String(created?.result || '');
      if (!taskId) throw Object.assign(new Error('图片任务没有返回任务 ID，提交结果待核对'), { provider, submissionUncertain:true });
      await hooks.onSubmitted?.({ provider, taskId });
      return taskId;
    })());
  }

  // hooks.canResubmit() is asked before every further try: false while the server shuts down.
  async function submitGroup(task, payload, hooks, options) {
    const elsewhere = (task.generationAttempts || []).some(attempt => attempt.imageRouteId !== task.imageRouteId);
    const tries = provider === 'tuzi' && mode === 'relax' && task.modelId === 'midjourney' && !task.imageUpstreamModelId
      && !task.midjourneyOptions?.edit && !elsewhere ? RELAX_SUBMIT_TRIES : 1;
    for (let attempt = 1; ; attempt++) {
      try { return await submitJob(task, 'imagine', payload, hooks, options); }
      catch (error) {
        if (tries === 1 || !rateLimited(error)) throw error;
        // The job has had its tries on this channel.
        if (attempt >= tries) throw Object.assign(error, { channelTriesUsed:true });
        await sleep(relaxRetryDelayMs());
        if (hooks.canResubmit?.() === false) throw error;
      }
    }
  }

  async function createImage(task, refs = [], hooks = {}) {
    if (followUpOf(task)) return createFollowUp(task, hooks);
    if (!midjourneyModel(task.modelId || task.model)) throw terminal('当前图片模型暂不可用');
    const editing = Boolean(task.midjourneyOptions?.edit);
    if (editing && refs.length <= (Number(task.midjourneyOptions.styleReferenceCount) || 0) && !parseMidjourneyPrompt(task.prompt).edits.length) throw terminal('参考图片准备失败：角色图已不存在');
    const asV82 = isV82Backup(task) || (!editing && provider === APILIO_PROVIDER && task.modelId === 'midjourney');
    const prompt = withoutStrandedHyphens(midjourneyPrompt(asV82 ? drawnAsV82(task) : task, refs, { styleReferences:true, thinking:!editing, painted:task.midjourneyOptions?.masked ? task.maskPaint : '' }));
    let taskId;
    try {
      // A refused prompt was not accepted, so sending it once more never draws, or costs, twice.
      const reworded = withoutWordHyphens(prompt);
      const willReword = error => reworded !== prompt && !error.submissionUncertain && Boolean(refusedPromptWording({ ...task, error:error.message }));
      taskId = await submitGroup(task, { prompt }, hooks, { willReword }).catch(error => {
        if (!willReword(error)) throw error;
        console.warn(`[image] ${name} Midjourney prompt sent again without hyphens`, { generationId:task.id });
        return submitGroup(task, { prompt:reworded }, hooks);
      });
    } catch (error) {
      throw asV82 ? settingV82Lacks(error) : error;
    }
    if (hooks.deferPolling) return { pending:true, provider, taskId };
    return pollImage(taskId, hooks, videoPollStartedAt(task), { maxPollMs:tuziMidjourneyMaxPollMs(task), modelId:editing ? '' : task.modelId });
  }

  // ---- 4K, variations and panning: two jobs in a row. The first picks one
  // picture of the group (same size as before); only its result offers the
  // actual change, which is the second.

  const gone = task => terminal(task.image4k ? '这张图片已无法超分' : '这张图片已无法继续修改', { retryable:false, upscaleGone:true });

  async function readJob(task, taskId) {
    let state;
    try {
      state = await fetchJson(`${root}/task/${encodeURIComponent(taskId)}/fetch`, { headers:{ Authorization:authorization }, signal:AbortSignal.timeout(60_000) });
    } catch (error) {
      if (GONE.test(error.message)) throw gone(task);
      throw Object.assign(error, { provider, upstreamTerminal:true });
    }
    if (GONE.test(state?.description || '')) throw gone(task);
    return state;
  }

  /** Whether a job left behind by a timeout has been taken up since: 'waiting', 'started' or 'gone'. */
  async function jobProgress(taskId) {
    const state = await fetchJson(`${root}/task/${encodeURIComponent(taskId)}/fetch`, { headers:{ Authorization:authorization }, signal:AbortSignal.timeout(20_000) });
    const status = String(state?.status || '').trim().toUpperCase();
    if (status === 'FAILURE' || GONE.test(state?.description || '')) return 'gone';
    return status === 'SUCCESS' || Number(state?.startTime) > 0 ? 'started' : 'waiting';
  }

  async function press(task, taskId, state, button, hooks) {
    const customId = buttonOf(state, button);
    if (!customId) throw state?.status === 'SUCCESS' ? gone(task) : terminal('图片处理暂时无法开始');
    try { return await submitJob(task, 'action', { taskId, customId }, hooks); }
    catch (error) { throw GONE.test(error.message) ? gone(task) : error; }
  }

  async function createFollowUp(task, hooks) {
    const { sourceTaskId, index, pickedTaskId } = followUpOf(task);
    // A retry keeps the picture already picked and only repeats the change.
    const picked = pickedTaskId ? await readJob(task, pickedTaskId).catch(() => null) : null;
    let taskId;
    if (picked?.status === 'SUCCESS') taskId = await press(task, pickedTaskId, picked, followUpButton(task), hooks);
    else {
      taskId = await press(task, sourceTaskId, await readJob(task, sourceTaskId), `U${index + 1}`, {
        ...hooks,
        onSubmitted:async item => { task[task.image4k ? 'image4k' : 'midjourneyAction'] = { ...followUpOf(task), pickedTaskId:item.taskId }; await hooks.onSubmitted?.(item); },
      });
    }
    if (hooks.deferPolling) return { pending:true, provider, taskId };
    return pollFollowUp({ ...task, providerTaskId:taskId }, hooks, videoPollStartedAt(task));
  }

  async function pollFollowUp(task, hooks = {}, pollStartedAt = Date.now(), options = {}) {
    let taskId = task.providerTaskId;
    if (taskId === followUpOf(task).pickedTaskId) {
      const state = await pollJob(taskId, { ...hooks, onProgress:item => hooks.onProgress?.({ progress:Math.round(item.progress * 0.2) }) }, pollStartedAt, options);
      if (state.pending) return state;
      // The job on record is the finished pick, so a refused change has nothing left to wait for.
      // Left open it would be sent again at every poll, forever: it fails, and the usual retries apply.
      taskId = await press(task, taskId, state, followUpButton(task), hooks)
        .catch(error => { throw Object.assign(error, { provider, upstreamTerminal:true }); });
      if (options.pollOnce) return { pending:true, provider, taskId };
    }
    const state = await pollJob(taskId, { ...hooks, onProgress:item => hooks.onProgress?.({ progress:20 + Math.round(item.progress * 0.8) }) }, pollStartedAt, options);
    if (state.pending) return state;
    return task.image4k ? { provider, taskId, url:state.imageUrl } : groupResult(taskId, state);
  }

  return { createImage, pollImage, pollFollowUp, jobProgress };
}
