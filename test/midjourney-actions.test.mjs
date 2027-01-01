import test from 'node:test';
import assert from 'node:assert/strict';

import { createMidjourneyActionService, pannedAspectRatio, supportsActions } from '../services/midjourney-actions.mjs';
import { image4kJob, supports4k } from '../services/image-4k.mjs';
import { nextImageRoute } from '../services/image-route-failover.mjs';
import { midjourneyActionCredits, midjourneyActionLabel } from '../public/features/generation/midjourney-actions.js';

test('panning makes the chosen side half as long again', () => {
  assert.equal(pannedAspectRatio('3:4', 'down'), '1:2');
  assert.equal(pannedAspectRatio('3:4', 'left'), '9:8');
  assert.equal(pannedAspectRatio('1:2', 'right'), '3:4');
  assert.equal(pannedAspectRatio('1:1', 'up'), '2:3');
  assert.equal(pannedAspectRatio('', 'up'), '');
});

test('every version qualifies, drafts and backup channels never do', () => {
  const done = { upscalable:true };
  for (const modelId of ['midjourney', 'midjourney-v8.2', 'midjourney-niji-8']) assert.equal(supportsActions({ modelId, prompt:'a cat' }, done), true);
  assert.equal(supportsActions({ modelId:'midjourney', prompt:'a cat --draft' }, done), false);
  assert.equal(supportsActions({ modelId:'midjourney', prompt:'a cat', midjourneyOptions:{ draft:true } }, done), false);
  assert.equal(supportsActions({ modelId:'midjourney', prompt:'a cat' }, {}), false);
});

test('a failed variation never moves to a channel that does not have the picture', () => {
  const error = Object.assign(new Error('Rate limit exceeded'), { provider:'tuzi', upstreamStatus:400 });
  const task = { type:'image', modelId:'midjourney', imageRouteId:'a', provider:'tuzi', generationAttempts:[{ imageRouteId:'a' }, { imageRouteId:'a' }] };
  const options = { selectImageRoute:() => ({ id:'b', provider:'tuzi' }), routeUsable:() => false };
  assert.equal(nextImageRoute(task, error, options)?.id, 'b');
  assert.equal(nextImageRoute({ ...task, midjourneyAction:{ kind:'vary' } }, error, options), null);
});

test('labels and prices shown match what is made and charged', () => {
  const prices = [{ modelId:'midjourney', quality:'标准', credits:5 }, { modelId:'midjourney', quality:'2K', credits:8 }];
  const large = { modelId:'midjourney', midjourneyOptions:{ resolution:'2k' } };
  assert.equal(midjourneyActionCredits(prices, large, 'vary'), 8);
  assert.equal(midjourneyActionCredits(prices, large, 'pan'), 5);
  assert.equal(midjourneyActionCredits([], large, 'pan'), null);
  assert.deepEqual([{ kind:'vary' }, { kind:'pan', direction:'down' }].map(midjourneyActionLabel), ['变体', '向下平移']);
});

function harness(source, { available = true } = {}) {
  const saved = new Map([[source.id, source]]), charges = [], queued = [];
  const service = createMidjourneyActionService({
    findGeneration:(user, id) => saved.get(id) || null, saveGeneration:(user, task) => saved.set(task.id, task),
    enqueueGenerationJob:job => queued.push(job.generationId),
    chargeGenerationBatchMicro:async (user, items) => { for (const item of items) { charges.push(item.costMicro); item.metadata.onCharged(); } return { balance:50 }; },
    walletOf:() => ({ balance:50 }), currentPricing:() => ({ version:1 }),
    pricingSnapshot:pricing => ({ version:1, total:pricing.imagePerRequestMicro / 1e6, totalMicro:pricing.imagePerRequestMicro }),
    creditsToMicro:value => value * 1e6, modelPrice:(pricing, id, quality, fallback) => fallback,
    discountedSnapshot:value => value, discountEntryFields:() => ({}), modelDiscountBp:() => 0,
    publicGeneration:task => task, safeId:String, available:() => available,
  });
  const create = input => service.create({ user:{ id:'u' }, scope:{}, sourceGenerationId:source.id, requestId:'request-one', ...input });
  return { service, create, charges, queued };
}
const picture = { id:'src', type:'image', status:'completed', modelId:'midjourney', prompt:'a cat', size:'3:4', midjourneyOptions:{ aspectRatio:'3:4', resolution:'2k', version:'9' }, midjourney4kSource:{ taskId:'t1', index:2, route:{ imageRouteId:'r1' } } };

