import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
function harness(items, channels = []) {
  const data = { items, channels };
  const jumps = [];
  const root = { dataset: {}, innerHTML: '', querySelectorAll: () => [] };
  const button = {};
  const context = createContext({
    state: { routeData: data }, status: value => ({ missing: '目录缺失' }[value] || value),
    $: selector => {
      if (['#routePanel', '#imageRoutePanel'].includes(selector)) return root;
      if (selector === '.route-issue-jump' && root.innerHTML.includes('class="route-issue-jump"')) return button;
      return null;
    },
    $$: selector => {
      assert.equal(selector, '[data-route-issue]');
      return [...root.innerHTML.matchAll(/data-route-issue="([^"]+)"/g)].map(([, id]) => ({
        dataset: { routeIssue: id }, classList: { add() {} }, focus() {},
        scrollIntoView: options => jumps.push([id, options.block, options.behavior]),
      }));
    },
    window: { matchMedia: () => ({ matches: false }) },
    routeModelQualities: {}, routeModelLabels: {}, routeStatusCell: () => '', idText: String, badge: String,
    esc: String, money: String,
  });
  runInContext(source.slice(source.indexOf('  function routeIdsForModel('), source.indexOf('  function modelCheckMarkup(')), context);
  runInContext(source.slice(source.indexOf('  function routeDurationText('), source.indexOf('  async function checkRoutes(')), context);
  runInContext(source.slice(source.indexOf('  function imageRouteStatusCell('), source.indexOf('  function imageRouteDialogFields(')), context);
  return {
    root, jumps, jump: () => button.onclick(),
    renderImages: () => { runInContext("renderImageRoutePanel({models: [{id: 'image'}], items: state.routeData.items})", context); return root.innerHTML; },
    renderWith: value => { context.imageData = value; runInContext('renderImageRoutePanel(imageData)', context); return root.innerHTML; },
    status: () => runInContext("modelCheckStatus('seedance-2.0')", context),
    render: () => { runInContext('renderRoutePanel(state.routeData)', context); return root.innerHTML; },
  };
}
const route = (id, catalogStatus, extra = {}) => ({ id, logicalModelId: 'seedance-2.0', quality: '720p', credentialId: 'enabled', upstreamModelId: id, adminEnabled: true, catalogStatus, ...extra });

test('model status reflects available active routes instead of one failed channel', () => {
  assert.equal(harness([route('a', 'available'), route('b', 'missing')]).status().label, '部分可用');
  assert.equal(harness([route('a', 'available'), route('b', 'missing', { adminEnabled: false })]).status().label, '全部可用');
  assert.equal(harness([route('a', 'available'), route('b', 'credential_error', { credentialId: 'disabled' })], [{ id: 'disabled', enabled: false }]).status().label, '全部可用');
});

test('disabled routes and channels are excluded from attention and available counts', () => {
  const html = harness([
    route('a', 'available'), route('b', 'missing'),
    route('c', 'missing', { adminEnabled: false }),
    route('d', 'probe_error', { adminEnabled: false, autoDisabled: true }),
    route('e', 'credential_error', { credentialId: 'disabled' }),
    route('f', 'available', { credentialId: 'disabled' }),
  ], [{ id: 'disabled', enabled: false }]).render();
  assert.match(html, /共 6 条线路 · 1 条可用/);
  assert.match(html, /1 条需要处理/);
  assert.match(html, /6 条线路 · 1 条可用/);
  assert.doesNotMatch(harness([route('a', 'missing', { adminEnabled: false })]).render(), /需要处理/);
});

test('model status distinguishes disabled, unchecked and fully unavailable routes', () => {
  assert.equal(harness([]).status().kind, 'none');
  assert.equal(harness([route('a', 'missing', { adminEnabled: false })]).status().label, '已停用');
  assert.equal(harness([route('a', 'missing'), route('b', 'missing')]).status().label, '目录缺失');
  assert.equal(harness([route('a', 'missing'), route('b', 'unknown')]).status().label, '待检查');
  assert.equal(harness([route('a', 'missing'), route('b', 'credential_error')]).status().label, '暂无可用线路');
});

