import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { insertUser } from '../lib/store.mjs';
import { adjustCredits } from '../lib/ledger.mjs';
import {
  getAdminSupportContext,
  getAdminSupportMessages,
  getAdminSupportUnreadSummary,
  getUserSupportConversation,
  getUserSupportUnread,
  listAdminSupportConversations,
  listUserSupportConversations,
  markAdminSupportRead,
  markUserSupportRead,
  sendAdminSupportMessage,
  sendUserSupportMessage,
  updateAdminSupportConversation,
  updateUserSupportConversation,
} from '../lib/support-chat.mjs';
import { detectSupportImageType } from '../lib/support-chat-media.mjs';
import { __test as feishuTest } from '../lib/feishu.mjs';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function freePort() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = 32000 + Math.floor(Math.random() * 14000);
    const ok = await new Promise(resolve => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(candidate, '127.0.0.1', () => {
        server.close(() => resolve(true));
      });
    });
    if (ok) return candidate;
  }
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(child, port) {
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`测试服务启动超时：${output}`)), 12_000);
    const onData = chunk => {
      output += chunk.toString();
      if (output.includes(`GuGu AI: ${base}`)) {
        clearTimeout(timer);
        resolve(base);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', chunk => { output += chunk.toString(); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`测试服务退出 ${code}：${output}`)); });
  });
}

