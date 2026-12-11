// Nano Banana image models served by the Duomi channel. Each one takes the
// same request; only the upstream model name, resolutions and price differ.
export const NANO_BANANA_MODELS = Object.freeze({
  'nano-banana-2.1': Object.freeze({ id:'nano-banana-2.1', label:'Nano Banana 2.1', upstreamModel:'gemini-nano-banana-2.1', qualities:Object.freeze(['1k', '2k', '4k']), credits:Object.freeze({ '1k':1, '2k':2, '4k':2 }) }),
  'nano-banana-3': Object.freeze({ id:'nano-banana-3', label:'Nano Banana 3', upstreamModel:'gemini-nano-banana-3', qualities:Object.freeze(['1k', '2k', '4k', '8k']), credits:Object.freeze({ '1k':1.5, '2k':1.5, '4k':2, '8k':4 }) }),
});
export const NANO_BANANA_MODEL_IDS = Object.freeze(Object.keys(NANO_BANANA_MODELS));

/** The Nano Banana model for a model id or an upstream model name, or null. */
export function nanoBananaModel(id) {
  const value = String(id || '').trim().toLowerCase();
  return NANO_BANANA_MODELS[value] || Object.values(NANO_BANANA_MODELS).find(model => model.upstreamModel === value) || null;
}
