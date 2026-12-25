import { GPT_IMAGE_26_DIMENSIONS } from './gpt-image-26.mjs';

export const GPT_IMAGE_25_MODEL_ID = 'gpt-image-2.5';
// Models on the WJ upstream, in the order a job tries them, once each.
export const GPT_IMAGE_25_WJ_MODELS = Object.freeze(['gpt-image-2.5-flare新', 'gpt-image-2.5-flare-A', 'gpt-image-2.5-sunburst-A', 'gpt-image-2新']);

// The "-A" models refuse pictures with a short edge under 896 and need
// 4096x4096 for a square 4K, so those go out at the closest size they take.
const A_MODEL_SIZE_OVERRIDES = Object.freeze({
  '3840x3840':'4096x4096',
  '864x1536':'1152x2048',
  '1536x864':'2048x1152',
});

/**
 * The WJ size for one of our GPT Image 2.5 pixel sizes: same shape and tier,
 * from the fixed list WJ accepts. Empty for sizes WJ cannot draw (automatic,
 * 1:2 and 2:1); those stay on Tuzi.
 */
export function gptImage25WjSize(size, upstreamModel = '') {
  const match = /^(\d+)x(\d+)$/.exec(String(size || ''));
  if (!match) return '';
  const width = Number(match[1]), height = Number(match[2]);
  const longEdge = Math.max(width, height);
  const tier = longEdge <= 1536 ? '1k' : longEdge <= 2560 ? '2k' : '4k';
  const distance = aspect => { const [w, h] = aspect.split(':').map(Number); return Math.abs(Math.log(width / height * h / w)); };
  const aspect = Object.keys(GPT_IMAGE_26_DIMENSIONS).sort((a, b) => distance(a) - distance(b))[0];
  if (!(distance(aspect) < 0.03)) return '';
  const wjSize = GPT_IMAGE_26_DIMENSIONS[aspect][tier];
  return upstreamModel.endsWith('-A') ? A_MODEL_SIZE_OVERRIDES[wjSize] || wjSize : wjSize;
}
