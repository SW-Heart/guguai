export const GPT_IMAGE_26_MODEL_ID = 'gpt-image-2.6';
// Model names on the WJ upstream; our own model id stays gpt-image-2.6.
// Requests with reference images use flare-A, text-only requests flare新.
export const GPT_IMAGE_26_TEXT_UPSTREAM_MODEL = 'gpt-image-2.6-flare新';
export const GPT_IMAGE_26_EDIT_UPSTREAM_MODEL = 'gpt-image-2.6-flare-A';
export function gptImage26UpstreamModel(hasReferences = false) {
  return hasReferences ? GPT_IMAGE_26_EDIT_UPSTREAM_MODEL : GPT_IMAGE_26_TEXT_UPSTREAM_MODEL;
}
// Models on the WJ upstream in the order a job tries them; YK comes after the first.
export const GPT_IMAGE_26_SUNBURST_UPSTREAM_MODEL = 'gpt-image-2.6-sunburst-A';
export const GPT_IMAGE_26_LAST_UPSTREAM_MODEL = 'gpt-image-2新';
// The "-A" models on WJ refuse some listed sizes: square 4K needs 4096x4096,
// and any size with a short edge under 896 (16:9 and 9:16 at 1K) is rejected,
// so those requests go out at the matching 2K size instead.
const GPT_IMAGE_26_A_MODEL_SIZE_OVERRIDES = Object.freeze({
  '3840x3840':'4096x4096',
  '864x1536':'1152x2048',
  '1536x864':'2048x1152',
});
export const GPT_IMAGE_26_CREDITS = 1;
export const GPT_IMAGE_26_QUALITIES = Object.freeze(['1k', '2k', '4k']);
// Exact pixel sizes accepted upstream; other sizes are rejected.
export const GPT_IMAGE_26_DIMENSIONS = Object.freeze({
  '1:1':  Object.freeze({ '1k':'1024x1024', '2k':'2048x2048', '4k':'3840x3840' }),
  '4:3':  Object.freeze({ '1k':'1152x896',  '2k':'2048x1536', '4k':'3840x2880' }),
  '3:4':  Object.freeze({ '1k':'896x1152',  '2k':'1536x2048', '4k':'2880x3840' }),
  '16:9': Object.freeze({ '1k':'1536x864',  '2k':'2048x1152', '4k':'3840x2160' }),
  '9:16': Object.freeze({ '1k':'864x1536',  '2k':'1152x2048', '4k':'2160x3840' }),
  '3:2':  Object.freeze({ '1k':'1536x1024', '2k':'2048x1360', '4k':'3840x2560' }),
  '2:3':  Object.freeze({ '1k':'1024x1536', '2k':'1360x2048', '4k':'2560x3840' }),
  '5:4':  Object.freeze({ '1k':'1280x1024', '2k':'2560x2048', '4k':'3840x3072' }),
  '4:5':  Object.freeze({ '1k':'1024x1280', '2k':'2048x2560', '4k':'3072x3840' }),
});
export const GPT_IMAGE_26_ASPECTS = Object.freeze(Object.keys(GPT_IMAGE_26_DIMENSIONS));

export function gptImage26Size(aspect = '1:1', quality = '1k') {
  return GPT_IMAGE_26_DIMENSIONS[String(aspect)]?.[String(quality || '1k').toLowerCase()] || '';
}

export function gptImage26RequestSize(aspect = '1:1', quality = '1k', upstreamModel = '') {
  const size = gptImage26Size(aspect, quality);
  return (upstreamModel.endsWith('-A') && GPT_IMAGE_26_A_MODEL_SIZE_OVERRIDES[size]) || size;
}

// Accepts an aspect ratio or one of the exact pixel sizes above.
export function gptImage26Selection(size = '1:1', quality = '') {
  const value = String(size || '1:1').trim().toLowerCase();
  if (GPT_IMAGE_26_DIMENSIONS[value]) return { aspect:value, quality:String(quality || '1k').toLowerCase() };
  for (const [aspect, tiers] of Object.entries(GPT_IMAGE_26_DIMENSIONS)) {
    const tier = Object.keys(tiers).find(key => tiers[key] === value);
    if (tier) return { aspect, quality:String(quality || tier).toLowerCase(), pixelTier:tier };
  }
  return null;
}

// The YK channel serves GPT Image 2.6 as one model for both text and
// reference requests, with its own published size table: 4K tiers use a
// 4096-pixel long edge and some 2K sizes differ from the WJ table above.
export const GPT_IMAGE_26_YK_UPSTREAM_MODEL = 'yk-image-26';
export const GPT_IMAGE_26_YK_MAX_REFERENCES = 16;
export const GPT_IMAGE_26_YK_PROMPT_MAX_LENGTH = 3000;
export const GPT_IMAGE_26_YK_DIMENSIONS = Object.freeze({
  '1:1':  Object.freeze({ '1k':'1024x1024', '2k':'2048x2048', '4k':'4096x4096' }),
  '4:3':  Object.freeze({ '1k':'1152x864',  '2k':'2048x1536', '4k':'4096x3072' }),
  '3:4':  Object.freeze({ '1k':'864x1152',  '2k':'1536x2048', '4k':'3072x4096' }),
  '16:9': Object.freeze({ '1k':'1536x864',  '2k':'2048x1152', '4k':'4096x2304' }),
  '9:16': Object.freeze({ '1k':'864x1536',  '2k':'1152x2048', '4k':'2304x4096' }),
  '3:2':  Object.freeze({ '1k':'1536x1024', '2k':'2048x1365', '4k':'4096x2731' }),
  '2:3':  Object.freeze({ '1k':'1024x1536', '2k':'1365x2048', '4k':'2731x4096' }),
  '5:4':  Object.freeze({ '1k':'1280x1024', '2k':'2048x1638', '4k':'4096x3277' }),
  '4:5':  Object.freeze({ '1k':'1024x1280', '2k':'1638x2048', '4k':'3277x4096' }),
});

/** The YK pixel size for an aspect ratio (or a WJ pixel size) and tier. */
export function gptImage26YkSize(size = '1:1', quality = '') {
  const selection = gptImage26Selection(size, quality);
  return selection ? GPT_IMAGE_26_YK_DIMENSIONS[selection.aspect]?.[selection.quality] || '' : '';
}
