import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, imageRouteHealth, imageRouteTaskFields, imageRouteUsable, selectImageRoute, updateImageRoutePolicy, listImageRoutePolicies } from '../lib/image-routes.mjs';
import { createImageRouteHealth, imageChannelFailure, nextImageRoute, IMAGE_ROUTE_PAUSE_MS } from '../services/image-route-failover.mjs';
import { prepareGenerationRetry } from '../services/generation-retry.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';

const names = ['DUOMI_API_KEY', 'TTAPI_API_KEY', 'YK_API_KEY', 'WJ_IMAGE_KEY', 'TUZI_DEFAULT_API_KEY'];
const saved = names.map(name => [name, process.env[name]]);
after(() => { for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value; closeDatabase({ checkpoint:false }); });
const tuzi = { id:'img-midjourney-tuzi' };
const ttapi = { id:'img-midjourney-ttapi' };
beforeEach(() => {
  resetForTests();
  openDatabase({ file:':memory:' });
  for (const name of names) process.env[name] = 'test';
  ensureDefaultModelRoutes();
  ensureDefaultImageRoutes();
  imageRouteHealth.succeeded(tuzi.id);
  imageRouteHealth.succeeded(ttapi.id);
  imageRouteHealth.succeeded('img-midjourney-tuzi-turbo');
  imageRouteHealth.succeeded('img-midjourney-default');
});
const failure = (message, extra = {}) => Object.assign(new Error(message), { upstreamTerminal:true, ...extra });
const broken = () => failure('Execution error, system exception.');
const tired = task => ({ ...task, generationAttempts:[1, 2].map(attempt => ({ attempt, imageRouteId:task.imageRouteId })) });
const job = (resolution = '1k') => ({ id:'t', type:'image', modelId:'midjourney', midjourneyOptions:{ resolution }, createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute('midjourney')) });

// Tuzi's turbo mode (¥0.301) is left out: it is a rare last resort for V8.2 and Niji 8, where it only breaks even on standard pictures.
test('every Midjourney version keeps at least a 20% margin on its dearest channel', () => {
  const costYuan = { midjourney:{ '1k':0.5, '2k':0.503 }, 'midjourney-v8.2':{ '1k':0.202, '2k':0.202 }, 'midjourney-niji-8':{ '1k':0.051, '2k':0.051 } };
  for (const model of Object.values(MIDJOURNEY_MODELS)) for (const { resolution, credits } of model.prices) {
    const sale = credits / 10;
    assert.ok((sale - costYuan[model.id][resolution]) / sale >= 0.2, `${model.id} ${resolution}`);
  }
});

test('every version starts on Tuzi', () => {
  assert.equal(selectImageRoute('midjourney').provider, 'tuzi');
  assert.equal(selectImageRoute('midjourney-v8.2').provider, 'tuzi');
  assert.equal(selectImageRoute('midjourney-niji-8').provider, 'tuzi');
});

const fail = (task, error) => {
  const next = nextImageRoute(task, error, { selectImageRoute, routeUsable:imageRouteUsable });
  assert.equal(prepareGenerationRetry(task, error, undefined, { hasNextRoute:Boolean(next) }), true);
  if (next) { delete task.imageUpstreamModelId; Object.assign(task, imageRouteTaskFields(next)); }
  return task.imageUpstreamModelId || task.provider;
};

test('a job tries Tuzi twice, then TTAPI, Tuzi turbo and Duomi once each', () => {
  for (const error of [broken(), failure('something odd happened')]) {
    const task = job();
    assert.deepEqual([1, 2, 3, 4].map(() => fail(task, error)), ['tuzi', 'ttapi', 'turbo', 'duomi'], error.message);
    assert.deepEqual(task.generationAttempts.map(attempt => attempt.imageRouteId), [tuzi.id, tuzi.id, ttapi.id, 'img-midjourney-tuzi-turbo']);
    assert.equal(nextImageRoute(task, error, { selectImageRoute }), null);
    assert.equal(prepareGenerationRetry(task, error), false, 'Duomi gets the last attempt');
  }
});

