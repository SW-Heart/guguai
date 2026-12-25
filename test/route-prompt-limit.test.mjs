import test from 'node:test';
import assert from 'node:assert/strict';

import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { generationFailureCode } from '../lib/generation-failure-code.mjs';
import { routeAvailabilityFailure } from '../lib/model-route-health.mjs';
import { createModelRoute, ensureDefaultModelRoutes, listSwitchableModelRoutes, modelRouteCharge, modelRoutePromptLimit, publicRoutePriceVersion, selectAndClaimModelRoute, selectModelRoute, updateRoutePolicy } from '../lib/model-routes.mjs';
import { repairGenerationPrompt } from '../services/generation-prompt-repair.mjs';
import { createGenerationRouteHandler } from '../server/routes/generations.mjs';
import { prepareGenerationRetry, refreshGenerationRetryRoute } from '../services/generation-retry.mjs';

const refusal = '400 提示词含素材引用最多5000字，引用必须对应已提供的素材；未受理任务、未冻结积分';
const request = { logicalModelId:'kling-4.5', quality:'480p', duration:15, aspectRatio:'16:9', generationType:'TEXT', referenceCounts:{} };

async function withRoutes(run) {
  const saved = { DIW_KEY:process.env.DIW_KEY, YK_API_KEY:process.env.YK_API_KEY };
  Object.assign(process.env, { DIW_KEY:'test-key', YK_API_KEY:'test-key' });
  resetForTests();
  openDatabase({ file:':memory:' });
  ensureDefaultModelRoutes();
  const add = (credentialId, upstreamModelId, priority, salePriceYuan, extra = {}) => createModelRoute({
    logicalModelId:request.logicalModelId, quality:request.quality, credentialId, upstreamModelId, priority, salePriceYuan, costYuan:0.25, durations:[5, 10, 15], billingUnit:'second', ...extra,
  });
  try { await run(add); }
  finally {
    closeDatabase({ checkpoint:false });
    resetForTests();
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

test('a description too long for YK Kling 4.5 starts on the next channel at the quoted price', () => withRoutes(add => {
  const yk = add('yk-main', 'yk-kling45-frames-sec', 1, 0.35);
  assert.equal(selectModelRoute({ ...request, promptLength:7488 }), null, 'no other channel takes it');
  assert.equal(modelRoutePromptLimit(request), 5000);

  const diw = add('diw-main', 'pd-kling-4-5-preview', 2, 0.5);
  assert.equal(modelRoutePromptLimit(request), Infinity);
  const quoted = selectModelRoute(request);
  assert.equal(quoted.id, yk.id);
  for (const promptLength of [1, 5000]) assert.equal(selectAndClaimModelRoute({ ...request, promptLength }).id, yk.id);
  const chosen = selectAndClaimModelRoute({ ...request, promptLength:5001 });
  assert.equal(chosen.id, diw.id);
  assert.equal(publicRoutePriceVersion(chosen), publicRoutePriceVersion(quoted), 'the quote shown before submitting still holds');
  assert.equal(modelRouteCharge(chosen, 15).totalMicro, modelRouteCharge(quoted, 15).totalMicro);

  updateRoutePolicy(request.logicalModelId, request.quality, yk.id, { strategy:'balanced' });
  for (let index = 0; index < 3; index++) {
    const balanced = selectAndClaimModelRoute({ ...request, promptLength:7488 });
    assert.deepEqual([balanced.id, publicRoutePriceVersion(balanced)], [diw.id, publicRoutePriceVersion(quoted)]);
  }
  assert.deepEqual(listSwitchableModelRoutes({ ...request, excludeRouteId:diw.id, promptLength:7488 }), []);
  assert.deepEqual(listSwitchableModelRoutes({ ...request, excludeRouteId:diw.id, promptLength:5000 }).map(route => route.id), [yk.id]);
}));

test('the quoted price also holds when the next channel is billed per video', () => withRoutes(add => {
  add('yk-main', 'yk-kling45-frames-sec', 1, 0.35);
  const flat = add('diw-main', 'flat-kling', 2, 9, { billingUnit:'request', costYuan:4 });
  const chosen = selectModelRoute({ ...request, promptLength:7488 });
  assert.equal(chosen.id, flat.id);
  const charge = modelRouteCharge(chosen, 15);
  assert.deepEqual([charge.billingUnit, charge.quantity, charge.salePriceYuan, charge.costYuan], ['second', 15, 5.25, 4]);
}));

test('a refusal for length is recognised by the actual length', () => {
  const code = (error, prompt) => generationFailureCode({ error, prompt });
  assert.equal(code(refusal, '字'.repeat(5001)), 'PROMPT_TOO_LONG');
  assert.equal(code(refusal, '字'.repeat(200)), 'INVALID_REQUEST', 'the same message also covers references that do not match');
  assert.equal(code('400 提示词最多 12000 个字符', '字'.repeat(13000)), 'PROMPT_TOO_LONG');
  assert.equal(code('Prompt length exceeds the maximum allowed length of 4096'), 'PROMPT_TOO_LONG');
  assert.equal(code('Prompts must be 4096 or fewer in length.', 'a'.repeat(4990)), 'PROMPT_TOO_LONG');
  assert.equal(code('Prompts must be 4096 or fewer in length.', 'a'.repeat(4050)), 'PROMPT_TOO_LONG', 'added links and parameters count as well');
  assert.equal(code('400 提示词包含违规内容'), 'CONTENT_REJECTED');
  assert.ok(!routeAvailabilityFailure(Object.assign(new Error(refusal), { routeAttempt:true, upstreamStatus:400 })), 'a long description says nothing about the channel');
});

test('a channel that refuses the length is left at once, without rewording', () => withRoutes(async add => {
  // This model has no known limit, so only the refusal reveals it.
  const first = add('yk-main', 'yk-new-model', 1, 0.35);
  const next = add('diw-main', 'pd-kling-4-5-preview', 2, 0.5);
  const make = prompt => ({ id:'t', type:'video', modelId:'kling-4.5', videoModelId:'kling-4.5', prompt, quality:'480p', duration:15, aspectRatio:'16:9', generationType:'TEXT', routeId:first.id, routeVersion:first.version, routePriority:1, createdAt:new Date().toISOString() });
  const error = Object.assign(new Error(refusal), { upstreamStatus:400, upstreamTerminal:true });
  const long = make('字'.repeat(7488));
  assert.equal(await repairGenerationPrompt(long, error, { callLlm:() => assert.fail('no rewording'), save:() => assert.fail('nothing to save') }), false);
  assert.equal(prepareGenerationRetry(long, error), true);
  assert.equal(refreshGenerationRetryRoute(long, { selectModelRoute }).id, next.id);

  const short = make('短描述');
  prepareGenerationRetry(short, error);
  assert.equal(refreshGenerationRetryRoute(short, { selectModelRoute }).id, first.id, 'other refusals keep their one retry');
}));

test('without another channel the user is told the limit before anything is charged', async () => {
  const input = { type:'video', modelId:'kling-4.5', prompt:'字'.repeat(7488), requestId:'request-abcdef12' };
  const asked = [];
  let limit = 5000;
  const refuse = name => () => assert.fail(`${name} must not run`);
  const handler = createGenerationRouteHandler({
    bodyJson:async () => input, sendJson:(res, status, body) => Object.assign(res, { statusCode:status, body }),
    requireUser:() => ({ id:'u' }), requireDesktopWorkspaceScope:() => ({ deviceId:'device-1', workspaceId:'workspace-1' }),
    safeId:value => String(value || ''), findGeneration:() => null, findGenerationRequest:() => null, generationRequestFingerprint:() => 'f',
    charLength:value => Array.from(value).length, isModelEnabled:() => true, r2ReferenceConfigured:true,
    validateVideoRequest:() => ({ provider:'route', modelId:'kling-4.5', quality:'480p', duration:15, aspectRatio:'16:9', generationType:'TEXT', referenceLimits:{} }),
    validateReferenceAssets:async () => [], referenceAssetCounts:() => ({}), assertReferenceCountsWithinLimits:() => {},
    selectModelRoute:request => { asked.push(request); return null; }, modelRoutePromptLimit:() => limit,
    chargeGenerationMicro:refuse('charge'), saveGeneration:refuse('save'), enqueueGenerationJob:refuse('enqueue'),
    fixedModels:{}, imageSizes:new Set(), imageModelIds:new Set(), tuziImageSizes:new Set(), tuziImageTiers:new Set(), videoModelIds:{}, legacyVideoModelIds:{},
    runtimeMetrics:{}, activeGenerations:new Set(), ensureUserDirs:async () => {}, randomId:() => 'id', now:() => '2026-12-22T00:00:00.000Z',
  });
  const submit = async () => { const res = {}; await handler({ method:'POST', headers:{} }, res, new URL('http://localhost/api/generations')); return res; };
  const res = await submit();
  assert.deepEqual([res.statusCode, res.body.error], [400, '当前模型的描述最多 5000 个字符，请精简后重试，或换用其他模型']);
  assert.equal(asked[0].promptLength, 7488);
  limit = Infinity;
  assert.equal((await submit()).statusCode, 503, 'a model without channels still reads as unavailable');
});
