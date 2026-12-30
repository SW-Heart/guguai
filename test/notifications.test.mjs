import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { createAnnouncement, getAdminAnnouncement, getNotification, listAdminAnnouncements, listNotifications, markAllNotificationsRead, markNotificationRead, unreadNotificationCount, updateAnnouncement } from '../lib/notifications.mjs';
import { insertUser } from '../lib/store.mjs';

const createdAt = new Date().toISOString();

beforeEach(() => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  for (const [id, username, role] of [['notification-admin', 'notification_admin', 'admin'], ['notification-user-a', 'notification_user_a', 'user'], ['notification-user-b', 'notification_user_b', 'user']]) {
    insertUser({ id, username, role, status: 'active', passwordHash: 'test', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt });
  }
});

afterEach(() => closeDatabase({ checkpoint: false }));

test('only published announcements are visible and unread state is isolated per user', () => {
  const draft = createAnnouncement({ title: '草稿', content: '不可见', status: 'draft' }, { actorUserId: 'notification-admin' });
  const published = createAnnouncement({ title: '上线通知', content: '第一行\n第二行', status: 'published' }, { actorUserId: 'notification-admin' });

  assert.deepEqual(new Set(listAdminAnnouncements().map(item => item.id)), new Set([published.id, draft.id]));
  assert.equal(listNotifications('notification-user-a').unreadCount, 1);
  assert.equal(listNotifications('notification-user-b').items[0].isRead, false);

  markNotificationRead('notification-user-a', published.id);
  assert.equal(listNotifications('notification-user-a').unreadCount, 0);
  assert.equal(listNotifications('notification-user-b').unreadCount, 1);
});

test('mark all read and publishing an existing draft update unread counts', () => {
  const draft = createAnnouncement({ title: '准备发布', content: '内容', status: 'draft' }, { actorUserId: 'notification-admin' });
  updateAnnouncement(draft.id, { status: 'published' }, { actorUserId: 'notification-admin', expectedVersion: draft.version });
  createAnnouncement({ title: '第二条', content: '更多内容', status: 'published' }, { actorUserId: 'notification-admin' });
  assert.equal(listNotifications('notification-user-a').unreadCount, 2);

  markAllNotificationsRead('notification-user-a');
  assert.equal(listNotifications('notification-user-a').unreadCount, 0);
  assert.equal(listNotifications('notification-user-a').items.length, 2);
});

test('announcement update uses optimistic version checking', () => {
  const announcement = createAnnouncement({ title: '原始标题', content: '内容', status: 'draft' }, { actorUserId: 'notification-admin' });
  updateAnnouncement(announcement.id, { title: '新标题' }, { actorUserId: 'notification-admin', expectedVersion: announcement.version });
  assert.throws(() => updateAnnouncement(announcement.id, { title: '过期修改' }, { actorUserId: 'notification-admin', expectedVersion: announcement.version }), /已被其他操作更新/);
});

test('rich announcement content is sanitized and exposes a plain-text preview', () => {
  const announcement = createAnnouncement({ title: '图文通知', content: '<p><strong>重点</strong><br><img src="https://example.com/banner.png" onerror="alert(1)"></p>', status: 'published' }, { actorUserId: 'notification-admin' });
  assert.match(announcement.contentHtml, /<strong>重点<\/strong>/);
  assert.match(announcement.contentHtml, /src="https:\/\/example\.com\/banner\.png"/);
  assert.doesNotMatch(announcement.contentHtml, /onerror/);
  assert.equal(announcement.contentText, '重点');
  assert.equal(listNotifications('notification-user-a').items[0].contentHtml, announcement.contentHtml);
  assert.equal(listNotifications('notification-user-a').items[0].contentText, '重点');
});

test('background summaries leave out full bodies and inline pictures', () => {
  const picture = `data:image/png;base64,${'A'.repeat(40_000)}`;
  const body = `<p>${'很长的公告内容'.repeat(80)}</p><img src="${picture}">`;
  const announcement = createAnnouncement({ title: '图文公告', content: body, status: 'published' }, { actorUserId: 'notification-admin' });
  const full = listNotifications('notification-user-a');
  assert.ok(JSON.stringify(full).includes(picture));
  assert.equal(Object.hasOwn(full.items[0], 'content'), false, 'the same markup is not sent twice');
  const summary = listNotifications('notification-user-a', { summary: true });
  assert.equal(summary.unreadCount, 1);
  assert.equal(summary.items[0].summary, true);
  assert.equal(summary.items[0].contentHtml, undefined);
  assert.ok(Array.from(summary.items[0].contentText).length <= 241);
  assert.ok(JSON.stringify(summary).length < 2_000);
  const detail = getNotification('notification-user-a', announcement.id);
  assert.equal(detail.contentHtml, full.items[0].contentHtml);
  assert.equal(detail.isRead, false);
  markNotificationRead('notification-user-a', announcement.id);
  assert.equal(unreadNotificationCount('notification-user-a'), 0);
  assert.equal(getNotification('notification-user-a', announcement.id).isRead, true);
  updateAnnouncement(announcement.id, { content: '<p>已更新</p>' }, { actorUserId: 'notification-admin' });
  assert.equal(getNotification('notification-user-a', announcement.id).contentHtml, '<p>已更新</p>', 'edited announcements are not served from the old cached body');
  assert.throws(() => getNotification('notification-user-a', 'missing'), /消息不存在/);
});

