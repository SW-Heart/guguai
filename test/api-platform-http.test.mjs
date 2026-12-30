import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http, { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { insertUser } from '../lib/store.mjs';
import { createAnnouncement } from '../lib/notifications.mjs';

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

function rawRequest(base, pathname, { host, headers = {}, method = 'GET', payload } = {}) {
  const url = new URL(pathname, base);
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname:url.hostname, port:url.port, path:url.pathname + url.search, method, headers:{ ...headers, Host:host } }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status:response.statusCode, body }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

test('OpenAI-compatible API: keys, async image tasks, billing, logs and isolation', { timeout:90_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'api-platform-'));
  let upstreamSubmissions = 0;
  const upstreamBodies = [];
  const sunoSubmissions = [];
  let lyricsSubmissions = 0;
  const upstream = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/suno/submit/lyrics') {
      req.resume();
      return res.end(JSON.stringify({code:200,data:'lyrics-'+(++lyricsSubmissions)}));
    }
    if (req.method === 'POST' && req.url === '/api/suno/generate') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        sunoSubmissions.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type':'application/json' });
        res.end(JSON.stringify({ code:200, data:[{ task_id:`suno-${sunoSubmissions.length}-a` }, { task_id:`suno-${sunoSubmissions.length}-b` }] }));
      });
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/api/suno/feed')) {
      const id = new URL(req.url, 'http://local').searchParams.get('task_id');
      res.writeHead(200, { 'Content-Type':'application/json' });
      if (id.startsWith('lyrics-')) {
        const success = id !== 'lyrics-2';
        return res.end(JSON.stringify({code:200,data:{
          task_id:id, action:'lyrics', state:success?'succeeded':'error',
          data:success?{ret_a:{status:'complete',title:'雨夜',text:'路灯照着晚归的人'},ret_b:{status:'complete',title:'微光',text:'一行灯火等我回家'}}:null,
        }}));
      }
      return res.end(JSON.stringify({ code:200, data:[{ task_id:id, state:'error' }] }));
    }
    if (req.method === 'POST' && /^\/v1\/images\/(generations|edits)/.test(req.url)) {
      upstreamSubmissions++;
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        upstreamBodies.push(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type':'application/json' });
        res.end(JSON.stringify({ id:`up-${upstreamSubmissions}` }));
      });
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/v1/tasks/')) {
      res.writeHead(200, { 'Content-Type':'application/json' });
      return res.end(JSON.stringify({ status:'succeeded', image_url:`${upstreamBase}/result.png` }));
    }
    if (req.url === '/result.png') {
      res.writeHead(200, { 'Content-Type':'image/png', 'Content-Length':PNG.length });
      return res.end(PNG);
    }
    res.writeHead(404);
    res.end();
  });
  const upstreamBase = await listen(upstream);
  const port = await freePort();
  const apiSitePort = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const createdAt = new Date().toISOString();

  resetForTests();
  openDatabase({ file:path.join(dataDir, 'studio.db') });
  insertUser({ id:'api-user', username:'api_user', role:'user', status:'active', passwordHash:await hashPassword('api-password-123'), credits:10, creditBalanceMicro:10_000_000, creditHeldMicro:0, createdAt, updatedAt:createdAt });
  createAnnouncement({ title:'开放平台更新', content:'<p>内容</p>', status:'published', audience:'api' });
  closeDatabase({ checkpoint:true });

  const child = spawn(process.execPath, ['server.mjs'], {
    cwd:path.resolve(import.meta.dirname, '..'),
    env:{
      ...process.env,
      NODE_ENV:'development',
      DATA_DIR:dataDir,
      PORT:String(port),
      DUOMI_API_KEY:'test-duomi-key',
      DUOMI_API_BASE:upstreamBase,
      DUOMI_SUNO_API_BASE:upstreamBase,
      DUOMI_SUNO_LYRICS_API_BASE:upstreamBase,
      API_PLATFORM_ENABLED:'true',
      API_SITE_HOSTS:'127.0.0.1',
      API_PUBLIC_BASE_URL:'',
      API_SITE_PORT:String(apiSitePort),
      MEDIA_RETENTION_ENABLED:'0',
    },
    stdio:['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => upstream.close(resolve));
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);

  let cookie = '';
  const call = async (method, pathname, { body, bearer, headers = {}, redirect = 'manual' } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      redirect,
      headers:{
        ...(body ? { 'Content-Type':'application/json' } : {}),
        ...(bearer ? { Authorization:`Bearer ${bearer}` } : cookie ? { Cookie:cookie } : {}),
        ...headers,
      },
      body:body ? JSON.stringify(body) : undefined,
    });
    for (const value of response.headers.getSetCookie?.() ?? []) if (value.startsWith('studio_session=')) cookie = value.split(';')[0];
    const text = await response.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status:response.status, body:data, headers:response.headers };
  };

  const links = await rawRequest(base, '/api/public/site-links', { host:`localhost:${port}` });
  assert.deepEqual(JSON.parse(links.body), { apiSiteUrl:`http://localhost:${apiSitePort}`, websiteUrl:`http://localhost:${port}` }, 'the website and the API site link to each other in this environment');
  let localSite = null;
  for (let attempt = 0; attempt < 20 && !localSite; attempt++) {
    localSite = await rawRequest(`http://127.0.0.1:${apiSitePort}`, '/keys', { host:`localhost:${apiSitePort}` }).catch(() => null);
    if (!localSite) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.match(localSite.body, /<title>GuGu AI 开放平台<\/title>/, 'the local API port serves the console without a domain');
  const mainHome = await rawRequest(base, '/', { host:`localhost:${port}` });
  assert.doesNotMatch(mainHome.body, /<title>GuGu AI 开放平台<\/title>/);

  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /<title>[^<]*GuGu AI 开放平台<\/title>/);
  assert.match(page.body, /home-model-group/, 'the home page arrives with its models');
  assert.equal((await call('GET', '/api/generations')).status, 404, 'creator workspace APIs stay off the API site');
  const clientDownload = await call('GET', '/downloads/windows');
  assert.equal(clientDownload.status, 302, 'creators can download the client straight from the API site');
  assert.match(clientDownload.headers.get('location'), /\.exe$/);
  // The platform is its own front end: website pages and files never show
  // up on the API host, and platform files never show up on the website.
  for (const pathname of ['/dashboard', '/models', '/tasks', '/usage', '/docs/errors', '/docs/models/gpt-image-2']) {
    const view = await call('GET', pathname);
    assert.equal(view.status, 200, pathname);
    assert.match(view.body, /<title>[^<]*GuGu AI 开放平台<\/title>/, `${pathname} opens the platform, not the website`);
  }
  for (const pathname of ['/pricing', '/help', '/docs/nothing', '/docs/models/no-such-model', '/docs/%E0%A4%A']) {
    const view = await call('GET', pathname);
    assert.equal(view.status, 404, pathname);
    assert.match(view.body, /<title>页面不存在 · GuGu AI 开放平台<\/title>/, `${pathname} says so on the platform's own page`);
  }
  assert.match((await call('GET', '/sitemap.xml')).body, /\/docs\/models\/gpt-image-2<\/loc>/);
  assert.match((await call('GET', '/robots.txt')).body, /Sitemap: http/);
  assert.equal((await call('GET', '/styles/console.css?v=7')).status, 200);
  assert.equal((await call('GET', '/media/works/color-poster.webp?v=1')).status, 200, 'the home page shows the shared works');
  assert.equal((await call('GET', '/media/gugu-film.mp4')).status, 404, 'other website media stays on the website');
  for (const pathname of ['/marketing.css', '/home.html', '/app.js', '/guguadmin.html']) assert.equal((await call('GET', pathname)).status, 404, `${pathname} is a website file`);
  for (const pathname of ['/styles/console.css', '/js/app.js', '/api-console.html']) assert.equal((await rawRequest(base, pathname, { host:`localhost:${port}` })).status, 404, `${pathname} is not served by the website`);
  assert.notEqual((await rawRequest(base, '/api/console/overview', { host:`localhost:${port}` })).status, 200, 'console APIs stay on the API host');

  const catalog = await call('GET', '/api/public/api-models');
  assert.equal(catalog.status, 200);
  const gptImage = catalog.body.models.find(model => model.id === 'gpt-image-2');
  assert.ok(gptImage, 'available image models are listed');
  assert.ok(gptImage.parameters.some(param => param.name === 'size'));
  assert.equal(catalog.body.baseUrl, `${base}/v1`);

  assert.equal((await call('POST', '/api/auth/login', { body:{ identifier:'api_user', password:'api-password-123' } })).status, 200);
  const created = await call('POST', '/api/console/keys', { body:{ name:'生产环境' } });
  assert.equal(created.status, 201);
  const platformNotices = await call('GET', '/api/notifications');
  assert.deepEqual([platformNotices.body.items.map(item => item.title), platformNotices.body.unreadCount], [['开放平台更新'], 1]);
  const clientNotices = JSON.parse((await rawRequest(base, '/api/notifications', { host:`localhost:${port}`, headers:{ Cookie:cookie, 'X-GuGu-Desktop':'1' } })).body);
  assert.deepEqual([clientNotices.items, clientNotices.unreadCount], [[], 0], 'messages for the API platform stay off the website and client');
  const secret = created.body.secret;
  assert.match(secret, /^sk-gugu-/);
  assert.equal(created.body.key.hint.includes(secret), false, 'the full key is only returned once');

  const missing = await call('GET', '/v1/models');
  assert.equal(missing.status, 401);
  assert.equal(missing.body.error.code, 'missing_api_key');
  assert.equal((await call('GET', '/v1/models', { bearer:'sk-gugu-wrong' })).body.error.code, 'invalid_api_key');

  const preflight = await fetch(`${base}/v1/images/generations`, { method:'OPTIONS', headers:{ Origin:'https://example.com', 'Access-Control-Request-Headers':'authorization,content-type' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');

  const models = await call('GET', '/v1/models', { bearer:secret });
  assert.equal(models.status, 200);
  assert.equal(models.body.object, 'list');
  assert.ok(models.body.data.some(model => model.id === 'gpt-image-2' && model.object === 'model'));
  const detail = await call('GET', '/v1/models/gpt-image-2', { bearer:secret });
  assert.equal(detail.body.id, 'gpt-image-2');
  assert.ok(Array.isArray(detail.body.pricing));

  const badSize = await call('POST', '/v1/images/generations', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫', size:'7:3' } });
  assert.equal(badSize.status, 400);
  assert.equal(badSize.body.error.param, 'size');
  const wrongEndpoint = await call('POST', '/v1/videos', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫' } });
  assert.equal(wrongEndpoint.status, 400);
  assert.equal(wrongEndpoint.body.error.code, 'invalid_model_for_endpoint');
  const unknownModel = await call('POST', '/v1/images/generations', { bearer:secret, body:{ model:'no-such-model', prompt:'猫' } });
  assert.equal(unknownModel.status, 404);
  assert.equal(unknownModel.body.error.code, 'model_not_found');
  const privateReference = await call('POST', '/v1/images/edits', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫', image:'http://127.0.0.1:1/a.png' } });
  assert.equal(privateReference.status, 400);
  assert.equal(privateReference.body.error.code, 'invalid_reference');

  const form = new FormData();
  form.append('model', 'gpt-image-2');
  form.append('prompt', '把这张图改成水彩风格');
  form.append('image[]', new Blob([PNG], { type:'image/png' }), 'ref.png');
  const multipart = await fetch(`${base}/v1/images/edits`, { method:'POST', headers:{ Authorization:`Bearer ${secret}` }, body:form });
  const multipartBody = await multipart.json();
  // Test servers have no reference storage; the upload is parsed, validated
  // and then released without charging.
  assert.equal(multipart.status, 503, JSON.stringify(multipartBody));
  assert.equal(multipartBody.error.code, 'model_unavailable');
  const notImage = new FormData();
  notImage.append('model', 'gpt-image-2');
  notImage.append('prompt', '猫');
  notImage.append('image', new Blob(['<svg/>'], { type:'image/png' }), 'fake.png');
  const rejected = await fetch(`${base}/v1/images/edits`, { method:'POST', headers:{ Authorization:`Bearer ${secret}` }, body:notImage });
  assert.equal((await rejected.json()).error.param, 'image');

  const request = { model:'gpt-image-2', prompt:'一只在雨夜霓虹街头散步的橘猫', size:'16:9', n:1 };
  const task = await call('POST', '/v1/images/generations', { bearer:secret, body:request, headers:{ 'Idempotency-Key':'order-42' } });
  assert.equal(task.status, 200, JSON.stringify(task.body));
  assert.match(task.body.id, /^img_[a-f0-9]+$/);
  assert.equal(task.body.object, 'image');
  assert.ok(['queued', 'in_progress', 'completed'].includes(task.body.status));
  assert.deepEqual(task.body.data, task.body.status === 'completed' ? task.body.data : []);

  const replay = await call('POST', '/v1/images/generations', { bearer:secret, body:request, headers:{ 'Idempotency-Key':'order-42' } });
  assert.equal(replay.body.id, task.body.id, 'retrying with the same key returns the same task');
  const reused = await call('POST', '/v1/images/generations', { bearer:secret, body:{ ...request, prompt:'另一张' }, headers:{ 'Idempotency-Key':'order-42' } });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.error.code, 'idempotency_key_reused');

  let finished = task.body;
  for (let attempt = 0; attempt < 60 && !['completed', 'failed'].includes(finished.status); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    finished = (await call('GET', `/v1/images/${task.body.id}`, { bearer:secret })).body;
  }
  assert.equal(finished.status, 'completed', JSON.stringify(finished));
  assert.equal(finished.data.length, 1);
  assert.ok(finished.data[0].url.startsWith(`${base}/v1/images/${task.body.id}/content?index=0&token=`), finished.data[0].url);
  // The result link opens without an API key; a tampered or foreign link does not.
  const linked = await fetch(finished.data[0].url, { redirect:'manual' });
  assert.ok([200, 302].includes(linked.status), String(linked.status));
  const tampered = await fetch(`${finished.data[0].url.slice(0, -2)}xx`, { redirect:'manual' });
  assert.equal(tampered.status, 403);
  assert.equal((await tampered.json()).error.code, 'invalid_link');
  const token = new URL(finished.data[0].url).searchParams.get('token');
  assert.equal((await fetch(`${base}/v1/images/img_${'0'.repeat(32)}/content?token=${encodeURIComponent(token)}`)).status, 403);
  assert.equal((await fetch(`${base}/v1/images/${task.body.id}/content?index=0`)).status, 401, 'without a link token the key is still required');
  assert.equal(upstreamSubmissions, 1, 'idempotent retries never resubmit');


  const content = await call('GET', `/v1/images/${task.body.id}/content?index=0`, { bearer:secret });
  assert.ok([200, 302].includes(content.status));
  if (content.status === 302) assert.equal(content.headers.get('location'), `${upstreamBase}/result.png`);

  const listed = await call('GET', '/v1/images?limit=10', { bearer:secret });
  assert.equal(listed.body.object, 'list');
  assert.deepEqual(listed.body.data.map(item => item.id), [task.body.id]);
  assert.equal((await call('GET', '/v1/videos', { bearer:secret })).body.data.length, 0);

  const credits = await call('GET', '/api/credits');
  assert.equal(credits.body.balance, 10 - finished.credits, 'API usage draws on the shared balance');
  const redeem = await call('POST', '/api/credits/redeem', { body:{ code:'UNKNOWN-CODE' } });
  assert.equal(redeem.status, 409, 'the top-up page can redeem codes on the API site');
  assert.match(redeem.body.error, /兑换码无效/);
  const notices = await call('GET', '/api/notifications?limit=200&view=summary');
  assert.equal(notices.status, 200, 'the API site shows the same messages as the client');
  assert.ok(Array.isArray(notices.body.items));
  assert.equal(typeof notices.body.unreadCount, 'number');
  assert.equal((await call('POST', '/api/notifications/read-all', { body:{} })).status, 200);
  assert.equal((await call('GET', '/api/notifications/unknown-id')).status, 404);
  assert.equal((await call('POST', '/api/notifications/unknown-id/read', { body:{} })).status, 404);

  const limited = await call('POST', '/api/console/keys', { body:{ name:'限额', creditLimit:0.5 } });
  const overLimit = await call('POST', '/v1/images/generations', { bearer:limited.body.secret, body:request });
  assert.equal(overLimit.status, 429);
  assert.equal(overLimit.body.error.code, 'key_quota_exceeded');
  assert.equal((await call('GET', '/api/credits')).body.balance, 10 - finished.credits, 'rejected requests are not charged');

  assert.equal((await call('PATCH', `/api/console/keys/${limited.body.key.id}`, { body:{ status:'disabled' } })).status, 200);
  assert.equal((await call('GET', '/v1/models', { bearer:limited.body.secret })).body.error.code, 'api_key_disabled');
  assert.equal((await call('DELETE', `/api/console/keys/${limited.body.key.id}`)).status, 200);
  assert.equal((await call('GET', '/v1/models', { bearer:limited.body.secret })).body.error.code, 'invalid_api_key');

  const keys = await call('GET', '/api/console/keys');
  assert.deepEqual(keys.body.keys.map(key => key.name), ['生产环境']);
  assert.equal(keys.body.keys[0].usedCredits, finished.credits);

  const logs = await call('GET', '/api/console/logs');
  const creation = logs.body.logs.find(log => log.taskId === task.body.id && log.statusCode === 200 && log.method === 'POST');
  assert.ok(creation, 'task creation is logged');
  assert.equal(creation.model, 'gpt-image-2');
  assert.equal(creation.taskStatus.status, 'completed');
  assert.ok(logs.body.logs.some(log => log.errorCode === 'idempotency_key_reused'), 'failed requests are logged');
  assert.equal(logs.body.logs.some(log => log.method === 'GET' && log.statusCode < 400), false, 'successful reads are not logged');
  const errorsOnly = await call('GET', '/api/console/logs?outcome=error');
  assert.ok(errorsOnly.body.logs.length > 0 && errorsOnly.body.logs.every(log => log.statusCode >= 400));

  const overview = await call('GET', '/api/console/overview');
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.equal(overview.body.keys.active, 1);

  const taskList = await call('GET', '/api/console/tasks');
  assert.equal(taskList.status, 200, JSON.stringify(taskList.body));
  const consoleTask = taskList.body.tasks.find(item => item.id === task.body.id);
  assert.ok(consoleTask, 'API tasks appear in the console');
  assert.equal(consoleTask.status, 'completed');
  assert.equal(consoleTask.keyName, '生产环境');
  assert.deepEqual(consoleTask.outputs, [{ index:0, ready:true, mediaType:'image' }]);
  assert.equal((await call('GET', '/api/console/tasks?kind=video')).body.tasks.length, 0);
  assert.equal((await call('GET', `/api/console/tasks/${task.body.id}`)).body.task.model, 'gpt-image-2');
  const consoleContent = await call('GET', `/api/console/tasks/${task.body.id}/content?index=0`);
  assert.ok([200, 302].includes(consoleContent.status), 'results open with the console session');
  assert.equal((await call('GET', `/api/console/tasks/${task.body.id}/content?index=3`)).status, 400);
  assert.equal((await call('GET', '/api/console/tasks/img_0000000000000000')).status, 404);

  const usage = await call('GET', '/api/console/usage?days=7');
  assert.equal(usage.status, 200, JSON.stringify(usage.body));
  assert.equal(usage.body.daily.length, 7);
  assert.equal(usage.body.totals.credits, finished.credits, 'usage counts what was actually spent');
  assert.equal(usage.body.totals.tasks, 1);
  assert.ok(usage.body.totals.errors > 0, 'failed requests are counted');
  assert.equal(usage.body.daily.at(-1).credits, finished.credits, 'today carries today\'s spending');
  assert.equal(usage.body.models[0].id, 'gpt-image-2', 'models rank by spending');
  assert.equal(usage.body.models[0].credits, finished.credits);
  assert.ok(usage.body.models.some(row => row.id === 'no-such-model' && row.errors > 0 && row.credits === 0), 'failed calls count under the model they named');
  assert.ok(usage.body.keys.some(row => row.name === '生产环境' && row.credits === finished.credits));

  const desktopList = await rawRequest(base, '/api/generations?limit=50', { host:`localhost:${port}`, headers:{ Cookie:cookie, 'X-GuGu-Desktop':'1', 'X-GuGu-Device-Id':'desktop-device-1', 'X-GuGu-Workspace-Id':'desktop-workspace-1' } });
  assert.equal(desktopList.status, 200, desktopList.body);
  const desktopItems = JSON.parse(desktopList.body);
  assert.equal((desktopItems.items || desktopItems).length, 0, 'API output never appears in the desktop workspace');

  const removed = await call('DELETE', `/v1/images/${task.body.id}`, { bearer:secret });
  assert.deepEqual(removed.body, { id:task.body.id, object:'image.deleted', deleted:true });
  assert.equal((await call('GET', `/v1/images/${task.body.id}`, { bearer:secret })).status, 404);

  // A public reference link is passed to the provider as it is: no download,
  // no reference storage needed (this test server has none).
  const linkReference = 'https://example.com/assets/ref%20cat.png?sig=abc';
  const linkedTask = await call('POST', '/v1/images/edits', { bearer:secret, body:{ model:'gpt-image-2', prompt:'改成水彩风格', image:[linkReference] } });
  assert.equal(linkedTask.status, 200, JSON.stringify(linkedTask.body));
  for (let attempt = 0; attempt < 60 && !upstreamBodies.some(body => body.includes('example.com')); attempt++) await new Promise(resolve => setTimeout(resolve, 250));
  const forwarded = upstreamBodies.find(body => body.includes('example.com'));
  assert.ok(forwarded, 'the provider received the reference');
  assert.ok(forwarded.includes(linkReference) || forwarded.includes(JSON.stringify(linkReference).slice(1, -1)), forwarded);
  const httpReference = await call('POST', '/v1/images/edits', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫', image:'http://example.com/a.png' } });
  assert.equal(httpReference.status, 400);
  assert.equal(httpReference.body.error.code, 'invalid_reference');
  // Links into loopback, private networks or cloud metadata are never forwarded.
  for (const internal of ['https://127.0.0.1/x.png', 'https://169.254.169.254/x.png', 'https://[::1]/x.png', 'https://localhost/x.png', 'https://10.0.0.8/x.png', 'https://[::ffff:127.0.0.1]/x.png']) {
    const rejected = await call('POST', '/v1/images/edits', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫', image:internal } });
    assert.equal(rejected.status, 400, internal);
    assert.equal(rejected.body.error.code, 'invalid_reference', internal);
  }
  assert.ok(!upstreamBodies.some(body => /169\.254\.169\.254|127\.0\.0\.1\/x|localhost\/x/.test(body)));

  // Music: listed with per-song prices, created at /v1/music, billed per song
  // and refunded in full when every song fails.
  const sunoModel = (await call('GET', '/v1/models/suno-v6.1', { bearer:secret })).body;
  assert.equal(sunoModel.type, 'music');
  assert.equal(sunoModel.pricing[0].unit, 'song');
  assert.ok((await call('GET', '/api/public/api-models')).body.models.some(item => item.id === 'suno-v6.1-wild' && item.type === 'music'), 'the model plaza lists music models');
  assert.equal((await call('POST', '/v1/music', { bearer:secret, body:{ model:'gpt-image-2', prompt:'猫' } })).body.error.code, 'invalid_model_for_endpoint');
  assert.equal((await call('POST', '/v1/images/generations', { bearer:secret, body:{ model:'suno-v6.1', prompt:'歌' } })).body.error.code, 'invalid_model_for_endpoint');
  const oddSongs = await call('POST', '/v1/music', { bearer:secret, body:{ model:'suno-v6.1', prompt:'雨夜钢琴', n:3 } });
  assert.equal(oddSongs.status, 400);
  assert.equal(oddSongs.body.error.param, 'n');
  const balanceBeforeMusic = (await call('GET', '/api/credits')).body.balance;
  const musicRequest = { model:'suno-v6.1', mode:'custom', title:'雨夜街角', prompt:'[主歌]\n路灯把雨丝拉长', style:'城市流行，钢琴', vocal_gender:'female', n:2 };
  const song = await call('POST', '/v1/music', { bearer:secret, body:musicRequest, headers:{ 'Idempotency-Key':'song-1' } });
  assert.equal(song.status, 200, JSON.stringify(song.body));
  assert.match(song.body.id, /^music_[a-f0-9]+$/);
  assert.equal(song.body.object, 'music');
  assert.equal(song.body.n, 2);
  assert.equal(song.body.mode, 'custom');
  assert.equal(song.body.credits, sunoModel.pricing[0].credits * 2, 'each song is billed');
  assert.equal((await call('GET', '/api/credits')).body.balance, balanceBeforeMusic - song.body.credits);
  assert.equal((await call('POST', '/v1/music', { bearer:secret, body:musicRequest, headers:{ 'Idempotency-Key':'song-1' } })).body.id, song.body.id, 'retries return the same music task');
  let songTask = song.body;
  for (let attempt = 0; attempt < 120 && !['completed', 'failed'].includes(songTask.status); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    songTask = (await call('GET', `/v1/music/${song.body.id}`, { bearer:secret })).body;
  }
  assert.equal(songTask.status, 'failed', JSON.stringify(songTask));
  assert.deepEqual(songTask.data, []);
  assert.ok(songTask.error?.message);
  assert.equal(sunoSubmissions.length, 1, 'one provider request makes both songs');
  assert.equal(sunoSubmissions[0].tags, '城市流行，钢琴');
  assert.equal(sunoSubmissions[0].title, '雨夜街角');
  assert.equal(sunoSubmissions[0].metadata.vocal_gender, 'f');
  assert.equal((await call('GET', '/api/credits')).body.balance, balanceBeforeMusic, 'failed songs are refunded');
  assert.deepEqual((await call('GET', '/v1/music', { bearer:secret })).body.data.map(item => item.id), [song.body.id]);
  const consoleSongs = (await call('GET', '/api/console/tasks?kind=music')).body.tasks;
  assert.deepEqual(consoleSongs.map(item => item.id), [song.body.id]);
  assert.equal(consoleSongs[0].refunded, true);
  assert.deepEqual(consoleSongs[0].outputs.map(item => item.mediaType), ['music', 'music']);
  assert.equal((await call('GET', `/api/console/tasks/${song.body.id}`)).body.task.kind, 'music');
  assert.equal((await call('GET', `/v1/music/${song.body.id}/content?index=0`, { bearer:secret })).body.error.code, 'task_not_completed');
  assert.deepEqual((await call('DELETE', `/v1/music/${song.body.id}`, { bearer:secret })).body, { id:song.body.id, object:'music.deleted', deleted:true });
  assert.equal((await call('GET', `/v1/music/${song.body.id}`, { bearer:secret })).status, 404);
  const desktop = {Host:`localhost:${port}`, 'X-GuGu-Desktop':'1','X-GuGu-Device-Id':'desktop-device-1','X-GuGu-Workspace-Id':'desktop-workspace-1'};
  const lyricsUrl = '/api/music/lyrics';
  const lyricsRequest = {requestId:'write-lyrics-1',prompt:'写一首雨夜的歌'};
  async function desktopLyrics(method, pathname, {body, headers=desktop}={}) {
    const {Host:host,...scope} = headers;
    const payload = body && JSON.stringify(body);
    const result = await rawRequest(base,pathname,{method,host,payload,headers:{
      ...scope, Cookie:cookie,
      ...(payload?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{}),
    }});
    return {...result,body:JSON.parse(result.body)};
  }
  const start = () => desktopLyrics('POST',lyricsUrl,{body:lyricsRequest});
  const [first, repeated] = await Promise.all([start(),start()]);
  assert.equal(first.status,202,JSON.stringify(first.body));
  assert.equal(repeated.status,202,JSON.stringify(repeated.body));
  assert.equal(first.body.balance,balanceBeforeMusic-1);
  assert.equal(repeated.body.balance,first.body.balance);
  const changedPrompt = await desktopLyrics('POST',lyricsUrl,{body:{...lyricsRequest,prompt:'换成另一首晴天的歌'}});
  assert.equal(changedPrompt.status,409);
  async function lyricsResult(requestId) {
    const url = lyricsUrl+'?requestId='+requestId;
    for (let i=0;i<104;i++) {
      const result = await desktopLyrics('GET',url);
      assert.equal(result.status,200);
      if (['completed','failed'].includes(result.body.status)) return result.body;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.fail('lyrics did not finish');
  }
  assert.equal((await desktopLyrics('GET',lyricsUrl+'?requestId='+lyricsRequest.requestId,{headers:{...desktop,'X-GuGu-Workspace-Id':'desktop-workspace-2'}})).status,404);
  const lyrics = await lyricsResult(lyricsRequest.requestId);
  assert.equal(lyrics.lyrics.length,2);
  assert.equal(lyrics.lyrics[1].title,'微光');
  assert.equal(lyrics.balance,balanceBeforeMusic-1);
  assert.equal(lyricsSubmissions,1);
  const desktopGenerations = await desktopLyrics('GET','/api/generations');
  assert.equal(desktopGenerations.status,200);
  assert.ok(!desktopGenerations.body.some(item=>item.type==='lyrics'||item.modelId==='suno-lyrics'));
  const failedRequest = {...lyricsRequest,requestId:'write-lyrics-2'};
  assert.equal((await desktopLyrics('POST',lyricsUrl,{body:failedRequest})).status,202);
  const failure = await lyricsResult(failedRequest.requestId);
  assert.equal(failure.status,'failed');
  assert.equal(failure.refunded,true);
  assert.equal(failure.balance,balanceBeforeMusic-1);
  const history = await desktopLyrics('GET',lyricsUrl);
  assert.equal(history.status,200);
  assert.equal(history.body.items.length,1);
  assert.equal(history.body.items[0].prompt,lyricsRequest.prompt);
  assert.equal(history.body.items[0].lyrics.length,2);
  assert.equal(history.body.items[0].lyrics[1].title,'微光');
  assert.equal(history.body.items[0].ownerId,undefined);
  assert.equal(history.body.items[0].providerTaskId,undefined);
  const otherWorkspaceHistory = await desktopLyrics('GET',lyricsUrl,{headers:{...desktop,'X-GuGu-Workspace-Id':'desktop-workspace-2'}});
  assert.equal(otherWorkspaceHistory.status,200);
  assert.deepEqual(otherWorkspaceHistory.body.items,[]);

  // Cover/extend source audio is read before anything is charged.
  const balanceBeforeApiMusic = (await call('GET', '/api/credits')).body.balance;
  const privateAudio = await call('POST', '/v1/music', { bearer:secret, body:{ model:'suno-v6.1', audio_url:'https://127.0.0.1/a.mp3', action:'cover', prompt:'新歌词' } });
  assert.equal(privateAudio.status, 400, JSON.stringify(privateAudio.body));
  assert.equal(privateAudio.body.error.param, 'audio_url');
  assert.equal(privateAudio.body.error.code, 'invalid_reference');
  const missingStart = await call('POST', '/v1/music', { bearer:secret, body:{ model:'suno-v6.1', audio_url:'https://example.com/a.mp3', action:'extend', prompt:'接着唱' } });
  assert.equal(missingStart.body.error.param, 'continue_at');
  assert.equal((await call('GET', '/api/credits')).body.balance, balanceBeforeApiMusic);

  // AI lyrics through the API: its own endpoint, billed once, returned inline.
  assert.equal((await call('POST', '/v1/music/lyrics', { bearer:secret, body:{} })).body.error.param, 'prompt');
  const apiLyricsRequest = { prompt:'写一首雨夜晚归的民谣' };
  const written = await call('POST', '/v1/music/lyrics', { bearer:secret, body:apiLyricsRequest, headers:{ 'Idempotency-Key':'lyrics-key-1' } });
  assert.equal(written.status, 200, JSON.stringify(written.body));
  assert.match(written.body.id, /^lyrics_[a-f0-9]+$/);
  assert.equal(written.body.object, 'music.lyrics');
  assert.equal(written.body.prompt, apiLyricsRequest.prompt);
  assert.equal(written.body.credits, 1);
  assert.equal((await call('GET', '/api/credits')).body.balance, balanceBeforeApiMusic - 1);
  assert.equal((await call('POST', '/v1/music/lyrics', { bearer:secret, body:apiLyricsRequest, headers:{ 'Idempotency-Key':'lyrics-key-1' } })).body.id, written.body.id, 'retries return the same lyrics task');
  assert.equal((await call('POST', '/v1/music/lyrics', { bearer:secret, body:{ prompt:'别的歌' }, headers:{ 'Idempotency-Key':'lyrics-key-1' } })).body.error.code, 'idempotency_key_reused');
  let writtenTask = written.body;
  for (let attempt = 0; attempt < 120 && !['completed', 'failed'].includes(writtenTask.status); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    writtenTask = (await call('GET', `/v1/music/lyrics/${written.body.id}`, { bearer:secret })).body;
  }
  assert.equal(writtenTask.status, 'completed', JSON.stringify(writtenTask));
  assert.deepEqual(writtenTask.data, [{ index:0, title:'雨夜', text:'路灯照着晚归的人' }, { index:1, title:'微光', text:'一行灯火等我回家' }]);
  assert.equal(writtenTask.credits, 1);
  assert.equal(writtenTask.error, null);
  assert.equal((await call('GET', '/api/credits')).body.balance, balanceBeforeApiMusic - 1, 'lyrics are billed once');
  assert.deepEqual((await call('GET', '/v1/music/lyrics', { bearer:secret })).body.data.map(item => item.id), [written.body.id]);
  assert.ok(!(await call('GET', '/v1/music', { bearer:secret })).body.data.some(item => item.id === written.body.id), 'lyrics stay out of the song list');
  assert.equal((await call('GET', `/v1/music/${written.body.id}`, { bearer:secret })).status, 404);
  const consoleLyrics = (await call('GET', '/api/console/tasks?kind=lyrics')).body.tasks;
  assert.deepEqual(consoleLyrics.map(item => item.id), [written.body.id]);
  assert.deepEqual(consoleLyrics[0].outputs.map(item => item.text), ['路灯照着晚归的人', '一行灯火等我回家']);
  assert.equal((await call('GET', `/api/console/tasks/${written.body.id}`)).body.task.kind, 'lyrics');
  assert.equal((await desktopLyrics('GET', lyricsUrl)).body.items.length, 1, 'API lyrics stay out of the app history');
  assert.deepEqual((await call('DELETE', `/v1/music/lyrics/${written.body.id}`, { bearer:secret })).body, { id:written.body.id, object:'music.lyrics.deleted', deleted:true });
  assert.equal((await call('GET', `/v1/music/lyrics/${written.body.id}`, { bearer:secret })).status, 404);
});

test('API platform stays paused unless explicitly enabled', { timeout:30_000 }, async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'api-paused-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, NODE_ENV:'development', DATA_DIR:dataDir, PORT:String(port), API_SITE_HOSTS:'api.example.test', API_SITE_PORT:'0', MEDIA_RETENTION_ENABLED:'0' };
  delete env.API_PLATFORM_ENABLED;
  const child = spawn(process.execPath, ['server.mjs'], { cwd:path.resolve(import.meta.dirname, '..'), env, stdio:['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    rmSync(dataDir, { recursive:true, force:true });
  });
  await waitForServer(child, base);

  const models = await rawRequest(base, '/v1/models', { host:`127.0.0.1:${port}`, headers:{ Authorization:'Bearer sk-anything' } });
  assert.equal(models.status, 503);
  assert.equal(JSON.parse(models.body).error.code, 'api_paused');
  const consolePage = await rawRequest(base, '/keys', { host:'api.example.test' });
  assert.equal(consolePage.status, 503);
  assert.match(consolePage.body, /API 服务暂停使用/);
  const consoleApi = await rawRequest(base, '/api/console/keys', { host:'api.example.test' });
  assert.equal(consoleApi.status, 503);
  assert.equal((await rawRequest(base, '/api/public/site-links', { host:`127.0.0.1:${port}` })).status, 404);
  assert.equal((await rawRequest(base, '/api/public/api-models', { host:`127.0.0.1:${port}` })).status, 404);
  assert.equal((await rawRequest(base, '/', { host:`127.0.0.1:${port}` })).status, 200, 'the website itself keeps working');
});
