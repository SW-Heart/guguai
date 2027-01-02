import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { createModelRoute, createModelRouteCredential, ensureDefaultModelRoutes, updateModelRouteCredential } from '../lib/model-routes.mjs';
import {
  checkImageChannel, createImageRoute, deleteImageRoute, ensureDefaultImageRoutes, imageRouteTaskFields, listImageChannels,
  listImageRoutes, selectImageRoute, updateImageRoute, updateImageRoutePolicy,
} from '../lib/image-routes.mjs';
import { isImageModelAvailable } from '../lib/model-controls.mjs';
import { createWjImageProvider } from '../providers/wj-image.mjs';

const saved = Object.fromEntries(['TUZI_DEFAULT_API_KEY', 'WJ_IMAGE_KEY', 'DUOMI_API_KEY', 'YK_API_KEY', 'TTAPI_API_KEY', 'APILIO_API_KEY', 'EPHONE_API_KEY', 'MJAPI_API_KEY', 'MODEL_ROUTE_CREDENTIAL_SECRET'].map(name => [name, process.env[name]]));
after(() => {
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  closeDatabase({ checkpoint: false });
});

beforeEach(() => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  process.env.TUZI_DEFAULT_API_KEY = 'tuzi-test';
  process.env.APILIO_API_KEY = 'apilio-test';
  process.env.EPHONE_API_KEY = 'ephone-test';
  process.env.MJAPI_API_KEY = 'mjapi-test';
  process.env.DIW_KEY = 'diw-test';
  process.env.WJ_IMAGE_KEY = 'wj-test';
  process.env.DUOMI_API_KEY = 'duomi-test';
  process.env.YK_API_KEY = 'yk-test';
  process.env.TTAPI_API_KEY = 'ttapi-test';
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'image-route-test-secret';
  ensureDefaultModelRoutes();
  ensureDefaultImageRoutes();
});

test('seeded image routes keep every model on its channel, with GPT Image 2.6 on WJ flare first', () => {
  const expected = { 'gpt-image-2.6': 'wj', 'seedream-5.5': 'diw', 'seedream-5.0': 'tuzi', 'gpt-image-2.5': 'wj', 'gpt-image-2': 'duomi', midjourney: 'mjapi', 'midjourney-v8.2': 'mjapi', 'midjourney-niji-8': 'mjapi', 'nano-banana-2.1': 'duomi', 'nano-banana-3': 'duomi' };
  for (const [modelId, provider] of Object.entries(expected)) {
    const route = selectImageRoute(modelId);
    assert.equal(route.provider, provider, modelId);
    assert.equal(route.upstreamModelId, { 'gpt-image-2.5':'gpt-image-2.5-flare新', 'gpt-image-2.6':'gpt-image-2.6-flare新', midjourney:'fast', 'midjourney-v8.2':'fast', 'midjourney-niji-8':'fast' }[modelId] || '');
    const fields = imageRouteTaskFields(route);
    assert.equal(fields.provider, provider);
    assert.equal(fields.imageUpstreamModelId, route.upstreamModelId || undefined);
  }
  assert.deepEqual(listImageChannels().map(channel => channel.id).sort(), ['apilio-image', 'diw-image', 'duomi-image', 'ephone-image', 'mjapi-image', 'ttapi-image', 'tuzi-image', 'wj-image', 'yk-image']);
  const gpt26 = listImageRoutes().filter(route => route.modelId === 'gpt-image-2.6').map(route => [route.id, route.adapterType, route.priority, route.upstreamModelId]);
  assert.deepEqual(gpt26, [
    ['img-gpt-image-2-6-wj-flare', 'wj-image', 1, 'gpt-image-2.6-flare新'],
    ['img-gpt-image-2-6-yk', 'yk-image', 2, ''],
    ['img-gpt-image-2-6-default', 'wj-image', 3, 'gpt-image-2.6-sunburst-A'],
    ['img-gpt-image-2-6-wj-last', 'wj-image', 4, 'gpt-image-2新'],
  ]);
  // Seeding twice does not duplicate anything.
  ensureDefaultImageRoutes();
  assert.equal(listImageRoutes().length, Object.keys(expected).length + 33);
});

