import { generationFailureCode } from '../lib/generation-failure-code.mjs';
import { isPromptContentRejection } from './generation-prompt-repair.mjs';

export const IMAGE_ROUTE_PAUSE_FAILURES = 3;
export const IMAGE_ROUTE_PAUSE_MS = 10 * 60_000;

// The channel itself could not draw the picture. Content review, parameters
// and references are left out: another channel would refuse them as well.
const CHANNEL_FAILURE_CODES = new Set(['MODEL_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'SERVICE_NOT_CONFIGURED', 'UPSTREAM_BILLING', 'NETWORK_ERROR', 'TIMEOUT', 'RESULT_INVALID']);

/** 'fault' counts against the channel, 'busy' only moves the job elsewhere. */
export function imageChannelFailure(error) {
  if (!error || error.submissionUncertain || isPromptContentRejection(error)) return '';
  const code = generationFailureCode({ error:String(error.message || '') });
  if (['CONTENT_REJECTED', 'PORTRAIT_RESTRICTED'].includes(code)) return '';
  if (code === 'RATE_LIMITED' || [429, 499].includes(Number(error.upstreamStatus))) return 'busy';
  if (error.pollTimedOut || CHANNEL_FAILURE_CODES.has(code)) return 'fault';
  return '';
}

/**
 * Health of the channels of image models that have a backup channel. Kept in
 * memory: after a restart every channel simply gets a fresh chance.
 */
export function createImageRouteHealth({ nowMs = Date.now } = {}) {
  const routes = new Map();
  return Object.freeze({
    paused(routeId) { return (routes.get(routeId)?.pausedUntil || 0) > nowMs(); },
    /** When the pause ends, as an ISO time; empty while the channel is in use. */
    pausedUntil(routeId) { return this.paused(routeId) ? new Date(routes.get(routeId).pausedUntil).toISOString() : ''; },
    /** A job sent after a pause is the channel's only trial until it ends. */
    claim(routeId) {
      const state = routes.get(routeId);
      if (state && state.failures >= IMAGE_ROUTE_PAUSE_FAILURES) state.pausedUntil = nowMs() + IMAGE_ROUTE_PAUSE_MS;
    },
    failed(routeId) {
      const state = routes.get(routeId) || { failures:0, pausedUntil:0 };
      state.failures += 1;
      if (state.failures >= IMAGE_ROUTE_PAUSE_FAILURES) state.pausedUntil = nowMs() + IMAGE_ROUTE_PAUSE_MS;
      routes.set(routeId, state);
      return state.pausedUntil > nowMs();
    },
    succeeded(routeId) { routes.delete(routeId); },
  });
}

/** The channel a failed job should try next, or null to stay where it is. */
export function nextImageRoute(task, error, { selectImageRoute }) {
  if (task?.type !== 'image' || !task.imageRouteId || !imageChannelFailure(error)) return null;
  const tried = [task.imageRouteId, ...(task.generationAttempts || []).map(attempt => attempt.imageRouteId).filter(Boolean)];
  return selectImageRoute(task.modelId, { resolution:task.midjourneyOptions?.resolution, excludeRouteIds:tried, failoverOnly:true });
}
