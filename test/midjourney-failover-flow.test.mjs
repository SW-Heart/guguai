import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, restoreTuziMidjourneyStall, tuziMidjourneyStall } from '../lib/image-routes.mjs';
import { insertUser, findGeneration, saveGenerationRecord } from '../lib/store.mjs';
import { grantSignupBonus, walletOf } from '../lib/ledger.mjs';

test('a V9 job Tuzi cannot draw moves to turbo, fast, V8.2 on Tuzi and on TTAPI without a second charge, and is refunded only when all fail', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-failover-'));
  Object.assign(process.env, { DATA_DIR:dir, DUOMI_API_KEY:'duomi-test', TTAPI_API_KEY:'ttapi-test', TUZI_DEFAULT_API_KEY:'tuzi-test' });
  const { __test } = await import('../server.mjs');
  openDatabase({ file:path.join(dir, 'studio.db') });
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  // Relax waits about 4 seconds between its tries.
  const skipRelaxWaits = () => { globalThis.setTimeout = (run, ms, ...args) => originalSetTimeout(run, ms >= 3_500 && ms <= 4_500 ? 0 : ms, ...args); };
  try {
    ensureDefaultModelRoutes();
    ensureDefaultImageRoutes();
    const at = new Date().toISOString();
    const user = { id:randomUUID(), username:'mj', passwordHash:'x', role:'user', status:'active', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt:at, updatedAt:at };
    insertUser(user);
    await grantSignupBonus(user.id, 20);
    const scope = { deviceId:'mj-device', workspaceId:'mj-workspace' };
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
      const channel = ['ttapi', 'tu-zi'].find(name => String(url).includes(name)) || 'duomi';
      calls.push([['turbo', 'fast'].find(mode => String(url).includes(`/${mode}/mj/`)) || channel, options.method || 'GET']);
      const reply = channel === 'tu-zi' ? { code:3, description:'service unavailable' } : channel === 'ttapi' ? { status:'FAILED', message:'Execution error, system exception.' } : { code:500, msg:'service unavailable' };
      return new Response(JSON.stringify(reply), { status:200, headers:{ 'Content-Type':'application/json' } });
    };
    const submitted = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a teapot --sref 123', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    assert.equal(submitted.status, 202);
    assert.equal(walletOf(user.id).balance, 13);
    const read = () => findGeneration(user.id, submitted.data.tasks[0].id, scope);
    assert.equal(read().provider, 'tuzi');
    for (const provider of ['tuzi', 'turbo', 'fast', 'v8.2-relax', 'v8.2-fast']) {
      await __test.processGenerationTask(user.id, read());
      assert.equal(read().styleReferenceSkipped, false);
      assert.equal(read().status, 'queued');
      assert.equal(read().imageUpstreamModelId || read().provider, provider);
    }
    assert.equal(read().imageUpstreamModelId, 'v8.2-fast', 'the retry is saved with the backup channel');
    assert.equal(walletOf(user.id).balance, 13, 'switching channels does not charge again');
    for (let index = 0; index < 5 && read().status !== 'failed'; index++) await __test.processGenerationTask(user.id, read());
    assert.equal(read().status, 'failed');
    assert.equal(read().creditStatus, 'refunded');
    assert.equal(read().styleReferenceSkipped, true, 'TTAPI, the last one, does not take the style');
    assert.equal(walletOf(user.id).balance, 20);
    const posts = calls.filter(([, method]) => method === 'POST').map(([channel]) => channel);
    assert.deepEqual(posts, ['tu-zi', 'tu-zi', 'turbo', 'fast', 'tu-zi', 'fast', 'ttapi']);

    // Rate limited on relax and turbo: fast draws it, as written.
    calls.length = 0;
    skipRelaxWaits();
    const prompts = [];
    globalThis.fetch = async (url, options = {}) => {
      const mode = String(url).match(/tu-zi\.com\/(\w+)\/mj/)?.[1] || 'other';
      calls.push(mode);
      if (options.body) prompts.push(JSON.parse(options.body).prompt);
      const [status, reply] = mode !== 'fast' ? [400, { error:{ message:'Rate limit exceeded, please retry later' } }] : [200, { code:1, result:'fast-job' }];
      return new Response(JSON.stringify(reply), { status, headers:{ 'Content-Type':'application/json' } });
    };
    const limited = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a wrestler, crotch', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    const current = () => findGeneration(user.id, limited.data.tasks[0].id, scope);
    for (let index = 0; index < 3; index++) await __test.processGenerationTask(user.id, current());
    globalThis.setTimeout = originalSetTimeout;
    assert.deepEqual(calls, [...Array(7).fill('relax'), 'turbo', 'fast']);
    assert.ok(prompts.every(prompt => prompt.startsWith('a wrestler, crotch')));
    assert.equal(current().providerTaskId, 'fast-job');
    assert.equal(current().creditStatus, 'charged');
    assert.equal(walletOf(user.id).balance, 13);

    // With no other channel for the job, Tuzi's own modes take turns.
    const backup = on => sql("UPDATE image_model_routes SET admin_enabled = :on WHERE id = 'img-midjourney-ttapi-v82'").run({ on });
    backup(0);
    // Accepted but never drawn: each channel gets 3 minutes, and no new one starts after 10.
    calls.length = 0;
    globalThis.fetch = async (url, options = {}) => {
      if (options.method === 'POST') calls.push(String(url).match(/tu-zi\.com\/(\w+)\/mj/)?.[1] || 'other');
      const reply = options.method === 'POST' ? { code:1, result:`stuck-${calls.length}` } : { status:'', progress:'0%' };
      return new Response(JSON.stringify(reply), { status:200, headers:{ 'Content-Type':'application/json' } });
    };
    const stuck = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a teapot', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    const waiting = () => findGeneration(user.id, stuck.data.tasks[0].id, scope);
    const first = calls.length;
    // Moves the job back in time instead of waiting.
    const earlier = (value, minutes) => new Date(Date.parse(value) - minutes * 60_000).toISOString();
    for (let round = 1; round <= 4; round++) {
      await __test.processGenerationTask(user.id, waiting());
      assert.equal(waiting().status, 'running', `round ${round} is submitted`);
      const task = waiting();
      task.submittedAt = earlier(task.submittedAt, 3.1);
      task.attemptStartedAt = earlier(task.attemptStartedAt || task.createdAt, 3.1);
      for (const attempt of task.generationAttempts || []) attempt.startedAt = earlier(attempt.startedAt, 3.1);
      await __test.processGenerationTask(user.id, task);
      assert.equal(waiting().status, round < 4 ? 'queued' : 'failed', `round ${round} times out`);
    }
    assert.equal(first, 0);
    assert.deepEqual(calls, ['relax', 'turbo', 'fast', 'relax']);
    assert.equal(tuziMidjourneyStall.active(), true, 'the server noticed that Tuzi is stuck');
    const states = { waiting:{ status:'', startTime:0 }, started:{ status:'IN_PROGRESS', startTime:1 }, gone:{ status:'FAILURE', failReason:'x' } };
    for (const [expected, reply] of Object.entries(states)) {
      globalThis.fetch = async () => new Response(JSON.stringify(reply), { status:200, headers:{ 'Content-Type':'application/json' } });
      assert.equal(await __test.imageProviderFor(waiting()).jobProgress('stuck-1'), expected);
    }
    tuziMidjourneyStall.completed('midjourney');
    assert.equal(tuziMidjourneyStall.active(), false);
    // After a restart the saved jobs bring it back, with the mode each was sent in.
    assert.equal(restoreTuziMidjourneyStall({ nowMs:Date.now() + 3 * 60 * 60_000 }), 0, 'old jobs do not count');
    assert.equal(restoreTuziMidjourneyStall(), 4);
    assert.equal(tuziMidjourneyStall.active(), true);
    const asked = [];
    globalThis.fetch = async url => { asked.push(String(url).match(/tu-zi\.com\/(\w+)\/mj/)?.[1]); return new Response(JSON.stringify(states.started), { status:200, headers:{ 'Content-Type':'application/json' } }); };
    assert.equal(await tuziMidjourneyStall.probe(job => __test.imageProviderFor(job).jobProgress(job.providerTaskId)), true);
    assert.deepEqual(asked.sort(), ['fast', 'relax', 'relax', 'turbo']);
    const drawn = waiting();
    const second = findGeneration(user.id, stuck.data.tasks[1].id, scope);
    Object.assign(second, { status:'completed', error:'', provider:'tuzi', finishedAt:new Date(Date.now() + 1000).toISOString() });
    saveGenerationRecord(user.id, second);
    assert.equal(restoreTuziMidjourneyStall(), 4, 'a group another channel drew keeps Tuzi on its other pictures');
    tuziMidjourneyStall.completed('midjourney');
    Object.assign(drawn, { status:'completed', error:'', provider:'tuzi', finishedAt:new Date(Date.now() + 1000).toISOString() });
    saveGenerationRecord(user.id, drawn);
    assert.equal(restoreTuziMidjourneyStall(), 0, 'Tuzi finished one since');
    assert.equal(waiting().creditStatus, 'refunded');
    assert.equal(walletOf(user.id).balance, 13);

    backup(1);
    // Every mode of Tuzi answers 503: the third refusal takes the job, and new ones, to the other channels.
    calls.length = 0;
    globalThis.fetch = async url => {
      calls.push(String(url).match(/tu-zi\.com\/(\w+)\/mj/)?.[1] || (String(url).includes('ttapi') ? 'ttapi' : 'other'));
      const [status, reply] = calls.at(-1) === 'ttapi' ? [200, { status:'SUCCESS', data:{ jobId:'v82-job' } }] : [503, { error:{ message:'The service is temporarily unavailable. Please try again later.' } }];
      return new Response(JSON.stringify(reply), { status, headers:{ 'Content-Type':'application/json' } });
    };
    const outage = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a kettle', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    const down = () => findGeneration(user.id, outage.data.tasks[0].id, scope);
    for (let index = 0; index < 4; index++) await __test.processGenerationTask(user.id, down());
    assert.deepEqual(calls, ['relax', 'relax', 'turbo', 'ttapi']);
    assert.deepEqual([down().imageRouteId, down().providerTaskId, tuziMidjourneyStall.active()], ['img-midjourney-ttapi-v82', 'v82-job', true]);

    // Back up with relax still full: the trial job finds that out and goes on to turbo.
    calls.length = 0;
    skipRelaxWaits();
    globalThis.fetch = async url => {
      const mode = String(url).match(/tu-zi\.com\/(\w+)\/mj/)?.[1] || 'other';
      calls.push(mode);
      const [status, reply] = mode === 'turbo' ? [200, { code:1, result:'turbo-job' }] : [400, { error:{ message:'Rate limit exceeded, please retry later' } }];
      return new Response(JSON.stringify(reply), { status, headers:{ 'Content-Type':'application/json' } });
    };
    const trial = down();
    Object.assign(trial, { status:'queued', providerTaskId:'', submittedAt:null, provider:'tuzi', imageRouteId:'img-midjourney-tuzi', imageRouteAdapter:'tuzi-image', imageRouteBaseUrl:'https://api.tu-zi.com', imageRouteCredentialId:'tuzi-image', generationAttempts:[], generationRetryCount:0 });
    delete trial.imageUpstreamModelId;
    saveGenerationRecord(user.id, trial);
    for (let index = 0; index < 2; index++) await __test.processGenerationTask(user.id, down());
    globalThis.setTimeout = originalSetTimeout;
    assert.deepEqual(calls, [...Array(7).fill('relax'), 'turbo']);
    assert.deepEqual([down().providerTaskId, tuziMidjourneyStall.active()], ['turbo-job', false]);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});
