import { randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';
import { appendAuditEvent } from './audit.mjs';
import { planSortOrderShift } from './sort-order.mjs';
import { isImageAdapterType, listModelRouteChannels, modelRouteChannel, routeCredential } from './model-routes.mjs';
import { SEEDREAM_55_DIW_UPSTREAM_MODEL, SEEDREAM_55_YK_PROMPT_MAX_LENGTH, SEEDREAM_55_YK_UPSTREAM_MODEL, SEEDREAM_MODELS, seedream55DiwOutput, seedream55YkSize } from './seedream.mjs';
import { createImageRouteHealth } from '../services/image-route-failover.mjs';
import { createTuziMidjourneyStall } from '../services/tuzi-midjourney-stall.mjs';
import { createOwnMidjourneyAccount } from '../services/own-midjourney-account.mjs';
import { createOwnMidjourneyPace, FAST_AFTER_WAIT_SECONDS, LEAVE_AFTER_WAIT_SECONDS } from '../services/own-midjourney-pace.mjs';
import { notifyOwnAccount } from './feishu.mjs';
import { midjourneyModel } from './midjourney-models.mjs';
import { isV82Backup, TUZI_FAST_MODE, TUZI_TURBO_MODE, TUZI_V82_FAST, TUZI_V82_RELAX } from '../providers/tuzi-midjourney.mjs';
import { NANO_BANANA_MODELS } from './nano-banana.mjs';
import { GPT_IMAGE_25_WJ_MODELS, gptImage25WjSize } from './gpt-image-25.mjs';
import { GPT_IMAGE_26_EDIT_UPSTREAM_MODEL, GPT_IMAGE_26_LAST_UPSTREAM_MODEL, GPT_IMAGE_26_SUNBURST_UPSTREAM_MODEL, GPT_IMAGE_26_TEXT_UPSTREAM_MODEL, GPT_IMAGE_26_YK_PROMPT_MAX_LENGTH, GPT_IMAGE_26_YK_UPSTREAM_MODEL } from './gpt-image-26.mjs';

// Image models pick a channel key per model. Unlike video routes there is no
// per-quality pool and no route price: image prices stay in the pricing
// table, and every quality of a model goes through the same channel. Each
// image protocol only knows how to draw specific models, so a route is
// limited to the models its channel's adapter supports.
export const IMAGE_ADAPTER_PROVIDERS = Object.freeze({ 'tuzi-image': 'tuzi', 'wj-image': 'wj', 'duomi-image': 'duomi', 'yk-image': 'yk', 'ttapi-image': 'ttapi', 'apilio-image': 'apilio', 'ephone-image': 'ephone', 'diw-image': 'diw', 'mjapi-image': 'mjapi' });
// These speak the same Midjourney interface and take style references and follow-ups on a picture.
export const FULL_MIDJOURNEY_ADAPTERS = Object.freeze(['tuzi-image', 'apilio-image', 'mjapi-image']);
// These return all 24 drafts. Our own account draws through Discord, which refuses them
// ("Batch sizes larger than 4 aren't supported on Discord", January 2027).
const DRAFT_ADAPTERS = Object.freeze(['tuzi-image', 'apilio-image']);
// The channels that draw from a style reference; the others draw the picture without it.
export const STYLE_REFERENCE_ADAPTERS = Object.freeze([...FULL_MIDJOURNEY_ADAPTERS, 'ephone-image']);

// Duomi is only used for 2K Midjourney pictures, and Apilio, which took 9 minutes for a 2K group,
// for standard ones, as is ePhone, where a 2K group costs twice as much; the other channels draw both sizes.
const MIDJOURNEY_RESOLUTIONS = Object.freeze({ 'duomi-image': Object.freeze(['2k']), 'apilio-image': Object.freeze(['1k']), 'ephone-image': Object.freeze(['1k']) });
// Apilio always draws V8.2 and refuses longer descriptions ("提示词过长,目前支持1024以下字符", December
// 2026), after up to 20 seconds each. It counts the description alone, without parameters and links:
// 1723 characters passed with 940 of description. Tuzi's V8.2 has no fixed limit: it drew some of 3385 characters.
const APILIO_PROMPT_MAX_LENGTH = 1024;
// Our own account has no limit here: it drew 4648 characters in Niji 8 and 4689 in V9 (January 2027). Midjourney itself
// shortens or overlooks the end of a long description, whichever channel sends it, so that is no reason to pass it over.
const COUNT_TEXT_ONLY = Object.freeze(['apilio-image']);
// TTAPI takes at most 4096 characters, including the parameters added to the description. ePhone's own limit
// is 6000; it gets the same descriptions as TTAPI, since longer ones have not been tried there.
const MIDJOURNEY_PROMPT_MAX_LENGTHS = Object.freeze({ 'ttapi-image': 4000, 'ephone-image': 4000, 'apilio-image': APILIO_PROMPT_MAX_LENGTH });
// For V8.2 it refused 1191 characters with "1024 or fewer" (December 2026); V9 passed with 3793.
const TTAPI_V82_PROMPT_MAX_LENGTH = 1024;
const MIDJOURNEY_V82_PROMPT_MAX_LENGTHS = Object.freeze({ 'ttapi-image': TTAPI_V82_PROMPT_MAX_LENGTH, 'apilio-image': APILIO_PROMPT_MAX_LENGTH });

export const IMAGE_ROUTE_MODELS = Object.freeze([
  // GPT Image 2.6 goes through WJ flare, YK, WJ sunburst and WJ GPT Image 2, once each.
  {
    id: 'gpt-image-2.6', label: 'GPT Image 2.6', adapters: ['yk-image', 'wj-image'],
    defaultUpstream: `YK：${GPT_IMAGE_26_YK_UPSTREAM_MODEL}；WJ：${GPT_IMAGE_26_TEXT_UPSTREAM_MODEL}（文生图）/ ${GPT_IMAGE_26_EDIT_UPSTREAM_MODEL}（图生图）`,
    defaultUpstreamByAdapter: {
      'yk-image': GPT_IMAGE_26_YK_UPSTREAM_MODEL,
      'wj-image': `${GPT_IMAGE_26_TEXT_UPSTREAM_MODEL}（文生图）/ ${GPT_IMAGE_26_EDIT_UPSTREAM_MODEL}（图生图）`,
    },
    // YK reads at most 3000 characters; longer prompts go to the next route.
    promptMaxLengthByAdapter: { 'yk-image': GPT_IMAGE_26_YK_PROMPT_MAX_LENGTH },
    defaultCredentialId: 'wj-image', defaultRouteUpstream: GPT_IMAGE_26_SUNBURST_UPSTREAM_MODEL, defaultPriority: 3, failover: true,
    extraDefaultRoutes: [
      { id: 'img-gpt-image-2-6-wj-flare', credentialId: 'wj-image', upstreamModelId: GPT_IMAGE_26_TEXT_UPSTREAM_MODEL, priority: 1 },
      { id: 'img-gpt-image-2-6-yk', credentialId: 'yk-image', priority: 2 },
      { id: 'img-gpt-image-2-6-wj-last', credentialId: 'wj-image', upstreamModelId: GPT_IMAGE_26_LAST_UPSTREAM_MODEL, priority: 4 },
    ],
  },
  // DIW draws Seedream 5.5 first, then YK; Tuzi takes what they cannot draw and what fails there.
  {
    id: 'seedream-5.5', label: 'Seedream 5.5', adapters: ['diw-image', 'yk-image', 'tuzi-image'], defaultUpstream: SEEDREAM_MODELS['seedream-5.5'].upstreamModelId,
    defaultUpstreamByAdapter: { 'diw-image': SEEDREAM_55_DIW_UPSTREAM_MODEL, 'yk-image': SEEDREAM_55_YK_UPSTREAM_MODEL, 'tuzi-image': SEEDREAM_MODELS['seedream-5.5'].upstreamModelId },
    promptMaxLengthByAdapter: { 'yk-image': SEEDREAM_55_YK_PROMPT_MAX_LENGTH },
    sizeFitsByAdapter: { 'diw-image': (size, quality) => Boolean(seedream55DiwOutput(size, quality)), 'yk-image': (size, quality) => Boolean(seedream55YkSize(size, quality)) },
    defaultCredentialId: 'tuzi-image', defaultPriority: 3, failover: true,
    extraDefaultRoutes: [
      { id: 'img-seedream-5-5-diw', credentialId: 'diw-image', priority: 1 },
      { id: 'img-seedream-5-5-yk', credentialId: 'yk-image', priority: 2 },
    ],
  },
  { id: 'seedream-5.0', label: 'Seedream 5.0', adapters: ['tuzi-image'], defaultUpstream: SEEDREAM_MODELS['seedream-5.0'].upstreamModelId, defaultCredentialId: 'tuzi-image' },
  // WJ draws GPT Image 2.5, moving to its next model after each failure. Tuzi
  // only takes the sizes WJ does not have, or everything once no WJ route is on.
  {
    id: 'gpt-image-2.5', label: 'GPT Image 2.5', adapters: ['wj-image', 'tuzi-image'], defaultUpstream: 'gpt-image-2.5',
    defaultUpstreamByAdapter: { 'wj-image': GPT_IMAGE_25_WJ_MODELS[0], 'tuzi-image': 'gpt-image-2.5' },
    defaultCredentialId: 'tuzi-image', failover: true, reserveAdapters: ['tuzi-image'],
    sizeFitsByAdapter: { 'wj-image': size => Boolean(gptImage25WjSize(size)) },
    extraDefaultRoutes: GPT_IMAGE_25_WJ_MODELS.map((upstreamModelId, index) => ({ id: `img-gpt-image-2-5-wj-${index + 1}`, credentialId: 'wj-image', upstreamModelId, priority: index + 1 })),
  },
  { id: 'gpt-image-2', label: 'GPT-Image-2', adapters: ['duomi-image'], defaultUpstream: 'gpt-image-2', defaultCredentialId: 'duomi-image' },
  // Tuzi's relax mode draws every Midjourney version first at a tenth of the others' cost.
  // Our own account, which is paid by the month, goes before it, in relax, with fast mode to help out (paceOwnModes). Discord cannot
  // extend a V9 or 2K picture (January 2027), so those are offered without panning.
  // Its turbo and then fast modes take over when that fails. TTAPI and Duomi are kept
  // switched off, for an administrator to turn on by hand. ePhone's fast mode (¥0.42 a
  // group) comes after all of them. retires: routes that are
  // switched off and moved to the end, once, when this route is first added.
  {
    id: 'midjourney', label: 'Midjourney V9', adapters: ['mjapi-image', 'tuzi-image', 'apilio-image', 'ttapi-image', 'duomi-image', 'ephone-image'], defaultUpstream: '', defaultCredentialId: 'duomi-image', fixedUpstream: true,
    resolutionsByAdapter: MIDJOURNEY_RESOLUTIONS, promptMaxLengthByAdapter: MIDJOURNEY_PROMPT_MAX_LENGTHS, failover: true, defaultPriority: 12, defaultEnabled: false, extraDefaultRoutes: [
      { id: 'img-midjourney-mjapi', credentialId: 'mjapi-image', priority: 1 },
      { id: 'img-midjourney-mjapi-fast', credentialId: 'mjapi-image', upstreamModelId: TUZI_FAST_MODE, priority: 2 },
      { id: 'img-midjourney-tuzi', credentialId: 'tuzi-image', priority: 3 },
      { id: 'img-midjourney-tuzi-turbo', credentialId: 'tuzi-image', upstreamModelId: TUZI_TURBO_MODE, priority: 4 },
      { id: 'img-midjourney-tuzi-fast', credentialId: 'tuzi-image', upstreamModelId: TUZI_FAST_MODE, priority: 5, retires: ['img-midjourney-ttapi', 'img-midjourney-default'] },
      // At peak times, when Tuzi draws no V9 in any mode, V8.2 takes the job: our own account, Tuzi relax, then Apilio relax (¥0.08)
      // and fast (¥0.20), which draw standard pictures only, then Tuzi fast.
      { id: 'img-midjourney-mjapi-v82-relax', credentialId: 'mjapi-image', upstreamModelId: TUZI_V82_RELAX, priority: 6 },
      { id: 'img-midjourney-tuzi-v82-relax', credentialId: 'tuzi-image', upstreamModelId: TUZI_V82_RELAX, priority: 7 },
      { id: 'img-midjourney-apilio-v82-relax', credentialId: 'apilio-image', upstreamModelId: TUZI_V82_RELAX, priority: 8 },
      { id: 'img-midjourney-apilio-v82-fast', credentialId: 'apilio-image', upstreamModelId: TUZI_V82_FAST, priority: 9 },
      { id: 'img-midjourney-tuzi-v82-fast', credentialId: 'tuzi-image', upstreamModelId: TUZI_V82_FAST, priority: 10 },
      { id: 'img-midjourney-ttapi', credentialId: 'ttapi-image', priority: 11, enabled: false },
      { id: 'img-midjourney-ephone', credentialId: 'ephone-image', priority: 13 },
      // The last resort when nobody draws V9: V8.2 on TTAPI (¥0.21 in relax, ¥0.35 in fast).
      { id: 'img-midjourney-ttapi-v82', credentialId: 'ttapi-image', upstreamModelId: TUZI_V82_RELAX, priority: 14 },
    ],
  },
  // Our own account draws V8.2 first, and Tuzi's relax mode next. Apilio backs it up for standard pictures, in relax (¥0.08, 3 minutes) and then fast mode (¥0.20, about a minute), ahead of Tuzi's dearer modes. It refuses more descriptions than Tuzi, which then takes them.
  {
    id: 'midjourney-v8.2', label: 'Midjourney V8.2', adapters: ['mjapi-image', 'tuzi-image', 'apilio-image', 'ttapi-image', 'duomi-image'], defaultUpstream: '', defaultCredentialId: 'ttapi-image', fixedUpstream: true,
    resolutionsByAdapter: MIDJOURNEY_RESOLUTIONS, promptMaxLengthByAdapter: MIDJOURNEY_V82_PROMPT_MAX_LENGTHS, failover: true, defaultPriority: 8, defaultEnabled: false, extraDefaultRoutes: [
      { id: 'img-midjourney-v82-mjapi', credentialId: 'mjapi-image', priority: 1 },
      { id: 'img-midjourney-v82-mjapi-fast', credentialId: 'mjapi-image', upstreamModelId: TUZI_FAST_MODE, priority: 2 },
      { id: 'img-midjourney-v82-tuzi', credentialId: 'tuzi-image', priority: 3 },
      { id: 'img-midjourney-v82-apilio', credentialId: 'apilio-image', priority: 4 },
      { id: 'img-midjourney-v82-apilio-fast', credentialId: 'apilio-image', upstreamModelId: TUZI_FAST_MODE, priority: 5 },
      { id: 'img-midjourney-v82-tuzi-turbo', credentialId: 'tuzi-image', upstreamModelId: TUZI_TURBO_MODE, priority: 6 },
      { id: 'img-midjourney-v82-tuzi-fast', credentialId: 'tuzi-image', upstreamModelId: TUZI_FAST_MODE, priority: 7, retires: ['img-midjourney-v8-2-default'] },
    ],
  },
  {
    id: 'midjourney-niji-8', label: 'Niji 8 动漫', adapters: ['mjapi-image', 'tuzi-image'], defaultUpstream: '', defaultCredentialId: 'tuzi-image', fixedUpstream: true,
    resolutionsByAdapter: MIDJOURNEY_RESOLUTIONS, failover: true, defaultPriority: 3, extraDefaultRoutes: [
      { id: 'img-midjourney-niji-8-mjapi', credentialId: 'mjapi-image', priority: 1 },
      { id: 'img-midjourney-niji-8-mjapi-fast', credentialId: 'mjapi-image', upstreamModelId: TUZI_FAST_MODE, priority: 2 },
      { id: 'img-midjourney-niji-8-tuzi-turbo', credentialId: 'tuzi-image', upstreamModelId: TUZI_TURBO_MODE, priority: 4 },
      { id: 'img-midjourney-niji-8-tuzi-fast', credentialId: 'tuzi-image', upstreamModelId: TUZI_FAST_MODE, priority: 5 },
    ],
  },
  ...Object.values(NANO_BANANA_MODELS).map(model => ({ id: model.id, label: model.label, adapters: ['duomi-image'], defaultUpstream: model.upstreamModel, defaultCredentialId: 'duomi-image' })),
].map(({ extraDefaultRoutes, ...item }) => Object.freeze({ ...item, adapters: Object.freeze(item.adapters), ...(item.defaultUpstreamByAdapter ? { defaultUpstreamByAdapter: Object.freeze(item.defaultUpstreamByAdapter) } : {}), ...(item.promptMaxLengthByAdapter ? { promptMaxLengthByAdapter: Object.freeze(item.promptMaxLengthByAdapter) } : {}), ...(extraDefaultRoutes ? { extraDefaultRoutes: Object.freeze(extraDefaultRoutes.map(route => Object.freeze(route))) } : {}) })));

const modelsById = new Map(IMAGE_ROUTE_MODELS.map(model => [model.id, model]));
const defaultRouteId = modelId => `img-${modelId.replace(/[^\w-]/g, '-')}-default`;
// Each model's original route keeps its ID; extra defaults added later (such
// as a new preferred channel) carry their own ID and priority. Routes are
// listed in priority order.
export const DEFAULT_IMAGE_ROUTES = Object.freeze(IMAGE_ROUTE_MODELS.flatMap(model => {
  const extras = model.extraDefaultRoutes || [];
  return [
    ...extras.map(route => ({ id: route.id, modelId: model.id, credentialId: route.credentialId, upstreamModelId: route.upstreamModelId || '', priority: route.priority, adminEnabled: route.enabled !== false, retires: route.retires || [] })),
    { id: defaultRouteId(model.id), modelId: model.id, credentialId: model.defaultCredentialId, upstreamModelId: model.defaultRouteUpstream || '', priority: model.defaultPriority || extras.length + 1, adminEnabled: model.defaultEnabled !== false, retires: [] },
  ].sort((a, b) => a.priority - b.priority);
}).map(route => Object.freeze(route)));

function now() { return new Date().toISOString(); }
function fail(message, statusCode = 400) { return Object.assign(new Error(message), { statusCode }); }

export function imageRouteModel(modelId) { return modelsById.get(String(modelId || '')) || null; }
export function isImageRouteModel(modelId) { return modelsById.has(String(modelId || '')); }
export function imageAdapterProvider(adapterType) { return IMAGE_ADAPTER_PROVIDERS[adapterType] || ''; }

// Before the first startup seeding the routes table is empty; the built-in
// defaults then stand in, so a fresh database serves images the same way as
// before routes existed. Policies are seeded with the routes and are never
// deleted, so they mark that seeding happened.
function seeded() { return Boolean(sql('SELECT 1 AS seeded FROM image_model_route_policies LIMIT 1').get()); }

function rowToRoute(row) {
  return {
    id: row.id, modelId: row.model_id, credentialId: row.credential_id, upstreamModelId: row.upstream_model_id || '',
    priority: Number(row.priority), adminEnabled: Boolean(row.admin_enabled),
    version: Number(row.version || 1), updatedBy: row.updated_by || null, updatedAt: row.updated_at || null,
  };
}

// The route's state is derived from its channel every time it is read, so a
// key that is switched off or replaced takes effect at once.
function withState(route, env = process.env) {
  const model = imageRouteModel(route.modelId);
  const channel = modelRouteChannel(route.credentialId);
  const base = {
    ...route,
    displayName: [channel?.label || route.credentialId, route.upstreamModelId].filter(Boolean).join(' · '),
    channelLabel: channel?.label || '', adapterType: channel?.adapterType || '', provider: imageAdapterProvider(channel?.adapterType),
    baseUrl: channel?.baseUrl || '', defaultUpstreamModelId: model?.defaultUpstreamByAdapter?.[channel?.adapterType] || model?.defaultUpstream || '',
  };
  const state = (status, message = '') => ({ ...base, status, statusMessage: message, usable: status === 'available' });
  if (!route.adminEnabled) return state('disabled');
  if (!channel) return state('credential_error', '渠道 Key 不存在');
  if (!model || !model.adapters.includes(channel.adapterType)) return state('unsupported', '该渠道的接口协议不支持这个模型');
  if (!channel.enabled) return state('credential_error', '渠道 Key 已停用');
  if (!routeCredential(route.credentialId, env)) return state('credential_error', 'API Key 尚未配置');
  return state('available');
}

function readRoutes() {
  if (!seeded()) return DEFAULT_IMAGE_ROUTES.map(({ retires, ...item }) => ({ ...item, version: 1, updatedBy: null, updatedAt: null }));
  return sql('SELECT * FROM image_model_routes ORDER BY model_id, priority, id').all().map(rowToRoute);
}

export function listImageRoutes({ env = process.env } = {}) {
  return readRoutes().map(route => withState(route, env));
}

export function imageRoute(id, { env = process.env } = {}) {
  const row = sql('SELECT * FROM image_model_routes WHERE id = :id').get({ id });
  if (row) return withState(rowToRoute(row), env);
  if (seeded()) return null;
  const fallback = DEFAULT_IMAGE_ROUTES.find(item => item.id === id);
  return fallback ? withState({ ...fallback, version: 1, updatedBy: null, updatedAt: null }, env) : null;
}

export function listImageRoutePolicies() {
  return sql('SELECT * FROM image_model_route_policies ORDER BY model_id').all().map(row => ({
    modelId: row.model_id, forcedRouteId: row.forced_route_id || '', version: Number(row.version || 1), updatedBy: row.updated_by || null, updatedAt: row.updated_at,
  }));
}

function imageRoutePolicy(modelId) {
  return listImageRoutePolicies().find(item => item.modelId === modelId) || null;
}

/** Channel keys an image route may use: only those speaking an image protocol. */
export function listImageChannels() {
  return listModelRouteChannels().filter(channel => isImageAdapterType(channel.adapterType));
}

export const imageRouteHealth = createImageRouteHealth();
export const ownMidjourneyAccount = createOwnMidjourneyAccount({ notify:notifyOwnAccount });
/** The unfinished jobs our own account draws in relax, one for each group. */
function ownRelaxJobs() {
  return sql(`SELECT created_at AS createdAt, json_extract(doc_json, '$.midjourneyOptions.resolution') AS resolution,
      json_extract(doc_json, '$.image4k.index') AS enlarged, json_extract(doc_json, '$.midjourneyAction.kind') AS action,
      json_extract(doc_json, '$.generationAttempts[#-1].finishedAt') AS movedAt
    FROM generations WHERE status IN ('queued', 'running') AND type = 'image' AND provider = 'mjapi'
      AND COALESCE(json_extract(doc_json, '$.midjourneyPrimaryId'), id) = id
      AND (COALESCE(json_extract(doc_json, '$.imageUpstreamModelId'), '') <> 'fast' OR json_extract(doc_json, '$.image4k') IS NOT NULL OR json_extract(doc_json, '$.midjourneyAction') IS NOT NULL)`).all()
    .map(row => ({ kind:row.enlarged !== null ? '4k' : row.action ? 'change' : row.resolution === '2k' ? '2k' : '1k', sinceMs:Date.parse(row.movedAt || row.createdAt) || 0 }));
}
export const ownMidjourneyPace = createOwnMidjourneyPace({ unfinishedJobs:ownRelaxJobs });
/** Where to ask whether our own account can draw; empty while the channel is off. */
export function ownMidjourneyGateway({ env = process.env } = {}) {
  const channel = modelRouteChannel('mjapi-image');
  return channel?.enabled && routeCredential(channel.id, env) ? channel.baseUrl : '';
}
// While our own account cannot draw, jobs skip it as long as another channel can take them.
const ownAccountAway = route => route.adapterType === 'mjapi-image' && ownMidjourneyAccount.away();
function withoutAwayAccount(routes, failoverOnly) {
  const open = routes.filter(route => !ownAccountAway(route));
  return open.length || failoverOnly ? open : routes;
}
// Pauses earned while Tuzi was stuck end with it, so jobs return to Tuzi at once.
export const tuziMidjourneyStall = createTuziMidjourneyStall({ onRecovered:() => {
  for (const route of listImageRoutes()) if (route.provider === 'tuzi' && midjourneyModel(route.modelId)) imageRouteHealth.succeeded(route.id);
} });

/**
 * Puts a stall back after a restart: the recent jobs Tuzi left waiting, unless
 * it finished one since. Returns how many there are; asking Tuzi about them
 * (probe) then ends the stall if it is already over.
 */
export function restoreTuziMidjourneyStall({ nowMs = Date.now(), windowMs = 2 * 60 * 60_000 } = {}) {
  const tasks = sql("SELECT doc_json FROM generations WHERE model_id IN ('midjourney', 'midjourney-v8.2', 'midjourney-niji-8') AND created_at >= :since").all({ since:new Date(nowMs - windowMs).toISOString() })
    .map(row => JSON.parse(row.doc_json));
  let drewAt = 0;
  const left = [];
  for (const task of tasks) {
    // Only the first picture of a group records which channel drew it.
    if (task.status === 'completed' && task.provider === 'tuzi' && task.providerTaskId) drewAt = Math.max(drewAt, Date.parse(task.finishedAt) || 0);
    const last = task.status === 'failed' && /等待超时/.test(task.error || '') ? [{ ...task, pollTimedOut:true }] : [];
    for (const attempt of [...(task.generationAttempts || []), ...last]) {
      if (attempt.provider !== 'tuzi' || !attempt.pollTimedOut || !attempt.providerTaskId) continue;
      const route = imageRoute(attempt.imageRouteId);
      if (route) left.push({ finishedAt:Date.parse(attempt.finishedAt) || 0, job:{ modelId:task.modelId, providerTaskId:attempt.providerTaskId, ...imageRouteTaskFields(route) } });
    }
  }
  const waiting = left.filter(item => item.finishedAt > drewAt).sort((a, b) => a.finishedAt - b.finishedAt);
  for (const { job } of waiting) tuziMidjourneyStall.report(job);
  return waiting.length;
}

const drawsV9AsV82 = route => route.modelId === 'midjourney' && isV82Backup({ imageUpstreamModelId:route.upstreamModelId });

/**
 * The channel that draws a new image of this model: the fixed route when it
 * is usable, otherwise the first usable route by priority. Null when the
 * model has no usable route.
 */
/** Whether a job may be sent to this channel again: switched on and not paused. */
export function imageRouteUsable(routeId, { env = process.env } = {}) {
  return !imageRouteHealth.paused(routeId) && [...listImageRoutes({ env }), ...midjourneyEditRoutes({ env })].some(route => route.id === routeId && route.usable && !ownAccountAway(route));
}

// For an edit the channel counts the description alone, without parameters and links: 945 characters
// passed and 1104 were refused with "1024 or fewer" (December 2026). Redrawing a masked area was not
// seen refused, so it keeps the general limit.
export const MIDJOURNEY_EDIT_PROMPT_MAX_LENGTH = 1024;
export const MIDJOURNEY_MASK_PROMPT_MAX_LENGTH = MIDJOURNEY_PROMPT_MAX_LENGTHS['ttapi-image'];
/**
 * The channels that redraw a character from its picture (--edit), in order.
 * They are not among a model's drawing channels, so their order never affects
 * these and a failed edit never moves to a channel that would ignore the picture.
 * Our own account (flat fee) keeps the character in relax and in fast mode, in every
 * version, with one or two pictures and in 2K (5 groups, January 2027).
 * Apilio (2 minutes) keeps it in relax mode only: its fast mode
 * reports success and draws somebody else (December 2026). So its route must never
 * name a mode. A masked area is painted over for our own account, which fills it
 * in any picture and whose drawing is then put back into the original (services/mask-paste.mjs);
 * TTAPI (¥0.36, two to four minutes) gets the area cut out and backs it up.
 */
export const APILIO_EDIT_ROUTE_ID = 'img-midjourney-edit-apilio';
export const LAST_EDIT_ROUTE_ID = 'img-midjourney-edit';
const EDIT_ROUTES = Object.freeze([
  { id:'img-midjourney-edit-mjapi', adapterType:'mjapi-image', masks:true },
  { id:'img-midjourney-edit-mjapi-fast', adapterType:'mjapi-image', upstreamModelId:TUZI_FAST_MODE, masks:true },
  { id:APILIO_EDIT_ROUTE_ID, adapterType:'apilio-image' },
  { id:LAST_EDIT_ROUTE_ID, adapterType:'ttapi-image', masks:true },
]);
// Edits use our own account in the modes the administrator left on for drawing.
function ownModeOn(mode) {
  const drawing = listImageRoutes().filter(route => route.adapterType === 'mjapi-image' && route.upstreamModelId === mode);
  return !drawing.length || drawing.some(route => route.adminEnabled);
}
const ownMode = (route, mode) => route.adapterType === 'mjapi-image' && (route.upstreamModelId || '') === mode;
/**
 * Puts the two modes of our own account where its workload wants them (see
 * own-midjourney-pace.mjs): relax first; fast first for a standard group that would
 * have to wait; after the other channels when the line is too long. Those keep the
 * administrator's order. With relax switched off, the administrator's choice stands.
 */
function paceOwnModes(routes, resolution) {
  const relax = routes.filter(route => ownMode(route, ''));
  if (!resolution || !relax.length) return routes;
  const fast = resolution !== '2k' && ownMidjourneyPace.fastAllowed() ? routes.filter(route => ownMode(route, TUZI_FAST_MODE)) : [];
  const wait = ownMidjourneyPace.waitSeconds();
  if (!fast.length && wait > LEAVE_AFTER_WAIT_SECONDS) {
    // V8.2 standing in for V9 waits in the same line.
    const ours = route => route.adapterType === 'mjapi-image';
    return [...routes.filter(route => !ours(route)), ...routes.filter(route => ours(route) && !ownMode(route, TUZI_FAST_MODE))];
  }
  const own = wait > FAST_AFTER_WAIT_SECONDS ? [...fast, ...relax] : [...relax, ...fast];
  const slots = routes.filter(route => !ownMode(route, TUZI_FAST_MODE) || fast.length);
  return slots.map(route => ownMode(route, '') || ownMode(route, TUZI_FAST_MODE) ? own.shift() : route);
}
function countFast(route) { if (route && ownMode(route, TUZI_FAST_MODE)) ownMidjourneyPace.sentToFast(); }
function midjourneyEditRoutes({ env = process.env, masked = false } = {}) {
  return EDIT_ROUTES.filter(route => !masked || route.masks).flatMap(({ id, adapterType, upstreamModelId = '' }) => {
    const channel = modelRouteChannel(adapterType);
    if (channel?.adapterType !== adapterType || !channel.enabled || !routeCredential(channel.id, env)) return [];
    if (adapterType === 'mjapi-image' && !ownModeOn(upstreamModelId)) return [];
    return [{ id, version:1, credentialId:channel.id, upstreamModelId, adapterType, provider:imageAdapterProvider(adapterType), baseUrl:channel.baseUrl, usable:true }];
  });
}

/** The channel for a new edit, or with failoverOnly the next one for a failed edit, which never goes to a paused one. */
export function midjourneyEditRoute({ env = process.env, masked = false, resolution = '', excludeRouteIds = [], excludeProvider = '', failoverOnly = false, claim = false } = {}) {
  const routes = withoutAwayAccount(paceOwnModes(midjourneyEditRoutes({ env, masked }), resolution).filter(route => !excludeRouteIds.includes(route.id) && route.provider !== (excludeProvider || null)), failoverOnly);
  const route = routes.find(item => !imageRouteHealth.paused(item.id)) || (failoverOnly ? null : routes[0]) || null;
  if (route && claim) imageRouteHealth.claim(route.id);
  if (claim || failoverOnly) countFast(route);
  return route;
}

export function selectImageRoute(modelId, { env = process.env, promptLength = 0, textLength = promptLength, resolution = '', size = '', quality = '', draft = false, excludeRouteIds = [], excludeProvider = '', tuziStuck = false, failoverOnly = false, claim = false } = {}) {
  // A route whose channel cannot read a prompt this long is skipped, so the
  // request goes to the next route instead of being rejected upstream.
  const model = imageRouteModel(modelId);
  if (failoverOnly && !model?.failover) return null;
  const limits = model?.promptMaxLengthByAdapter || {};
  const resolutions = model?.resolutionsByAdapter || {};
  const sizeFits = model?.sizeFitsByAdapter || {};
  const avoidTuzi = Boolean(midjourneyModel(modelId)) && (tuziStuck || tuziMidjourneyStall.active());
  const drawsSize = route => !(resolution && resolutions[route.adapterType] && !resolutions[route.adapterType].includes(resolution))
    || (avoidTuzi && modelId === 'midjourney' && route.provider === 'duomi');
  // Drawing V9 as V8.2, TTAPI has V8.2's limit, which leaves out parameters and links.
  const fitsLength = route => route.adapterType === 'ttapi-image' && drawsV9AsV82(route) ? textLength <= TTAPI_V82_PROMPT_MAX_LENGTH
    : !(limits[route.adapterType] < (COUNT_TEXT_ONLY.includes(route.adapterType) ? textLength : promptLength));
  const fits = route => fitsLength(route)
    && drawsSize(route)
    && !(size && sizeFits[route.adapterType] && !sizeFits[route.adapterType](size, quality))
    // TTAPI returns only four of the 24 drafts.
    && !(draft && !DRAFT_ADAPTERS.includes(route.adapterType));
  const routes = listImageRoutes({ env }).filter(route => route.modelId === modelId && fits(route));
  const forcedRouteId = imageRoutePolicy(modelId)?.forcedRouteId;
  const forced = forcedRouteId && routes.find(route => route.id === forcedRouteId && route.usable);
  // A channel fixed by an administrator is never swapped for another one.
  if (forced) return failoverOnly ? null : forced;
  // A reserve channel stands in only when no other channel is on for this job.
  const reserve = model?.reserveAdapters || [];
  // Our own modes get their places before the channels already tried are left out, so a retry keeps them.
  const candidates = paceOwnModes(routes.filter(route => route.usable).sort((a, b) => a.priority - b.priority), resolution);
  const preferred = candidates.filter(route => !reserve.includes(route.adapterType));
  const usable = withoutAwayAccount((preferred.length ? preferred : candidates).filter(route => !excludeRouteIds.includes(route.id) && !(excludeProvider && route.provider === excludeProvider)), failoverOnly);
  if (avoidTuzi) {
    // The other channels keep the administrator's order. Duomi, otherwise only used for 2K, takes standard V9 pictures too.
    const others = usable.filter(route => route.provider !== 'tuzi');
    const other = others.find(route => !imageRouteHealth.paused(route.id)) || (failoverOnly ? null : others[0]);
    // Now and then one new job tries Tuzi, in case it recovered unnoticed.
    const trial = other && claim && !failoverOnly && tuziMidjourneyStall.claimTrial() && usable.find(route => route.provider === 'tuzi');
    if (trial) return trial;
    if (other) {
      if (claim) imageRouteHealth.claim(other.id);
      if (claim || failoverOnly) countFast(other);
      return other;
    }
  }
  const healthy = usable.find(route => !imageRouteHealth.paused(route.id));
  // Every channel paused: a new job still tries the first one.
  const route = healthy || (failoverOnly ? null : usable[0]) || null;
  if (route && claim) imageRouteHealth.claim(route.id);
  if (claim || failoverOnly) countFast(route);
  return route;
}

/**
 * The relax route to try first for the 4K copy of a picture drawn in turbo mode,
 * which costs far more. Tuzi lets one mode continue what another drew, as long
 * as the key is the same. Null when relax is switched off or paused.
 */
export function relaxRouteFor4k(modelId, drawn, { env = process.env } = {}) {
  if (drawn?.imageRouteAdapter !== 'tuzi-image' || drawn.imageUpstreamModelId !== TUZI_TURBO_MODE) return null;
  return listImageRoutes({ env }).find(route => route.modelId === modelId && route.adapterType === 'tuzi-image' && !route.upstreamModelId
    && route.credentialId === drawn.imageRouteCredentialId && route.usable && !imageRouteHealth.paused(route.id)) || null;
}

/** Fields a generation keeps so polling and recovery reach the same channel. */
export function imageRouteTaskFields(route) {
  return {
    provider: route.provider,
    imageRouteId: route.id, imageRouteVersion: route.version, imageRouteAdapter: route.adapterType,
    imageRouteBaseUrl: route.baseUrl, imageRouteCredentialId: route.credentialId,
    ...(route.upstreamModelId ? { imageUpstreamModelId: route.upstreamModelId } : {}),
  };
}

export function ensureDefaultImageRoutes() {
  const at = now();
  tx(() => {
    const insert = sql(`INSERT INTO image_model_routes(id, model_id, credential_id, upstream_model_id, priority, admin_enabled, updated_at)
      VALUES(:id, :modelId, :credentialId, :upstreamModelId, :priority, :adminEnabled, :at) ON CONFLICT(id) DO NOTHING`);
    const retire = sql('UPDATE image_model_routes SET admin_enabled = 0, priority = :priority, version = version + 1, updated_at = :at WHERE id = :id');
    const deleted = sql('SELECT id FROM deleted_model_routes WHERE id = :id');
    const exists = sql('SELECT 1 AS found FROM image_model_routes WHERE id = :id');
    for (const item of DEFAULT_IMAGE_ROUTES) {
      if (deleted.get({ id: item.id }) || exists.get({ id: item.id })) continue;
      item.retires.forEach((id, index) => retire.run({ id, priority: 900 + index, at }));
      if (item.retires.length) compactPriorities({ modelId: item.modelId, actorUserId: null, at });
      // A default route added after the model already has routes takes its
      // declared place once; the routes already there move down behind it.
      shiftPriorities({ modelId: item.modelId, excludeId: item.id, from: null, to: item.priority, actorUserId: null, at });
      insert.run({ id: item.id, modelId: item.modelId, credentialId: item.credentialId, upstreamModelId: item.upstreamModelId, priority: item.priority, adminEnabled: item.adminEnabled ? 1 : 0, at });
      compactPriorities({ modelId: item.modelId, actorUserId: null, at });
    }
    const policy = sql('INSERT INTO image_model_route_policies(model_id, forced_route_id, version, updated_at) VALUES(:modelId, NULL, 1, :at) ON CONFLICT(model_id) DO NOTHING');
    for (const model of IMAGE_ROUTE_MODELS) policy.run({ modelId: model.id, at });
  });
}

function upstreamText(value, model) {
  const text = String(value ?? '').trim();
  if (text.length > 300) throw fail('上游模型 ID 不能超过 300 个字符');
  if (/[,，、;；\r\n]/.test(text)) throw fail('上游模型 ID 只能填写一个，不能包含逗号或换行');
  if (text && model.fixedUpstream) throw fail(`${model.label} 不需要填写上游模型 ID`);
  return text;
}

function checkPriority(value) {
  const priority = Number(value);
  if (!Number.isSafeInteger(priority) || priority < 1 || priority > 1000) throw fail('优先级必须是 1–1000 的整数');
  return priority;
}

function checkChannel(credentialId, model) {
  const id = String(credentialId || '').trim();
  if (!id) throw fail('请选择渠道 / API Key');
  const channel = modelRouteChannel(id);
  if (!channel) throw fail('所选渠道不存在');
  if (!model.adapters.includes(channel.adapterType)) throw fail(`所选渠道的接口协议不能调用 ${model.label}`);
  return channel;
}

function shiftPriorities({ modelId, excludeId, from, to, actorUserId, at }) {
  const siblings = sql('SELECT id, priority FROM image_model_routes WHERE model_id = :modelId AND id <> :excludeId').all({ modelId, excludeId })
    .map(row => ({ id: row.id, order: row.priority }));
  const update = sql('UPDATE image_model_routes SET priority = :priority, version = version + 1, updated_by = :actorUserId, updated_at = :at WHERE id = :id');
  for (const item of planSortOrderShift(siblings, { from, to, max: 1000 })) update.run({ id: item.id, priority: item.to, actorUserId: actorUserId || null, at });
}

function compactPriorities({ modelId, actorUserId, at }) {
  const update = sql('UPDATE image_model_routes SET priority = :priority, version = version + 1, updated_by = :actorUserId, updated_at = :at WHERE id = :id');
  sql('SELECT id, priority FROM image_model_routes WHERE model_id = :modelId ORDER BY priority, id').all({ modelId }).forEach((row, index) => {
    if (row.priority !== index + 1) update.run({ id: row.id, priority: index + 1, actorUserId: actorUserId || null, at });
  });
}

function assertUnique({ modelId, credentialId, upstreamModelId, id = '' }) {
  const duplicate = sql('SELECT id FROM image_model_routes WHERE model_id = :modelId AND credential_id = :credentialId AND upstream_model_id = :upstreamModelId AND id <> :id').get({ modelId, credentialId, upstreamModelId, id });
  if (duplicate) throw fail('该渠道已经配置了相同的上游模型', 409);
}

function storedRoute(id) {
  const row = sql('SELECT * FROM image_model_routes WHERE id = :id').get({ id });
  if (!row) throw fail('调用线路不存在', 404);
  return withState(rowToRoute(row));
}

export function createImageRoute(input, { actorUserId, audit = {} } = {}) {
  return tx(() => {
    if (!seeded()) ensureDefaultImageRoutes();
    const model = imageRouteModel(input.modelId);
    if (!model) throw fail('该图像模型不支持配置调用线路');
    const channel = checkChannel(input.credentialId, model);
    const upstreamModelId = upstreamText(input.upstreamModelId, model);
    const priority = checkPriority(input.priority);
    const adminEnabled = input.adminEnabled === undefined ? true : input.adminEnabled;
    if (typeof adminEnabled !== 'boolean') throw fail('启用状态无效');
    assertUnique({ modelId: model.id, credentialId: channel.id, upstreamModelId });
    const id = `img-route-${randomUUID()}`;
    const at = now();
    shiftPriorities({ modelId: model.id, excludeId: id, from: null, to: priority, actorUserId, at });
    sql(`INSERT INTO image_model_routes(id, model_id, credential_id, upstream_model_id, priority, admin_enabled, updated_by, updated_at)
      VALUES(:id, :modelId, :credentialId, :upstreamModelId, :priority, :adminEnabled, :actorUserId, :at)`).run({
      id, modelId: model.id, credentialId: channel.id, upstreamModelId, priority, adminEnabled: adminEnabled ? 1 : 0, actorUserId: actorUserId || null, at,
    });
    compactPriorities({ modelId: model.id, actorUserId, at });
    const after = storedRoute(id);
    appendAuditEvent({ actorUserId, action: 'image_route.create', targetType: 'image_route', targetId: id, after, ...audit });
    return after;
  });
}

export function updateImageRoute(id, patch, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    const before = storedRoute(id);
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== before.version) throw fail('线路配置已被其他管理员修改，请刷新后重试', 409);
    const model = imageRouteModel(before.modelId);
    if (!model) throw fail('该图像模型不支持配置调用线路');
    const credentialId = patch.credentialId === undefined ? before.credentialId : checkChannel(patch.credentialId, model).id;
    const upstreamModelId = patch.upstreamModelId === undefined ? before.upstreamModelId : upstreamText(patch.upstreamModelId, model);
    const priority = patch.priority === undefined ? before.priority : checkPriority(patch.priority);
    const adminEnabled = patch.adminEnabled === undefined ? before.adminEnabled : patch.adminEnabled;
    if (typeof adminEnabled !== 'boolean') throw fail('启用状态无效');
    assertUnique({ modelId: model.id, credentialId, upstreamModelId, id });
    const at = now();
    if (priority !== before.priority) shiftPriorities({ modelId: model.id, excludeId: id, from: before.priority, to: priority, actorUserId, at });
    sql(`UPDATE image_model_routes SET credential_id = :credentialId, upstream_model_id = :upstreamModelId, priority = :priority, admin_enabled = :adminEnabled,
      version = version + 1, updated_by = :actorUserId, updated_at = :at WHERE id = :id`).run({
      id, credentialId, upstreamModelId, priority, adminEnabled: adminEnabled ? 1 : 0, actorUserId: actorUserId || null, at,
    });
    compactPriorities({ modelId: model.id, actorUserId, at });
    const after = storedRoute(id);
    appendAuditEvent({ actorUserId, action: 'image_route.update', targetType: 'image_route', targetId: id, before, after, ...audit });
    return after;
  });
}

