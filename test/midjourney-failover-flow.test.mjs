import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes } from '../lib/image-routes.mjs';
import { insertUser, findGeneration } from '../lib/store.mjs';
import { grantSignupBonus, walletOf } from '../lib/ledger.mjs';

test('a V9 job Tuzi cannot draw moves to TTAPI, Tuzi turbo and Duomi without a second charge, and is refunded only when all fail', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-failover-'));
  Object.assign(process.env, { DATA_DIR:dir, DUOMI_API_KEY:'duomi-test', TTAPI_API_KEY:'ttapi-test', TUZI_DEFAULT_API_KEY:'tuzi-test' });
  const { __test } = await import('../server.mjs');
  openDatabase({ file:path.join(dir, 'studio.db') });
  const originalFetch = globalThis.fetch;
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
      calls.push([String(url).includes('/turbo/mj/') ? 'turbo' : channel, options.method || 'GET']);
      const reply = channel === 'tu-zi' ? { code:3, description:'service unavailable' } : channel === 'ttapi' ? { status:'FAILED', message:'Execution error, system exception.' } : { code:500, msg:'service unavailable' };
      return new Response(JSON.stringify(reply), { status:200, headers:{ 'Content-Type':'application/json' } });
    };
    const submitted = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a teapot --sref 123', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    assert.equal(submitted.status, 202);
    assert.equal(walletOf(user.id).balance, 13);
    const read = () => findGeneration(user.id, submitted.data.tasks[0].id, scope);
    assert.equal(read().provider, 'tuzi');
    for (const provider of ['tuzi', 'ttapi', 'turbo', 'duomi']) {
      await __test.processGenerationTask(user.id, read());
      if (['tuzi', 'duomi'].includes(provider)) assert.equal(read().styleReferenceSkipped, false);
      assert.equal(read().status, 'queued');
      assert.equal(read().imageUpstreamModelId || read().provider, provider);
    }
    assert.equal(read().provider, 'duomi', 'the retry is saved with the backup channel');
    assert.equal(walletOf(user.id).balance, 13, 'switching channels does not charge again');
    for (let index = 0; index < 5 && read().status !== 'failed'; index++) await __test.processGenerationTask(user.id, read());
    assert.equal(read().status, 'failed');
    assert.equal(read().creditStatus, 'refunded');
    assert.equal(read().styleReferenceSkipped, true, 'a channel that ignored the style is reported');
    assert.equal(walletOf(user.id).balance, 20);
    const posts = calls.filter(([, method]) => method === 'POST').map(([channel]) => channel);
    assert.deepEqual(posts, ['tu-zi', 'tu-zi', 'ttapi', 'turbo', 'duomi']);

    // Rate limited on relax, refused by TTAPI's word list: Tuzi turbo draws it, as written.
    calls.length = 0;
    const prompts = [];
    globalThis.fetch = async (url, options = {}) => {
      const mode = String(url).includes('/turbo/mj/') ? 'turbo' : String(url).includes('ttapi') ? 'ttapi' : 'relax';
      calls.push(mode);
      if (options.body) prompts.push(JSON.parse(options.body).prompt);
      const [status, reply] = mode === 'relax' ? [400, { error:{ message:'Rate limit exceeded, please retry later' } }]
        : mode === 'ttapi' ? [400, { message:'banned prompt words：crotch' }] : [200, { code:1, result:'turbo-job' }];
      return new Response(JSON.stringify(reply), { status, headers:{ 'Content-Type':'application/json' } });
    };
    const limited = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId:'midjourney', prompt:'a wrestler, crotch', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
    const current = () => findGeneration(user.id, limited.data.tasks[0].id, scope);
    for (let index = 0; index < 5; index++) await __test.processGenerationTask(user.id, current());
    assert.deepEqual(calls, ['relax', 'relax', 'relax', 'ttapi', 'turbo']);
    assert.ok(prompts.every(prompt => prompt.startsWith('a wrestler, crotch')));
    assert.equal(current().providerTaskId, 'turbo-job');
    assert.equal(current().creditStatus, 'charged');
    assert.equal(walletOf(user.id).balance, 13);
  } finally {
    globalThis.fetch = originalFetch;
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});