test('announcement images are kept, image-only content is allowed, and unsavable images fail loudly', () => {
  const image = 'data:image/webp;base64,AAAA';
  const imageOnly = createAnnouncement({ title: '仅图片', content: `<img src="${image}" alt="截图">`, status: 'published' }, { actorUserId: 'notification-admin' });
  assert.match(imageOnly.contentHtml, /<img src="data:image\/webp;base64,AAAA"/);
  const oversized = `<div>说明</div><img src="data:image/png;base64,${'A'.repeat(500_000)}">`;
  assert.throws(() => createAnnouncement({ title: '大图', content: oversized, status: 'draft' }, { actorUserId: 'notification-admin' }), /有图片无法保存/);
  assert.throws(() => updateAnnouncement(imageOnly.id, { content: '<div>说明</div><img src="blob:https://example.com/1">', expectedVersion: imageOnly.version }, { actorUserId: 'notification-admin' }), /有图片无法保存/);
});

test('admin announcement list leaves out full bodies and pictures; the detail view keeps them', () => {
  const picture = `data:image/png;base64,${'A'.repeat(200_000)}`;
  const longText = '长'.repeat(400);
  const announcement = createAnnouncement({ title: '带图公告', content: `<p>${longText}</p><img src="${picture}">`, status: 'draft' }, { actorUserId: 'notification-admin' });

  const [item] = listAdminAnnouncements();
  assert.equal(item.id, announcement.id);
  assert.equal(item.version, 1);
  assert.equal(item.content, undefined);
  assert.equal(item.contentHtml, undefined);
  assert.ok(Array.from(item.contentText).length <= 241);
  assert.ok(JSON.stringify(item).length < 2_000);

  const detail = getAdminAnnouncement(announcement.id);
  assert.ok(detail.contentHtml.includes(picture));
  assert.equal(detail.version, 1);
  assert.throws(() => getAdminAnnouncement('missing-announcement'), /公告不存在/);
});

test('list previews follow edits and stay short for both admin and user views', () => {
  const announcement = createAnnouncement({ title: '预览', content: '<p>旧内容</p>', status: 'published' }, { actorUserId: 'notification-admin' });
  assert.equal(listAdminAnnouncements()[0].contentText, '旧内容');
  assert.equal(listNotifications('notification-user-a', { summary: true }).items[0].contentText, '旧内容');

  updateAnnouncement(announcement.id, { content: `<p>${'新'.repeat(300)}</p>` }, { actorUserId: 'notification-admin', expectedVersion: 1 });
  const [summary] = listNotifications('notification-user-a', { summary: true }).items;
  assert.equal(summary.summary, true);
  assert.equal(summary.contentHtml, undefined);
  assert.equal(summary.contentText, `${'新'.repeat(240)}…`);
  assert.equal(listAdminAnnouncements()[0].contentText, `${'新'.repeat(240)}…`);
  assert.equal(listNotifications('notification-user-a').items[0].contentText, '新'.repeat(300));
});

test('messages sent to specific users are only visible to and markable by those users', () => {
  createAnnouncement({ title: '全员', content: '大家好', status: 'published' }, { actorUserId: 'notification-admin' });
  const targeted = createAnnouncement({ title: '给 A', content: '只给你', status: 'published', audience: 'users', recipientIds: ['notification-user-a', 'notification-user-a'] }, { actorUserId: 'notification-admin' });
  assert.deepEqual(targeted.recipientIds, ['notification-user-a']);

  assert.equal(listNotifications('notification-user-a').unreadCount, 2);
  assert.equal(listNotifications('notification-user-a', { summary: true }).items.length, 2);
  assert.equal(listNotifications('notification-user-b').unreadCount, 1);
  assert.deepEqual(listNotifications('notification-user-b').items.map(item => item.title), ['全员']);
  assert.throws(() => getNotification('notification-user-b', targeted.id), /消息不存在/);
  assert.throws(() => markNotificationRead('notification-user-b', targeted.id), /消息不存在/);
  markAllNotificationsRead('notification-user-b');
  assert.equal(listNotifications('notification-user-a').unreadCount, 2, 'B marking all read never touches A');
  assert.equal(getNotification('notification-user-a', targeted.id).title, '给 A');

  const admin = listAdminAnnouncements({ audience: 'users' });
  assert.deepEqual(admin.map(item => [item.id, item.recipientCount]), [[targeted.id, 1]]);
  assert.deepEqual(listAdminAnnouncements({ recipientId: 'notification-user-a' }).map(item => item.id), [targeted.id]);
  assert.deepEqual(getAdminAnnouncement(targeted.id).recipients.map(item => item.id), ['notification-user-a']);

  // Editing the text keeps the recipients; changing them moves visibility.
  const edited = updateAnnouncement(targeted.id, { title: '给 A（更新）' }, { actorUserId: 'notification-admin' });
  assert.deepEqual(edited.recipientIds, ['notification-user-a']);
  updateAnnouncement(targeted.id, { recipientIds: ['notification-user-b'] }, { actorUserId: 'notification-admin' });
  assert.throws(() => getNotification('notification-user-a', targeted.id), /消息不存在/);
  assert.equal(getNotification('notification-user-b', targeted.id).title, '给 A（更新）');
  updateAnnouncement(targeted.id, { audience: 'all' }, { actorUserId: 'notification-admin' });
  assert.equal(getAdminAnnouncement(targeted.id).recipients.length, 0);
  assert.equal(getNotification('notification-user-a', targeted.id).title, '给 A（更新）');
});

