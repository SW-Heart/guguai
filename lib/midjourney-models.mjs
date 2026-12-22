// Each Midjourney version is its own model, so its price, user discounts,
// channels and on/off switch are managed separately. Prices are per group of
// four images and keep at least a 20% margin on the dearest channel that can
// draw the version: V9 costs ¥0.05 on Tuzi and up to ¥0.50 on its backups, V8.2 ¥0.05 and about ¥0.20.
// Standard uses the price key it has always had (标准), so saved prices and
// user discounts still apply.
// qualityAndDraft: whether --q and --draft do anything in that version.
const tier = (resolution, quality, credits) => Object.freeze({ resolution, quality, credits });

export const MIDJOURNEY_MODELS = Object.freeze({
  midjourney: Object.freeze({
    id:'midjourney', label:'Midjourney V9', version:'9', ttapiMode:'fast', qualityAndDraft:true,
    prices:Object.freeze([tier('1k', '标准', 7), tier('2k', '2K', 8)]),
  }),
  'midjourney-v8.2': Object.freeze({
    id:'midjourney-v8.2', label:'Midjourney V8.2', version:'8.2', ttapiMode:'relax', qualityAndDraft:false,
    prices:Object.freeze([tier('1k', '标准', 3), tier('2k', '2K', 4)]),
  }),
});

// Style images per job, besides the content references, and style codes.
export const MIDJOURNEY_STYLE_IMAGE_LIMIT = 4;
export const MIDJOURNEY_STYLE_CODE_LIMIT = 4;

/** Style codes as one space-separated string, or null when any of them is not a number. */
export function normalizeStyleCodes(value) {
  const codes = [...new Set((Array.isArray(value) ? value : [value ?? '']).flatMap(item => String(item).split(/[\s,，、]+/)).filter(Boolean))];
  return codes.length <= MIDJOURNEY_STYLE_CODE_LIMIT && codes.every(code => /^\d{1,20}$/.test(code)) ? codes.join(' ') : null;
}

export function midjourneyModel(modelId) {
  return Object.hasOwn(MIDJOURNEY_MODELS, String(modelId || '')) ? MIDJOURNEY_MODELS[modelId] : null;
}

export function midjourneyPriceTier(modelId, resolution) {
  const { prices } = midjourneyModel(modelId);
  return prices.find(item => item.resolution === resolution) || prices[0];
}