export function deleteImageRoute(id, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    const before = storedRoute(id);
    if (expectedVersion === null || expectedVersion === undefined || Number(expectedVersion) !== before.version) throw fail('线路配置已被其他管理员修改，请刷新后重试', 409);
    const at = now();
    sql('UPDATE image_model_route_policies SET forced_route_id = NULL, version = version + 1, updated_by = :actorUserId, updated_at = :at WHERE forced_route_id = :id').run({ id, actorUserId: actorUserId || null, at });
    // Default routes are re-created at startup unless their deletion is remembered.
    sql('INSERT INTO deleted_model_routes(id, deleted_at) VALUES(:id, :at) ON CONFLICT(id) DO NOTHING').run({ id, at });
    sql('DELETE FROM image_model_routes WHERE id = :id').run({ id });
    compactPriorities({ modelId: before.modelId, actorUserId, at });
    appendAuditEvent({ actorUserId, action: 'image_route.delete', targetType: 'image_route', targetId: id, before, after: null, ...audit });
    return { id };
  });
}

export function updateImageRoutePolicy(modelId, forcedRouteId, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    if (!seeded()) ensureDefaultImageRoutes();
    const model = imageRouteModel(modelId);
    if (!model) throw fail('该图像模型不支持配置调用线路');
    const before = imageRoutePolicy(model.id);
    if (!before) throw fail('选路设置不存在', 404);
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== before.version) throw fail('选路设置已被其他管理员修改，请刷新后重试', 409);
    const value = String(forcedRouteId || '');
    if (value) {
      const route = sql('SELECT model_id FROM image_model_routes WHERE id = :id').get({ id: value });
      if (!route || route.model_id !== model.id) throw fail('所选线路不属于当前模型');
    }
    sql('UPDATE image_model_route_policies SET forced_route_id = :value, version = version + 1, updated_by = :actorUserId, updated_at = :at WHERE model_id = :modelId')
      .run({ modelId: model.id, value: value || null, actorUserId: actorUserId || null, at: now() });
    const after = imageRoutePolicy(model.id);
    appendAuditEvent({ actorUserId, action: 'image_route.update_policy', targetType: 'model', targetId: model.id, before, after, ...audit });
    return after;
  });
}

