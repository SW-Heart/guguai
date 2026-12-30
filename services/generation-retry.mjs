import { AsyncLocalStorage } from 'node:async_hooks';
import { generationFailureCode } from '../lib/generation-failure-code.mjs';
import { imageChannelFailure } from './image-route-failover.mjs';
import { VIDEO_MODEL_IDS } from '../lib/video-capabilities.mjs';
import { minimaxH3RecordedModel } from '../providers/minimax-h3.mjs';

export const generationAttemptContext = new AsyncLocalStorage();
export const maxGenerationRetries = 3;
// Routed jobs try each channel twice (one retry), then move to the next
// channel. A new attempt may only start within this window after the job was
// submitted; an attempt already running is never cut short by it.
export const routedRetryWindowMs = 600_000;
// Special-offer and slow models run on slower channels, so they keep trying
// channels for an hour instead and may wait up to the long poll limit.
export const valueRoutedRetryWindowMs = 3_600_000;
const valueVideoModelIds = new Set(Object.entries(VIDEO_MODEL_IDS).filter(([key]) => key.endsWith('_VALUE') || key.endsWith('_SLOW')).map(([, id]) => id));
export function isValueVideoTask(task) {
  return valueVideoModelIds.has(task?.videoModelId || task?.modelId);
}
export function routedRetryWindowFor(task) {
  return isValueVideoTask(task) ? valueRoutedRetryWindowMs : routedRetryWindowMs;
}
export const attemptsPerRoute = 2;
// Jobs saved without a usable submission time keep the former attempt cap.
const legacyRoutedRetryLimit = maxGenerationRetries + 1;

function attemptsOnCurrentRoute(task) {
  return (task.generationAttempts || []).filter(attempt => attempt.routeId === task.routeId).length;
}

// The same description is refused again by the same channel, never by chance.
function refusedForLength(task) {
  const last = task.generationAttempts?.at(-1);
  return last?.routeId === task.routeId && generationFailureCode({ error:last.error, prompt:task.prompt }) === 'PROMPT_TOO_LONG';
}

// The channel said it did not start the job, or its server could not be reached
// at all (Cloudflare 521-523). Only then is trying many times sure not to make,
// and bill, the same video twice.
export function channelOutage(error) {
  const status = Number(error?.upstreamStatus);
  return [521, 522, 523].includes(status) || (status >= 500 && /未发起生成/.test(String(error?.message || '')));
}
// Such outages often pass within a minute or two, so a job with no other
// channel keeps trying at growing intervals, for ten minutes at most.
const outageRetryDelaysMs = [10_000, 20_000, 30_000, 45_000, 60_000];
export function outageRetryDelayMs(task, at, random = Math.random) {
  const failures = (task.generationAttempts || []).filter(attempt => attempt.outage && attempt.routeId === task.routeId).length;
  if (!failures || !task.generationAttempts.at(-1).outage) return 0;
  const delay = outageRetryDelaysMs[Math.min(failures, outageRetryDelaysMs.length) - 1] * (1 + random() * 0.2);
  const left = Date.parse(task.createdAt) + routedRetryWindowMs - Date.parse(at);
  return Math.round(Math.max(5_000, Number.isFinite(left) ? Math.min(delay, left) : delay));
}
/** Channels whose latest attempt hit an outage, the one left alone longest first. */
function outageRouteIds(task) {
  const latest = new Map();
  for (const attempt of task.generationAttempts || []) {
    if (!attempt.routeId) continue;
    latest.delete(attempt.routeId);
    latest.set(attempt.routeId, attempt);
  }
  return [...latest].filter(([, attempt]) => attempt.outage).map(([id]) => id);
}
function withinOutageWindow(task) {
  const startedAt = Date.parse(task.createdAt);
  const failedAt = Date.parse(task.generationAttempts?.at(-1)?.finishedAt);
  return failedAt - startedAt < routedRetryWindowMs;
}

function routedRetryAllowed(task, at) {
  const startedAt = Date.parse(task.createdAt);
  const failedAt = Date.parse(at);
  if (!Number.isFinite(startedAt) || !Number.isFinite(failedAt)) return (Number(task.generationRetryCount) || 0) < legacyRoutedRetryLimit;
  return failedAt - startedAt < routedRetryWindowFor(task);
}

