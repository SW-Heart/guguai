import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { insertUser } from '../lib/store.mjs';
import { supports4k } from '../services/image-4k.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4590000000049454e44ae426082', 'hex');

async function listen(server) {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return `http://127.0.0.1:${server.address().port}`;
}

async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitForServer(child, base) {
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`测试服务启动超时：${output}`)), 15_000);
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      if (output.includes(`GuGu AI: ${base}`)) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', chunk => { output += chunk.toString(); if (process.env.API_TEST_DEBUG) process.stderr.write(chunk); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`测试服务退出 ${code}：${output}`)); });
  });
}

test('only finished V9 and V8.2 groups qualify for 4K, never drafts, Niji 8 or other channels', () => {
  const done = { upscalable:true };
  assert.equal(supports4k({ modelId:'midjourney', prompt:'a cat' }, done), true);
  assert.equal(supports4k({ modelId:'midjourney-v8.2', prompt:'a cat --tile' }, done), true);
  assert.equal(supports4k({ modelId:'midjourney', prompt:'a cat', midjourneyOptions:{ draft:true } }, done), false);
  assert.equal(supports4k({ modelId:'midjourney', prompt:'a cat --draft' }, done), false, 'a draft can also be typed');
  assert.equal(supports4k({ modelId:'midjourney-niji-8', prompt:'a cat' }, done), false);
  assert.equal(supports4k({ modelId:'midjourney', prompt:'a cat' }, {}), false, 'backup channels say nothing');
  assert.equal(supports4k({ modelId:'gpt-image-2', prompt:'a cat' }, done), false);
});

