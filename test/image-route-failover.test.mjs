import { midjourneyQuality } from '../providers/midjourney-prompt.mjs';
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, imageRouteHealth, imageRouteTaskFields, imageRouteUsable, listImageRoutes, selectImageRoute, tuziMidjourneyStall, updateImageRoutePolicy, listImageRoutePolicies } from '../lib/image-routes.mjs';
import { createImageRouteHealth, imageChannelFailure, nextImageRoute, IMAGE_ROUTE_PAUSE_MS } from '../services/image-route-failover.mjs';
import { createTuziMidjourneyStall, TUZI_OUTAGE_TRIAL_MS, TUZI_STALL_TRIAL_MS, tuziRefusedService } from '../services/tuzi-midjourney-stall.mjs';
import { prepareGenerationRetry } from '../services/generation-retry.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';

const names = ['DUOMI_API_KEY', 'TTAPI_API_KEY', 'YK_API_KEY', 'DIW_KEY', 'WJ_IMAGE_KEY', 'TUZI_DEFAULT_API_KEY', 'APILIO_API_KEY'];
const saved = names.map(name => [name, process.env[name]]);
after(() => { for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value; closeDatabase({ checkpoint:false }); });
const tuzi = { id:'img-midjourney-tuzi' };
const turbo = { id:'img-midjourney-tuzi-turbo' };
const fast = { id:'img-midjourney-tuzi-fast' };
const v82Relax = { id:'img-midjourney-tuzi-v82-relax' };
const v82 = { id:'img-midjourney-tuzi-v82-fast' };
const v9ApilioRelax = { id:'img-midjourney-apilio-v82-relax' };
const v9ApilioFast = { id:'img-midjourney-apilio-v82-fast' };
const apilio = { id:'img-midjourney-v82-apilio' };
const apilioFast = { id:'img-midjourney-v82-apilio-fast' };
const ttapi = { id:'img-midjourney-ttapi' };
const ttapiV82 = { id:'img-midjourney-ttapi-v82' };
beforeEach(() => {
  resetForTests();
  openDatabase({ file:':memory:' });
  for (const name of names) process.env[name] = 'test';
  ensureDefaultModelRoutes();
  ensureDefaultImageRoutes();
  imageRouteHealth.succeeded(tuzi.id);
  imageRouteHealth.succeeded(ttapi.id);
  imageRouteHealth.succeeded(turbo.id);
  imageRouteHealth.succeeded(fast.id);
  imageRouteHealth.succeeded(v82Relax.id);
  imageRouteHealth.succeeded(v82.id);
  imageRouteHealth.succeeded('img-midjourney-default');
  imageRouteHealth.succeeded(apilio.id);
  imageRouteHealth.succeeded(apilioFast.id);
  imageRouteHealth.succeeded(v9ApilioRelax.id);
  imageRouteHealth.succeeded(v9ApilioFast.id);
  imageRouteHealth.succeeded(ttapiV82.id);
});
const failure = (message, extra = {}) => Object.assign(new Error(message), { upstreamTerminal:true, ...extra });
const broken = () => failure('Execution error, system exception.');
const tired = task => ({ ...task, generationAttempts:[1, 2].map(attempt => ({ attempt, imageRouteId:task.imageRouteId })) });
const job = (resolution = '1k') => ({ id:'t', type:'image', modelId:'midjourney', midjourneyOptions:{ resolution }, createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute('midjourney')) });

// Tuzi's turbo (¥0.301) and fast modes are left out: they are rare backups for V8.2 and Niji 8, where standard pictures at best break even.
test('every Midjourney version keeps at least a 20% margin on its dearest channel', () => {
  const costYuan = { midjourney:{ '1k':0.5, '2k':0.503 }, 'midjourney-v8.2':{ '1k':0.202, '2k':0.202 }, 'midjourney-niji-8':{ '1k':0.051, '2k':0.051 } };
  for (const model of Object.values(MIDJOURNEY_MODELS)) for (const { resolution, credits } of model.prices) {
    const sale = credits / 10;
    assert.ok((sale - costYuan[model.id][resolution]) / sale >= 0.2, `${model.id} ${resolution}`);
  }
});

