const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isDirectLocalRequest(req) {
  const headers = req?.headers || {};
  if (headers['x-real-ip'] || headers['x-forwarded-for'] || headers.forwarded) return false;
  return LOOPBACK.has(String(req?.socket?.remoteAddress || ''));
}

export function createSystemRouteHandler({ sendJson, sendText, isDraining, checkReady, queueStats, metricsText }) {
  return async function handleSystemRoute(req, res, url) {
    if (url.pathname === '/healthz' && req.method === 'GET') {
      sendJson(res, 200, { status:'ok', uptimeSeconds:Math.round(process.uptime()) });
      return true;
    }
    if (url.pathname === '/readyz' && req.method === 'GET') {
      if (isDraining()) {
        sendJson(res, 503, { status:'draining' });
        return true;
      }
      try {
        checkReady();
        sendJson(res, 200, { status:'ready', queue:queueStats() });
      } catch {
        sendJson(res, 503, { status:'not_ready' });
      }
      return true;
    }
    if (url.pathname === '/metrics' && req.method === 'GET') {
      // Metrics are for local monitoring only: anything that came through the
      // reverse proxy (which always adds forwarding headers) is turned away.
      if (!isDirectLocalRequest(req)) { sendText(res, 404, 'Not Found'); return true; }
      sendText(res, 200, metricsText(), 'text/plain; version=0.0.4; charset=utf-8');
      return true;
    }
    return false;
  };
}
