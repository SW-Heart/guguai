// New groups of four made from one finished Midjourney picture. The server
// decides which pictures qualify and sends canVary; nothing here guesses.
export const MIDJOURNEY_ACTION_LABELS = Object.freeze({ vary:'变体', pan:'平移' });
export const PAN_DIRECTIONS = Object.freeze({ left:'向左', right:'向右', up:'向上', down:'向下' });

export const isMidjourneyActionTask = task => Boolean(task?.midjourneyAction);
export const canVaryPicture = task => Boolean(task?.canVary) && task.type === 'image' && task.status === 'completed';

/** What was done to the original, e.g. "变体" or "向下平移". */
export function midjourneyActionLabel(action) {
  return action?.kind === 'pan' ? `${PAN_DIRECTIONS[action.direction] || ''}平移` : MIDJOURNEY_ACTION_LABELS.vary;
}

/** Credits for one group: a variation keeps the picture's resolution, an extended picture is always standard. */
export function midjourneyActionCredits(prices, task, kind) {
  const quality = kind === 'vary' && task?.midjourneyOptions?.resolution === '2k' ? '2K' : '标准';
  const credits = Number(prices?.find(item => item.modelId === task?.modelId && item.quality === quality)?.credits);
  return Number.isFinite(credits) ? credits : null;
}
