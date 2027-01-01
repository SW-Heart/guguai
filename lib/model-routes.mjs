import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';
import { appendAuditEvent, appendSystemEvent } from './audit.mjs';
import { planSortOrderShift } from './sort-order.mjs';
import { MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY, VIDEO_ASPECT_RATIOS } from './video-capabilities.mjs';
import { kling45Channel } from './kling-45-channels.mjs';

const CHECK_INTERVAL_MS = Math.max(60_000, Number(process.env.MODEL_ROUTE_CHECK_INTERVAL_MS || 10 * 60_000));
const CHECK_TIMEOUT_MS = Math.max(5_000, Number(process.env.MODEL_ROUTE_CHECK_TIMEOUT_MS || 15_000));
const MARKUP_BASIS_POINTS = 2_000;
const CREDITS_PER_YUAN = 10;
const CREDENTIAL_SECRET_ENV = 'MODEL_ROUTE_CREDENTIAL_SECRET';
export const ROUTE_QUALITIES = Object.freeze(['480p', '720p', '1080p', '4k']);
const ROUTE_4K_MODEL_IDS = Object.freeze(['seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-value', 'seedance-2.6', 'seedance-2.6-value']);
export const MINIMAX_ROUTE_MODEL_ID = 'minimax-h3-15s';
const MINIMAX_ROUTE_QUALITIES = Object.freeze(['480p', '768p', '1088p', '1440p']);
// Models offered only at these two resolutions, without a 720p tier.
const ROUTE_QUALITIES_480P_1080P = Object.freeze(['480p', '1080p']);
const ROUTE_480P_1080P_MODEL_IDS = Object.freeze(['kling-4.5', 'kling-4.5-value']);
// Muse 2.0 renders only at 720p.
const ROUTE_QUALITIES_720P = Object.freeze(['720p']);
const ROUTE_720P_MODEL_IDS = Object.freeze(['muse-2.0', 'muse-2.0-value']);
const MUSE_ROUTE_DURATIONS = Object.freeze(Array.from({ length: 27 }, (_, index) => index + 4));
// Seedance 2.6 starts at 720p: the full model adds 1080p and 4K, Flash stops at 1080p.
const ROUTE_QUALITIES_720P_1080P_4K = Object.freeze(['720p', '1080p', '4k']);
const ROUTE_QUALITIES_720P_1080P = Object.freeze(['720p', '1080p']);
const SEEDANCE_26_ROUTE_MODEL_IDS = Object.freeze(['seedance-2.6', 'seedance-2.6-value']);
const SEEDANCE_26_FLASH_ROUTE_MODEL_IDS = Object.freeze(['seedance-2.6-flash', 'seedance-2.6-flash-value']);
const SEEDANCE_26_ROUTE_DURATIONS = Object.freeze(Array.from({ length: 42 }, (_, index) => index + 4));
export const AUTODL_ROUTE_ADAPTER = 'autodl-comfyui';
export const VIDEO_ROUTE_ADAPTER_TYPES = Object.freeze(['diw-video', 'wj-video', 'cntcn-video', 'yk-video', AUTODL_ROUTE_ADAPTER]);
// Channels whose API can take a first frame, or a first and a last frame.
export const FIRST_LAST_ROUTE_ADAPTER_TYPES = Object.freeze(['diw-video', 'wj-video', 'yk-video']);
export function routeSupportsGenerationType(route, generationType) {
  const type = String(generationType || '').toUpperCase();
  const channel = kling45Channel(route?.adapterType, route?.upstreamModelId);
  // Some use reference images as first and last frame, or show them on screen.
  if (type === 'REFERENCE') return channel?.references !== false;
  if (type !== 'FIRST&LAST') return true;
  return FIRST_LAST_ROUTE_ADAPTER_TYPES.includes(route?.adapterType) && channel?.frames !== false;
}
// Image channels share the credential store with video channels; each image
// protocol is served by its own provider adapter (see lib/image-routes.mjs).
export const IMAGE_ROUTE_ADAPTER_TYPES = Object.freeze(['tuzi-image', 'wj-image', 'duomi-image', 'yk-image', 'ttapi-image', 'apilio-image', 'ephone-image', 'diw-image', 'mjapi-image']);
export const ROUTE_ADAPTER_TYPES = Object.freeze([...VIDEO_ROUTE_ADAPTER_TYPES, ...IMAGE_ROUTE_ADAPTER_TYPES]);
export function isImageAdapterType(adapterType) { return IMAGE_ROUTE_ADAPTER_TYPES.includes(adapterType); }