test('Seedream 5.5 goes to DIW first, then YK, and to Tuzi for whatever they cannot draw', () => {
  const layout = () => listImageRoutes().filter(route => route.modelId === 'seedream-5.5').map(route => [route.id, route.priority, route.adminEnabled]);
  // A database seeded before DIW drew Seedream 5.5, with YK switched off by hand.
  sql("DELETE FROM image_model_routes WHERE id = 'img-seedream-5-5-diw'").run();
  sql("UPDATE image_model_routes SET priority = 1, admin_enabled = 0 WHERE id = 'img-seedream-5-5-yk'").run();
  sql("UPDATE image_model_routes SET priority = 2 WHERE id = 'img-seedream-5-5-default'").run();
  ensureDefaultImageRoutes();
  assert.deepEqual(layout(), [['img-seedream-5-5-diw', 1, true], ['img-seedream-5-5-yk', 2, false], ['img-seedream-5-5-default', 3, true]]);
  sql("UPDATE image_model_routes SET admin_enabled = 1 WHERE id = 'img-seedream-5-5-yk'").run();
  const provider = options => selectImageRoute('seedream-5.5', options).provider;
  for (const size of ['1:1', '16:9', '9:16', '4:3', '3:4', '2560x1440']) assert.equal(provider({ size, quality:'2k' }), 'diw', size);
  assert.equal(provider({ size:'2560x1440' }), 'diw');
  for (const size of ['3:2', '2:3']) assert.equal(provider({ size, quality:'2k' }), 'yk', size);
  for (const quality of ['1k', '1.5k']) assert.equal(provider({ size:'1:1', quality }), 'tuzi', quality);
  assert.equal(provider({ size:'1024x1024' }), 'tuzi');
  for (const size of ['2:1', '1:2', '5:4', '4:5']) assert.equal(provider({ size, quality:'2k' }), 'tuzi', size);
  delete process.env.DIW_KEY;
  assert.equal(provider({ size:'1:1', quality:'2k', promptLength:3000 }), 'yk');
  assert.equal(provider({ size:'1:1', quality:'2k', promptLength:3001 }), 'tuzi');
  delete process.env.YK_API_KEY;
  assert.equal(provider({ size:'1:1', quality:'2k' }), 'tuzi');
});

test('GPT Image 2.6 starts on YK when the WJ key is missing', () => {
  delete process.env.WJ_IMAGE_KEY;
  assert.equal(selectImageRoute('gpt-image-2.6').provider, 'yk');
  process.env.WJ_IMAGE_KEY = 'wj-test';
  assert.equal(selectImageRoute('gpt-image-2.6').provider, 'wj');
});

test('a GPT Image 2.6 prompt longer than YK reads goes to the WJ route, even past a fixed YK route', () => {
  const afterFlare = promptLength => selectImageRoute('gpt-image-2.6', { promptLength, excludeRouteIds: ['img-gpt-image-2-6-wj-flare'] });
  assert.equal(afterFlare(3000).provider, 'yk');
  assert.equal(afterFlare(3001).id, 'img-gpt-image-2-6-default');
  const policy = sql("SELECT version FROM image_model_route_policies WHERE model_id = 'gpt-image-2.6'").get();
  updateImageRoutePolicy('gpt-image-2.6', 'img-gpt-image-2-6-yk', { expectedVersion: policy.version });
  assert.equal(selectImageRoute('gpt-image-2.6', { promptLength: 3674 }).provider, 'wj');
  delete process.env.WJ_IMAGE_KEY;
  assert.equal(selectImageRoute('gpt-image-2.6', { promptLength: 3674 }), null);
  // Other models have no such limit.
  assert.equal(selectImageRoute('seedream-5.0', { promptLength: 5000 }).provider, 'tuzi');
});