test('every version starts on Tuzi relax', () => {
  assert.equal(selectImageRoute('midjourney').provider, 'tuzi');
  assert.equal(selectImageRoute('midjourney-v8.2').provider, 'tuzi');
  assert.equal(selectImageRoute('midjourney-niji-8').provider, 'tuzi');
});

const fail = (task, error) => {
  const next = nextImageRoute(task, error, { selectImageRoute, routeUsable:imageRouteUsable });
  assert.equal(prepareGenerationRetry(task, error, undefined, { hasNextRoute:Boolean(next) }), true);
  if (next) { delete task.imageUpstreamModelId; Object.assign(task, imageRouteTaskFields(next)); }
  return ['apilio', 'ttapi'].includes(task.provider) ? [task.provider, task.imageUpstreamModelId].filter(Boolean).join('-') : task.imageUpstreamModelId || task.provider;
};

test('a job tries relax twice, then turbo, fast, and V8.2 once each on Tuzi relax, Apilio relax, Apilio fast, Tuzi fast and TTAPI', () => {
  for (const error of [broken(), failure('something odd happened')]) {
    const task = job();
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(() => fail(task, error)), ['tuzi', 'turbo', 'fast', 'v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'v8.2-fast', 'ttapi-v8.2-relax'], error.message);
    assert.deepEqual(task.generationAttempts.map(attempt => attempt.imageRouteId), [tuzi.id, tuzi.id, turbo.id, fast.id, v82Relax.id, v9ApilioRelax.id, v9ApilioFast.id, v82.id]);
    assert.equal(nextImageRoute(task, error, { selectImageRoute }), null);
    assert.equal(prepareGenerationRetry(task, error), false);
  }
});

const limited = () => Object.assign(new Error('400 Rate limit exceeded, please retry later (request id: a)'), { upstreamStatus:400 });

test('a rate-limited job gets two more tries on Tuzi relax before it moves on', () => {
  for (const error of [limited(), failure('queue full', { upstreamStatus:429 })]) {
    const task = job();
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => fail(task, error)), ['tuzi', 'tuzi', 'turbo', 'fast', 'v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'v8.2-fast', 'ttapi-v8.2-relax'], error.message);
    assert.equal(prepareGenerationRetry(task, error), false);
    assert.equal(imageRouteHealth.paused(tuzi.id), false);
  }
});

test('a job relax refused at every quick try goes straight to turbo', () => {
  const task = job();
  assert.equal(fail(task, Object.assign(limited(), { channelTriesUsed:true })), 'turbo');
  assert.equal(task.generationAttempts.length, 1);
  assert.equal(imageRouteHealth.paused(tuzi.id), false);
});

test('with TTAPI switched on by hand, a description its word list refuses goes back to Tuzi, but never on to Duomi', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1, priority = CASE id WHEN 'img-midjourney-tuzi' THEN 1 WHEN 'img-midjourney-ttapi' THEN 2 ELSE priority + 5 END WHERE model_id = 'midjourney'").run();
  const refused = Object.assign(new Error('400 banned prompt words：crotch'), { upstreamStatus:400 });
  const task = job();
  for (let index = 0; index < 3; index++) fail(task, limited());
  assert.equal(task.provider, 'ttapi');
  assert.equal(fail(task, refused), 'turbo');
  assert.equal(nextImageRoute(task, refused, { selectImageRoute }), null, 'a refusal by Tuzi itself is final');
  const noTurbo = job();
  Object.assign(noTurbo, { provider:'ttapi', imageRouteId:ttapi.id, generationAttempts:[{ imageRouteId:tuzi.id }, { imageRouteId:turbo.id }, { imageRouteId:fast.id }, { imageRouteId:v82Relax.id }, { imageRouteId:v82.id }] });
  assert.equal(nextImageRoute(noTurbo, refused, { selectImageRoute }), null);
});

