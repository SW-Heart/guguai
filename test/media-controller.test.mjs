import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskPoller } from '../public/features/generation/polling.js';
import { createMediaController } from '../public/features/media/controller.js';

function createHarness({ account = 'alpha', epoch = 1, listLocal = async () => ({ items:[] }), acknowledgementFailures = 0, initialFiles = [], syncDeliveries = [], syncPages = null, removeDramaAssemblyAssets = async () => {}, apiHandler = null } = {}) {
  const state = { files:[...initialFiles], route:'files', initialSyncReady:true, fileKind:'all' };
  const pendingDownloads = new Map();
  let downloadCount = 0;
  const acknowledgements = [];
  const apiCalls = [];
  const deliveryTaskPayloads = [];
  const completedDeliveryTasks = [];
  const timers = [];
  const bridge = {
    media: {
      listLocal,
      saveDeliveryTask: async payload => { deliveryTaskPayloads.push(payload); },
      completeDeliveryTask: async (assetId, workspaceId) => { completedDeliveryTasks.push({ assetId, workspaceId }); },
      downloadRemote: payload => new Promise(resolve => { downloadCount += 1; pendingDownloads.set(payload.assetId, resolve); }),
      removeLocal: async () => {},
    },
    sync: { setCursor: async () => {} },
  };
  const windowObject = { guguDesktop:bridge, setTimeout: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; }, clearTimeout: timer => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); } };
  const indexes = { invalidateFiles() {} };
  const controller = createMediaController({
    state,
    api: async (path, options) => {
      apiCalls.push(path);
      if (apiHandler) return apiHandler(path, options);
      if (path.startsWith('/api/files/sync?') && syncPages) return syncPages.shift();
      if (path.endsWith('/local-ready')) {
        acknowledgements.push({ path, options });
        if (acknowledgementFailures > 0) {
          acknowledgementFailures -= 1;
          throw new Error('确认服务暂不可用');
        }
      }
      return { changes:[], deliveries:syncDeliveries };
    },
    desktopScope: { localAsset: item => ({ ...item, localId:item.id, localStatus:item.localStatus === 'missing' ? 'missing' : 'saved', url:item.localStatus === 'missing' ? '' : `gugu-media://${item.id}` }) },
    recordIndexes:indexes,
    fileById: id => state.files.find(file => file.id === id),
    accountSnapshot: () => account,
    isAccountCurrent: snapshot => snapshot === account,
    getAccountEpoch: () => epoch,
    getDesktopSyncInfo: () => ({ deviceId:'device-a', workspaceId:'workspace-a', cursor:'' }),
    getWindow: () => windowObject,
    getFileSearch: () => '',
    onChanged: () => {},
    removeDramaAssemblyAssets,
    setTimeoutFn: windowObject.setTimeout,
    clearTimeoutFn: windowObject.clearTimeout,
  });
  return { state, bridge, pendingDownloads, apiCalls, acknowledgements, deliveryTaskPayloads, completedDeliveryTasks, timers, controller, get downloadCount() { return downloadCount; }, setAccount: value => { account = value; }, setEpoch: value => { epoch = value; } };
}

test('deleted local assets disappear from the library and remain missing after cloud sync', async () => {
  const saved = { id:'a', kind:'image', localStatus:'saved', url:'gugu-media://a' };
  const missing = { ...saved, localStatus:'missing', url:'' };
  let items = [saved];
  const harness = createHarness({ initialFiles:[saved], listLocal:async () => ({ items, total:items[0].localStatus === 'missing' ? 0 : 1 }), syncDeliveries:[{ id:'a', localStatus:'remote', deliveryStatus:'awaiting_local', remoteStatus:'pending' }] });
  harness.bridge.media.listLocalByCloudIds = async () => items;
  await harness.controller.loadFiles();
  assert.equal(harness.controller.libraryState().files.length, 1);
  items = [missing];
  await harness.controller.refreshLocalAvailability();
  assert.equal(harness.controller.libraryState().files.length, 0);
  assert.equal(harness.state.files[0].localStatus, 'missing');
  await harness.controller.syncDesktopDeliveries({ assetIds:['a'] });
  assert.equal(harness.downloadCount, 0);
  assert.equal(harness.controller.downloadState('a'), null);
  assert.equal(harness.state.files[0].localStatus, 'missing');
  assert.equal(harness.state.files[0].url, '');
});

