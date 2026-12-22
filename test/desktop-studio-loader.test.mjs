import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStudioLoader, isInterruptedLoad } from '../desktop/studio-loader.mjs';
import { macMenuTemplate } from '../desktop/app-menu.mjs';

const aborted = () => Object.assign(new Error("ERR_ABORTED (-3) loading 'https://example.test/'"), { code:'ERR_ABORTED', errno:-3 });
const offline = () => Object.assign(new Error("ERR_INTERNET_DISCONNECTED (-106) loading 'https://example.test/'"), { code:'ERR_INTERNET_DISCONNECTED', errno:-106 });
const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

function harness(t) {
  t.mock.timers.enable({ apis:['setTimeout'] });
  const loads = [], calls = [];
  const loader = createStudioLoader({
    // Like the browser window, starting a load cancels the one before it.
    load: () => new Promise((resolve, reject) => { loads.at(-1)?.reject(aborted()); loads.push({ resolve, reject }); calls.push('load'); }),
    resetNetwork: async () => { calls.push('reset'); },
    openOffline: async () => { calls.push('offline'); loader.dismiss(); },
    warn() {},
  });
  const wait = async ms => { t.mock.timers.tick(ms); await flush(); };
  return { loader, loads, calls, wait };
}

test('automatic and manual retries share one load', async t => {
  const h = harness(t);
  const first = h.loader.open(), second = h.loader.open();
  await flush();
  assert.equal(h.loads.length, 1);
  h.loads[0].resolve(); await Promise.all([first, second]);
  h.loader.ready(); await h.wait(120_000);
  assert.deepEqual(h.calls, ['load']);
});

test('a real connection failure shows the retry page once', async t => {
  const h = harness(t);
  const opening = h.loader.open(); await flush();
  h.loads[0].reject(offline()); await opening;
  await h.wait(120_000);
  assert.deepEqual(h.calls, ['load', 'offline']);
  void h.loader.open(); await flush();
  assert.equal(h.loads.length, 2, 'retrying afterwards starts a new load');
});

test('an interrupted load is not reported as a lost connection', async t => {
  const h = harness(t);
  const opening = h.loader.open(); await flush();
  h.loads[0].reject(aborted()); await opening;
  assert.deepEqual(h.calls, ['load']);
  const fresh = h.loader.open({ fresh:true }); await flush();
  assert.deepEqual(h.calls, ['load', 'reset', 'load']);
  h.loads[1].resolve(); await fresh;
  assert.equal(h.calls.includes('offline'), false);
});

test('a stuck load restarts once with a clean cache, then offers the retry page', async t => {
  const h = harness(t);
  void h.loader.open(); await flush();
  await h.wait(30_000);
  assert.deepEqual(h.calls, ['load', 'reset', 'load']);
  await h.wait(30_000);
  assert.deepEqual(h.calls, ['load', 'reset', 'load', 'offline']);
  await h.wait(300_000);
  assert.equal(h.calls.length, 4);
});

test('a page that finished loading but never started is also restarted', async t => {
  const h = harness(t);
  const opening = h.loader.open(); await flush();
  h.loads[0].resolve(); await opening;
  await h.wait(30_000);
  assert.deepEqual(h.calls, ['load', 'reset', 'load']);
});

test('a slow connection that keeps progressing is never restarted', async t => {
  const h = harness(t);
  void h.loader.open(); await flush();
  for (let i = 0; i < 20; i += 1) { await h.wait(20_000); h.loader.progress(); }
  h.loader.ready(); h.loader.progress(); await h.wait(300_000);
  assert.deepEqual(h.calls, ['load']);
});

test('taking over the window stops the stall timer', async t => {
  const h = harness(t);
  void h.loader.open(); await flush();
  h.loader.dismiss(); await h.wait(300_000);
  assert.deepEqual(h.calls, ['load']);
});

test('only cancelled navigations count as interrupted', () => {
  assert.equal(isInterruptedLoad(aborted()), true);
  assert.equal(isInterruptedLoad(offline()), false);
  assert.equal(isInterruptedLoad(undefined), false);
});

test('macOS keeps quit and editing shortcuts while other systems stay without a menu', () => {
  const roles = macMenuTemplate('GuGu AI').flatMap(menu => menu.submenu.map(item => item.role));
  for (const role of ['quit', 'copy', 'paste', 'cut', 'selectAll', 'undo', 'close']) assert.ok(roles.includes(role), role);
  assert.equal(roles.includes('reload'), false);
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /setApplicationMenu\(process\.platform === 'darwin' \? Menu\.buildFromTemplate\(macMenuTemplate\(productName\)\) : null\)/);
  assert.match(main, /'\/api\/auth\/me'[^\n]*studioLoader\.ready\(\)/);
  assert.doesNotMatch(main, /无法连接创作服务：/);
});
