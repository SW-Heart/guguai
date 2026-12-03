import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { countNewFeedback, createFeedback, FEEDBACK_HOURLY_LIMIT, getAdminFeedback, listAdminFeedback, listMyFeedback, replyToFeedback, updateFeedback } from '../lib/feedback.mjs';
import { getNotification, listNotifications } from '../lib/notifications.mjs';
import { insertUser } from '../lib/store.mjs';
import { __test as feishu } from '../lib/feishu.mjs';

const createdAt = new Date().toISOString();

beforeEach(() => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  for (const [id, username, role] of [['feedback-admin', 'feedback_admin', 'admin'], ['feedback-user-a', 'feedback_user_a', 'user'], ['feedback-user-b', 'feedback_user_b', 'user']]) {
    insertUser({ id, username, role, status: 'active', passwordHash: 'test', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  }
});

afterEach(() => closeDatabase({ checkpoint: false }));

test('users submit feedback and only see their own, without internal notes', () => {
  const item = createFeedback('feedback-user-a', { category: 'model', content: '  希望接入更多视频模型  ', contact: 'a@example.com', client: { platform: 'mac', appVersion: '0.8.6', secret: 'x' } });
  assert.equal(item.status, 'new');
  assert.equal(item.content, '希望接入更多视频模型');
  createFeedback('feedback-user-b', { category: 'suggestion', content: '画布可以支持分组' });

  const mine = listMyFeedback('feedback-user-a');
  assert.deepEqual(mine.map(entry => entry.id), [item.id]);
  assert.equal(Object.hasOwn(mine[0], 'adminNote'), false);
  assert.equal(Object.hasOwn(mine[0], 'contact'), false);

  const admin = getAdminFeedback(item.id);
  assert.equal(admin.username, 'feedback_user_a');
  assert.deepEqual(admin.client, { platform: 'mac', appVersion: '0.8.6' });
  assert.equal(countNewFeedback(), 2);
});

test('feedback input is validated', () => {
  assert.throws(() => createFeedback('feedback-user-a', { category: 'other', content: '有效的内容哦' }), /反馈类型/);
  assert.throws(() => createFeedback('feedback-user-a', { category: 'bug', content: '短' }), /至少写/);
  assert.throws(() => createFeedback('feedback-user-a', { category: 'bug', content: '长'.repeat(2001) }), /不能超过/);
});

test('duplicate and overly frequent submissions are refused', () => {
  createFeedback('feedback-user-a', { category: 'feature', content: '支持批量下载' });
  assert.throws(() => createFeedback('feedback-user-a', { category: 'feature', content: '支持批量下载' }), error => error.statusCode === 409);
  for (let index = 1; index < FEEDBACK_HOURLY_LIMIT; index++) createFeedback('feedback-user-a', { category: 'feature', content: `第 ${index} 条建议内容` });
  assert.throws(() => createFeedback('feedback-user-a', { category: 'feature', content: '再来一条建议' }), error => error.statusCode === 429);
  const later = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  assert.equal(createFeedback('feedback-user-a', { category: 'feature', content: '再来一条建议' }, { createdAt: later }).status, 'new');
  assert.equal(createFeedback('feedback-user-b', { category: 'feature', content: '支持批量下载' }).status, 'new', 'limits are per user');
});

test('admins filter, update with version checks, and reply privately', () => {
  const a = createFeedback('feedback-user-a', { category: 'model', content: '想要 100% 好用的模型' });
  createFeedback('feedback-user-b', { category: 'bug', content: '上传偶尔失败' });
  assert.equal(listAdminFeedback({ category: 'model' }).total, 1);
  assert.equal(listAdminFeedback({ query: '100%' }).total, 1);
  assert.equal(listAdminFeedback({ query: '%' }).total, 1, 'LIKE wildcards are matched literally');
  assert.equal(listAdminFeedback({ query: 'feedback_user_b' }).items[0].category, 'bug');

  const { after } = updateFeedback(a.id, { status: 'planned', adminNote: '下个版本' }, { actorUserId: 'feedback-admin', expectedVersion: 1 });
  assert.equal(after.status, 'planned');
  assert.throws(() => updateFeedback(a.id, { status: 'done' }, { expectedVersion: 1 }), error => error.statusCode === 409);
  assert.equal(listMyFeedback('feedback-user-a')[0].status, 'planned');

  const reply = replyToFeedback(a.id, { title: '关于你的建议', content: '已经在排期了' }, { actorUserId: 'feedback-admin' });
  assert.equal(reply.after.replyAnnouncementId, reply.announcement.id);
  assert.equal(reply.after.status, 'planned', 'replying keeps a status that is already set');
  assert.equal(listMyFeedback('feedback-user-a')[0].replied, true);
  assert.equal(getNotification('feedback-user-a', reply.announcement.id).title, '关于你的建议');
  assert.equal(listNotifications('feedback-user-b').items.length, 0);
  assert.throws(() => getNotification('feedback-user-b', reply.announcement.id), /消息不存在/);
});

test('a reply to new feedback moves it to reviewing and failed replies change nothing', () => {
  const item = createFeedback('feedback-user-a', { category: 'suggestion', content: '希望有深色主题' });
  assert.throws(() => replyToFeedback(item.id, { title: '', content: '内容' }), /标题不能为空/);
  assert.equal(getAdminFeedback(item.id).version, 1);
  assert.equal(replyToFeedback(item.id, { title: '谢谢', content: '已上线' }).after.status, 'reviewing');
});

test('new feedback Feishu card carries the category and a trimmed body', () => {
  const card = feishu.feedbackCard({ user: { username: 'u' }, feedback: { category: 'model', content: '字'.repeat(700), createdAt } });
  assert.equal(card.card.header.title.content, '新的模型需求');
  assert.ok(card.card.elements[0].text.content.length <= 601);
});