test('a description too long for TTAPI skips it, and a refusal for length moves on at once', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1, priority = CASE id WHEN 'img-midjourney-ttapi' THEN 1 ELSE priority + 5 END WHERE model_id = 'midjourney' AND id <> 'img-midjourney-default'").run();
  assert.equal(selectImageRoute('midjourney', { promptLength:4000 }).provider, 'ttapi');
  assert.equal(selectImageRoute('midjourney', { promptLength:4001 }).provider, 'tuzi');
  const tooLong = Object.assign(new Error('400 Prompts must be 4096 or fewer in length.'), { upstreamStatus:400 });
  const task = { ...job(), prompt:'a'.repeat(3990) };
  assert.equal(task.provider, 'ttapi');
  assert.equal(fail(task, tooLong), 'tuzi', 'reference links can still push it over the limit');
  assert.equal(imageRouteHealth.paused(ttapi.id), false);
  const last = { ...job(), prompt:'a'.repeat(4990), ...imageRouteTaskFields(selectImageRoute('midjourney', { promptLength:4990 })) };
  for (let index = 0; index < 6; index++) fail(last, limited());
  assert.equal(last.imageRouteId, v82.id);
  assert.equal(nextImageRoute(last, limited(), { selectImageRoute })?.provider === 'ttapi', false, 'busy stays the reported reason');
});

test('TTAPI takes V8.2 descriptions of up to 1024 characters only', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1 WHERE model_id = 'midjourney-v8.2'").run();
  sql("UPDATE image_model_routes SET admin_enabled = 0 WHERE id LIKE 'img-midjourney-v82-apilio%'").run();
  const stuck = failure('图片任务等待超时', { pollTimedOut:true });
  const start = length => ({ ...job(), modelId:'midjourney-v8.2', prompt:'a'.repeat(length), ...imageRouteTaskFields(selectImageRoute('midjourney-v8.2', { promptLength:length })) });
  assert.equal(fail(start(1024), stuck), 'ttapi');
  assert.equal(fail(start(1025), stuck), 'turbo');
});

test('Apilio is passed over for descriptions of more than 1024 characters', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1 WHERE id LIKE 'img-midjourney%apilio%'").run();
  for (const modelId of ['midjourney', 'midjourney-v8.2']) {
    const others = listImageRoutes().filter(route => route.modelId === modelId && route.provider !== 'apilio').map(route => route.id);
    const pick = promptLength => selectImageRoute(modelId, { promptLength, resolution:'1k', excludeRouteIds:others, failoverOnly:true })?.provider;
    assert.equal(pick(1024), 'apilio', modelId);
    assert.equal(pick(1025), undefined, modelId);
    const next = prompt => nextImageRoute({ ...job(), modelId, prompt, midjourneyOptions:{ resolution:'1k' }, generationAttempts:others.map(imageRouteId => ({ imageRouteId })) }, broken(), { selectImageRoute })?.provider;
    assert.equal(next('a'.repeat(1025)), undefined, modelId);
    assert.equal(next(`${'a'.repeat(1000)} --sref https://example.com/${'b'.repeat(200)}.png`), 'apilio', 'links and parameters do not count');
  }
});

test('an unknown parameter is refused once and not sent again', () => {
  for (const message of ['400 Unrecognized parameter(s): `--zzzfoo` (request id: a)', '400 Invalid request, check the prompt parameters (request id: a)']) {
    assert.equal(prepareGenerationRetry(job(), Object.assign(new Error(message), { upstreamStatus:400 })), false, message);
  }
});

test('timeouts, missing balance or access, and a paused channel move the job at once', () => {
  for (const error of [failure('timed out', { pollTimedOut:true }), failure('insufficient balance'), failure('denied', { upstreamStatus:401 })]) assert.equal(fail(job(), error), error.pollTimedOut ? 'apilio-v8.2-relax' : 'turbo', error.message);
  const task = job();
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(tuzi.id);
  assert.equal(fail(task, broken()), 'turbo');
});