test('an existing database gets the other GPT Image 2.6 routes once around its WJ route, without touching a fixed route', () => {
  // A database seeded before YK existed: only the WJ route, and an admin-fixed policy.
  sql("DELETE FROM image_model_routes WHERE model_id = 'gpt-image-2.6' AND id <> 'img-gpt-image-2-6-default'").run();
  sql("UPDATE image_model_routes SET priority = 1 WHERE id = 'img-gpt-image-2-6-default'").run();
  const extra = createImageRoute({ modelId: 'gpt-image-2.6', credentialId: 'wj-image', upstreamModelId: 'gpt-image-2.6-alt', priority: 2 }, {});
  ensureDefaultImageRoutes();
  const order = () => listImageRoutes().filter(route => route.modelId === 'gpt-image-2.6').sort((a, b) => a.priority - b.priority).map(route => route.id);
  assert.deepEqual(order(), ['img-gpt-image-2-6-wj-flare', 'img-gpt-image-2-6-yk', 'img-gpt-image-2-6-default', 'img-gpt-image-2-6-wj-last', extra.id]);
  assert.equal(selectImageRoute('gpt-image-2.6').id, 'img-gpt-image-2-6-wj-flare');
  ensureDefaultImageRoutes();
  assert.deepEqual(order(), ['img-gpt-image-2-6-wj-flare', 'img-gpt-image-2-6-yk', 'img-gpt-image-2-6-default', 'img-gpt-image-2-6-wj-last', extra.id]);
  // A fixed route chosen by an admin still wins.
  const policy = sql("SELECT version FROM image_model_route_policies WHERE model_id = 'gpt-image-2.6'").get();
  updateImageRoutePolicy('gpt-image-2.6', 'img-gpt-image-2-6-default', { expectedVersion: policy.version });
  assert.equal(selectImageRoute('gpt-image-2.6').id, 'img-gpt-image-2-6-default');
  // Once an admin deletes the YK route it stays deleted.
  const yk = listImageRoutes().find(route => route.id === 'img-gpt-image-2-6-yk');
  deleteImageRoute(yk.id, { expectedVersion: yk.version });
  ensureDefaultImageRoutes();
  assert.equal(listImageRoutes().some(route => route.id === 'img-gpt-image-2-6-yk'), false);
});

test('a model without a configured key is hidden, and a new channel key brings it back', () => {
  delete process.env.WJ_IMAGE_KEY;
  delete process.env.YK_API_KEY;
  assert.equal(selectImageRoute('gpt-image-2.6'), null);
  assert.equal(isImageModelAvailable('gpt-image-2.6'), false);
  const credential = createModelRouteCredential({ channelName: 'WJ2', label: '图像备用', provider: 'wj', adapterType: 'wj-image', baseUrl: 'https://wj2.example.com', apiKey: 'wj2-key' }, {});
  const route = createImageRoute({ modelId: 'gpt-image-2.6', credentialId: credential.id, upstreamModelId: 'gpt-image-2.6-alt', priority: 1 }, {});
  assert.equal(route.priority, 1);
  assert.equal(listImageRoutes().find(item => item.id === 'img-gpt-image-2-6-yk').priority, 3);
  assert.equal(listImageRoutes().find(item => item.id === 'img-gpt-image-2-6-default').priority, 4);
  const selected = selectImageRoute('gpt-image-2.6');
  assert.equal(selected.id, route.id);
  assert.deepEqual(imageRouteTaskFields(selected), {
    provider: 'wj', imageRouteId: route.id, imageRouteVersion: selected.version, imageRouteAdapter: 'wj-image',
    imageRouteBaseUrl: 'https://wj2.example.com', imageRouteCredentialId: credential.id, imageUpstreamModelId: 'gpt-image-2.6-alt',
  });
  assert.equal(isImageModelAvailable('gpt-image-2.6'), true);
  updateModelRouteCredential(credential.id, { enabled: false }, {});
  assert.equal(selectImageRoute('gpt-image-2.6'), null);
});

