// Opens the online workspace and makes sure it really gets there. Only one load
// runs at a time: a second one used to cancel the first, whose cancellation was
// then mistaken for a lost connection. A load that stops making progress is
// restarted with a clean cache, so nobody has to quit the client by hand.
export const isInterruptedLoad = error => error?.code === 'ERR_ABORTED' || error?.errno === -3 || /ERR_ABORTED|\(-3\)/.test(String(error?.message || ''));

export function createStudioLoader({ load, resetNetwork, openOffline, stallMs = 30_000, schedule = setTimeout, cancel = clearTimeout, warn = console.warn }) {
  let run = 0, active = null, timer = null, watching = false, recovered = false;

  function stopWatching() { watching = false; cancel(timer); timer = null; }
  function watch(id) {
    cancel(timer);
    watching = true;
    timer = schedule(() => { if (watching && id === run) void recover(); }, stallMs);
  }
  async function recover() {
    stopWatching();
    if (recovered) {
      run += 1; active = null;
      warn('[desktop] 页面多次没有加载完成');
      await openOffline();
      return;
    }
    recovered = true;
    warn('[desktop] 页面加载停住，清理缓存后重新加载');
    await open({ fresh:true });
  }
  function open({ fresh = false } = {}) {
    // An ordinary retry joins the load already under way.
    if (active && !fresh) return active;
    const id = ++run;
    stopWatching();
    const attempt = (async () => {
      if (fresh) await resetNetwork().catch(error => warn('[desktop] 清理页面缓存失败', error));
      if (id !== run) return;
      watch(id);
      try { await load(); }
      catch (error) {
        // Replaced by a newer load, or by the page reloading itself. The stall
        // timer still covers the page that took its place.
        if (id !== run || isInterruptedLoad(error)) return;
        stopWatching();
        run += 1;
        await openOffline();
      }
    })().finally(() => { if (active === attempt) active = null; });
    active = attempt;
    return attempt;
  }
  return {
    open,
    // Any finished request proves the connection is alive, however slow.
    progress() { if (watching) watch(run); },
    ready() { recovered = false; stopWatching(); },
    // Another page took over the window on purpose.
    dismiss() { run += 1; active = null; stopWatching(); },
  };
}