test('a Midjourney picture is upscaled to 4K once, from the client and the open platform', { timeout:90_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'image-4k-'));
  const jobs = {}, actions = [];
  let expired = false, next = 0, draftCount = 24;
  const buttons = labels => labels.map(label => ({ label, customId:label }));
  let upstreamBase = '';
  const upstream = createServer(async (req, res) => {
    if (req.url.endsWith('.png')) { res.writeHead(200, { 'Content-Type':'image/png', 'Content-Length':PNG.length }); return res.end(PNG); }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    res.writeHead(200, { 'Content-Type':'application/json' });
    if (body) {
      const id = String(++next), url = name => `${upstreamBase}/${id}-${name}.png`;
      if (/--draft/.test(body.prompt || '')) jobs[id] = { imageUrl:url(1), imageUrls:Array.from({ length:draftCount }, (_, index) => ({ url:url(index + 1) })), buttons:buttons(['U1', 'U2', 'U3', 'U4']) };
      else if (body.prompt) jobs[id] = { imageUrl:url('grid'), imageUrls:[1, 2, 3, 4].map(index => ({ url:url(index) })), buttons:buttons(['U1', 'U2', 'U3', 'U4', 'V1']) };
      else {
        actions.push(body);
        if (body.customId.startsWith('MJ::')) jobs[id] = { imageUrl:url('grid'), imageUrls:[1, 2, 3, 4].map(index => ({ url:url(index) })), buttons:buttons(['U1', 'U2', 'U3', 'U4']) };
        else jobs[id] = { imageUrl:url('single'), buttons:buttons(/^U\d$/.test(body.customId) ? ['Upscale (Subtle)', 'Upscale (Creative)'] : []).concat([{ label:'Vary (Strong)', customId:'MJ::JOB::high_variation::1::x::SOLO' }, { emoji:'⬇️', customId:'MJ::JOB::pan_down::1::x::SOLO' }]) };
      }
      return res.end(JSON.stringify({ code:1, result:id }));
    }
    const id = req.url.match(/task\/(\d+)\/fetch/)?.[1];
    res.end(JSON.stringify(expired ? { code:4, description:'task_no_found ' } : { id, status:'SUCCESS', progress:'100%', ...jobs[id] }));
  });
  upstreamBase = await listen(upstream);
  const objects = new Map();
  const storage = createServer(async (req, res) => {
    const key = req.url.split('?')[0], chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === 'PUT') { objects.set(key, Buffer.concat(chunks)); res.writeHead(200, { ETag:'"1"' }); return res.end(); }
    if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
    if (!objects.has(key)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { ETag:'"1"', 'Content-Type':'image/png', 'Content-Length':objects.get(key).length });
    res.end(req.method === 'HEAD' ? undefined : objects.get(key));
  });
  const storageBase = await listen(storage);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const at = new Date().toISOString();
  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  insertUser({ id:'api-user', username:'api_user', role:'user', status:'active', passwordHash:await hashPassword('api-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt:at, updatedAt:at });
  closeDatabase({ checkpoint:true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'), stdio:['ignore', 'pipe', 'pipe'],
    env:{ ...process.env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), TUZI_DEFAULT_API_KEY:'test-key', TUZI_API_BASE:upstreamBase, TTAPI_API_KEY:'', DUOMI_API_KEY:'', IMAGE_POLL_INTERVAL_MS:'50',
      R2_ACCESS_KEY_ID:'id', R2_SECRET_ACCESS_KEY:'secret', R2_ENDPOINT:storageBase, R2_BUCKET:'media',
      API_PLATFORM_ENABLED:'true', API_SITE_HOSTS:'127.0.0.1', API_PUBLIC_BASE_URL:'', API_SITE_PORT:String(await freePort()), MEDIA_RETENTION_ENABLED:'0' },
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    for (const server of [upstream, storage]) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);
  let cookie = '';
  const desktop = { 'X-GuGu-Desktop':'1', 'X-GuGu-Device-Id':'device-4k-test', 'X-GuGu-Workspace-Id':'workspace-4k-test' };
  const call = async (method, pathname, body, bearer, headers = {}) => {
    // The API host serves no client routes, so those use the other local name.
    const response = await fetch(`${bearer || !pathname.startsWith('/api/generations') ? base : base.replace('127.0.0.1', 'localhost')}${pathname}`, { method, headers:{ ...(body ? { 'Content-Type':'application/json' } : {}), ...(bearer ? { Authorization:`Bearer ${bearer}` } : { Cookie:cookie, ...desktop }), ...headers }, body:body ? JSON.stringify(body) : undefined });
    cookie ||= (response.headers.getSetCookie?.() || []).find(value => value.startsWith('studio_session='))?.split(';')[0] || '';
    return { status:response.status, body:await response.json().catch(() => null) };
  };
  assert.equal((await call('POST', '/api/auth/login', { identifier:'api_user', password:'api-password-123' })).status, 200);
  const secret = (await call('POST', '/api/console/keys', { name:'生产环境' })).body.secret;
  const finished = async id => {
    for (let i = 0; i < 60; i++) {
      const task = (await call('GET', `/v1/images/${id}`, null, secret)).body;
      if (['completed', 'failed'].includes(task.status)) return task;
      await new Promise(resolve => setTimeout(resolve, 600));
    }
    throw new Error('任务没有完成：' + JSON.stringify((await call('GET', `/v1/images/${id}`, null, secret)).body));
  };
  const generate = async (model, extra = {}) => finished((await call('POST', '/v1/images/generations', { model, prompt:'a cat', ...extra }, secret)).body.id);
  const upscale = (body, headers) => call('POST', '/v1/images/upscale', body, secret, headers);

  const clientTask = async id => (await call('GET', `/api/generations?ids=${id}`)).body.find(item => item.id === id);
  const clientDone = async id => { for (let i = 0; i < 60; i++) { const task = await clientTask(id); if (['completed', 'failed'].includes(task?.status)) return task; await new Promise(resolve => setTimeout(resolve, 600)); } throw new Error('任务没有完成'); };
  let other = '';
  const clientPicture = async () => {
    const submitted = await call('POST', '/api/generations', { type:'image', modelId:'midjourney-v8.2', prompt:'a dog', quantity:4, midjourneyOptions:{ version:'8.2', resolution:'1k', aspectRatio:'1:1' }, requestId:'client-4k-request' });
    assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
    other = submitted.body.tasks[2].id;
    return clientDone(submitted.body.tasks[1].id);
  };

  const model = (await call('GET', '/v1/models/midjourney', null, secret)).body;
  assert.deepEqual(model.upscale, { endpoint:'/v1/images/upscale', resolution:'4k', credits:2, yuan:0.2 });
  assert.equal((await call('GET', '/v1/models/midjourney-niji-8', null, secret)).body.upscale, undefined);
  assert.ok(!(await call('GET', '/v1/models', null, secret)).body.data.some(item => item.id === 'midjourney-4k'), '4K is not a model to generate with');

  const [source, niji, picture] = await Promise.all([generate('midjourney', { size:'3:4' }), generate('midjourney-niji-8'), clientPicture()]);
  assert.deepEqual(source.data.map(item => item.upscalable), [true, true, true, true], JSON.stringify(source));
  assert.deepEqual(niji.data.map(item => item.upscalable), [false, false, false, false]);

  const first = await upscale({ image_id:source.id, index:2 }, { 'Idempotency-Key':'four-k' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.credits, 2);
  const [one, two] = await Promise.all([upscale({ image_id:source.id, index:0 }), upscale({ image_id:source.id, index:0 })]);
  assert.equal(one.body.id, two.body.id, 'two requests at once make one picture');
  // The client uses the same service on its own pictures.
  assert.equal(picture.canUpscale4k, true);
  assert.ok(!JSON.stringify(picture).includes('midjourney4k'), 'internal details stay on the server');
  const large = await call('POST', '/api/generations/image-4k', { sourceGenerationId:picture.id });
  assert.equal(large.status, 202, JSON.stringify(large.body));
  assert.equal(large.body.existing, false);
  const [result, , largeTask] = await Promise.all([finished(first.body.id), finished(one.body.id), clientDone(large.body.tasks[0].id)]);
  assert.equal(result.status, 'completed', JSON.stringify(result));
  assert.deepEqual([result.model, result.n, result.size, result.resolution, result.source], ['midjourney-4k', 1, '3:4', '4k', { image_id:source.id, index:2 }]);
  assert.deepEqual(result.data.map(item => [item.index, Object.hasOwn(item, 'upscalable')]), [[0, false]]);
  assert.deepEqual(actions.map(item => item.customId).sort(), ['U1', 'U2', 'U3', 'Upscale (Subtle)', 'Upscale (Subtle)', 'Upscale (Subtle)']);

  // The same picture is never made or charged twice.
  assert.equal((await upscale({ image_id:source.id, index:2 }, { 'Idempotency-Key':'four-k' })).body.id, result.id);
  assert.equal((await upscale({ image_id:source.id, index:2 })).body.id, result.id);
  assert.equal((await upscale({ image_id:source.id, index:1 }, { 'Idempotency-Key':'four-k' })).body.error.code, 'idempotency_key_reused');
  assert.equal(actions.length, 6);

  // Deleting the 4K picture allows a new one.
  assert.equal((await call('DELETE', `/v1/images/${result.id}`, null, secret)).body.deleted, true);
  const again = await upscale({ image_id:source.id, index:2 });
  assert.notEqual(again.body.id, result.id);

  const refusal = async body => { const reply = await upscale(body); return [reply.status, reply.body.error.code, reply.body.error.param]; };
  assert.deepEqual(await refusal({ image_id:niji.id, index:0 }), [400, 'upscale_not_supported', 'image_id']);
  assert.deepEqual(await refusal({ image_id:one.body.id }), [400, 'upscale_not_supported', 'image_id'], 'a 4K picture is not enlarged again');
  assert.deepEqual(await refusal({ image_id:source.id, index:4 }), [400, 'invalid_parameter', 'index']);
  assert.deepEqual(await refusal({}), [400, 'invalid_parameter', 'image_id']);
  assert.deepEqual(await refusal({ image_id:'img_0123456789abcdef' }), [404, 'not_found', null]);

  assert.equal(largeTask.status, 'completed', JSON.stringify(largeTask));
  assert.deepEqual([largeTask.modelId, largeTask.prompt, largeTask.creditCost, largeTask.image4k, largeTask.canUpscale4k], ['midjourney-4k', 'a dog', 2, { sourceGenerationId:picture.id }, undefined]);
  const repeat = await call('POST', '/api/generations/image-4k', { sourceGenerationId:picture.id });
  const third = await call('POST', '/api/generations/image-4k', { sourceGenerationId:picture.id });
  assert.deepEqual([repeat.body.existing, repeat.body.tasks[0].id, third.body.balance], [true, largeTask.id, repeat.body.balance]);
  assert.equal((await call('POST', '/api/generations/image-4k', { sourceGenerationId:largeTask.id })).status, 409);
  assert.equal((await call('POST', '/api/generations/image-4k', { sourceGenerationId:'missing' })).status, 404);

  // Variations and panning make a new group of four, on Niji 8 as well.
  const followUp = (kind, body, headers) => call('POST', `/v1/images/${kind}`, body, secret, headers);
  assert.deepEqual([source, niji].map(task => task.data.every(item => item.variable)), [true, true]);
  // Let the 4K job above finish pressing its buttons first.
  await finished(again.body.id);
  const before = actions.length;
  const [varied, panned, clientVaried] = await Promise.all([
    followUp('vary', { image_id:source.id, index:3 }, { 'Idempotency-Key':'vary-one' }),
    followUp('pan', { image_id:niji.id, index:1, direction:'down' }),
    call('POST', '/api/generations/midjourney-action', { sourceGenerationId:picture.id, kind:'vary', requestId:'client-vary-request' }),
  ]);
  assert.equal(varied.status, 200, JSON.stringify(varied.body));
  assert.equal(clientVaried.status, 202, JSON.stringify(clientVaried.body));
  assert.equal((await followUp('vary', { image_id:source.id, index:3 }, { 'Idempotency-Key':'vary-one' })).body.id, varied.body.id);
  const repeated = await call('POST', '/api/generations/midjourney-action', { sourceGenerationId:picture.id, kind:'vary', requestId:'client-vary-request' });
  assert.deepEqual([repeated.body.existing, repeated.body.balance], [true, clientVaried.body.balance], 'the same request is charged once');
  assert.deepEqual(clientVaried.body.tasks.map(task => task.creditCost), [3, 0, 0, 0]);
  const [variedDone, pannedDone, clientVariedDone] = await Promise.all([finished(varied.body.id), finished(panned.body.id), clientDone(clientVaried.body.tasks[2].id)]);
  const shape = task => [task.status, task.model, task.n, task.size, task.resolution, task.action, task.direction, task.source, task.credits, task.data.map(item => [item.upscalable, item.variable])];
  assert.deepEqual(shape(variedDone), ['completed', 'midjourney', 4, '3:4', '1k', 'vary', undefined, { image_id:source.id, index:3 }, source.credits, Array(4).fill([true, true])]);
  assert.deepEqual(shape(pannedDone), ['completed', 'midjourney-niji-8', 4, '2:3', '1k', 'pan', 'down', { image_id:niji.id, index:1 }, niji.credits, Array(4).fill([false, true])]);
  assert.deepEqual([clientVariedDone.status, clientVariedDone.canVary, clientVariedDone.midjourneyAction], ['completed', true, { kind:'vary', sourceGenerationId:picture.id }]);
  assert.deepEqual(actions.slice(before).map(item => item.customId).filter(id => /^(?:U\d|MJ::)/.test(id)).sort(), ['MJ::JOB::high_variation::1::x::SOLO', 'MJ::JOB::high_variation::1::x::SOLO', 'MJ::JOB::pan_down::1::x::SOLO', 'U2', 'U2', 'U4']);
  const refused = async (kind, body) => { const reply = await followUp(kind, body); return [reply.status, reply.body.error.code, reply.body.error.param]; };
  assert.deepEqual(await refused('pan', { image_id:source.id }), [400, 'invalid_parameter', 'direction']);
  assert.deepEqual(await refused('vary', { image_id:one.body.id }), [400, 'action_not_supported', 'image_id'], 'a 4K picture has no variations');
  assert.deepEqual(await refused('vary', { image_id:'img_0123456789abcdef' }), [404, 'not_found', null]);

  // A draft group is 24 pictures for the price of one group, in the API and in the client.
  const drafted = await generate('midjourney-v8.2', { draft:true });
  assert.deepEqual([drafted.status, drafted.n, drafted.draft, drafted.data.length, new Set(drafted.data.map(item => item.url)).size], ['completed', 24, true, 24, 24], JSON.stringify(drafted).slice(0, 600));
  assert.deepEqual([drafted.data.map(item => item.index).at(-1), drafted.data.some(item => item.upscalable || item.variable)], [23, false]);
  assert.equal(drafted.credits, (await generate('midjourney-v8.2')).credits);
  const clientDrafts = (await call('POST', '/api/generations', { type:'image', modelId:'midjourney', prompt:'a fox', midjourneyOptions:{ resolution:'1k', aspectRatio:'1:1', draft:true }, requestId:'client-drafts' })).body.tasks;
  await clientDone(clientDrafts[23].id);
  const [leadDraft, lastDraft] = await Promise.all([clientTask(clientDrafts[0].id), clientTask(clientDrafts[23].id)]);
  assert.deepEqual(leadDraft.draftIds, clientDrafts.map(task => task.id));
  assert.deepEqual([lastDraft.draftGroupId, lastDraft.draftIds, lastDraft.creditStatus], [leadDraft.id, undefined, 'included']);
  assert.equal((await clientTask(picture.id)).draftGroupId, undefined);
  draftCount = 4;
  const short = await generate('midjourney-v8.2', { draft:true });
  assert.deepEqual([short.status, short.credits], ['failed', 0], 'a group with pictures missing is not charged');

  // Once the original is gone the credits come back and the button goes away.
  expired = true;
  const lost = await call('POST', '/api/generations/image-4k', { sourceGenerationId:other });
  const failed = await clientDone(lost.body.tasks[0].id);
  assert.deepEqual([failed.status, failed.creditStatus, failed.failure.message], ['failed', 'refunded', '这张图片已无法超分']);
  assert.equal((await clientTask(other)).canUpscale4k, undefined);
  assert.equal((await clientTask(other)).canVary, undefined);
  const lostVary = await finished((await followUp('vary', { image_id:source.id, index:1 })).body.id);
  assert.deepEqual([lostVary.status, lostVary.error.code, lostVary.credits], ['failed', 'ACTION_SOURCE_EXPIRED', 0]);
});
