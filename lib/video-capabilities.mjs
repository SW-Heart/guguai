const VIDEO_GENERATION_TYPES = Object.freeze({
  TEXT: 'TEXT',
  FIRST_LAST: 'FIRST&LAST',
  REFERENCE: 'REFERENCE',
});

export const VIDEO_MODEL_IDS = Object.freeze({
  GROK: 'grok',
  MINIMAX_H3_15S: 'minimax-h3-15s',
  VEO: 'veo',
  VEO_31: 'veo-31',
  OAI: 'oai',
  WAN_3: 'wan-3.0',
  WAN_3_VALUE: 'wan-3.0-value',
  HAPPYWAN: 'happywan',
  HAPPYWAN_VALUE: 'happywan-value',
  KLING_4: 'kling-4.0',
  KLING_45: 'kling-4.5',
  KLING_45_VALUE: 'kling-4.5-value',
  MUSE_2: 'muse-2.0',
  MUSE_2_VALUE: 'muse-2.0-value',
  SEEDANCE_2: 'seedance-2.0',
  SEEDANCE_25: 'seedance-2.5',
  SEEDANCE_2_MINI: 'seedance-2.0-mini',
  SEEDANCE_2_MINI_VALUE: 'seedance-2.0-mini-value',
  SEEDANCE_2_FAST: 'seedance-2.0-fast',
  SEEDANCE_2_FAST_VALUE: 'seedance-2.0-fast-value',
  SEEDANCE_2_VALUE: 'seedance-2.0-value',
  SEEDANCE_25_VALUE: 'seedance-2.5-value',
  SEEDANCE_25_SLOW: 'seedance-2.5-slow',
  SEEDANCE_25_FLASH: 'seedance-2.5-flash',
  MAGI_2: 'magi-2',
  SEEDANCE_25_FLASH_VALUE: 'seedance-2.5-flash-value',
  SEEDANCE_26: 'seedance-2.6',
  SEEDANCE_26_VALUE: 'seedance-2.6-value',
  SEEDANCE_26_FLASH: 'seedance-2.6-flash',
  SEEDANCE_26_FLASH_VALUE: 'seedance-2.6-flash-value',
  MAGI_2_VALUE: 'magi-2-value',
});

// These models also charge for every second of reference video sent with the
// request, at the same per-second price as the generated video.
export const REFERENCE_VIDEO_BILLED_MODEL_IDS = Object.freeze([VIDEO_MODEL_IDS.HAPPYWAN, VIDEO_MODEL_IDS.HAPPYWAN_VALUE]);
export function billsReferenceVideoSeconds(modelId) {
  return REFERENCE_VIDEO_BILLED_MODEL_IDS.includes(String(modelId || ''));
}

// Kept only so persisted pre-rename tasks and old clients can be recognized safely.
export const LEGACY_VIDEO_MODEL_IDS = Object.freeze({
  GUGU_2: 'grok-15',
  GROK_VIDEO_1_5: 'legacy-grok-video-1.5',
});

const ttapiFastModel = process.env.TTAPI_GROK_VIDEO_FAST_MODEL || 'grok-imagine-video-1.5-fast';
const duomiVeoModel = process.env.DUOMI_VEO_MODEL || process.env.VIDEO_VEO_MODEL || process.env.DRAMA_CONTINUITY_VIDEO_MODEL || 'veo-fast';
// Initial user price of the seeded AutoDL routes; route sale prices take over
// once Minimax is served through the admin-managed route pool.
export const MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY = Object.freeze({
  '480p': Object.freeze({ currency: 'credit', amount: 0.5, unit: 'second' }),
  '768p': Object.freeze({ currency: 'credit', amount: 0.6, unit: 'second' }),
});
// Exact frame sizes the Minimax H3 workflows render at each quality.
export const MINIMAX_H3_DIMENSIONS = Object.freeze({
  '480p': Object.freeze({ '16:9': '864x480', '9:16': '480x864' }),
  '768p': Object.freeze({ '16:9': '1376x768', '9:16': '768x1376' }),
  '1088p': Object.freeze({ '16:9': '1920x1088', '9:16': '1088x1920' }),
  '1440p': Object.freeze({ '16:9': '2560x1440', '9:16': '1440x2560' }),
});
const autodlMinimaxH315sReferenceLimits = Object.freeze({ image: 9, video: 0, audio: 3, total: 12 });
const oaiOmniFastModel = process.env.OAI_OMNI_FAST_MODEL || 'omni-fast';
const ttapiFastPricing = Object.freeze({ currency: 'credit', amount: 1.5, unit: 'second' });
const oaiVeo31Model = process.env.OAI_VEO_31_MODEL || 'firefly-veo-3.1';
const cntcnSeedanceModel = process.env.CNTCN_SD2_MODEL || 'seedance-2.0';
const seedanceReferenceLimits = Object.freeze({ image: 9, video: 3, audio: 3, total: 15 });
const seedanceFastReferenceLimits = Object.freeze({ image: 9, video: 3, audio: 3, total: 15 });
const seedance25ReferenceLimits = Object.freeze({ image: 30, video: 10, audio: 10, total: 50 });
const minimaxReferenceLimits = Object.freeze({ image: 5, video: 3, audio: 3, total: 15 });

