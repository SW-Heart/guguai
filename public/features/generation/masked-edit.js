// Redrawing a painted area of a picture. Shared with the server, which checks again.
export const MASKED_EDIT_LABEL = '局部重画';
export const MASKED_EDIT_RATIOS = Object.freeze(['1:1', '1:2', '2:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9']);
export const MASKED_EDIT_PROMPT_LIMIT = 1000;
// Results are at most 1456 pixels long, so a larger picture gains nothing.
export const MASKED_EDIT_MAX_EDGE = 1536;
// Midjourney's own pictures miss their nominal ratio by up to 1.5%.
const RATIO_TOLERANCE = 0.025;

/** The supported shape a picture has, or an empty string. */
export function maskedEditRatio(width, height) {
  return MASKED_EDIT_RATIOS.find(item => { const [w, h] = item.split(':').map(Number); return Math.abs(width / height / (w / h) - 1) <= RATIO_TOLERANCE; }) || '';
}

export const isMaskedEditTask = task => Boolean(task?.midjourneyOptions?.masked);
