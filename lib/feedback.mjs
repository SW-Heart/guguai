// 建议与需求：用户提交，管理后台查看、处理并定向回复。
import { randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';
import { createAnnouncement } from './notifications.mjs';

export const FEEDBACK_CATEGORIES = { suggestion: '功能建议', feature: '新功能需求', model: '模型需求', bug: '问题反馈' };
export const FEEDBACK_STATUSES = { new: '待处理', reviewing: '评估中', planned: '已采纳', done: '已上线', declined: '暂不考虑' };
export const FEEDBACK_MIN_LENGTH = 5;
export const FEEDBACK_MAX_LENGTH = 2000;
export const FEEDBACK_HOURLY_LIMIT = 5;
export const FEEDBACK_DAILY_LIMIT = 20;
const CONTACT_MAX_LENGTH = 100;
const NOTE_MAX_LENGTH = 2000;
const HOUR_MS = 60 * 60 * 1000;

const now = () => new Date().toISOString();
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const length = value => Array.from(value).length;

function normalizeCategory(value) {
  const category = String(value || '');
  if (!Object.hasOwn(FEEDBACK_CATEGORIES, category)) throw fail('请选择反馈类型');
  return category;
}

function normalizeStatus(value) {
  const status = String(value || '');
  if (!Object.hasOwn(FEEDBACK_STATUSES, status)) throw fail('处理状态无效');
  return status;
}

function normalizeContent(value) {
  const content = String(value ?? '').replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
  if (length(content) < FEEDBACK_MIN_LENGTH) throw fail(`请至少写 ${FEEDBACK_MIN_LENGTH} 个字，方便我们理解你的想法`);
  if (length(content) > FEEDBACK_MAX_LENGTH) throw fail(`内容不能超过 ${FEEDBACK_MAX_LENGTH} 个字`);
  return content;
}

function normalizeContact(value) {
  const contact = String(value ?? '').trim();
  if (length(contact) > CONTACT_MAX_LENGTH) throw fail(`联系方式不能超过 ${CONTACT_MAX_LENGTH} 个字`);
  return contact;
}

// Only a few descriptive fields from the client are kept, each one short.
function normalizeClient(value) {
  const input = value && typeof value === 'object' ? value : {};
  const client = {};
  for (const key of ['platform', 'appVersion', 'view']) {
    const text = String(input[key] ?? '').trim().slice(0, 80);
    if (text) client[key] = text;
  }
  return client;
}

function parseClient(json) {
  try { return JSON.parse(json || '{}') || {}; } catch { return {}; }
}

function userFeedback(row) {
  return {
    id: row.id,
    category: row.category,
    content: row.content,
    status: row.status,
    replied: Boolean(row.reply_announcement_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function adminFeedback(row) {
  return {
    ...userFeedback(row),
    userId: row.user_id,
    username: row.username || '',
    nickname: row.nickname || '',
    phoneNumber: row.phone_number || '',
    adminAlias: row.admin_alias || '',
    contact: row.contact,
    client: parseClient(row.client_json),
    adminNote: row.admin_note,
    replyAnnouncementId: row.reply_announcement_id || null,
    handledBy: row.handled_by || null,
    version: row.version,
  };
}

export function createFeedback(userId, input = {}, { createdAt = now() } = {}) {
  const category = normalizeCategory(input.category);
  const content = normalizeContent(input.content);
  const contact = normalizeContact(input.contact);
  const client = normalizeClient(input.client);
  const at = Date.parse(createdAt);
  const hourAgo = new Date(at - HOUR_MS).toISOString();
  const dayAgo = new Date(at - 24 * HOUR_MS).toISOString();
  return tx(() => {
    const recent = sql(`SELECT
                          SUM(CASE WHEN created_at > :hourAgo THEN 1 ELSE 0 END) AS hourly,
                          COUNT(*) AS daily,
                          SUM(CASE WHEN content = :content THEN 1 ELSE 0 END) AS duplicates
                        FROM feedback_items
                        WHERE user_id = :userId AND created_at > :dayAgo`).get({ userId, content, hourAgo, dayAgo });
    if (recent.duplicates) throw fail('这条内容已经提交过了，我们会尽快查看', 409);
    if ((recent.hourly || 0) >= FEEDBACK_HOURLY_LIMIT || recent.daily >= FEEDBACK_DAILY_LIMIT) throw fail('提交得有点频繁，请稍后再试', 429);
    const id = randomUUID();
    sql(`INSERT INTO feedback_items(id, user_id, category, content, contact, client_json, status, created_at, updated_at, version)
         VALUES(:id, :userId, :category, :content, :contact, :clientJson, 'new', :createdAt, :createdAt, 1)`).run({
      id, userId, category, content, contact, clientJson: JSON.stringify(client), createdAt,
    });
    return userFeedback(sql('SELECT * FROM feedback_items WHERE id = :id').get({ id }));
  });
}

export function listMyFeedback(userId, { limit = 20 } = {}) {
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  return sql(`SELECT id, category, content, status, reply_announcement_id, created_at, updated_at
              FROM feedback_items WHERE user_id = :userId
              ORDER BY created_at DESC, id ASC LIMIT :limit`).all({ userId, limit: safeLimit }).map(userFeedback);
}

const adminColumns = `f.*, u.username, u.nickname, u.phone_number, u.admin_alias`;

export function listAdminFeedback({ status = '', category = '', query = '', limit = 200 } = {}) {
  const where = [];
  const params = { limit: Math.max(1, Math.min(500, Number(limit) || 200)) };
  if (status) { where.push('f.status = :status'); params.status = normalizeStatus(status); }
  if (category) { where.push('f.category = :category'); params.category = normalizeCategory(category); }
  const text = String(query || '').trim();
  if (text) {
    const like = column => `${column} LIKE :query ESCAPE '\\'`;
    where.push(`(${['f.content', 'f.contact', 'u.admin_alias', 'u.username', 'u.nickname', 'u.phone_number'].map(like).join(' OR ')} OR f.user_id = :exact)`);
    params.query = `%${text.replace(/[\\%_]/g, character => `\\${character}`)}%`;
    params.exact = text;
  }
  const condition = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM feedback_items f LEFT JOIN users u ON u.id = f.user_id ${condition}`;
  const items = sql(`SELECT ${adminColumns} ${from} ORDER BY f.created_at DESC, f.id ASC LIMIT :limit`).all(params).map(adminFeedback);
  const { limit: _limit, ...countParams } = params;
  const total = sql(`SELECT COUNT(*) AS total ${from}`).get(countParams).total;
  return { items, total, newCount: countNewFeedback() };
}

export function countNewFeedback() {
  return sql(`SELECT COUNT(*) AS count FROM feedback_items WHERE status = 'new'`).get().count;
}

export function getAdminFeedback(id) {
  const row = sql(`SELECT ${adminColumns} FROM feedback_items f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = :id`).get({ id });
  if (!row) throw fail('这条反馈不存在', 404);
  return adminFeedback(row);
}

export function updateFeedback(id, input = {}, { actorUserId = null, expectedVersion, updatedAt = now() } = {}) {
  return tx(() => {
    const before = getAdminFeedback(id);
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== before.version) {
      throw fail('这条反馈已被其他人更新，请刷新后重试', 409);
    }
    const status = input.status === undefined ? before.status : normalizeStatus(input.status);
    const adminNote = input.adminNote === undefined ? before.adminNote : String(input.adminNote ?? '').trim();
    if (length(adminNote) > NOTE_MAX_LENGTH) throw fail(`备注不能超过 ${NOTE_MAX_LENGTH} 个字`);
    const replyAnnouncementId = input.replyAnnouncementId === undefined ? before.replyAnnouncementId : (input.replyAnnouncementId || null);
    const result = sql(`UPDATE feedback_items
                        SET status = :status, admin_note = :adminNote, reply_announcement_id = :replyAnnouncementId,
                            handled_by = :actorUserId, updated_at = :updatedAt, version = version + 1
                        WHERE id = :id AND version = :version`).run({ id, status, adminNote, replyAnnouncementId, actorUserId, updatedAt, version: before.version });
    if (result.changes !== 1) throw fail('这条反馈已被其他人更新，请刷新后重试', 409);
    return { before, after: getAdminFeedback(id) };
  });
}

/** Replies with a message only the submitter can see, and links it to the feedback. */
export function replyToFeedback(id, { title, content, status } = {}, { actorUserId = null, expectedVersion } = {}) {
  return tx(() => {
    const feedback = getAdminFeedback(id);
    const announcement = createAnnouncement({ title, content, status: 'published', audience: 'users', recipientIds: [feedback.userId] }, { actorUserId });
    const nextStatus = status !== undefined ? status : feedback.status === 'new' ? 'reviewing' : feedback.status;
    const { before, after } = updateFeedback(id, { replyAnnouncementId: announcement.id, status: nextStatus }, { actorUserId, expectedVersion });
    return { before, after, announcement };
  });
}

export const __test = { normalizeClient, normalizeContent };