function createClient(base) {
  let cookie = '';
  return {
    async call(urlPath, { method = 'GET', body, rawBody, headers = {} } = {}) {
      const reqHeaders = { ...headers };
      if (cookie) reqHeaders.Cookie = cookie;
      if (body !== undefined && rawBody === undefined) reqHeaders['Content-Type'] = 'application/json';
      const response = await fetch(base + urlPath, {
        method,
        headers: reqHeaders,
        body: rawBody !== undefined ? rawBody : (body === undefined ? undefined : JSON.stringify(body)),
        redirect: 'manual',
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      let data = {};
      if ((response.headers.get('content-type') || '').includes('application/json')) {
        try { data = await response.json(); } catch {}
      }
      return { response, data };
    },
  };
}

test('support image magic byte detection accepts PNG and rejects non-images', () => {
  assert.deepEqual(detectSupportImageType(VALID_PNG), { mimeType: 'image/png', ext: 'png' });
  assert.equal(detectSupportImageType(Buffer.from('<html>alert(1)</html>')), null);
  assert.equal(detectSupportImageType(Buffer.from('short')), null);
});

test('feishu support message card builds readable summary and admin deep link', () => {
  const card = feishuTest.supportMessageCard({
    user: { id: 'u1', nickname: '小顾', phoneNumber: '13800138000' },
    conversation: { id: 'conv-1', lastClient: { platform: 'darwin-arm64', appVersion: '0.9.0' } },
    message: { body: '生成视频一直卡住了，请帮忙看看', attachments: [{ id: 'a1' }], createdAt: '2027-01-02T01:00:00.000Z' },
    adminUrl: 'https://guguai.xyz/guguadmin#/supportChat?id=conv-1',
  });
  assert.equal(card.msg_type, 'interactive');
  assert.equal(card.card.header.title.content, '新的客服咨询消息');
  const text = JSON.stringify(card);
  assert.ok(text.includes('小顾（13800138000）'));
  assert.ok(text.includes('生成视频一直卡住了'));
  assert.ok(text.includes('附带 1 张图片'));
  assert.ok(text.includes('https://guguai.xyz/guguadmin#/supportChat?id=conv-1'));
});

test('support chat service lifecycle: unread counts, context aggregation, resolve and reopen, feishu cooldown', async t => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'support-chat-unit-'));
  t.after(() => {
    closeDatabase({ checkpoint: false });
    rmSync(workDir, { recursive: true, force: true });
  });
  resetForTests();
  openDatabase({ file: path.join(workDir, 'studio.db') });

  const adminId = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const createdAt = '2027-01-02T01:00:00.000Z';

  insertUser({ id: adminId, username: 'cs_admin', role: 'admin', status: 'active', passwordHash: 'x', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: userA, username: 'alice', nickname: '爱丽丝', phoneNumber: '13900001111', role: 'user', status: 'active', passwordHash: 'x', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: userB, username: 'bob', nickname: '鲍勃', role: 'user', status: 'active', passwordHash: 'x', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  await adjustCredits(userA, 50_000_000, { actorUserId: adminId, idempotencyKey: 'support-unit-seed', reasonCode: 'promotion' });

  sql(`INSERT INTO generations(id, user_id, type, status, model_id, credit_cost_micro, created_at, updated_at, doc_json)
       VALUES('gen-a-1', :userA, 'video', 'failed', 'seedance-2.5', 20000000, :createdAt, :createdAt, :docJson),
             ('gen-b-1', :userB, 'image', 'failed', 'midjourney', 1000000, :createdAt, :createdAt, :docJson)`).run({
    userA, userB, createdAt, docJson: JSON.stringify({ error: '上游超时' }),
  });

  // 禁止关联他人任务
  assert.throws(
    () => sendUserSupportMessage(userA, { body: '帮查这个任务', contextCard: { cardType: 'generation', taskId: 'gen-b-1' } }, { notifyFeishu: false }),
    err => err.statusCode === 404,
  );

  // 用户发送第一条消息 + 关联自己的失败任务
  const first = sendUserSupportMessage(userA, {
    body: '视频生成失败了，积分还没退',
    contextCard: { cardType: 'generation', taskId: 'gen-a-1' },
    client: { platform: 'darwin-arm64', appVersion: '0.9.0', route: 'video' },
  }, { createdAt: '2027-01-02T01:05:00.000Z', notifyFeishu: false });

  assert.equal(first.message.kind, 'context_card');
  assert.equal(first.message.meta.taskId, 'gen-a-1');
  assert.equal(first.conversation.status, 'open');

  // 管理员未读汇总与队列检查
  const summary1 = getAdminSupportUnreadSummary();
  assert.equal(summary1.unreadConversations, 1);
  assert.equal(summary1.unreadMessages, 1);
  assert.equal(summary1.waitingConversations, 1);

  const list = listAdminSupportConversations({ status: 'waiting', query: '13900001111' });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, first.conversation.id);
  assert.equal(list.items[0].unreadCount, 1);

  // 上下文面板聚合
  const ctx = getAdminSupportContext(first.conversation.id);
  assert.equal(ctx.user.credits, 50);
  assert.equal(ctx.recentGenerations.length, 1);
  assert.equal(ctx.recentGenerations[0].error, '上游超时');

  // 管理员标记已读 + 回复
  markAdminSupportRead(first.conversation.id);
  assert.equal(getAdminSupportUnreadSummary().unreadMessages, 0);

  const reply = sendAdminSupportMessage(first.conversation.id, { id: adminId, username: 'cs_admin' }, {
    body: '已核实，马上为您补回 20 积分',
  }, { createdAt: '2027-01-02T01:06:00.000Z' });
  assert.equal(reply.message.senderType, 'admin');
  assert.equal(getUserSupportUnread(userA).unreadCount, 1);

  // 用户拉取增量消息并验证管理员账号名不暴露给用户端
  const delta = getUserSupportConversation(userA, { conversationId: first.conversation.id, afterSeq: first.message.seq });
  assert.equal(delta.items.length, 1);
  assert.equal(delta.items[0].id, reply.message.id);
  assert.equal(delta.items[0].senderName, '在线客服');
  assert.equal(delta.items[0].senderId, null);
  markUserSupportRead(userA, reply.message.seq, { conversationId: first.conversation.id });
  assert.equal(getUserSupportUnread(userA).unreadCount, 0);

  // 用户再新建第二条独立对话（多会话）
  const second = sendUserSupportMessage(userA, {
    createNew: true,
    body: '另外想问下充值发票怎么开',
  }, { createdAt: '2027-01-02T01:06:30.000Z', notifyFeishu: false });
  assert.notEqual(second.conversation.id, first.conversation.id);
  assert.equal(listUserSupportConversations(userA).items.length, 2);

  // 未解决的会话不允许直接隐藏；用户主动标记已解决后可软隐藏，且后台仍保留
  assert.throws(
    () => updateUserSupportConversation(userA, second.conversation.id, { hidden: true }),
    err => err.statusCode === 400,
  );
  const userResolved = updateUserSupportConversation(userA, second.conversation.id, { status: 'resolved' }, { updatedAt: '2027-01-02T01:06:40.000Z' });
  assert.equal(userResolved.conversation.status, 'resolved');
  updateUserSupportConversation(userA, second.conversation.id, { hidden: true }, { updatedAt: '2027-01-02T01:06:50.000Z' });
  assert.equal(listUserSupportConversations(userA).items.length, 1);
  assert.equal(getAdminSupportMessages(second.conversation.id).items.length, 2);

  // 管理员标记第一条已解决 -> 插入系统消息 -> 用户在同一会话再发消息自动重新打开
  const resolved = updateAdminSupportConversation(first.conversation.id, { status: 'resolved' }, { actorUserId: adminId, actorName: 'cs_admin', updatedAt: '2027-01-02T01:07:00.000Z' });
  assert.equal(resolved.after.status, 'resolved');
  assert.equal(resolved.adminMessage.senderType, 'system');

  const reopened = sendUserSupportMessage(userA, { conversationId: first.conversation.id, body: '收到了，另外再问个问题' }, { createdAt: '2027-01-02T01:08:00.000Z', notifyFeishu: false });
  assert.equal(reopened.conversation.status, 'open');
  const allMessages = getAdminSupportMessages(first.conversation.id);
  assert.equal(allMessages.items.length, 4);
});

