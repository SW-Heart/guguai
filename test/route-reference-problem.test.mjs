import test from 'node:test';
import assert from 'node:assert/strict';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { createModelRoute, ensureDefaultModelRoutes, modelRouteReferenceProblem, selectModelRoute } from '../lib/model-routes.mjs';
import { createGenerationRouteHandler } from '../server/routes/generations.mjs';

const MODEL = 'seedance-2.0-fast-value';
const job = { logicalModelId:MODEL, quality:'720p', duration:10, aspectRatio:'16:9', generationType:'REFERENCE' };
const problem = (referenceCounts, extra = {}) => modelRouteReferenceProblem({ ...job, ...extra, referenceCounts });

async function withRoutes(run) {
  const saved = { DIW_KEY:process.env.DIW_KEY, YK_API_KEY:process.env.YK_API_KEY };
  Object.assign(process.env, { DIW_KEY:'test-key', YK_API_KEY:'test-key' });
  resetForTests();
  openDatabase({ file:':memory:' });
  ensureDefaultModelRoutes();
  sql('UPDATE model_routes SET admin_enabled=0 WHERE logical_model_id=:id').run({ id:MODEL });
  const add = (quality, limits, extra = {}) => {
    const route = createModelRoute({ logicalModelId:MODEL, quality, credentialId:'yk-main', upstreamModelId:`m-${quality}-${Object.entries(limits).flat().join("-")}`, priority:1,
      salePriceYuan:0.5, costYuan:0.25, durations:[5, 10], billingUnit:'second', aspectRatios:['16:9', '9:16'], referenceLimits:{ image:9, video:0, audio:0, ...limits }, ...extra });
    sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({ id:route.id });
    return route;
  };
  try { await run(add); }
  finally {
    closeDatabase({ checkpoint:false });
    resetForTests();
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

test('a resolution without audio or video references says so and names one that has them', () => withRoutes(add => {
  add('720p', {});
  add('480p', { audio:3 });
  assert.equal(selectModelRoute({ ...job, referenceCounts:{ image:1, audio:1 } }), null);
  assert.equal(problem({ image:1, audio:1 }), '720p 不支持参考音频，请改用 480p 或移除参考音频');
  assert.equal(problem({ image:1, video:1 }), '720p 不支持参考视频，请移除参考视频');
  assert.equal(problem({ image:1, video:1, audio:1 }), '720p 不支持参考视频和参考音频，请移除这些素材');
  assert.equal(problem({ image:1 }), '', 'a job that can run has no problem');
}));

test('too many references name the limit of the chosen resolution', () => withRoutes(add => {
  add('720p', { audio:2, video:1 });
  add('480p', { audio:3, video:3 });
  assert.equal(problem({ image:1, audio:3 }), '720p 最多添加 2 个参考音频，请减少数量或改用 480p');
  assert.equal(problem({ image:10 }), '720p 最多添加 9 张参考图片，请减少数量');
  assert.equal(problem({ image:1, audio:3, video:3 }), '720p 无法使用这么多参考视频和参考音频，请减少数量或改用 480p');
}));

test('a limit that only applies to the chosen length is not blamed on the resolution', () => withRoutes(add => {
  add('720p', {}, { durations:[10] });
  add('720p', { audio:3 }, { durations:[5], priority:2 });
  assert.equal(problem({ image:1, audio:1 }), '720p 在当前时长和画幅下不支持参考音频，请移除参考音频');
}));

test('audio that needs a picture asks for one', () => withRoutes(add => {
  const route = add('720p', { audio:3 });
  const withFlag = { ratios:['16:9'], image:9, video:0, audio:3, audioRequiresImage:true };
  sql('UPDATE model_routes SET capabilities_json=:value WHERE id=:id').run({ id:route.id, value:JSON.stringify(withFlag) });
  assert.equal(problem({ audio:1 }), '使用参考音频时，请同时添加参考图片');
}));

test('a fitting channel that is only paused, or another cause, still reads as unavailable', () => withRoutes(add => {
  add('720p', {});
  const paused = add('720p', { audio:3 }, { priority:2 });
  sql("UPDATE model_routes SET admin_enabled=0, auto_disabled_at='2026-12-25T00:00:00.000Z', auto_retry_at='2999-01-01T00:00:00.000Z' WHERE id=:id").run({ id:paused.id });
  assert.equal(problem({ image:1, audio:1 }), '');
  assert.equal(problem({ image:1 }, { duration:8 }), '');
}));

test('both the price check and the submission return the reason before charging', () => withRoutes(async add => {
  add('720p', {});
  add('480p', { audio:3 });
  const refuse = name => () => assert.fail(`${name} must not run`);
  const counts = { image:1, video:0, audio:1 };
  const handler = createGenerationRouteHandler({
    bodyJson:async () => ({ type:'video', modelId:MODEL, prompt:'描述', requestId:'request-abcdef12', referenceCounts:counts }),
    sendJson:(res, status, body) => Object.assign(res, { statusCode:status, body }),
    requireUser:() => ({ id:'u' }), requireDesktopWorkspaceScope:() => ({ deviceId:'device-1', workspaceId:'workspace-1' }),
    safeId:value => String(value || ''), findGeneration:() => null, findGenerationRequest:() => null, generationRequestFingerprint:() => 'f',
    charLength:value => Array.from(value).length, isModelEnabled:() => true, r2ReferenceConfigured:true, normalizeQuoteReferenceCounts:value => value,
    validateVideoRequest:() => ({ provider:'route', modelId:MODEL, quality:'720p', duration:10, aspectRatio:'16:9', generationType:'REFERENCE', referenceLimits:{} }),
    validateReferenceAssets:async () => [], referenceAssetCounts:() => counts, assertReferenceCountsWithinLimits:() => {},
    selectModelRoute, modelRouteReferenceProblem,
    chargeGenerationMicro:refuse('charge'), saveGeneration:refuse('save'), enqueueGenerationJob:refuse('enqueue'),
    fixedModels:{}, imageSizes:new Set(), imageModelIds:new Set(), tuziImageSizes:new Set(), tuziImageTiers:new Set(), videoModelIds:{}, legacyVideoModelIds:{},
    runtimeMetrics:{}, activeGenerations:new Set(), ensureUserDirs:async () => {}, randomId:() => 'id', now:() => '2026-12-25T00:00:00.000Z',
  });
  for (const path of ['/api/model-quote', '/api/generations']) {
    const res = {};
    await handler({ method:'POST', headers:{} }, res, new URL(`http://localhost${path}`));
    assert.deepEqual([res.statusCode, res.body.error], [400, '720p 不支持参考音频，请改用 480p 或移除参考音频'], path);
  }
}));