test('routes only accept channels whose protocol can draw the model', () => {
  assert.throws(() => createImageRoute({ modelId: 'gpt-image-2.6', credentialId: 'tuzi-image', priority: 2 }, {}), /不能调用 GPT Image 2.6/);
  assert.throws(() => createImageRoute({ modelId: 'gpt-image-2.6', credentialId: 'wj-tjwd', priority: 2 }, {}), /不能调用/);
  assert.throws(() => createImageRoute({ modelId: 'midjourney', credentialId: 'duomi-image', upstreamModelId: 'mj', priority: 2 }, {}), /不需要填写上游模型 ID/);
  assert.throws(() => createImageRoute({ modelId: 'seedream-5.0', credentialId: 'tuzi-image', upstreamModelId: 'a,b', priority: 2 }, {}), /只能填写一个/);
  assert.throws(() => createImageRoute({ modelId: 'seedream-5.0', credentialId: 'tuzi-image', priority: 2 }, {}), /相同的上游模型/);
  assert.throws(() => createImageRoute({ modelId: 'unknown-model', credentialId: 'tuzi-image', priority: 1 }, {}), /不支持配置调用线路/);
  // Video routes refuse image channel keys.
  assert.throws(() => createModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', credentialId: 'tuzi-image', upstreamModelId: 'x', priority: 1, costYuan: 1, salePriceYuan: 1 }, {}), /只能用于图像模型/);
});

test('a fixed route wins while usable; disabling or deleting it falls back to priority order', () => {
  const second = createImageRoute({ modelId: 'seedream-5.5', credentialId: 'tuzi-image', upstreamModelId: 'doubao-seedream-5-5-alt', priority: 2 }, {});
  assert.equal(selectImageRoute('seedream-5.5').id, 'img-seedream-5-5-diw');
  const policy = sql("SELECT version FROM image_model_route_policies WHERE model_id = 'seedream-5.5'").get();
  updateImageRoutePolicy('seedream-5.5', second.id, { expectedVersion: policy.version });
  assert.equal(selectImageRoute('seedream-5.5').id, second.id);
  assert.throws(() => updateImageRoutePolicy('seedream-5.0', second.id, {}), /不属于当前模型/);
  const disabled = updateImageRoute(second.id, { adminEnabled: false }, { expectedVersion: second.version });
  assert.equal(disabled.status, 'disabled');
  assert.equal(selectImageRoute('seedream-5.5').id, 'img-seedream-5-5-diw');
  assert.throws(() => deleteImageRoute(second.id, { expectedVersion: second.version }), /已被其他管理员修改/);
  deleteImageRoute(second.id, { expectedVersion: disabled.version });
  assert.equal(sql("SELECT forced_route_id FROM image_model_route_policies WHERE model_id = 'seedream-5.5'").get().forced_route_id, null);
});

const midjourneyRoutes = modelId => listImageRoutes().filter(route => route.modelId === modelId).map(route => `${route.provider}${route.upstreamModelId ? `-${route.upstreamModelId}` : ''}${route.usable ? '' : ' off'}`);
// As a database was before our own account joined.
const withoutMjapi = () => {
  sql("DELETE FROM image_model_routes WHERE credential_id = 'mjapi-image'").run();
  for (const modelId of Object.keys(midjourneyOrder)) listImageRoutes().filter(route => route.modelId === modelId).forEach((route, index) => sql('UPDATE image_model_routes SET priority = :priority WHERE id = :id').run({ id:route.id, priority:index + 1 }));
};
const exceptMjapi = routes => routes.filter(name => !name.startsWith('mjapi'));
const midjourneyOrder = {
  midjourney:['mjapi', 'mjapi-fast', 'tuzi', 'tuzi-turbo', 'tuzi-fast', 'mjapi-v8.2-relax', 'tuzi-v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'tuzi-v8.2-fast', 'ttapi off', 'duomi off', 'ephone', 'ttapi-v8.2-relax'],
  'midjourney-v8.2':['mjapi', 'mjapi-fast', 'tuzi', 'apilio', 'apilio-fast', 'tuzi-turbo', 'tuzi-fast', 'ttapi off'],
  'midjourney-niji-8':['mjapi', 'mjapi-fast', 'tuzi', 'tuzi-turbo', 'tuzi-fast'],
};

test('Midjourney is drawn on our own account, then Tuzi relax, turbo and fast, with TTAPI and Duomi switched off', () => {
  for (const [modelId, routes] of Object.entries(midjourneyOrder)) assert.deepEqual(midjourneyRoutes(modelId), routes);
  const route = selectImageRoute('midjourney', { resolution:'2k' });
  assert.deepEqual(imageRouteTaskFields(route), {
    provider: 'mjapi', imageRouteId: 'img-midjourney-mjapi', imageRouteVersion: route.version, imageRouteAdapter: 'mjapi-image',
    imageRouteBaseUrl: 'https://mjapi.guguai.xyz', imageRouteCredentialId: 'mjapi-image',
  });
  assert.throws(() => createImageRoute({ modelId: 'gpt-image-2', credentialId: 'ttapi-image', priority: 2 }, {}), /不能调用/);
});

test('an existing database gets the fast routes and gives up its other channels once', () => {
  withoutMjapi();
  // The routes as production had them: relax, TTAPI, turbo and Duomi, all switched on.
  sql("DELETE FROM image_model_routes WHERE upstream_model_id = 'fast' OR credential_id = 'apilio-image' OR id IN ('img-midjourney-ephone', 'img-midjourney-ttapi-v82')").run();
  sql("UPDATE image_model_routes SET admin_enabled = 1 WHERE model_id LIKE 'midjourney%'").run();
  for (const [id, priority] of [['img-midjourney-ttapi', 2], ['img-midjourney-tuzi-turbo', 3], ['img-midjourney-default', 4], ['img-midjourney-v8-2-default', 2], ['img-midjourney-v82-tuzi-turbo', 3]]) sql('UPDATE image_model_routes SET priority = :priority WHERE id = :id').run({ id, priority });
  ensureDefaultImageRoutes();
  for (const [modelId, routes] of Object.entries(midjourneyOrder)) assert.deepEqual(midjourneyRoutes(modelId), routes);
  // Switched on again by an administrator, a channel stays on.
  updateImageRoute('img-midjourney-ttapi', { adminEnabled: true });
  ensureDefaultImageRoutes();
  assert.equal(listImageRoutes().find(route => route.id === 'img-midjourney-ttapi').usable, true);
});

test('the V8.2 relax backup joins the V9 order in production ahead of V8.2 fast and the channels switched on by hand', () => {
  withoutMjapi();
  sql("DELETE FROM image_model_routes WHERE id = 'img-midjourney-tuzi-v82-relax' OR id LIKE 'img-midjourney-apilio-v82%'").run();
  for (const [id, priority] of [['img-midjourney-tuzi-v82-fast', 4], ['img-midjourney-default', 5], ['img-midjourney-ttapi', 6]]) sql('UPDATE image_model_routes SET admin_enabled = 1, priority = :priority WHERE id = :id').run({ id, priority });
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney'), ['mjapi', 'mjapi-fast', 'tuzi', 'tuzi-turbo', 'tuzi-fast', 'mjapi-v8.2-relax', 'tuzi-v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'tuzi-v8.2-fast', 'duomi', 'ttapi', 'ephone', 'ttapi-v8.2-relax']);
});

