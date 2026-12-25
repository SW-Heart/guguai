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
import { createCanvas, loadImage } from '@napi-rs/canvas';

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

// The storage client may send its uploads in signed chunks: size, CRLF, bytes, CRLF.
function plainBody(req, body) {
  if (!/aws-chunked/.test(req.headers['content-encoding'] || '')) return body;
  const parts = [];
  for (let at = 0; at < body.length;) {
    const line = body.indexOf('\r\n', at), size = parseInt(body.toString('latin1', at, line), 16);
    if (!size) break;
    parts.push(body.subarray(line + 2, line + 2 + size));
    at = line + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

function picture(fill, area) {
  const canvas = createCanvas(300, 400), context = canvas.getContext('2d');
  context.fillStyle = fill; context.fillRect(0, 0, 300, 400);
  if (area) { context.fillStyle = area; context.fillRect(0, 0, 150, 200); }
  return canvas.toBuffer('image/png');
}

test('a masked picture travels from the open platform to the redrawing channel with its area cut out', { timeout:60_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'api-mask-'));
  const stored = new Map(), jobs = [];
  let upstreamBase = '';
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks), { pathname } = new URL(req.url, 'http://local');
    if (pathname.startsWith('/refs/')) {
      if (req.method === 'PUT') { stored.set(pathname, plainBody(req, body)); res.writeHead(200, { ETag:'"x"' }); return res.end(); }
      if (req.method === 'DELETE') { res.writeHead(204); return res.end(); }
      res.writeHead(stored.has(pathname) ? 200 : 404); return res.end(stored.get(pathname));
    }
    res.writeHead(200, { 'Content-Type':'application/json' });
    if (pathname === '/midjourney/image-edits/submit') { jobs.push(JSON.parse(body)); return res.end(JSON.stringify({ status:'SUCCESS', data:{ jobId:`job-${jobs.length}` } })); }
    res.end(JSON.stringify({ status:'ON_QUEUE', data:{ progress:'10' } }));
  });
  upstreamBase = await listen(upstream);
  const port = await freePort(), base = `http://127.0.0.1:${port}`, at = new Date().toISOString();
  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  insertUser({ id:'api-user', username:'api_user', role:'user', status:'active', passwordHash:await hashPassword('api-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt:at, updatedAt:at });
  closeDatabase({ checkpoint:true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'), stdio:['ignore', 'pipe', 'pipe'],
    env:{ ...process.env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), TTAPI_API_KEY:'test-key', TTAPI_API_BASE:upstreamBase, TUZI_DEFAULT_API_KEY:'tuzi-key', TUZI_API_BASE:upstreamBase, DUOMI_API_KEY:'',
      R2_REFERENCE_ACCESS_KEY_ID:'a', R2_REFERENCE_SECRET_ACCESS_KEY:'b', R2_REFERENCE_ENDPOINT:upstreamBase, R2_REFERENCE_BUCKET:'refs', R2_REFERENCE_PUBLIC_BASE_URL:`${upstreamBase}/refs`,
      API_PLATFORM_ENABLED:'true', API_SITE_HOSTS:'127.0.0.1', API_PUBLIC_BASE_URL:'', API_SITE_PORT:String(await freePort()), MEDIA_RETENTION_ENABLED:'0' },
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); });
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);
  let cookie = '';
  const call = async (pathname, body, { bearer, headers = {}, method = 'POST', host = base } = {}) => {
    const form = body instanceof FormData;
    const response = await fetch(`${host}${pathname}`, { method, headers:{ ...(form || !body ? {} : { 'Content-Type':'application/json' }), ...(bearer ? { Authorization:`Bearer ${bearer}` } : { Cookie:cookie }), ...headers }, ...(body ? { body:form ? body : JSON.stringify(body) } : {}) });
    cookie ||= (response.headers.getSetCookie?.() || []).find(value => value.startsWith('studio_session='))?.split(';')[0] || '';
    return { status:response.status, body:await response.json() };
  };
  assert.equal((await call('/api/auth/login', { identifier:'api_user', password:'api-password-123' })).status, 200);
  const bearer = (await call('/api/console/keys', { name:'生产环境' })).body.secret;
  const photo = picture('#3366cc'), mask = picture('#000', '#fff');

  const form = new FormData();
  for (const [name, value] of [['model', 'midjourney'], ['prompt', 'red dress'], ['size', '16:9']]) form.append(name, value);
  form.append('image', new Blob([photo], { type:'image/png' }), 'photo.png');
  form.append('mask', new Blob([mask], { type:'image/png' }), 'mask.png');
  const uploaded = await call('/v1/images/edits', form, { bearer });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  const { model, size, resolution, credits, n, mask:masked, edit } = uploaded.body;
  assert.deepEqual({ model, size, resolution, credits, n, masked, edit }, { model:'midjourney', size:'3:4', resolution:'1k', credits:5, n:4, masked:true, edit:undefined }, 'the picture sets the shape');
  for (let i = 0; i < 150 && !jobs.length; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual([jobs[0].type, jobs[0].mode, jobs[0].prompt], ['edit', 'fast', 'red dress --c 0 --s 100 --w 0 --v 8.2']);
  const sent = await loadImage(Buffer.from(await (await fetch(jobs[0].image)).arrayBuffer()));
  const context = createCanvas(300, 400).getContext('2d');
  context.drawImage(sent, 0, 0);
  assert.equal(context.getImageData(20, 20, 1, 1).data[3], 0);
  assert.deepEqual([...context.getImageData(250, 350, 1, 1).data], [0x33, 0x66, 0xcc, 255]);

  const inline = buffer => `data:image/png;base64,${buffer.toString('base64')}`;
  const request = { model:'midjourney-niji-8', prompt:'red dress', image:inline(photo), mask:inline(mask) };
  const options = { bearer, headers:{ 'Idempotency-Key':'mask-1' } };
  const first = await call('/v1/images/edits', request, options);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal((await call('/v1/images/edits', request, options)).body.id, first.body.id, 'a repeat makes nothing new');
  assert.equal((await call('/v1/images/edits', { ...request, mask:inline(picture('#fff', '#000')) }, options)).status, 409, 'another mask is another request');

  const refused = async (pathname, body) => { const reply = await call(pathname, { ...request, ...body }, { bearer }); assert.equal(reply.status, 400, JSON.stringify(reply.body)); return reply.body.error.param; };
  assert.equal(await refused('/v1/images/edits', { mask:inline(picture('#000')) }), 'mask');
  assert.equal(await refused('/v1/images/edits', { image:[inline(photo), inline(photo)] }), 'image');
  assert.equal(await refused('/v1/images/edits', { mask:[inline(mask), inline(mask)] }), 'mask');
  assert.equal(await refused('/v1/images/generations', { image:undefined }), 'mask');
  // The client sends the painted picture through the signed-in route.
  const desktop = { host:`http://localhost:${port}`, headers:{ 'X-GuGu-Desktop':'1', 'X-GuGu-Device-Id':'device-mask-1', 'X-GuGu-Workspace-Id':'workspace-mask-1' } };
  const painted = { modelId:'midjourney', prompt:'yellow dress', image:inline(photo), mask:inline(mask), sourceAssetId:'local-1', sourceGenerationId:'work-1', requestId:'client-mask-request' };
  const before = jobs.length;
  const made = await call('/api/generations/masked-edit', painted, desktop);
  assert.equal(made.status, 202, JSON.stringify(made.body));
  assert.equal(made.body.tasks.length, 4);
  const [task] = made.body.tasks;
  assert.deepEqual({ modelId:task.modelId, size:task.size, masked:task.midjourneyOptions.masked, version:task.midjourneyOptions.version, references:task.referenceAssetIds, source:task.maskedSource, cost:task.creditCost },
    { modelId:'midjourney', size:'3:4', masked:true, version:'9', references:['local-1'], source:{ generationId:'work-1' }, cost:5 });
  const again = await call('/api/generations/masked-edit', painted, desktop);
  assert.deepEqual(again.body.tasks.map(item => item.id), made.body.tasks.map(item => item.id), 'a repeat makes nothing new');
  assert.equal((await call('/api/generations/masked-edit', { ...painted, prompt:'green dress' }, desktop)).status, 409);
  const refusal = async body => { const reply = await call('/api/generations/masked-edit', { ...painted, requestId:'client-mask-refused', ...body }, desktop); assert.equal(reply.status, 400, JSON.stringify(reply.body)); return reply.body.error; };
  assert.match(await refusal({ mask:inline(picture('#000')) }), /涂出/);
  assert.match(await refusal({ prompt:' ' }), /想改成什么/);
  assert.match(await refusal({ modelId:'seedream-5.5' }), /模型/);
  assert.match(await refusal({ image:'' }), /换一张图片/);
  for (let i = 0; i < 150 && !jobs.some(job => job.prompt.startsWith('yellow')); i++) await new Promise(resolve => setTimeout(resolve, 100));
  const sentByClient = jobs.slice(before).filter(job => job.prompt.startsWith('yellow'));
  assert.equal(sentByClient.length, 1, 'the stored picture reached the channel once');
  assert.deepEqual((await call('/api/files', null, { ...desktop, method:'GET' })).body, [], 'the cut-out copy never shows up in the library');
  const balance = (await call('/api/auth/me', null, { method:'GET' })).body;
  assert.match(JSON.stringify(balance), /"(?:balance|credits)":85\b/, 'only the three accepted requests were charged');
});
