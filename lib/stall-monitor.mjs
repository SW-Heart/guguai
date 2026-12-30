// 发现服务卡顿：同步操作（例如很慢的查询）占住主线程时，所有请求都要等待，
// 容易被误判成渠道超时。卡顿结束后把时长和卡顿前最后收到的请求记入异常中心。
import { reportServerError } from './error-tracker.mjs';

const CHECK_MS = 500;
const STALL_MS = 2_000;
const RECENT_REQUESTS = 5;

export function startStallMonitor({ report = reportServerError, now = () => performance.now(), checkMs = CHECK_MS, stallMs = STALL_MS } = {}) {
  let last = now();
  let recent = [];
  const check = () => {
    const at = now();
    const stalledMs = Math.round(at - last - checkMs);
    // Requests noted since the previous check arrived before the thread was blocked,
    // so the one that blocked it is normally the last of them.
    if (stalledMs >= stallMs) {
      report(new Error('服务卡顿，期间所有请求都在等待'), {
        category:'server.stall', level:'warning',
        details:{ stalledMs, recentRequests:recent.map(item => ({ request:item.request, msAgo:Math.round(at - item.at) })) },
      });
    }
    last = at;
  };
  const timer = setInterval(check, checkMs);
  timer.unref();
  return {
    check,
    /** 只记方法和路径，不带查询参数，避免记下访问凭证。 */
    noteRequest(method, pathname) {
      // Requests that queued up during the stall must not push out the one that caused it.
      if (now() - last - checkMs >= stallMs) check();
      recent = [...recent.slice(1 - RECENT_REQUESTS), { request:`${method} ${String(pathname).slice(0, 200)}`, at:now() }];
    },
    stop() { clearInterval(timer); },
  };
}