test('ePhone joins the V9 order in production at the very end, for standard pictures only', () => {
  withoutMjapi();
  sql("DELETE FROM image_model_routes WHERE id = 'img-midjourney-ephone'").run();
  for (const [id, priority] of [['img-midjourney-default', 8], ['img-midjourney-ttapi', 9]]) sql('UPDATE image_model_routes SET admin_enabled = 1, priority = :priority WHERE id = :id').run({ id, priority });
  const others = ['midjourney-v8.2', 'midjourney-niji-8'].map(midjourneyRoutes);
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney'), ['mjapi', 'mjapi-fast', 'tuzi', 'tuzi-turbo', 'tuzi-fast', 'mjapi-v8.2-relax', 'tuzi-v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'tuzi-v8.2-fast', 'duomi', 'ttapi', 'ephone', 'ttapi-v8.2-relax']);
  assert.deepEqual(['midjourney-v8.2', 'midjourney-niji-8'].map(modelId => exceptMjapi(midjourneyRoutes(modelId))), others);
  const excludeRouteIds = listImageRoutes().filter(route => route.modelId === 'midjourney' && route.provider !== 'ephone').map(route => route.id);
  const last = options => selectImageRoute('midjourney', { excludeRouteIds, failoverOnly:true, ...options })?.provider;
  assert.deepEqual([last({ resolution:'1k' }), last({ resolution:'2k' }), last({ draft:true }), last({ promptLength:4001 })], ['ephone', undefined, undefined, undefined]);
  delete process.env.EPHONE_API_KEY;
  assert.equal(last({ resolution:'1k' }), undefined, 'without a key it is passed over');
});