test('startup pages exclude missing files without subtracting the live count twice', async () => {
  const items = [{ id:'gone', kind:'image', localStatus:'missing', url:'' }, { id:'present', kind:'image', localStatus:'saved' }];
  const harness = createHarness({ listLocal:async () => ({ items, total:1 }) });
  await harness.controller.loadFiles();
  assert.deepEqual(harness.controller.libraryState().files.map(file => file.id), ['present']);
  assert.equal(harness.controller.libraryState().total, 1);
  assert.equal(harness.state.files.find(file => file.id === 'gone').localStatus, 'missing');
});

test('a file deleted between queueing and downloading is not acknowledged or retried', async () => {
  const harness = createHarness();
  harness.controller.queueDesktopHydration([{ id:'a', deliveryStatus:'awaiting_local', remoteStatus:'pending' }]);
  harness.pendingDownloads.get('a')({ id:'a', kind:'image', localStatus:'missing', localMissing:true, url:'' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.state.files[0].localStatus, 'missing');
  assert.equal(harness.acknowledgements.length, 0);
  assert.equal(harness.timers.length, 0);
  assert.equal(harness.controller.downloadState('a'), null);
});

test('media hydration ignores a delayed download after account invalidation', async () => {
  const harness = createHarness();
  const file = { id:'asset-a', name:'A.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending', localStatus:'remote' };
  const hydration = harness.controller.hydrateDesktopAsset(file);
  harness.setAccount('beta');
  harness.pendingDownloads.get('asset-a')({ id:'local-a', relativePath:'asset-a.mp4', size:10, sha256:'sha-a', mimeType:'video/mp4' });
  assert.equal(await hydration, null);
  assert.deepEqual(harness.state.files, []);
  assert.equal(harness.acknowledgements.length, 0);
});

test('media reset clears local pagination and hydration retry state', async () => {
  const harness = createHarness();
  const file = { id:'asset-a', name:'A.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending', localStatus:'remote' };
  harness.controller.queueDesktopHydration([file]);
  assert.equal(harness.controller.isHydrating(file), true);
  harness.controller.reset();
  assert.equal(harness.controller.isHydrating(file), false);
  assert.deepEqual(harness.controller.libraryState(), { files:[], cursor:'', hasMore:true, total:0 });
  assert.equal(harness.timers.length, 0);
});

test('media confirmation retries without downloading the already saved local file', async () => {
  const harness = createHarness({ acknowledgementFailures:1 });
  const file = { id:'asset-a', name:'A.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending', localStatus:'remote' };
  harness.controller.queueDesktopHydration([file]);
  harness.pendingDownloads.get('asset-a')({ id:'local-a', relativePath:'asset-a.mp4', size:10, sha256:'sha-a', mimeType:'video/mp4' });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.downloadCount, 1);
  assert.equal(harness.acknowledgements.length, 1);
  assert.equal(harness.timers.length, 1);
  assert.equal(harness.state.files[0].localStatus, 'saved');
  assert.equal(harness.state.files[0].deliveryStatus, 'awaiting_local');

  harness.timers[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.downloadCount, 1);
  assert.equal(harness.acknowledgements.length, 2);
  assert.equal(harness.state.files[0].deliveryStatus, 'local_ready');
  assert.equal(harness.deliveryTaskPayloads[0].workspaceId, 'workspace-a');
  assert.deepEqual(harness.completedDeliveryTasks, [{ assetId:'asset-a', workspaceId:'workspace-a' }]);
});

test('media startup reconciliation retries a saved local file without downloading it', async () => {
  const localFile = { id:'asset-a', name:'A.mp4', kind:'video', url:'gugu-media://asset-a', localStatus:'saved', localId:'local-a', cloudAssetId:'asset-a', deliveryStatus:'awaiting_local', remoteStatus:'pending', size:10, sha256:'sha-a', mimeType:'video/mp4' };
  const harness = createHarness({ initialFiles:[localFile], syncDeliveries:[{ id:'asset-a', name:'A.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' }], acknowledgementFailures:1 });
  await harness.controller.syncDesktopDeliveries();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.downloadCount, 0);
  assert.equal(harness.acknowledgements.length, 1);
  assert.equal(harness.timers.length, 1);
  harness.timers[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.downloadCount, 0);
  assert.equal(harness.acknowledgements.length, 2);
  assert.equal(harness.state.files[0].deliveryStatus, 'local_ready');
});