/** Points the job at another channel; the charge taken at submission is kept. */
export function applyGenerationRoute(task, route) {
  Object.assign(task, {
    provider: route.provider,
    model: minimaxH3RecordedModel(task, route.upstreamModelId, route),
    routeId: route.id,
    routeVersion: route.version,
    routePriority: route.priority,
    routeDisplayName: route.displayName,
    routeAdapter: route.adapterType,
    routeBaseUrl: route.baseUrl,
    routeCredentialId: route.credentialId,
    routeTextPlaceholderImage: Boolean(route.textPlaceholderImage),
    referenceLimits: {
      image: Number(route.capabilities?.image || 0),
      video: Number(route.capabilities?.video || 0),
      audio: Number(route.capabilities?.audio || 0),
      total: Number(route.capabilities?.image || 0) + Number(route.capabilities?.video || 0) + Number(route.capabilities?.audio || 0),
    },
  });
}

/** What to ask the selector for when a job leaves its channel. */
export function nextRouteRequest(task, referenceCounts = {}) {
  return {
    logicalModelId: task.videoModelId || task.modelId,
    quality: task.quality,
    duration: task.duration,
    aspectRatio: task.aspectRatio,
    ...(task.generationType ? { generationType: task.generationType } : {}),
    referenceCounts,
    promptLength: Array.from(String(task.prompt || '')).length,
    excludeRouteIds: [...new Set([task.routeId, ...(task.generationAttempts || []).map(attempt => attempt.routeId).filter(Boolean)])],
    afterPriority: task.routePriority,
  };
}

/** outageRoute(id, request): the channel if a waiting job may still try it, else null. */
export function refreshGenerationRetryRoute(task, { selectModelRoute, routeUsable = () => true, outageRoute = () => null, referenceCounts = {} } = {}) {
  if (!task?.routeId || (Number(task.generationRetryCount) || 0) < 1) return null;
  // A channel an administrator picked by hand is used as chosen, even when it
  // is paused, for exactly the next attempt.
  if (task.adminRouteId === task.routeId) return { id:task.routeId, version:task.routeVersion };
  // The failed attempts are persisted on the job, so a restart resumes on the
  // same channel until it has used its retry and only then moves on. A channel
  // paused or switched off meanwhile gives up its retry.
  if (attemptsOnCurrentRoute(task) < attemptsPerRoute && !refusedForLength(task) && routeUsable(task.routeId)) return { id:task.routeId, version:task.routeVersion };
  if (typeof selectModelRoute !== 'function') throw new TypeError('重新选择生成渠道缺少选路器');
  const request = nextRouteRequest(task, referenceCounts);
  let route = selectModelRoute(request);
  if (!route && withinOutageWindow(task)) {
    for (const id of outageRouteIds(task)) if (route = outageRoute(id, request)) break;
  }
  if (!route) {
    // Every channel has had its turn: report what actually went wrong last
    // rather than a generic "try again later".
    const error = new Error(task.generationAttempts?.at(-1)?.error || '当前模型暂无其他可用生成渠道，请稍后重试');
    error.retryable = false;
    throw error;
  }
  applyGenerationRoute(task, route);
  return route;
}

// An image the provider never finishes within the wait limit is submitted
// again once instead of failing outright. After that it only goes on to a
// channel it has not tried, and only while the user has not waited too long.
export const imagePollTimeoutRetries = 1;
export const imageTimeoutTotalWaitMs = 10 * 60_000;

function pollTimeoutRetryAllowed(task, at, hasNextRoute) {
  if (task.type !== 'image') return false;
  const attempts = task.generationAttempts || [];
  if (attempts.filter(attempt => attempt.pollTimedOut).length < imagePollTimeoutRetries) return true;
  return hasNextRoute && Date.parse(at) - Date.parse(attempts[0].startedAt) < imageTimeoutTotalWaitMs;
}

// The model does not take a parameter typed into the description, or a link in
// it cannot be opened; sending the same description again is refused again.
const DESCRIPTION_FAULT_CODES = new Set(['UNSUPPORTED_PARAMETER', 'PROMPT_LINK_UNAVAILABLE']);
function refusedForDescription(task, error) {
  return task.type === 'image' && DESCRIPTION_FAULT_CODES.has(generationFailureCode({ error:error.message, prompt:task.prompt, referenceAssetIds:task.referenceAssetIds }));
}

