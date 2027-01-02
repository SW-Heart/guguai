// Our own Midjourney account stops drawing when Discord asks for a human check
// or the gateway switches it off. Jobs then go straight to the other channels,
// and a person is told at once: only a person can pass the check.
export const OWN_ACCOUNT_CHECK_MS = 30_000;
const CHECK_TIMEOUT_MS = 10_000;
const REFUSED = /account_disabled(?::([^\s]*))?/;

export async function readOwnAccountHealth(baseUrl, { fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/health`, { signal:AbortSignal.timeout(CHECK_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const health = await response.json();
  if (typeof health?.accountState !== 'string') throw new Error('no account state');
  return { away:health.accountState === 'disabled', reason:String(health.stateReason || ''), fastTime:health.fastTime || null };
}

export function createOwnMidjourneyAccount({ notify = () => {}, nowMs = Date.now } = {}) {
  let away = false;
  let awaySince = 0;
  let told = false;
  const tell = event => {
    try { Promise.resolve(notify({ ...event, at:new Date(nowMs()) })).catch(() => {}); } catch { /* A notice must never stop a job. */ }
  };
  const update = (nextAway, reason = '') => {
    if (nextAway === away) return;
    away = nextAway;
    if (away) {
      awaySince = nowMs();
      // Somebody who switched it off by hand already knows.
      told = !reason.startsWith('manual');
      if (told) tell({ kind:'away', reason });
    } else if (told) tell({ kind:'back', minutes:Math.max(1, Math.round((nowMs() - awaySince) / 60_000)) });
  };
  return Object.freeze({
    away:() => away,
    /** A job was refused: no need to wait for the next check. */
    refused(error) {
      const match = REFUSED.exec(String(error?.message || ''));
      if (match) update(true, match[1] || '');
      return Boolean(match);
    },
    /** When the gateway cannot be read, the last known state stays. */
    async check(read) {
      const health = await read();
      update(health.away, health.reason);
      return health;
    },
  });
}
