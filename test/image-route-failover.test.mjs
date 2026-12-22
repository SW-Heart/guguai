import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { createImageRoute, ensureDefaultImageRoutes, imageRouteHealth, imageRouteTaskFields, selectImageRoute, updateImageRoutePolicy, listImageRoutePolicies } from '../lib/image-routes.mjs';
import { createImageRouteHealth, imageChannelFailure, nextImageRoute, IMAGE_ROUTE_PAUSE_MS } from '../services/image-route-failover.mjs';
import { prepareGenerationRetry } from '../services/generation-retry.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';

const names = ['DUOMI_API_KEY', 'TTAPI_API_KEY', 'YK_API_KEY', 'WJ_IMAGE_KEY'];
const saved = names.map(name => [name, process.env[name]]);
after(() => { for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value; closeDatabase({ checkpoint:false }); });
let ttapi;
beforeEach(() => {
  resetForTests();
  openDatabase({ file:':memory:' });
  for (const name of names) process.env[name] = 'test';
  ensureDefaultModelRoutes();
  ensureDefaultImageRoutes();
  ttapi = createImageRoute({ modelId:'midjourney', credentialId:'ttapi-image', upstreamModelId:'', priority:1 }, {});
  imageRouteHealth.succeeded(ttapi.id);
  imageRouteHealth.succeeded('img-midjourney-default');
});
const failure = (message, extra = {}) => Object.assign(new Error(message), { upstreamTerminal:true, ...extra });
const broken = () => failure('Execution error, system exception.');
const job = (resolution = '1k') => ({ id:'t', type:'image', modelId:'midjourney', midjourneyOptions:{ resolution }, createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute('midjourney', { resolution })) });

test('every Midjourney version keeps at least a 20% margin on its dearest channel', () => {
  const costYuan = { midjourney:{ '1k':0.5, '2k':0.503 }, 'midjourney-v8.2':{ '1k':0.202, '2k':0.202 } };
  for (const model of Object.values(MIDJOURNEY_MODELS)) for (const { resolution, credits } of model.prices) {
    const sale = credits / 10;
    assert.ok((sale - costYuan[model.id][resolution]) / sale >= 0.2, `${model.id} ${resolution}`);
  }
});

test('V9 standard follows the console priorities while 2K starts on Duomi', () => {
  assert.equal(selectImageRoute('midjourney', { resolution:'1k' }).provider, 'ttapi');
  assert.equal(selectImageRoute('midjourney', { resolution:'2k' }).provider, 'duomi');
  assert.equal(selectImageRoute('midjourney-v8.2', { resolution:'2k' }).provider, 'ttapi');
});

test('a channel failure moves the job to the other channel once, and the retry keeps the record', () => {
  const task = job();
  const next = nextImageRoute(task, broken(), { selectImageRoute });
  assert.equal(next.provider, 'duomi');
  assert.equal(prepareGenerationRetry(task, broken()), true);
  assert.equal(task.generationAttempts[0].imageRouteId, ttapi.id);
  Object.assign(task, imageRouteTaskFields(next));
  assert.equal(nextImageRoute(task, broken(), { selectImageRoute }), null, 'both channels have had their turn');
  assert.equal(nextImageRoute(job('2k'), broken(), { selectImageRoute }).provider, 'ttapi');
});

test('refused content, bad parameters and unknown submissions stay on their channel', () => {
  for (const error of [failure('Banned prompt detected'), failure('[Invalid parameter] Unrecognized parameter(s): `--foo`'), failure('fetch failed', { submissionUncertain:true })]) {
    assert.equal(imageChannelFailure(error), '', error.message);
    assert.equal(nextImageRoute(job(), error, { selectImageRoute }), null);
  }
  assert.equal(imageChannelFailure(failure('queue full', { upstreamStatus:499 })), 'busy');
  assert.equal(imageChannelFailure(failure('insufficient balance')), 'fault');
});

test('models without a backup rule and channels fixed by an administrator never switch', () => {
  const gpt = { type:'image', modelId:'gpt-image-2.6', ...imageRouteTaskFields(selectImageRoute('gpt-image-2.6')) };
  assert.equal(nextImageRoute(gpt, broken(), { selectImageRoute }), null);
  const task = job();
  updateImageRoutePolicy('midjourney', ttapi.id, { expectedVersion:listImageRoutePolicies().find(item => item.modelId === 'midjourney').version });
  assert.equal(nextImageRoute(task, broken(), { selectImageRoute }), null);
});

test('three failed jobs pause a channel, one trial follows, and a success restores it', () => {
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(ttapi.id);
  assert.equal(selectImageRoute('midjourney', { resolution:'1k' }).provider, 'duomi');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed('img-midjourney-default');
  assert.equal(selectImageRoute('midjourney', { resolution:'1k' }).provider, 'ttapi', 'with every channel paused, jobs still run');

  let at = 0;
  const health = createImageRouteHealth({ nowMs:() => at });
  health.failed('a'); health.failed('a'); assert.equal(health.paused('a'), false);
  assert.equal(health.pausedUntil('a'), '');
  health.failed('a'); assert.equal(health.paused('a'), true);
  assert.equal(health.pausedUntil('a'), new Date(IMAGE_ROUTE_PAUSE_MS).toISOString());
  at = IMAGE_ROUTE_PAUSE_MS; assert.equal(health.paused('a'), false);
  health.claim('a'); assert.equal(health.paused('a'), true, 'only one trial job at a time');
  health.succeeded('a'); assert.equal(health.paused('a'), false);
  health.claim('a'); assert.equal(health.paused('a'), false);
});