test('media reset cancels an acknowledgement from the previous account', async () => {
  const harness = createHarness({ acknowledgementFailures:1 });
  const file = { id:'asset-a', name:'A.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending', localStatus:'remote' };
  harness.controller.queueDesktopHydration([file]);
  harness.pendingDownloads.get('asset-a')({ id:'local-a', relativePath:'asset-a.mp4', size:10, sha256:'sha-a', mimeType:'video/mp4' });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  const staleTimer = harness.timers[0];
  assert.equal(harness.acknowledgements.length, 1);
  harness.setAccount('beta');
  harness.setEpoch(2);
  harness.controller.reset();
  assert.equal(harness.timers.length, 0);
  staleTimer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.acknowledgements.length, 1);
});

test('media loader owns local pagination and merges pages into the local index', async () => {
  const calls = [];
  const harness = createHarness({
    listLocal: async options => {
      calls.push(options);
      return calls.length === 1
        ? { items:[{ id:'local-a', name:'A.png', kind:'image', url:'file-a' }], total:2, nextCursor:'cursor-a' }
        : { items:[{ id:'local-b', name:'B.png', kind:'image', url:'file-b' }], total:2, nextCursor:'' };
    },
  });

  await harness.controller.loadFiles();
  await harness.controller.loadFiles({ loadMore:true });

  assert.deepEqual(calls.map(options => options.cursor), ['', 'cursor-a']);
  assert.deepEqual(harness.controller.libraryState().files.map(file => file.id), ['local-a', 'local-b']);
  assert.equal(harness.controller.libraryState().total, 2);
  assert.equal(harness.controller.libraryState().hasMore, false);
  assert.deepEqual(harness.state.files.map(file => file.id), ['local-b', 'local-a']);
});

test('refreshing the first local page preserves completed assets used outside that page', async () => {
  const completedAsset = { id:'cloud-older', name:'Older.mp4', kind:'video', localStatus:'saved', url:'gugu-media://older' };
  const harness = createHarness({
    initialFiles:[completedAsset],
    listLocal:async () => ({ items:[{ id:'cloud-newer', name:'Newer.mp4', kind:'video', url:'gugu-media://newer' }], total:201, nextCursor:'cursor-next' }),
  });

  await harness.controller.loadFiles();

  assert.deepEqual(harness.state.files.map(file => file.id), ['cloud-newer', 'cloud-older']);
  assert.deepEqual(harness.controller.libraryState().files.map(file => file.id), ['cloud-newer']);
});

test('deleting a local library asset notifies the drama assembly history owner', async () => {
  const removed = [];
  const file = { id:'assembly-a', localId:'assembly-a', localOnly:true, kind:'video', name:'成片.mp4', projectId:'project-a', localStatus:'saved' };
  const harness = createHarness({ initialFiles:[file], removeDramaAssemblyAssets:async (ids, projectId) => removed.push({ ids, projectId }) });

  await harness.controller.removeLocalAsset(file);

  assert.deepEqual(removed, [{ ids:['assembly-a'], projectId:'project-a' }]);
  assert.deepEqual(harness.state.files, []);
});

