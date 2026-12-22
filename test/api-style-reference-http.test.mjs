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

test('style references travel from the open platform to Midjourney apart from the content images', { timeout:60_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'api-style-'));
  const prompts = [];
  const upstream = createServer(async (req, res) => {
    if (req.url === '/result.png') { res.writeHead(200, { 'Content-Type':'image/png', 'Content-Length':PNG.length }); return res.end(PNG); }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(200, { 'Content-Type':'application/json' });
    if (req.url === '/relax/mj/submit/imagine') { prompts.push(JSON.parse(Buffer.concat(chunks)).prompt); return res.end(JSON.stringify({ code:1, result:String(prompts.length) })); }
    res.end(JSON.stringify({ status:'IN_PROGRESS', progress:'10%' }));
  });
  const upstreamBase = await listen(upstream);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const at = new Date().toISOString();
  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  insertUser({ id:'api-user', username:'api_user', role:'user', status:'active', passwordHash:await hashPassword('api-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt:at, updatedAt:at });
  closeDatabase({ checkpoint:true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'), stdio:['ignore', 'pipe', 'pipe'],
    env:{ ...process.env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), TUZI_DEFAULT_API_KEY:'test-key', TUZI_API_BASE:upstreamBase, TTAPI_API_KEY:'', DUOMI_API_KEY:'',
      API_PLATFORM_ENABLED:'true', API_SITE_HOSTS:'127.0.0.1', API_PUBLIC_BASE_URL:'', API_SITE_PORT:String(await freePort()), MEDIA_RETENTION_ENABLED:'0' },
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => upstream.close(resolve));
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);
  let cookie = '';
  const call = async (pathname, body, bearer) => {
    const response = await fetch(`${base}${pathname}`, { method:'POST', headers:{ 'Content-Type':'application/json', ...(bearer ? { Authorization:`Bearer ${bearer}` } : { Cookie:cookie }) }, body:JSON.stringify(body) });
    cookie ||= (response.headers.getSetCookie?.() || []).find(value => value.startsWith('studio_session='))?.split(';')[0] || '';
    return { status:response.status, body:await response.json() };
  };
  assert.equal((await call('/api/auth/login', { identifier:'api_user', password:'api-password-123' })).status, 200);
  const secret = (await call('/api/console/keys', { name:'生产环境' })).body.secret;
  const [person, style] = ['https://1.1.1.1/person.png', 'https://1.1.1.1/style.png'];
  const settled = async count => { for (let i = 0; i < 100 && prompts.length < count; i++) await new Promise(resolve => setTimeout(resolve, 100)); };

  const edited = await call('/v1/images/edits', { model:'midjourney-v8.2', prompt:'a cat', image:person, style_reference:[style, '2213253170'], style_weight:200 }, secret);
  assert.ok(edited.status < 300, JSON.stringify(edited.body));
  await settled(1);
  assert.match(prompts[0], /^https:\/\/1\.1\.1\.1\/person\.png a cat .*--sref https:\/\/1\.1\.1\.1\/style\.png 2213253170 --sw 200 --v 8\.2/);
  const generated = await call('/v1/images/generations', { model:'midjourney', prompt:'a dog', style_reference:2213253170 }, secret);
  assert.ok(generated.status < 300, JSON.stringify(generated.body));
  await settled(2);
  assert.match(prompts[1], /^a dog .*--sref 2213253170 --v 9/);

  const refused = async (pathname, body) => { const reply = await call(pathname, { model:'midjourney', prompt:'a cat', ...body }, secret); assert.equal(reply.status, 400, JSON.stringify(reply.body)); return reply.body.error.param; };
  assert.equal(await refused('/v1/images/edits', { style_reference:style }), 'image', 'a style image is not a picture to edit');
  assert.equal(await refused('/v1/images/generations', { style_reference:Array(5).fill(style) }), 'style_reference');
  assert.equal(await refused('/v1/images/generations', { style_reference:'cartoon' }), 'style_reference');
  assert.equal(await refused('/v1/images/generations', { model:'gpt-image-2.5', style_reference:style }), 'style_reference');
  assert.equal(prompts.length, 2);
});
