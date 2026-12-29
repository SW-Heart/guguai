import { publicVideoCapabilities } from './video-capabilities.mjs';

export const MODEL_DESCRIPTION_MAX_LENGTH = 120;
// Say what a model is good at and when to pick it. Sizes, lengths and reference
// limits are shown next to the options, and other models are compared in the
// online guides, so neither belongs here. Keep the main point within two lines.
export const IMAGE_MODEL_DESCRIPTIONS = Object.freeze({
  'gpt-image-2.6': '文字多的图首选，适合海报、信息图和广告，光影有电影感，还能做动图',
  'seedream-5.5': '多图融合和反复修改都很稳，适合电商图、合成图和批量出图',
  'seedream-5.0': '适合中文海报和日常配图',
  'gpt-image-2.5': '擅长氛围感、复杂场景和动漫插画；密集小字可能写错',
  'gpt-image-2': '简单描述就能出好图，适合油画质感和带标题的画面；要求别堆太多',
  'nano-banana-2.1': '花费低，适合日常改图和大批量出图',
  'nano-banana-3': '改图最准，没让改的地方几乎不变，适合修图、换物和严格按要求出图',
  midjourney: '艺术感和风格最突出，适合概念图、封面和氛围大片',
  'midjourney-v8.2': '上一代 Midjourney 画风，适合延续以前的作品风格，也可用来改图',
  'midjourney-niji-8': '专画动漫，角色设计变化多，适合找角色灵感和画插画',
});
export const MUSIC_MODEL_DESCRIPTIONS = Object.freeze({
  'suno-v6.1': '人声清晰，成品贴合描述，适合已经想好歌曲方向时用',
  'suno-v6.1-wild': '旋律更有惊喜，每次差别更大，适合找灵感；必须有的要素请写进描述',
});

/**
 * Text written into a model's control row the first time it is seen. After
 * that the admin console owns it, so releases never overwrite it.
 */
export function initialModelDescription(modelId) {
  if (Object.hasOwn(IMAGE_MODEL_DESCRIPTIONS, modelId)) return IMAGE_MODEL_DESCRIPTIONS[modelId];
  if (Object.hasOwn(MUSIC_MODEL_DESCRIPTIONS, modelId)) return MUSIC_MODEL_DESCRIPTIONS[modelId];
  return publicVideoCapabilities().models.find(model => model.id === modelId)?.description || '';
}