test('Apilio joins the V8.2 order in production right behind Tuzi relax, whose own order and switches stay', () => {
  withoutMjapi();
  sql("DELETE FROM image_model_routes WHERE id LIKE 'img-midjourney-v82-apilio%'").run();
  for (const [id, priority] of [['img-midjourney-v82-tuzi', 1], ['img-midjourney-v82-tuzi-turbo', 2], ['img-midjourney-v82-tuzi-fast', 3], ['img-midjourney-v8-2-default', 4]]) sql('UPDATE image_model_routes SET admin_enabled = :on, priority = :priority WHERE id = :id').run({ id, priority, on:id === 'img-midjourney-v82-tuzi' ? 0 : 1 });
  const v9 = midjourneyRoutes('midjourney');
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney-v8.2'), ['mjapi', 'mjapi-fast', 'tuzi off', 'apilio', 'apilio-fast', 'tuzi-turbo', 'tuzi-fast', 'ttapi']);
  // Where relax alone was already there, fast joins right behind it.
  sql("DELETE FROM image_model_routes WHERE id = 'img-midjourney-v82-apilio-fast'").run();
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney-v8.2'), ['mjapi', 'mjapi-fast', 'tuzi off', 'apilio', 'apilio-fast', 'tuzi-turbo', 'tuzi-fast', 'ttapi']);
  assert.deepEqual(exceptMjapi(midjourneyRoutes('midjourney')), v9);
  const { APILIO_API_KEY } = process.env;
  delete process.env.APILIO_API_KEY;
  delete process.env.MJAPI_API_KEY;
  try { assert.equal(selectImageRoute('midjourney-v8.2').provider, 'tuzi', 'without a key the next channel draws'); } finally { process.env.APILIO_API_KEY = APILIO_API_KEY; }
});

test('the Apilio backups join the V9 order in production between V8.2 relax and V8.2 fast', () => {
  withoutMjapi();
  sql("DELETE FROM image_model_routes WHERE id LIKE 'img-midjourney-apilio-v82%'").run();
  ['tuzi', 'tuzi-turbo', 'tuzi-fast', 'tuzi-v82-relax', 'tuzi-v82-fast', 'default', 'ttapi', 'ephone'].forEach((name, index) => sql('UPDATE image_model_routes SET admin_enabled = 1, priority = :priority WHERE id = :id').run({ id:`img-midjourney-${name}`, priority:index + 1 }));
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney'), ['mjapi', 'mjapi-fast', 'tuzi', 'tuzi-turbo', 'tuzi-fast', 'mjapi-v8.2-relax', 'tuzi-v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'tuzi-v8.2-fast', 'duomi', 'ttapi', 'ephone', 'ttapi-v8.2-relax']);
});

test('V8.2 on TTAPI joins the V9 order in production at the very end', () => {
  withoutMjapi();
  sql("DELETE FROM image_model_routes WHERE id = 'img-midjourney-ttapi-v82'").run();
  ['tuzi', 'tuzi-turbo', 'tuzi-fast', 'tuzi-v82-relax', 'apilio-v82-relax', 'apilio-v82-fast', 'tuzi-v82-fast', 'default', 'ttapi', 'ephone'].forEach((name, index) => sql('UPDATE image_model_routes SET admin_enabled = 1, priority = :priority WHERE id = :id').run({ id:`img-midjourney-${name}`, priority:index + 1 }));
  ensureDefaultImageRoutes();
  assert.deepEqual(midjourneyRoutes('midjourney').slice(-4), ['duomi', 'ttapi', 'ephone', 'ttapi-v8.2-relax']);
});

