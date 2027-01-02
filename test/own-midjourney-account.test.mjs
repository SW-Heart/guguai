import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, imageRouteTaskFields, imageRouteUsable, midjourneyEditRoute, listImageRoutes, ownMidjourneyAccount, selectImageRoute, updateImageRoute } from '../lib/image-routes.mjs';
import { __test as feishu } from '../lib/feishu.mjs';
import { nextImageRoute } from '../services/image-route-failover.mjs';
import { createOwnMidjourneyAccount, readOwnAccountHealth } from '../services/own-midjourney-account.mjs';

openDatabase({ file:':memory:' });
ensureDefaultModelRoutes();
ensureDefaultImageRoutes();
after(() => closeDatabase({ checkpoint:false }));

const locked = Object.assign(new Error('account_disabled:human_verification'), { upstreamStatus:429 });
const back = () => ownMidjourneyAccount.check(async () => ({ away:false, reason:'' }));
const env = { MJAPI_API_KEY:'k', TUZI_DEFAULT_API_KEY:'k', TTAPI_API_KEY:'k', APILIO_API_KEY:'k' };

test('one notice when the account locks and one when it is back, none for a manual stop', async () => {
  const told = [];
  let at = 0;
  const account = createOwnMidjourneyAccount({ notify:event => told.push(event), nowMs:() => at });
  const set = (away, reason = '') => account.check(async () => ({ away, reason }));
  await set(false);
  assert.equal(account.refused(new Error('queue_full')), false);
  assert.equal(account.refused(locked), true);
  await set(true, 'human_verification');
  at = 26 * 60_000;
  await assert.rejects(account.check(async () => { throw new Error('offline'); }));
  assert.equal(account.away(), true, 'an unreadable gateway changes nothing');
  await set(false);
  assert.deepEqual(told.map(({ kind, reason, minutes }) => [kind, reason ?? minutes]), [['away', 'human_verification'], ['back', 26]]);
  await set(true, 'manual_disable');
  assert.equal(account.away(), true);
  await set(false);
  assert.equal(told.length, 2);
});

test('the gateway health page tells whether the account can draw', async () => {
  const read = body => readOwnAccountHealth('https://own.example/', { fetchImpl:async url => { assert.equal(url, 'https://own.example/health'); return Response.json(body); } });
  assert.deepEqual(await read({ accountState:'disabled', stateReason:'human_verification' }), { away:true, reason:'human_verification', fastTime:null });
  assert.equal((await read({ accountState:'active', stateReason:null })).away, false);
  assert.equal((await read({ accountState:'cooldown' })).away, false);
  const fastTime = { remainingMinutes:600, usedTodayMinutes:3, renewAt:1 };
  assert.deepEqual((await read({ accountState:'active', fastTime })).fastTime, fastTime);
  await assert.rejects(read({}));
});

test('while the account is locked new drawings and edits skip it, and a waiting job moves on at once', async () => {
  const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    for (const modelId of ['midjourney', 'midjourney-v8.2', 'midjourney-niji-8']) assert.equal(selectImageRoute(modelId, { resolution:'1k' }).provider, 'mjapi');
    const first = selectImageRoute('midjourney', { resolution:'1k' });
    const task = { type:'image', modelId:'midjourney', prompt:'a lantern', midjourneyOptions:{ resolution:'1k' }, ...imageRouteTaskFields(first) };
    ownMidjourneyAccount.refused(locked);
    assert.equal(imageRouteUsable(first.id), false);
    for (const modelId of ['midjourney', 'midjourney-v8.2', 'midjourney-niji-8']) assert.equal(selectImageRoute(modelId, { resolution:'1k', claim:true }).provider, 'tuzi');
    assert.equal(nextImageRoute(task, locked, { selectImageRoute, routeUsable:imageRouteUsable }).provider, 'tuzi', 'not its fast mode, and no second try');
    const handedBack = new Error('account_disabled:human_verification');
    assert.equal(nextImageRoute(task, handedBack, { selectImageRoute, routeUsable:imageRouteUsable }).provider, 'tuzi', 'accepted first, then handed back');
    assert.equal(midjourneyEditRoute().provider, 'apilio');
    assert.equal(midjourneyEditRoute({ masked:true }).provider, 'ttapi');
    // With nothing else to draw with, the job still gets its try.
    for (const key of ['TUZI_DEFAULT_API_KEY', 'TTAPI_API_KEY', 'APILIO_API_KEY']) delete process.env[key];
    assert.equal(midjourneyEditRoute({ masked:true }).provider, 'mjapi');
    assert.equal(midjourneyEditRoute({ masked:true, failoverOnly:true }), null);
    Object.assign(process.env, env);
    await back();
    assert.equal(selectImageRoute('midjourney', { resolution:'1k' }).provider, 'mjapi');
    assert.equal(midjourneyEditRoute().provider, 'mjapi');
  } finally {
    await back();
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test('the notice says what happened and what to do', () => {
  const text = JSON.stringify(feishu.ownAccountCard({ kind:'away', reason:'human_verification', at:'2027-01-02T09:19:34Z' }));
  for (const part of ['不能画图了', '真人验证', 'mjadmin.guguai.xyz', '自动恢复', '2027-01-02 17:19:34']) assert.ok(text.includes(part), part);
  assert.match(JSON.stringify(feishu.ownAccountCard({ kind:'away', reason:'consecutive_failures_10:执行超时 15 分钟' })), /连续多次画图失败.*执行超时 15 分钟/);
  assert.match(JSON.stringify(feishu.ownAccountCard({ kind:'back', minutes:26 })), /已恢复.*26 分钟/);
});

test('with relax switched off for our own account, drawings and edits both start in fast mode', () => {
  const saved = process.env.MJAPI_API_KEY;
  process.env.MJAPI_API_KEY = 'k';
  const relax = listImageRoutes().filter(route => route.adapterType === 'mjapi-image' && !route.upstreamModelId);
  const turn = adminEnabled => relax.forEach(route => updateImageRoute(route.id, { adminEnabled }, {}));
  try {
    assert.equal(midjourneyEditRoute().id, 'img-midjourney-edit-mjapi');
    turn(false);
    for (const masked of [false, true]) assert.equal(midjourneyEditRoute({ masked }).id, 'img-midjourney-edit-mjapi-fast');
    for (const modelId of ['midjourney', 'midjourney-v8.2', 'midjourney-niji-8']) {
      const route = selectImageRoute(modelId, { resolution:'1k' });
      assert.deepEqual([route.provider, route.upstreamModelId], ['mjapi', 'fast']);
    }
  } finally {
    turn(true);
    saved === undefined ? delete process.env.MJAPI_API_KEY : process.env.MJAPI_API_KEY = saved;
  }
});
