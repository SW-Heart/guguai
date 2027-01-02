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


test('our own account redraws a painted area, and only that area of its drawing is kept', { timeout:60_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'own-mask-'));
  const stored = new Map(), jobs = [], ttapi = [];
  let upstreamBase = '', refuse = false;
  // The whole drawing is a little brighter than the original, and green where it was asked to draw.
  const grid = () => {
    const canvas = createCanvas(600, 800), context = canvas.getContext('2d');
    context.fillStyle = '#4272d8'; context.fillRect(0, 0, 600, 800);
    context.fillStyle = '#00c000';
    for (const [x, y] of [[0, 0], [300, 0], [0, 400], [300, 400]]) context.fillRect(x, y, 150, 200);
    return canvas.toBuffer('image/png');
  };
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks), { pathname } = new URL(req.url, 'http://local');
    if (/^\/(refs|media)\//.test(pathname)) {
      if (req.method === 'PUT') { stored.set(pathname, plainBody(req, body)); res.writeHead(200, { ETag:'"x"' }); return res.end(); }
      if (req.method === 'DELETE') { res.writeHead(204); return res.end(); }
      res.writeHead(stored.has(pathname) ? 200 : 404); return res.end(stored.get(pathname));
    }
    if (pathname === '/grid.png') { res.writeHead(200, { 'Content-Type':'image/png' }); return res.end(grid()); }
    res.writeHead(200, { 'Content-Type':'application/json' });
    if (pathname.endsWith('/mj/submit/imagine')) { jobs.push({ pathname, ...JSON.parse(body) }); return res.end(JSON.stringify(refuse ? { code:24, description:'消息包含敏感词汇' } : { code:1, result:`own-${jobs.length}` })); }
    if (pathname.includes('/mj/task/')) return res.end(JSON.stringify({ status:'SUCCESS', progress:'100%', startTime:1, imageUrl:`${upstreamBase}/grid.png`, buttons:[1, 2, 3, 4].map(n => ({ label:`U${n}`, customId:`MJ::JOB::upsample::${n}::x` })) }));
    if (pathname === '/midjourney/image-edits/submit') { ttapi.push(JSON.parse(body)); return res.end(JSON.stringify({ status:'SUCCESS', data:{ jobId:`job-${ttapi.length}` } })); }
    res.end(JSON.stringify({ status:'ON_QUEUE', data:{ progress:'10' } }));
  });
  upstreamBase = await listen(upstream);
  const port = await freePort(), base = `http://127.0.0.1:${port}`, at = new Date().toISOString();
  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  insertUser({ id:'own-user', username:'own_user', role:'user', status:'active', passwordHash:await hashPassword('own-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt:at, updatedAt:at });
  closeDatabase({ checkpoint:true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'), stdio:['ignore', 'pipe', 'pipe'],
    env:{ ...process.env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), MJAPI_API_KEY:'own-key', MJAPI_API_BASE:upstreamBase, TTAPI_API_KEY:'test-key', TTAPI_API_BASE:upstreamBase, TUZI_DEFAULT_API_KEY:'', DUOMI_API_KEY:'', APILIO_API_KEY:'',
      R2_ACCESS_KEY_ID:'a', R2_SECRET_ACCESS_KEY:'b', R2_ENDPOINT:upstreamBase, R2_BUCKET:'media',
      R2_REFERENCE_ACCESS_KEY_ID:'a', R2_REFERENCE_SECRET_ACCESS_KEY:'b', R2_REFERENCE_ENDPOINT:upstreamBase, R2_REFERENCE_BUCKET:'refs', R2_REFERENCE_PUBLIC_BASE_URL:`${upstreamBase}/refs`, MEDIA_RETENTION_ENABLED:'0' },
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); });
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);
  let cookie = '';
  const call = async (pathname, body) => {
    const response = await fetch(`http://localhost:${port}${pathname}`, { method:body ? 'POST' : 'GET', headers:{ Cookie:cookie, 'X-GuGu-Desktop':'1', 'X-GuGu-Device-Id':'device-mask-1', 'X-GuGu-Workspace-Id':'workspace-mask-1', ...(body ? { 'Content-Type':'application/json' } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) });
    cookie ||= (response.headers.getSetCookie?.() || []).find(value => value.startsWith('studio_session='))?.split(';')[0] || '';
    return { status:response.status, body:await response.json() };
  };
  assert.equal((await call('/api/auth/login', { identifier:'own_user', password:'own-password-123' })).status, 200);
  const inline = buffer => `data:image/png;base64,${buffer.toString('base64')}`;
  const request = { modelId:'midjourney', prompt:'green grass', image:inline(picture('#3366cc')), mask:inline(picture('#000', '#fff')), sourceAssetId:'local-1', requestId:'own-mask-request' };
  const made = await call('/api/generations/masked-edit', request);
  assert.equal(made.status, 202, JSON.stringify(made.body));
  const outputs = () => [...stored].filter(([name]) => name.startsWith('/media/') && /generation-/.test(name));
  for (let i = 0; i < 300 && outputs().length < 4; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(outputs().length, 4, 'all four pictures were stored');
  assert.match(jobs[0].pathname, /^\/relax\/mj\//);
  const [, link] = jobs[0].prompt.match(/^Fill the solid magenta area with: green grass\. .* --ar 3:4 .*--edit (\S+) --v 8\.2$/);
  const pixels = async buffer => { const image = await loadImage(buffer), context = createCanvas(image.width, image.height).getContext('2d'); context.drawImage(image, 0, 0); return (x, y) => [...context.getImageData(x, y, 1, 1).data]; };
  const sent = await pixels(Buffer.from(await (await fetch(link)).arrayBuffer()));
  assert.deepEqual([sent(20, 20), sent(250, 350)], [[255, 0, 255, 255], [0x33, 0x66, 0xcc, 255]]);
  for (const [, buffer] of outputs()) {
    const result = await pixels(buffer);
    assert.deepEqual(result(250, 350), [0x33, 0x66, 0xcc, 255], 'outside, the original stays as it was');
    const [red, green, blue] = result(60, 60);
    assert.ok(green > 120 && red < 60 && blue < 60, `the area was redrawn: ${[red, green, blue]}`);
  }
  assert.equal(ttapi.length, 0);
  let tasks = [];
  for (let i = 0; i < 50 && !tasks.length; i++) { tasks = (await call('/api/generations')).body; tasks = (tasks.tasks || tasks.items || tasks).filter(item => item.status === 'completed'); await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(tasks.length && tasks.every(item => !item.canUpscale4k && !item.canVary), 'nothing is offered that would work on the whole drawing');

  // A refusal hands the job, with its area cut out, to the other channel.
  refuse = true;
  assert.equal((await call('/api/generations/masked-edit', { ...request, prompt:'yellow sand', requestId:'own-mask-refused' })).status, 202);
  for (let i = 0; i < 300 && !ttapi.length; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.match(ttapi[0].prompt, /^yellow sand --c 0/);
  assert.equal((await pixels(Buffer.from(await (await fetch(ttapi[0].image)).arrayBuffer())))(20, 20)[3], 0);
});