test('a deleted default route is not re-created at startup', () => {
  for (const id of ['img-midjourney-mjapi', 'img-midjourney-mjapi-fast', 'img-midjourney-mjapi-v82-relax', 'img-midjourney-tuzi', 'img-midjourney-ttapi', 'img-midjourney-tuzi-turbo', 'img-midjourney-tuzi-fast', 'img-midjourney-tuzi-v82-relax', 'img-midjourney-apilio-v82-relax', 'img-midjourney-apilio-v82-fast', 'img-midjourney-tuzi-v82-fast', 'img-midjourney-default', 'img-midjourney-ephone', 'img-midjourney-ttapi-v82']) deleteImageRoute(id, { expectedVersion: listImageRoutes().find(item => item.id === id).version });
  ensureDefaultImageRoutes();
  assert.equal(selectImageRoute('midjourney'), null);
});

test('an unseeded database serves images through the built-in defaults', () => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  assert.equal(selectImageRoute('gpt-image-2.5').provider, 'wj');
  assert.equal(isImageModelAvailable('gpt-image-2.6', { WJ_IMAGE_KEY: 'x' }), true);
  assert.equal(isImageModelAvailable('gpt-image-2.6', { YK_API_KEY: 'x' }), true);
  assert.equal(isImageModelAvailable('gpt-image-2.6', { TUZI_DEFAULT_API_KEY: 'x' }), false);
});

test('the WJ adapter sends the route upstream model instead of the built-in one', async () => {
  const bodies = [];
  const provider = createWjImageProvider({
    baseUrl: 'https://wj.example.com', apiKey: 'k', sleep: async () => {}, upstreamRequestErrorDetail: String,
    trackProviderSubmission: promise => promise,
    fetchJson: async (url, options) => { bodies.push(JSON.parse(options.body)); return { data: [{ url: 'https://img.example.com/a.png' }] }; },
  });
  await provider.createImage({ prompt: 'cat', size: '1:1', quality: '1k', imageUpstreamModelId: 'custom-model' }, []);
  await provider.createImage({ prompt: 'cat', size: '1:1', quality: '1k' }, []);
  assert.equal(bodies[0].model, 'custom-model');
  assert.equal(bodies[1].model, 'gpt-image-2.6-flare新');
});

test('channel check probes OpenAI-style image channels and reports a rejected key', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push([url, options.headers.Authorization]); return { ok: false, status: 401 }; };
  assert.deepEqual(await checkImageChannel('wj-image', { fetchImpl }), { ok: false, message: 'API Key 无效或没有权限' });
  assert.match(calls[0][0], /\/v1\/models$/);
  assert.equal(calls[0][1], 'Bearer wj-test');
  assert.deepEqual(await checkImageChannel('duomi-image', { fetchImpl }), { ok: true, message: 'Key 已配置' });
  assert.equal(calls.length, 1);
});

test('image tasks reach the provider of their own channel, and old tasks keep the fixed providers', async () => {
  const { __test } = await import('../server.mjs');
  const routed = { provider: 'wj', imageRouteId: 'r1', imageRouteAdapter: 'wj-image', imageRouteBaseUrl: 'https://a.example.com', imageRouteCredentialId: 'wj-image' };
  const first = __test.imageProviderFor(routed);
  assert.equal(typeof first.createImage, 'function');
  assert.equal(__test.imageProviderFor({ ...routed }), first, 'same channel reuses one adapter');
  assert.notEqual(__test.imageProviderFor({ ...routed, imageRouteBaseUrl: 'https://b.example.com' }), first);
  assert.equal(typeof __test.imageProviderFor({ ...routed, provider: 'tuzi', imageRouteAdapter: 'tuzi-image', imageRouteCredentialId: 'tuzi-image' }).pollImage, 'function');
  assert.equal(typeof __test.imageProviderFor({ ...routed, provider: 'duomi', imageRouteAdapter: 'duomi-image', imageRouteCredentialId: 'duomi-image' }).pollImage, 'function');
  assert.equal(typeof __test.imageProviderFor({ ...routed, provider: 'yk', imageRouteAdapter: 'yk-image', imageRouteCredentialId: 'yk-image' }).pollImage, 'function');
  assert.equal(typeof __test.imageProviderFor({ ...routed, provider: 'ttapi', imageRouteAdapter: 'ttapi-image', imageRouteCredentialId: 'ttapi-image' }).pollImage, 'function');
  assert.throws(() => __test.imageProviderFor({ ...routed, imageRouteAdapter: 'wj-video' }), /不支持图片生成/);
  delete process.env.WJ_IMAGE_KEY;
  assert.throws(() => __test.imageProviderFor(routed), /API Key 尚未配置/);
  assert.equal(typeof __test.imageProviderFor({ provider: 'tuzi' }).pollImage, 'function');
});

