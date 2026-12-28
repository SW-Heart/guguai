import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests, sql } from '../lib/db.mjs';
import { createModelRoute, createModelRouteCredential, modelRouteForOutageRetry, modelRouteUsable, selectModelRoute } from '../lib/model-routes.mjs';
import { recordModelRouteFailure } from '../lib/model-route-health.mjs';
import { channelOutage, nextRouteRequest, outageRetryDelayMs, prepareGenerationRetry, refreshGenerationRetryRoute } from '../services/generation-retry.mjs';
import { createGenerationJobPolicy } from '../jobs/generation-policy.mjs';

const start = Date.parse('2026-01-01T00:00:00Z');
const at = ms => new Date(start + ms).toISOString();
const outage = () => Object.assign(new Error('503 视频服务域名解析暂时失败,未发起生成,请稍后再试'), { upstreamStatus:503, upstreamTerminal:true, routeAttempt:true });
const refused = () => Object.assign(new Error('400 请求格式不正确'), { upstreamStatus:400, upstreamTerminal:true, routeAttempt:true });
const frames = { logicalModelId:'kling-4.5', quality:'1080p', duration:10, aspectRatio:'16:9', generationType:'FIRST&LAST', referenceCounts:{ image:1 } };
const policy = createGenerationJobPolicy({ providerTaskIdDeadline:() => 0 });

function withRoutes(run) {
  const saved = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'outage-retry-secret';
  resetForTests();
  openDatabase({ file:':memory:' });
  try {
    run((provider, upstreamModelId, priority) => {
      const credential = createModelRouteCredential({ channelName:upstreamModelId, label:upstreamModelId, provider, adapterType:`${provider}-video`, baseUrl:`https://${provider}.example.com`, apiKey:`${upstreamModelId}-key` });
      return createModelRoute({ logicalModelId:'kling-4.5', quality:'1080p', credentialId:credential.id, upstreamModelId, durations:[5, 10, 15], priority, costYuan:0.1, salePriceYuan:0.2 });
    });
  } finally {
    closeDatabase({ checkpoint:false });
    resetForTests();
    if (saved === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET; else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = saved;
  }
}
const jobOn = route => ({ id:'g', type:'video', status:'running', createdAt:at(0), videoModelId:'kling-4.5', quality:'1080p', duration:10, aspectRatio:'16:9', generationType:'FIRST&LAST',
  prompt:'镜头推进', routeId:route.id, routeVersion:route.version, routePriority:route.priority, provider:route.provider, model:route.upstreamModelId, generationRetryCount:0, creditCostMicro:5 });
const refresh = task => refreshGenerationRetryRoute(task, { selectModelRoute, routeUsable:modelRouteUsable, outageRoute:modelRouteForOutageRetry, referenceCounts:{ image:1 } });

// Fails every attempt until the job gives up; returns when each attempt ran and on which channel.
function runUntilFailed(task, errorFor, onAttempt = () => {}) {
  const attempts = [];
  let time = 0;
  for (;;) {
    let error;
    if (attempts.length) try { refresh(task); } catch (failure) { error = failure; }
    if (!error) {
      attempts.push([time / 1000, task.model]);
      onAttempt(attempts.length);
      task.attemptStartedAt = at(time);
      error = errorFor(task);
    }
    if (!prepareGenerationRetry(task, error, at(time))) return { attempts, error };
    const delay = outageRetryDelayMs(task, at(time), () => 0);
    if (delay && !selectModelRoute(nextRouteRequest(task, { image:1 }))) task.retryNotBefore = at(time + delay);
    time = policy.nextRunAt(task, 'generation', start + time) - start;
    assert.ok(attempts.length < 50, 'must stop');
  }
}

test('only failures that surely started nothing count as an outage', () => {
  assert.ok(channelOutage(outage()));
  for (const upstreamStatus of [521, 522, 523]) assert.ok(channelOutage({ upstreamStatus, message:'<!DOCTYPE html>' }));
  for (const [upstreamStatus, message] of [[502, 'Bad gateway'], [503, '上游服务暂时不可用，请稍后重试'], [504, 'timeout'], [524, ''], [400, '未发起生成'], [undefined, '未发起生成']]) assert.ok(!channelOutage({ upstreamStatus, message }), `${upstreamStatus} ${message}`);
});

test('with no other channel the job keeps trying at growing intervals for ten minutes', () => withRoutes(add => {
  const task = jobOn(add('wj', 'kling-v4.5-j-1080p', 1));
  const { attempts, error } = runUntilFailed(task, outage);
  assert.deepEqual(attempts.map(([time]) => time).slice(0, 7), [0, 10, 30, 60, 105, 165, 225]);
  assert.equal(attempts.length, 14);
  assert.equal(attempts.at(-1)[0], 600);
  assert.match(error.message, /未发起生成/);
  assert.equal(task.creditCostMicro, 5);
}));

test('waiting jobs outlast an automatic pause but not an administrator switching the channel off', () => withRoutes(add => {
  const route = add('wj', 'kling-v4.5-j-1080p', 1);
  const pause = () => { for (const id of ['a', 'b', 'c']) recordModelRouteFailure({ routeId:route.id, error:outage(), generationId:id }); };
  const task = jobOn(route);
  const { attempts } = runUntilFailed(task, outage, count => { if (count === 1) pause(); });
  assert.equal(modelRouteUsable(route.id), false);
  assert.equal(attempts.length, 14);
  const off = runUntilFailed(jobOn(route), outage, count => { if (count === 3) sql('UPDATE model_routes SET admin_enabled=0, auto_disabled_at=NULL WHERE id=:id').run({ id:route.id }); });
  assert.equal(off.attempts.length, 3);
}));

test('another channel is still tried quickly, and the first one again when that refuses', () => withRoutes(add => {
  add('diw', 'pd-kling-4-5-preview', 2);
  const task = jobOn(add('wj', 'kling-v4.5-j-1080p', 1));
  const { attempts } = runUntilFailed(task, job => job.model.startsWith('pd-') ? refused() : outage());
  assert.deepEqual(attempts.slice(0, 5), [[0, 'kling-v4.5-j-1080p'], [5, 'kling-v4.5-j-1080p'], [10, 'pd-kling-4-5-preview'], [15, 'pd-kling-4-5-preview'], [20, 'kling-v4.5-j-1080p']]);
  assert.ok(attempts.slice(5).every(([, model]) => model === 'kling-v4.5-j-1080p'));
}));

test('other failures keep the two attempts per channel', () => withRoutes(add => {
  assert.equal(runUntilFailed(jobOn(add('wj', 'kling-v4.5-j-1080p', 1)), refused).attempts.length, 2);
}));

test('Kling 4.5 frames never go to the YK model that refuses them', () => withRoutes(add => {
  const dp = add('yk', 'yk-kling45-dp-sec', 1);
  assert.equal(selectModelRoute(frames), null);
  assert.equal(selectModelRoute({ ...frames, generationType:'TEXT', referenceCounts:{} }).id, dp.id);
  const framesRoute = add('yk', 'yk-kling45-frames-sec', 2);
  assert.equal(selectModelRoute(frames).id, framesRoute.id);
}));

test('the server spaces out retries and lets waiting jobs back on a paused channel', () => {
  const server = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /outageRoute:modelRouteForOutageRetry/);
  assert.match(server, /if \(!selectModelRoute\(nextRouteRequest\(task, referenceCounts\)\)\) task\.retryNotBefore =/);
});
