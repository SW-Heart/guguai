// Watches SMS verification traffic and raises an alert when it looks like
// abuse: unusual send volume, the site-wide cap being reached, or many
// blocked or failed attempts. Each kind of alert fires at most once per
// cooldown window so an ongoing attack does not flood the channel.
export function createSmsAlertMonitor({
  notify = () => {},
  sendThreshold = 30,
  blockedThreshold = 20,
  captchaFailureThreshold = 50,
  windowMs = 60 * 60_000,
  cooldownMs = 60 * 60_000,
  now = () => Date.now(),
} = {}) {
  const sends = [];
  const blocked = [];
  const captchaFailures = [];
  const lastAlertAt = new Map();
  const prune = (list, at) => { while (list.length && at - list[0].at >= windowMs) list.shift(); return list; };
  const topClients = (list, limit = 5) => {
    const counts = new Map();
    for (const item of list) counts.set(item.ip, (counts.get(item.ip) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([ip, count]) => ({ ip, count }));
  };
  const summary = at => ({
    sent: prune(sends, at).length,
    blocked: prune(blocked, at).length,
    blockedByReason: prune(blocked, at).reduce((counts, item) => ({ ...counts, [item.reason]: (counts[item.reason] || 0) + 1 }), {}),
    captchaFailures: prune(captchaFailures, at).length,
    topClients: topClients([...sends, ...blocked, ...captchaFailures]),
  });
  const raise = (kind, at) => {
    const last = lastAlertAt.get(kind);
    if (last !== undefined && at - last < cooldownMs) return false;
    lastAlertAt.set(kind, at);
    try {
      const pending = notify({ kind, at:new Date(at), thresholds:{ sendThreshold, blockedThreshold, captchaFailureThreshold }, ...summary(at) });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch { /* Alerts must never break sign-in. */ }
    return true;
  };
  return {
    recordSent(ip, at = now()) {
      prune(sends, at).push({ at, ip:String(ip || 'unknown') });
      if (sends.length >= sendThreshold) raise('volume', at);
    },
    recordBlocked(reason, ip, at = now()) {
      prune(blocked, at).push({ at, ip:String(ip || 'unknown'), reason:String(reason || 'other') });
      if (reason === 'global') raise('global', at);
      else if (blocked.length >= blockedThreshold) raise('blocked', at);
    },
    recordCaptchaFailure(ip, at = now()) {
      prune(captchaFailures, at).push({ at, ip:String(ip || 'unknown') });
      if (captchaFailures.length >= captchaFailureThreshold) raise('captcha', at);
    },
    summary:(at = now()) => summary(at),
  };
}