test('a job stuck on Tuzi skips its other modes for Duomi or TTAPI, and returns only when neither can take it', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1").run();
  sql("UPDATE image_model_routes SET admin_enabled = 0 WHERE credential_id = 'apilio-image'").run();
  const stuck = () => failure('图片任务等待超时', { pollTimedOut:true });
  const large = { ...job('2k') };
  assert.deepEqual([stuck(), broken(), broken()].map(error => fail(large, error)), ['ttapi', 'duomi', 'ttapi-v8.2-relax']);
  const small = job('1k');
  assert.deepEqual([stuck(), broken(), broken()].map(error => fail(small, error)), ['ttapi', 'duomi', 'ttapi-v8.2-relax']);
  const v82Job = { ...job(), modelId:'midjourney-v8.2', ...imageRouteTaskFields(selectImageRoute('midjourney-v8.2')) };
  assert.equal(fail(v82Job, stuck()), 'ttapi');
  const refused = Object.assign(new Error('400 banned prompt words：crotch'), { upstreamStatus:400 });
  assert.equal(fail(v82Job, refused), 'turbo', 'a word TTAPI refuses still goes back to Tuzi');
  const worded = job('1k');
  Object.assign(worded, { generationAttempts:[{ provider:'tuzi', imageRouteId:tuzi.id, pollTimedOut:true }], ...imageRouteTaskFields({ ...ttapi, provider:'ttapi' }) });
  assert.equal(fail(worded, refused), 'duomi', 'a V9 job goes to Duomi, not back into the stuck queue');
  const draft = job();
  draft.midjourneyOptions.draft = true;
  assert.equal(fail(draft, stuck()), 'turbo', 'only Tuzi draws drafts');
  const niji = { ...job(), modelId:'midjourney-niji-8', ...imageRouteTaskFields(selectImageRoute('midjourney-niji-8')) };
  assert.equal(fail(niji, stuck()), 'turbo');
  assert.equal(fail(job(), limited()), 'tuzi', 'a busy Tuzi is still tried again');
});

test('while Tuzi is stuck new jobs start on the other channels, and return to Tuzi once a waiting job starts', async () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1").run();
  const start = (resolution, options = {}, model = 'midjourney') => selectImageRoute(model, { resolution, claim:true, ...options }).provider;
  const waiting = { modelId:'midjourney', providerTaskId:'stuck-1' };
  try {
    assert.equal(tuziMidjourneyStall.report(waiting), true);
    assert.equal(tuziMidjourneyStall.report(waiting), false);
    assert.deepEqual([start('1k'), start('2k'), start('1k', {}, 'midjourney-v8.2')], ['apilio', 'ttapi', 'apilio']);
    assert.deepEqual([start('1k', { draft:true }), start('1k', {}, 'midjourney-niji-8')], ['apilio', 'tuzi'], 'besides Tuzi only Apilio draws drafts, and nobody Niji');
    assert.equal(start('2k', {}, 'seedream-5.5'), 'diw', 'other models are not affected');
    const refused = Object.assign(new Error('400 banned prompt words：exposed'), { upstreamStatus:400 });
    const fresh = { ...job('1k'), generationAttempts:[], ...imageRouteTaskFields({ ...ttapi, provider:'ttapi' }) };
    assert.equal(nextImageRoute(fresh, refused, { selectImageRoute, tuziStalled:tuziMidjourneyStall.active }).provider, 'apilio');
    for (let index = 0; index < 3; index++) { imageRouteHealth.failed(tuzi.id); imageRouteHealth.failed(v9ApilioRelax.id); imageRouteHealth.failed(v9ApilioFast.id); }
    assert.equal(start('1k'), 'ttapi', 'a paused channel is passed over');
    assert.equal(await tuziMidjourneyStall.probe(async () => { throw new Error('network'); }), false);
    assert.equal(tuziMidjourneyStall.active(), true);
    assert.equal(await tuziMidjourneyStall.probe(async () => 'started'), true);
    assert.equal(selectImageRoute('midjourney', { resolution:'1k' }).id, tuzi.id, 'relax is used again at once');
  } finally { tuziMidjourneyStall.completed('midjourney'); }
});

test('a stall also ends with a finished job of a stuck version, and one new job tries Tuzi every 15 minutes', async () => {
  let at = 0;
  let recovered = 0;
  const stall = createTuziMidjourneyStall({ nowMs:() => at, onRecovered:() => { recovered += 1; } });
  assert.equal(stall.claimTrial(), false);
  stall.report({ modelId:'midjourney', providerTaskId:'a' });
  assert.equal(stall.claimTrial(), false);
  await stall.probe(async () => 'gone');
  assert.equal(stall.active(), true, 'dropped jobs say nothing about new ones');
  at = TUZI_STALL_TRIAL_MS;
  assert.deepEqual([stall.claimTrial(), stall.claimTrial()], [true, false]);
  assert.equal(stall.completed('midjourney-niji-8'), false);
  assert.equal(stall.completed('midjourney'), true);
  assert.deepEqual([stall.active(), recovered], [false, 1]);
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
  const gpt = { type:'image', modelId:'gpt-image-2', ...imageRouteTaskFields(selectImageRoute('gpt-image-2')) };
  assert.equal(nextImageRoute(tired(gpt), broken(), { selectImageRoute }), null);
  const task = job();
  updateImageRoutePolicy('midjourney', tuzi.id, { expectedVersion:listImageRoutePolicies().find(item => item.modelId === 'midjourney').version });
  assert.equal(nextImageRoute(tired(task), broken(), { selectImageRoute }), null);
});