test('a 2K picture keeps its size in a variation and is charged as standard when extended', async () => {
  const { create, charges, queued } = harness({ ...picture });
  const vary = await create({ kind:'vary' });
  const pan = await create({ kind:'pan', direction:'down', requestId:'request-two' });
  assert.deepEqual(charges, [8e6, 0, 0, 0, 7e6, 0, 0, 0]);
  assert.deepEqual(queued, [vary.tasks[0].id, pan.tasks[0].id], 'only the lead record of a group runs');
  assert.deepEqual([vary, pan].map(({ tasks:[task] }) => [task.size, task.midjourneyOptions.resolution, task.imageRouteId]), [['3:4', '2k', 'r1'], ['1:2', '1k', 'r1']]);
  assert.deepEqual(vary.tasks[0].midjourneyAction, { kind:'vary', sourceGenerationId:'src', sourceTaskId:'t1', index:2 });
});

test('a repeated request is charged once and cannot be reused for something else', async () => {
  const { create, charges } = harness({ ...picture });
  const first = await create({ kind:'vary' });
  const again = await create({ kind:'vary' });
  assert.deepEqual([again.existing, again.tasks[0].id, charges.length], [true, first.tasks[0].id, 4]);
  await assert.rejects(create({ kind:'pan', direction:'up' }), { code:'IDEMPOTENCY_KEY_REUSED' });
});

test('requests that cannot work are refused before charging', async () => {
  for (const [source, options, input, statusCode] of [
    [{ ...picture, midjourney4kSource:undefined }, {}, { kind:'vary' }, 409],
    [{ ...picture, midjourney4kGone:true }, {}, { kind:'vary' }, 409],
    [picture, { available:false }, { kind:'vary' }, 409],
    [picture, {}, { kind:'pan' }, 400],
    [picture, {}, { kind:'zoom' }, 400],
    [picture, {}, { kind:'vary', maxCostMicro:1 }, 409],
    [picture, {}, { kind:'vary', requestId:'' }, 400],
  ]) {
    const { create, charges } = harness({ ...source }, options);
    await assert.rejects(create(input), { statusCode });
    assert.equal(charges.length, 0);
  }
});

test('4K is only offered where it is reached: Apilio just doubles a picture', () => {
  const task = { modelId:'midjourney-v8.2', prompt:'a cat', midjourneyOptions:{ resolution:'1k' } };
  assert.equal(supports4k({ ...task, imageRouteAdapter:'tuzi-image' }, { upscalable:true }), true);
  assert.equal(supports4k({ ...task, imageRouteAdapter:'apilio-image' }, { upscalable:true }), false);
  assert.equal(supportsActions({ ...task, imageRouteAdapter:'apilio-image' }, { upscalable:true }), true);
  assert.equal(image4kJob({ provider:'apilio', providerTaskId:'t' }).route.provider, 'apilio', 'a later variation goes back to the same channel');
});

test('pictures our own account cannot extend can still be varied, and panning is refused before any charge', async () => {
  const drawn = (modelId, route, resolution = '1k') => ({ ...picture, modelId, midjourneyOptions:{ ...picture.midjourneyOptions, resolution }, midjourney4kSource:{ ...picture.midjourney4kSource, route:{ ...picture.midjourney4kSource.route, ...route } } });
  const own = { imageRouteAdapter:'mjapi-image' }, asV82 = { ...own, imageUpstreamModelId:'v8.2-relax' };
  const { service, create, charges } = harness(drawn('midjourney', own));
  await assert.rejects(create({ kind:'pan', direction:'up' }), { code:'ACTION_NOT_SUPPORTED' });
  assert.equal(charges.length, 0);
  assert.equal((await create({ kind:'vary' })).tasks.length, 4);
  const both = (modelId, route) => ['1k', '2k'].map(resolution => service.pannable(drawn(modelId, route, resolution)));
  assert.deepEqual(both('midjourney', { ...own, imageUpstreamModelId:'fast' }), [false, false]);
  assert.deepEqual(both('midjourney', asV82), [true, false]);
  assert.deepEqual(both('midjourney-v8.2', own), [true, false]);
  assert.deepEqual(both('midjourney-niji-8', own), [true, false]);
  assert.deepEqual(both('midjourney', { imageRouteAdapter:'tuzi-image' }), [true, true]);
});
