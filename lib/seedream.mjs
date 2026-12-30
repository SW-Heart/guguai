export const SEEDREAM_MODEL_ID = 'seedream-5.0';
export const SEEDREAM_UPSTREAM_MODEL_ID = 'doubao-seedream-5-0-260128';
export const SEEDREAM_CREDITS = 2;
export const SEEDREAM_55_MODEL_ID = 'seedream-5.5';
export const SEEDREAM_DIMENSIONS = Object.freeze({
  '1:1':'2048x2048', '16:9':'2560x1440', '9:16':'1440x2560',
  '4:3':'2304x1728', '3:4':'1728x2304', '3:2':'2496x1664', '2:3':'1664x2496',
  '2:1':'2848x1424', '1:2':'1424x2848', '5:4':'2288x1824', '4:5':'1824x2288',
});
export const SEEDREAM_QUALITIES = Object.freeze(['2k', '3k', '4k']);
// Every tier scales the 2K dimensions and keeps both sides even.
const SEEDREAM_TIER_SCALES = Object.freeze({ '1k':0.5, '1.5k':0.75, '2k':1, '3k':1.5, '4k':2 });
export const SEEDREAM_DIMENSIONS_BY_QUALITY = Object.freeze(Object.fromEntries(
  Object.entries(SEEDREAM_TIER_SCALES).map(([quality, scale]) => [quality, Object.freeze(Object.fromEntries(
    Object.entries(SEEDREAM_DIMENSIONS).map(([aspect, size]) => [aspect, size.split('x')
      .map(value => Math.round(Number(value) * scale / 2) * 2).join('x')]),
  ))]),
));
// Seedream 5.5 is offered in 2K only. Its earlier 1K and 1.5K tiers are still
// understood: jobs already placed finish as ordered, and new requests that name
// them (open pages, saved scripts) are drawn in 2K at the same price.
export const SEEDREAM_MODELS = Object.freeze({
  [SEEDREAM_MODEL_ID]:Object.freeze({ id:SEEDREAM_MODEL_ID, label:'Seedream 5.0', upstreamModelId:SEEDREAM_UPSTREAM_MODEL_ID, credits:SEEDREAM_CREDITS, qualities:SEEDREAM_QUALITIES }),
  [SEEDREAM_55_MODEL_ID]:Object.freeze({ id:SEEDREAM_55_MODEL_ID, label:'Seedream 5.5', upstreamModelId:'doubao-seedream-5-5-261028', credits:3, qualities:Object.freeze(['2k']), retiredQualities:Object.freeze(['1k', '1.5k']) }),
});
// DIW draws Seedream 5.5 first, at these ratios. It returns the same 2K picture
// whether asked for 1K (¥0.06) or 2K (¥0.08), equally detailed (December 2026),
// so it is asked for 1K.
export const SEEDREAM_55_DIW_UPSTREAM_MODEL = 'hj-seedream_5.5';
export const SEEDREAM_55_DIW_MAX_REFERENCES = 9;
const SEEDREAM_55_DIW_ASPECTS = Object.freeze(['1:1', '16:9', '9:16', '4:3', '3:4']);
/** The ratio and resolution DIW is asked for, or null when it cannot draw this size and tier. */
export function seedream55DiwOutput(size = '1:1', quality) {
  const tier = String(quality || seedreamQualityForSize(size, SEEDREAM_55_MODEL_ID) || '2k').toLowerCase();
  if (tier !== '2k') return null;
  const aspectRatio = SEEDREAM_55_DIW_ASPECTS.find(item => item === size || SEEDREAM_DIMENSIONS[item] === size);
  return aspectRatio ? { aspectRatio, resolution:'1K' } : null;
}
// YK draws it next, in 2K only and at these ratios. The pictures it
// returns can be larger than asked for, at about the same ratio. Every other
// tier, ratio and longer descriptions stay with Tuzi.
export const SEEDREAM_55_YK_UPSTREAM_MODEL = 'yk-seedream-55-native';
export const SEEDREAM_55_YK_PROMPT_MAX_LENGTH = 3000;
export const SEEDREAM_55_YK_MAX_REFERENCES = 10;
const SEEDREAM_55_YK_DIMENSIONS = Object.freeze({
  '1:1':'2048x2048', '16:9':'2048x1152', '9:16':'1152x2048', '4:3':'2048x1536', '3:4':'1536x2048', '3:2':'2048x1365', '2:3':'1365x2048',
});
/** The size YK is asked for, or '' when it cannot draw this size and tier. */
export function seedream55YkSize(size = '1:1', quality) {
  const tier = String(quality || seedreamQualityForSize(size, SEEDREAM_55_MODEL_ID) || '2k').toLowerCase();
  if (tier !== '2k') return '';
  const aspect = Object.keys(SEEDREAM_DIMENSIONS).find(item => item === size || SEEDREAM_DIMENSIONS[item] === size);
  return SEEDREAM_55_YK_DIMENSIONS[aspect] || '';
}
export function seedreamModel(modelId) {
  return SEEDREAM_MODELS[modelId] || Object.values(SEEDREAM_MODELS).find(model => model.upstreamModelId === modelId) || null;
}
function seedreamQualities(modelId) {
  const model = seedreamModel(modelId) || SEEDREAM_MODELS[SEEDREAM_MODEL_ID];
  return [...model.qualities, ...(model.retiredQualities || [])];
}
/** A new request's size and quality, with a tier that is no longer offered raised to 2K. */
export function currentSeedreamRequest(modelId, size, quality) {
  const model = seedreamModel(modelId);
  const tier = String(quality || seedreamQualityForSize(size, modelId) || '2k').trim().toLowerCase();
  if (!model?.retiredQualities?.includes(tier) || !seedreamSize(size, tier, modelId)) return { size, quality:tier };
  const aspect = Object.keys(SEEDREAM_DIMENSIONS).find(item => item === size || SEEDREAM_DIMENSIONS_BY_QUALITY[tier][item] === size);
  return { size:aspect, quality:'2k' };
}
export function seedreamQualityError(modelId = SEEDREAM_MODEL_ID) {
  const model = seedreamModel(modelId) || SEEDREAM_MODELS[SEEDREAM_MODEL_ID];
  const labels = model.qualities.map(quality => quality.toUpperCase());
  return labels.length === 1 ? `${model.label} 清晰度仅支持 ${labels[0]}` : `${model.label} 清晰度可选 ${labels.join('、')}`;
}
export function seedreamQualityForSize(size, modelId = SEEDREAM_MODEL_ID) {
  return seedreamQualities(modelId).find(quality => Object.values(SEEDREAM_DIMENSIONS_BY_QUALITY[quality]).includes(size)) || '';
}
export function seedreamSize(size = '1:1', quality, modelId = SEEDREAM_MODEL_ID) {
  const tier = String(quality || seedreamQualityForSize(size, modelId) || '2k').toLowerCase();
  if (!seedreamQualities(modelId).includes(tier)) return '';
  const dimensions = SEEDREAM_DIMENSIONS_BY_QUALITY[tier];
  return dimensions?.[size] || (dimensions && Object.values(dimensions).includes(size) ? size : '');
}