test('three failed jobs pause a channel, one trial follows, and a success restores it', () => {
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(tuzi.id);
  assert.equal(selectImageRoute('midjourney').upstreamModelId, 'turbo');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(turbo.id);
  assert.equal(selectImageRoute('midjourney').upstreamModelId, 'fast');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(fast.id);
  assert.equal(selectImageRoute('midjourney').upstreamModelId, 'v8.2-relax');
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(v82Relax.id);
  for (const [id, upstream] of [[v82Relax.id, 'v8.2-relax'], [v9ApilioRelax.id, 'v8.2-fast']]) {
    assert.deepEqual([selectImageRoute('midjourney').provider, selectImageRoute('midjourney').upstreamModelId], ['apilio', upstream], id);
    for (let index = 0; index < 3; index++) imageRouteHealth.failed(id === v82Relax.id ? v9ApilioRelax.id : v9ApilioFast.id);
  }
  assert.equal(selectImageRoute('midjourney').id, v82.id);
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(v82.id);
  assert.equal(selectImageRoute('midjourney').id, ttapiV82.id);
  for (let index = 0; index < 3; index++) imageRouteHealth.failed(ttapiV82.id);
  assert.equal(selectImageRoute('midjourney').id, tuzi.id, 'with every channel paused, jobs still run');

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

test('with TTAPI first, a full queue is waited out before Tuzi, and Duomi only backs up 2K pictures', () => {
  // The order used while Tuzi refuses jobs.
  sql("UPDATE image_model_routes SET admin_enabled = 1, priority = CASE credential_id WHEN 'ttapi-image' THEN CASE upstream_model_id WHEN '' THEN 1 ELSE 100 END WHEN 'duomi-image' THEN 99 ELSE priority + 1 END WHERE model_id = 'midjourney'").run();
  const full = Object.assign(new Error('400 You have reached the maximum of job queues. Please try again later.'), { upstreamStatus:400 });
  for (const [resolution, apilioPath, last] of [['1k', ['apilio-v8.2-relax', 'apilio-v8.2-fast'], []], ['2k', [], ['duomi']]]) {
    const task = { ...job(resolution), ...imageRouteTaskFields(selectImageRoute('midjourney', { resolution })) };
    const path = [task.provider];
    while (path.length < 9 + apilioPath.length + last.length) path.push(fail(task, full));
    assert.deepEqual(path, ['ttapi', 'ttapi', 'ttapi', 'tuzi', 'turbo', 'fast', 'v8.2-relax', ...apilioPath, 'v8.2-fast', ...last, 'ttapi-v8.2-relax']);
    assert.equal(nextImageRoute(task, full, { selectImageRoute }), null);
    assert.equal(task.generationAttempts[0].busy, true);
  }
});

test('a Seedream 5.5 job that keeps failing on DIW moves to YK and then Tuzi', () => {
  for (const id of ['img-seedream-5-5-diw', 'img-seedream-5-5-yk', 'img-seedream-5-5-default']) imageRouteHealth.succeeded(id);
  const start = () => ({ id:'s', type:'image', modelId:'seedream-5.5', size:'16:9', quality:'2k', prompt:'山', createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute('seedream-5.5', { size:'16:9', quality:'2k' })) });
  const task = start();
  assert.equal(task.provider, 'diw');
  assert.deepEqual([1, 2, 3].map(() => fail(task, broken())), ['diw', 'yk', 'tuzi']);
  assert.equal(nextImageRoute(task, broken(), { selectImageRoute, routeUsable:imageRouteUsable }), null);
  // The next channels open a reference link themselves, so one this server cannot read moves on at once.
  for (const error of [failure('参考图片准备失败：素材链接无法访问', { referenceFetchFailed:true }), failure('timeout', { pollTimedOut:true })]) assert.equal(nextImageRoute(start(), error, { selectImageRoute, routeUsable:imageRouteUsable }).provider, 'yk');
});

// Tuzi relax has already failed twice, so Apilio has the job.
const v82Start = () => ({ ...job(), modelId:'midjourney-v8.2', generationAttempts:[1, 2].map(() => ({ provider:'tuzi', imageRouteId:'img-midjourney-v82-tuzi' })), ...imageRouteTaskFields(selectImageRoute('midjourney-v8.2', { excludeRouteIds:['img-midjourney-v82-tuzi'] })) });

test('what Apilio refuses, breaks on or does not finish is drawn by Tuzi', () => {
  for (const message of ['消息包含敏感词汇(生成失败的任务不消耗GPU时间)', '参数错误']) assert.equal(fail(v82Start(), failure(message)), 'turbo', message);
  assert.equal(imageRouteHealth.paused(apilio.id), false, 'a refused description says nothing about the channel');
  for (const error of [failure('timeout', { pollTimedOut:true }), failure('quota_not_enough')]) assert.equal(fail(v82Start(), error), 'apilio-fast', error.message);
  const task = { ...job(), modelId:'midjourney-v8.2', ...imageRouteTaskFields(selectImageRoute('midjourney-v8.2')) };
  assert.deepEqual([1, 2, 3, 4, 5].map(() => fail(task, broken())), ['tuzi', 'apilio', 'apilio-fast', 'turbo', 'fast']);
  const v9 = { ...job(), generationAttempts:[tuzi, tuzi, turbo, fast, v82Relax].map(route => ({ provider:'tuzi', imageRouteId:route.id })), ...imageRouteTaskFields({ ...v9ApilioRelax, provider:'apilio' }) };
  assert.equal(fail(v9, failure('消息包含敏感词汇')), 'v8.2-fast', 'a V9 job it refuses skips its fast mode too');
  assert.equal(prepareGenerationRetry(v82Start(), failure('无法识别的参数: `--foo`, `3`')), false, 'an unknown parameter is refused everywhere');
  assert.equal(nextImageRoute(v82Start(), failure('消息包含敏感词汇', { submissionUncertain:true }), { selectImageRoute }), null);
});

test('Apilio takes drafts but no 2K, and still draws V8.2 while Tuzi is stuck', () => {
  const excludeRouteIds = ['img-midjourney-v82-tuzi'];
  assert.deepEqual(['1k', '2k'].map(resolution => selectImageRoute('midjourney-v8.2', { resolution, excludeRouteIds }).provider), ['apilio', 'tuzi']);
  assert.equal(selectImageRoute('midjourney-v8.2', { draft:true, excludeRouteIds }).provider, 'apilio');
  try {
    tuziMidjourneyStall.report({ modelId:'midjourney-v8.2', providerTaskId:'stuck' });
    assert.equal(selectImageRoute('midjourney-v8.2').provider, 'apilio');
  } finally { tuziMidjourneyStall.completed('midjourney-v8.2'); }
});

test('with a key, ePhone draws a standard V9 picture once every other channel has failed, also while Tuzi is stuck', () => {
  process.env.EPHONE_API_KEY = 'ephone-test';
  try {
    const task = job();
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => fail(task, broken())), ['tuzi', 'turbo', 'fast', 'v8.2-relax', 'apilio-v8.2-relax', 'apilio-v8.2-fast', 'v8.2-fast', 'ephone', 'ttapi-v8.2-relax']);
    assert.equal(nextImageRoute(task, broken(), { selectImageRoute }), null);
    sql("UPDATE image_model_routes SET admin_enabled = 1").run();
    const stuck = job('1k');
    assert.deepEqual([failure('图片任务等待超时', { pollTimedOut:true }), broken(), broken(), broken(), broken(), broken(), broken()].map(error => fail(stuck, error)), ['apilio-v8.2-relax', 'apilio-v8.2-fast', 'ttapi', 'duomi', 'ephone', 'ttapi-v8.2-relax', 'turbo']);
  } finally {
    delete process.env.EPHONE_API_KEY;
    imageRouteHealth.succeeded('img-midjourney-ephone');
  }
});