test('support chat HTTP endpoints enforce auth isolation, attachment safety, and full round-trip', async t => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'support-chat-http-'));
  const port = await freePort();
  const adminId = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const pass = 'SupportPass123!';
  const createdAt = new Date().toISOString();

  resetForTests();
  openDatabase({ file: path.join(workDir, 'studio.db') });
  insertUser({ id: adminId, username: 'support_admin', role: 'admin', status: 'active', passwordHash: await hashPassword(pass), credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: userA, username: 'support_user_a', nickname: '用户甲', role: 'user', status: 'active', passwordHash: await hashPassword(pass), credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  insertUser({ id: userB, username: 'support_user_b', nickname: '用户乙', role: 'user', status: 'active', passwordHash: await hashPassword(pass), credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  closeDatabase({ checkpoint: false });

  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: path.resolve(new URL('..', import.meta.url).pathname),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      GUGU_TEST_ALLOW_BROWSER_WORKSPACE: '1',
      DATA_DIR: workDir,
      PORT: String(port),
      API_SITE_PORT: '0',
      FEISHU_WEBHOOK: '',
      R2_ENDPOINT: '',
      R2_BUCKET: '',
      R2_ACCESS_KEY_ID: '',
      R2_SECRET_ACCESS_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.kill('SIGTERM');
    rmSync(workDir, { recursive: true, force: true });
  });
  const base = await waitForServer(child, port);

  const anon = createClient(base);
  const clientA = createClient(base);
  const clientB = createClient(base);
  const adminClient = createClient(base);

  // 未登录用户禁止访问客服接口
  assert.equal((await anon.call('/api/support-chat/unread')).response.status, 401);
  assert.equal((await anon.call('/api/admin/support-chat/conversations')).response.status, 401);

  // 登录用户 A、用户 B 与管理员
  assert.equal((await clientA.call('/api/auth/login', { method: 'POST', body: { username: 'support_user_a', password: pass } })).response.status, 200);
  assert.equal((await clientB.call('/api/auth/login', { method: 'POST', body: { username: 'support_user_b', password: pass } })).response.status, 200);
  const adminLogin = await adminClient.call('/api/admin/auth/login', { method: 'POST', body: { username: 'support_admin', password: pass } });
  assert.equal(adminLogin.response.status, 200);
  const csrf = adminLogin.data.csrfToken;

  // 拒绝伪造的非图片上传
  const badUpload = await clientA.call('/api/support-chat/attachments?fileName=bad.png', {
    method: 'POST',
    rawBody: Buffer.from('not-a-valid-png-image-file'),
    headers: { 'Content-Type': 'image/png' },
  });
  assert.equal(badUpload.response.status, 400);

  // 上传合法 PNG 截图并发送消息
  const upload = await clientA.call('/api/support-chat/attachments?fileName=shot.png', {
    method: 'POST',
    rawBody: VALID_PNG,
    headers: { 'Content-Type': 'image/png' },
  });
  assert.equal(upload.response.status, 201);
  const attId = upload.data.attachment.id;

  // 用户 A 与管理员可读该附件，用户 B 读取必须被 403 拒绝
  assert.equal((await clientA.call(`/api/support-chat/attachments/${attId}`)).response.status, 200);
  assert.equal((await clientB.call(`/api/support-chat/attachments/${attId}`)).response.status, 403);
  assert.equal((await adminClient.call(`/api/admin/support-chat/attachments/${attId}`)).response.status, 200);

  // 用户 A 发送带截图的消息
  const sent = await clientA.call('/api/support-chat/messages', {
    method: 'POST',
    body: { body: '请帮忙看下这张截图', attachmentIds: [attId] },
  });
  assert.equal(sent.response.status, 201);
  const convId = sent.data.conversation.id;

  // 管理员查看待回复队列与上下文，并回复消息
  const queue = await adminClient.call('/api/admin/support-chat/conversations?status=waiting');
  assert.equal(queue.response.status, 200);
  assert.equal(queue.data.items.length, 1);
  assert.equal(queue.data.items[0].id, convId);

  const ctx = await adminClient.call(`/api/admin/support-chat/conversations/${convId}/context`);
  assert.equal(ctx.response.status, 200);
  assert.equal(ctx.data.user.username, 'support_user_a');

  const adminReply = await adminClient.call(`/api/admin/support-chat/conversations/${convId}/messages`, {
    method: 'POST',
    headers: { Origin: base, 'X-CSRF-Token': csrf },
    body: { body: '已看到截图，正在为您处理' },
  });
  assert.equal(adminReply.response.status, 201);

  // 用户端读取会话消息：不应暴露管理员账号名
  const userConv = await clientA.call(`/api/support-chat/conversation?conversationId=${convId}`);
  assert.equal(userConv.response.status, 200);
  const staffMsg = userConv.data.items.find(item => item.senderType === 'admin');
  assert.equal(staffMsg.senderName, '在线客服');
  assert.equal(staffMsg.senderId, null);

  // 用户 A 收到未读数 1，标记已读后归零
  const unreadBefore = await clientA.call('/api/support-chat/unread');
  assert.equal(unreadBefore.data.unreadCount, 1);
  const readRes = await clientA.call('/api/support-chat/read', {
    method: 'POST',
    body: { conversationId: convId, lastReadSeq: adminReply.data.message.seq },
  });
  assert.equal(readRes.response.status, 200);
  assert.equal(readRes.data.unreadCount, 0);

  // 用户 A 主动标记已解决，再新建第二条咨询，验证历史列表与软隐藏
  const resolveRes = await clientA.call(`/api/support-chat/conversations/${convId}`, {
    method: 'PATCH',
    body: { status: 'resolved' },
  });
  assert.equal(resolveRes.response.status, 200);
  assert.equal(resolveRes.data.conversation.status, 'resolved');

  const secondMsg = await clientA.call('/api/support-chat/messages', {
    method: 'POST',
    body: { createNew: true, body: '新建第二条咨询测试' },
  });
  assert.equal(secondMsg.response.status, 201);
  assert.notEqual(secondMsg.data.conversation.id, convId);

  const listBeforeHide = await clientA.call('/api/support-chat/conversations');
  assert.equal(listBeforeHide.data.items.length, 2);

  const hideRes = await clientA.call(`/api/support-chat/conversations/${convId}`, {
    method: 'PATCH',
    body: { hidden: true },
  });
  assert.equal(hideRes.response.status, 200);
  const listAfterHide = await clientA.call('/api/support-chat/conversations');
  assert.equal(listAfterHide.data.items.length, 1);
});