test('jump follows displayed priority, wraps, and continues after resolving or deleting a route', () => {
  const items = [route('c', 'missing', { priority: 3 }), route('a', 'credential_error', { priority: 1 }), route('b', 'probe_error', { priority: 2 })];
  const h = harness(items);
  assert.match(h.render(), /class="route-issue-jump"[^>]*><span>3<\/span>/);
  h.jump();
  h.jump();
  items.pop();
  assert.match(h.render(), /class="route-issue-jump"[^>]*><span>2<\/span>/);
  h.jump();
  h.jump();
  assert.deepEqual(h.jumps, ['a', 'b', 'c', 'a'].map(id => [id, 'center', 'smooth']));
  items[1].catalogStatus = 'available';
  assert.match(h.render(), /class="route-issue-jump"[^>]*><span>1<\/span>/);
  h.jump();
  assert.equal(h.jumps.at(-1)[0], 'c');
  items[0].adminEnabled = false;
  assert.doesNotMatch(h.render(), /route-issue-jump|data-route-issue|需要处理/);
  assert.equal(h.root.dataset.nextIssue, undefined);
});

test('filtered routes only count and target visible issues', () => {
  const h = harness([route('hidden', 'missing'), route('wan', 'missing', { logicalModelId: 'wan-3.0' }), route('disabled', 'missing', { logicalModelId: 'wan-3.0', adminEnabled: false })]);
  h.root.dataset.routeFilter = 'wan-3.0';
  assert.match(h.render(), /共 2 条线路 · 0 条可用.*1 条需要处理/);
  h.jump();
  assert.equal(h.jumps[0][0], 'wan');
  h.root.dataset.routeFilter = 'happywan';
  assert.doesNotMatch(h.render(), /route-issue-jump|data-route-issue|需要处理/);
});

test('image route jump only targets enabled unusable routes', () => {
  const broken = { modelId: 'image', id: 'broken', adminEnabled: true, usable: false };
  const h = harness([{ ...broken, id: 'off', adminEnabled: false }, broken, { ...broken, id: 'ok', usable: true }]);
  assert.match(h.renderImages(), /class="route-issue-jump"[^>]*><span>1<\/span>/);
  h.jump();
  assert.equal(h.jumps[0][0], 'broken');
  broken.usable = true;
  assert.doesNotMatch(h.renderImages(), /route-issue-jump|data-route-issue|需要处理/);
});

test('admin entry loads the updated route status logic', () => {
  assert.match(readFileSync(new URL('../public/guguadmin.html', import.meta.url), 'utf8'), /\/guguadmin\.js\?v=114"/);
});

test('image routes show the per-resolution rule, automatic switching and a temporary pause', () => {
  const h = harness([]);
  const models = [{ id:'midjourney', label:'Midjourney V9', failover:true, preferredAdapterByResolution:{ '2k':'duomi-image' } }];
  const items = [
    { id:'tt', modelId:'midjourney', priority:1, adapterType:'ttapi-image', displayName:'TTAPI', status:'available', usable:true, adminEnabled:true, pausedUntil:'2026-12-22T08:00:00.000Z' },
    { id:'duo', modelId:'midjourney', priority:2, adapterType:'duomi-image', displayName:'Duomi', status:'available', usable:true, adminEnabled:true, pausedUntil:'' },
  ];
  const auto = h.renderWith({ models, items });
  assert.match(auto, /2K 优先使用 Duomi/);
  assert.match(auto, /自动换到其他线路/);
  assert.match(auto, /连续生成失败/);
  assert.match(auto, /当前使用 Duomi/, 'a paused route is not shown as the one in use');
  const fixed = h.renderWith({ models, items, policies:[{ modelId:'midjourney', forcedRouteId:'tt', version:1 }] });
  assert.doesNotMatch(fixed, /优先使用 Duomi<|自动换到其他线路/, 'a fixed route has no automatic rules');
  assert.doesNotMatch(h.renderWith({ models, items:[items[1]] }), /优先使用 Duomi|自动换到/, 'one route has nothing to switch to');
});
