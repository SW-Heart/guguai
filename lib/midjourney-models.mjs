import { MIDJOURNEY_DRAFT_SIZE } from '../public/state/midjourney.js';
// Each Midjourney version is its own model, so its price, user discounts,
// channels and on/off switch are managed separately. Prices are per group of
// four images and keep at least a 20% margin on the dearest channel that can
// draw the version: V9 costs ¥0.05 on Tuzi and up to ¥0.50 on its backups, V8.2 ¥0.05 and about ¥0.20.
// Standard uses the price key it has always had (标准), so saved prices and
// user discounts still apply.
// quality, draft, exp: whether --q, --draft and --exp can be used in that version.
// upscale4k: finished pictures can be enlarged to 4K; Niji 8 only reaches 2K.
// Niji 8 has only been checked on Tuzi, at the same cost; it is priced like V8.2.
// editPrices: the version can redraw a character from its picture (--edit). Our own account does that at
// no extra cost; behind it stand Apilio's relax mode (about ¥0.12 and ¥0.24 a group) and TTAPI's fast mode (¥0.36 and ¥0.71).
// editModel: Midjourney refuses --edit in this version, so its edits are made and
// priced as that one. The job itself keeps the version the user chose.
const tier = (resolution, quality, credits) => Object.freeze({ resolution, quality, credits });

const EDIT_PRICES = Object.freeze([tier('1k', '改图', 5), tier('2k', '2K 改图', 9)]);

export const MIDJOURNEY_MODELS = Object.freeze({
  midjourney: Object.freeze({
    id:'midjourney', label:'Midjourney V9', version:'9', ttapiMode:'fast', quality:true, draft:true, exp:true, upscale4k:true,
    prices:Object.freeze([tier('1k', '标准', 7), tier('2k', '2K', 8)]), editModel:'midjourney-v8.2',
  }),
  'midjourney-v8.2': Object.freeze({
    id:'midjourney-v8.2', label:'Midjourney V8.2', version:'8.2', ttapiMode:'relax', quality:false, draft:true, exp:true, upscale4k:true,
    prices:Object.freeze([tier('1k', '标准', 3), tier('2k', '2K', 4)]), editPrices:EDIT_PRICES,
  }),
  'midjourney-niji-8': Object.freeze({
    id:'midjourney-niji-8', label:'Niji 8 动漫', version:'niji 8', quality:false, draft:true, exp:false, upscale4k:false,
    prices:Object.freeze([tier('1k', '标准', 3), tier('2k', '2K', 4)]), editPrices:EDIT_PRICES,
  }),
});

// Pictures made by one job: drafts are smaller and come 24 at a time, for the price of one group.
export const MIDJOURNEY_GROUP_SIZE = 4;
export { MIDJOURNEY_DRAFT_SIZE } from '../public/state/midjourney.js';
// Requests may still count a draft group as 4.
export function midjourneyQuantity(value, draft) {
  const quantity = Number(value);
  if (!draft) return [4, 8].includes(quantity) ? quantity : 0;
  return { 4:MIDJOURNEY_DRAFT_SIZE, 8:2 * MIDJOURNEY_DRAFT_SIZE, [MIDJOURNEY_DRAFT_SIZE]:MIDJOURNEY_DRAFT_SIZE, [2 * MIDJOURNEY_DRAFT_SIZE]:2 * MIDJOURNEY_DRAFT_SIZE }[quantity] || 0;
}

// Characters kept in one edit.
export const MIDJOURNEY_EDIT_IMAGE_LIMIT = 2;

// Redrawing part of a picture works on these shapes only; any other one comes back stretched to the nearest.
export { MASKED_EDIT_RATIOS } from '../public/features/generation/masked-edit.js';

// Style images per job, besides the content references, and style codes.
export const MIDJOURNEY_STYLE_IMAGE_LIMIT = 4;
export const MIDJOURNEY_STYLE_CODE_LIMIT = 4;

/** Style codes as one space-separated string, or null when any of them is not a number. */
export function normalizeStyleCodes(value) {
  const codes = [...new Set((Array.isArray(value) ? value : [value ?? '']).flatMap(item => String(item).split(/[\s,，、]+/)).filter(Boolean))];
  return codes.length <= MIDJOURNEY_STYLE_CODE_LIMIT && codes.every(code => /^\d{1,20}$/.test(code)) ? codes.join(' ') : null;
}

export const MIDJOURNEY_PROFILE_CODE_LIMIT = 4;

/** Personal style codes as one space-separated string, or null when any of them cannot be one. */
export function normalizeProfileCodes(value) {
  const codes = [...new Set((Array.isArray(value) ? value : [value ?? '']).flatMap(item => String(item).split(/[\s,，、]+/)).filter(Boolean))];
  return codes.length <= MIDJOURNEY_PROFILE_CODE_LIMIT && codes.every(code => /^[a-z0-9]{4,40}$/i.test(code)) ? codes.join(' ') : null;
}

export function midjourneyModel(modelId) {
  return Object.hasOwn(MIDJOURNEY_MODELS, String(modelId || '')) ? MIDJOURNEY_MODELS[modelId] : null;
}

/** The version that makes an edit asked of this one. */
export function midjourneyEditModelId(modelId) {
  return midjourneyModel(modelId)?.editModel || modelId;
}

export function midjourneyPriceTier(modelId, resolution, { edit = false } = {}) {
  const model = midjourneyModel(modelId);
  const prices = edit && model.editPrices ? model.editPrices : model.prices;
  return prices.find(item => item.resolution === resolution) || prices[0];
}
