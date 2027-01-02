import { channelBusy, generationFailureCode } from '../lib/generation-failure-code.mjs';
import { GPT_IMAGE_25_MODEL_ID } from '../lib/gpt-image-25.mjs';
import { GPT_IMAGE_26_MODEL_ID } from '../lib/gpt-image-26.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { parseMidjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { isPromptContentRejection } from './generation-prompt-repair.mjs';

// A job tries its first channel this many times, then each backup once. A
// channel that only asks to slow down gets one more try, after a longer wait,
// unless its provider already sent the job several times (channelTriesUsed).
export const IMAGE_ATTEMPTS_ON_FIRST_ROUTE = 2;
export const IMAGE_ATTEMPTS_WHEN_BUSY = 3;
export const IMAGE_ROUTE_PAUSE_FAILURES = 3;
export const IMAGE_ROUTE_PAUSE_MS = 10 * 60_000;

// The channel itself could not draw the picture. Content review, parameters
// and references are left out: another channel would refuse them as well.
const CHANNEL_FAILURE_CODES = new Set(['MODEL_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'SERVICE_NOT_CONFIGURED', 'UPSTREAM_BILLING', 'NETWORK_ERROR', 'TIMEOUT', 'RESULT_INVALID']);
// Trying the same channel again cannot help (no balance, no access, model
// gone, description too long for it) or would cost the user another long wait (timeout).
const SWITCH_NOW_CODES = new Set(['MODEL_UNAVAILABLE', 'SERVICE_NOT_CONFIGURED', 'UPSTREAM_BILLING', 'TIMEOUT', 'PROMPT_TOO_LONG']);

/** 'fault' counts against the channel; 'busy' and 'unknown' only move the job elsewhere. */
export function imageChannelFailure(error) {
  if (!error || error.submissionUncertain || isPromptContentRejection(error)) return '';
  // This server could not read the picture; the next channel opens the link itself.
  if (error.referenceFetchFailed) return 'unknown';
  const code = generationFailureCode({ error:String(error.message || '') });
  if (['CONTENT_REJECTED', 'PORTRAIT_RESTRICTED'].includes(code)) return '';
  if (channelBusy(error)) return 'busy';
  if (error.pollTimedOut || CHANNEL_FAILURE_CODES.has(code)) return 'fault';
  // Each channel has a length limit of its own, so another one may take it.
  return ['UNKNOWN', 'PROMPT_TOO_LONG'].includes(code) ? 'unknown' : '';
}

// TTAPI refuses descriptions by a word list of its own. Tuzi goes by other
// rules, so a job that only left it for being busy or broken returns to it.
function refusedByTtapiWords(task, error) {
  return task.provider === 'ttapi' && /banned prompt words/i.test(String(error?.message || ''));
}

// Apilio reviews descriptions more strictly than the other channels: it refuses
// "blood", which Tuzi accepts. What it refuses is always left to the next channel.
const APILIO_REFUSAL_CODES = new Set(['CONTENT_REJECTED', 'PORTRAIT_RESTRICTED', 'INVALID_REFERENCE', 'REFERENCE_UNAVAILABLE', 'INVALID_REQUEST']);
// So is what our own account refuses: Discord has a word list of its own.
function refusedByStricterReview(task, error) {
  return ['apilio', 'mjapi'].includes(task.provider) && !error?.submissionUncertain && APILIO_REFUSAL_CODES.has(generationFailureCode({ error:String(error?.message || '') }));
}

// GPT Image 2.5 and 2.6 go through several models, each tried once. They now and
// then refuse a request another one (or the same one later) draws, blaming the
// prompt, references and size without saying which.
const triesEachRouteOnce = task => [GPT_IMAGE_25_MODEL_ID, GPT_IMAGE_26_MODEL_ID].includes(task.modelId);
const VAGUE_REFUSAL_CODES = new Set(['REQUEST_REJECTED', 'INVALID_REFERENCE', 'INVALID_REQUEST', 'UPSTREAM_REJECTED']);
function vaguelyRefused(task, error) {
  return triesEachRouteOnce(task) && !error?.submissionUncertain && !isPromptContentRejection(error)
    && VAGUE_REFUSAL_CODES.has(generationFailureCode({ error:String(error?.message || '') }));
}

// A Midjourney job Tuzi accepted but did not draw in time is stuck in Tuzi's own
// queue, and its other modes get stuck along with it (December 2026).
function stuckOnTuzi(task, error) {
  if (!midjourneyModel(task.modelId)) return false;
  return (task.provider === 'tuzi' && Boolean(error?.pollTimedOut))
    || (task.generationAttempts || []).some(attempt => attempt.provider === 'tuzi' && attempt.pollTimedOut);
}

function switchesNow(error) {
  return Boolean(error.pollTimedOut || error.referenceFetchFailed || error.channelTriesUsed) || [401, 402, 403].includes(Number(error.upstreamStatus))
    || SWITCH_NOW_CODES.has(generationFailureCode({ error:String(error.message || '') }));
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

/**
 * The channel a failed job should try next, or null to stay where it is.
 * Called before the failed attempt is added to task.generationAttempts.
 */
export function nextImageRoute(task, error, { selectImageRoute, selectEditRoute = () => null, routeUsable = () => true, tuziStalled = () => false }) {
  // Only the channel that drew a picture can work on it.
  if (task?.type !== 'image' || !task.imageRouteId || task.midjourneyAction) return null;
  const failure = imageChannelFailure(error) || (vaguelyRefused(task, error) ? 'unknown' : '');
  const wordsRefused = !failure && refusedByTtapiWords(task, error);
  const reviewRefused = !failure && refusedByStricterReview(task, error);
  if (!failure && !wordsRefused && !reviewRefused) return null;
  const earlier = (task.generationAttempts || []).map(attempt => attempt.imageRouteId).filter(Boolean);
  const attempts = earlier.filter(id => id === task.imageRouteId).length + 1;
  const allowed = triesEachRouteOnce(task) || earlier.some(id => id !== task.imageRouteId) ? 1 : failure === 'busy' ? IMAGE_ATTEMPTS_WHEN_BUSY : IMAGE_ATTEMPTS_ON_FIRST_ROUTE;
  if (!wordsRefused && !reviewRefused && attempts < allowed && !switchesNow(error) && routeUsable(task.imageRouteId)) return null;
  const tried = [task.imageRouteId, ...earlier];
  // Edits have channels of their own. A word one of them refuses by its own list may pass on the other.
  if (task.midjourneyOptions?.edit) return selectEditRoute({ masked:Boolean(task.midjourneyOptions.masked), resolution:task.midjourneyOptions.resolution || '', excludeRouteIds:tried, failoverOnly:true, ...(reviewRefused ? { excludeProvider:task.provider } : {}) });
  const select = (options = {}) => selectImageRoute(task.modelId, { resolution:task.midjourneyOptions?.resolution || '', size:task.size || '', quality:task.quality || '', draft:Boolean(task.midjourneyOptions?.draft), promptLength:Array.from(String(task.prompt || '')).length, ...(midjourneyModel(task.modelId) ? { textLength:Array.from(parseMidjourneyPrompt(task.prompt).text).length } : {}), excludeRouteIds:tried, failoverOnly:true, ...options });
  // Tuzi's other modes still get their turn when no other channel can take the job.
  const tuziStuck = stuckOnTuzi(task, error);
  // Both modes of Apilio, or of our own account, review alike, and both versions on TTAPI use one word list.
  const next = select({ tuziStuck, ...(reviewRefused ? { excludeProvider:task.provider } : wordsRefused ? { excludeProvider:'ttapi' } : {}) });
  // A word only TTAPI refuses is fine with Tuzi, and while Tuzi is stuck with the next channel (ePhone drew "exposed", December 2026).
  return wordsRefused && next?.provider !== 'tuzi' && !tuziStuck && !tuziStalled() ? null : next;
}
