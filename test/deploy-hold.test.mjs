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
import { generationHoldActive, lostByRestart, prepareInterruptedResubmission, setGenerationHold } from '../services/generation-hold.mjs';

async function until(check, message, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(message());
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('a deployment waits for pictures being drawn and keeps new ones queued until after the restart', { timeout:60_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'deploy-hold-'));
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
  insertUser({ id:'hold-user', username:'hold_user', role:'user', status:'active', passwordHash:await hashPassword('hold-password-123'), credits:100, creditBalanceMicro:100_000_000, creditHeldMicro:0, createdAt, updatedAt:createdAt });
  closeDatabase({ checkpoint:true });

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(YK|WJ|TUZI|TTAPI|DUOMI)_/.test(key)));
  const cwd = path.resolve(import.meta.dirname, '..');
  const serverEnv = {
      ...env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), API_SITE_PORT:'0',
      API_PLATFORM_ENABLED:'true', API_SITE_HOSTS:'127.0.0.1', MEDIA_RETENTION_ENABLED:'0',
      WJ_IMAGE_KEY:'test-wj', WJ_API_BASE:`${upstreamBase}/wj`, DUOMI_API_KEY:'test-duomi', DUOMI_API_BASE:upstreamBase,
  };
  let output = '', child;
  const run = (args, onData) => {
    const process_ = spawn(process.execPath, args, { cwd, env:serverEnv, stdio:['ignore', 'pipe', 'pipe'] });
    for (const stream of [process_.stdout, process_.stderr]) stream.on('data', onData);
    return process_;
  };
  const startServer = async () => {
    output = '';
    child = run(['server.mjs'], chunk => { output += chunk; });
    await until(() => output.includes(`GuGu AI: ${base}`), () => output, 15_000);
  };
  const deployHold = (...args) => {
    const state = { text:'', code:null };
    run(['scripts/deploy-hold.mjs', ...args], chunk => { state.text += chunk; }).on('close', code => { state.code = code; });
    return state;
  };
  t.after(async () => {
    child.kill('SIGKILL');
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    rmSync(dataDir, { recursive:true, force:true });
  });
  await startServer();

  const post = async (pathname, body, headers = {}) => {
    const response = await fetch(`${base}${pathname}`, { method:'POST', headers:{ 'Content-Type':'application/json', ...headers }, body:JSON.stringify(body) });
    return { status:response.status, headers:response.headers, body:await response.json() };
  };
  const login = await post('/api/auth/login', { identifier:'hold_user', password:'hold-password-123' });
  const cookie = login.headers.getSetCookie().find(value => value.startsWith('studio_session=')).split(';')[0];
  const { body:{ secret } } = await post('/api/console/keys', { name:'hold' }, { Cookie:cookie });
  const generate = async model => {
    const result = await post('/v1/images/generations', { model, prompt:'一只猫' }, { Authorization:`Bearer ${secret}` });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };

  // A refused description is final. Any other refusal is tried again seconds
  // later, and that submission would be counted with the interrupted picture's.
  const reject = res => { res.writeHead(400, { 'Content-Type':'application/json' }); res.end(JSON.stringify({ error:{ message:'The prompt was rejected by the safety system' } })); };

  await generate('gpt-image-2.6');
  await until(() => slow.length === 1, () => `the first picture did not start: ${output}`);

  // A picture that takes too long cancels the deployment, and work goes on.
  const cancelled = deployHold('--timeout=1');
  await until(() => cancelled.code !== null, () => cancelled.text, 15_000);
  assert.equal(cancelled.code, 1, cancelled.text);
  await generate('gpt-image-2.6');
  await until(() => slow.length === 2, () => `the cancelled deployment still holds pictures: ${output}`);

  const hold = deployHold('--timeout=30');
  await until(() => hold.text.includes('等待 2 个任务'), () => hold.text, 15_000);
  await generate('gpt-image-2.6');
  reject(slow[0]);
  await until(() => hold.text.includes('等待 1 个任务'), () => hold.text, 5_000);
  assert.equal(hold.code, null, 'one picture is still being drawn');
  reject(slow[1]);
  await until(() => hold.code !== null, () => hold.text, 5_000);
  assert.equal(hold.code, 0, hold.text);
  assert.equal(slow.length, 2, 'the new picture stays queued');
  assert.doesNotMatch(output, /retry scheduled/, 'the refused pictures are finished');

  const stopped = new Promise(resolve => child.once('close', resolve));
  child.kill('SIGTERM');
  await stopped;
  assert.ok(!output.includes('优雅退出达到预算'), output);
  await startServer();
  await until(() => slow.length === 3, () => `the queued picture did not start after the restart: ${output}`, 10_000);
  assert.doesNotMatch(output, /submitted again/, 'a queued picture was not interrupted');

  // A server that dies anyway submits the lost picture again, but only once.
  const crash = async () => {
    const gone = new Promise(resolve => child.once('close', resolve));
    child.kill('SIGKILL');
    await gone;
    await startServer();
  };
  await crash();
  await until(() => slow.length === 4, () => `the interrupted picture was not submitted again: ${output}`, 10_000);
  assert.match(output, /interrupted generation submitted again/);
  await crash();
  await new Promise(resolve => setTimeout(resolve, 2_000));
  assert.equal(slow.length, 4, 'interrupted twice: not submitted a third time');
});

test('only generations without a way back are lost by a restart', () => {
  assert.equal(lostByRestart({ status:'running' }), true);
  assert.equal(lostByRestart({ status:'running', musicUploadId:'upload' }), true);
  for (const task of [null, { status:'completed' }, { status:'running', providerTaskId:'id' }, { status:'running', sourceUrl:'https://example.test/a.png' }, { status:'running', archivePending:true }]) assert.equal(lostByRestart(task), false);
});

test('an abandoned hold expires by itself', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hold-expiry-'));
  try {
    assert.equal(generationHoldActive(dir), false);
    setGenerationHold(dir, 1_000, 5_000);
    assert.equal(generationHoldActive(dir, 5_999), true);
    assert.equal(generationHoldActive(dir, 6_000), false);
  } finally { rmSync(dir, { recursive:true, force:true }); }
});

test('only a generation the previous process left unfinished is submitted again, once', () => {
  const startedAt = Date.parse('2026-12-29T05:25:45Z');
  const lost = { type:'image', status:'running', creditStatus:'charged', attemptStartedAt:'2026-12-29T05:24:59Z', generationRetryCount:1 };
  const task = { ...lost };
  assert.equal(prepareInterruptedResubmission(task, startedAt), true);
  assert.equal(task.generationRetryCount, 1);
  assert.equal(task.creditStatus, 'charged');
  assert.equal(prepareInterruptedResubmission(task, startedAt), false);
  for (const change of [
    { status:'queued' }, { status:'failed' }, { providerTaskId:'id' }, { sourceUrl:'https://example.test/a.png' },
    { submissionUncertain:true }, { attemptStartedAt:'2026-12-29T05:26:00Z' }, { type:'audio' },
  ]) assert.equal(prepareInterruptedResubmission({ ...lost, ...change }, startedAt), false, JSON.stringify(change));
  for (const mark of ['speechStartedAt', 'musicStartedAt', 'lyricsStartedAt']) {
    const audio = { ...lost, type:mark === 'lyricsStartedAt' ? 'lyrics' : 'audio', [mark]:'2026-12-29T05:25:00Z' };
    assert.equal(prepareInterruptedResubmission(audio, startedAt), true);
    assert.equal(audio[mark], undefined);
  }
});