const noV9 = () => Object.assign(new Error('400 Midjourney V9 fast resources are currently unavailable, please try again later.'), { upstreamStatus:400 });

test('three submissions Tuzi turns away with a server error send jobs to the other channels until it draws again', () => {
  let at = 0;
  let recovered = 0;
  const stall = createTuziMidjourneyStall({ nowMs:() => at, onRecovered:() => { recovered += 1; } });
  assert.deepEqual([stall.refused(), stall.refused()], [false, false]);
  stall.completed('midjourney-v8.2');
  assert.deepEqual([stall.refused(), stall.refused()], [false, false], 'a finished job starts the count again');
  at = 6 * 60_000;
  assert.equal(stall.refused(), false, 'old refusals do not count');
  assert.deepEqual([stall.refused(), stall.refused(), stall.refused()], [false, true, false]);
  assert.equal(stall.claimTrial(), false);
  at += TUZI_OUTAGE_TRIAL_MS;
  assert.deepEqual([stall.claimTrial(), stall.claimTrial()], [true, false]);
  assert.equal(stall.completed('midjourney-niji-8'), true, 'any version shows the outage is over');
  assert.deepEqual([stall.active(), recovered], [false, 1]);
  assert.equal(stall.answered(), false);
  for (let index = 0; index < 3; index++) stall.refused();
  assert.deepEqual([stall.answered(), stall.active()], [true, false], 'a busy answer ends an outage');
  stall.report({ modelId:'midjourney', providerTaskId:'b' });
  assert.deepEqual([stall.answered(), stall.active()], [false, true], 'but not a stuck queue');

  const refusal = Object.assign(new Error('503 The service is temporarily unavailable.'), { upstreamStatus:503 });
  assert.equal(tuziRefusedService(job(), refusal), true);
  assert.equal(tuziRefusedService(job(), limited()), false, 'a busy Tuzi is not down');
  assert.equal(tuziRefusedService({ ...job(), providerTaskId:'a' }, refusal), false);
  assert.equal(tuziRefusedService({ ...job(), provider:'apilio' }, refusal), false);
});

