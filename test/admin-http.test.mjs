import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { adjustCredits, chargeGenerationMicro, refundGenerationMicro, configureLedger, reserveLlmCredits, settleLlmCredits } from '../lib/ledger.mjs';
import { llmRatesFromEnv } from '../lib/billing.mjs';
import { appendSystemEvent } from '../lib/audit.mjs';
import { insertUser } from '../lib/store.mjs';
import { DEFAULT_MODEL_ROUTES } from '../lib/model-routes.mjs';

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}

async function waitForServer(child, port) {
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`测试服务启动超时：${output}`)), 10_000);
    const onData = chunk => {
      output += chunk.toString();
      if (output.includes(`GuGu AI: ${base}`)) { clearTimeout(timer); resolve(base); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', chunk => { output += chunk.toString(); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`测试服务退出 ${code}：${output}`)); });
  });
}

function client(base) {
  let cookie = '';
  const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const requestHeaders = { ...headers };
    if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
    if (cookie) requestHeaders.Cookie = cookie;
    const response = await fetch(base + path, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    let data = {};
    try { data = await response.json(); } catch {}
    return { response, data, cookie };
  };
  return { call, get cookie() { return cookie; }, set cookie(value) { cookie = value; } };
}

test('admin HTTP permissions and core workflows', async t => {
  // Keep the startup catalog probe local so real provider responses cannot
  // overwrite the route availability used by these HTTP assertions.
  let textTestFails=false;
  const catalog = createServer((_req, res) => {
    if(_req.url==='/v1/chat/completions'){
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(textTestFails?{error:{message:'unavailable'}}:{choices:[{message:{content:'你好'},finish_reason:'stop'}]}));return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [
      ...DEFAULT_MODEL_ROUTES.map(route => ({ id: route.upstreamModelId })),
      { id: 'http-test-upstream' }, { id: 'http-test-1080p' },
      ...['wan-3.0-value', 'seedance-2.0-mini', 'seedance-2.0-mini-value', 'seedance-2.0-value', 'seedance-2.5-value', 'seedance-2.0-fast', 'seedance-2.0-fast-value'].map(id => ({ id: `http-${id}` })),
    ] }));
  });
  await new Promise(resolve => catalog.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => catalog.close(resolve)));
  const catalogBase = `http://127.0.0.1:${catalog.address().port}`;
  const workDir = mkdtempSync(path.join(tmpdir(), 'admin-http-'));
  const port = await freePort();
  const adminId = randomUUID();
  const refundedUserId = randomUUID();
  const phoneUserId = randomUUID();
  const adminPassword = 'admin-http-password-123';
  resetForTests();
  openDatabase({ file: path.join(workDir, 'studio.db') });
  const createdAt = new Date().toISOString();
  insertUser({ id: adminId, username: 'http_admin', role: 'admin', status: 'active', passwordHash: await hashPassword(adminPassword), credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: refundedUserId, username: 'refunded_user', nickname: '退款用户', role: 'user', status: 'active', passwordHash: 'scrypt:x:y', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: phoneUserId, username: '13800138000', phoneNumber: '13800138000', nickname: '手机号用户', role: 'user', status: 'active', passwordHash: 'scrypt:x:y', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  await adjustCredits(refundedUserId, 10_000_000, { actorUserId: adminId, idempotencyKey: 'seed-refund-user-balance', reasonCode: 'promotion' });
  await chargeGenerationMicro(refundedUserId, 'failed-generation-refund', 5_000_000);
  await refundGenerationMicro(refundedUserId, 'failed-generation-refund', 5_000_000);
  const taskId = 'admin-task-filter';
  sql(`INSERT INTO generations(id, user_id, type, status, created_at, updated_at, doc_json)
       VALUES(:id, :userId, 'video', 'failed', :createdAt, :createdAt, :docJson)`)
    .run({ id: taskId, userId: refundedUserId, createdAt, docJson: JSON.stringify({ id: taskId, status: 'failed' }) });
  const pictureIds = [0, 1, 2, 3].map(index => `admin-mj-${index}`);
  pictureIds.forEach((id, index) => sql(`INSERT INTO generations(id, user_id, type, status, credit_status, model_id, created_at, updated_at, doc_json)
       VALUES(:id, :userId, 'image', 'completed', :credit, 'midjourney', :createdAt, :createdAt, :docJson)`)
    .run({ id, userId: phoneUserId, credit: index ? 'included' : 'charged', createdAt, docJson: JSON.stringify({ id, midjourneyOutputIndex: index, midjourneyOutputIds: pictureIds, midjourneyPrimaryId: pictureIds[0] }) }));
  await chargeGenerationMicro(refundedUserId, taskId, 1_000_000);
  await refundGenerationMicro(refundedUserId, taskId, 1_000_000);
  configureLedger({ llmRates:llmRatesFromEnv({ LLM_CACHE_READ_PRICE_YUAN_PER_MILLION:'0.3', LLM_CACHE_CREATION_PRICE_YUAN_PER_MILLION:'3.75' }), llmProtocol:'openai-compatible', llmModel:'cache-test' });
  await adjustCredits(phoneUserId, 1_000_000, { actorUserId:adminId, idempotencyKey:'seed-cache-user-balance', reasonCode:'promotion' });
  await reserveLlmCredits(phoneUserId, 'http-cached-usage', 1_000_000);
  await settleLlmCredits(phoneUserId, 'http-cached-usage', { model:'cache-test', usage:{ inputTokens:1000, outputTokens:20, cacheReadTokens:600, cacheCreationTokens:300 } });
  sql(`INSERT INTO llm_usage(id, user_id, status, model, input_tokens, output_tokens, charged_micro, created_at, doc_json)
       VALUES('http-legacy-usage', :userId, 'settled', 'cache-test', 100, 20, 4200, :createdAt, '{}')`).run({userId:phoneUserId, createdAt});
  appendSystemEvent({ level: 'error', category: 'generation', userId: refundedUserId, generationId: taskId, message: '任务失败测试日志' });
  appendSystemEvent({ level: 'info', category: 'client_log', userId: refundedUserId, message: '客户端日志测试', details: { size: 10 } });
  const paymentDoc = JSON.stringify({ source: 'admin-http-test' });
  sql(`INSERT INTO alipay_payment_orders(out_trade_no, user_id, status, subject, total_amount_fen, credits_micro, refunded_amount_fen, alipay_trade_no, paid_at, created_at, updated_at, doc_json)
       VALUES('ORDER-PAID-1', :userId, 'PAID', 'GuGu AI 50 积分', 500, 50000000, 0, 'ALI-PAID-1', '2026-08-20T10:00:00.000Z', '2026-08-20T09:59:00.000Z', '2026-08-20T10:00:00.000Z', :docJson),
             ('ORDER-REFUNDED-1', :userId, 'REFUNDED', 'GuGu AI 20 积分', 200, 20000000, 200, 'ALI-REFUNDED-1', '2026-08-21T10:00:00.000Z', '2026-08-21T09:59:00.000Z', '2026-08-21T10:00:00.000Z', :docJson),
             ('ORDER-PENDING-1', :userId, 'PENDING_PAYMENT', 'GuGu AI 10 积分', 100, 10000000, 0, NULL, NULL, '2026-08-22T09:59:00.000Z', '2026-08-22T09:59:00.000Z', :docJson)`)
    .run({ userId: refundedUserId, docJson: paymentDoc });
  closeDatabase({ checkpoint: false });

  const child = spawn(process.execPath, ['server.mjs'], { cwd: path.resolve(new URL('..', import.meta.url).pathname), env: { ...process.env, NODE_ENV: 'development', GUGU_TEST_ALLOW_BROWSER_WORKSPACE:'1', PASSWORD_SIGNUP_ENABLED:'1', AGENT_API_BASE:catalogBase, AGENT_API_KEY:'test-text', AGENT_MODEL:'gpt-4o', AGENT_MODELS:'gpt-4o', DIW_API_BASE:catalogBase, WJ_API_BASE:catalogBase, CNTCN_API_BASE:catalogBase, DIW_KEY:'test-diw', DUOMI_API_KEY:'test-duomi', TUZI_DEFAULT_API_KEY:'test-tuzi', AUTODL_COMFYUI_KEY:'test-autodl', TTAPI_API_KEY:'test-ttapi', OAIAPI_GEMINI_KEY:'test-gemini', OAIAPI_VEO_KEY:'test-veo', DATA_DIR: workDir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGTERM'); rmSync(workDir, { recursive: true, force: true }); });
  const base = await waitForServer(child, port);
  function markRouteAvailable(id = null) {
    openDatabase({file:path.join(workDir, 'studio.db')});
    if (id) sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({id});
    else sql("UPDATE model_routes SET catalog_status='available'").run();
    closeDatabase({checkpoint:false});
  }
  markRouteAvailable();

  const admin = client(base);
  const unauth = await admin.call('/api/admin/auth/session');
  assert.equal(unauth.response.status, 401);
  assert.equal((await admin.call('/api/admin/payment-orders')).response.status, 401);
  const page = await fetch(`${base}/guguadmin`);
  assert.equal(page.status, 200);
  const adminHtml = await page.text();
  assert.match(adminHtml, /管理后台/);
  assert.match(adminHtml, /guguadmin\.js\?v=125/);

  const login = await admin.call('/api/admin/auth/login', { method: 'POST', headers: { Origin: base }, body: { username: 'http_admin', password: adminPassword } });
  assert.equal(login.response.status, 200);
  assert.ok(login.data.csrfToken);
  const csrf = login.data.csrfToken;
  const textCatalog=await admin.call('/api/admin/text-models');
  assert.equal(textCatalog.response.status,200);
  const textInput={expectedVersion:textCatalog.data.version,items:[{id:'gpt-4o',label:'GPT 4o',enabled:true,sortOrder:10,contextWindow:256000,inputYuanPerMillion:2,outputYuanPerMillion:6,cacheReadYuanPerMillion:1,cacheCreationYuanPerMillion:2}]};
  assert.equal((await admin.call('/api/admin/text-models',{method:'PUT',body:textInput})).response.status,403);
  const savedTexts=await admin.call('/api/admin/text-models',{method:'PUT',headers:{Origin:base,'X-CSRF-Token':csrf},body:textInput});
  assert.equal(savedTexts.response.status,200,JSON.stringify(savedTexts.data));
  assert.equal(savedTexts.data.items[0].label,'GPT 4o');
  assert.equal((await admin.call('/api/admin/text-models',{method:'PUT',headers:{Origin:base,'X-CSRF-Token':csrf},body:textInput})).response.status,409);


  const testedText=await admin.call('/api/admin/text-models/test',{method:'POST',headers:{Origin:base,'X-CSRF-Token':csrf},body:{id:'gpt-4o',expectedVersion:savedTexts.data.version}});
  assert.equal(testedText.response.status,200,JSON.stringify(testedText.data));
  assert.equal(testedText.data.passed,true);
  assert.ok(testedText.data.items[0].testedAt);
  assert.equal(testedText.data.message,'测试成功，模型已可用');
  textTestFails=true;
  const failedText=await admin.call('/api/admin/text-models/test',{method:'POST',headers:{Origin:base,'X-CSRF-Token':csrf},body:{id:'gpt-4o',expectedVersion:testedText.data.version}});
  assert.equal(failedText.response.status,200);
  assert.equal(failedText.data.passed,false);
  assert.equal(failedText.data.items[0].testedAt,null);

  const checked = await admin.call('/api/admin/prompt-precheck');
  assert.equal(checked.response.status, 200, JSON.stringify(checked.data));
  assert.ok(checked.data.filterWords.some(row => row.term === 'bath' && row.scope === 'channel:ttapi' && row.enabled));
  const switchWord = (body, headers = { Origin: base, 'X-CSRF-Token': csrf }) => admin.call('/api/admin/prompt-filter', { method:'PATCH', headers, body });
  assert.equal((await switchWord({ term:'bath', scope:'channel:ttapi', enabled:false }, {})).response.status, 403);
  assert.equal((await switchWord({ term:'absent', scope:'channel:ttapi', enabled:false })).response.status, 404);
  const switched = await switchWord({ term:'bath', scope:'channel:ttapi', enabled:false });
  assert.equal(switched.data.filterWords.find(row => row.term === 'bath').enabled, false);

  const models = await admin.call('/api/admin/models');
  assert.equal(models.response.status, 200);
  assert.ok(models.data.items.some(item => item.modelId === 'grok'));
  const routes = await admin.call('/api/admin/model-routes');
  assert.equal(routes.response.status, 200);
  assert.ok(routes.data.channels.some(item => item.id === 'diw-main'));
  const deletingRoute = routes.data.items.find(item => item.logicalModelId.startsWith('seedance'));
  const deletePath = `/api/admin/model-routes/${deletingRoute.id}`;
  assert.equal((await admin.call(deletePath, { method: 'DELETE', body: { expectedVersion: deletingRoute.version } })).response.status, 403);
  assert.equal((await admin.call(deletePath, { method: 'DELETE', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { expectedVersion: deletingRoute.version + 1 } })).response.status, 409);
  assert.equal((await admin.call(deletePath, { method: 'DELETE', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { expectedVersion: deletingRoute.version } })).response.status, 200);
  assert.ok(!(await admin.call('/api/admin/model-routes')).data.items.some(item => item.id === deletingRoute.id));

  const overviewAfterRefund = await admin.call('/api/admin/overview');
  assert.equal(overviewAfterRefund.data.credits.spent, 0.01725);
  const insights = await admin.call('/api/admin/insights');
  assert.equal(insights.response.status, 200);
  assert.equal(typeof insights.data.funnel.registered, 'number');
  assert.ok(Array.isArray(insights.data.models));
  const paidOrders = await admin.call('/api/admin/payment-orders');
  assert.equal(paidOrders.response.status, 200);
  assert.deepEqual(paidOrders.data.items.map(item => item.orderNo), ['ORDER-REFUNDED-1', 'ORDER-PAID-1']);
  assert.deepEqual(paidOrders.data.summary, { payingUsers: 1, totalAmount: 7, refundedAmount: 2, netAmount: 5 });
  assert.equal(paidOrders.data.items[1].username, 'refunded_user');
  assert.equal(paidOrders.data.items[1].tradeNo, 'ALI-PAID-1');
  const searchedPaidOrders = await admin.call('/api/admin/payment-orders?query=ALI-PAID-1');
  assert.deepEqual(searchedPaidOrders.data.items.map(item => item.orderNo), ['ORDER-PAID-1']);
  const rangedPaidOrders = await admin.call('/api/admin/payment-orders?from=2026-08-21T00%3A00%3A00.000Z');
  assert.deepEqual(rangedPaidOrders.data.items.map(item => item.orderNo), ['ORDER-REFUNDED-1']);
  await t.test('paid orders include both payment methods in search, summaries and pagination', async () => {
    openDatabase({ file: path.join(workDir, 'studio.db') });
    const insertWechat = sql(`INSERT INTO wechat_payment_orders(out_trade_no, user_id, app_id, doc_json)
      VALUES(:id, :userId, 'test-wechat', :doc)`);
    for (const [id, status, amountFen, paidAt, userId] of [
      ['WX-PAID-1', 'PAID', 300, '2026-08-21T10:00:00.000Z', refundedUserId],
      ['WX-REFUNDED-1', 'REFUNDED', 110, '2026-08-23T10:00:00.000Z', phoneUserId],
      ['WX-REFUNDING-1', 'REFUNDING', 400, '2026-08-22T10:00:00.000Z', phoneUserId],
      ['WX-PENDING-1', 'PENDING_PAYMENT', 500, null, phoneUserId],
      ['WX-CLOSED-1', 'CLOSED', 500, null, phoneUserId],
      ['WX-UNPAID-REFUND-1', 'REFUNDED', 500, null, phoneUserId],
      // Identical order numbers and payment times in separate payment tables
      // must not cause an order to disappear at a page boundary.
      ['ORDER-PAID-1', 'PAID', 100, '2026-08-20T10:00:00.000Z', refundedUserId],
    ]) {
      insertWechat.run({ id, userId, doc: JSON.stringify({
        outTradeNo: id, userId, appId: 'test-wechat', provider: 'wechat', status,
        totalAmountFen: amountFen, totalAmount: (amountFen / 100).toFixed(2),
        credits: amountFen / 10, tradeNo: `TRANSACTION-${id}`, paidAt,
        createdAt: '2026-08-19T09:59:00.000Z',
        ...(status === 'REFUNDED' ? { refundedAmount: (amountFen / 100).toFixed(2) } : {}),
      }) });
    }
    closeDatabase({ checkpoint: false });

    const all = await admin.call('/api/admin/payment-orders');
    assert.equal(all.response.status, 200);
    assert.equal(all.data.total, 6);
    assert.deepEqual(all.data.summary, { payingUsers: 2, totalAmount: 16.1, refundedAmount: 3.1, netAmount: 13 });
    assert.deepEqual(all.data.items.map(item => [item.orderNo, item.provider]), [
      ['WX-REFUNDED-1', 'wechat'], ['WX-REFUNDING-1', 'wechat'],
      ['ORDER-REFUNDED-1', 'alipay'], ['WX-PAID-1', 'wechat'],
      ['ORDER-PAID-1', 'alipay'], ['ORDER-PAID-1', 'wechat'],
    ]);
    const refunded = all.data.items[0];
    assert.deepEqual({ amount: refunded.amount, amountFen: refunded.amountFen, refundedAmount: refunded.refundedAmount,
      refundedAmountFen: refunded.refundedAmountFen, netAmount: refunded.netAmount, credits: refunded.credits },
    { amount: 1.1, amountFen: 110, refundedAmount: 1.1, refundedAmountFen: 110, netAmount: 0, credits: 11 });
    assert.equal(all.data.items[1].refundedAmount, 0);
    assert.equal(all.data.items[3].tradeNo, 'TRANSACTION-WX-PAID-1');
    assert.equal(all.data.items[3].username, 'refunded_user');

    for (const query of ['WX-PAID-1', 'TRANSACTION-WX-PAID-1']) {
      const found = await admin.call(`/api/admin/payment-orders?query=${query}`);
      assert.deepEqual(found.data.items.map(item => item.orderNo), ['WX-PAID-1']);
      assert.deepEqual(found.data.summary, { payingUsers: 1, totalAmount: 3, refundedAmount: 0, netAmount: 3 });
    }
    for (const query of [phoneUserId, '13800138000']) {
      const found = await admin.call(`/api/admin/payment-orders?query=${query}`);
      assert.deepEqual(found.data.items.map(item => item.orderNo), ['WX-REFUNDED-1', 'WX-REFUNDING-1']);
    }
    const ranged = await admin.call('/api/admin/payment-orders?from=2026-08-21T00%3A00%3A00.000Z&to=2026-08-22T00%3A00%3A00.000Z');
    assert.deepEqual(ranged.data.items.map(item => item.orderNo), ['ORDER-REFUNDED-1', 'WX-PAID-1']);
    assert.deepEqual(ranged.data.summary, { payingUsers: 1, totalAmount: 5, refundedAmount: 2, netAmount: 3 });

    const pagedItems = [];
    let cursor = '';
    do {
      const page = await admin.call(`/api/admin/payment-orders?limit=1&cursor=${encodeURIComponent(cursor)}`);
      assert.equal(page.response.status, 200);
      assert.equal(page.data.total, all.data.total);
      assert.deepEqual(page.data.summary, all.data.summary);
      pagedItems.push(...page.data.items);
      assert.ok(pagedItems.length <= all.data.total, 'pagination must terminate without repeating orders');
      cursor = page.data.nextCursor;
    } while (cursor);
    assert.deepEqual(pagedItems, all.data.items);
  });
  const userWrite = { Origin: base, 'X-CSRF-Token': csrf };
  assert.equal((await admin.call('/api/admin/users', { method: 'POST', body: { phone: '13900139000' } })).response.status, 403);
  assert.equal((await admin.call('/api/admin/users', { method: 'POST', headers: userWrite, body: { phone: '12345' } })).response.status, 400);
  assert.equal((await admin.call('/api/admin/users', { method: 'POST', headers: userWrite, body: { phone: '13900139000', password: 'short' } })).response.status, 400);
  const createdUser = await admin.call('/api/admin/users', { method: 'POST', headers: userWrite, body: { phone: '+86 139-0013-9000', adminNote: '内部测试' } });
  assert.equal(createdUser.response.status, 201, JSON.stringify(createdUser.data));
  assert.deepEqual({ username: createdUser.data.user.username, phoneNumber: createdUser.data.user.phoneNumber, role: createdUser.data.user.role, status: createdUser.data.user.status, credits: createdUser.data.user.credits }, { username: '13900139000', phoneNumber: '13900139000', role: 'user', status: 'active', credits: 0 });
  assert.match(createdUser.data.password, /^[A-Za-z0-9]{12}$/);
  const createdLogin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username: '13900139000', password: createdUser.data.password }) });
  assert.equal(createdLogin.status, 200);
  assert.equal((await admin.call('/api/admin/users', { method: 'POST', headers: userWrite, body: { phone: '13900139000' } })).response.status, 409);
  const typedPasswordUser = await admin.call('/api/admin/users', { method: 'POST', headers: userWrite, body: { phone: '13900139001', password: 'typed-pass-123' } });
  assert.equal(typedPasswordUser.response.status, 201);
  assert.equal(typedPasswordUser.data.password, null);
  openDatabase({ file:path.join(workDir, 'studio.db') });
  assert.equal(sql("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'user.create'").get().count, 2);
  assert.equal(sql("SELECT admin_note AS note FROM users WHERE phone_number = '13900139000'").get().note, '内部测试');
  closeDatabase({ checkpoint:false });
  const refundedUser = await admin.call('/api/admin/users?query=refunded_user');
  assert.equal(refundedUser.data.items[0].totalSpent, 0);
  const phoneUser = await admin.call('/api/admin/users?query=13800138000');
  assert.deepEqual({ nickname: phoneUser.data.items[0].nickname, phoneNumber: phoneUser.data.items[0].phoneNumber }, { nickname: '手机号用户', phoneNumber: '13800138000' });
  const refundedUserDetail = await admin.call(`/api/admin/users/${refundedUserId}`);
  assert.equal(refundedUserDetail.data.user.totalSpent, 0);
  const createdRoute = await admin.call('/api/admin/model-routes', { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { logicalModelId: 'seedance-2.0', quality: '720p', credentialId: 'diw-main', upstreamModelId: 'http-test-upstream', durations:[5,7,15], aspectRatios:['21:9', '16:9'], referenceLimits:{ image:4, video:1, audio:0 }, priority: 99, costYuan: 1.1, salePriceYuan: 2.2, adminEnabled: false } });
  assert.equal(createdRoute.response.status, 201);
  assert.equal(createdRoute.data.route.salePriceYuan, 2.2);
  assert.equal(createdRoute.data.route.adminEnabled, false);
  assert.deepEqual(createdRoute.data.route.durations, [5,7,15]);
  assert.deepEqual((({ ratios, image, video, audio }) => ({ ratios, image, video, audio }))(createdRoute.data.route.capabilities), { ratios:['16:9', '21:9'], image:4, video:1, audio:0 });
  // Simulate historical data arriving while the server is already running.
  openDatabase({ file: path.join(workDir, 'studio.db') });
  sql("UPDATE model_routes SET logical_model_id='seedance-2.0-img' WHERE id=:id").run({ id:createdRoute.data.route.id });
  closeDatabase({ checkpoint:false });
  const normalizedRoutes = await admin.call('/api/admin/model-routes');
  assert.equal(normalizedRoutes.response.status, 200);
  assert.equal(normalizedRoutes.data.items.find(route => route.id === createdRoute.data.route.id).logicalModelId, 'seedance-2.0');
  assert.ok(normalizedRoutes.data.items.every(route => !['seedance-2.0-img', 'seedance-2.0-text'].includes(route.logicalModelId)));
  createdRoute.data.route = normalizedRoutes.data.items.find(route => route.id === createdRoute.data.route.id);
  const editedRoute = await admin.call('/api/admin/model-routes/' + createdRoute.data.route.id, { method:'PATCH', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ durations:[30], expectedVersion:createdRoute.data.route.version } });
  assert.equal(editedRoute.response.status, 200);
  assert.deepEqual(editedRoute.data.route.durations, [30]);
  assert.equal(editedRoute.data.route.salePriceYuan, 2.2);
  await t.test('model settings accept IDs containing dots and retain version checks', async () => {
    const catalog = await admin.call('/api/admin/models');
    for (const modelId of ['seedance-2.0', 'seedance-2.0-fast', 'seedance-2.5', 'seedance-2.0-value', 'gpt-image-2.5']) {
      const model = catalog.data.items.find(item => item.modelId === modelId);
      const options = { method:'PATCH', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ userVisible:true, enabled:true, expectedVersion:model.version } };
      const saved = await admin.call(`/api/admin/models/${modelId}`, options);
      assert.equal(saved.response.status, 200, modelId);
      assert.equal(saved.data.model.userVisible, true);
      assert.equal(saved.data.model.version, model.version + 1);
      const stale = await admin.call(`/api/admin/models/${modelId}`, options);
      assert.equal(stale.response.status, 409);
    }
  });
  await t.test('model descriptions saved by admins reach the public model list immediately', async () => {
    const descriptionOf = async () => (await admin.call('/api/public/model-prices')).data.models.find(item => item.id === 'gpt-image-2').description;
    const original = await descriptionOf();
    const model = (await admin.call('/api/admin/models')).data.items.find(item => item.modelId === 'gpt-image-2');
    assert.equal(model.description, original);
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    const saved = await admin.call('/api/admin/models/gpt-image-2', { method:'PATCH', headers, body:{ description:'适合快速出图', expectedVersion:model.version } });
    assert.equal(saved.response.status, 200);
    assert.equal(await descriptionOf(), '适合快速出图');
    const restored = await admin.call('/api/admin/models/gpt-image-2', { method:'PATCH', headers, body:{ description:original, expectedVersion:saved.data.model.version } });
    assert.equal(restored.data.model.description, original);
    assert.equal(await descriptionOf(), original);
  });
  const noCsrf = await admin.call('/api/admin/pricing', { method: 'POST', headers: { Origin: base }, body: { imagePerRequest: '1.5', videoPerSecond: '0.8', expectedVersion: 1 } });
  assert.equal(noCsrf.response.status, 403);
  const pricing = await admin.call('/api/admin/pricing', { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { imagePerRequest: '1.5', videoPerSecond: '0.8', modelPrices:{ 'grok:720p':2.75, 'gpt-image-2.5:2k':0.125, 'llm:input':1.2, 'llm:cache-read':0, 'llm:cache-creation':2.5 }, expectedVersion: 1 } });
  assert.equal(pricing.response.status, 201);
  assert.equal(pricing.data.pricing.videoPerSecond, 0.8);
  const priceFields = await admin.call('/api/admin/pricing');
  assert.equal(priceFields.data.fields.find(item => item.key === 'gpt-image-2.5:2k').amount, 0.125);
  assert.equal(priceFields.data.fields.find(item => item.key === 'llm:cache-read').amount, 0);
  assert.equal(priceFields.data.fields.find(item => item.key === 'llm:cache-creation').amount, 2.5);
  const usageLogs = await admin.call(`/api/admin/logs/llm?userId=${phoneUserId}&modelId=cache-test`);
  assert.equal(usageLogs.response.status, 200);
  const cacheUsage = usageLogs.data.items.find(item => item.id === 'http-cached-usage');
  assert.equal(cacheUsage.inputTokens, 1000);
  assert.equal(cacheUsage.uncachedInputTokens, 100);
  assert.equal(cacheUsage.cacheReadTokens, 600);
  assert.equal(cacheUsage.cacheCreationTokens, 300);
  assert.equal(cacheUsage.cacheReadRateYuanPerMillion, 0.3);
  assert.equal(cacheUsage.cacheCreationRateYuanPerMillion, 3.75);
  assert.equal(cacheUsage.charged, 0.01725);
  const legacyUsage = usageLogs.data.items.find(item => item.id === 'http-legacy-usage');
  assert.equal(legacyUsage.cacheReadTokens, null);
  assert.equal(legacyUsage.cacheCreationTokens, null);
  assert.equal(legacyUsage.uncachedInputTokens, 100);

  const userResponse = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'http_user', password: 'user-password-123', inviteCode: 'ignored' }) });
  const userData = await userResponse.json();
  assert.equal(userResponse.status, 201);
  assert.equal(userData.user.credits, 0);
  const userCookie = userResponse.headers.get('set-cookie').split(';')[0];

  const userClient = client(base); userClient.cookie = userCookie;
  await t.test('a campaign code is created by an administrator and claimed in the client only', async () => {
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    assert.equal((await userClient.call('/api/admin/trial-codes')).response.status, 401);
    assert.equal((await admin.call('/api/admin/trial-codes', { method:'POST', body:{ code:'HTTP2026', maxClaims:5 } })).response.status, 403);
    const created = await admin.call('/api/admin/trial-codes', { method:'POST', headers, body:{ code:'http2026', maxClaims:5, note:'小红书', expiresAt:'' } });
    assert.deepEqual([created.response.status, created.data.trialCode.code, created.data.trialCode.status], [201, 'HTTP2026', 'active']);
    const register = await fetch(`${base}/api/auth/register`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ username:'trial_client', password:'trial-password-123' }) });
    const newcomer = client(base); newcomer.cookie = register.headers.get('set-cookie').split(';')[0];
    assert.equal((await newcomer.call('/api/credits?view=summary')).data.trial.canClaim, true);
    const claim = extra => newcomer.call('/api/credits/redeem', { method:'POST', headers:extra, body:{ code:'http2026' } });
    const web = await claim({});
    assert.equal(web.response.status, 409); assert.match(web.data.error, /客户端/);
    const desktop = { 'X-GuGu-Desktop':'1', 'X-GuGu-Device-Id':'trial-device-1', 'X-GuGu-Workspace-Id':'trial-workspace-1' };
    const claimed = await claim(desktop);
    assert.deepEqual([claimed.response.status, claimed.data.trial.remaining, claimed.data.balance], [200, 2, 0]);
    assert.equal((await claim(desktop)).response.status, 409);
    assert.equal((await newcomer.call('/api/credits?view=summary')).data.trial.remaining, 2);
    const claims = await admin.call('/api/admin/trial-codes/HTTP2026/claims');
    assert.deepEqual(claims.data.items.map(item => [item.username, item.used, item.total]), [['trial_client', 0, 2]]);
    assert.equal((await admin.call('/api/admin/trial-codes/HTTP2026', { method:'PATCH', headers, body:{ enabled:false } })).data.trialCode.status, 'disabled');
    assert.equal((await admin.call('/api/admin/trial-codes')).data.items[0].claimCount, 1);
  });

  await t.test('admin redemption codes can be managed and redeemed by a client account', async () => {
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    assert.equal((await admin.call('/api/admin/redemption-codes', { method:'POST', body:{ credits:10, quantity:1 } })).response.status, 403);
    for (const credits of ['0', '-1', '1.1234567']) {
      assert.equal((await admin.call('/api/admin/redemption-codes', { method:'POST', headers, body:{ credits, quantity:1 } })).response.status, 400);
    }
    const created = await admin.call('/api/admin/redemption-codes', { method:'POST', headers, body:{ credits:'12.5', quantity:3 } });
    assert.equal(created.response.status, 201);
    assert.equal(created.data.redemptionCodes.length, 3);
    assert.equal(new Set(created.data.redemptionCodes.map(item => item.code)).size, 3);
    assert.ok(created.data.redemptionCodes.every(item => item.credits === 12.5 && item.maxUses === 1 && item.expiresAt === null));
    const code = created.data.redemptionCodes[0].code;
    const codePath = `/api/admin/redemption-codes/${code}`;
    for (const quantity of [0, -1, 1.5, 1001, 'oops', true]) {
      const invalid = await admin.call('/api/admin/redemption-codes', { method:'POST', headers, body:{ credits:10, quantity } });
      assert.equal(invalid.response.status, 400);
    }
    const defaultQuantity = await admin.call('/api/admin/redemption-codes', { method:'POST', headers, body:{ credits:5 } });
    assert.equal(defaultQuantity.response.status, 201);
    assert.equal(defaultQuantity.data.redemptionCodes.length, 1);
    openDatabase({ file:path.join(workDir, 'studio.db') });
    sql(`CREATE TRIGGER reject_partial_redemption_batch BEFORE INSERT ON redemption_codes
      WHEN NEW.credits_micro = 33000000 AND EXISTS(SELECT 1 FROM redemption_codes WHERE credits_micro = 33000000)
      BEGIN SELECT RAISE(ABORT, 'test batch failure'); END`).run();
    const auditCount = sql("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'redemption.create'").get().n;
    closeDatabase({ checkpoint:false });
    try {
      const failed = await admin.call('/api/admin/redemption-codes', { method:'POST', headers, body:{ credits:33, quantity:3 } });
      assert.equal(failed.response.status, 500);
      openDatabase({ file:path.join(workDir, 'studio.db') });
      assert.equal(sql('SELECT COUNT(*) AS n FROM redemption_codes WHERE credits_micro = 33000000').get().n, 0);
      assert.equal(sql("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'redemption.create'").get().n, auditCount);
    } finally {
      openDatabase({ file:path.join(workDir, 'studio.db') });
      sql('DROP TRIGGER reject_partial_redemption_batch').run();
      closeDatabase({ checkpoint:false });
    }
    assert.equal((await userClient.call('/api/admin/redemption-codes')).response.status, 401);
    const register = await fetch(`${base}/api/auth/register`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ username:'redeem_client_account', password:'redeem-password-123' }) });
    assert.equal(register.status, 201);
    const redeemer = client(base); redeemer.cookie = register.headers.get('set-cookie').split(';')[0];
    await register.json();
    assert.equal((await admin.call(codePath, { method:'PATCH', headers, body:{ enabled:false } })).response.status, 200);
    assert.equal((await redeemer.call('/api/credits/redeem', { method:'POST', body:{ code } })).response.status, 409);
    await admin.call(codePath, { method:'PATCH', headers, body:{ enabled:true } });
    const result = await redeemer.call('/api/credits/redeem', { method:'POST', body:{ code:code.toLowerCase() } });
    assert.equal(result.response.status, 200);
    assert.equal(result.data.balance, 12.5);
    assert.equal(result.data.credits, 12.5);
    assert.equal((await redeemer.call('/api/credits/redeem', { method:'POST', body:{ code } })).response.status, 409);
    const listed = await admin.call(`/api/admin/redemption-codes?query=${code}`);
    assert.equal(listed.data.items[0].usedCount, 1);
    assert.equal(listed.data.items[0].remaining, 0);
    const another = client(base);
    const otherRegister = await fetch(`${base}/api/auth/register`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ username:'redeem_second_account', password:'redeem-password-123' }) });
    assert.equal(otherRegister.status, 201);
    another.cookie = otherRegister.headers.get('set-cookie').split(';')[0];
    await otherRegister.json();
    assert.equal((await another.call('/api/credits/redeem', { method:'POST', body:{ code } })).response.status, 409);
    const secondCode = created.data.redemptionCodes[1].code;
    const secondResult = await another.call('/api/credits/redeem', { method:'POST', body:{ code:secondCode } });
    assert.equal(secondResult.response.status, 200);
    assert.equal(secondResult.data.balance, 12.5);
    const uses = await admin.call(`${codePath}/uses`);
    assert.equal(uses.data.items.length, 1);
    assert.equal(uses.data.items[0].credits, 12.5);
    const credits = await redeemer.call('/api/credits');
    assert.ok(credits.data.transactions.some(entry => entry.type === 'code_redemption' && entry.amount === 12.5));
  });
  await t.test('feedback reaches admins and replies are only visible to the submitter', async () => {
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    assert.equal((await client(base).call('/api/feedback', { method:'POST', body:{ category:'model', content:'希望接入新的视频模型' } })).response.status, 401);
    const submitted = await userClient.call('/api/feedback', { method:'POST', body:{ category:'model', content:'希望接入新的视频模型', client:{ platform:'web' } } });
    assert.equal(submitted.response.status, 201);
    assert.equal((await userClient.call('/api/feedback', { method:'POST', body:{ category:'model', content:'希望接入新的视频模型' } })).response.status, 409);
    assert.equal((await userClient.call('/api/admin/feedback')).response.status, 401);

    const list = await admin.call('/api/admin/feedback?status=new&category=model');
    assert.equal(list.response.status, 200);
    const item = list.data.items.find(entry => entry.id === submitted.data.feedback.id);
    assert.equal(item.username, 'http_user');
    assert.ok(list.data.newCount >= 1);
    assert.equal((await admin.call(`/api/admin/feedback/${item.id}`, { method:'PATCH', body:{ status:'planned' } })).response.status, 403);
    const updated = await admin.call(`/api/admin/feedback/${item.id}`, { method:'PATCH', headers, body:{ status:'planned', adminNote:'排期中', expectedVersion:item.version } });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.data.feedback.status, 'planned');

    const reply = await admin.call(`/api/admin/feedback/${item.id}/reply`, { method:'POST', headers, body:{ title:'关于你的建议', content:'已经安排上了' } });
    assert.equal(reply.response.status, 200);
    assert.equal(reply.data.announcement.audience, 'users');
    const mine = await userClient.call('/api/feedback/mine');
    assert.equal(mine.data.items[0].status, 'planned');
    assert.equal(mine.data.items[0].replied, true);
    assert.equal(mine.data.items[0].adminNote, undefined);
    const notifications = await userClient.call('/api/notifications');
    assert.ok(notifications.data.items.some(entry => entry.id === reply.data.announcement.id));

    // A targeted message created from the announcements page is hidden from everyone else.
    const other = await fetch(`${base}/api/auth/register`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ username:'feedback_other_user', password:'other-password-123' }) });
    const otherClient = client(base); otherClient.cookie = other.headers.get('set-cookie').split(';')[0];
    assert.equal((await otherClient.call(`/api/notifications/${reply.data.announcement.id}`)).response.status, 404);
    assert.equal((await otherClient.call(`/api/notifications/${reply.data.announcement.id}/read`, { method:'POST', body:{} })).response.status, 404);
    const missing = await admin.call('/api/admin/announcements', { method:'POST', headers, body:{ title:'单发', content:'内容', status:'published', audience:'users', recipientIds:[] } });
    assert.equal(missing.response.status, 400);
    const searched = await admin.call('/api/admin/users?query=feedback_other');
    const targeted = await admin.call('/api/admin/announcements', { method:'POST', headers, body:{ title:'单发', content:'内容', status:'published', audience:'users', recipientIds:[searched.data.items[0].id] } });
    assert.equal(targeted.response.status, 201);
    assert.ok((await otherClient.call('/api/notifications')).data.items.some(entry => entry.id === targeted.data.announcement.id));
    assert.ok(!(await userClient.call('/api/notifications')).data.items.some(entry => entry.id === targeted.data.announcement.id));
    const adminList = await admin.call('/api/admin/announcements?audience=users');
    assert.ok(adminList.data.items.every(entry => entry.audience === 'users'));
    assert.equal((await admin.call(`/api/admin/announcements/${targeted.data.announcement.id}`)).data.announcement.recipients[0].username, 'feedback_other_user');
  });

  const quote = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'grok', generationType:'TEXT', quality:'720p', duration:10, aspectRatio:'16:9' } });
  assert.equal(quote.response.status, 200);
  assert.equal(quote.data.credits, 27.5);
  await t.test('video billing selection affects quotes and submitted fee estimates', async () => {
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    const saved = await admin.call('/api/admin/pricing', { method:'POST', headers, body:{ imagePerRequest:1.5, videoPerSecond:0.8, videoBillingModes:{ grok:'request' } } });
    assert.equal(saved.response.status, 201);
    const config = await userClient.call('/api/config');
    const row = config.data.modelPrices.find(item => item.modelId === 'grok' && item.quality === '720p');
    assert.equal(row.unit, 'request');
    assert.equal(row.credits, 2.75);
    for (const duration of [10,30]) {
      const body = { modelId:'grok', generationType:'TEXT', quality:'720p', duration, aspectRatio:'16:9' };
      const quoted = await userClient.call('/api/model-quote', { method:'POST', body });
      assert.equal(quoted.response.status, 200);
      assert.equal(quoted.data.credits, 2.75);
      const submitEstimate = await userClient.call('/api/generations', { method:'POST', body:{ ...body, type:'video', prompt:'一只猫在草地上散步', quantity:2 } });
      assert.equal(submitEstimate.response.status, 402);
      assert.match(submitEstimate.data.error, /本次需要 5\.5 积分/);
    }
    const restored = await admin.call('/api/admin/pricing', { method:'POST', headers, body:{ imagePerRequest:1.5, videoPerSecond:0.8, videoBillingModes:{ grok:'second' } } });
    assert.equal(restored.response.status, 201);
    const quoted = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'grok', generationType:'TEXT', quality:'720p', duration:30, aspectRatio:'16:9' } });
    assert.equal(quoted.data.credits, 82.5);
  });

  await t.test('MiniMax prices, workflows and resolutions are managed through AutoDL routes', async () => {
    const modelId = 'minimax-h3-15s';
    const headers = { Origin:base, 'X-CSRF-Token':csrf };
    assert.equal(priceFields.data.fields.some(item => item.modelId === modelId), false);
    const routeData = await admin.call('/api/admin/model-routes');
    assert.ok(routeData.data.channels.some(item => item.id === 'autodl-main' && item.adapterType === 'autodl-comfyui' && item.configured));
    const seeded = routeData.data.items.find(item => item.id === 'mmh3-768-autodl');
    assert.equal(seeded.logicalModelId, modelId);
    assert.equal(seeded.salePriceCredits, 0.6);
    const checked = await admin.call('/api/admin/model-routes/check', { method:'POST', headers, body:{ routeIds:['mmh3-768-autodl', 'mmh3-480-autodl'] } });
    assert.deepEqual(checked.data.items.map(item => item.catalogStatus), ['available', 'available']);
    const defaultQuote = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId, generationType:'TEXT', quality:'768p', duration:5, aspectRatio:'16:9' } });
    assert.equal(defaultQuote.data.credits, 3);

    const repriced = await admin.call('/api/admin/model-routes/mmh3-768-autodl', { method:'PATCH', headers, body:{ salePriceYuan:0.08, upstreamModelId:'minimax_h3_new_workflow', expectedVersion:seeded.version } });
    assert.equal(repriced.response.status, 200);
    assert.equal(repriced.data.route.upstreamModelId, 'minimax_h3_new_workflow');
    markRouteAvailable('mmh3-768-autodl');
    const config = await userClient.call('/api/config');
    const catalog = await userClient.call('/api/public/model-prices');
    assert.equal(config.data.modelPrices.find(item => item.modelId === modelId && item.quality === '768p').credits, 0.8);
    assert.equal(catalog.data.items.find(item => item.modelId === modelId && item.quality === '768p').credits, 0.8);
    assert.doesNotMatch(JSON.stringify(catalog.data), /minimax_h3_new_workflow|autodl-main/);
    const quote = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId, generationType:'TEXT', quality:'768p', duration:5, aspectRatio:'16:9' } });
    assert.equal(quote.data.credits, 4);

    const textMode = data => data.videoCapabilities.models.find(item => item.id === modelId).modes.find(mode => mode.generationType === 'TEXT');
    assert.deepEqual(textMode(config.data).qualityOptions, ['480p', '768p']);
    const route1440 = await admin.call('/api/admin/model-routes', { method:'POST', headers, body:{ logicalModelId:modelId, quality:'1440p', credentialId:'autodl-main', upstreamModelId:'minimax_h3_1440', durations:[5,10], priority:1, billingUnit:'request', costYuan:0.1, salePriceYuan:0.15 } });
    assert.equal(route1440.response.status, 201);
    markRouteAvailable(route1440.data.route.id);
    const withHighRes = await userClient.call('/api/config');
    assert.deepEqual(textMode(withHighRes.data).qualityOptions, ['480p', '768p', '1440p']);
    assert.deepEqual(textMode(withHighRes.data).durationsByQuality['1440p']['9:16'], [5, 10]);
    const highResQuote = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId, generationType:'TEXT', quality:'1440p', duration:10, aspectRatio:'9:16' } });
    assert.equal(highResQuote.data.credits, 1.5);
    const shortQuote = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId, generationType:'TEXT', quality:'1440p', duration:5, aspectRatio:'9:16' } });
    assert.equal(shortQuote.data.credits, 1.5);
    const fixedCatalog = await userClient.call('/api/public/model-prices');
    const fixedRow = fixedCatalog.data.items.find(item => item.modelId === modelId && item.quality === '1440p');
    assert.equal(fixedRow.unit, 'request');
    assert.equal(fixedRow.totalCredits, 1.5);
    const unsupported = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId, generationType:'TEXT', quality:'1088p', duration:5, aspectRatio:'16:9' } });
    assert.equal(unsupported.response.status, 503);
  });
  const activeRoute = await admin.call('/api/admin/model-routes/' + createdRoute.data.route.id, { method:'PATCH', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ durations:[5,7,30], adminEnabled:true, priority:1 } });
  assert.equal(activeRoute.response.status, 200);
  markRouteAvailable(createdRoute.data.route.id);
  for (const duration of [5,7,30]) {
    const result = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'seedance-2.0', generationType:'TEXT', quality:'720p', duration, aspectRatio:'16:9' } });
    assert.equal(result.response.status, 200);
    assert.equal(result.data.credits, duration * 22);
    assert.equal(result.data.yuan, Number((duration * 2.2).toFixed(8)));
  }
  const beforeChange = await userClient.call('/api/config');
  const durationsOf = data => data.videoCapabilities.models.find(model => model.id === 'seedance-2.0').modes.find(mode => mode.generationType === 'TEXT').durationsByQuality['720p']['16:9'];
  assert.deepEqual(durationsOf(beforeChange.data), [5,7,30]);
  await admin.call('/api/admin/model-routes/' + createdRoute.data.route.id, { method:'PATCH', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ durations:[5,10,15] } });
  const afterChange = await userClient.call('/api/config');
  assert.equal(afterChange.response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(durationsOf(afterChange.data), [5,10,15]);
  const invalidDuration = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'seedance-2.0', generationType:'TEXT', quality:'720p', duration:6, aspectRatio:'16:9' } });
  assert.equal(invalidDuration.response.status, 503);
  const qualities1080 = data => data.videoCapabilities.models.find(model => model.id === 'seedance-2.0')?.modes.find(mode => mode.generationType === 'TEXT')?.qualityOptions.includes('1080p') || false;
  assert.equal(qualities1080(afterChange.data), false);
  const route1080 = await admin.call('/api/admin/model-routes', { method:'POST', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ logicalModelId:'seedance-2.0-text', quality:'1080p', credentialId:'diw-main', upstreamModelId:'http-test-1080p', durations:[5,10,15], priority:1, costYuan:1, salePriceYuan:2 } });
  assert.equal(route1080.response.status, 201);
  markRouteAvailable(route1080.data.route.id);
  assert.equal(qualities1080((await userClient.call('/api/config')).data), true);
  const quote1080 = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'seedance-2.0', generationType:'TEXT', quality:'1080p', duration:10, aspectRatio:'16:9' } });
  assert.equal(quote1080.response.status, 200);
  assert.equal(quote1080.data.credits, 200);
  const disable1080 = await admin.call('/api/admin/model-routes/' + route1080.data.route.id, { method:'PATCH', headers:{ Origin:base, 'X-CSRF-Token':csrf }, body:{ adminEnabled:false, expectedVersion:route1080.data.route.version } });
  assert.equal(disable1080.response.status, 200);
  assert.equal(qualities1080((await userClient.call('/api/config')).data), false);
  for (const [modelId, label] of [['wan-3.0-value','Wan 3.0 特价'], ['seedance-2.0-mini','Seedance 2.0 Mini'], ['seedance-2.0-mini-value','Seedance 2.0 Mini 特价'], ['seedance-2.0-value','Seedance 2.0 特价'], ['seedance-2.5-value','Seedance 2.5 特价'], ['seedance-2.0-fast','Seedance 2.0 Fast'], ['seedance-2.0-fast-value','Seedance 2.0 Fast 特价']]) {
    const quality = modelId.includes('-fast') ? '480p' : '1080p';
    const added = await admin.call('/api/admin/model-routes', {method:'POST', headers:{Origin:base, 'X-CSRF-Token':csrf}, body:{logicalModelId:modelId, quality, credentialId:'diw-main', upstreamModelId:`http-${modelId}`, durations:[5,10,15], priority:1, costYuan:0.1, salePriceYuan:0.2}});
    assert.equal(added.response.status, 201);
    markRouteAvailable(added.data.route.id);
    const config = (await userClient.call('/api/config')).data;
    assert.equal(config.videoCapabilities.models.find(model => model.id === modelId).label, label);
    const quote = await userClient.call('/api/model-quote', {method:'POST',body:{modelId,generationType:'TEXT',quality,duration:10,aspectRatio:'16:9'}});
    assert.equal(quote.response.status, 200);
    assert.equal(quote.data.credits, 20);
    const prices = (await userClient.call('/api/public/model-prices')).data.items;
    assert.equal(prices.find(price => price.modelId === modelId && price.quality === quality).credits, 2);
  }

  const unavailable1080 = await userClient.call('/api/model-quote', { method:'POST', body:{ modelId:'seedance-2.0', generationType:'TEXT', quality:'1080p', duration:10, aspectRatio:'16:9' } });
  assert.equal(unavailable1080.response.status, 503);
  const forbidden = await userClient.call('/api/admin/overview');
  assert.equal(forbidden.response.status, 401);
  assert.equal((await userClient.call('/api/admin/insights')).response.status, 401);
  const userLoginAsAdmin = await admin.call('/api/admin/auth/login', { method: 'POST', headers: { Origin: base }, body: { username: 'http_user', password: 'user-password-123' } });
  assert.equal(userLoginAsAdmin.response.status, 401);

  const users = await admin.call('/api/admin/users?query=http_user');
  assert.equal(users.data.items.length, 1);
  const target = users.data.items[0];
  assert.equal(target.totalSpent, 0);
  assert.ok(target.lastActiveAt, '注册登录后应记录最近活跃时间');
  const seedBalance = await admin.call(`/api/admin/users/${target.id}/credit-adjustments`, { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { amount: '4.5', reasonCode: 'customer_service', note: 'http seed', idempotencyKey: 'http-seed-1' } });
  assert.equal(seedBalance.response.status, 200);
  assert.equal(seedBalance.data.balance, 4.5);
  const adjustment = await admin.call(`/api/admin/users/${target.id}/credit-adjustments`, { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { amount: '-1.25', reasonCode: 'customer_service', note: 'http test', idempotencyKey: 'http-adjust-1' } });
  assert.equal(adjustment.response.status, 200);
  assert.equal(adjustment.data.balance, 3.25);
  const replay = await admin.call(`/api/admin/users/${target.id}/credit-adjustments`, { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { amount: '-1.25', reasonCode: 'customer_service', note: 'http test', idempotencyKey: 'http-adjust-1' } });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.data.replay, true);
  const adminHeaders = { Origin: base, 'X-CSRF-Token': csrf };
  assert.equal((await admin.call(`/api/admin/users/${target.id}`, { method: 'PATCH', headers: adminHeaders, body: { adminNote: '内部备注保留' } })).response.status, 200);
  const aliased = await admin.call(`/api/admin/users/${target.id}`, { method: 'PATCH', headers: adminHeaders, body: { adminAlias: '  渠道客户 A  ' } });
  assert.equal(aliased.response.status, 200);
  assert.equal(aliased.data.user.adminAlias, '渠道客户 A');
  assert.equal(aliased.data.user.username, 'http_user', '原始用户名不能被覆盖');
  assert.equal(aliased.data.user.adminNote, '内部备注保留', '保存备注名不能清掉备注');
  assert.equal((await admin.call(`/api/admin/users/${target.id}`, { method: 'PATCH', headers: adminHeaders, body: { adminAlias: '名'.repeat(41) } })).response.status, 400);
  const aliasSearch = await admin.call(`/api/admin/users?query=${encodeURIComponent('渠道客户')}`);
  assert.deepEqual(aliasSearch.data.items.map(item => item.id), [target.id]);
  const aliasCredits = await admin.call(`/api/admin/logs/credits?userId=${target.id}`);
  assert.ok(aliasCredits.data.items.length > 0);
  assert.ok(aliasCredits.data.items.every(item => item.userNickname === '渠道客户 A'), '日志默认展示备注名');
  const me = await userClient.call('/api/auth/me');
  assert.equal(me.response.status, 200);
  assert.doesNotMatch(JSON.stringify(me.data), /渠道客户|adminAlias|内部备注/, '用户端不能看到备注名');
  const cleared = await admin.call(`/api/admin/users/${target.id}`, { method: 'PATCH', headers: adminHeaders, body: { adminAlias: '' } });
  assert.equal(cleared.data.user.adminAlias, '');
  assert.notEqual((await admin.call(`/api/admin/logs/credits?userId=${target.id}`)).data.items[0].userNickname, '渠道客户 A');
  assert.equal((await admin.call(`/api/admin/users/${target.id}`, { method: 'PATCH', headers: adminHeaders, body: {} })).response.status, 400);
  const usersAfterAdjustment = await admin.call(`/api/admin/users?query=${encodeURIComponent(target.username)}`);
  assert.equal(usersAfterAdjustment.data.items[0].totalSpent, 1.25);
  for (const [sort, value] of [['balance', user => user.credits], ['spent', user => user.totalSpent], ['active', user => user.lastActiveAt || ''], ['created', user => user.createdAt]]) {
    const listed = await admin.call(`/api/admin/users?sort=${sort}&limit=100`);
    assert.equal(listed.response.status, 200, JSON.stringify(listed.data));
    const all = listed.data.items;
    assert.ok(all.length >= 2, sort);
    assert.deepEqual(all.map(value), [...all.map(value)].sort((a, b) => (a < b) - (a > b)), `${sort} 应降序`);
    const paged = [];
    let cursor = '';
    do {
      const pageRes = await admin.call(`/api/admin/users?sort=${sort}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      assert.equal(pageRes.response.status, 200, `${sort} ${JSON.stringify(pageRes.data)}`);
      const page = pageRes.data;
      paged.push(...page.items.map(user => user.id));
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(paged, all.map(user => user.id), `${sort} 分页应与整页一致`);
  }
  assert.equal((await admin.call('/api/admin/users?sort=spent')).data.items[0].id, target.id);
  const detailAfterAdjustment = await admin.call(`/api/admin/users/${target.id}`);
  assert.equal(detailAfterAdjustment.data.user.totalSpent, 1.25);
  const audit = await admin.call('/api/admin/logs/audit?limit=100');
  assert.equal(audit.data.items.find(item => item.action === 'user.credit_adjustment').actorNickname, 'http_admin');
  const taskGenerations = await admin.call(`/api/admin/logs/generations?taskId=${taskId}`);
  assert.deepEqual(taskGenerations.data.items.map(item => item.id), [taskId]);
  // 一次 Midjourney 任务只列一条，用任意一张图的编号都能找到它。
  const pictureTasks = await admin.call('/api/admin/logs/generations?modelId=midjourney');
  assert.deepEqual(pictureTasks.data.items.map(item => item.id), ['admin-mj-0']);
  assert.equal(pictureTasks.data.total, 1);
  assert.deepEqual((await admin.call('/api/admin/logs/generations?taskId=admin-mj-2')).data.items.map(item => item.id), ['admin-mj-0']);
  assert.equal((await admin.call(`/api/admin/users/${phoneUserId}`)).data.user.generations, 1);
  assert.equal((await admin.call('/api/admin/overview')).data.generations.total, (await admin.call('/api/admin/logs/generations?limit=1')).data.total);
  // 未读角标：只数给定时间之后新增的生成任务和客户端日志，缺少或非法时间不计数。
  const totalGenerations = (await admin.call('/api/admin/logs/generations?limit=1')).data.total;
  const totalClientLogs = (await admin.call('/api/admin/logs/client?limit=1')).data.total;
  assert.ok(totalClientLogs >= 1);
  const unreadAll = await admin.call('/api/admin/logs/unread?generations=2000-01-01T00:00:00.000Z&client=2000-01-01T00:00:00.000Z');
  assert.equal(unreadAll.response.status, 200);
  assert.deepEqual(unreadAll.data.counts, { generations: totalGenerations, client: totalClientLogs });
  assert.ok(unreadAll.data.serverTime);
  const unreadNone = await admin.call(`/api/admin/logs/unread?generations=${encodeURIComponent(unreadAll.data.serverTime)}&client=bad`);
  assert.deepEqual(unreadNone.data.counts, { generations: 0, client: 0 });
  assert.deepEqual((await admin.call('/api/admin/logs/unread')).data.counts, { generations: 0, client: 0 });
  const taskCredits = await admin.call(`/api/admin/logs/credits?taskId=${taskId}`);
  assert.equal(taskCredits.data.items.length, 2);
  assert.ok(taskCredits.data.items.every(item => item.generationId === taskId));
  const taskSystem = await admin.call(`/api/admin/logs/system?taskId=${taskId}`);
  assert.deepEqual(taskSystem.data.items.map(item => item.generationId), [taskId]);

  // 异常中心：种子错误已汇总成问题；前端上报会新增问题；一键解决只处理加载前出现的问题。
  const openIssues = await admin.call('/api/admin/error-issues?status=open');
  assert.equal(openIssues.response.status, 200);
  const seededIssue = openIssues.data.items.find(item => item.message === '任务失败测试日志');
  assert.ok(seededIssue);
  assert.equal(seededIssue.userCount, 1);
  const reported = await fetch(`${base}/api/errors`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ reports: [
    { kind: 'error', message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at render (http://127.0.0.1/app.js?v=635:10:2)', source: `${base}/app.js?v=635` },
    { kind: 'error', message: 'Script error.' },
  ] }) });
  assert.equal(reported.status, 200);
  const webIssues = await admin.call('/api/admin/error-issues?status=open&source=web');
  assert.deepEqual(webIssues.data.items.map(item => [item.category, item.message, item.location]), [['web.error', 'TypeError: x is undefined', 'render app.js']]);
  const issueDetail = await admin.call(`/api/admin/error-issues/${webIssues.data.items[0].fingerprint}`);
  assert.equal(issueDetail.data.events.length, 1);
  assert.equal(issueDetail.data.events[0].details.source, `${base}/app.js?v=635`);
  const ignored = await admin.call(`/api/admin/error-issues/${webIssues.data.items[0].fingerprint}`, { method: 'PATCH', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { status: 'ignored', note: '浏览器插件导致' } });
  assert.equal(ignored.response.status, 200);
  assert.equal(ignored.data.issue.status, 'ignored');
  assert.equal(ignored.data.issue.note, '浏览器插件导致');
  const csrfMissing = await admin.call('/api/admin/error-issues/resolve-all', { method: 'POST', headers: { Origin: base }, body: {} });
  assert.equal(csrfMissing.response.status, 403);
  const resolvedAll = await admin.call('/api/admin/error-issues/resolve-all', { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: { before: openIssues.data.serverTime } });
  assert.equal(resolvedAll.response.status, 200);
  assert.ok(resolvedAll.data.resolved >= 1);
  const afterResolve = await admin.call('/api/admin/error-issues?status=resolved');
  assert.ok(afterResolve.data.items.some(item => item.fingerprint === seededIssue.fingerprint && item.resolvedAt));
  assert.equal(afterResolve.data.counts.ignored, 1);
  const overviewIssues = await admin.call('/api/admin/overview');
  assert.equal(overviewIssues.data.exceptions.openIssues, afterResolve.data.counts.open);
  const openCount = await admin.call('/api/admin/error-issues/open-count');
  assert.equal(openCount.response.status, 200);
  assert.equal(openCount.data.openCount, afterResolve.data.counts.open);

  const disabled = await admin.call(`/api/admin/users/${target.id}/disable`, { method: 'POST', headers: { Origin: base, 'X-CSRF-Token': csrf }, body: {} });
  assert.equal(disabled.response.status, 200);
  const disabledLogin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'http_user', password: 'user-password-123' }) });
  assert.equal(disabledLogin.status, 401);
  assert.equal(disabledLogin.headers.get('set-cookie'), null);
});