const limited = () => Object.assign(new Error('400 Rate limit exceeded, please retry later (request id: a)'), { upstreamStatus:400 });

test('a rate-limited job gets two more tries on Tuzi relax before it moves on', () => {
  for (const error of [limited(), failure('queue full', { upstreamStatus:429 })]) {
    const task = job();
    assert.deepEqual([1, 2, 3, 4, 5].map(() => fail(task, error)), ['tuzi', 'tuzi', 'ttapi', 'turbo', 'duomi'], error.message);
    assert.equal(prepareGenerationRetry(task, error), false);
    assert.equal(imageRouteHealth.paused(tuzi.id), false);
  }
});

test('a description refused by the TTAPI word list goes back to Tuzi, but never on to Duomi', () => {
  const refused = Object.assign(new Error('400 banned prompt words：crotch'), { upstreamStatus:400 });
  const task = job();
  for (let index = 0; index < 3; index++) fail(task, limited());
  assert.equal(task.provider, 'ttapi');
  assert.equal(fail(task, refused), 'turbo');
  assert.equal(nextImageRoute(task, refused, { selectImageRoute }), null, 'a refusal by Tuzi itself is final');
  const noTurbo = job();
  Object.assign(noTurbo, { provider:'ttapi', imageRouteId:ttapi.id, generationAttempts:[{ imageRouteId:tuzi.id }, { imageRouteId:'img-midjourney-tuzi-turbo' }] });
  assert.equal(nextImageRoute(noTurbo, refused, { selectImageRoute }), null);
});

test('an unknown parameter is refused once and not sent again', () => {
  const error = Object.assign(new Error('400 Unrecognized parameter(s): `--zzzfoo` (request id: a)'), { upstreamStatus:400 });
  assert.equal(prepareGenerationRetry(job(), error), false);
});

test('timeouts, missing balance or access, and a paused channel move the job at once', () => {
  for (const error of [failure('timed out', { pollTimedOut:true }), failure('insufficient balance'), failure('denied', { upstreamStatus:401 })]) assert.equal(fail(job(), error), 'ttapi', error.message);
  const task = job();
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(tuzi.id);
  assert.equal(fail(task, broken()), 'ttapi');
});

test('refused content, bad parameters and unknown submissions stay on their channel', () => {
  for (const error of [failure('Banned prompt detected'), failure('[Invalid parameter] Unrecognized parameter(s): `--foo`'), failure('fetch failed', { submissionUncertain:true })]) {
    assert.equal(imageChannelFailure(error), '', error.message);
    assert.equal(nextImageRoute(tired(job()), error, { selectImageRoute }), null);
  }
  assert.equal(imageChannelFailure(failure('queue full', { upstreamStatus:499 })), 'busy');
  assert.equal(imageChannelFailure(failure('insufficient balance')), 'fault');
});

test('models without a backup rule and channels fixed by an administrator never switch', () => {
  const gpt = { type:'image', modelId:'gpt-image-2.6', ...imageRouteTaskFields(selectImageRoute('gpt-image-2.6')) };
  assert.equal(nextImageRoute(tired(gpt), broken(), { selectImageRoute }), null);
  const task = job();
  updateImageRoutePolicy('midjourney', tuzi.id, { expectedVersion:listImageRoutePolicies().find(item => item.modelId === 'midjourney').version });
  assert.equal(nextImageRoute(tired(task), broken(), { selectImageRoute }), null);
});

test('three failed jobs pause a channel, one trial follows, and a success restores it', () => {
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(tuzi.id);
  assert.equal(selectImageRoute('midjourney').provider, 'ttapi');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(ttapi.id);
  assert.equal(selectImageRoute('midjourney').upstreamModelId, 'turbo');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed('img-midjourney-tuzi-turbo');
  assert.equal(selectImageRoute('midjourney').provider, 'duomi');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed('img-midjourney-default');
  assert.equal(selectImageRoute('midjourney').provider, 'tuzi', 'with every channel paused, jobs still run');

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