test('a standard V9 job reaches Duomi while Tuzi is down, and one TTAPI has nobody for goes on to the next channel', () => {
  sql("UPDATE image_model_routes SET admin_enabled = 1").run();
  assert.equal(imageChannelFailure(noV9()), 'fault');
  try {
    for (let index = 0; index < 3; index++) tuziMidjourneyStall.refused();
    // 1282 characters: too long for V8.2 on Apilio and TTAPI.
    const long = { ...job(), prompt:'a'.repeat(1282), generationAttempts:[{ provider:'tuzi', imageRouteId:tuzi.id }] };
    assert.equal(selectImageRoute('midjourney', { resolution:'1k', promptLength:1282 }).provider, 'ttapi');
    Object.assign(long, imageRouteTaskFields({ ...listImageRoutes().find(route => route.id === ttapi.id) }));
    assert.equal(fail(long, noV9()), 'duomi');
    const short = { ...job(), prompt:'a teapot', generationAttempts:[{ provider:'tuzi', imageRouteId:tuzi.id }] };
    assert.deepEqual([broken(), broken(), noV9(), broken()].map(error => fail(short, error)), ['apilio-v8.2-fast', 'ttapi', 'duomi', 'ttapi-v8.2-relax']);
  } finally { tuziMidjourneyStall.completed('midjourney'); }
});

test('TTAPI draws V9 as V8.2 only for descriptions V8.2 takes, not counting parameters and links', () => {
  const excludeRouteIds = listImageRoutes().filter(route => route.modelId === 'midjourney' && route.id !== ttapiV82.id).map(route => route.id);
  const pick = options => selectImageRoute('midjourney', { excludeRouteIds, failoverOnly:true, ...options })?.id;
  assert.deepEqual([pick({ promptLength:1500, textLength:1024 }), pick({ promptLength:1025 }), pick({ resolution:'2k' }), pick({ draft:true })], [ttapiV82.id, undefined, ttapiV82.id, undefined]);
});

