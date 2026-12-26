// Free Midjourney uses from a campaign code, as shown before generating. The
// server decides again on submission; if it can no longer honour what was
// shown, it asks instead of charging.
export function trialUsesFor(trial, groups, { editing = false, pending = 0, now = Date.now() } = {}) {
  if (editing || !trial || !(Date.parse(trial.expiresAt) > now)) return 0;
  return Math.max(0, Math.min(Number(groups) || 0, (Number(trial.remaining) || 0) - pending));
}

export const trialCostText = remaining => `本次免费，剩余 ${remaining} 次`;

export function trialClaimedText(trial, now = Date.now()) {
  const days = Math.max(1, Math.ceil((Date.parse(trial.expiresAt) - now) / 86_400_000));
  return `已获得 ${trial.remaining} 次 Midjourney 免费体验，${days} 天内有效`;
}

/** Normalised code, or an empty string when it cannot be one. */
export const redeemableCode = value => {
  const code = String(value ?? '').trim().toUpperCase();
  return /^[A-Z0-9-]{4,40}$/.test(code) ? code : '';
};