test('targeted messages require existing recipients', () => {
  assert.throws(() => createAnnouncement({ title: '空', content: '内容', status: 'published', audience: 'users', recipientIds: [] }, { actorUserId: 'notification-admin' }), /至少选择一位/);
  assert.throws(() => createAnnouncement({ title: '错', content: '内容', status: 'published', audience: 'users', recipientIds: ['ghost'] }, { actorUserId: 'notification-admin' }), /不存在/);
  assert.throws(() => createAnnouncement({ title: '错', content: '内容', audience: 'some' }, { actorUserId: 'notification-admin' }), /发送对象无效/);
  const broadcast = createAnnouncement({ title: '全员', content: '内容', status: 'draft' }, { actorUserId: 'notification-admin' });
  assert.throws(() => updateAnnouncement(broadcast.id, { audience: 'users' }, { actorUserId: 'notification-admin' }), /至少选择一位/);
});

test('text pasted line by line is tidied into paragraphs, titles and lists', () => {
  const pasted = '<p>现已上线。</p><p>&nbsp;&nbsp;</p><p>&nbsp; 1. MAGI 2：1080p</p><p>&nbsp; 4–30 秒可选。</p><p>&nbsp;&nbsp;</p><p><br></p><p>&nbsp; <b>怎么选？</b><b></b></p><p>&nbsp; • 短片选标准版</p><p>&nbsp; • 长片选<b>特价版</b></p><p>&nbsp;&nbsp;</p><p>&nbsp; GuGu AI</p><p>&nbsp;</p>';
  const expected = '<p>现已上线。</p><p></p><p><strong>1. MAGI 2：1080p</strong></p><p>4–30 秒可选。</p><p></p><p><b>怎么选？</b></p><ul><li>短片选标准版</li><li>长片选<b>特价版</b></li></ul><p></p><p>GuGu AI</p>';
  const saved = createAnnouncement({ title: '上线', content: pasted, status: 'published' }, { actorUserId: 'notification-admin' });
  assert.equal(saved.contentHtml, expected);
  assert.match(saved.contentText, /• 短片选标准版\n• 长片选特价版/);
  assert.equal(updateAnnouncement(saved.id, { content: saved.contentHtml.replaceAll('<p></p>', '<p><br></p>') }, { actorUserId: 'notification-admin' }).contentHtml, expected, 'saving again changes nothing');

  // Announcements stored before this change are tidied when read.
  openDatabase().prepare('UPDATE announcements SET content = ? WHERE id = ?').run(pasted, saved.id);
  assert.equal(getNotification('notification-user-a', saved.id).contentHtml, expected);
});

test('tidying keeps pictures and ordinary text', () => {
  const picture = `data:image/webp;base64,${'A'.repeat(400_000)}`;
  const saved = createAnnouncement({ title: '图', content: `说明<div>&nbsp;<img src="${picture}"></div><div>1. 只有一行</div><div><br></div>`, status: 'published' }, { actorUserId: 'notification-admin' });
  assert.equal(saved.contentHtml, `说明<div><img src="${picture}"></div><div>1. 只有一行</div>`);
});

test('messages for the API platform never reach the client, not even as an unread count', () => {
  const user = 'notification-user-a';
  const site = { apiSite: true };
  const everyone = createAnnouncement({ title: '全员', content: '内容', status: 'published' });
  const platform = createAnnouncement({ title: '开放平台', content: '内容', status: 'published', audience: 'api' });
  assert.deepEqual(listNotifications(user).items.map(item => item.id), [everyone.id]);
  assert.equal(listNotifications(user).unreadCount, 1);
  assert.throws(() => getNotification(user, platform.id), /消息不存在/);
  assert.throws(() => markNotificationRead(user, platform.id), /消息不存在/);
  assert.equal(listNotifications(user, site).items.length, 2);
  assert.equal(getNotification(user, platform.id, site).title, '开放平台');

  markAllNotificationsRead(user);
  assert.equal(unreadNotificationCount(user), 0);
  assert.equal(unreadNotificationCount(user, site), 1, 'reading everything in the client leaves the platform message unread');
  markNotificationRead(user, platform.id, site);
  assert.equal(unreadNotificationCount(user, site), 0);
  assert.deepEqual(listAdminAnnouncements({ audience: 'api' }).map(item => item.id), [platform.id]);
});