const baseUrls = {
  yk: String(process.env.YK_API_BASE || '').trim().replace(/\/+$/, ''),
  diw: String(process.env.DIW_API_BASE || 'https://mjnewapi.unmau.com').replace(/\/$/, ''),
  wj: String(process.env.WJ_API_BASE || 'https://www.weijinapi.top').replace(/\/$/, ''),
  cntcn: String(process.env.CNTCN_API_BASE || '').trim().replace(/\/$/, ''),
  autodl: String(process.env.AUTODL_API_BASE || 'https://autodl.art').replace(/\/$/, ''),
  tuzi: String(process.env.TUZI_API_BASE || 'https://api.tu-zi.com').replace(/\/$/, ''),
  duomi: String(process.env.DUOMI_API_BASE || 'https://duomiapi.com').replace(/\/$/, ''),
  ttapi: String(process.env.TTAPI_API_BASE || 'https://api.ttapi.io').replace(/\/$/, ''),
  // Its Midjourney interface sits next to /v1, not below it.
  apilio: String(process.env.APILIO_API_BASE || 'https://api.apilio.ai').replace(/\/+(?:v1\/*)?$/, ''),
  // Our own Midjourney account, behind a gateway that speaks the same interface as Tuzi.
  mjapi: String(process.env.MJAPI_API_BASE || 'https://mjapi.guguai.xyz').replace(/\/+$/, ''),
  ephone: String(process.env.EPHONE_API_BASE || 'https://api.ephone.ai').replace(/\/+(?:v1\/*)?$/, ''),
};
const autodlMinimaxWorkflowId = process.env.AUTODL_MINIMAX_H3_15S_WORKFLOW_ID || process.env.AUTODL_MINIMAX_H3_ID || 'minimax_h3_image_audio_to_video_v2_15s';

const MODEL_ROUTE_CHANNELS = Object.freeze([
  { id: 'yk-main', label: 'YK · 主 Key', provider: 'yk', adapterType: 'yk-video', baseUrl: baseUrls.yk, envKey: 'YK_API_KEY' },
  { id: 'diw-main', label: 'DIW · 主 Key', provider: 'diw', adapterType: 'diw-video', baseUrl: baseUrls.diw, envKey: 'DIW_KEY' },
  { id: 'wj-tjwd', label: 'WJ · TJWD Key', provider: 'wj', adapterType: 'wj-video', baseUrl: baseUrls.wj, envKey: 'WJ_TJWD_KEY' },
  { id: 'wj-py900', label: 'WJ · PY900 Key', provider: 'wj', adapterType: 'wj-video', baseUrl: baseUrls.wj, envKey: 'WJ_SD_PY_900_KEY' },
  { id: 'cntcn-main', label: 'CNTCN · 主 Key', provider: 'cntcn', adapterType: 'cntcn-video', baseUrl: baseUrls.cntcn, envKey: 'CNTCN_KEY' },
  { id: 'autodl-main', label: 'AutoDL · 主 Key', provider: 'autodl', adapterType: AUTODL_ROUTE_ADAPTER, baseUrl: baseUrls.autodl, envKey: 'AUTODL_COMFYUI_KEY' },
  { id: 'tuzi-image', label: 'Tuzi · 图像 Key', provider: 'tuzi', adapterType: 'tuzi-image', baseUrl: baseUrls.tuzi, envKey: 'TUZI_DEFAULT_API_KEY' },
  { id: 'wj-image', label: 'WJ · 图像 Key', provider: 'wj', adapterType: 'wj-image', baseUrl: baseUrls.wj, envKey: 'WJ_IMAGE_KEY' },
  { id: 'duomi-image', label: 'Duomi · 图像 Key', provider: 'duomi', adapterType: 'duomi-image', baseUrl: baseUrls.duomi, envKey: 'DUOMI_API_KEY' },
  { id: 'yk-image', label: 'YK · 图像 Key', provider: 'yk', adapterType: 'yk-image', baseUrl: baseUrls.yk, envKey: 'YK_API_KEY' },
  { id: 'ttapi-image', label: 'TTAPI · 图像 Key', provider: 'ttapi', adapterType: 'ttapi-image', baseUrl: baseUrls.ttapi, envKey: 'TTAPI_API_KEY' },
  { id: 'apilio-image', label: 'Apilio · 图像 Key', provider: 'apilio', adapterType: 'apilio-image', baseUrl: baseUrls.apilio, envKey: 'APILIO_API_KEY' },
  { id: 'ephone-image', label: 'ePhone · 图像 Key', provider: 'ephone', adapterType: 'ephone-image', baseUrl: baseUrls.ephone, envKey: 'EPHONE_API_KEY' },
  { id: 'mjapi-image', label: '自建 MJ · 图像 Key', provider: 'mjapi', adapterType: 'mjapi-image', baseUrl: baseUrls.mjapi, envKey: 'MJAPI_API_KEY' },
  { id: 'diw-image', label: 'DIW · 图像 Key', provider: 'diw', adapterType: 'diw-image', baseUrl: baseUrls.diw, envKey: 'DIW_KEY' },
]);

// Historical IDs remain accepted by API clients and stored jobs.
export const SEEDANCE_ROUTE_MODEL_IDS = Object.freeze({ TEXT: 'seedance-2.0-text', IMAGE: 'seedance-2.0-img' });
const ROUTE_MODEL_ID_ALIASES = Object.freeze(Object.fromEntries([
  'seedance-2.0-text', 'seedance-2.0-img', 'seedance2.0_text', 'seedance2.0_img', 'seedance-2.0_text', 'seedance-2.0_img',
].map(id => [id, 'seedance-2.0'])));

const platformCapabilities = Object.freeze({
  'wan-3.0-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'wan-3.0': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'happywan': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'happywan-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'kling-4.0': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'kling-4.5': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 2, video: 0, audio: 0 }),
  'kling-4.5-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 2, video: 0, audio: 0 }),
  // Meta Muse Video 2: any whole second from 4 to 30, six ratios, up to 20 images, 5 videos and 5 audio clips.
  'muse-2.0': Object.freeze({ duration: 30, durations: MUSE_ROUTE_DURATIONS, ratios: VIDEO_ASPECT_RATIOS, image: 20, video: 5, audio: 5 }),
  'muse-2.0-value': Object.freeze({ duration: 30, durations: MUSE_ROUTE_DURATIONS, ratios: VIDEO_ASPECT_RATIOS, image: 20, video: 5, audio: 5 }),
  'seedance-2.0': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.0-mini-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.0-mini': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.0-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.5-value': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 30, video: 10, audio: 10 }),
  'seedance-2.0-fast-value': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.0-fast': Object.freeze({ duration: 15, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.5': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 30, video: 10, audio: 10 }),
  'seedance-2.5-slow': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 30, video: 10, audio: 10 }),
  'seedance-2.5-flash': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 30, video: 10, audio: 10 }),
  'magi-2': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  'seedance-2.5-flash-value': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 30, video: 10, audio: 10 }),
  'magi-2-value': Object.freeze({ duration: 30, ratios: ['16:9', '9:16', '1:1'], image: 9, video: 3, audio: 3 }),
  // Seedance 2.6: 4–45 seconds, up to 50 images, 10 videos and 10 audio clips.
  'seedance-2.6': Object.freeze({ duration: 45, durations: SEEDANCE_26_ROUTE_DURATIONS, ratios: ['16:9', '9:16', '1:1'], image: 50, video: 10, audio: 10 }),
  'seedance-2.6-value': Object.freeze({ duration: 45, durations: SEEDANCE_26_ROUTE_DURATIONS, ratios: ['16:9', '9:16', '1:1'], image: 50, video: 10, audio: 10 }),
  'seedance-2.6-flash': Object.freeze({ duration: 45, durations: SEEDANCE_26_ROUTE_DURATIONS, ratios: ['16:9', '9:16', '1:1'], image: 50, video: 10, audio: 10 }),
  'seedance-2.6-flash-value': Object.freeze({ duration: 45, durations: SEEDANCE_26_ROUTE_DURATIONS, ratios: ['16:9', '9:16', '1:1'], image: 50, video: 10, audio: 10 }),
  [MINIMAX_ROUTE_MODEL_ID]: Object.freeze({ duration: 15, durations: Array.from({ length: 15 }, (_, index) => index + 1), ratios: ['16:9', '9:16'], image: 9, video: 0, audio: 3 }),
});

const route = (id, logicalModelId, displayName, provider, adapterType, baseUrl, credentialId, upstreamModelId, quality, priority, costYuan, capabilities = {}, { billingUnit = 'request', salePriceYuan = null } = {}) => ({
  id, logicalModelId, displayName, provider, adapterType, baseUrl, credentialId, upstreamModelId, quality,
  durationSeconds: platformCapabilities[logicalModelId].duration,
  priority,
  costFen: Math.round(Number(costYuan) * 100),
  billingUnit,
  salePriceYuan,
  capabilities: { ...platformCapabilities[logicalModelId], ...capabilities },
});

export const DEFAULT_MODEL_ROUTES = Object.freeze([
  route('sd20-480-diw-nd', 'seedance-2.0', 'DIW · ND 480p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'nd-seedance-2.0 480p', '480p', 1, 2.15),
  route('sd20-480-wj-select-value', 'seedance-2.0', 'WJ · Select Value 480p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.0-select-value-480p', '480p', 2, 2.8, { ratios: ['16:9', '9:16'] }),
  route('sd20-480-diw-pd', 'seedance-2.0', 'DIW · PD 933 480p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'pd-seedance-2.0 480P 933', '480p', 3, 2.8),
  route('sd20-480-diw-ud', 'seedance-2.0', 'DIW · UD 480p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'ud-seedance 2.0-480p', '480p', 4, 2.5),
  route('sd20-480-wj-stable-full', 'seedance-2.0', 'WJ · Stable Full 480p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.0-stable-full-480p', '480p', 5, 3.5),

  // CD accepts reference-driven generation only. Keep it out of text-mode
  // selection so the provider does not reject a valid text request later.
  route('sd20-720-diw-cd', 'seedance-2.0', 'DIW · CD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'cd-seedance 2.0 720p', '720p', 1, 2, { minImage: 1 }),
  route('sd20-720-diw-md', 'seedance-2.0', 'DIW · MD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'md-seedance-2.0-720p', '720p', 2, 2),
  route('sd20-720-diw-vd', 'seedance-2.0', 'DIW · VD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'vd-seedance-2.0-720p', '720p', 3, 2.5),
  route('sd20-720-diw-ed', 'seedance-2.0', 'DIW · ED 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'ed-seedance 2.0 720p', '720p', 4, 3),
  route('sd20-720-diw-nd', 'seedance-2.0', 'DIW · ND 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'nd-seedance-2.0 720p', '720p', 5, 3.5),
  route('sd20-720-wj-py900', 'seedance-2.0', 'WJ · PY 900', 'wj', 'wj-video', baseUrls.wj, 'wj-py900', 'seedance2.0-900-3', '720p', 6, 1.8, { ratios: ['16:9', '9:16', '1:1'], image: 9, video: 0, audio: 0 }),
  route('sd20-720-wj-stable-900', 'seedance-2.0', 'WJ · Stable 900 720p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.0-stable-900-720p', '720p', 7, 3.4, { ratios: ['16:9', '9:16'], image: 9, video: 0, audio: 0 }),
  route('sd20-720-wj-select-full', 'seedance-2.0', 'WJ · Select Full 720p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.0-select-full-720p', '720p', 8, 3.5),
  route('sd20-720-diw-ud', 'seedance-2.0', 'DIW · UD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'ud-seedance 2.0-720p', '720p', 9, 3.5),
  route('sd20-720-cntcn-c', 'seedance-2.0', 'CNTCN · 933 C', 'cntcn', 'cntcn-video', baseUrls.cntcn, 'cntcn-main', '933qudao-c', '720p', 10, 4.2),
  route('sd20-720-cntcn-e', 'seedance-2.0', 'CNTCN · 933 E', 'cntcn', 'cntcn-video', baseUrls.cntcn, 'cntcn-main', '933qudao-e', '720p', 11, 4.5),

  route('sd20-fast-720-diw-ed', 'seedance-2.0-fast', 'DIW · ED Fast 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'ed-seedance 2.0 fast 720p', '720p', 1, 1.5),

  route('sd25-480-diw-vd', 'seedance-2.5', 'DIW · VD 480p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'vd-seedance-2.5-480p', '480p', 1, 4.5),
  route('sd25-480-diw-yd', 'seedance-2.5', 'DIW · YD 480p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'yd-seedance-2.5-480p', '480p', 2, 13.5),
  route('sd25-480-wj-30s', 'seedance-2.5', 'WJ · Stable 30s 480p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.5-stable-480p-30s', '480p', 3, 12),
  route('sd25-480-wj-stable', 'seedance-2.5', 'WJ · Stable 480p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.5-stable-480p', '480p', 4, 16.8),

  route('sd25-720-diw-vd', 'seedance-2.5', 'DIW · VD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'vd-seedance-2.5-720p', '720p', 1, 6),
  route('sd25-720-wj-facefree', 'seedance-2.5', 'WJ · Facefree 30s 720p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.5-stable-max-facefree-30s-720p', '720p', 2, 17, { ratios: ['16:9', '9:16'] }),
  route('sd25-720-wj-stable-max', 'seedance-2.5', 'WJ · Stable Max 720p', 'wj', 'wj-video', baseUrls.wj, 'wj-tjwd', 'seedance2.5-stable-max-720p', '720p', 3, 23.1, { ratios: ['16:9', '9:16'] }),
  route('sd25-720-diw-yd', 'seedance-2.5', 'DIW · YD 720p', 'diw', 'diw-video', baseUrls.diw, 'diw-main', 'yd-seedance-2.5-720p', '720p', 4, 27),

  // Minimax was served by a single AutoDL workflow before it joined the route
  // pool. Seed that workflow so existing users keep the same model and price.
  route('mmh3-768-autodl', MINIMAX_ROUTE_MODEL_ID, 'AutoDL · Minimax H3 768p', 'autodl', AUTODL_ROUTE_ADAPTER, baseUrls.autodl, 'autodl-main', autodlMinimaxWorkflowId, '768p', 1, 0, {}, { billingUnit: 'second', salePriceYuan: MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY['768p'].amount / CREDITS_PER_YUAN }),
  route('mmh3-480-autodl', MINIMAX_ROUTE_MODEL_ID, 'AutoDL · Minimax H3 480p', 'autodl', AUTODL_ROUTE_ADAPTER, baseUrls.autodl, 'autodl-main', autodlMinimaxWorkflowId, '480p', 1, 0, {}, { billingUnit: 'second', salePriceYuan: MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY['480p'].amount / CREDITS_PER_YUAN }),
]);

const defaultsById = new Map(DEFAULT_MODEL_ROUTES.map(item => [item.id, item]));

function publicRouteModelId(logicalModelId) {
  return normalizeRouteModelId(logicalModelId);
}

export function modelRouteQualities(logicalModelId) {
  if (publicRouteModelId(logicalModelId) === MINIMAX_ROUTE_MODEL_ID) return MINIMAX_ROUTE_QUALITIES;
  if (ROUTE_480P_1080P_MODEL_IDS.includes(publicRouteModelId(logicalModelId))) return ROUTE_QUALITIES_480P_1080P;
  if (ROUTE_720P_MODEL_IDS.includes(publicRouteModelId(logicalModelId))) return ROUTE_QUALITIES_720P;
  if (SEEDANCE_26_ROUTE_MODEL_IDS.includes(publicRouteModelId(logicalModelId))) return ROUTE_QUALITIES_720P_1080P_4K;
  if (SEEDANCE_26_FLASH_ROUTE_MODEL_IDS.includes(publicRouteModelId(logicalModelId))) return ROUTE_QUALITIES_720P_1080P;
  const supports1080p = ['wan-3.0', 'wan-3.0-value', 'happywan', 'happywan-value', 'kling-4.0', 'seedance-2.0', 'seedance-2.0-mini', 'seedance-2.0-mini-value', 'seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-flash', 'magi-2', 'seedance-2.5-flash-value', 'magi-2-value', 'seedance-2.0-value', 'seedance-2.5-value'].includes(publicRouteModelId(logicalModelId));
  const supports4k = ROUTE_4K_MODEL_IDS.includes(publicRouteModelId(logicalModelId));
  return ROUTE_QUALITIES.filter(quality => quality === '4k' ? supports4k : quality !== '1080p' || supports1080p);
}

export function isRouteModel(logicalModelId) {
  return Boolean(platformCapabilities[normalizeRouteModelId(logicalModelId)]);
}

function routeDefaultDurations(logicalModelId) {
  const capabilities = platformCapabilities[logicalModelId];
  return capabilities.durations || [capabilities.duration];
}

function normalizeRouteModelId(logicalModelId) {
  const requested = String(logicalModelId || '').trim().toLowerCase();
  return ROUTE_MODEL_ID_ALIASES[requested] || requested;
}

function credentialSecret() {
  // MEDIA_PROXY_SECRET is already a required server-side secret in deployed
  // environments; the dedicated variable is preferred for key isolation.
  return String(process.env[CREDENTIAL_SECRET_ENV] || process.env.MEDIA_PROXY_SECRET || '').trim();
}

function credentialCryptoKey() {
  const secret = credentialSecret();
  if (!secret) throw Object.assign(new Error(`未配置 ${CREDENTIAL_SECRET_ENV}，无法保存渠道 API Key`), { statusCode: 503 });
  return createHash('sha256').update(`gugu:model-route-credential:${secret}`).digest();
}

function encryptCredential(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', credentialCryptoKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value)), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ciphertext.toString('base64url')}`;
}

function decryptCredential(value) {
  const [version, ivText, tagText, ciphertextText] = String(value || '').split(':');
  if (version !== 'v1' || !ivText || !tagText || !ciphertextText) return '';
  try {
    const decipher = createDecipheriv('aes-256-gcm', credentialCryptoKey(), Buffer.from(ivText, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextText, 'base64url')), decipher.final()]).toString('utf8');
  } catch { return ''; }
}

function keyHint(value) {
  const key = String(value || '');
  return key ? `${'•'.repeat(Math.max(0, Math.min(12, key.length - 4)))}${key.slice(-4)}` : '';
}

function credentialFromRow(row) {
  if (!row) return null;
  return {
    id: row.id, channelName: row.channel_name, label: row.label, provider: row.provider,
    adapterType: row.adapter_type, baseUrl: row.base_url, envKey: row.env_key || '',
    enabled: Boolean(row.enabled), version: row.version, updatedBy: row.updated_by, updatedAt: row.updated_at,
    configured: Boolean((row.api_key_ciphertext && decryptCredential(row.api_key_ciphertext)) || (row.env_key && process.env[row.env_key])),
    keyHint: row.api_key_hint || (row.env_key && process.env[row.env_key] ? keyHint(process.env[row.env_key]) : ''),
  };
}

function credentialRow(id) {
  return sql('SELECT * FROM model_route_credentials WHERE id = :id').get({ id });
}

export function routeCredential(credentialId, env = process.env) {
  const row = credentialRow(credentialId);
  if (row) {
    const stored = decryptCredential(row.api_key_ciphertext);
    if (stored) return stored.trim();
    return row.env_key ? String(env[row.env_key] || '').trim() : '';
  }
  const registry = {
    'diw-main': env.DIW_KEY,
    'wj-tjwd': env.WJ_TJWD_KEY,
    'wj-py900': env.WJ_SD_PY_900_KEY,
    'cntcn-main': env.CNTCN_KEY,
    'autodl-main': env.AUTODL_COMFYUI_KEY,
    'tuzi-image': env.TUZI_DEFAULT_API_KEY,
    'wj-image': env.WJ_IMAGE_KEY,
    'duomi-image': env.DUOMI_API_KEY,
    'yk-image': env.YK_API_KEY,
    'ttapi-image': env.TTAPI_API_KEY,
    'apilio-image': env.APILIO_API_KEY,
    'ephone-image': env.EPHONE_API_KEY,
    'diw-image': env.DIW_KEY,
    'mjapi-image': env.MJAPI_API_KEY,
  };
  return String(registry[credentialId] || '').trim();
}

function now() { return new Date().toISOString(); }
function parseJson(value, fallback = null) { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } }
// 成本（分） × 1.2 ÷ 0.1 元/积分 = 积分售价，再换算为 microcredits。
function saleMicroFromCostFen(costFen) { return Math.round(costFen * (10_000 + MARKUP_BASIS_POINTS) * CREDITS_PER_YUAN); }
function saleMicroFromFen(salePriceFen) { return Math.round(salePriceFen * 100_000); }

function channelById(id) {
  const row = credentialRow(id);
  if (row) return { id: row.id, label: `${row.channel_name} · ${row.label}`, provider: row.provider, adapterType: row.adapter_type, baseUrl: row.base_url, envKey: row.env_key || '' };
  return MODEL_ROUTE_CHANNELS.find(item => item.id === id) || null;
}

/** A channel key with its connection details, or null. Used by image routes. */
export function modelRouteChannel(id) {
  const row = credentialRow(id);
  if (row) return { id: row.id, label: `${row.channel_name} · ${row.label}`, channelName: row.channel_name, provider: row.provider, adapterType: row.adapter_type, baseUrl: row.base_url, enabled: Boolean(row.enabled) };
  const item = MODEL_ROUTE_CHANNELS.find(channel => channel.id === id);
  return item ? { ...item, channelName: item.label.split(' · ')[0], enabled: true } : null;
}

function upstreamModelIdText(value) {
  const text = requiredText(value, '上游模型 ID');
  if (/[,，、;；\r\n]/.test(text)) throw Object.assign(new Error('上游模型 ID 只能填写一个，不能包含逗号或换行'), { statusCode: 400 });
  return text;
}

// A route's name always follows its current channel, key and upstream model
// ID, so it is derived from them instead of being kept as a separate value.
function routeDisplayNameFor(credentialId, upstreamModelId) {
  const channel = channelById(credentialId);
  return [channel?.label || credentialId, upstreamModelId].filter(Boolean).join(' · ');
}

function syncRouteDisplayNames({ credentialId = null, routeId = null } = {}) {
  const rows = routeId ? sql('SELECT id, credential_id, upstream_model_id, display_name FROM model_routes WHERE id=:routeId').all({ routeId })
    : credentialId ? sql('SELECT id, credential_id, upstream_model_id, display_name FROM model_routes WHERE credential_id=:credentialId').all({ credentialId })
      : sql('SELECT id, credential_id, upstream_model_id, display_name FROM model_routes').all();
  const update = sql('UPDATE model_routes SET display_name=:displayName WHERE id=:id');
  for (const row of rows) {
    const displayName = routeDisplayNameFor(row.credential_id, row.upstream_model_id);
    if (displayName !== row.display_name) update.run({ id: row.id, displayName });
  }
}

function requiredText(value, label, maxLength = 300) {
  const text = String(value ?? '').trim();
  if (!text || text.length > maxLength) throw Object.assign(new Error(`${label}不能为空且不能超过 ${maxLength} 个字符`), { statusCode: 400 });
  return text;
}

function routeNumbers({ priority, costYuan, salePriceYuan }, { requireSalePrice = false } = {}) {
  const normalizedPriority = priority === undefined ? undefined : Number(priority);
  const normalizedCost = costYuan === undefined ? undefined : Number(costYuan);
  const normalizedSale = salePriceYuan === undefined || salePriceYuan === null || salePriceYuan === '' ? null : Number(salePriceYuan);
  if (normalizedPriority === undefined) throw Object.assign(new Error('优先级不能为空'), { statusCode: 400 });
  if (normalizedCost === undefined) throw Object.assign(new Error('成本价格不能为空'), { statusCode: 400 });
  if (normalizedPriority !== undefined && (!Number.isSafeInteger(normalizedPriority) || normalizedPriority < 1 || normalizedPriority > 1000)) throw Object.assign(new Error('优先级必须是 1–1000 的整数'), { statusCode: 400 });
  if (normalizedCost !== undefined && (!Number.isFinite(normalizedCost) || normalizedCost < 0 || normalizedCost > 100000)) throw Object.assign(new Error('成本价格无效'), { statusCode: 400 });
  if (requireSalePrice && normalizedSale === null) throw Object.assign(new Error('用户价格不能为空'), { statusCode: 400 });
  if (normalizedSale !== null && (!Number.isFinite(normalizedSale) || normalizedSale < 0 || normalizedSale > 100000)) throw Object.assign(new Error('用户价格无效'), { statusCode: 400 });
  return {
    priority: normalizedPriority,
    costYuan: normalizedCost,
    costFen: normalizedCost === undefined ? undefined : Math.round(normalizedCost * 100_000_000) / 1_000_000,
    salePriceYuan: normalizedSale,
    salePriceFen: normalizedSale === null ? null : Math.round(normalizedSale * 100_000_000) / 1_000_000,
  };
}

function normalizeDurations(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.trim().split(/[，,、\s]+/) : [];
  if (!values.length || values.some(item => !Number.isSafeInteger(Number(item)) || Number(item) <= 0 || Number(item) > 3600)) throw Object.assign(new Error('请填写 1～3600 之间的整数秒数，多个秒数用逗号分隔'), { statusCode: 400 });
  return [...new Set(values.map(Number))].sort((a, b) => a - b);
}

function rowToRoute(row) {
  if (!row) return null;
  const fallback = defaultsById.get(row.id)?.capabilities || platformCapabilities[normalizeRouteModelId(row.logical_model_id)] || {};
  const details = parseJson(row.catalog_details_json, null);
  const liveCapabilities = details ? {
    duration: Array.isArray(details.durations_seconds) && details.durations_seconds.length ? null : undefined,
    durations: details.durations_seconds,
    ratios: details.ratios,
    image: details.max_images,
    video: details.max_videos,
    audio: details.max_audios,
    audioRequiresImage: details.audio_requires_image,
  } : null;
  const capabilities = { ...fallback };
  if (liveCapabilities) {
    if (Array.isArray(liveCapabilities.durations)) capabilities.durations = liveCapabilities.durations.map(Number);
    if (Array.isArray(liveCapabilities.ratios)) capabilities.ratios = fallback.ratios.filter(item => liveCapabilities.ratios.includes(item));
    for (const field of ['image', 'video', 'audio']) if (Number.isFinite(Number(liveCapabilities[field]))) capabilities[field] = Math.min(Number(fallback[field]), Number(liveCapabilities[field]));
    if (typeof liveCapabilities.audioRequiresImage === 'boolean') capabilities.audioRequiresImage = liveCapabilities.audioRequiresImage;
  }
  const configured = parseJson(row.capabilities_json, null);
  if (configured) Object.assign(capabilities, configured);
  capabilities.durations = normalizeDurations(parseJson(row.durations_json, null) || (capabilities.durations?.length ? capabilities.durations : [row.duration_seconds]));
  // billing_unit describes legacy stored prices; billing_mode controls cost and customer charges.
  // Keeping these separate preserves historical per-second prices without rewriting them.
  const divisor = row.billing_unit === 'second' ? 1 : row.duration_seconds;
  const salePriceConfigured = row.sale_price_fen !== null && row.sale_price_fen !== undefined;
  const salePriceMicro = salePriceConfigured ? saleMicroFromFen(Number(row.sale_price_fen) / divisor) : saleMicroFromCostFen(row.cost_fen / divisor);
  const salePriceCredits = salePriceConfigured ? Number(row.sale_price_fen) / divisor / 10 : saleMicroFromCostFen(row.cost_fen) / divisor / 1_000_000;
  const salePriceYuan = salePriceConfigured ? Number(row.sale_price_fen) / divisor / 100 : salePriceCredits / CREDITS_PER_YUAN;
  return {
    id: row.id, logicalModelId: row.logical_model_id, routeModelId: row.logical_model_id,
    publicModelId: publicRouteModelId(row.logical_model_id),
    inputMode: '',
    displayName: row.display_name,
    provider: row.provider, adapterType: row.adapter_type, baseUrl: row.base_url,
    credentialId: row.credential_id, upstreamModelId: row.upstream_model_id,
    quality: row.quality, durationSeconds: row.duration_seconds, priority: row.priority,
    costFen: row.cost_fen / divisor, costYuan: row.cost_fen / divisor / 100,
    durations: capabilities.durations, billingUnit: row.billing_mode || 'second',
    salePriceConfigured, salePriceMicro, salePriceCredits, salePriceYuan,
    adminEnabled: Boolean(row.admin_enabled), catalogStatus: row.catalog_status,
    catalogMessage: row.catalog_message || '', catalogDetails: details,
    catalogCheckedAt: row.catalog_checked_at, consecutiveFailures: row.consecutive_failures,
    runtimeFailures: Number(row.runtime_failures || 0),
    autoDisabled: !row.admin_enabled && Boolean(row.auto_disabled_at),
    autoDisabledAt: row.auto_disabled_at || null, autoDisabledReason: row.auto_disabled_reason || '',
    autoDisableCount: Number(row.auto_disable_count || 0), autoRetryAt: row.auto_retry_at || null,
    textPlaceholderImage: Boolean(row.text_placeholder_image),
    version: row.version, updatedBy: row.updated_by, updatedAt: row.updated_at,
    capabilities,
  };
}

export function listModelRouteChannels() {
  const rows = sql('SELECT * FROM model_route_credentials ORDER BY channel_name, id').all();
  return rows.length ? rows.map(row => ({
    id: row.id, label: `${row.channel_name} · ${row.label}`, channelName: row.channel_name,
    provider: row.provider, adapterType: row.adapter_type, baseUrl: row.base_url, envKey: row.env_key || '',
    enabled: Boolean(row.enabled), configured: Boolean(routeCredential(row.id)), keyHint: credentialFromRow(row)?.keyHint || '', version: row.version,
  })) : MODEL_ROUTE_CHANNELS.map(item => ({ id: item.id, label: item.label, channelName: item.label.split(' · ')[0], provider: item.provider, adapterType: item.adapterType, baseUrl: item.baseUrl, envKey: item.envKey, enabled: true, configured: Boolean(routeCredential(item.id)), keyHint: keyHint(process.env[item.envKey]) }));
}

function normalizeHttpUrl(value) {
  const text = requiredText(value, 'API Base URL', 500).replace(/\/$/, '');
  let parsed;
  try { parsed = new URL(text); } catch { throw Object.assign(new Error('API Base URL 格式无效'), { statusCode: 400 }); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw Object.assign(new Error('API Base URL 必须使用 HTTP 或 HTTPS'), { statusCode: 400 });
  return text;
}

function credentialInput(input, { partial = false } = {}) {
  const result = {};
  if (!partial || input.channelName !== undefined) result.channelName = requiredText(input.channelName, '渠道名称', 100);
  if (!partial || input.label !== undefined) result.label = requiredText(input.label, 'Key 名称', 100);
  if (!partial || input.provider !== undefined) result.provider = requiredText(input.provider, 'Provider', 80).toLowerCase();
  if (!partial || input.adapterType !== undefined) {
    result.adapterType = requiredText(input.adapterType, '接口适配类型', 80);
    if (!ROUTE_ADAPTER_TYPES.includes(result.adapterType)) throw Object.assign(new Error('接口适配类型暂不支持'), { statusCode: 400 });
  }
  if (!partial || input.baseUrl !== undefined) result.baseUrl = normalizeHttpUrl(input.baseUrl);
  if (!partial || input.enabled !== undefined) {
    result.enabled = input.enabled === undefined ? true : input.enabled;
    if (typeof result.enabled !== 'boolean') throw Object.assign(new Error('启用状态无效'), { statusCode: 400 });
  }
  if (!partial || input.apiKey !== undefined) {
    const key = String(input.apiKey ?? '').trim();
    if (!partial && !key) throw Object.assign(new Error('API Key 不能为空'), { statusCode: 400 });
    if (key) { if (key.length > 2000) throw Object.assign(new Error('API Key 过长'), { statusCode: 400 }); result.apiKey = key; }
  }
  return result;
}

export function createModelRouteCredential(input, { actorUserId, audit = {} } = {}) {
  return tx(() => {
    const values = credentialInput(input);
    const id = `credential-${randomUUID()}`;
    const updatedAt = now();
    sql(`INSERT INTO model_route_credentials(id, channel_name, label, provider, adapter_type, base_url, api_key_ciphertext, api_key_hint, enabled, updated_by, updated_at)
      VALUES(:id, :channelName, :label, :provider, :adapterType, :baseUrl, :ciphertext, :hint, :enabled, :actorUserId, :updatedAt)`).run({
      id, channelName: values.channelName, label: values.label, provider: values.provider, adapterType: values.adapterType,
      baseUrl: values.baseUrl, ciphertext: encryptCredential(values.apiKey), hint: keyHint(values.apiKey), enabled: values.enabled ? 1 : 0, actorUserId: actorUserId || null, updatedAt,
    });
    const after = credentialFromRow(credentialRow(id));
    appendAuditEvent({ actorUserId, action: 'model_route_credential.create', targetType: 'model_route_credential', targetId: id, after, ...audit });
    return after;
  });
}

export function updateModelRouteCredential(id, patch, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    const beforeRow = credentialRow(id);
    if (!beforeRow) throw Object.assign(new Error('渠道 Key 不存在'), { statusCode: 404 });
    if (expectedVersion !== null && Number(expectedVersion) !== beforeRow.version) throw Object.assign(new Error('渠道 Key 已被其他管理员修改，请刷新后重试'), { statusCode: 409 });
    const values = credentialInput(patch, { partial: true });
    const merged = {
      channelName: values.channelName ?? beforeRow.channel_name, label: values.label ?? beforeRow.label,
      provider: values.provider ?? beforeRow.provider, adapterType: values.adapterType ?? beforeRow.adapter_type,
      baseUrl: values.baseUrl ?? beforeRow.base_url, enabled: values.enabled ?? Boolean(beforeRow.enabled),
    };
    const changedConnection = merged.baseUrl !== beforeRow.base_url || merged.provider !== beforeRow.provider || merged.adapterType !== beforeRow.adapter_type;
    const ciphertext = values.apiKey ? encryptCredential(values.apiKey) : beforeRow.api_key_ciphertext;
    const hint = values.apiKey ? keyHint(values.apiKey) : beforeRow.api_key_hint;
    const updatedAt = now();
    sql(`UPDATE model_route_credentials SET channel_name=:channelName, label=:label, provider=:provider, adapter_type=:adapterType, base_url=:baseUrl,
      api_key_ciphertext=:ciphertext, api_key_hint=:hint, enabled=:enabled, version=version+1, updated_by=:actorUserId, updated_at=:updatedAt WHERE id=:id`).run({
      id, ...merged, ciphertext, hint, enabled: merged.enabled ? 1 : 0, actorUserId: actorUserId || null, updatedAt,
    });
    syncRouteDisplayNames({ credentialId: id });
    if (changedConnection) sql(`UPDATE model_routes SET provider=:provider, adapter_type=:adapterType, base_url=:baseUrl, catalog_status='unknown', catalog_message=NULL, catalog_details_json=NULL, catalog_checked_at=NULL, consecutive_failures=0, version=version+1, updated_at=:updatedAt WHERE credential_id=:id`).run({ id, provider: merged.provider, adapterType: merged.adapterType, baseUrl: merged.baseUrl, updatedAt });
    const after = credentialFromRow(credentialRow(id));
    appendAuditEvent({ actorUserId, action: 'model_route_credential.update', targetType: 'model_route_credential', targetId: id, before: credentialFromRow(beforeRow), after, ...audit });
    return after;
  });
}

function consolidateSeedanceRoutes(updatedAt) {
  const rows = sql("SELECT * FROM model_routes WHERE logical_model_id LIKE 'seedance%' ORDER BY updated_by IS NOT NULL DESC, updated_at DESC, version DESC, priority, id").all();
  const retained = new Map();
  const replacements = new Map();
  const changedPools = new Set();
  for (const row of rows) {
    const modelId = normalizeRouteModelId(row.logical_model_id);
    const pool = `${modelId}:${row.quality}`;
    const key = JSON.stringify([modelId, row.quality, row.credential_id, row.upstream_model_id]);
    const existing = retained.get(key);
    if (existing) {
      replacements.set(row.id, existing.id);
      changedPools.add(pool);
    } else {
      retained.set(key, row);
    }
    if (modelId !== row.logical_model_id) {
      changedPools.add(pool);
      sql('UPDATE model_routes SET logical_model_id=:modelId, version=version+1, updated_at=:updatedAt WHERE id=:id').run({ modelId, updatedAt, id: row.id });
    }
  }
  // Redirect foreign keys before removing duplicates. Keep their configuration
  // in the audit log and tombstone default IDs so startup cannot restore them.
  for (const [id, retainedId] of replacements) {
    sql('UPDATE model_route_policies SET forced_route_id=:retainedId, version=version+1, updated_at=:updatedAt WHERE forced_route_id=:id').run({ id, retainedId, updatedAt });
    appendAuditEvent({ action: 'model_route.consolidate', targetType: 'model_route', targetId: id, before: rows.find(row => row.id === id), after: { retainedId } });
    sql('INSERT INTO deleted_model_routes(id, deleted_at) VALUES(:id, :updatedAt) ON CONFLICT(id) DO NOTHING').run({ id, updatedAt });
    sql('DELETE FROM model_routes WHERE id=:id').run({ id });
  }
  const policies = sql("SELECT * FROM model_route_policies WHERE logical_model_id LIKE 'seedance%' ORDER BY updated_at DESC, version DESC, logical_model_id").all();
  for (const quality of ROUTE_QUALITIES) {
    const candidates = policies.filter(row => normalizeRouteModelId(row.logical_model_id) === 'seedance-2.0' && row.quality === quality);
    const legacy = candidates.filter(row => row.logical_model_id !== 'seedance-2.0');
    if (!legacy.length) continue;
    const selected = candidates.find(row => row.forced_route_id) || candidates[0];
    sql(`INSERT INTO model_route_policies(logical_model_id, quality, forced_route_id, version, updated_by, updated_at)
      VALUES('seedance-2.0', :quality, :forcedRouteId, :version, :updatedBy, :updatedAt)
      ON CONFLICT(logical_model_id, quality) DO UPDATE SET forced_route_id=excluded.forced_route_id, version=excluded.version, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
      .run({ quality, forcedRouteId: selected.forced_route_id, version: Math.max(...candidates.map(row => row.version)) + 1, updatedBy: selected.updated_by, updatedAt });
    for (const row of legacy) {
      appendAuditEvent({ action: 'model_route_policy.consolidate', targetType: 'model', targetId: `${row.logical_model_id}:${quality}`, before: row, after: { logicalModelId: 'seedance-2.0' } });
      sql('DELETE FROM model_route_policies WHERE logical_model_id=:modelId AND quality=:quality').run({ modelId: row.logical_model_id, quality });
    }
  }
  for (const pool of changedPools) {
    const [modelId, quality] = pool.split(':');
    const routes = sql('SELECT id, priority FROM model_routes WHERE logical_model_id=:modelId AND quality=:quality ORDER BY priority, id').all({ modelId, quality });
    routes.forEach((row, index) => {
      if (row.priority !== index + 1) sql('UPDATE model_routes SET priority=:priority, version=version+1, updated_at=:updatedAt WHERE id=:id').run({ id: row.id, priority: index + 1, updatedAt });
    });
  }
}

export function consolidateSeedanceModelRoutes() {
  return tx(() => consolidateSeedanceRoutes(now()));
}

// defaultSalePriceYuan(route) lets the caller keep the price users already
// pay when a model moves into the route pool; null keeps the seeded price.
export function ensureDefaultModelRoutes({ defaultSalePriceYuan = route => route.salePriceYuan } = {}) {
  const credentialInsert = sql(`INSERT INTO model_route_credentials(id, channel_name, label, provider, adapter_type, base_url, env_key, enabled, updated_at)
    VALUES(:id, :channelName, :label, :provider, :adapterType, :baseUrl, :envKey, 1, :updatedAt)
    ON CONFLICT(id) DO NOTHING`);
  const insert = sql(`INSERT INTO model_routes(id, logical_model_id, display_name, provider, adapter_type, base_url, credential_id, upstream_model_id, quality, duration_seconds, priority, cost_fen, sale_price_fen, billing_unit, admin_enabled, catalog_status, updated_at)
    VALUES(:id, :logicalModelId, :displayName, :provider, :adapterType, :baseUrl, :credentialId, :upstreamModelId, :quality, :durationSeconds, :priority, :costFen, :salePriceFen, :billingUnit, 1, 'unknown', :updatedAt)
    ON CONFLICT(id) DO NOTHING`);
  const createdAt = now();
  const defaultSalePriceFen = item => {
    const yuan = defaultSalePriceYuan(item) ?? item.salePriceYuan;
    return yuan === null || yuan === undefined || !Number.isFinite(Number(yuan)) ? null : Math.round(Number(yuan) * 100_000_000) / 1_000_000;
  };
  tx(() => {
    for (const item of MODEL_ROUTE_CHANNELS) credentialInsert.run({ id: item.id, channelName: item.label.split(' · ')[0], label: item.label.split(' · ').slice(1).join(' · ') || item.label, provider: item.provider, adapterType: item.adapterType, baseUrl: item.baseUrl, envKey: item.envKey, updatedAt: createdAt });
    for (const item of DEFAULT_MODEL_ROUTES.filter(item => !sql('SELECT id FROM deleted_model_routes WHERE id = :id').get({ id: item.id }))) insert.run({
      id: item.id, logicalModelId: item.logicalModelId, displayName: item.displayName,
      provider: item.provider, adapterType: item.adapterType, baseUrl: item.baseUrl,
      credentialId: item.credentialId, upstreamModelId: item.upstreamModelId,
      quality: item.quality, durationSeconds: item.durationSeconds, priority: item.priority,
      costFen: item.costFen, salePriceFen: defaultSalePriceFen(item), billingUnit: item.billingUnit, updatedAt: createdAt,
    });
    consolidateSeedanceRoutes(createdAt);
    syncRouteDisplayNames();
    for (const logicalModelId of Object.keys(platformCapabilities)) for (const quality of modelRouteQualities(logicalModelId)) {
      sql(`INSERT INTO model_route_policies(logical_model_id, quality, forced_route_id, version, updated_at) VALUES(:logicalModelId, :quality, NULL, 1, :updatedAt) ON CONFLICT(logical_model_id, quality) DO NOTHING`).run({ logicalModelId, quality, updatedAt: createdAt });
    }
  });
}

// Building the public catalog selects a route for every model, quality, ratio
// and reference combination. Without a snapshot each selection re-reads and
// re-parses the whole route table, which blocked the server for seconds.
let routeSnapshot = null;

/** Runs a synchronous read-only catalog build against one read of the route tables. */
export function withModelRouteSnapshot(build) {
  if (routeSnapshot) return build();
  routeSnapshot = { routes: null, policies: new Map() };
  try { return build(); } finally { routeSnapshot = null; }
}

export function listModelRoutes() {
  if (routeSnapshot) return routeSnapshot.routes ||= readModelRoutes();
  return readModelRoutes();
}

function readModelRoutes() {
  return sql('SELECT * FROM model_routes ORDER BY logical_model_id, quality, priority, id').all().map(rowToRoute);
}

export function modelRoute(id) { return rowToRoute(sql('SELECT * FROM model_routes WHERE id = :id').get({ id })); }

// Keeps priorities unique inside one (model pool, quality) group: the route
// being created or edited takes the requested priority and the others make
// room. Must run inside the caller's transaction.
function shiftRoutePriorities({ logicalModelId, quality, excludeId, from, to, actorUserId, updatedAt }) {
  const siblings = sql('SELECT id, priority FROM model_routes WHERE logical_model_id = :logicalModelId AND quality = :quality AND id <> :excludeId')
    .all({ logicalModelId, quality, excludeId })
    .map(row => ({ id: row.id, order: row.priority }));
  const reordered = planSortOrderShift(siblings, { from, to, max: 1000 });
  const shift = sql('UPDATE model_routes SET priority = :priority, version = version + 1, updated_by = :actorUserId, updated_at = :updatedAt WHERE id = :id');
  for (const item of reordered) shift.run({ id: item.id, priority: item.to, actorUserId: actorUserId || null, updatedAt });
  return reordered;
}

// Renumbers one (model pool, quality) group to 1..n in its current order, so
// gaps left by deleted or moved routes disappear. Must run inside the
// caller's transaction, after the group's routes have been written.
function compactRoutePriorities({ logicalModelId, quality, actorUserId, updatedAt }) {
  const rows = sql('SELECT id, priority FROM model_routes WHERE logical_model_id = :logicalModelId AND quality = :quality ORDER BY priority, id').all({ logicalModelId, quality });
  const update = sql('UPDATE model_routes SET priority = :priority, version = version + 1, updated_by = :actorUserId, updated_at = :updatedAt WHERE id = :id');
  const changes = [];
  rows.forEach((row, index) => {
    if (row.priority === index + 1) return;
    update.run({ id: row.id, priority: index + 1, actorUserId: actorUserId || null, updatedAt });
    changes.push({ id: row.id, from: row.priority, to: index + 1 });
  });
  return changes;
}

// Folds the shift and the compaction into one from/to entry per route.
function mergeReorders(...lists) {
  const merged = new Map();
  for (const item of lists.flat()) {
    const previous = merged.get(item.id);
    merged.set(item.id, { id: item.id, from: previous ? previous.from : item.from, to: item.to });
  }
  return [...merged.values()].filter(item => item.from !== item.to);
}

function configuredRouteCapabilities(input, fallback) {
  const ratios = input.aspectRatios === undefined ? fallback.ratios : input.aspectRatios;
  if (!Array.isArray(ratios) || !ratios.length || ratios.some(ratio => !VIDEO_ASPECT_RATIOS.includes(ratio))) throw Object.assign(new Error('请至少选择一种有效的画面比例'), { statusCode: 400 });
  const limits = input.referenceLimits;
  if (limits !== undefined && (!limits || typeof limits !== 'object' || Array.isArray(limits))) throw Object.assign(new Error('请填写有效的参考素材数量'), { statusCode: 400 });
  const result = { ratios: VIDEO_ASPECT_RATIOS.filter(ratio => ratios.includes(ratio)) };
  for (const [kind, label] of [['image', '图像'], ['video', '视频'], ['audio', '音频']]) {
    const value = limits === undefined ? fallback[kind] : limits[kind];
    if (!Number.isSafeInteger(value) || value < 0) throw Object.assign(new Error(`参考${label}数量必须是不小于 0 的整数`), { statusCode: 400 });
    result[kind] = value;
  }
  if (!Number.isSafeInteger(result.image + result.video + result.audio)) throw Object.assign(new Error('参考素材数量过大'), { statusCode: 400 });
  return result;
}

// Model menus and preliminary validation expose the union of usable channel
// capabilities. Selection still checks every constraint on the actual route.
export function modelRouteSettings(modelId) {
  if (!isRouteModel(modelId)) return null;
  const routes = listModelRoutes().filter(route => route.logicalModelId === normalizeRouteModelId(modelId)
    && route.adminEnabled && routeCredential(route.credentialId)
    && credentialRow(route.credentialId)?.enabled !== 0
    && !['missing', 'credential_error'].includes(route.catalogStatus)
    && !(route.catalogStatus === 'probe_error' && route.consecutiveFailures >= 2));
  if (!routes.length) return null;
  return {
    aspectRatios: VIDEO_ASPECT_RATIOS.filter(ratio => routes.some(route => route.capabilities.ratios.includes(ratio))),
    referenceLimits: Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, Math.max(0, ...routes.map(route => route.capabilities[kind]))])),
  };
}

function assertTextPlaceholderImage(value, capabilities) {
  if (typeof value !== 'boolean') throw Object.assign(new Error('文生视频补图设置无效'), { statusCode: 400 });
  if (value && !(Number(capabilities?.image) >= 1)) throw Object.assign(new Error('开启文生视频补图后，参考图像数量至少为 1'), { statusCode: 400 });
}

export function createModelRoute({ logicalModelId, quality, credentialId, upstreamModelId, priority, costYuan, salePriceYuan, adminEnabled = true, durations, billingUnit = 'second', aspectRatios, referenceLimits, textPlaceholderImage = false }, { actorUserId, audit = {} } = {}) {
  return tx(() => {
    if (!['request', 'second'].includes(billingUnit)) throw Object.assign(new Error('请选择按次生成或按秒生成'), { statusCode:400 });
    const logicalId = normalizeRouteModelId(logicalModelId);
    if (!platformCapabilities[logicalId]) throw Object.assign(new Error('模型类型不支持新增调用线路'), { statusCode: 400 });
    const normalizedQuality = String(quality || '');
    if (!modelRouteQualities(logicalId).includes(normalizedQuality)) throw Object.assign(new Error('分辨率无效'), { statusCode: 400 });
    const channelId = requiredText(credentialId, '渠道');
    const channel = channelById(channelId);
    if (!channel) throw Object.assign(new Error('所选渠道不存在'), { statusCode: 400 });
    if (isImageAdapterType(channel.adapterType)) throw Object.assign(new Error('所选渠道 Key 只能用于图像模型'), { statusCode: 400 });
    const upstream = upstreamModelIdText(upstreamModelId);
    const numbers = routeNumbers({ priority, costYuan, salePriceYuan }, { requireSalePrice: true });
    if (typeof adminEnabled !== 'boolean') throw Object.assign(new Error('启用状态无效'), { statusCode: 400 });
    const duplicate = sql(`SELECT id FROM model_routes WHERE logical_model_id=:logicalModelId AND quality=:quality AND credential_id=:credentialId AND upstream_model_id=:upstreamModelId`).get({ logicalModelId: logicalId, quality: normalizedQuality, credentialId: channel.id, upstreamModelId: upstream });
    if (duplicate) throw Object.assign(new Error('该渠道已经配置了相同的上游模型 ID'), { statusCode: 409 });
    const id = `route-${randomUUID()}`;
    const updatedAt = now();
    const label = routeDisplayNameFor(channel.id, upstream);
    const reordered = shiftRoutePriorities({ logicalModelId: logicalId, quality: normalizedQuality, excludeId: id, from: null, to: numbers.priority, actorUserId, updatedAt });
    sql(`INSERT INTO model_routes(id, logical_model_id, display_name, provider, adapter_type, base_url, credential_id, upstream_model_id, quality, duration_seconds, priority, cost_fen, sale_price_fen, admin_enabled, catalog_status, updated_by, updated_at)
         VALUES(:id, :logicalModelId, :displayName, :provider, :adapterType, :baseUrl, :credentialId, :upstreamModelId, :quality, :durationSeconds, :priority, :costFen, :salePriceFen, :adminEnabled, 'unknown', :actorUserId, :updatedAt)`).run({ id, logicalModelId: logicalId, displayName: label, provider: channel.provider, adapterType: channel.adapterType, baseUrl: channel.baseUrl, credentialId: channel.id, upstreamModelId: upstream, quality: normalizedQuality, durationSeconds: platformCapabilities[logicalId].duration, priority: numbers.priority, costFen: numbers.costFen, salePriceFen: numbers.salePriceFen, adminEnabled: adminEnabled ? 1 : 0, actorUserId: actorUserId || null, updatedAt });
    if (aspectRatios !== undefined || referenceLimits !== undefined) {
      const capabilities = configuredRouteCapabilities({ aspectRatios, referenceLimits }, platformCapabilities[logicalId]);
      sql('UPDATE model_routes SET capabilities_json=:capabilities WHERE id=:id').run({ id, capabilities: JSON.stringify(capabilities) });
    }
    const durationOptions = normalizeDurations(durations === undefined ? routeDefaultDurations(logicalId) : durations);
    sql("UPDATE model_routes SET durations_json=:durations, billing_unit='second', billing_mode=:billingUnit WHERE id=:id").run({ id, billingUnit, durations: JSON.stringify(durationOptions) });
    assertTextPlaceholderImage(textPlaceholderImage, modelRoute(id).capabilities);
    sql('UPDATE model_routes SET text_placeholder_image=:value WHERE id=:id').run({ id, value: textPlaceholderImage ? 1 : 0 });
    const reorderedAll = mergeReorders(reordered, compactRoutePriorities({ logicalModelId: logicalId, quality: normalizedQuality, actorUserId, updatedAt }).filter(item => item.id !== id));
    const after = modelRoute(id);
    appendAuditEvent({ actorUserId, action: 'model_route.create', targetType: 'model_route', targetId: id, after, metadata: reorderedAll.length ? { reordered: reorderedAll } : null, ...audit });
    return after;
  });
}

export function routePolicy(logicalModelId, quality) {
  const normalizedModelId = normalizeRouteModelId(logicalModelId);
  if (!routeSnapshot) return readRoutePolicy(normalizedModelId, quality);
  const key = `${normalizedModelId}\n${quality}`;
  if (!routeSnapshot.policies.has(key)) routeSnapshot.policies.set(key, readRoutePolicy(normalizedModelId, quality));
  return routeSnapshot.policies.get(key);
}

function readRoutePolicy(normalizedModelId, quality) {
  const row = sql('SELECT * FROM model_route_policies WHERE logical_model_id = :logicalModelId AND quality = :quality').get({ logicalModelId: normalizedModelId, quality });
  return row ? { logicalModelId: row.logical_model_id, quality: row.quality, forcedRouteId: row.forced_route_id || '', strategy: policyStrategy(row), version: row.version, updatedBy: row.updated_by, updatedAt: row.updated_at } : null;
}

export const ROUTE_POLICY_STRATEGIES = Object.freeze(['priority', 'balanced']);
function policyStrategy(row) { return row?.strategy === 'balanced' ? 'balanced' : 'priority'; }

export function listRoutePolicies() {
  return sql('SELECT * FROM model_route_policies ORDER BY logical_model_id, quality').all().map(row => ({
    logicalModelId: row.logical_model_id,
    quality: row.quality,
    forcedRouteId: row.forced_route_id || '',
    strategy: policyStrategy(row),
    version: row.version,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  }));
}

// The longest description a channel model is known to accept. Channels set this
// per model and refuse anything longer, so only limits a channel has actually
// stated are listed; the rest are tried and moved on from when they refuse.
const PROMPT_MAX_LENGTHS = Object.freeze([
  { adapterType: 'yk-video', upstreamModel: /^yk-kling45-/, maxLength: 5000 },
]);
export function routePromptMaxLength(route) {
  return kling45Channel(route?.adapterType, route?.upstreamModelId)?.promptMaxLength || PROMPT_MAX_LENGTHS.find(item => item.adapterType === route?.adapterType && item.upstreamModel.test(route.upstreamModelId))?.maxLength || Infinity;
}

function routeUsable(route, request = {}) {
  const credential = credentialRow(route.credentialId);
  if ((!route.adminEnabled && !modelRouteTrialOpen(route)) || (credential && !credential.enabled) || !routeCredential(route.credentialId)) return false;
  if (route.catalogStatus === 'missing' || route.catalogStatus === 'credential_error') return false;
  if (route.catalogStatus === 'probe_error' && route.consecutiveFailures >= 2) return false;
  if (!routeSupportsGenerationType(route, request.generationType)) return false;
  if (Number(request.promptLength || 0) > routePromptMaxLength(route)) return false;
  const caps = route.capabilities || {};
  if (request.duration && Array.isArray(caps.durations) && !caps.durations.includes(Number(request.duration))) return false;
  if (request.duration && !caps.durations && Number(request.duration) !== Number(route.durationSeconds)) return false;
  if (request.aspectRatio && Array.isArray(caps.ratios) && !caps.ratios.includes(request.aspectRatio)) return false;
  const counts = request.referenceCounts || {};
  // A request without images gets the placeholder image on such channels.
  const images = Math.max(Number(counts.image || 0), route.textPlaceholderImage ? 1 : 0);
  if (images < Number(caps.minImage || 0)) return false;
  if (Number(counts.image || 0) > Number(caps.image || 0) || Number(counts.video || 0) > Number(caps.video || 0) || Number(counts.audio || 0) > Number(caps.audio || 0)) return false;
  if (caps.audioRequiresImage && Number(counts.audio || 0) && !images) return false;
  return true;
}

// An automatically paused channel becomes available to exactly one job once
// its cooldown has passed. That job's outcome restores or pauses it again.
function modelRouteTrialOpen(route, at = now()) {
  return Boolean(!route.adminEnabled && route.autoDisabled && route.autoRetryAt && route.autoRetryAt <= at);
}

export const MODEL_ROUTE_TRIAL_LEASE_MS = 15 * 60_000;

/** True when the channel model may take a new attempt right now. */
export function modelRouteUsable(id) {
  const item = modelRoute(id);
  return Boolean(item && routeUsable(item));
}

/**
 * The channel a job already waiting out an outage may try again, or null. An
 * automatic pause keeps new jobs away, not the ones already waiting for the
 * channel; one switched off by an administrator stays off.
 */
export function modelRouteForOutageRetry(id, request = {}) {
  const route = modelRoute(id);
  if (!route || (!route.adminEnabled && !route.autoDisabled)) return null;
  const catalogStatus = route.catalogStatus === 'probe_error' ? 'available' : route.catalogStatus;
  return routeUsable({ ...route, adminEnabled: true, catalogStatus }, request) ? route : null;
}

/**
 * Selects like selectModelRoute, and when the result is a paused channel whose
 * cooldown has passed, reserves it for this job so other jobs keep skipping it
 * until the trial finishes or its lease expires.
 */
/**
 * Channels an administrator may move a running job to: same model and
 * resolution, able to take the job's length, ratio and references, and with a
 * working key. Paused or switched-off channels are listed too, marked as such,
 * because a manual move is an explicit override.
 */
export function listSwitchableModelRoutes({ logicalModelId, quality, duration, aspectRatio, generationType, referenceCounts = {}, promptLength = 0, excludeRouteId = '' }) {
  const routeModelId = normalizeRouteModelId(logicalModelId);
  return listModelRoutes()
    .filter(route => route.logicalModelId === routeModelId && route.quality === quality && route.id !== excludeRouteId)
    .filter(route => routeCredential(route.credentialId) && route.catalogStatus !== 'missing' && route.catalogStatus !== 'credential_error')
    .filter(route => !duration || route.durations.includes(Number(duration)))
    .filter(route => routeUsable({ ...route, adminEnabled: true, catalogStatus: 'available' }, { duration, aspectRatio, generationType, referenceCounts, promptLength }))
    .sort((a, b) => a.priority - b.priority)
    .map(route => ({
      id: route.id,
      displayName: route.displayName,
      priority: route.priority,
      salePriceYuan: route.salePriceYuan,
      billingUnit: route.billingUnit,
      state: routeUsable(route, { duration, aspectRatio, generationType, referenceCounts }) ? 'available' : route.autoDisabled ? 'paused' : !route.adminEnabled ? 'disabled' : 'unhealthy',
    }));
}

export function selectAndClaimModelRoute(request) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const selected = selectModelRoute({ ...request, balance: true });
    if (!selected) return selected;
    if (selected.adminEnabled) return reserveRoute(selected);
    const at = now();
    const leaseUntil = new Date(Date.parse(at) + MODEL_ROUTE_TRIAL_LEASE_MS).toISOString();
    const claimed = sql('UPDATE model_routes SET auto_retry_at=:leaseUntil WHERE id=:id AND admin_enabled=0 AND auto_disabled_at IS NOT NULL AND auto_retry_at <= :at').run({ id: selected.id, at, leaseUntil });
    if (Number(claimed?.changes)) {
      appendSystemEvent({ level: 'info', category: 'model_route.trial', modelId: selected.logicalModelId, message: `${selected.displayName}：暂停期已过，试用一次`, details: { routeId: selected.id } });
      const claimedRoute = modelRoute(selected.id);
      return reserveRoute(selected.priceRouteId ? pricedAs(claimedRoute, selected) : claimedRoute);
    }
  }
  return null;
}

// A job is saved a moment after its channel is chosen (the charge comes in
// between), so jobs arriving together would all see the same loads. Each
// choice holds a short reservation on its channel until the saved job is
// counted instead.
const ROUTE_RESERVATION_MS = 15_000;
const routeReservations = new Map();
function reserveRoute(route) {
  if (route) routeReservations.set(route.id, [...(routeReservations.get(route.id) || []), Date.now() + ROUTE_RESERVATION_MS]);
  return route;
}
function reservedJobs(routeId, at = Date.now()) {
  const live = (routeReservations.get(routeId) || []).filter(expiresAt => expiresAt > at);
  if (live.length) routeReservations.set(routeId, live); else routeReservations.delete(routeId);
  return live.length;
}

// A job stuck in progress far longer than any generation takes no longer
// keeps its channel looking busy.
const ROUTE_LOAD_WINDOW_MS = 6 * 60 * 60 * 1000;

/** Jobs queued or generating on each channel model, by route id. */
function activeRouteLoads() {
  const since = new Date(Date.now() - ROUTE_LOAD_WINDOW_MS).toISOString();
  const rows = sql("SELECT json_extract(doc_json, '$.routeId') AS route_id, COUNT(*) AS n FROM generations WHERE status IN ('queued', 'running') AND created_at >= :since GROUP BY route_id").all({ since });
  return new Map(rows.filter(row => row.route_id).map(row => [String(row.route_id), Number(row.n) || 0]));
}

// Least outstanding jobs: each job goes to the channel with the fewest jobs in
// progress, the higher priority one on a tie. Idle, the first channel takes the
// work; under load a channel that finishes faster frees up sooner and so takes
// a larger share, rather than the channels being filled in turn.
function leastLoadedRoute(candidates) {
  if (candidates.length < 2) return candidates[0] || null;
  const loads = activeRouteLoads();
  const at = Date.now();
  const load = route => (loads.get(route.id) || 0) + reservedJobs(route.id, at);
  return candidates.map(route => ({ route, load: load(route) }))
    .sort((a, b) => a.load - b.load || a.route.priority - b.route.priority)[0].route;
}

// The customer pays the price shown for the model: that of its first usable
// channel, whichever channel then makes the video.
function pricedAs(route, priceRoute) {
  const priceRouteId = priceRoute.priceRouteId || priceRoute.id;
  if (route.id === priceRouteId) return route;
  return { ...route, priceBillingUnit: priceRoute.priceBillingUnit || priceRoute.billingUnit,
    salePriceConfigured: priceRoute.salePriceConfigured, salePriceMicro: priceRoute.salePriceMicro, salePriceCredits: priceRoute.salePriceCredits, salePriceYuan: priceRoute.salePriceYuan,
    priceRouteId, priceRouteVersion: priceRoute.priceRouteVersion ?? priceRoute.version };
}

/**
 * Picks the channel for a job. By default the first usable one in priority
 * order. Under a balanced policy, a job being placed (balance: true) goes to
 * the least busy usable channel billed the same way as the first one, at the
 * first one's price, so the quoted price holds. A retry chooses among the
 * channels not tried yet, whatever their priority.
 *
 * A description too long for a channel goes to the next one that takes it. The
 * customer still pays the price quoted for the model, which never depends on
 * the description.
 */
export function selectModelRoute({ promptLength = 0, ...request }) {
  if (!promptLength || request.excludeRouteIds?.length || Number.isFinite(request.afterPriority)) return pickModelRoute({ ...request, promptLength });
  const quoted = pickModelRoute({ ...request, balance: false });
  const chosen = quoted && pickModelRoute({ ...request, promptLength });
  return chosen ? pricedAs(chosen, quoted) : null;
}

/** The longest description any channel able to take this job accepts. */
export function modelRoutePromptLimit({ logicalModelId, quality, ...request }) {
  const routeModelId = normalizeRouteModelId(logicalModelId);
  const usable = listModelRoutes().filter(route => route.logicalModelId === routeModelId && route.quality === quality && routeUsable(route, request));
  return usable.length ? Math.max(...usable.map(routePromptMaxLength)) : Infinity;
}

const REFERENCE_KIND_LABELS = Object.freeze({ image: '参考图片', video: '参考视频', audio: '参考音频' });

/**
 * Explains a job no channel can take because of its reference files, in words
 * the customer can act on. Model menus show the highest limits over all
 * resolutions, so a single resolution may accept fewer. Returns '' when the
 * references are not the reason, or when a channel that would take them is only
 * temporarily out: then trying again later is the right advice.
 */
export function modelRouteReferenceProblem({ logicalModelId, quality, duration, aspectRatio, generationType, referenceCounts = {} }) {
  const routeModelId = normalizeRouteModelId(logicalModelId);
  const counts = { image: 0, video: 0, audio: 0, ...referenceCounts };
  const job = { logicalModelId: routeModelId, quality, duration, aspectRatio, generationType };
  const accepts = (changed, patch = {}) => Boolean(selectModelRoute({ ...job, ...patch, referenceCounts: { ...counts, ...changed }, availableOnly: true }));
  if (accepts({})) return '';
  const temporarilyOut = listModelRoutes().some(route => route.logicalModelId === routeModelId && route.quality === quality
    && (route.adminEnabled || route.autoDisabled) && (!duration || route.durations.includes(Number(duration)))
    && routeUsable({ ...route, adminEnabled: true, catalogStatus: 'available' }, { aspectRatio, generationType, referenceCounts: counts }));
  if (temporarilyOut) return '';

  const label = value => String(value).replace(/k$/, 'K');
  const others = modelRouteQualities(routeModelId).filter(item => item !== quality && accepts({}, { quality: item })).map(label).join('、');
  const where = `${label(quality)} ${accepts({}, { duration: undefined, aspectRatio: undefined }) ? '在当前时长和画幅下' : ''}`;
  const most = (kind, changed = {}) => {
    for (let count = counts[kind] - 1; count >= 0; count--) if (accepts({ ...changed, [kind]: count })) return count;
    return -1;
  };
  for (const kind of ['audio', 'video', 'image']) {
    const limit = counts[kind] ? most(kind) : -1;
    if (limit < 0) continue;
    const name = REFERENCE_KIND_LABELS[kind];
    if (kind === 'audio' && !counts.image && accepts({ image: 1 })) return '使用参考音频时，请同时添加参考图片';
    if (limit) return `${where}最多添加 ${limit} ${kind === 'image' ? '张' : '个'}${name}，请减少数量${others ? `或改用 ${others}` : ''}`;
    return `${where}不支持${name}，请${others ? `改用 ${others} 或` : ''}移除${name}`;
  }
  if (counts.video && counts.audio && accepts({ video: 0, audio: 0 })) {
    const unsupported = most('video', { audio: 0 }) === 0 && most('audio', { video: 0 }) === 0;
    return unsupported ? `${where}不支持参考视频和参考音频，请${others ? `改用 ${others} 或` : ''}移除这些素材`
      : `${where}无法使用这么多参考视频和参考音频，请减少数量${others ? `或改用 ${others}` : ''}`;
  }
  return '';
}

function pickModelRoute({ promptLength = 0, logicalModelId, quality, duration, aspectRatio, generationType, referenceCounts = {}, excludeRouteIds = [], afterPriority, availableOnly = false, balance = false }) {
  const routeModelId = normalizeRouteModelId(logicalModelId);
  const routes = listModelRoutes().filter(item => item.logicalModelId === routeModelId && item.quality === quality && (!availableOnly || item.catalogStatus === 'available'));
  const policy = routePolicy(routeModelId, quality);
  const ordered = policy?.forcedRouteId
    ? [...routes.filter(item => item.id === policy.forcedRouteId), ...routes.filter(item => item.id !== policy.forcedRouteId)]
    : routes;
  const excluded = new Set(excludeRouteIds);
  const isFallback = excluded.size > 0 || Number.isFinite(afterPriority);
  // Skipping a channel must not land on one that cannot make this length.
  const limits = { aspectRatio, generationType, referenceCounts, promptLength, ...(isFallback || promptLength ? { duration } : {}) };
  const fitsDuration = item => !duration || item.durations.includes(Number(duration));
  if (policy?.strategy === 'balanced' && !policy.forcedRouteId) {
    const usable = routes.filter(item => !excluded.has(item.id) && fitsDuration(item) && routeUsable(item, limits));
    const first = usable[0];
    if (!first || !balance) return first || null;
    const chosen = leastLoadedRoute(usable.filter(item => item.billingUnit === first.billingUnit));
    return isFallback ? chosen : pricedAs(chosen, first);
  }
  // Older persisted jobs do not have a priority snapshot. In that case use
  // the current priority of their previous channel instead of returning to it
  // or selecting a higher-priority channel as a fallback.
  const previousPriority = Number.isFinite(afterPriority) ? afterPriority
    : Math.max(...routes.filter(item => excluded.has(item.id)).map(item => item.priority));
  const candidates = isFallback ? routes : ordered;
  const selected = candidates.find(item => !excluded.has(item.id)
    && (!Number.isFinite(previousPriority) || item.priority > previousPriority)
    && routeUsable(item, limits));
  return selected && fitsDuration(selected) ? selected : null;
}

export function availableModelRouteQualities(logicalModelId, { referenceCounts = {}, aspectRatios = ['16:9', '9:16', '1:1'] } = {}) {
  const duration = platformCapabilities[logicalModelId]?.duration;
  if (!duration) return [];
  return modelRouteQualities(logicalModelId).filter(quality => aspectRatios.some(aspectRatio =>
    selectModelRoute({ logicalModelId, quality, aspectRatio, referenceCounts })));
}

// referenceVideoSeconds adds the measured reference-video length at the same
// per-second price as the generated video. A per-request route spreads its
// price over the requested duration to get that per-second price.
export function modelRouteCharge(route, duration, { referenceVideoSeconds = 0 } = {}) {
  const seconds = Number(duration);
  if (!route.durations.includes(seconds)) throw Object.assign(new Error('当前模型不支持所选时长，请重新选择'), { statusCode: 400 });
  const referenceSeconds = Math.max(0, Math.ceil(Number(referenceVideoSeconds) || 0));
  // The price may come from another channel, billed in its own unit.
  const saleUnit = route.priceBillingUnit || route.billingUnit;
  const quantity = saleUnit === 'request' ? 1 : seconds;
  const baseMicro = Math.round(route.salePriceCredits * quantity * 1_000_000);
  const perSecondCredits = saleUnit === 'request' ? route.salePriceCredits / seconds : route.salePriceCredits;
  const perSecondCostYuan = route.billingUnit === 'request' ? route.costYuan / seconds : route.costYuan;
  const referenceVideoMicro = Math.round(perSecondCredits * referenceSeconds * 1_000_000);
  const totalMicro = baseMicro + referenceVideoMicro;
  const costYuan = Number((route.costYuan * (route.billingUnit === 'request' ? 1 : seconds) + perSecondCostYuan * referenceSeconds).toFixed(8));
  return { billingUnit:saleUnit, quantity, unitPriceMicro:route.salePriceMicro, unitPrice:route.salePriceCredits, totalMicro, total:totalMicro / 1_000_000, unitCostYuan:route.costYuan, costYuan, salePriceYuan:totalMicro / 10_000_000,
    ...(referenceSeconds ? { referenceVideoSeconds:referenceSeconds, referenceVideoMicro, referenceVideoCredits:referenceVideoMicro / 1_000_000 } : {}) };
}

// Customer-facing price checks must not reveal route IDs or route versions.
// Keep the token deterministic so a quote can be verified on submit while
// remaining opaque outside the route selector.
export function publicRoutePriceVersion(route) {
  const id = route?.priceRouteId || route?.id;
  const version = route?.priceRouteId ? route.priceRouteVersion : route?.version;
  if (!id || !Number.isFinite(Number(version))) return '';
  return `v1-${createHash('sha256').update(`gugu-route-price:${id}:${version}`).digest('hex').slice(0, 32)}`;
}

export function publicModelPrices() {
  const publicModelIds = Object.keys(platformCapabilities);
  return withModelRouteSnapshot(() => publicModelIds.flatMap(logicalModelId => modelRouteQualities(logicalModelId).map(quality => {
    const route = selectModelRoute({ logicalModelId, quality, aspectRatio: '16:9', referenceCounts: {}, availableOnly:true });
    const label = { 'wan-3.0': 'Wan 3.0', 'wan-3.0-value': 'Wan 3.0 特价', 'happywan': 'HappyWan', 'happywan-value': 'HappyWan 特价', 'kling-4.0': 'Kling 4.0', 'kling-4.5': 'Kling 4.5', 'kling-4.5-value': 'Kling 4.5 特价', 'muse-2.0': 'Muse 2.0', 'muse-2.0-value': 'Muse 2.0 特价', [MINIMAX_ROUTE_MODEL_ID]: 'Minimax H3', 'seedance-2.0-mini': 'Seedance 2.0 Mini', 'seedance-2.0-mini-value': 'Seedance 2.0 Mini 特价', 'seedance-2.0-value': 'Seedance 2.0 特价', 'seedance-2.5-value': 'Seedance 2.5 特价', 'seedance-2.0': 'Seedance 2.0', 'seedance-2.0-fast': 'Seedance 2.0 Fast', 'seedance-2.0-fast-value': 'Seedance 2.0 Fast 特价', 'seedance-2.5': 'Seedance 2.5', 'seedance-2.5-slow': 'Seedance 2.5 慢速', 'seedance-2.5-flash': 'Seedance 2.5 Flash', 'magi-2': 'MAGI 2', 'seedance-2.5-flash-value': 'Seedance 2.5 Flash 特价', 'magi-2-value': 'MAGI 2 特价', 'seedance-2.6': 'Seedance 2.6', 'seedance-2.6-value': 'Seedance 2.6 特价', 'seedance-2.6-flash': 'Seedance 2.6 Flash', 'seedance-2.6-flash-value': 'Seedance 2.6 Flash 特价' }[logicalModelId] || logicalModelId;
    return { modelId: logicalModelId, label, quality, duration: route?.durations[0] || platformCapabilities[logicalModelId].duration, maxDuration: route?.durations.at(-1) || platformCapabilities[logicalModelId].duration, unit: route?.billingUnit || 'second', available: Boolean(route), credits: route?.salePriceCredits ?? null, yuan: route?.salePriceYuan ?? null, selectedRouteId: route?.id || '', selectedRouteName: route?.displayName || '', priceVersion: publicRoutePriceVersion(route) };
  })));
}

export function deleteModelRoute(id, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    const before = modelRoute(id);
    if (!before) throw Object.assign(new Error('调用线路不存在'), { statusCode: 404 });
    if (expectedVersion === null || Number(expectedVersion) !== before.version) throw Object.assign(new Error('线路配置已被其他管理员修改，请刷新后重试'), { statusCode: 409 });
    const updatedAt = now();
    sql(`UPDATE model_route_policies SET forced_route_id=NULL, version=version+1, updated_by=:actorUserId, updated_at=:updatedAt WHERE forced_route_id=:id`).run({ id, actorUserId: actorUserId || null, updatedAt });
    sql('INSERT INTO deleted_model_routes(id, deleted_at) VALUES(:id, :updatedAt)').run({ id, updatedAt });
    sql('DELETE FROM model_routes WHERE id=:id').run({ id });
    const reordered = compactRoutePriorities({ logicalModelId: before.logicalModelId, quality: before.quality, actorUserId, updatedAt });
    appendAuditEvent({ actorUserId, action: 'model_route.delete', targetType: 'model_route', targetId: id, before, after: null, metadata: reordered.length ? { reordered } : null, ...audit });
    return { id };
  });
}

export function updateModelRoute(id, patch, { actorUserId, expectedVersion = null, audit = {} } = {}) {
  return tx(() => {
    const before = modelRoute(id);
    if (!before) throw Object.assign(new Error('调用线路不存在'), { statusCode: 404 });
    const billingUnit = patch.billingUnit === undefined ? before.billingUnit : patch.billingUnit;
    if (!['request', 'second'].includes(billingUnit)) throw Object.assign(new Error('请选择按次生成或按秒生成'), { statusCode:400 });
    if (expectedVersion !== null && Number(expectedVersion) !== before.version) throw Object.assign(new Error('线路配置已被其他管理员修改，请刷新后重试'), { statusCode: 409 });
    const logicalModelId = normalizeRouteModelId(patch.logicalModelId ?? before.logicalModelId);
    if (!platformCapabilities[logicalModelId]) throw Object.assign(new Error('模型类型不支持'), { statusCode: 400 });
    if (!modelRouteQualities(logicalModelId).includes(before.quality)) throw Object.assign(new Error('分辨率无效'), { statusCode: 400 });
    const adminEnabled = patch.adminEnabled === undefined ? before.adminEnabled : patch.adminEnabled;
    const credentialId = patch.credentialId === undefined ? before.credentialId : requiredText(patch.credentialId, '渠道');
    const channel = channelById(credentialId);
    if (!channel) throw Object.assign(new Error('所选渠道不存在'), { statusCode: 400 });
    if (isImageAdapterType(channel.adapterType)) throw Object.assign(new Error('所选渠道 Key 只能用于图像模型'), { statusCode: 400 });
    const upstreamModelId = patch.upstreamModelId === undefined ? before.upstreamModelId : upstreamModelIdText(patch.upstreamModelId);
    const numbers = routeNumbers({ priority: patch.priority === undefined ? before.priority : patch.priority, costYuan: patch.costYuan === undefined ? before.costYuan : patch.costYuan, salePriceYuan: patch.salePriceYuan === undefined ? (before.salePriceConfigured ? before.salePriceYuan : null) : patch.salePriceYuan });
    const keepAutomaticSalePrice = patch.salePriceYuan === undefined && !before.salePriceConfigured;
    if (typeof adminEnabled !== 'boolean') throw Object.assign(new Error('启用状态无效'), { statusCode: 400 });
    if ((logicalModelId !== before.logicalModelId || credentialId !== before.credentialId || upstreamModelId !== before.upstreamModelId) && sql(`SELECT id FROM model_routes WHERE logical_model_id=:logicalModelId AND quality=:quality AND credential_id=:credentialId AND upstream_model_id=:upstreamModelId AND id <> :id`).get({ logicalModelId, quality: before.quality, credentialId, upstreamModelId, id })) throw Object.assign(new Error('该渠道已经配置了相同的上游模型 ID'), { statusCode: 409 });
    const identityChanged = logicalModelId !== before.logicalModelId || credentialId !== before.credentialId || upstreamModelId !== before.upstreamModelId;
    const updatedAt = now();
    // Moving to another pool counts as joining it; otherwise only a changed
    // priority makes the other routes of the same pool make room.
    const joinsNewGroup = logicalModelId !== before.logicalModelId;
    const reordered = joinsNewGroup || numbers.priority !== before.priority
      ? shiftRoutePriorities({ logicalModelId, quality: before.quality, excludeId: id, from: joinsNewGroup ? null : before.priority, to: numbers.priority, actorUserId, updatedAt })
      : [];
    sql(`UPDATE model_routes SET logical_model_id=:logicalModelId, duration_seconds=:durationSeconds, provider=:provider, adapter_type=:adapterType, base_url=:baseUrl, credential_id=:credentialId, upstream_model_id=:upstreamModelId, admin_enabled=:adminEnabled, priority=:priority, cost_fen=:costFen, sale_price_fen=:salePriceFen, catalog_status=CASE WHEN :identityChanged THEN 'unknown' ELSE catalog_status END, catalog_message=CASE WHEN :identityChanged THEN NULL ELSE catalog_message END, catalog_details_json=CASE WHEN :identityChanged THEN NULL ELSE catalog_details_json END, catalog_checked_at=CASE WHEN :identityChanged THEN NULL ELSE catalog_checked_at END, consecutive_failures=CASE WHEN :identityChanged THEN 0 ELSE consecutive_failures END, runtime_failures=CASE WHEN :identityChanged OR :reenabled THEN 0 ELSE runtime_failures END, auto_disabled_at=CASE WHEN :adminEnabled THEN NULL ELSE auto_disabled_at END, auto_disabled_reason=CASE WHEN :adminEnabled THEN NULL ELSE auto_disabled_reason END, auto_disable_count=CASE WHEN :adminEnabled THEN 0 ELSE auto_disable_count END, auto_retry_at=CASE WHEN :adminEnabled THEN NULL ELSE auto_retry_at END, version=version+1, updated_by=:actorUserId, updated_at=:updatedAt WHERE id=:id`).run({ id, logicalModelId, durationSeconds: platformCapabilities[logicalModelId].duration, provider: channel.provider, adapterType: channel.adapterType, baseUrl: channel.baseUrl, credentialId, upstreamModelId, adminEnabled: adminEnabled ? 1 : 0, priority: numbers.priority, costFen: numbers.costFen, salePriceFen: keepAutomaticSalePrice ? null : numbers.salePriceFen, identityChanged: identityChanged ? 1 : 0, reenabled: !before.adminEnabled && adminEnabled ? 1 : 0, actorUserId: actorUserId || null, updatedAt });
    if (patch.aspectRatios !== undefined || patch.referenceLimits !== undefined) {
      const capabilities = configuredRouteCapabilities(patch, before.capabilities);
      sql('UPDATE model_routes SET capabilities_json=:capabilities WHERE id=:id').run({ id, capabilities: JSON.stringify(capabilities) });
    }
    const durationOptions = normalizeDurations(patch.durations === undefined ? before.durations : patch.durations);
    sql("UPDATE model_routes SET durations_json=:durations, billing_unit='second', billing_mode=:billingUnit WHERE id=:id").run({ id, billingUnit, durations: JSON.stringify(durationOptions) });
    const textPlaceholderImage = patch.textPlaceholderImage === undefined ? before.textPlaceholderImage : patch.textPlaceholderImage;
    assertTextPlaceholderImage(textPlaceholderImage, modelRoute(id).capabilities);
    sql('UPDATE model_routes SET text_placeholder_image=:value WHERE id=:id').run({ id, value: textPlaceholderImage ? 1 : 0 });
    const compacted = compactRoutePriorities({ logicalModelId, quality: before.quality, actorUserId, updatedAt });
    const leftGroup = joinsNewGroup ? compactRoutePriorities({ logicalModelId: before.logicalModelId, quality: before.quality, actorUserId, updatedAt }) : [];
    const reorderedAll = mergeReorders(reordered, compacted.filter(item => item.id !== id), leftGroup);
    syncRouteDisplayNames({ routeId: id });
    const after = modelRoute(id);
    appendAuditEvent({ actorUserId, action: 'model_route.update', targetType: 'model_route', targetId: id, before, after, metadata: reorderedAll.length ? { reordered: reorderedAll } : null, ...audit });
    return after;
  });
}

export function updateRoutePolicy(logicalModelId, quality, forcedRouteId, { actorUserId, expectedVersion = null, strategy = 'priority', audit = {} } = {}) {
  return tx(() => {
    const normalizedModelId = normalizeRouteModelId(logicalModelId);
    const before = routePolicy(normalizedModelId, quality);
    if (!before) throw Object.assign(new Error('路由策略不存在'), { statusCode: 404 });
    if (expectedVersion !== null && Number(expectedVersion) !== before.version) throw Object.assign(new Error('路由策略已被其他管理员修改，请刷新后重试'), { statusCode: 409 });
    const mode = String(strategy || 'priority');
    if (!ROUTE_POLICY_STRATEGIES.includes(mode)) throw Object.assign(new Error('选路方式无效'), { statusCode: 400 });
    const value = mode === 'balanced' ? '' : String(forcedRouteId || '');
    if (value) {
      const selected = modelRoute(value);
      if (!selected || selected.logicalModelId !== normalizedModelId || selected.quality !== quality) throw Object.assign(new Error('所选线路不属于当前模型和分辨率'), { statusCode: 400 });
    }
    sql(`UPDATE model_route_policies SET forced_route_id=:forcedRouteId, strategy=:strategy, version=version+1, updated_by=:actorUserId, updated_at=:updatedAt WHERE logical_model_id=:logicalModelId AND quality=:quality`).run({ logicalModelId: normalizedModelId, quality, forcedRouteId: value || null, strategy: mode, actorUserId: actorUserId || null, updatedAt: now() });
    const after = routePolicy(normalizedModelId, quality);
    appendAuditEvent({ actorUserId, action: 'model_route.update_policy', targetType: 'model', targetId: `${normalizedModelId}:${quality}`, before, after, ...audit });
    return after;
  });
}

function modelsUrl(baseUrl) { return /\/v1$/i.test(baseUrl) ? `${baseUrl}/models` : `${baseUrl}/v1/models`; }
function modelList(value) { return Array.isArray(value?.data) ? value.data : Array.isArray(value?.models) ? value.models : Array.isArray(value) ? value : []; }

async function fetchCatalog(baseUrl, key, fetchImpl = fetch) {
  const response = await fetchImpl(modelsUrl(baseUrl), { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
  const text = await response.text();
  let value; try { value = JSON.parse(text); } catch { value = { raw: text }; }
  if (!response.ok) throw Object.assign(new Error(String(value?.error?.message || value?.message || text).slice(0, 240) || `HTTP ${response.status}`), { status: response.status });
  return modelList(value);
}

export async function checkModelRoutes({ routeIds = null, fetchImpl = fetch } = {}) {
  const selected = listModelRoutes().filter(item => !routeIds || routeIds.includes(item.id));
  const groups = new Map();
  for (const item of selected) {
    const key = `${item.baseUrl}\n${item.credentialId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const checkedAt = now();
  const results = [];
  for (const routes of groups.values()) {
    const key = routeCredential(routes[0].credentialId);
    if (!key) {
      for (const item of routes) results.push(updateCatalogState(item, { status: 'credential_error', message: 'API Key 尚未配置', checkedAt }));
      continue;
    }
    // AutoDL workflows have no model catalog to probe; a configured key is the
    // only static check. Runtime health tracking still disables failing routes.
    if (routes[0].adapterType === AUTODL_ROUTE_ADAPTER) {
      for (const item of routes) results.push(updateCatalogState(item, { status: 'available', message: '', checkedAt }));
      continue;
    }
    try {
      const catalog = await fetchCatalog(routes[0].baseUrl, key, fetchImpl);
      const records = new Map(catalog.map(item => [String(typeof item === 'string' ? item : item?.id || item?.model || item?.name), item]));
      for (const item of routes) {
        const record = records.get(item.upstreamModelId);
        results.push(updateCatalogState(item, record
          ? { status: 'available', message: '', details: typeof record === 'string' ? { id: record } : record, checkedAt }
          : { status: 'missing', message: '当前 API Key 的模型目录中不存在该模型', checkedAt }));
      }
    } catch (error) {
      const status = [401, 403].includes(Number(error.status)) ? 'credential_error' : 'probe_error';
      for (const item of routes) results.push(updateCatalogState(item, { status, message: error.message, checkedAt }));
    }
  }
  return results.filter(Boolean);
}

function updateCatalogState(before, { status, message, details = null, checkedAt }) {
  const failures = status === 'probe_error' ? before.consecutiveFailures + 1 : 0;
  // 目录探测期间管理员可能删除或修改了线路：只写回仍是同一版本的线路，避免写入过期结果或读到 null。
  const { changes } = sql(`UPDATE model_routes SET catalog_status=:status, catalog_message=:message, catalog_details_json=:details, catalog_checked_at=:checkedAt, consecutive_failures=:failures, updated_at=:checkedAt WHERE id=:id AND version=:version`).run({ id: before.id, version: before.version, status, message: String(message || '').slice(0, 500), details: details ? JSON.stringify(details) : null, checkedAt, failures });
  const after = modelRoute(before.id);
  if (!changes || !after) return null;
  // 通道目录变化只作运营记录，不进入异常中心：通道状态和自动停用已在模型通道页展示。
  if (before.catalogStatus !== after.catalogStatus) appendSystemEvent({ level: 'info', category: 'model_route.catalog_status', modelId: after.logicalModelId, message: `${after.displayName}：${status}`, details: { routeId: after.id, before: before.catalogStatus, after: status, catalogMessage: after.catalogMessage } });
  return after;
}

let monitor = null;
export function startModelRouteMonitor() {
  if (monitor || process.env.NODE_ENV === 'test') return monitor;
  setTimeout(() => checkModelRoutes().catch(error => console.error('[model-routes] initial check failed', error.message)), 250).unref();
  monitor = setInterval(() => checkModelRoutes().catch(error => console.error('[model-routes] scheduled check failed', error.message)), CHECK_INTERVAL_MS);
  monitor.unref();
  return monitor;
}

export const __test = { saleMicroFromCostFen, routeUsable, fetchCatalog, platformCapabilities, clearRouteReservations: () => routeReservations.clear() };
