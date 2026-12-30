import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { canUpscaleTo4k, image4kCredits, image4kResultOf } from '../public/features/generation/image-4k.js';
import { createImage4kService, image4kJob, image4kNeedsDrawingRoute, useDrawingRoute } from '../services/image-4k.mjs';
import { imageRouteTaskFields, relaxRouteFor4k, updateImageRoute, imageRoute, ensureDefaultImageRoutes } from '../lib/image-routes.mjs';
import { generationRetryAllowed, prepareGenerationRetry } from '../services/generation-retry.mjs';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { insertUser, saveAssetRecord } from '../lib/store.mjs';
import { __test } from '../server.mjs';

test('the 4K button follows the server and finds the 4K picture already made', () => {
  const picture = { id:'a', type:'image', status:'completed', modelId:'midjourney' };
  assert.equal(canUpscaleTo4k({ ...picture, canUpscale4k:true }), true);
  assert.equal(canUpscaleTo4k(picture), false, 'a Midjourney picture alone is not enough');
  assert.equal(canUpscaleTo4k({ ...picture, canUpscale4k:true, status:'running' }), false);
  const copy = (id, status) => ({ id, status, modelId:'midjourney-4k', image4k:{ sourceGenerationId:'a' } });
  assert.equal(image4kResultOf([copy('x', 'failed'), copy('y', 'completed')], 'a').id, 'y');
  assert.equal(image4kResultOf([copy('x', 'failed')], 'a'), null);
  assert.equal(image4kCredits([{ modelId:'midjourney-4k', credits:3 }]), 3);
  assert.equal(image4kCredits([]), 2);
});

function service(overrides = {}) {
  const tasks = new Map(), charges = [], queued = [];
  const source = { id:'src', type:'image', status:'completed', modelId:'midjourney', prompt:'a cat', size:'1:1', midjourney4kSource:{ taskId:'job', index:1, route:{ imageRouteId:'r', imageRouteAdapter:'tuzi-image' } } };
  tasks.set('src', source);
  const api = createImage4kService({
    findGeneration:(_user, id) => tasks.get(id) || null, saveGeneration:(_user, task) => tasks.set(task.id, task),
    findAsset:(_user, id) => ({ id, remoteStatus:id === 'gone' ? 'expired' : 'ready' }), enqueueGenerationJob:job => queued.push(job.generationId),
    chargeGenerationMicro:async (_user, id, micro, { onCharged }) => { if (!charges.some(item => item[0] === id)) { charges.push([id, micro]); onCharged(); } return { balance:8 }; },
    walletOf:() => ({ balance:9 }), currentPricing:() => ({}), pricingSnapshot:pricing => ({ version:'v', total:pricing.imagePerRequestMicro / 1e6, totalMicro:pricing.imagePerRequestMicro }),
    creditsToMicro:value => value * 1e6, modelPrice:(_pricing, _model, _quality, fallback) => fallback, discountedSnapshot:value => value, discountEntryFields:() => ({}), modelDiscountBp:() => 0,
    publicGeneration:task => task, safeId:value => String(value), available:() => true, ...overrides,
  });
  const create = (extra = {}) => api.create({ user:{ id:'u' }, scope:{ deviceId:'d', workspaceId:'w' }, sourceGenerationId:'src', ...extra });
  return { api, create, tasks, charges, queued, source };
}

test('one picture gets one 4K copy; a failed, deleted or lost one can be made again', async () => {
  const { create, tasks, charges, queued } = service();
  const first = await create();
  assert.deepEqual([first.task.id, first.existing, first.task.creditCost, first.task.quality, first.task.imageRouteId], ['src-4k', false, 2, '4k', 'r']);
  assert.deepEqual(first.task.image4k, { sourceGenerationId:'src', sourceTaskId:'job', index:1 });
  assert.equal((await create()).existing, true);
  Object.assign(tasks.get('src-4k'), { status:'completed', assetId:'saved' });
  assert.equal((await create()).existing, true);
  tasks.get('src-4k').assetId = 'gone';
  assert.equal((await create()).task.id, 'src-4k-2');
  tasks.get('src-4k-2').status = 'failed';
  assert.equal((await create()).task.id, 'src-4k-3');
  tasks.get('src-4k-3').userDeleted = true;
  assert.equal((await create()).task.id, 'src-4k-4');
  assert.deepEqual(charges.map(item => item[0]), ['src-4k', 'src-4k-2', 'src-4k-3', 'src-4k-4']);
  assert.deepEqual(queued, charges.map(item => item[0]));
});

test('4K is refused before charging when it cannot work', async () => {
  const off = service({ available:() => false });
  assert.equal(off.api.eligible(off.source), false);
  await assert.rejects(off.create(), error => error.statusCode === 503);
  const { api, create, tasks, charges, source } = service();
  await assert.rejects(create({ maxCostMicro:1 }), error => error.code === 'AGENT_BUDGET_EXCEEDED');
  await assert.rejects(create({ sourceGenerationId:'nope' }), error => error.statusCode === 404);
  api.markSourceGone('u', { modelId:'midjourney-4k', image4k:{ sourceGenerationId:'src' } });
  assert.equal(api.eligible(tasks.get('src')), false);
  await assert.rejects(create(), error => error.code === 'UPSCALE_NOT_SUPPORTED');
  delete source.midjourney4kGone; delete source.midjourney4kSource;
  await assert.rejects(create(), error => error.code === 'UPSCALE_NOT_SUPPORTED');
  assert.deepEqual(charges, []);
});

