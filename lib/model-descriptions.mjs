import { publicVideoCapabilities } from './video-capabilities.mjs';

export const MODEL_DESCRIPTION_MAX_LENGTH = 120;
export const IMAGE_MODEL_DESCRIPTIONS = Object.freeze({
  'gpt-image-2.6': '支持文字生图和参考图编辑，可选 1K、2K、4K 清晰度。',
  'seedream-5.5': '支持文字生图和参考图编辑，可选 1K、1.5K、2K 清晰度。',
  'seedream-5.0': '支持文字生图和参考图编辑，可选 2K、3K、4K 清晰度。',
  'gpt-image-2.5': '支持 1K、2K、4K 多画幅高清图像生成。',
  'gpt-image-2': '从文字或参考图快速探索画面。',
  'nano-banana-2.1': '支持文字生图和参考图编辑，可选 1K、2K、4K 清晰度。',
  'nano-banana-3': '支持文字生图和参考图编辑，可选 1K、2K、4K、8K 清晰度。',
  midjourney: '通过 Midjourney 参数精细控制艺术风格。',
  'midjourney-v8.2': '价格更低，同样支持风格参考和 Midjourney 参数。',
  'midjourney-niji-8': '专注动漫和插画风格，适合角色、场景与漫画分镜。',
});

/**
 * Text written into a model's control row the first time it is seen. After
 * that the admin console owns it, so releases never overwrite it.
 */
export function initialModelDescription(modelId) {
  if (Object.hasOwn(IMAGE_MODEL_DESCRIPTIONS, modelId)) return IMAGE_MODEL_DESCRIPTIONS[modelId];
  return publicVideoCapabilities().models.find(model => model.id === modelId)?.description || '';
}
