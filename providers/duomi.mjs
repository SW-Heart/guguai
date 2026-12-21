import { isPreconnectFailure, transportErrorCodes } from './transport.mjs';
import { nanoBananaModel } from '../lib/nano-banana.mjs';

// 提交前从用户提示词里去掉两类参数（连同其后的值，直到下一个参数为止）：
// --sref：当前 Midjourney 线路收到风格参考会一直排队直到超时；
// --v / --version：模型固定为 V9，版本由系统追加，避免与用户手写版本冲突。
// 兼容输入法把 -- 变成破折号。
const UNSUPPORTED_MIDJOURNEY_PARAMS = /(^|\s)(?:--|[—–])(?:sref|v|version)(?=\s|$)(?:\s+(?!(?:--|[—–])[a-z])\S+)*/gi;
export function stripUnsupportedMidjourneyParams(prompt) {
  return String(prompt || '').replace(UNSUPPORTED_MIDJOURNEY_PARAMS, '$1');
}

export function createDuomiProvider({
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
  videoMaxPollDurationMs,
  submitTimeoutMs = 10 * 60_000,
  buildVideoPayload,
  errorMessage,
  upstreamRequestErrorDetail,
} = {}) {
  const dependencies = {
    baseUrl, apiKey, fetchJson, trackProviderSubmission, sleep, videoPollRemainingMs,
    videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt,
    imageMaxPollDurationMs, videoMaxPollDurationMs, buildVideoPayload,
    errorMessage, upstreamRequestErrorDetail,
  };
  for (const [name, dependency] of Object.entries(dependencies)) {
    if (typeof dependency !== 'function' && !['baseUrl', 'apiKey', 'imageMaxPollDurationMs', 'videoMaxPollDurationMs'].includes(name)) {
      throw new TypeError(`Duomi 适配器缺少 ${name} 依赖`);
    }
  }

  const nanoBananaTaskModel = task => nanoBananaModel(task?.modelId) || nanoBananaModel(task?.model);
  const MIDJOURNEY_MODEL_ID = 'midjourney';
  const isMidjourneyTask = task => task?.modelId === MIDJOURNEY_MODEL_ID || task?.model === MIDJOURNEY_MODEL_ID;
  function midjourneyPrompt(task, refs) {
    const options = task.midjourneyOptions || {};
    // The editor stores image mentions as Image1/Image2 tokens. MJ expects the
    // staged image URLs at the beginning of the prompt instead.
    const prompt = stripUnsupportedMidjourneyParams(String(task.prompt || '').replace(/\bImage\s*\d+\b/gi, ' ')).replace(/\s+/g, ' ').trim();
    const flags = [];
    if (options.aspectRatio) flags.push(`--ar ${options.aspectRatio}`);
    if (options.chaos !== undefined && options.chaos !== '') flags.push(`--c ${options.chaos}`);
    if (options.quality !== undefined && options.quality !== '') flags.push(`--q ${options.quality}`);
    if (options.stylize !== undefined && options.stylize !== '') flags.push(`--s ${options.stylize}`);
    if (options.weird !== undefined && options.weird !== '') flags.push(`--w ${options.weird}`);
    if (options.seed !== undefined && options.seed !== '') flags.push(`--seed ${options.seed}`);
    if (options.negativePrompt) flags.push(`--no ${String(options.negativePrompt).trim()}`);
    if (refs.length && options.imageWeight !== undefined && options.imageWeight !== '') flags.push(`--iw ${options.imageWeight}`);
    if (options.version) flags.push(`--v ${options.version}`);
    if (options.tile) flags.push('--tile');
    if (options.raw) flags.push('--raw');
    if (options.draft) flags.push('--draft');
    if (options.resolution === '2k' && !/(^|\s)(?:--|[—–])hd(?=\s|$)/i.test(prompt)) flags.push('--hd');
    return [...refs.slice(0, 7), prompt, flags.join(' ')].filter(Boolean).join(' ').trim();
  }

  // Midjourney 结果除四宫格拼图外，还在 image_urls 里给出 4 张单图原图；
  // 高清模式下只有单图是 2K，拼图仍是缩略尺寸，所以优先使用单图。
  function midjourneyImageUrls(result) {
    let value = result?.image_urls;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return []; } }
    if (!Array.isArray(value)) return [];
    const urls = value.map(item => String((item && typeof item === 'object' ? item.url : item) || '').trim()).filter(url => {
      try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
    });
    return urls.length === 4 ? urls : [];
  }

  async function pollImage(taskId, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false, modelId = '' } = {}) {
    const midjourney = modelId === MIDJOURNEY_MODEL_ID;
    const nanoBanana = Boolean(nanoBananaModel(modelId));
    const wrapped = midjourney || nanoBanana;
    let consecutiveErrors = 0;
    let firstRequest = true;
    for (;;) {
      let remainingMs = videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs);
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw videoPollTimeoutError('图片', taskId);
      if (!(firstRequest && immediate)) {
        await sleep(Math.min(6_000, Math.max(1, remainingMs)));
        remainingMs = videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs);
      }
      firstRequest = false;
      let state;
      try {
        const url = midjourney
          ? `${baseUrl}/api/midjourney/feed?task_id=${encodeURIComponent(taskId)}`
          : nanoBanana ? `${baseUrl}/api/gemini/nano-banana/${encodeURIComponent(taskId)}`
          : `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`;
        state = await fetchJson(url, {
          headers: { Authorization: apiKey },
          signal: remainingMs > 0
            ? videoPollRequestSignal('图片', taskId, pollStartedAt, imageMaxPollDurationMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        consecutiveErrors = 0;
        await hooks.onPollRecovered?.();
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) {
          throw Object.assign(error, { provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true });
        }
        if (videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs) <= 0) throw videoPollTimeoutError('图片', taskId);
        consecutiveErrors += 1;
        await hooks.onPollError?.({ consecutiveErrors, detail: error.message });
        console.error('[image] Duomi poll transport failure; task remains active', { taskId, consecutiveErrors, detail: error.message });
        if (pollOnce) return { pending: true, provider: 'duomi', taskId };
        continue;
      }
      if (wrapped && state.code !== undefined && Number(state.code) !== 200) {
        throw Object.assign(new Error(errorMessage(state.msg || state.message || state.data || state, '图片生成失败')), {
          provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true,
        });
      }
      const result = wrapped && state.data && typeof state.data === 'object' ? state.data : state;
      const rawStatus = String(result.state || result.status || '').toLowerCase();
      const status = rawStatus === '3' ? 'succeeded' : rawStatus;
      if (['succeeded', 'completed', 'success', 'done'].includes(status)) {
        const url = result.image_url || result.data?.images?.[0]?.url || result.data?.url || result.url;
        if (!url) throw Object.assign(new Error('图片任务已完成，但没有返回结果地址'), { provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true });
        const urls = midjourney ? midjourneyImageUrls(result) : [];
        return { provider: 'duomi', taskId, url, ...(urls.length ? { urls } : {}) };
      }
      if (['error', 'failed', 'failure', 'cancelled', 'canceled', 'rejected', 'expired', '4'].includes(status)) {
        throw Object.assign(new Error(errorMessage(result.msg || result.message || result.error || result, '图片生成失败')), {
          provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true,
        });
      }
      if (pollOnce) {
        if (videoPollRemainingMs(pollStartedAt, imageMaxPollDurationMs) <= 0) throw videoPollTimeoutError('图片', taskId);
        return { pending: true, provider: 'duomi', taskId };
      }
    }
  }

  async function createImage(task, refs, hooks = {}) {
    const midjourney = isMidjourneyTask(task);
    const nanoBananaSpec = nanoBananaTaskModel(task);
    const nanoBanana = Boolean(nanoBananaSpec);
    const payload = midjourney
      ? { action: 'generate', prompt: midjourneyPrompt(task, refs) }
      : nanoBanana ? { model:task.imageUpstreamModelId || nanoBananaSpec.upstreamModel, prompt:task.prompt, aspect_ratio:task.size, image_size:String(task.quality || '1k').toUpperCase(), ...(refs.length ? { image_urls:refs.slice(0, 7) } : { oversea:false }) }
      : { model: task.imageUpstreamModelId || task.model, prompt: task.prompt, size: task.size, quality: task.quality };
    if (!midjourney && !nanoBanana && refs.length) payload.image = refs.slice(0, 7);
    const submission = await trackProviderSubmission((async () => {
      const signal = AbortSignal.timeout(180_000);
      const maxSubmitAttempts = 5;
      let created;
      for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
        task.submissionAttemptCount = attempt;
        try {
          created = await fetchJson(midjourney ? `${baseUrl}/api/midjourney/imagine/fast` : nanoBanana ? `${baseUrl}/api/gemini/${refs.length ? 'nano-banana-edit' : 'nano-banana'}` : `${baseUrl}/v1/images/generations?async=true`, {
            method: 'POST',
            headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal,
          });
          break;
        } catch (error) {
          const safeToRetry = isPreconnectFailure(error);
          const phase = error.requestPhase || (safeToRetry ? 'connect' : 'request');
          task.submissionAttempts = [...(task.submissionAttempts || []), {
            generationAttempt:(Number(task.generationRetryCount) || 0) + 1,
            attempt, at:new Date().toISOString(), phase, codes:transportErrorCodes(error), safeToRetry,
          }].slice(-20);
          console.error('[image] Duomi submission transport failure', {
            generationId:task.id, attempt, phase, safeToRetry,
            detail:upstreamRequestErrorDetail(error),
          });
          if (safeToRetry && attempt < maxSubmitAttempts && !signal.aborted) {
            await sleep(1000 * 2 ** (attempt - 1));
            if (!signal.aborted) continue;
          }
          if (!safeToRetry && (!error.upstreamStatus || [408, 409, 425].includes(Number(error.upstreamStatus)))) {
            throw Object.assign(new Error(`图片提交结果待确认：${upstreamRequestErrorDetail(error)}`, { cause:error }), {
              provider:'duomi', submissionUncertain:true,
            });
          }
          throw error;
        }
      }
      if ((midjourney || nanoBanana) && created.code !== undefined && Number(created.code) !== 200) throw Object.assign(new Error(errorMessage(created.msg || created.data || created, '图片任务提交失败')), { upstreamTerminal:true });
      const submittedTaskId = midjourney || nanoBanana ? created.data?.task_id : (created.id || created.task_id);
      if (!submittedTaskId) throw Object.assign(new Error('图片任务没有返回任务 ID，提交结果待核对'), { provider:'duomi', submissionUncertain:true });
      await hooks.onSubmitted?.({ provider: 'duomi', taskId: String(submittedTaskId) });
      if (hooks.deferPolling) return { pending: true, provider: 'duomi', taskId: String(submittedTaskId) };
      return String(submittedTaskId);
    })());
    if (submission?.pending) return submission;
    return pollImage(submission, hooks, videoPollStartedAt(task), { modelId: midjourney ? MIDJOURNEY_MODEL_ID : nanoBanana ? nanoBananaSpec.id : '' });
  }

  async function pollVideo(task, hooks = {}, pollStartedAt = Date.now(), { immediate = false, allowExpiredFinalCheck = false, pollOnce = false } = {}) {
    const taskId = String(task.providerTaskId || '');
    let firstRequest = true;
    let consecutiveErrors = 0;
    for (;;) {
      let remainingMs = videoPollRemainingMs(pollStartedAt, videoMaxPollDurationMs);
      if (remainingMs <= 0 && !(firstRequest && allowExpiredFinalCheck)) throw videoPollTimeoutError('多米', taskId);
      if (!(firstRequest && immediate)) {
        await sleep(Math.min(8_000, Math.max(1, remainingMs)));
        remainingMs = videoPollRemainingMs(pollStartedAt, videoMaxPollDurationMs);
      }
      firstRequest = false;
      let state;
      try {
        state = await fetchJson(`${baseUrl}/v1/videos/tasks/${encodeURIComponent(taskId)}`, {
          headers: { Authorization: apiKey },
          signal: remainingMs > 0
            ? videoPollRequestSignal('多米', taskId, pollStartedAt, videoMaxPollDurationMs, 60_000)
            : AbortSignal.timeout(60_000),
        });
        // Poll jobs are durable and may resume in a new invocation with a
        // reset local error counter. Always notify recovery on success so a
        // persisted error flag cannot outlive the successful poll.
        await hooks.onPollRecovered?.();
        consecutiveErrors = 0;
      } catch (error) {
        if ([401, 403].includes(Number(error.upstreamStatus))) throw Object.assign(error, { provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true });
        if (videoPollRemainingMs(pollStartedAt, videoMaxPollDurationMs) <= 0) throw videoPollTimeoutError('多米', taskId);
        consecutiveErrors += 1;
        await hooks.onPollError?.({ consecutiveErrors, detail: upstreamRequestErrorDetail(error) });
        console.error('[video] Duomi poll transport failure; task remains active', { taskId, consecutiveErrors, detail: upstreamRequestErrorDetail(error) });
        if (pollOnce) return { pending: true, provider: 'duomi', taskId };
        continue;
      }
      const status = String(state.state || state.status || '').toLowerCase();
      if (['succeeded', 'completed', 'success', 'done'].includes(status)) {
        const url = state.data?.videos?.[0]?.url || state.data?.url || state.url;
        if (!url) throw Object.assign(new Error('多米视频任务已完成，但没有返回结果地址'), { provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true });
        return { provider: 'duomi', taskId, url };
      }
      if (['error', 'failed', 'failure', 'cancelled', 'canceled', 'rejected', 'expired'].includes(status)) {
        throw Object.assign(new Error(errorMessage(state.message || state.error || state, '多米视频生成失败')), { provider: 'duomi', providerTaskId: taskId, upstreamTerminal: true });
      }
      if (pollOnce) {
        if (videoPollRemainingMs(pollStartedAt, videoMaxPollDurationMs) <= 0) throw videoPollTimeoutError('多米', taskId);
        return { pending: true, provider: 'duomi', taskId };
      }
    }
  }

  async function createVideo(task, refs, hooks = {}) {
    let taskId = '';
    try {
      const created = await trackProviderSubmission(fetchJson(`${baseUrl}/v1/videos/generations`, {
        method: 'POST',
        headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildVideoPayload(task, refs)),
        signal: AbortSignal.timeout(submitTimeoutMs),
      }));
      taskId = created.id || created.task_id;
      if (!taskId) throw Object.assign(new Error('多米视频任务没有返回任务 ID'), { provider: 'duomi', fallbackEligible: false });
      task.providerTaskId = String(taskId);
      await hooks.onSubmitted?.({ provider: 'duomi', taskId: String(taskId) });
      if (hooks.deferPolling) return { pending: true, provider: 'duomi', taskId: String(taskId) };
      return pollVideo(task, hooks, videoPollStartedAt(task));
    } catch (error) {
      if (taskId && Date.parse(task.submittedAt || '') + videoMaxPollDurationMs <= Date.now() && !error.upstreamTerminal) error = videoPollTimeoutError('多米', taskId);
      console.error('[video] Duomi upstream failure', {
        generationId: task.id,
        modelId: task.videoModelId || task.modelId || null,
        model: task.model || null,
        phase: taskId ? 'poll' : 'submit',
        status: error.upstreamStatus || null,
        message: error.upstreamMessage || error.message,
      });
      if (taskId && error.fallbackEligible === undefined) error = Object.assign(error, { provider: 'duomi', providerTaskId: taskId, fallbackEligible: true });
      throw error;
    }
  }

  return { pollImage, createImage, pollVideo, createVideo };
}
