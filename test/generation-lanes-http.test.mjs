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
import { createReferenceImageFitter } from '../services/reference-image-fit.mjs';
import fs from 'node:fs/promises';

async function until(check, message, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(message());
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('submissions start at once, and pictures still being drawn do not hold up other jobs', { timeout:60_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'generation-lanes-'));
  const slow = [], quick = [];
  const upstream = createServer((req, res) => {
    req.resume();
    if (req.method === 'POST' && req.url.startsWith('/wj/')) { slow.push(res); return; } // answers when the test says so
    if (req.method === 'POST') { quick.push(req.url); res.writeHead(200, { 'Content-Type':'application/json' }); return res.end(JSON.stringify({ id:`up-${quick.length}` })); }
    res.writeHead(200, { 'Content-Type':'application/json' });
    res.end(JSON.stringify({ status:'processing' }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamBase = `http://127.0.0.1:${upstream.address().port}`;
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;

  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  const createdAt = new Date().toISOString();
  insertUser({ id:'lane-user', username:'lane_user', role:'user', status:'active', passwordHash:await hashPassword('lane-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt, updatedAt:createdAt });
  closeDatabase({ checkpoint:true });

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(YK|WJ|TUZI|TTAPI|DUOMI)_/.test(key)));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'),
    env:{
      ...env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), API_SITE_PORT:'0',
      API_PLATFORM_ENABLED:'true', API_SITE_HOSTS:'127.0.0.1', MEDIA_RETENTION_ENABLED:'0',
      WJ_IMAGE_KEY:'test-wj', WJ_API_BASE:`${upstreamBase}/wj`, DUOMI_API_KEY:'test-duomi', DUOMI_API_BASE:upstreamBase,
      // One picture slot, and polls far apart: only an immediate start passes.
      GENERATION_IMAGE_JOB_CONCURRENCY:'1', GENERATION_JOB_CONCURRENCY:'2', GENERATION_JOB_POLL_MS:'60000', GENERATION_RECOVERY_SWEEP_MS:'60000',
    },
    stdio:['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  t.after(async () => {
    child.kill('SIGKILL');
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    rmSync(dataDir, { recursive:true, force:true });
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  await until(() => output.includes(`GuGu AI: ${base}`), () => output, 15_000);

  const post = async (pathname, body, headers = {}) => {
    const response = await fetch(`${base}${pathname}`, { method:'POST', headers:{ 'Content-Type':'application/json', ...headers }, body:JSON.stringify(body) });
    return { status:response.status, headers:response.headers, body:await response.json() };
  };
  const login = await post('/api/auth/login', { identifier:'lane_user', password:'lane-password-123' });
  const cookie = login.headers.getSetCookie().find(value => value.startsWith('studio_session=')).split(';')[0];
  const { body:{ secret } } = await post('/api/console/keys', { name:'lanes' }, { Cookie:cookie });
  const generate = async model => {
    const result = await post('/v1/images/generations', { model, prompt:'一只猫' }, { Authorization:`Bearer ${secret}` });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };

  await generate('gpt-image-2.6');
  await generate('gpt-image-2.6');
  await until(() => slow.length === 1, () => `the first picture did not start: ${output}`);
  await generate('gpt-image-2');
  await until(() => quick.length === 1, () => `another model waited for the pictures: ${output}`);
  assert.equal(slow.length, 1, 'the second picture waits for the only picture slot');
  slow[0].writeHead(400, { 'Content-Type':'application/json' });
  slow[0].end(JSON.stringify({ error:{ message:'bad request' } }));
  await until(() => slow.length === 2, () => `the freed slot was not used at once: ${output}`);
});

test('only a few reference images are re-encoded at the same time', async () => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'fit-limit-'));
  try {
    const source = path.join(dir, 'big.png');
    await fs.writeFile(source, Buffer.alloc(2000));
    let running = 0, peak = 0, calls = 0;
    const fitter = createReferenceImageFitter({ executable:'ffmpeg', run:async (_command, args) => {
      peak = Math.max(peak, ++running);
      await new Promise(resolve => setTimeout(resolve, 10));
      running--;
      if (++calls === 1) throw new Error('broken picture');
      await fs.writeFile(args.at(-1), Buffer.alloc(10));
    } });
    const results = await Promise.allSettled(Array.from({ length:8 }, async (_, index) => {
      const target = path.join(dir, String(index));
      await fs.mkdir(target);
      return fitter.fitToBytes(source, 100, target);
    }));
    assert.equal(peak, 2);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 7, 'a failure gives its place back');
  } finally {
    await fs.rm(dir, { recursive:true, force:true });
  }
});