const profiles = Object.freeze({
  standard: Object.freeze({
    key: 'standard',
    modelId: VIDEO_MODEL_IDS.GROK,
    provider: 'ttapi',
    generationTypes: ['TEXT', 'REFERENCE'],
    aspectRatios: ['2:3', '3:2', '1:1', '9:16', '16:9'],
    durations: [10, 15, 20, 30],
    maxImages: 7,
    qualities: ['480p', '720p'],
    pricing: ttapiFastPricing,
  }),
  minimaxH315s: Object.freeze({
    key: 'minimax-h3-15s',
    modelId: VIDEO_MODEL_IDS.MINIMAX_H3_15S,
    provider: 'route',
    model: '',
    generationTypes: ['TEXT', 'REFERENCE'],
    aspectRatios: ['16:9', '9:16'],
    durations: Array.from({ length: 15 }, (_, index) => index + 1),
    defaultDuration: 5,
    maxImages: 9,
    qualities: ['768p', '480p', '1088p', '1440p'],
    referenceLimits: autodlMinimaxH315sReferenceLimits,
  }),
  // Legacy automatic routing keeps its historical limits for existing clients.
  veo: Object.freeze({
    key: 'veo',
    modelId: VIDEO_MODEL_IDS.VEO,
    provider: 'duomi',
    model: duomiVeoModel,
    generationTypes: ['TEXT', 'REFERENCE'],
    aspectRatios: ['2:3', '3:2', '1:1', '9:16', '16:9'],
    durations: [8],
    maxImages: 7,
    qualities: ['720p'],
  }),
  continuity: Object.freeze({
    key: 'continuity',
    modelId: VIDEO_MODEL_IDS.VEO,
    provider: 'duomi',
    model: duomiVeoModel,
    generationTypes: ['FIRST&LAST'],
    aspectRatios: ['16:9', '9:16'],
    durations: [8],
    maxImages: 2,
    qualities: ['720p', '1080p', '4k'],
  }),
  veoFastText: Object.freeze({
    key: 'veo-fast-text', modelId: VIDEO_MODEL_IDS.VEO, provider: 'duomi', model: duomiVeoModel,
    generationTypes: ['TEXT'], aspectRatios: ['2:3', '3:2', '1:1', '9:16', '16:9'], durations: [8], maxImages: 0, qualities: ['720p'],
  }),
  veoFastReference: Object.freeze({
    key: 'veo-fast-reference', modelId: VIDEO_MODEL_IDS.VEO, provider: 'duomi', model: duomiVeoModel,
    generationTypes: ['REFERENCE'], aspectRatios: ['2:3', '3:2', '1:1', '16:9'], durations: [8], maxImages: 3, qualities: ['720p'],
  }),
  veoFastFirstLast: Object.freeze({
    key: 'veo-fast-first-last', modelId: VIDEO_MODEL_IDS.VEO, provider: 'duomi', model: duomiVeoModel,
    generationTypes: ['FIRST&LAST'], aspectRatios: ['16:9', '9:16'], durations: [8], maxImages: 2, qualities: ['720p'],
  }),
  oai: Object.freeze({
    key: 'oai',
    modelId: VIDEO_MODEL_IDS.OAI,
    provider: 'oai',
    model: oaiOmniFastModel,
    generationTypes: ['TEXT', 'REFERENCE'],
    aspectRatios: ['16:9', '9:16'],
    durations: [10],
    maxImages: 5,
    qualities: ['720p'],
  }),
  veo31Text: Object.freeze({
    key: 'veo-31-text', modelId: VIDEO_MODEL_IDS.VEO_31, provider: 'oai', model: oaiVeo31Model,
    generationTypes: ['TEXT'], aspectRatios: ['16:9', '9:16'], durations: [8], maxImages: 0, qualities: ['720p', '1080p'],
  }),
  veo31Reference: Object.freeze({
    key: 'veo-31-reference', modelId: VIDEO_MODEL_IDS.VEO_31, provider: 'oai', model: oaiVeo31Model,
    generationTypes: ['REFERENCE'], aspectRatios: ['16:9'], durations: [8], maxImages: 3, qualities: ['720p', '1080p'],
  }),
  veo31FirstLast: Object.freeze({
    key: 'veo-31-first-last', modelId: VIDEO_MODEL_IDS.VEO_31, provider: 'oai', model: oaiVeo31Model,
    generationTypes: ['FIRST&LAST'], aspectRatios: ['16:9', '9:16'], durations: [8], maxImages: 2, qualities: ['720p', '1080p'],
  }),
  seedance2Text: Object.freeze({
    key: 'seedance-2.0-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_2, provider: 'route', model: '',
    generationTypes: ['TEXT'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [15], maxImages: 0, qualities: ['480p', '720p', '1080p'], referenceLimits: seedanceReferenceLimits,
  }),
  seedance2Reference: Object.freeze({
    key: 'seedance-2.0-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_2, provider: 'route', model: '',
    generationTypes: ['REFERENCE'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [15], maxImages: 9, qualities: ['480p', '720p', '1080p'], referenceLimits: seedanceReferenceLimits,
  }),
  seedance2MiniText: Object.freeze({
    key: 'seedance-2.0-mini-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_2_MINI, provider: 'route', model: '',
    generationTypes: ['TEXT'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [15], maxImages: 0, qualities: ['480p', '720p', '1080p'], referenceLimits: seedanceReferenceLimits,
  }),
  seedance2MiniReference: Object.freeze({
    key: 'seedance-2.0-mini-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_2_MINI, provider: 'route', model: '',
    generationTypes: ['REFERENCE'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [15], maxImages: 9, qualities: ['480p', '720p', '1080p'], referenceLimits: seedanceReferenceLimits,
  }),
  seedance25Text: Object.freeze({
    key: 'seedance-2.5-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_25, provider: 'route', model: '',
    generationTypes: ['TEXT'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [30], maxImages: 0, qualities: ['480p', '720p', '1080p', '4k'], referenceLimits: seedance25ReferenceLimits,
  }),
  seedance25Reference: Object.freeze({
    key: 'seedance-2.5-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_25, provider: 'route', model: '',
    generationTypes: ['REFERENCE'], aspectRatios: ['16:9', '9:16', '1:1'], durations: [30], maxImages: 30, qualities: ['480p', '720p', '1080p', '4k'], referenceLimits: seedance25ReferenceLimits,
  }),
  seedance2FastText: Object.freeze({
    key: 'seedance-2.0-fast-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_2_FAST, provider: 'route', model: '',
    generationTypes: ['TEXT'], aspectRatios: ['16:9', '1:1', '9:16'], durations: [15], maxImages: 0, qualities: ['480p', '720p'], referenceLimits: seedanceFastReferenceLimits,
  }),
  seedance2FastReference: Object.freeze({
    key: 'seedance-2.0-fast-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_2_FAST, provider: 'route', model: '',
    generationTypes: ['REFERENCE'], aspectRatios: ['16:9', '1:1', '9:16'], durations: [15], maxImages: 9, qualities: ['480p', '720p'], referenceLimits: seedanceFastReferenceLimits,
  }),
});

// 特价版 differs from the standard model in billing only: the same quality, a
// little slower, and charged per request, so longer videos cost less per second.
export const valueVideoDescription = '按次计费，生成较长的视频更划算；质量与标准版相同，生成时间稍长';
function valueVideoModel(id, label, text, reference, iconKey = 'bytedance', description = valueVideoDescription) {
  return Object.freeze({ id, label, description, iconKey, profiles: Object.freeze({
    TEXT: Object.freeze({ ...text, key: `${id}-text`, modelId: id }),
    REFERENCE: Object.freeze({ ...reference, key: `${id}-reference`, modelId: id }),
  }) });
}

const seedance25FlashText = Object.freeze({ ...profiles.seedance25Text, qualities: ['480p', '720p', '1080p'] });
const seedance25FlashReference = Object.freeze({ ...profiles.seedance25Reference, qualities: ['480p', '720p', '1080p'] });
const magi2Text = Object.freeze({ ...profiles.seedance25Text, qualities: ['480p', '720p', '1080p'], referenceLimits: seedanceReferenceLimits });
const magi2Reference = Object.freeze({ ...profiles.seedance25Reference, qualities: ['480p', '720p', '1080p'], maxImages: 9, referenceLimits: seedanceReferenceLimits });

// Seedance 2.6 renders 4–45 s with up to 50 reference images, 10 videos and
// 10 audio clips. The full model offers 720p, 1080p and 4K; Flash stops at 1080p.
const seedance26ReferenceLimits = Object.freeze({ image: 50, video: 10, audio: 10, total: 70 });
const seedance26Ratios = Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
const seedance26Text = Object.freeze({ ...profiles.seedance25Text, aspectRatios: seedance26Ratios, durations: [15], qualities: ['720p', '1080p', '4k'], referenceLimits: seedance26ReferenceLimits });
const seedance26Reference = Object.freeze({ ...profiles.seedance25Reference, aspectRatios: seedance26Ratios, durations: [15], maxImages: 50, qualities: ['720p', '1080p', '4k'], referenceLimits: seedance26ReferenceLimits });
const seedance26FlashText = Object.freeze({ ...seedance26Text, qualities: ['720p', '1080p'] });
const seedance26FlashReference = Object.freeze({ ...seedance26Reference, qualities: ['720p', '1080p'] });

// Kling 4.5 makes videos from text, from a first frame, or from a first and a
// last frame (two images at most, no videos or audio). Its special offer keeps
// up to 6 reference images.
const kling45FrameLimits = Object.freeze({ image: 2, video: 0, audio: 0, total: 2 });
const kling45Text = Object.freeze({ ...profiles.seedance2Text, qualities: ['480p', '1080p'], referenceLimits: kling45FrameLimits });
const kling45FirstLast = Object.freeze({ ...profiles.seedance2Reference, generationTypes: ['FIRST&LAST'], maxImages: 2, qualities: ['480p', '1080p'], referenceLimits: kling45FrameLimits });
const kling45ValueReferenceLimits = Object.freeze({ image: 6, video: 0, audio: 0, total: 6 });
const kling45ValueText = Object.freeze({ ...kling45Text, referenceLimits: kling45ValueReferenceLimits });
const kling45ValueReference = Object.freeze({ ...profiles.seedance2Reference, maxImages: 6, qualities: ['480p', '1080p'], referenceLimits: kling45ValueReferenceLimits });

// Meta Muse Video 2 renders 4–30 s at 720p only, in six ratios, with up to
// 20 reference images, 5 videos and 5 audio clips. Reference video is not
// billed separately. https://dev.meta.ai/docs/muse-video
const museReferenceLimits = Object.freeze({ image: 20, video: 5, audio: 5, total: 30 });
const museRatios = Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
const museText = Object.freeze({ ...profiles.seedance2Text, aspectRatios: museRatios, durations: [10], qualities: ['720p'], referenceLimits: museReferenceLimits });
const museReference = Object.freeze({ ...profiles.seedance2Reference, aspectRatios: museRatios, durations: [10], maxImages: 20, qualities: ['720p'], referenceLimits: museReferenceLimits });
const museDescription = '用文字创作有声视频，结合最多 20 张图片、5 段视频和 5 段音频参考，4–30 秒，720p';

const modelCatalog = Object.freeze([
  Object.freeze({ id: VIDEO_MODEL_IDS.WAN_3, label: 'Wan 3.0', description: '用文字创作视频，结合图片、视频和音频参考呈现画面与动作，支持 480p、720p、1080p', iconKey: 'wan', profiles: Object.freeze({
    TEXT: Object.freeze({ ...profiles.seedance2Text, key: 'wan-3.0-text', modelId: VIDEO_MODEL_IDS.WAN_3 }),
    REFERENCE: Object.freeze({ ...profiles.seedance2Reference, key: 'wan-3.0-reference', modelId: VIDEO_MODEL_IDS.WAN_3 }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.WAN_3_VALUE, 'Wan 3.0 特价', profiles.seedance2Text, profiles.seedance2Reference, 'wan'),
  Object.freeze({ id: VIDEO_MODEL_IDS.HAPPYWAN, label: 'HappyWan', description: '用文字创作视频，结合图片、视频和音频参考呈现画面与动作，支持 480p、720p、1080p；使用参考视频时，参考视频时长按相同单价另计', iconKey: 'wan', profiles: Object.freeze({
    TEXT: Object.freeze({ ...profiles.seedance2Text, key: 'happywan-text', modelId: VIDEO_MODEL_IDS.HAPPYWAN }),
    REFERENCE: Object.freeze({ ...profiles.seedance2Reference, key: 'happywan-reference', modelId: VIDEO_MODEL_IDS.HAPPYWAN }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.HAPPYWAN_VALUE, 'HappyWan 特价', profiles.seedance2Text, profiles.seedance2Reference, 'wan', `${valueVideoDescription}；使用参考视频时，参考视频时长按相同单价另计`),
  Object.freeze({ id: VIDEO_MODEL_IDS.KLING_4, label: 'Kling 4.0', description: '用文字创作视频，结合图片、视频和音频参考呈现画面与动作，支持 480p、720p、1080p', iconKey: 'kling', profiles: Object.freeze({
    TEXT: Object.freeze({ ...profiles.seedance2Text, key: 'kling-4.0-text', modelId: VIDEO_MODEL_IDS.KLING_4 }),
    REFERENCE: Object.freeze({ ...profiles.seedance2Reference, key: 'kling-4.0-reference', modelId: VIDEO_MODEL_IDS.KLING_4 }),
  }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.KLING_45, label: 'Kling 4.5', description: '支持文生视频、首帧生视频和首尾帧生视频，支持 480p、1080p', iconKey: 'kling', profiles: Object.freeze({
    TEXT: Object.freeze({ ...kling45Text, key: 'kling-4.5-text', modelId: VIDEO_MODEL_IDS.KLING_45 }),
    'FIRST&LAST': Object.freeze({ ...kling45FirstLast, key: 'kling-4.5-first-last', modelId: VIDEO_MODEL_IDS.KLING_45 }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.KLING_45_VALUE, 'Kling 4.5 特价', kling45ValueText, kling45ValueReference, 'kling', `${valueVideoDescription}；可加入最多 6 张参考图片`),
  Object.freeze({ id: VIDEO_MODEL_IDS.MUSE_2, label: 'Muse 2.0', description: museDescription, iconKey: 'meta', profiles: Object.freeze({
    TEXT: Object.freeze({ ...museText, key: 'muse-2.0-text', modelId: VIDEO_MODEL_IDS.MUSE_2 }),
    REFERENCE: Object.freeze({ ...museReference, key: 'muse-2.0-reference', modelId: VIDEO_MODEL_IDS.MUSE_2 }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.MUSE_2_VALUE, 'Muse 2.0 特价', museText, museReference, 'meta', `${valueVideoDescription}；可加入最多 20 张图片、5 段视频和 5 段音频参考，4–30 秒，720p`),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_2, label: 'Seedance 2.0', description: '支持多种时长、1:1/16:9/9:16 文生视频与参考图视频', iconKey: 'bytedance', profiles: Object.freeze({ TEXT: profiles.seedance2Text, REFERENCE: profiles.seedance2Reference }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_2_MINI, label: 'Seedance 2.0 Mini', description: '支持文生视频与多模态参考视频', iconKey: 'bytedance', profiles: Object.freeze({ TEXT: profiles.seedance2MiniText, REFERENCE: profiles.seedance2MiniReference }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_25, label: 'Seedance 2.5', description: '支持多种时长，最多 30 张图片、10 段视频和 10 段音频', iconKey: 'bytedance', profiles: Object.freeze({ TEXT: profiles.seedance25Text, REFERENCE: profiles.seedance25Reference }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_25_SLOW, label: 'Seedance 2.5 慢速', description: '与 Seedance 2.5 画面能力相同，生成时间较长，适合不赶时间的任务', iconKey: 'bytedance', profiles: Object.freeze({
    TEXT: Object.freeze({ ...profiles.seedance25Text, key: 'seedance-2.5-slow-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_25_SLOW }),
    REFERENCE: Object.freeze({ ...profiles.seedance25Reference, key: 'seedance-2.5-slow-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_25_SLOW }),
  }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_25_FLASH, label: 'Seedance 2.5 Flash', description: '生成速度更快、价格更低，支持 480p、720p、1080p，最多 30 张图片、10 段视频和 10 段音频', iconKey: 'bytedance', profiles: Object.freeze({
    TEXT: Object.freeze({ ...seedance25FlashText, key: 'seedance-2.5-flash-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_25_FLASH }),
    REFERENCE: Object.freeze({ ...seedance25FlashReference, key: 'seedance-2.5-flash-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_25_FLASH }),
  }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.MAGI_2, label: 'MAGI 2', description: '用文字创作视频，结合图片、视频和音频参考呈现画面与动作，最长 30 秒，支持 480p、720p、1080p', iconKey: 'sandai', profiles: Object.freeze({
    TEXT: Object.freeze({ ...magi2Text, key: 'magi-2-text', modelId: VIDEO_MODEL_IDS.MAGI_2 }),
    REFERENCE: Object.freeze({ ...magi2Reference, key: 'magi-2-reference', modelId: VIDEO_MODEL_IDS.MAGI_2 }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE, 'Seedance 2.0 Mini 特价', profiles.seedance2MiniText, profiles.seedance2MiniReference),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_2_VALUE, 'Seedance 2.0 特价', profiles.seedance2Text, profiles.seedance2Reference),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_2_FAST, label: 'Seedance 2.0 Fast', description: '支持 480p、720p，最多 9 张图片、3 段视频和 3 段音频参考', iconKey: 'bytedance', profiles: Object.freeze({ TEXT: profiles.seedance2FastText, REFERENCE: profiles.seedance2FastReference }) }),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE, 'Seedance 2.0 Fast 特价', profiles.seedance2FastText, profiles.seedance2FastReference),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_25_VALUE, 'Seedance 2.5 特价', profiles.seedance25Text, profiles.seedance25Reference),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE, 'Seedance 2.5 Flash 特价', seedance25FlashText, seedance25FlashReference),
  valueVideoModel(VIDEO_MODEL_IDS.MAGI_2_VALUE, 'MAGI 2 特价', magi2Text, magi2Reference, 'sandai'),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_26, label: 'Seedance 2.6', description: '最长 45 秒，支持 720p、1080p、4K，最多 50 张图片、10 段视频和 10 段音频参考', iconKey: 'bytedance', profiles: Object.freeze({
    TEXT: Object.freeze({ ...seedance26Text, key: 'seedance-2.6-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_26 }),
    REFERENCE: Object.freeze({ ...seedance26Reference, key: 'seedance-2.6-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_26 }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_26_VALUE, 'Seedance 2.6 特价', seedance26Text, seedance26Reference, 'bytedance', `${valueVideoDescription}；最长 45 秒，支持 720p、1080p、4K`),
  Object.freeze({ id: VIDEO_MODEL_IDS.SEEDANCE_26_FLASH, label: 'Seedance 2.6 Flash', description: '生成速度更快、价格更低，最长 45 秒，支持 720p、1080p，最多 50 张图片、10 段视频和 10 段音频参考', iconKey: 'bytedance', profiles: Object.freeze({
    TEXT: Object.freeze({ ...seedance26FlashText, key: 'seedance-2.6-flash-text', modelId: VIDEO_MODEL_IDS.SEEDANCE_26_FLASH }),
    REFERENCE: Object.freeze({ ...seedance26FlashReference, key: 'seedance-2.6-flash-reference', modelId: VIDEO_MODEL_IDS.SEEDANCE_26_FLASH }),
  }) }),
  valueVideoModel(VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE, 'Seedance 2.6 Flash 特价', seedance26FlashText, seedance26FlashReference, 'bytedance', `${valueVideoDescription}；最长 45 秒，支持 720p、1080p`),
  Object.freeze({ id: VIDEO_MODEL_IDS.MINIMAX_H3_15S, label: 'Minimax H3', description: '支持最多 9 张参考图片 + 3 段参考音频，1～15 秒视频生成', iconKey: 'minimax', profiles: Object.freeze({ TEXT: profiles.minimaxH315s, REFERENCE: profiles.minimaxH315s }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.OAI, label: 'Omni Flash', description: 'Google 最新视频模型，高质量，英文支持效果好', profiles: Object.freeze({ TEXT: profiles.oai, REFERENCE: profiles.oai }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.VEO_31, label: 'Veo 3.1', description: '支持首尾帧、支持1080P', profiles: Object.freeze({ TEXT: profiles.veo31Text, REFERENCE: profiles.veo31Reference, 'FIRST&LAST': profiles.veo31FirstLast }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.GROK, label: 'Grok 1.5', description: '全能视频模型，支持最长30秒视频，7张参考图', profiles: Object.freeze({ TEXT: profiles.standard, REFERENCE: profiles.standard }) }),
  Object.freeze({ id: VIDEO_MODEL_IDS.VEO, label: 'Veo 3.1 Fast', description: '支持首尾帧模式，固定8秒，速度快', availability: 'coming-soon', profiles: Object.freeze({ TEXT: profiles.veoFastText, REFERENCE: profiles.veoFastReference, 'FIRST&LAST': profiles.veoFastFirstLast }) }),
]);

function standardModelForDuration() {
  return ttapiFastModel;
}

export const VIDEO_ASPECT_RATIOS = Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);

function configuredProfile(profile, generationType, settings) {
  if (!settings) return profile;
  const limits = { ...settings.referenceLimits };
  limits.total = limits.image + limits.video + limits.audio;
  return { ...profile, aspectRatios: [...settings.aspectRatios],
    maxImages: generationType === 'TEXT' ? 0 : generationType === 'FIRST&LAST' ? Math.min(2, limits.image) : limits.image,
    referenceLimits: generationType === 'FIRST&LAST' ? { image: Math.min(2, limits.image), video: 0, audio: 0, total: Math.min(2, limits.image) } : limits,
  };
}

function publicMode(profile, generationType) {
  const minImages = generationType === 'TEXT' ? 0 : 1;
  return {
    generationType,
    aspectRatios: [...profile.aspectRatios],
    durations: [...profile.durations],
    qualityOptions: [...profile.qualities],
    pricing: profile.pricing || null,
    referenceLimits: profile.referenceLimits ? { ...profile.referenceLimits } : null,
    pricingByQuality: profile.pricingByQuality
      ? Object.fromEntries(Object.entries(profile.pricingByQuality).map(([quality, pricing]) => [quality, { ...pricing }]))
      : undefined,
    minImages,
    maxImages: generationType === 'TEXT' ? 0 : profile.maxImages,
  };
}

function modelForId(modelId) {
  return modelCatalog.find(model => model.id === modelId);
}

function normalizedModelId(input) {
  const value = String(input.videoModel ?? input.modelId ?? '').trim().toLowerCase();
  if (value === LEGACY_VIDEO_MODEL_IDS.GUGU_2 || value === 'grok-imagine-video' || value === 'grok-imagine-video-1.5' || value === 'grok-video-1.5') return VIDEO_MODEL_IDS.MINIMAX_H3_15S;
  if (value === 'firefly-veo-3.1') return VIDEO_MODEL_IDS.VEO_31;
  return value || '';
}

function profileFor(modelId, generationType, duration) {
  if (modelId) {
    const selected = modelForId(modelId);
    if (!selected) throw Object.assign(new Error('不支持的视频模型'), { statusCode: 400 });
    const profile = selected.profiles[generationType];
    if (!profile) throw Object.assign(new Error(`${selected.label} 不支持${generationType === 'FIRST&LAST' ? '首尾帧' : generationType === 'REFERENCE' ? '参考元素' : '文本生成'}模式`), { statusCode: 400 });
    return { profile, selected };
  }

  // Existing short-drama projects and clients created before the model picker
  // continue to use the prior automatic routing. New UI requests always send
  // a modelId, so its selected model is the source of truth.
  const profile = generationType === 'FIRST&LAST' ? profiles.continuity : duration === 8 ? profiles.veo : profiles.standard;
  return { profile, selected: modelForId(profile.modelId) };
}

export function videoModelProviderConfigured(modelId, env = process.env) {
  const model = modelForId(modelId);
  const profile = model?.profiles.TEXT || model?.profiles.REFERENCE;
  if (!profile) return false;
  if (profile.provider === 'route') return true;
  const key = profile.provider === 'ttapi' ? 'TTAPI_API_KEY'
    : profile.provider === 'autodl' ? 'AUTODL_COMFYUI_KEY'
    : profile.provider === 'duomi' ? 'DUOMI_API_KEY'
    : modelId === VIDEO_MODEL_IDS.VEO_31 ? 'OAIAPI_VEO_KEY' : 'OAIAPI_GEMINI_KEY';
  return Boolean(String(env[key] || '').trim());
}

export function publicVideoCapabilities(settingsForModel = () => null) {
  return {
    models: modelCatalog.filter(model => !model.featureOnly).map(model => ({
      id: model.id,
      label: model.label,
      description: model.description || '',
      availability: model.availability || 'available',
      iconKey: model.iconKey || model.id,
      modes: Object.entries(model.profiles).map(([generationType, profile]) => publicMode(configuredProfile(profile, generationType, settingsForModel(model.id)), generationType)).filter(mode => mode.generationType === 'TEXT' || (mode.generationType === 'FIRST&LAST' ? mode.maxImages > 0 : (mode.referenceLimits?.total ?? mode.maxImages) > 0)),
    })),
    generationTypes: [
      { value: 'TEXT', label: '文本生成', description: '不锁定画面，以镜头提示词直接生成。', minImages: 0, maxImages: 0 },
      { value: 'FIRST&LAST', label: '首尾帧', description: '锁定开始与结束画面，适合连续动作和镜头衔接。', minImages: 1, maxImages: 2 },
      { value: 'REFERENCE', label: '参考元素', description: '将角色、场景或物品作为画面元素参考。', minImages: 1, maxImages: 7 },
    ],
    qualityOptions: ['480p', '720p', '768p', '1080p', '4k'],
    continuityDuration: 8,
    continuityRatios: ['16:9', '9:16'],
    standardDurations: [...profiles.standard.durations],
    veoDurations: [...profiles.veo.durations],
    standardRatios: [...profiles.standard.aspectRatios],
    // Keep this compatibility block limited to public display metadata. The
    // actual provider model/workflow identifiers stay server-side.
    routing: [
      { modelId: VIDEO_MODEL_IDS.GROK, label: 'Grok 1.5', mode: 'TEXT|REFERENCE', durations: [10, 15, 20, 30], qualities: ['480p', '720p'], pricing: ttapiFastPricing },
      { modelId: VIDEO_MODEL_IDS.WAN_3_VALUE, label: 'Wan 3.0 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.WAN_3, label: 'Wan 3.0', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.HAPPYWAN, label: 'HappyWan', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.HAPPYWAN_VALUE, label: 'HappyWan 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.KLING_4, label: 'Kling 4.0', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.KLING_45, label: 'Kling 4.5', mode: 'TEXT|FIRST&LAST', duration: 15, qualities: ['480p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.KLING_45_VALUE, label: 'Kling 4.5 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.MUSE_2, label: 'Muse 2.0', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['720p'] },
      { modelId: VIDEO_MODEL_IDS.MUSE_2_VALUE, label: 'Muse 2.0 特价', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['720p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2, label: 'Seedance 2.0', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE, label: 'Seedance 2.0 Mini 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2_MINI, label: 'Seedance 2.0 Mini', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_25, label: 'Seedance 2.5', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p', '4k'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2_VALUE, label: 'Seedance 2.0 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_25_SLOW, label: 'Seedance 2.5 慢速', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p', '4k'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_25_FLASH, label: 'Seedance 2.5 Flash', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.MAGI_2, label: 'MAGI 2', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_25_VALUE, label: 'Seedance 2.5 特价', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p', '4k'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE, label: 'Seedance 2.5 Flash 特价', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_26, label: 'Seedance 2.6', mode: 'TEXT|REFERENCE', duration: 45, qualities: ['720p', '1080p', '4k'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_26_VALUE, label: 'Seedance 2.6 特价', mode: 'TEXT|REFERENCE', duration: 45, qualities: ['720p', '1080p', '4k'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_26_FLASH, label: 'Seedance 2.6 Flash', mode: 'TEXT|REFERENCE', duration: 45, qualities: ['720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE, label: 'Seedance 2.6 Flash 特价', mode: 'TEXT|REFERENCE', duration: 45, qualities: ['720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.MAGI_2_VALUE, label: 'MAGI 2 特价', mode: 'TEXT|REFERENCE', duration: 30, qualities: ['480p', '720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2_FAST, label: 'Seedance 2.0 Fast', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p'] },
      { modelId: VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE, label: 'Seedance 2.0 Fast 特价', mode: 'TEXT|REFERENCE', duration: 15, qualities: ['480p', '720p'] },
      { modelId: VIDEO_MODEL_IDS.OAI, label: 'Omni Flash', mode: 'TEXT|REFERENCE', duration: 10 },
      { modelId: VIDEO_MODEL_IDS.VEO_31, label: 'Veo 3.1', mode: 'TEXT|REFERENCE|FIRST&LAST', duration: 8, qualities: ['720p', '1080p'] },
      { modelId: VIDEO_MODEL_IDS.MINIMAX_H3_15S, label: 'Minimax H3', mode: 'TEXT|REFERENCE', durations: [...profiles.minimaxH315s.durations], qualities: [...profiles.minimaxH315s.qualities] },
      { modelId: VIDEO_MODEL_IDS.VEO, label: 'Veo 3.1 Fast', mode: 'TEXT|REFERENCE|FIRST&LAST', duration: 8, qualities: ['720p'], availability: 'coming-soon' },
    ],
    restrictions: { referencePortraitUnsupported: false },
  };
}

/** The duration a request uses when it names none, the same one the client starts with. */
export function defaultVideoDuration(modelId, generationType = 'TEXT') {
  const requestedType = String(generationType || 'TEXT').toUpperCase();
  return [VIDEO_MODEL_IDS.VEO, VIDEO_MODEL_IDS.VEO_31].includes(modelId)
    ? 8
    : [VIDEO_MODEL_IDS.MUSE_2, VIDEO_MODEL_IDS.MUSE_2_VALUE].includes(modelId)
      ? 10
    : [VIDEO_MODEL_IDS.SEEDANCE_26, VIDEO_MODEL_IDS.SEEDANCE_26_VALUE, VIDEO_MODEL_IDS.SEEDANCE_26_FLASH, VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE].includes(modelId)
      ? seedance26Text.durations[0]
    : modelId === VIDEO_MODEL_IDS.MINIMAX_H3_15S
      ? profiles.minimaxH315s.defaultDuration
      : [VIDEO_MODEL_IDS.WAN_3, VIDEO_MODEL_IDS.WAN_3_VALUE, VIDEO_MODEL_IDS.HAPPYWAN, VIDEO_MODEL_IDS.HAPPYWAN_VALUE, VIDEO_MODEL_IDS.KLING_4, VIDEO_MODEL_IDS.KLING_45, VIDEO_MODEL_IDS.KLING_45_VALUE, VIDEO_MODEL_IDS.SEEDANCE_2, VIDEO_MODEL_IDS.SEEDANCE_2_MINI, VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE, VIDEO_MODEL_IDS.SEEDANCE_2_VALUE].includes(modelId)
        ? profiles.seedance2Text.durations[0]
        : [VIDEO_MODEL_IDS.SEEDANCE_25, VIDEO_MODEL_IDS.SEEDANCE_25_VALUE, VIDEO_MODEL_IDS.SEEDANCE_25_SLOW, VIDEO_MODEL_IDS.SEEDANCE_25_FLASH, VIDEO_MODEL_IDS.MAGI_2, VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE, VIDEO_MODEL_IDS.MAGI_2_VALUE].includes(modelId)
          ? profiles.seedance25Text.durations[0]
        : [VIDEO_MODEL_IDS.SEEDANCE_2_FAST, VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE].includes(modelId)
          ? profiles.seedance2FastText.durations[0]
        : requestedType === 'FIRST&LAST' ? profiles.continuity.durations[0] : profiles.standard.durations[0];
}

export function validateVideoRequest(input, referenceCount = 0, settingsForModel = () => null) {
  const requestedType = String(input.generationType || (referenceCount ? 'REFERENCE' : 'TEXT')).toUpperCase();
  if (!Object.values(VIDEO_GENERATION_TYPES).includes(requestedType)) throw Object.assign(new Error('不支持的视频生成模式'), { statusCode: 400 });
  const modelId = normalizedModelId(input);
  const defaultDuration = defaultVideoDuration(modelId, requestedType);
  const durationInput = input.duration;
  const requestedDuration = durationInput === undefined || durationInput === null || String(durationInput).trim() === ''
    ? defaultDuration
    : Number(durationInput);
  if (!Number.isFinite(requestedDuration) || requestedDuration <= 0) throw Object.assign(new Error('视频时长必须是大于 0 秒的有效数值'), { statusCode: 400 });
  const { profile: baseProfile, selected } = profileFor(modelId, requestedType, requestedDuration);
  const profile = configuredProfile(baseProfile, requestedType, settingsForModel(selected?.id || baseProfile.modelId));
  if (modelId && selected?.availability === 'coming-soon') {
    throw Object.assign(new Error(`${selected.label} 即将上线，当前不可用`), { statusCode: 503 });
  }
  const aspectRatio = String(input.aspectRatio ?? input.aspect_ratio ?? '16:9').trim();
  const duration = requestedDuration;
  const rawQuality = input.quality !== undefined && input.quality !== null && String(input.quality).trim() !== ''
    ? input.quality
    : input.resolution;
  const quality = rawQuality === undefined || rawQuality === null || String(rawQuality).trim() === ''
    ? profile.qualities[0] || '720p'
    : String(rawQuality).trim();
  const modelLabel = selected?.label || '当前模型';

  if (!profile.aspectRatios.includes(aspectRatio)) throw Object.assign(new Error(`${requestedType === 'FIRST&LAST' ? '首尾帧' : modelLabel} 模式不支持 ${aspectRatio} 画幅`), { statusCode: 400 });
  if (profile.provider === 'route' ? !Number.isSafeInteger(duration) || duration <= 0 || duration > 3600 : !profile.durations.includes(duration)) throw Object.assign(new Error(`${requestedType === 'FIRST&LAST' ? '首尾帧模式时长固定为 8 秒' : `${modelLabel} 不支持 ${duration} 秒`}`), { statusCode: 400 });
  if (!profile.qualities.includes(quality)) throw Object.assign(new Error(`${modelLabel} 当前模式不支持所选清晰度`), { statusCode: 400 });
  if (requestedType === 'TEXT' && referenceCount) throw Object.assign(new Error('文本生成模式不能添加参考图片'), { statusCode: 400 });
  if (requestedType === 'FIRST&LAST' && (referenceCount < 1 || referenceCount > profile.maxImages)) throw Object.assign(new Error('首尾帧模式需要 1～2 张图片'), { statusCode: 400 });
  const referenceMax = profile.referenceLimits?.total ?? profile.maxImages;
  if (requestedType === 'REFERENCE' && (referenceCount < 1 || referenceCount > referenceMax)) throw Object.assign(new Error(`参考元素模式需要 1～${referenceMax} 个参考素材`), { statusCode: 400 });

  return {
    profileKey: profile.key,
    modelId: profile.modelId,
    provider: profile.provider,
    model: profile.key === 'standard' ? standardModelForDuration() : profile.model,
    generationType: requestedType,
    aspectRatio,
    duration,
    quality,
    pricing: profile.pricingByQuality?.[quality] || profile.pricing || null,
    pricingByQuality: profile.pricingByQuality || null,
    maxImages: profile.maxImages,
    referenceLimits: profile.referenceLimits ? { ...profile.referenceLimits } : null,
  };
}

export function buildVideoPayload(task, refs) {
  const referenceGroups = Array.isArray(refs) ? { images: refs, videos: [], audios: [] } : (refs || { images: [], videos: [], audios: [] });
  if (task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2 || task.videoProfile?.startsWith('seedance-2.0-')) {
    const payload = { model: task.model, prompt: task.prompt, aspect_ratio: task.aspectRatio, seconds: task.duration, resolution: task.quality || '720p' };
    if (referenceGroups.images?.length) payload.reference_image_urls = referenceGroups.images.slice(0, task.referenceLimits?.image || task.maxReferenceImages || 9);
    if (referenceGroups.videos?.length) payload.reference_videos = referenceGroups.videos.slice(0, task.referenceLimits?.video || 3);
    if (referenceGroups.audios?.length) payload.reference_audios = referenceGroups.audios.slice(0, task.referenceLimits?.audio || 3);
    return payload;
  }
  const payload = {
    model: task.model,
    prompt: task.prompt,
    aspect_ratio: task.aspectRatio,
    duration: task.duration,
    quality: task.quality || '720p',
  };
  const isVeoModel = [VIDEO_MODEL_IDS.VEO, VIDEO_MODEL_IDS.VEO_31].includes(task.videoModelId) || ['veo', 'continuity', 'veo-31'].includes(task.videoProfile);
  if (isVeoModel) payload.generation_type = task.generationType || (refs.length ? 'REFERENCE' : 'TEXT');
  if (refs.length) payload.image_urls = refs.slice(0, task.maxReferenceImages || (isVeoModel ? 3 : task.videoProfile === 'continuity' ? 2 : 7));
  if (task.videoProfile === 'standard') payload.oversea = false;
  return payload;
}