// With no other channel left, a description too long for this one stays too long.
function tooLongForLastChannel(task, error, hasNextRoute) {
  return task.type === 'image' && !task.routeId && !hasNextRoute && generationFailureCode({ error:error.message, prompt:task.prompt }) === 'PROMPT_TOO_LONG';
}

/** hasNextRoute: another image channel is waiting, so the job goes on past the usual number of retries. */
export function generationRetryAllowed(task, error, at = new Date().toISOString(), { hasNextRoute = false } = {}) {
  return !(refusedForDescription(task, error) || tooLongForLastChannel(task, error, hasNextRoute) || !['image', 'video'].includes(task.type) || task.sourceUrl || task.archivePending
    || error.submissionUncertain || (error.pollTimedOut && !pollTimeoutRetryAllowed(task, at, hasNextRoute)) || error.retryable === false || [408, 409, 425].includes(Number(error.upstreamStatus))
    || !(error.upstreamTerminal || Number(error.upstreamStatus) >= 400)
    || (task.routeId ? !routedRetryAllowed(task, at) : !hasNextRoute && (Number(task.generationRetryCount) || 0) >= maxGenerationRetries));
}

export function prepareGenerationRetry(task, error, at = new Date().toISOString(), options = {}) {
  if (!generationRetryAllowed(task, error, at, options)) return false;
  task.generationAttempts = [...(task.generationAttempts || []), {
    attempt: (Number(task.generationRetryCount) || 0) + 1,
    providerTaskId: task.providerTaskId || '',
    startedAt: task.attemptStartedAt || task.createdAt,
    finishedAt: at,
    error: error.message,
    ...(error.pollTimedOut ? { pollTimedOut: true } : {}),
    ...(task.routeId && !task.providerTaskId && channelOutage(error) ? { outage: true } : {}),
    ...(task.imageRouteId ? { imageRouteId: task.imageRouteId, provider: task.provider } : {}),
    ...(['tuzi', 'ttapi', 'apilio', 'ephone'].includes(task.provider) && task.imageRouteId && imageChannelFailure(error) === 'busy' ? { busy: true } : {}),
    ...(task.routeId ? {
      routeId: task.routeId,
      routeVersion: task.routeVersion,
      routePriority: task.routePriority,
      routeDisplayName: task.routeDisplayName,
      provider: task.provider,
      model: task.model,
      pricingSnapshot: task.pricingSnapshot ? structuredClone(task.pricingSnapshot) : null,
      creditCostMicro: task.creditCostMicro,
    } : {}),
  }];
  task.generationRetryCount = (Number(task.generationRetryCount) || 0) + 1;
  delete task.adminRouteId;
  delete task.retryNotBefore;
  Object.assign(task, {
    status: 'queued', attemptStartedAt: at, providerTaskId: '', submittedAt: null,
    finishedAt: null, error: '', submissionUncertain: false, submissionUncertainAt: null,
    submissionTimedOut: false, lastSubmissionError: '', lastSubmissionErrorAt: null,
    lastPollError: '', lastPollErrorAt: null, pollFailureCount: 0,
    progress: null,
  });
  return true;
}

export async function generationRequestLog(url, options, context) {
  const headers = Object.fromEntries(new Headers(options.headers).entries());
  for (const key of Object.keys(headers)) {
    if (/authorization|cookie|api[-_]?key|token|secret/i.test(key)) headers[key] = '[REDACTED]';
  }
  let body = options.body ?? null;
  if (body instanceof FormData) {
    body = await Promise.all([...body.entries()].map(async ([key, value]) => [key,
      typeof value === 'string' ? value : {
        name: value.name, type: value.type,
        base64: Buffer.from(await value.arrayBuffer()).toString('base64'),
      }]));
  }
  return { generationId: context.id, attempt: (Number(context.generationRetryCount) || 0) + 1,
    isRetry: Boolean(context.generationRetryCount), retryCount: Number(context.generationRetryCount) || 0,
    url: String(url), method: options.method || 'GET', headers, body };
}