test('a stalled download leaves a second slot available, without exceeding two', async () => {
  const harness = createHarness();
  const files = ['a','b','c'].map(id => ({ id, kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' }));
  harness.controller.queueDesktopHydration(files);
  assert.equal(harness.downloadCount, 2);
  harness.pendingDownloads.get('b')({ id:'local-b', size:20, sha256:'b', mimeType:'video/mp4' });
  await new Promise(setImmediate);
  assert.equal(harness.downloadCount, 3);
  assert.equal(harness.controller.downloadState('a').status, 'downloading');
  harness.controller.reset();
});

test('disk errors stop automatic downloads and explicit retry restarts them', async () => {
  const harness = createHarness();
  const file = { id:'disk', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' };
  harness.state.files.push(file);
  harness.controller.queueDesktopHydration([file]);
  harness.pendingDownloads.get('disk')({ downloadError:'磁盘已满', retryable:false });
  await new Promise(setImmediate);
  assert.equal(harness.timers.length, 0);
  assert.equal(harness.controller.downloadState('disk').status, 'failed');
  assert.equal(harness.controller.downloadState('disk').error, '磁盘已满');
  harness.controller.queueDesktopHydration([file]);
  assert.equal(harness.downloadCount, 1);
  harness.controller.retryDownload('disk');
  assert.equal(harness.downloadCount, 2);
  harness.controller.reset();
});

test('repeated download failure requests backup once and eventually stops', async () => {
  const harness = createHarness();
  const file = { id:'network', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' };
  harness.state.files.push(file);
  harness.bridge.media.downloadRemote = async () => { throw new Error("Error invoking remote method 'media:download-remote': Error: net::ERR_HTTP2_PROTOCOL_ERROR"); };
  harness.controller.queueDesktopHydration([file]);
  await new Promise(setImmediate);
  for (let i = 0; i < 6; i++) {
    assert.equal(harness.timers.length, 1);
    harness.timers.shift().callback();
    await new Promise(setImmediate);
  }
  assert.equal(harness.timers.length, 0);
  assert.equal(harness.controller.downloadState(file.id).status, 'failed');
  assert.equal(harness.controller.downloadState(file.id).error, '文件暂未保存，请检查网络后重试');
  assert.equal(harness.apiCalls.filter(url => url.endsWith('/archive')).length, 1);
});

test('a file whose cloud copy has expired says where to find it and is not retried', async () => {
  const latest = { id:'gone', kind:'video', remoteStatus:'local_only', remoteExpiredAt:'2026-12-25T00:00:00.000Z' };
  const harness = createHarness({ apiHandler:async () => latest });
  const file = { id:'gone', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' };
  harness.state.files.push(file);
  let downloads = 0;
  harness.bridge.media.downloadRemote = async () => { downloads += 1; throw new Error("Error invoking remote method 'media:download-remote': Error: 媒体下载失败（410）"); };
  harness.controller.queueDesktopHydration([file]);
  await new Promise(setImmediate);
  assert.equal(harness.timers.length, 0);
  assert.deepEqual([harness.controller.downloadState('gone').status, harness.controller.downloadState('gone').error], ['failed', '云端文件已过保存期限，请在保存过它的电脑上查看']);
  await assert.rejects(harness.controller.hydrateDesktopAsset({ ...latest, id:'known' }), /保存过它的电脑/);
  await assert.rejects(harness.controller.hydrateDesktopAsset({ ...latest, id:'never-saved', remoteStatus:'expired' }), /无法下载/);
  assert.equal(downloads, 1);
});

test('a 410 from the original source keeps retrying while the cloud copy is not expired', async () => {
  const harness = createHarness({ apiHandler:async () => ({ id:'source', remoteStatus:'pending' }) });
  const file = { id:'source', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' };
  harness.state.files.push(file);
  harness.bridge.media.downloadRemote = async () => { throw new Error('媒体下载失败（410）'); };
  harness.controller.queueDesktopHydration([file]);
  await new Promise(setImmediate);
  assert.equal(harness.timers.length, 1);
  assert.equal(harness.controller.downloadState('source').status, 'retrying');
});

test('startup consumes both change pages and pending delivery pages', async () => {
  const harness = createHarness({ syncPages:[
    { changes:[], deliveries:[], nextCursor:'change-1', hasMore:true, nextDeliveryCursor:'delivery-1', deliveriesHasMore:true },
    { changes:[], deliveries:[], nextCursor:'change-2', hasMore:false, nextDeliveryCursor:'delivery-2', deliveriesHasMore:true },
    { changes:[], deliveries:[{ id:'last', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' }], nextCursor:'change-2', hasMore:false, deliveriesHasMore:false },
  ] });
  await harness.controller.syncDesktopDeliveries();
  assert.equal(harness.apiCalls.length, 3);
  assert.match(harness.apiCalls[2], /deliveryCursor=delivery-2/);
  assert.equal(harness.downloadCount, 1);
  harness.controller.reset();
});

test('a video completed while desktop is hidden is downloaded and acknowledged without reopening', async () => {
  const file = { id:'hidden-video', name:'Video.mp4', kind:'video', deliveryStatus:'awaiting_local', remoteStatus:'pending' };
  const harness = createHarness({ syncDeliveries:[file] });
  const timers = [];
  let hidden = false;
  let active = ['generation'];
  const poller = createTaskPoller({
    setTimeoutFn: callback => { timers.push(callback); return callback; },
    clearTimeoutFn: callback => { const index = timers.indexOf(callback); if (index >= 0) timers.splice(index, 1); },
    isHidden: () => hidden,
    getUser: () => true,
    getActiveIds: () => active,
    loadActiveTasks: async () => {
      active = [];
      await harness.controller.syncDesktopDeliveries({ assetIds:[file.id] });
    },
  });
  poller.scheduleTaskPoll();
  hidden = true;
  poller.onHidden();
  assert.equal(timers.length, 0);
  await poller.pollActiveInBackground();
  assert.equal(harness.downloadCount, 1);
  harness.pendingDownloads.get(file.id)({ id:'local-hidden-video', relativePath:'library/Video.mp4', size:10, sha256:'video-sha', mimeType:'video/mp4' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.state.files[0].localStatus, 'saved');
  assert.equal(harness.state.files[0].deliveryStatus, 'local_ready');
  assert.equal(harness.acknowledgements.length, 1);
  assert.equal(timers.length, 0);
  assert.equal(await poller.pollActiveInBackground(), false);
});

test('project files beyond the first library page load by id after signing in again', async () => {
  const listCalls = [];
  const harness = createHarness({
    initialFiles:[{ id:'recent', kind:'image', localStatus:'saved', url:'gugu-media://recent' }],
    listLocal:async options => { listCalls.push(options); return { items:(options.localAssetIds || []).filter(id => id === 'local-only').map(id => ({ id, kind:'image' })) }; },
  });
  const cloudLookups = [];
  harness.bridge.media.listLocalByCloudIds = async ids => { cloudLookups.push(ids); return ids.filter(id => id === 'older-ref').map(id => ({ id, kind:'image' })); };
  await harness.controller.loadFilesByIds(['recent', 'older-ref', 'local-only', 'gone', '']);
  assert.deepEqual(cloudLookups, [['older-ref', 'local-only', 'gone']]);
  assert.deepEqual(listCalls.map(options => options.localAssetIds), [['local-only', 'gone']]);
  assert.deepEqual(harness.state.files.map(file => file.id).sort(), ['local-only', 'older-ref', 'recent']);
  await harness.controller.loadFilesByIds(['recent', 'older-ref']);
  assert.equal(cloudLookups.length, 1);
});

test('a reference uploaded from a local file is matched back to it by content after signing in again', async () => {
  const local = { id:'local-photo', kind:'image', sha256:'f'.repeat(64), size:120, relativePath:'library/photo.png' };
  const cloud = { id:'cloud-photo', kind:'image', sha256:local.sha256, size:120, remoteStatus:'local_only', url:'/api/files/cloud-photo/content' };
  const harness = createHarness({
    listLocal:async options => options.localAssetIds ? { items:[] } : { items:[local], nextCursor:'' },
    apiHandler:async path => { if (path === '/api/files/cloud-photo') return cloud; throw Object.assign(new Error('文件不存在'), { status:404 }); },
  });
  harness.bridge.media.listLocalByCloudIds = async () => [];
  await harness.controller.loadFilesByIds(['cloud-photo', 'cloud-unknown']);
  const file = harness.state.files.find(item => item.id === 'cloud-photo');
  assert.equal(file.localId, 'local-photo');
  assert.equal(file.localStatus, 'saved');
  assert.equal(file.url, 'gugu-media://local-photo');
  assert.equal(file.remoteStatus, 'local_only');
  await harness.controller.loadFilesByIds(['cloud-unknown']);
  assert.equal(harness.apiCalls.filter(path => path === '/api/files/cloud-unknown').length, 1);
});