test('large pictures made here are accepted as references and uploads up to 20 MB are too', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'image-4k-ref-'));
  resetForTests();
  openDatabase({ file:path.join(dir, 'studio.db') });
  t.after(() => { closeDatabase(); rmSync(dir, { recursive:true, force:true }); });
  const createdAt = new Date().toISOString();
  insertUser({ id:'u', username:'ref_user', role:'user', status:'active', passwordHash:'x', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt, updatedAt:createdAt });
  const MB = 1024 * 1024;
  const asset = (id, extra) => ({ id, ownerId:'u', kind:'image', name:id, size:35 * MB, mimeType:'image/png', createdAt, updatedAt:createdAt, ...extra });
  const made = asset('made', { sourceGenerationId:'g', sha256:'a'.repeat(64) });
  const returned = asset('returned', { source:'upload', sha256:'a'.repeat(64) });
  const upload = asset('upload', { source:'upload', sha256:'b'.repeat(64) });
  for (const item of [made, returned, upload]) await saveAssetRecord('u', item);
  const validate = (ids, options) => __test.validateReferenceAssets('u', ids, null, { requireReadable:false, ...options });
  assert.deepEqual(await validate(['made', 'returned']), ['made', 'returned']);
  await saveAssetRecord('u', asset('phone', { source:'upload', size:15 * MB, sha256:'c'.repeat(64) }));
  assert.deepEqual(await validate(['phone']), ['phone']);
  await assert.rejects(validate(['upload']), /超过 20 MB/);
});

test('a picture drawn in turbo mode is enlarged in the same mode', () => {
  const task = { providerTaskId:'job', imageRouteId:'r', imageRouteAdapter:'tuzi-image' };
  assert.equal(image4kJob({ ...task, imageUpstreamModelId:'turbo' }).route.imageUpstreamModelId, 'turbo');
  assert.equal('imageUpstreamModelId' in image4kJob(task).route, false);
});

test('the 4K copy of a turbo picture starts in relax mode, unless relax is off', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'image-4k-route-'));
  resetForTests();
  openDatabase({ file:path.join(dir, 'studio.db') });
  t.after(() => { closeDatabase(); rmSync(dir, { recursive:true, force:true }); });
  ensureDefaultImageRoutes();
  const env = { TUZI_DEFAULT_API_KEY:'key' };
  const drawn = id => imageRouteTaskFields(imageRoute(id, { env }));
  for (const [modelId, relax] of [['midjourney', 'img-midjourney-tuzi'], ['midjourney-v8.2', 'img-midjourney-v82-tuzi']]) {
    assert.equal(relaxRouteFor4k(modelId, drawn(`${relax}-turbo`), { env })?.id, relax);
    assert.equal(relaxRouteFor4k(modelId, drawn(relax), { env }), null);
    assert.equal(relaxRouteFor4k(modelId, drawn(`${relax}-fast`), { env }), null);
  }
  assert.equal(relaxRouteFor4k('midjourney', { ...drawn('img-midjourney-tuzi-turbo'), imageRouteCredentialId:'other' }, { env }), null, 'another key cannot reach the picture');
  updateImageRoute('img-midjourney-tuzi', { adminEnabled:false });
  assert.equal(relaxRouteFor4k('midjourney', drawn('img-midjourney-tuzi-turbo'), { env }), null);
});

test('a 4K copy refused in relax mode goes back to the channel that drew the picture', async () => {
  const relax = { provider:'tuzi', imageRouteId:'relax', imageRouteAdapter:'tuzi-image' };
  const turbo = { ...relax, imageRouteId:'turbo', imageUpstreamModelId:'turbo' };
  const make = async () => {
    const { create, source } = service({ firstRoute:() => relax });
    source.midjourney4kSource.route = turbo;
    const { task } = await create();
    assert.deepEqual([task.imageRouteId, task.imageUpstreamModelId, task.image4k.drawnRoute], ['relax', undefined, turbo]);
    task.image4k.pickedTaskId = 'picked';
    return task;
  };
  const busy = () => Object.assign(new Error('400 Rate limit exceeded, please retry later'), { upstreamStatus:400 });
  const fail = (task, error) => {
    const move = image4kNeedsDrawingRoute(task, error);
    assert.equal(prepareGenerationRetry(task, error, new Date().toISOString(), { hasNextRoute:move }), true);
    if (move) useDrawingRoute(task);
    return task.imageRouteId;
  };
  const task = await make();
  assert.equal(fail(task, busy()), 'relax');
  assert.equal(task.image4k.pickedTaskId, 'picked', 'the second try keeps the picked picture');
  assert.equal(fail(task, busy()), 'turbo');
  assert.equal(task.imageUpstreamModelId, 'turbo');
  assert.deepEqual(task.image4k, { sourceGenerationId:'src', sourceTaskId:'job', index:1 });
  assert.equal(fail(task, busy()), 'turbo');
  assert.equal(generationRetryAllowed(task, busy()), false, 'the usual number of retries still ends it');
  for (const extra of [{ upscaleGone:true }, { pollTimedOut:true }, { upstreamStatus:402 }]) assert.equal(image4kNeedsDrawingRoute(await make(), Object.assign(busy(), extra)), true);
  assert.equal(image4kNeedsDrawingRoute(await make(), Object.assign(busy(), { upscaleGone:true, submissionUncertain:true })), false);
});