/**
 * Confirms an image channel key is accepted. OpenAI-style channels list their
 * models; the Duomi and TTAPI protocols have no such listing, so only the
 * key's presence is checked there.
 */
export async function checkImageChannel(credentialId, { fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const channel = modelRouteChannel(credentialId);
  if (!channel || !isImageAdapterType(channel.adapterType)) throw fail('渠道 Key 不存在', 404);
  const key = routeCredential(channel.id);
  if (!key) return { ok: false, message: 'API Key 尚未配置' };
  if (!channel.enabled) return { ok: false, message: '渠道 Key 已停用' };
  if (['duomi-image', 'ttapi-image'].includes(channel.adapterType)) return { ok: true, message: 'Key 已配置' };
  const base = channel.baseUrl.replace(/\/+$/, '');
  if (channel.adapterType === 'mjapi-image') return checkMjapiChannel(base, key, { fetchImpl, timeoutMs });
  try {
    const response = await fetchImpl(/\/v1$/i.test(base) ? `${base}/models` : `${base}/v1/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
    if ([401, 403].includes(response.status)) return { ok: false, message: 'API Key 无效或没有权限' };
    if (!response.ok) return { ok: false, message: `渠道暂时无法访问（HTTP ${response.status}）` };
    return { ok: true, message: 'Key 可以正常使用' };
  } catch (error) {
    return { ok: false, message: `渠道暂时无法访问：${String(error?.message || error).slice(0, 200)}` };
  }
}

// Our own gateway answers 401 to a wrong key and "not found" to a right one asking for a job that never was.
async function checkMjapiChannel(base, key, { fetchImpl, timeoutMs }) {
  try {
    const response = await fetchImpl(`${base}/relax/mj/task/key-check/fetch`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
    if ([401, 403].includes(response.status)) return { ok: false, message: 'API Key 无效或没有权限' };
    if (response.status !== 404) return { ok: false, message: `渠道暂时无法访问（HTTP ${response.status}）` };
    return { ok: true, message: 'Key 可以正常使用' };
  } catch (error) {
    return { ok: false, message: `渠道暂时无法访问：${String(error?.message || error).slice(0, 200)}` };
  }
}
