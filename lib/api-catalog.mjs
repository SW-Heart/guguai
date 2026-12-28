// Public model catalog for the OpenAI-compatible API. Everything here is
// derived from the same live model controls, routes and prices the desktop
// client uses, so a channel or parameter change in the admin console is
// reflected in /v1/models and the API documentation without code changes.

import { IMAGE_4K_MODEL_ID } from '../public/features/generation/image-4k.js';
import { parseMidjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { PAN_DIRECTIONS } from '../public/features/generation/midjourney-actions.js';
import { MASKED_EDIT_RATIOS, midjourneyQuantity, MIDJOURNEY_EDIT_IMAGE_LIMIT, midjourneyEditModelId, MIDJOURNEY_MODELS, MIDJOURNEY_STYLE_CODE_LIMIT, MIDJOURNEY_STYLE_IMAGE_LIMIT, MIDJOURNEY_PROFILE_CODE_LIMIT, midjourneyModel, normalizeProfileCodes, normalizeStyleCodes } from './midjourney-models.mjs';
import { GPT_IMAGE_26_MODEL_ID, GPT_IMAGE_26_ASPECTS, GPT_IMAGE_26_DIMENSIONS, GPT_IMAGE_26_QUALITIES, gptImage26Selection } from './gpt-image-26.mjs';
import { MINIMAX_H3_DIMENSIONS, VIDEO_MODEL_IDS, defaultVideoDuration } from './video-capabilities.mjs';
import { SEEDREAM_DIMENSIONS, SEEDREAM_DIMENSIONS_BY_QUALITY, seedreamModel, seedreamQualityError, seedreamSize, seedreamQualityForSize } from './seedream.mjs';
import { nanoBananaModel } from './nano-banana.mjs';

export const API_MODEL_CREATED = 1767225600; // 2026-01-01T00:00:00Z, stable for /v1/models

const GPT_IMAGE_2 = 'gpt-image-2';
const GPT_IMAGE_25 = 'gpt-image-2.5';

export const GPT_IMAGE_25_DIMENSIONS = Object.freeze({
  '1:1': Object.freeze({ '1k':'1024x1024', '2k':'2048x2048', '4k':'2880x2880' }),
  '2:3': Object.freeze({ '1k':'816x1232', '2k':'1360x2048', '4k':'2352x3520' }),
  '3:2': Object.freeze({ '1k':'1232x816', '2k':'2048x1360', '4k':'3520x2352' }),
  '3:4': Object.freeze({ '1k':'880x1184', '2k':'1552x2080', '4k':'2336x3120' }),
  '4:3': Object.freeze({ '1k':'1184x880', '2k':'2080x1552', '4k':'3120x2336' }),
  '16:9': Object.freeze({ '1k':'1360x768', '2k':'2048x1152', '4k':'3536x1984' }),
  '9:16': Object.freeze({ '1k':'768x1360', '2k':'1152x2048', '4k':'1984x3536' }),
  '1:2': Object.freeze({ '1k':'720x1440', '2k':'1024x2048', '4k':'1920x3840' }),
  '2:1': Object.freeze({ '1k':'1440x720', '2k':'2048x1024', '4k':'3840x1920' }),
  '5:4': Object.freeze({ '1k':'1120x896', '2k':'1920x1536', '4k':'3200x2560' }),
  '4:5': Object.freeze({ '1k':'896x1120', '2k':'1536x1920', '4k':'2560x3200' }),
});

// Common OpenAI image sizes map onto the aspect ratios GPT-Image-2 accepts.
const OPENAI_IMAGE_SIZE_RATIOS = Object.freeze({ '1024x1024':'1:1', '1536x1024':'3:2', '1024x1536':'2:3', auto:'1:1' });

const VIDEO_SHORT_SIDE = Object.freeze({ '480p':480, '720p':720, '768p':768, '1080p':1080, '4k':2160 });
const MODE_NAMES = Object.freeze({ TEXT:'text', REFERENCE:'reference', 'FIRST&LAST':'first_last' });
const MODE_LABELS = Object.freeze({ text:'文生视频', reference:'参考素材生成', first_last:'首尾帧生成' });
// 版本由模型决定。其他版本号仍然接受，避免已有调用报错，实际按所选模型的版本生成。
const MIDJOURNEY_VERSIONS = Object.freeze(['6', '6.1', '7', '8', '8.1', '8.2', '9', 'niji 8']);
const MIDJOURNEY_QUALITIES = Object.freeze(['0.25', '0.5', '1', '2', '4']);
const MIDJOURNEY_RESOLUTIONS = Object.freeze(['1k', '2k']);
const IMAGE_REFERENCE_LIMIT = 7;
// Links go to the model unchanged, so only files we receive can be made smaller.
const IMAGE_SIZE_RULE = '使用链接时，图片需小于 10 MB；上传文件或 data URL 时不超过 20 MB，达到 10 MB 会自动压缩。';

export function apiParamError(message, param = null, statusCode = 400, code = 'invalid_parameter') {
  return Object.assign(new Error(message), { statusCode, apiParam:param, apiCode:code, publicMessage:message });
}

const evenRound = value => Math.round(value / 2) * 2;

// Every size an image model accepts, grouped by aspect ratio: one row per
// ratio, one exact size per resolution tier. Published so callers can see the
// complete list instead of guessing from a flat array.
function imageSizeTable(dimensions, qualities) {
  return Object.entries(dimensions).map(([aspectRatio, tiers]) => ({
    aspect_ratio:aspectRatio,
    sizes:Object.fromEntries(qualities.filter(quality => tiers[quality]).map(quality => [quality, tiers[quality]])),
  }));
}

// Models whose upstream renders fixed frame sizes that differ from the
// aspect-ratio arithmetic below publish those exact sizes instead.
const VIDEO_DIMENSION_OVERRIDES = Object.freeze({ [VIDEO_MODEL_IDS.MINIMAX_H3_15S]: MINIMAX_H3_DIMENSIONS });

export function videoDimensions(aspectRatio, quality, modelId = '') {
  const override = VIDEO_DIMENSION_OVERRIDES[modelId];
  if (override) return override[quality]?.[aspectRatio] || '';
  const shortSide = VIDEO_SHORT_SIDE[quality];
  const match = /^(\d+):(\d+)$/.exec(String(aspectRatio));
  if (!shortSide || !match) return '';
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return '';
  if (width === height) return `${shortSide}x${shortSide}`;
  const longSide = evenRound(shortSide * Math.max(width, height) / Math.min(width, height));
  return width > height ? `${longSide}x${shortSide}` : `${shortSide}x${longSide}`;
}

const uniqueSorted = values => [...new Set(values)].sort((a, b) => a - b);
const unique = values => [...new Set(values)];

function priceRows(prices, modelId) {
  return prices.filter(item => item.modelId === modelId && item.available !== false && Number.isFinite(Number(item.credits)))
    .map(item => ({
      quality:item.quality || '标准',
      seconds:Number.isFinite(Number(item.duration)) && item.duration !== null ? Number(item.duration) : null,
      unit:item.unit === 'second' ? 'second' : item.unit === 'song' ? 'song' : 'request',
      credits:Number(item.credits),
      yuan:Number(Number(item.yuan).toFixed(4)),
    }));
}

function imageModelEntry(model, prices, imageAspectRatios) {
  const base = {
    id:model.id,
    object:'model',
    created:API_MODEL_CREATED,
    owned_by:'gugu-ai',
    type:'image',
    name:model.id === GPT_IMAGE_2 ? 'GPT-Image-2' : model.label,
    description:model.description || '',
    endpoints:['/v1/images/generations', '/v1/images/edits'],
    pricing:priceRows(prices, model.id),
    limits:{ reference_images:IMAGE_REFERENCE_LIMIT },
  };
  const prompt = { name:'prompt', type:'string', required:true, description:'画面描述，最多 5000 个字符。' };
  const image = { name:'image', type:'file | string | array', required:false, endpoints:['/v1/images/edits'], description:`参考图，最多 ${IMAGE_REFERENCE_LIMIT} 张。支持文件上传、https 图片链接或 data URL；支持 PNG、JPEG、WebP。${IMAGE_SIZE_RULE}` };
  const seedream = seedreamModel(model.id);
  if (seedream) return { ...base, parameters:[
    prompt,
    { name:'size', type:'string', required:false, default:'1:1', values:[...Object.keys(SEEDREAM_DIMENSIONS), ...seedream.qualities.flatMap(quality => Object.values(SEEDREAM_DIMENSIONS_BY_QUALITY[quality]))], description:'画幅比例或输出尺寸。传入具体尺寸时，清晰度需与尺寸一致。' },
    { name:'quality', type:'string', required:false, default:'2k', values:[...seedream.qualities], description:'输出清晰度。' },
    { name:'n', type:'integer', required:false, default:1, min:1, max:10, description:'生成张数，每张单独计费。' }, image,
  ], size_table:imageSizeTable(Object.fromEntries(Object.keys(SEEDREAM_DIMENSIONS).map(aspect => [aspect, Object.fromEntries(seedream.qualities.map(quality => [quality, SEEDREAM_DIMENSIONS_BY_QUALITY[quality][aspect]]))])), seedream.qualities),
    ...(model.id === 'seedream-5.5' ? { size_note:'表中为标准尺寸，2K 的实际输出可能略有不同，以生成结果为准。' } : {}) };
  if (model.id === GPT_IMAGE_26_MODEL_ID) return { ...base, parameters:[
    prompt,
    { name:'size', type:'string', required:false, default:'1:1', values:[...GPT_IMAGE_26_ASPECTS, ...Object.values(GPT_IMAGE_26_DIMENSIONS).flatMap(Object.values)], description:'画幅比例或输出尺寸。传入具体尺寸时，清晰度需与尺寸一致。' },
    { name:'quality', type:'string', required:false, default:'1k', values:GPT_IMAGE_26_QUALITIES, description:'输出清晰度。' },
    { name:'n', type:'integer', required:false, default:1, min:1, max:10, description:'生成张数，每张单独计费。' }, image,
  ], size_table:imageSizeTable(GPT_IMAGE_26_DIMENSIONS, GPT_IMAGE_26_QUALITIES),
    size_note:'表中为标准尺寸，个别尺寸的实际输出可能略大，以生成结果为准。' };
  if (nanoBananaModel(model.id)) return { ...base, parameters:[
    prompt,
    { name:'size', type:'string', required:false, default:'1:1', values:imageAspectRatios, description:'画幅比例。' },
    { name:'quality', type:'string', required:false, default:'1k', values:[...nanoBananaModel(model.id).qualities], description:'输出清晰度。' },
    { name:'n', type:'integer', required:false, default:1, min:1, max:10, description:'生成张数，每张单独计费。' }, image,
  ] };
  if (model.id === GPT_IMAGE_25) {
    const sizes = Object.values(GPT_IMAGE_25_DIMENSIONS).flatMap(tiers => Object.values(tiers));
    return { ...base, parameters:[
      prompt,
      { name:'size', type:'string', required:false, default:'1024x1024', values:['auto', ...sizes], description:'输出尺寸。也可以传画幅比例（如 16:9）并配合 quality 选择清晰度。尺寸决定清晰度档位和价格。' },
      { name:'quality', type:'string', required:false, default:'1k', values:['1k', '2k', '4k'], description:'清晰度档位。传入具体尺寸时以尺寸为准；size 为 auto 或画幅比例时使用此参数。' },
      { name:'n', type:'integer', required:false, default:1, min:1, max:10, description:'生成张数，每张单独计费。' },
      image,
    ], aspect_ratios:Object.keys(GPT_IMAGE_25_DIMENSIONS), size_table:imageSizeTable(GPT_IMAGE_25_DIMENSIONS, ['1k', '2k', '4k']) };
  }
  const midjourney = midjourneyModel(model.id);
  if (midjourney) {
    const others = Object.values(MIDJOURNEY_MODELS).filter(item => item.id !== midjourney.id).map(item => `${item.label.replace('Midjourney ', '')} 请使用模型 ${item.id}`).join('；');
    const versionName = midjourney.label.replace('Midjourney ', '');
    const editPrices = midjourneyEditPrices(prices, midjourneyModel(midjourneyEditModelId(model.id)));
    return { ...base, ...(editPrices ? { edit:{ endpoint:'/v1/images/edits', model:midjourneyEditModelId(model.id), images:MIDJOURNEY_EDIT_IMAGE_LIMIT, pricing:editPrices, mask:{ sizes:[...MASKED_EDIT_RATIOS] } } } : {}), parameters:[
      { ...prompt, description:`画面描述，最多 5000 个字符。下面的字段会自动转成 Midjourney 参数。习惯在描述末尾手写参数也可以：--s、--c、--w、--seed、--iw、--no、--sref、--sw、--profile、--tile、--raw${editPrices ? '、--edit' : ''} 等会生效，和字段同时设置时以字段为准（字段为默认值时用手写的值）。比例、版本、清晰度和速度由字段或模型决定，写在描述里的 --ar、--v、--niji、--hd、--fast、--relax、--turbo 会被去掉；--repeat、--oref、--cref、--stop、--video 和 :: 权重不受支持，也会被去掉。` },
      { name:'size', type:'string', required:false, default:'1:1', values:imageAspectRatios, description:'画幅比例，对应 --ar。' },
      { name:'n', type:'integer', required:false, default:4, values:[4, 8], description:'生成张数，需为 4 的倍数。每 4 张为一组，按组计费。draft 为 true 时每组 24 张，默认 24，可传 24 或 48；传 4 或 8 会按 1 组或 2 组处理。' },
      { name:'version', type:'string', required:false, default:midjourney.version, values:[midjourney.version], description:`Midjourney 版本，由 model 决定，此模型固定为 ${versionName}（对应 ${midjourney.version.startsWith('niji') ? '' : '--v '}${midjourney.version.replace(/^niji/, '--niji')}），传入其他版本号也按 ${versionName} 生成和计费。${others}。` },
      { name:'resolution', type:'string', required:false, default:'1k', values:MIDJOURNEY_RESOLUTIONS, description:'清晰度。1k 为标准清晰度（1:1 时每张 1024×1024）；2k 为高清，对应 --hd，单张长宽都是标准的 2 倍（1:1 时每张 2048×2048）。2k 价格更高，见价格表。' },
      ...(midjourney.quality ? [{ name:'quality', type:'string', required:false, default:'1', values:MIDJOURNEY_QUALITIES, description:'画面质量，对应 --q。' }] : []),
      { name:'stylize', type:'integer', required:false, default:100, min:0, max:1000, description:'风格化程度，对应 --s。' },
      { name:'chaos', type:'integer', required:false, default:0, min:0, max:100, description:'多样性，对应 --c。' },
      { name:'weird', type:'integer', required:false, default:0, min:0, max:3000, description:'奇异度，对应 --w。' },
      ...(midjourney.exp ? [{ name:'exp', type:'integer', required:false, default:0, min:0, max:100, description:'实验美感，对应 --exp，数值越大细节和变化越丰富，0 为关闭。' }] : []),
      { name:'profile', type:'string | array', required:false, description:`个人风格编号，对应 --profile，如 "5eshz4d"，最多 ${MIDJOURNEY_PROFILE_CODE_LIMIT} 个。编号有适用的版本，和当前模型不匹配时任务会失败并退回费用。` },
      { name:'seed', type:'integer', required:false, min:0, max:4294967295, description:'随机种子，对应 --seed。不传则随机。' },
      { name:'negative_prompt', type:'string', required:false, description:'不希望出现的内容，对应 --no，最多 500 个字符。' },
      { name:'image_weight', type:'number', required:false, default:1, min:0, max:3, description:'参考图权重，对应 --iw，仅在提供参考图时生效。' },
      { name:'style_reference', type:'file | string | array', required:false, description:`风格参考，对应 --sref，只影响画面风格，不影响内容。可传风格图（https 图片链接、data URL 或文件，最多 ${MIDJOURNEY_STYLE_IMAGE_LIMIT} 张；链接指向的图片需小于 10 MB，文件和 data URL 不超过 20 MB）或风格编号（如 "2213253170"，最多 ${MIDJOURNEY_STYLE_CODE_LIMIT} 个），两者可以放在同一个数组里。也可以在描述末尾写 --sref，两处会合并。少数情况下可能无法应用，此时图片照常生成，任务的 style_reference_applied 为 false。` },
      { name:'style_weight', type:'integer', required:false, default:100, min:0, max:1000, description:'风格参考强度，对应 --sw，数值越大越接近参考风格，仅在提供风格参考时生效。' },
      { name:'tile', type:'boolean', required:false, default:false, description:'为 true 时生成可无缝平铺的图案，对应 --tile。' },
      { name:'raw', type:'boolean', required:false, default:false, description:'为 true 时使用 Raw 风格，对应 --raw。' },
      ...(midjourney.draft ? [{ name:'draft', type:'boolean', required:false, default:false, description:'为 true 时使用草稿模式，对应 --draft。单张约为标准长宽的一半（1:1 时 512×512），每组返回 24 张，价格和标准图一组相同，不能和 2k 同时使用。' }] : []),
      image,
      ...(editPrices ? [{ name:'edit', type:'boolean', required:false, default:false, endpoints:['/v1/images/edits'], description:`为 true 时改图：保持 image 中的人物，按描述更换衣服、动作和场景，对应 --edit。需要 1–${MIDJOURNEY_EDIT_IMAGE_LIMIT} 张角色图，不能和 tile、draft 同时使用，按改图价格计费。${midjourney.editModel ? `此模型会自动使用 ${midjourney.editModel} 改图。` : ''}在描述里写 --edit 效果相同。` }, { name:'mask', type:'file | string', required:false, endpoints:['/v1/images/edits'], description:`局部重画的遮罩图，只重画标出的区域，其余部分保留。需重画的区域设为透明，或使用黑白图并把该区域涂成白色；宽高比例需与 image 一致。此时 image 只能传 1 张原图，prompt 描述要画的内容，按改图标准清晰度的价格计费。` }] : []),
    ] };
  }
  return { ...base, parameters:[
    prompt,
    { name:'size', type:'string', required:false, default:'1:1', values:[...imageAspectRatios, ...Object.keys(OPENAI_IMAGE_SIZE_RATIOS)], description:'画幅比例；也接受 OpenAI 的 1024x1024（按 1:1）、1536x1024（按 3:2）、1024x1536（按 2:3）和 auto（按 1:1）。' },
    { name:'quality', type:'string', required:false, default:'medium', values:['low', 'medium', 'high'], description:'画面质量。' },
    { name:'n', type:'integer', required:false, default:1, min:1, max:10, description:'生成张数，每张单独计费。' },
    image,
  ] };
}

/** The price rows of editing, or null when the version cannot be edited right now. */
function midjourneyEditPrices(prices, { id, editPrices = [] }) {
  const pricing = priceRows(prices, id);
  const rows = editPrices.flatMap(({ resolution, quality }) => pricing.filter(row => row.quality === quality).map(row => ({ resolution, credits:row.credits, yuan:row.yuan })));
  return rows.length ? rows : null;
}

function videoModeEntry(mode, modelId) {
  const name = MODE_NAMES[mode.generationType] || String(mode.generationType || '').toLowerCase();
  const qualities = mode.qualityOptions || [];
  const aspectRatios = mode.aspectRatios || [];
  const sizes = qualities.flatMap(quality => aspectRatios.map(aspectRatio => ({ size:videoDimensions(aspectRatio, quality, modelId), aspect_ratio:aspectRatio, resolution:quality }))).filter(item => item.size);
  const limits = mode.referenceLimits || { image:mode.maxImages || 0, video:0, audio:0, total:mode.maxImages || 0 };
  const durationsByResolution = mode.durationsByQuality
    ? Object.fromEntries(Object.entries(mode.durationsByQuality).filter(([quality]) => qualities.includes(quality))
      .map(([quality, byRatio]) => [quality, uniqueSorted(Object.values(byRatio || {}).flat())]))
    : null;
  const seconds = uniqueSorted(mode.durations || []);
  const preferredSeconds = Number(defaultVideoDuration(modelId, mode.generationType));
  return {
    mode:name,
    label:MODE_LABELS[name] || name,
    seconds,
    default_seconds:seconds.includes(preferredSeconds) ? preferredSeconds : seconds[0],
    ...(durationsByResolution ? { seconds_by_resolution:durationsByResolution } : {}),
    aspect_ratios:aspectRatios,
    resolutions:qualities,
    sizes,
    references:name === 'text' ? { image:0, video:0, audio:0, total:0, min:0 }
      : name === 'first_last' ? { image:Math.min(2, mode.maxImages || 2), video:0, audio:0, total:Math.min(2, mode.maxImages || 2), min:1 }
        : { image:Number(limits.image || 0), video:Number(limits.video || 0), audio:Number(limits.audio || 0), total:Number(limits.total || 0), min:Math.max(1, Number(mode.minImages || 1)) },
  };
}

function videoModelEntry(model, prices) {
  const modes = (model.modes || []).map(mode => videoModeEntry(mode, model.id)).filter(mode => mode.seconds.length && mode.resolutions.length && mode.aspect_ratios.length);
  if (!modes.length) return null;
  const allSizes = unique(modes.flatMap(mode => mode.sizes.map(item => item.size)));
  const allSeconds = uniqueSorted(modes.flatMap(mode => mode.seconds));
  const textMode = modes.find(mode => mode.mode === 'text') || modes[0];
  const defaultSize = textMode.sizes.find(item => item.aspect_ratio === '16:9' && item.resolution === '720p')?.size
    || textMode.sizes.find(item => item.aspect_ratio === '16:9')?.size || textMode.sizes[0]?.size || '';
  return {
    id:model.id,
    object:'model',
    created:API_MODEL_CREATED,
    owned_by:'gugu-ai',
    type:'video',
    name:model.label,
    description:model.description || '',
    endpoints:['/v1/videos'],
    modes,
    pricing:priceRows(prices, model.id),
    parameters:[
      { name:'prompt', type:'string', required:true, description:'视频画面描述，最多 10000 个字符。' },
      { name:'seconds', type:'string | integer', required:false, default:String(textMode.default_seconds), values:allSeconds.map(String), description:'视频时长（秒），可选值以所选模式和清晰度为准。' },
      { name:'size', type:'string', required:false, default:defaultSize, values:allSizes, description:'画幅和清晰度的组合写法，如 1280x720 表示 16:9、720p，对照见 size 对照表。也可以改用 aspect_ratio 和 resolution 两个参数。' },
      { name:'aspect_ratio', type:'string', required:false, values:unique(modes.flatMap(mode => mode.aspect_ratios)), description:'画幅比例，与 size 二选一。都不传时优先 16:9。' },
      { name:'resolution', type:'string', required:false, values:unique(modes.flatMap(mode => mode.resolutions)), description:'清晰度，与 size 二选一。都不传时优先 720p。' },
      { name:'mode', type:'string', required:false, values:modes.map(mode => mode.mode), description:`生成方式。不传时：没有参考素材为 text，有参考素材为 ${modes.some(mode => mode.mode === 'reference') || !modes.some(mode => mode.mode === 'first_last') ? 'reference' : 'first_last'}。` },
      { name:'input_reference', type:'file | string | array', required:false, description:`参考图片，单张或数组。支持文件上传、https 链接或 data URL；PNG、JPEG 或 WebP。${IMAGE_SIZE_RULE}数量上限见下方生成方式表。${modes.some(mode => mode.mode === 'first_last') ? '首尾帧模式下按顺序作为首帧和尾帧，也可以只传首帧。' : ''}` },
      ...(modes.some(mode => mode.references.video) ? [{ name:'reference_videos', type:'file | string | array', required:false, description:'参考视频，单个或数组。支持文件上传、https 链接或 data URL；MP4、WebM 或 MOV，单个不超过 25 MB。' }] : []),
      ...(modes.some(mode => mode.references.audio) ? [{ name:'reference_audios', type:'file | string | array', required:false, description:'参考音频，单个或数组。支持文件上传、https 链接或 data URL；MP3、WAV、M4A、OGG 或 FLAC，单个不超过 25 MB。' }] : []),
    ],
  };
}

export const MUSIC_SONGS_MAX = 10;
const MUSIC_MODES = Object.freeze(['simple', 'custom']);
const MUSIC_VOCALS = Object.freeze({ female:'f', male:'m' });
const MUSIC_CUSTOM_ONLY = Object.freeze(['style', 'title', 'exclude_style', 'vocal_gender', 'style_weight', 'weirdness']);
const MUSIC_ACTIONS = Object.freeze(['cover', 'extend']);
const MUSIC_AUDIO_ONLY = Object.freeze(['action', 'continue_at', 'audio_weight']);
const MUSIC_DESCRIPTIONS = Object.freeze({
  'suno-v6.1':'根据一句描述或自己写的歌词创作完整歌曲，也可以生成纯音乐。成品更贴合描述。',
  'suno-v6.1-wild':'根据一句描述或自己写的歌词创作完整歌曲，也可以生成纯音乐。旋律和编曲更多变。',
});

function musicModelEntry(model, prices) {
  return {
    id:model.id,
    object:'model',
    created:API_MODEL_CREATED,
    owned_by:'gugu-ai',
    type:'music',
    name:model.label,
    description:MUSIC_DESCRIPTIONS[model.id] || model.description || '',
    endpoints:['/v1/music'],
    pricing:priceRows(prices, model.id),
    limits:{ songs_per_request:MUSIC_SONGS_MAX },
    modes:[
      { mode:'simple', label:'描述生成', description:'用 prompt 描述想要的音乐，歌词和曲风由模型完成。' },
      { mode:'custom', label:'自定义创作', description:'自己提供歌词（prompt）和曲风（style），可设置歌名、人声和风格强度。' },
      { mode:'custom', action:'cover', label:'翻唱', description:'提供一段音频链接（audio_url），保留原曲旋律；传入原歌词即可只换人声或曲风，也可以传入新歌词。' },
      { mode:'custom', action:'extend', label:'续写', description:'提供一段音频链接（audio_url），从 continue_at 秒处接着写下去，返回接好的完整歌曲。' },
    ],
    parameters:[
      { name:'prompt', type:'string', required:false, description:'simple 模式填音乐描述，最多 500 字；custom 模式填歌词，续写时填接下来要唱的歌词，最多 5000 字。翻唱时可以留空，但不会唱出原歌词，想保持原词请传入原歌词；生成纯音乐时不需要。' },
      { name:'mode', type:'string', required:false, default:'simple', values:[...MUSIC_MODES], description:'创作方式：simple 按描述生成，custom 按自己的歌词和曲风生成。' },
      { name:'instrumental', type:'boolean', required:false, default:false, description:'为 true 时生成不带人声的纯音乐。' },
      { name:'n', type:'integer', required:false, default:2, values:[2, 4, 6, 8, 10], description:'生成歌曲数，需为偶数，每首单独计费。' },
      { name:'style', type:'string', required:false, description:'曲风、乐器和情绪，例如“流行，钢琴，温暖”，最多 1000 字。仅 custom 模式；纯音乐必填，有歌词时不填由模型决定。' },
      { name:'title', type:'string', required:false, description:'歌名，最多 80 字。仅 custom 模式。' },
      { name:'exclude_style', type:'string', required:false, description:'不希望出现的风格或乐器，最多 255 字。仅 custom 模式。' },
      { name:'vocal_gender', type:'string', required:false, values:Object.keys(MUSIC_VOCALS), description:'人声性别。仅 custom 模式且不是纯音乐时可用。' },
      { name:'style_weight', type:'integer', required:false, min:0, max:100, description:'贴合 style 的程度，越高越贴合。仅 custom 模式。' },
      { name:'weirdness', type:'integer', required:false, min:0, max:100, description:'创意程度，越高越出人意料。仅 custom 模式。' },
      { name:'audio_url', type:'string', required:false, description:'翻唱或续写用的原音频，公开可访问的 https 链接；MP3、WAV、M4A、OGG 或 FLAC，不超过 50 MB。提供后 mode 默认为 custom。' },
      { name:'action', type:'string', required:false, values:[...MUSIC_ACTIONS], description:'cover 翻唱，extend 续写。提供 audio_url 时必填。' },
      { name:'continue_at', type:'number', required:false, description:'续写起点：从原音频第几秒开始接着写，需大于 0 且不超过音频时长。action 为 extend 时必填。' },
      { name:'audio_weight', type:'integer', required:false, min:0, max:100, description:'贴近原音频的程度，越高越像原曲。仅翻唱或续写。' },
    ],
  };
}

/**
 * Builds the public catalog from live configuration.
 * @param {{ imageModels:Array, videoModels:Array, musicModels?:Array, prices:Array, imageAspectRatios:string[] }} source
 */
export function buildApiModelCatalog({ imageModels = [], videoModels = [], musicModels = [], prices = [], imageAspectRatios = [] } = {}) {
  const images = imageModels.map(model => {
    const entry = imageModelEntry(model, prices, imageAspectRatios);
    const [price] = midjourneyModel(model.id)?.upscale4k ? priceRows(prices, IMAGE_4K_MODEL_ID) : [];
    return {
      ...entry,
      ...(price ? { upscale:{ endpoint:'/v1/images/upscale', resolution:'4k', credits:price.credits, yuan:price.yuan } } : {}),
      ...(midjourneyModel(model.id) ? { vary:{ endpoint:'/v1/images/vary' }, pan:{ endpoint:'/v1/images/pan', directions:Object.keys(PAN_DIRECTIONS) } } : {}),
    };
  });
  const videos = videoModels.filter(model => model.enabled !== false && model.availability !== 'coming-soon')
    .map(model => videoModelEntry(model, prices)).filter(Boolean);
  const music = musicModels.map(model => musicModelEntry(model, prices));
  return [...images, ...videos, ...music];
}

/** Validates a request on one picture (4K, variation, panning): which finished image task, and which of its pictures. */
export function normalizeImageFollowUpRequest(body, kind) {
  const imageId = typeof body.image_id === 'string' ? body.image_id.trim() : '';
  if (!/^img_[a-f0-9]{8,64}$/.test(imageId)) throw apiParamError('请提供 image_id，填写图片任务的 ID（以 img_ 开头）', 'image_id');
  const index = integerParam(body, 'index', { fallback:0, min:0, max:15 });
  if (kind !== 'pan') return { imageId, index };
  if (!Object.hasOwn(PAN_DIRECTIONS, String(body.direction))) throw apiParamError(`direction 可选 ${Object.keys(PAN_DIRECTIONS).join('、')}`, 'direction');
  return { imageId, index, direction:body.direction };
}

export function publicModelObject(model) {
  return { id:model.id, object:'model', created:model.created, owned_by:model.owned_by, type:model.type, name:model.name };
}

const hasValue = value => value !== undefined && value !== null && String(value).trim() !== '';

function integerParam(body, name, { fallback, min, max }) {
  if (!hasValue(body[name])) return fallback;
  const value = Number(body[name]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw apiParamError(`${name} 需为 ${min}–${max} 的整数`, name);
  return value;
}

function booleanParam(body, name) {
  const value = body[name];
  if (!hasValue(value)) return false;
  if (typeof value === 'boolean') return value;
  if (['true', '1'].includes(String(value).toLowerCase())) return true;
  if (['false', '0'].includes(String(value).toLowerCase())) return false;
  throw apiParamError(`${name} 需为 true 或 false`, name);
}

function promptParam(body, maxLength) {
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt.trim()) throw apiParamError('请提供 prompt', 'prompt');
  if (Array.from(prompt).length > maxLength) throw apiParamError(`prompt 不能超过 ${maxLength} 个字符`, 'prompt');
  return prompt;
}

/** Maps an images request onto the internal generation input (without references). */
export function normalizeImageRequest(model, body, { referenceCount = 0, styleReferenceCount = 0, styleCodes = [], masked = false } = {}) {
  const prompt = promptParam(body, 5000);
  if (referenceCount > IMAGE_REFERENCE_LIMIT) throw apiParamError(`参考图最多 ${IMAGE_REFERENCE_LIMIT} 张`, 'image');
  if (model.id === GPT_IMAGE_25) {
    const rawSize = hasValue(body.size) ? String(body.size).trim().toLowerCase() : '';
    const rawQuality = hasValue(body.quality) ? String(body.quality).trim().toLowerCase() : '';
    if (rawQuality && !['1k', '2k', '4k'].includes(rawQuality)) throw apiParamError('quality 可选 1k、2k、4k', 'quality');
    let size = '1024x1024';
    let quality = rawQuality || '1k';
    if (rawSize === 'auto') size = 'auto';
    else if (GPT_IMAGE_25_DIMENSIONS[rawSize]) size = GPT_IMAGE_25_DIMENSIONS[rawSize][quality];
    else if (rawSize) {
      const match = Object.values(GPT_IMAGE_25_DIMENSIONS).flatMap(tiers => Object.entries(tiers)).find(([, value]) => value === rawSize);
      if (!match) throw apiParamError('不支持的 size，请在模型参数说明中选择可用尺寸', 'size');
      if (rawQuality && rawQuality !== match[0]) throw apiParamError(`size ${rawSize} 对应 ${match[0]} 清晰度，与 quality 不一致`, 'quality');
      size = rawSize;
      quality = match[0];
    } else size = GPT_IMAGE_25_DIMENSIONS['1:1'][quality];
    const quantity = integerParam(body, 'n', { fallback:1, min:1, max:10 });
    return { input:{ type:'image', modelId:model.id, prompt, size, quality, quantity }, params:{ size, quality, n:quantity } };
  }
  const requested = midjourneyModel(model.id);
  if (requested) {
    // Typing --edit in the description asks for an edit as well.
    const typed = parseMidjourneyPrompt(prompt);
    const edit = masked || booleanParam(body, 'edit') || typed.edit;
    const midjourney = midjourneyModel(edit ? midjourneyEditModelId(model.id) : model.id);
    const aspectRatio = hasValue(body.size) ? String(body.size).trim() : '1:1';
    const ratios = model.parameters.find(item => item.name === 'size')?.values || [];
    if (!ratios.includes(aspectRatio)) throw apiParamError('不支持的 size，请传入画幅比例，如 1:1、16:9', 'size');
    const { version } = requested;
    if (hasValue(body.version) && !MIDJOURNEY_VERSIONS.includes(String(body.version).trim())) throw apiParamError(`version 可选 ${version}`, 'version');
    const quality = hasValue(body.quality) ? String(body.quality).trim() : '1';
    if (!MIDJOURNEY_QUALITIES.includes(quality)) throw apiParamError(`quality 可选 ${MIDJOURNEY_QUALITIES.join('、')}`, 'quality');
    const resolution = hasValue(body.resolution) ? String(body.resolution).trim().toLowerCase() : '1k';
    if (!MIDJOURNEY_RESOLUTIONS.includes(resolution)) throw apiParamError(`resolution 可选 ${MIDJOURNEY_RESOLUTIONS.join('、')}`, 'resolution');
    const negativePrompt = hasValue(body.negative_prompt) ? String(body.negative_prompt) : '';
    if (Array.from(negativePrompt).length > 500) throw apiParamError('negative_prompt 不能超过 500 个字符', 'negative_prompt');
    const imageWeight = hasValue(body.image_weight) ? Number(body.image_weight) : 1;
    if (!Number.isFinite(imageWeight) || imageWeight < 0 || imageWeight > 3) throw apiParamError('image_weight 需为 0–3 的数字', 'image_weight');
    if (styleReferenceCount > MIDJOURNEY_STYLE_IMAGE_LIMIT) throw apiParamError(`风格参考图最多 ${MIDJOURNEY_STYLE_IMAGE_LIMIT} 张`, 'style_reference');
    const codes = normalizeStyleCodes(styleCodes);
    if (codes === null) throw apiParamError(`风格编号最多 ${MIDJOURNEY_STYLE_CODE_LIMIT} 个`, 'style_reference');
    const styleWeight = integerParam(body, 'style_weight', { fallback:100, min:0, max:1000 });
    const styleOptions = { ...(styleReferenceCount ? { styleReferenceCount } : {}), ...(codes ? { styleCodes:codes } : {}), ...(styleWeight !== 100 ? { styleWeight } : {}) };
    const profileCodes = normalizeProfileCodes(body.profile);
    if (profileCodes === null) throw apiParamError(`profile 只能包含字母和数字，最多 ${MIDJOURNEY_PROFILE_CODE_LIMIT} 个`, 'profile');
    const exp = integerParam(body, 'exp', { fallback:0, min:0, max:100 });
    const draft = midjourney.draft && (booleanParam(body, 'draft') || !edit && resolution !== '2k' && typed.switches.has('draft'));
    const quantity = midjourneyQuantity(hasValue(body.n) ? body.n : 4, draft);
    if (!quantity) throw apiParamError(draft ? '草稿模式的 n 需为 24 或 48' : 'Midjourney 的 n 需为 4 或 8', 'n');
    if (draft && resolution === '2k') throw apiParamError('草稿模式不能和 resolution 2k 同时使用', 'draft');
    const tile = booleanParam(body, 'tile');
    if (edit) {
      if (!model.edit) throw apiParamError(masked ? '局部重画暂不可用，请稍后重试' : '改图暂不可用，请稍后重试', masked ? 'mask' : 'edit');
      if (masked) {
        if (referenceCount !== 1 || typed.edits.length) throw apiParamError('局部重画需要通过 image 提供 1 张原图', 'image');
        if (resolution === '2k') throw apiParamError('局部重画只能生成标准清晰度的图片，请去掉 resolution 或改为 1k', 'resolution');
      }
      const count = referenceCount + new Set(typed.edits).size;
      if (!count) throw apiParamError('改图需要通过 image 提供角色图', 'image');
      if (count > MIDJOURNEY_EDIT_IMAGE_LIMIT) throw apiParamError(`改图最多使用 ${MIDJOURNEY_EDIT_IMAGE_LIMIT} 张角色图`, 'image');
      if (tile) throw apiParamError('改图不能和 tile 同时使用', 'tile');
      if (draft) throw apiParamError('改图不能和 draft 同时使用', 'draft');
    }
    const midjourneyOptions = {
      aspectRatio, version, quality, resolution,
      stylize:integerParam(body, 'stylize', { fallback:100, min:0, max:1000 }),
      chaos:integerParam(body, 'chaos', { fallback:0, min:0, max:100 }),
      weird:integerParam(body, 'weird', { fallback:0, min:0, max:3000 }),
      seed:integerParam(body, 'seed', { fallback:'', min:0, max:4_294_967_295 }),
      negativePrompt, imageWeight, ...styleOptions, ...(exp ? { exp } : {}), ...(profileCodes ? { profileCodes } : {}),
      tile, raw:booleanParam(body, 'raw'), draft, ...(edit ? { edit } : {}), ...(masked ? { masked } : {}),
    };
    return { input:{ type:'image', modelId:model.id, prompt, quantity, midjourneyOptions }, params:{ size:aspectRatio, n:quantity, version, ...(midjourney.quality ? { quality } : {}), resolution, ...(draft ? { draft } : {}), ...(masked ? { mask:true } : edit ? { edit } : {}) } };
  }
  if (model.id === GPT_IMAGE_26_MODEL_ID) {
    const selection = gptImage26Selection(hasValue(body.size) ? body.size : '1:1', hasValue(body.quality) ? String(body.quality).trim() : '');
    if (!selection) throw apiParamError('GPT Image 2.6 不支持该 size，请传入 1:1、16:9 等画幅比例', 'size');
    if (!GPT_IMAGE_26_QUALITIES.includes(selection.quality)) throw apiParamError('GPT Image 2.6 清晰度可选 1k、2k、4k', 'quality');
    if (selection.pixelTier && selection.pixelTier !== selection.quality) throw apiParamError('GPT Image 2.6 图片尺寸与清晰度不匹配，请重新选择', 'size');
    const quantity = integerParam(body, 'n', { fallback:1, min:1, max:10 });
    return { input:{ type:'image', modelId:model.id, prompt, size:selection.aspect, quality:selection.quality, quantity }, params:{ size:selection.aspect, quality:selection.quality, n:quantity } };
  }
  const seedream = seedreamModel(model.id);
  if (seedream) {
    const size = hasValue(body.size) ? String(body.size).trim().toLowerCase() : '1:1';
    const quality = hasValue(body.quality) ? String(body.quality).trim().toLowerCase() : seedreamQualityForSize(size, seedream.id) || '2k';
    if (!seedream.qualities.includes(quality)) throw apiParamError(seedreamQualityError(seedream.id), 'quality');
    if (!seedreamSize(size, quality, seedream.id)) throw apiParamError(`${seedream.label} 图片尺寸与清晰度不匹配，请重新选择`, 'size');
    const quantity = integerParam(body, 'n', { fallback:1, min:1, max:10 });
    return { input:{ type:'image', modelId:model.id, prompt, size, quality, quantity }, params:{ size, quality, n:quantity } };
  }
  const rawSize = hasValue(body.size) ? String(body.size).trim().toLowerCase() : '1:1';
  const ratios = model.parameters.find(item => item.name === 'size')?.values || [];
  if (!ratios.includes(rawSize)) throw apiParamError('不支持的 size，请传入画幅比例，如 1:1、16:9', 'size');
  const size = OPENAI_IMAGE_SIZE_RATIOS[rawSize] || rawSize;
  const nanoBanana = nanoBananaModel(model.id);
  const quality = hasValue(body.quality) ? String(body.quality).trim().toLowerCase() : nanoBanana ? '1k' : 'medium';
  const qualities = nanoBanana ? nanoBanana.qualities : ['low', 'medium', 'high'];
  if (!qualities.includes(quality)) throw apiParamError(`quality 可选 ${qualities.join('、')}`, 'quality');
  const quantity = integerParam(body, 'n', { fallback:1, min:1, max:10 });
  return { input:{ type:'image', modelId:model.id, prompt, size, quality, quantity }, params:{ size, quality, n:quantity } };
}

/** Maps a videos request onto the internal generation input (without references). */
export function normalizeVideoRequest(model, body, { referenceCounts = { image:0, video:0, audio:0 } } = {}) {
  const prompt = promptParam(body, 10000);
  const referenceTotal = referenceCounts.image + referenceCounts.video + referenceCounts.audio;
  // Without a mode, references mean reference generation, or first and last
  // frames for a model that only takes frames.
  const referenceMode = model.modes.some(item => item.mode === 'reference') || !model.modes.some(item => item.mode === 'first_last') ? 'reference' : 'first_last';
  const requestedMode = hasValue(body.mode) ? String(body.mode).trim().toLowerCase() : (referenceTotal ? referenceMode : 'text');
  const mode = model.modes.find(item => item.mode === requestedMode);
  if (!mode) throw apiParamError(`${model.name} 支持的 mode：${model.modes.map(item => item.mode).join('、')}`, 'mode');
  if (mode.mode === 'text' && referenceTotal) throw apiParamError(`text 模式不能添加参考素材，请设置 mode 为 ${referenceMode}`, 'mode');
  if (mode.mode !== 'text' && referenceTotal < mode.references.min) throw apiParamError(`${mode.label}至少需要 ${mode.references.min} 个参考素材`, 'input_reference');
  for (const kind of ['image', 'video', 'audio']) {
    if (referenceCounts[kind] > mode.references[kind]) {
      const param = kind === 'image' ? 'input_reference' : `reference_${kind}s`;
      throw apiParamError(`${mode.label}最多支持 ${mode.references[kind]} 个参考${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}`, param);
    }
  }
  if (mode.mode !== 'text' && referenceTotal > mode.references.total) throw apiParamError(`${mode.label}最多支持 ${mode.references.total} 个参考素材`, 'input_reference');

  let aspectRatio = hasValue(body.aspect_ratio) ? String(body.aspect_ratio).trim() : '';
  let resolution = hasValue(body.resolution) ? String(body.resolution).trim().toLowerCase() : '';
  if (hasValue(body.size)) {
    const size = String(body.size).trim().toLowerCase();
    const match = mode.sizes.find(item => item.size === size);
    if (!match) throw apiParamError(`不支持的 size，${mode.label}可选：${mode.sizes.map(item => item.size).join('、')}`, 'size');
    if (aspectRatio && aspectRatio !== match.aspect_ratio) throw apiParamError('size 与 aspect_ratio 不一致', 'aspect_ratio');
    if (resolution && resolution !== match.resolution) throw apiParamError('size 与 resolution 不一致', 'resolution');
    aspectRatio = match.aspect_ratio;
    resolution = match.resolution;
  }
  if (!aspectRatio) aspectRatio = mode.aspect_ratios.includes('16:9') ? '16:9' : mode.aspect_ratios[0];
  if (!resolution) resolution = mode.resolutions.includes('720p') ? '720p' : mode.resolutions[0];
  if (!mode.aspect_ratios.includes(aspectRatio)) throw apiParamError(`aspect_ratio 可选：${mode.aspect_ratios.join('、')}`, 'aspect_ratio');
  if (!mode.resolutions.includes(resolution)) throw apiParamError(`resolution 可选：${mode.resolutions.join('、')}`, 'resolution');
  const allowedSeconds = mode.seconds_by_resolution?.[resolution]?.length ? mode.seconds_by_resolution[resolution] : mode.seconds;
  const seconds = hasValue(body.seconds) ? Number(body.seconds) : allowedSeconds.includes(mode.default_seconds) ? mode.default_seconds : allowedSeconds[0];
  if (!Number.isSafeInteger(seconds) || !allowedSeconds.includes(seconds)) throw apiParamError(`seconds 可选：${allowedSeconds.join('、')}`, 'seconds');
  const generationType = Object.entries(MODE_NAMES).find(([, value]) => value === mode.mode)?.[0] || 'TEXT';
  return {
    input:{ type:'video', modelId:model.id, prompt, duration:seconds, aspectRatio, quality:resolution, generationType },
    params:{ seconds:String(seconds), size:videoDimensions(aspectRatio, resolution, model.id), aspect_ratio:aspectRatio, resolution, mode:mode.mode },
  };
}

function textParam(body, name, maxLength, { required = false, label = name } = {}) {
  const value = hasValue(body[name]) ? body[name] : '';
  if (value !== '' && typeof value !== 'string') throw apiParamError(`${name} 需为字符串`, name);
  const text = String(value).trim();
  if (required && !text) throw apiParamError(`请提供 ${label}`, name);
  // Same length rule as the music service, which counts UTF-16 units.
  if (text.length > maxLength) throw apiParamError(`${name} 不能超过 ${maxLength} 个字符`, name);
  return text;
}

function audioUrlParam(body) {
  const value = body.audio_url;
  let url;
  try { url = typeof value === 'string' && value.length <= 4096 ? new URL(value.trim()) : null; } catch { url = null; }
  if (!url || url.protocol !== 'https:' || url.username || url.password) throw apiParamError('audio_url 需为公开可访问的 https 音频链接', 'audio_url');
  return url.toString();
}

/** Maps a music request onto the internal generation input; audioUrl is the cover/extend source, if any. */
export function normalizeMusicRequest(model, body) {
  const withAudio = hasValue(body.audio_url);
  const mode = hasValue(body.mode) ? String(body.mode).trim().toLowerCase() : withAudio ? 'custom' : 'simple';
  if (!MUSIC_MODES.includes(mode)) throw apiParamError('mode 可选 simple 或 custom', 'mode');
  if (!withAudio) {
    const extra = MUSIC_AUDIO_ONLY.find(name => hasValue(body[name]));
    if (extra) throw apiParamError(`${extra} 用于翻唱或续写，请同时提供 audio_url`, extra);
  }
  const instrumental = booleanParam(body, 'instrumental');
  const quantity = integerParam(body, 'n', { fallback:2, min:2, max:MUSIC_SONGS_MAX });
  if (quantity % 2) throw apiParamError(`n 需为 2–${MUSIC_SONGS_MAX} 之间的偶数`, 'n');
  const base = { type:'audio', modelId:model.id, musicMode:mode, instrumental, quantity };
  if (mode === 'simple') {
    const extra = MUSIC_CUSTOM_ONLY.find(name => hasValue(body[name]));
    if (extra) throw apiParamError(`${extra} 只用于 custom 模式，请同时设置 mode 为 custom`, extra);
    if (withAudio) throw apiParamError('翻唱和续写需使用 custom 模式，请去掉 mode 或设置为 custom', 'mode');
    const prompt = textParam(body, 'prompt', 500, { required:true, label:'prompt（音乐描述）' });
    return { input:{ ...base, prompt }, params:{ mode, instrumental, n:quantity } };
  }
  let audio = null;
  if (withAudio) {
    const audioUrl = audioUrlParam(body);
    const action = hasValue(body.action) ? String(body.action).trim().toLowerCase() : '';
    if (!MUSIC_ACTIONS.includes(action)) throw apiParamError('使用 audio_url 时请设置 action：cover（翻唱）或 extend（续写）', 'action');
    let continueAt = null;
    if (action === 'extend') {
      continueAt = hasValue(body.continue_at) ? Number(body.continue_at) : NaN;
      if (!Number.isFinite(continueAt) || continueAt <= 0) throw apiParamError('续写需提供 continue_at：从原音频第几秒开始接着写，需大于 0', 'continue_at');
      continueAt = Math.round(continueAt * 100) / 100;
    } else if (hasValue(body.continue_at)) throw apiParamError('continue_at 只用于续写（action 为 extend）', 'continue_at');
    const audioWeight = integerParam(body, 'audio_weight', { fallback:null, min:0, max:100 });
    audio = { audioUrl, action, continueAt, audioWeight };
  }
  const style = textParam(body, 'style', 1000, { required:instrumental, label:'style（曲风）' });
  if (instrumental && hasValue(body.prompt)) throw apiParamError('纯音乐不需要歌词，请去掉 prompt，用 style 描述曲风', 'prompt');
  if (instrumental && hasValue(body.vocal_gender)) throw apiParamError('纯音乐没有人声，请去掉 vocal_gender', 'vocal_gender');
  const lyricsLabel = audio?.action === 'extend' ? 'prompt（续写的歌词）' : 'prompt（歌词）';
  const lyrics = instrumental ? '' : textParam(body, 'prompt', 5000, { required:audio?.action !== 'cover', label:lyricsLabel });
  const title = textParam(body, 'title', 80);
  const exclude = textParam(body, 'exclude_style', 255);
  const vocal = hasValue(body.vocal_gender) ? String(body.vocal_gender).trim().toLowerCase() : '';
  if (vocal && !MUSIC_VOCALS[vocal]) throw apiParamError('vocal_gender 可选 female 或 male', 'vocal_gender');
  const styleWeight = integerParam(body, 'style_weight', { fallback:null, min:0, max:100 });
  const weirdness = integerParam(body, 'weirdness', { fallback:null, min:0, max:100 });
  return {
    input:{ ...base, prompt:instrumental ? style : lyrics, title, style, exclude, vocalGender:vocal ? MUSIC_VOCALS[vocal] : '', styleWeight, weirdness,
      ...(audio ? { musicAction:audio.action, ...(audio.continueAt !== null ? { continueAt:audio.continueAt } : {}), ...(audio.audioWeight !== null ? { audioWeight:audio.audioWeight } : {}) } : {}) },
    params:{ mode, instrumental, n:quantity, ...(title ? { title } : {}), ...(style ? { style } : {}),
      ...(vocal ? { vocal_gender:vocal } : {}), ...(styleWeight !== null ? { style_weight:styleWeight } : {}), ...(weirdness !== null ? { weirdness } : {}),
      ...(audio ? { action:audio.action, ...(audio.continueAt !== null ? { continue_at:audio.continueAt } : {}), ...(audio.audioWeight !== null ? { audio_weight:audio.audioWeight } : {}) } : {}) },
    audioUrl:audio?.audioUrl || null,
  };
}

export const LYRICS_PROMPT_MAX = 500;

/** Validates a lyrics request: one short description of the song to write. */
export function normalizeLyricsRequest(body) {
  const prompt = textParam(body, 'prompt', LYRICS_PROMPT_MAX, { required:true, label:'prompt（写词要求）' });
  return { prompt };
}