test('frontend support chat entries, no wechat qr, multi-session UI, single-screen admin, and cache keys', async () => {
  const [indexHtml, appJs, adminHtml, adminJs, adminCss] = await Promise.all([
    'public/index.html',
    'public/app.js',
    'public/guguadmin.html',
    'public/guguadmin.js',
    'public/guguadmin-support.css',
  ].map(file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));

  // 用户端：在线客服入口、多会话按钮、无两行副标题、无微信二维码、递增缓存键
  assert.ok(indexHtml.includes('id="supportChatButton"'));
  assert.ok(indexHtml.includes('id="accountSupportButton"'));
  assert.ok(indexHtml.includes('id="supportChatDrawer"'));
  assert.ok(indexHtml.includes('id="supportChatHistoryBtn"'));
  assert.ok(indexHtml.includes('id="supportChatNewBtn"'));
  assert.ok(indexHtml.includes('id="supportChatSessionBar"'));
  assert.ok(!indexHtml.includes('在线沟通 · 通常很快回复'));
  assert.ok(indexHtml.includes('/styles/support-chat.css?v=1'));
  assert.ok(indexHtml.includes('/app.js?v=722'));
  assert.ok(!indexHtml.includes('contact-wechat-qr'));
  assert.ok(!indexHtml.includes('id="contactPanel"'));
  assert.ok(appJs.includes("./features/support/chat-controller.js?v=1"));

  // 管理后台：在线客服菜单、未读角标、一屏锁定样式、动态模块、递增缓存键
  assert.ok(adminHtml.includes('data-view="supportChat"'));
  assert.ok(adminHtml.includes('data-support-unread'));
  assert.ok(adminHtml.includes('id="view-supportChat"'));
  assert.ok(adminHtml.includes('/guguadmin-support.css?v=1'));
  assert.ok(adminHtml.includes('/guguadmin.js?v=130'));
  assert.ok(adminJs.includes("./features/admin/support-chat.js?v=1"));
  assert.ok(adminJs.includes("toggle('is-support-chat'"));
  assert.ok(adminCss.includes('.app-shell.is-support-chat'));
});