test('our own account draws every version first, in both sizes, and leaves drafts to the other channels', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1 WHERE id = 'img-midjourney-tuzi'").run();
  for (const modelId of Object.keys(midjourneyOrder)) for (const resolution of ['1k', '2k']) {
    const first = selectImageRoute(modelId, { resolution });
    const next = selectImageRoute(modelId, { resolution, excludeRouteIds:[first.id], failoverOnly:true });
    const modes = resolution === '2k' ? ['', 'fast'] : ['fast', ''];
    assert.deepEqual([first.provider, first.upstreamModelId, next.provider, next.upstreamModelId], ['mjapi', modes[0], 'mjapi', modes[1]], `${modelId} ${resolution}`);
    assert.equal(selectImageRoute(modelId, { resolution, excludeRouteIds:[first.id, next.id], failoverOnly:true }).provider, 'tuzi');
    assert.equal(selectImageRoute(modelId, { resolution, draft:true }).provider, 'tuzi');
  }
  delete process.env.MJAPI_API_KEY;
  assert.equal(selectImageRoute('midjourney-v8.2').provider, 'tuzi', 'without a key the next channel draws');
});

test('our own modes only trade places with each other, and a mode switched off stays off', () => {
  const order = resolution => { const ids = []; for (let route; (route = selectImageRoute('midjourney-v8.2', { resolution, excludeRouteIds:ids, failoverOnly:true }));) ids.push(route.id); return ids; };
  const relax = 'img-midjourney-v82-mjapi', fast = 'img-midjourney-v82-mjapi-fast', tuzi = 'img-midjourney-v82-tuzi';
  const place = (id, priority) => sql('UPDATE image_model_routes SET priority = ? WHERE id = ?').run(priority, id);
  place(tuzi, 2); place(fast, 3);
  assert.deepEqual(order('1k').slice(0, 3), [fast, tuzi, relax]);
  assert.deepEqual(order('2k').slice(0, 3), [relax, tuzi, fast]);
  sql('UPDATE image_model_routes SET admin_enabled = 0 WHERE id = ?').run(relax);
  assert.deepEqual(order('2k').slice(0, 2), [tuzi, fast]);
});

test('joining an existing database, our own account goes first and the other routes keep their order and switches', () => {
  withoutMjapi();
  updateImageRoute('img-midjourney-v82-tuzi-turbo', { adminEnabled:false });
  const before = Object.fromEntries(Object.keys(midjourneyOrder).map(modelId => [modelId, midjourneyRoutes(modelId)]));
  ensureDefaultImageRoutes();
  for (const [modelId, routes] of Object.entries(before)) assert.deepEqual(exceptMjapi(midjourneyRoutes(modelId)), routes);
  assert.deepEqual(midjourneyRoutes('midjourney-v8.2').slice(0, 2), ['mjapi', 'mjapi-fast']);
});

test('checking the key of our own account asks the gateway itself', async () => {
  const check = status => checkImageChannel('mjapi-image', { fetchImpl:async (url, { headers }) => {
    assert.equal(url, 'https://mjapi.guguai.xyz/relax/mj/task/key-check/fetch');
    assert.equal(headers.Authorization, 'Bearer mjapi-test');
    return { status, ok:false };
  } });
  assert.deepEqual([(await check(404)).ok, (await check(401)).ok, (await check(502)).ok], [true, false, false]);
});