test('while Tuzi is down the other channels keep the order set by the administrator', () => {
  process.env.EPHONE_API_KEY = 'ephone-test';
  try {
    const order = ids => ids.forEach((id, index) => sql('UPDATE image_model_routes SET admin_enabled = 1, priority = :priority WHERE id = :id').run({ id, priority:index + 1 }));
    const path = () => {
      const excludeRouteIds = [];
      for (let route; (route = selectImageRoute('midjourney', { resolution:'1k', excludeRouteIds })) && route.provider !== 'tuzi';) excludeRouteIds.push(route.id);
      return excludeRouteIds;
    };
    for (let index = 0; index < 3; index++) tuziMidjourneyStall.refused();
    const others = [v9ApilioRelax.id, v9ApilioFast.id, 'img-midjourney-ephone', 'img-midjourney-default', ttapi.id, ttapiV82.id];
    for (const wanted of [others, [...others].reverse()]) {
      order([tuzi.id, turbo.id, fast.id, v82Relax.id, v82.id, ...wanted]);
      assert.deepEqual(path(), wanted);
    }
  } finally {
    delete process.env.EPHONE_API_KEY;
    tuziMidjourneyStall.completed('midjourney');
  }
});

test('a description our own account refuses goes on to the next channel, not to its other mode', () => {
  process.env.MJAPI_API_KEY = 'mjapi-test';
  try {
    const task = { type:'image', modelId:'midjourney-v8.2', prompt:'a red lantern', midjourneyOptions:{ resolution:'1k' }, ...imageRouteTaskFields(selectImageRoute('midjourney-v8.2', { resolution:'1k' })) };
    assert.equal(task.provider, 'mjapi');
    const next = error => nextImageRoute(task, error, { selectImageRoute });
    assert.equal(next(new Error('Banned prompt detected')).provider, 'tuzi');
    const full = Object.assign(new Error('queue_full'), { upstreamStatus:429 });
    task.generationAttempts = [1, 2].map(() => ({ provider:'mjapi', imageRouteId:task.imageRouteId }));
    assert.deepEqual([next(full).provider, next(full).upstreamModelId], ['mjapi', 'fast']);
  } finally { delete process.env.MJAPI_API_KEY; }
});

test('our own account takes descriptions of up to 1024 characters, and of 4096 in V9', () => {
  process.env.MJAPI_API_KEY = 'mjapi-test';
  try {
    for (const modelId of ['midjourney-v8.2', 'midjourney-niji-8']) {
      const pick = (textLength, promptLength = textLength) => selectImageRoute(modelId, { textLength, promptLength, resolution:'1k' }).provider;
      assert.deepEqual([pick(1024), pick(1024, 1500), pick(1025)], ['mjapi', 'mjapi', 'tuzi'], modelId);
    }
    const v9 = listImageRoutes().filter(route => route.modelId === 'midjourney');
    const own = (textLength, asV82) => selectImageRoute('midjourney', { textLength, promptLength:textLength + 300, resolution:'1k', failoverOnly:true,
      excludeRouteIds:v9.filter(route => route.provider !== 'mjapi' || route.upstreamModelId.startsWith('v8.2') !== asV82).map(route => route.id) })?.provider;
    assert.deepEqual([own(4096, false), own(4097, false), own(1024, true), own(1025, true)], ['mjapi', undefined, 'mjapi', undefined]);
  } finally { delete process.env.MJAPI_API_KEY; }
});

test('V9 jobs of another quality, chosen or typed, go past our own account, also after a failure', () => {
  process.env.MJAPI_API_KEY = 'mjapi-test';
  try {
    assert.deepEqual([midjourneyQuality({ quality:'1' }, 'a cat'), midjourneyQuality({ quality:'4' }, 'a cat'), midjourneyQuality({ quality:'1' }, 'a cat --quality 2')], [1, 4, 2]);
    const pick = (modelId, quality) => selectImageRoute(modelId, { resolution:'1k', midjourneyQuality:quality }).provider;
    assert.deepEqual([pick('midjourney', 1), pick('midjourney', 4), pick('midjourney-v8.2', 4)], ['mjapi', 'tuzi', 'mjapi']);
    const task = { type:'image', modelId:'midjourney', prompt:'a cat --q 4', midjourneyOptions:{ resolution:'1k', quality:'1' }, ...imageRouteTaskFields(tuzi) };
    task.generationAttempts = [1, 2, 3].map(() => ({ provider:'tuzi', imageRouteId:tuzi.id }));
    const next = nextImageRoute(task, limited(), { selectImageRoute });
    assert.equal(next.provider, 'tuzi');
  } finally { delete process.env.MJAPI_API_KEY; }
});
