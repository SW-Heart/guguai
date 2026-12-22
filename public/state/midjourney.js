// Each Midjourney version is its own model. Prices are the fallback shown
// before the live price list arrives: credits per group of four images.
// qualityAndDraft: whether the version supports the quality and draft options.
const models = Object.freeze({
  midjourney: Object.freeze({ label:'Midjourney V9', version:'9', qualityAndDraft:true, credits:Object.freeze({ '1k':7, '2k':8 }) }),
  'midjourney-v8.2': Object.freeze({ label:'Midjourney V8.2', version:'8.2', qualityAndDraft:false, credits:Object.freeze({ '1k':3, '2k':4 }) }),
});
export const midjourneyModel = modelId => (Object.hasOwn(models, String(modelId || '')) ? models[modelId] : null);
export const isMidjourneyModel = modelId => Boolean(midjourneyModel(modelId));
export const midjourneyCredits = (modelId, resolution) => midjourneyModel(modelId).credits[resolution === '2k' ? '2k' : '1k'];
