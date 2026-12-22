// 4K upscale of one finished Midjourney picture. The server decides which
// pictures qualify and sends canUpscale4k; nothing here guesses from the model.
export const IMAGE_4K_MODEL_ID = 'midjourney-4k';
export const IMAGE_4K_LABEL = '4K 超分';
export const IMAGE_4K_PRICE_QUALITY = '4K';
export const IMAGE_4K_CREDITS = 2;

export const isImage4kTask = task => task?.modelId === IMAGE_4K_MODEL_ID;
export const canUpscaleTo4k = task => Boolean(task?.canUpscale4k) && task.type === 'image' && task.status === 'completed';

/** The 4K version already made (or being made) from a picture. */
export function image4kResultOf(tasks, sourceId) {
  return (tasks || []).find(task => isImage4kTask(task) && task.status !== 'failed' && task.image4k?.sourceGenerationId === sourceId) || null;
}

export function image4kCredits(prices) {
  const credits = Number(prices?.find(item => item.modelId === IMAGE_4K_MODEL_ID)?.credits);
  return Number.isFinite(credits) ? credits : IMAGE_4K_CREDITS;
}

// The label is the icon: people should recognise it without reading a tooltip.
export const image4kIcon = '<span class="icon-4k" aria-hidden="true">4K</span>';
