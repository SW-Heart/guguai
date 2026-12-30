import { randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';

const PUBLIC_STATUSES = new Set(['published']);
const ADMIN_STATUSES = new Set(['draft', 'published', 'archived']);
const AUDIENCES = new Set(['all', 'api', 'users']);
export const MAX_RECIPIENTS = 500;
const MAX_CONTENT_LENGTH = 500_000;
const now = () => new Date().toISOString();

const ALLOWED_TAGS = new Set(['p', 'div', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'h2', 'h3', 'blockquote', 'ul', 'ol', 'li', 'a', 'img']);
const VOID_TAGS = new Set(['br', 'img']);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
}

function safeUrl(value, { image = false } = {}) {
  const url = String(value || '').trim();
  if (image && /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(url) && url.length <= 450_000) return url;
  if (/^(?:https?:\/\/|\/|#|mailto:)/i.test(url) && !/[\u0000-\u001f]/.test(url)) return url;
  return '';
}

function sanitizeAttributes(tag, rawAttributes) {
  const attributes = [];
  const pattern = /([a-z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/gi;
  let match;
  while ((match = pattern.exec(rawAttributes || ''))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (tag === 'img' && name === 'src') {
      const url = safeUrl(value, { image:true });
      if (url) attributes.push(`src="${escapeHtml(url)}"`);
    } else if (tag === 'img' && name === 'alt') {
      attributes.push(`alt="${escapeHtml(value).slice(0, 240)}"`);
    } else if (tag === 'a' && name === 'href') {
      const url = safeUrl(value);
      if (url) attributes.push(`href="${escapeHtml(url)}"`);
    } else if (tag === 'a' && name === 'title') {
      attributes.push(`title="${escapeHtml(value).slice(0, 240)}"`);
    }
  }
  if (tag === 'img' && !attributes.some(attribute => attribute.startsWith('src='))) return '';
  if (tag === 'a' && attributes.some(attribute => attribute.startsWith('href='))) attributes.push('target="_blank"', 'rel="noopener noreferrer"');
  return attributes.length ? ` ${attributes.join(' ')}` : '';
}

function decodeBasicEntities(value) {
  return String(value || '').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/gi, entity => ({ '&amp;':'&', '&lt;':'<', '&gt;':'>', '&quot;':'"', '&#39;':"'", '&nbsp;':' ' }[entity.toLowerCase()] || entity));
}

function stripAnnouncementMarkup(value) {
  return decodeBasicEntities(String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<\/(?:p|div|h2|h3|blockquote|li)>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countImages(html) {
  return (String(html || '').match(/<\s*img\b/gi) || []).length;
}

function sanitizeAnnouncementHtml(value, { rejectDroppedImages = false } = {}) {
  const source = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (!source) throw Object.assign(new Error('公告内容不能为空'), { statusCode: 400 });
  if (!/<\/?[a-z][^>]*>/i.test(source)) return escapeHtml(source).replace(/\n/g, '<br>');
  const sanitized = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(\/?)\s*([a-z][\w:-]*)([^>]*)>/gi, (match, closing, rawTag, rawAttributes) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      if (closing) return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
      const attributes = sanitizeAttributes(tag, rawAttributes);
      if (tag === 'img' && !attributes) return '';
      return `<${tag}${attributes}>`;
    });
  if (rejectDroppedImages && countImages(sanitized) < countImages(source)) throw Object.assign(new Error('有图片无法保存，请删除后通过“图片”按钮重新插入'), { statusCode: 400 });
  if (!stripAnnouncementMarkup(sanitized).trim() && !countImages(sanitized)) throw Object.assign(new Error('公告内容不能为空'), { statusCode: 400 });
  if (Array.from(sanitized).length > MAX_CONTENT_LENGTH) throw Object.assign(new Error(`公告内容不能超过 ${MAX_CONTENT_LENGTH} 个字符`), { statusCode: 400 });
  return sanitized;
}

// Text pasted into the editor arrives as one block per line, with leading spaces and
// blocks holding only spaces as blank lines. Runs on sanitized HTML, on save and on read,
// so older announcements are tidied too. A blank line becomes one empty <p>, which the
// dialogs show as a paragraph gap. Running it twice gives the same result.
const SPACE = '(?:\\s|&nbsp;|\\u00a0)';
const INLINE = '(?:[^<]|<\\/?(?:strong|b|em|i|u|s|a|br)\\b[^>]*>)*?';
const EMPTY_INLINE = new RegExp(`<(strong|b|em|i|u|s)>(${SPACE}*)<\\/\\1>`, 'g');
const LINE_START = new RegExp(`(<(?:p|div|li|h2|h3|blockquote)>(?:<(?:strong|b|em|i|u|s)>)*|<br>)${SPACE}+`, 'g');
const LINE_END = new RegExp(`${SPACE}+(<\\/(?:p|div|li|h2|h3|blockquote)>)`, 'g');
const BLANK_BLOCK = /<(p|div)>(?:<br>)*<\/\1>/g;
const BULLET_LINES = new RegExp(`(?:<(p|div)>[•●·]${INLINE}<\\/\\1>\\s*)+`, 'g');
const BULLET_LINE = new RegExp(`<(p|div)>[•●·]${SPACE}*(${INLINE})<\\/\\1>\\s*`, 'g');
// A short line that opens a section: numbered, or ending in a question mark or colon,
// after a blank line and directly followed by more text.
const SECTION_TITLE = /(<p><\/p>\s*)<(p|div)>((?:\d{1,2}[.、][^<]{1,58})|(?:[^<]{1,38}[？?：:]))<\/\2>(?=\s*<(?:p|div|ul|ol)>(?!<\/p>))/g;

function tidyAnnouncementHtml(html) {
  // Inline pictures can be very long; keep them out of the pattern matching.
  const images = [];
  const tidied = html
    .replace(/<img\b[^>]*>/g, image => `<img ${images.push(image) - 1}>`)
    .replace(EMPTY_INLINE, '$2')
    .replace(LINE_START, '$1')
    .replace(LINE_END, '$1')
    .replace(BLANK_BLOCK, '<p></p>')
    .replace(/<p><\/p>(?:\s*<p><\/p>)+/g, '<p></p>')
    .replace(/^(?:\s*<p><\/p>)+\s*/, '')
    .replace(/\s*<p><\/p>\s*((?:<\/div>\s*)*)$/, '$1')
    .replace(BULLET_LINES, lines => `<ul>${lines.replace(BULLET_LINE, '<li>$2</li>')}</ul>`)
    .replace(SECTION_TITLE, '$1<$2><strong>$3</strong></$2>');
  return tidied.replace(/<img (\d+)>/g, (match, index) => images[Number(index)]);
}

function contentFields(value, options) {
  const contentHtml = tidyAnnouncementHtml(sanitizeAnnouncementHtml(value, options));
  return { content:contentHtml, contentHtml, contentText:stripAnnouncementMarkup(contentHtml) };
}

function announcementFromRow(row, recipients = []) {
  if (!row) return null;
  const fields = contentFields(row.content);
  return {
    id: row.id,
    title: row.title,
    ...fields,
    audience: row.audience || 'all',
    recipients,
    status: row.status,
    publishedAt: row.published_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function normalizeText(value, label, maxLength) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw Object.assign(new Error(`${label}不能为空`), { statusCode: 400 });
  if (Array.from(text).length > maxLength) throw Object.assign(new Error(`${label}不能超过 ${maxLength} 个字符`), { statusCode: 400 });
  return text;
}

function normalizeStatus(value, fallback = 'draft') {
  const status = value === undefined || value === null || value === '' ? fallback : String(value);
  if (!ADMIN_STATUSES.has(status)) throw Object.assign(new Error('公告状态无效'), { statusCode: 400 });
  return status;
}

function normalizeAudience(value, fallback = 'all') {
  const audience = value === undefined || value === null || value === '' ? fallback : String(value);
  if (!AUDIENCES.has(audience)) throw Object.assign(new Error('发送对象无效'), { statusCode: 400 });
  return audience;
}

// Recipients must be real accounts; unknown ids are rejected rather than silently dropped.
function normalizeRecipientIds(value) {
  const ids = [...new Set((Array.isArray(value) ? value : []).map(id => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) throw Object.assign(new Error('请至少选择一位接收用户'), { statusCode: 400 });
  if (ids.length > MAX_RECIPIENTS) throw Object.assign(new Error(`一次最多发送给 ${MAX_RECIPIENTS} 位用户`), { statusCode: 400 });
  const known = new Set(sql(`SELECT id FROM users WHERE id IN (SELECT value FROM json_each(:ids))`).all({ ids: JSON.stringify(ids) }).map(row => row.id));
  const missing = ids.filter(id => !known.has(id));
  if (missing.length) throw Object.assign(new Error(`有 ${missing.length} 位接收用户不存在，请刷新后重试`), { statusCode: 400 });
  return ids;
}

function replaceRecipients(announcementId, audience, recipientIds) {
  sql('DELETE FROM announcement_recipients WHERE announcement_id = :announcementId').run({ announcementId });
  if (audience !== 'users') return;
  const insert = sql('INSERT INTO announcement_recipients(announcement_id, user_id) VALUES(:announcementId, :userId)');
  for (const userId of recipientIds) insert.run({ announcementId, userId });
}

function recipientIdsFor(announcementId) {
  return sql('SELECT user_id FROM announcement_recipients WHERE announcement_id = :announcementId ORDER BY user_id').all({ announcementId }).map(row => row.user_id);
}

function recipientsFor(announcementId) {
  return sql(`SELECT u.id, u.username, u.nickname, u.phone_number, u.admin_alias
              FROM announcement_recipients x JOIN users u ON u.id = x.user_id
              WHERE x.announcement_id = :announcementId
              ORDER BY u.username, u.id`).all({ announcementId })
    .map(row => ({ id: row.id, username: row.username, nickname: row.nickname || '', phoneNumber: row.phone_number || '', adminAlias: row.admin_alias || '' }));
}

// 'api' messages appear only on the API platform; the website and clients never list or count them.
// Every user-facing query binds :userId and :apiSite, so a message sent to specific people is never visible
// to, or markable by, anyone else — even when they know its id.
function publicWhere() {
  return `a.status = 'published' AND (a.published_at IS NULL OR a.published_at <= :now)
          AND (a.audience = 'all' OR (a.audience = 'api' AND :apiSite = 1) OR EXISTS (SELECT 1 FROM announcement_recipients x
                                             WHERE x.announcement_id = a.id AND x.user_id = :userId))`;
}

const adminAnnouncementMeta = `id, title, status, audience, published_at, created_by, updated_by,
                           created_at, updated_at, version,
                           (SELECT COUNT(*) FROM announcement_recipients x WHERE x.announcement_id = announcements.id) AS recipient_count`;

// The admin list only needs a short text preview. Full bodies (which may hold inline pictures)
// are loaded one at a time when an announcement is opened for editing.
export function listAdminAnnouncements({ status = '', audience = '', recipientId = '' } = {}) {
  const params = {};
  const where = [];
  if (status) {
    if (!ADMIN_STATUSES.has(status)) throw Object.assign(new Error('公告状态无效'), { statusCode: 400 });
    where.push('status = :status');
    params.status = status;
  }
  if (audience) {
    where.push('audience = :audience');
    params.audience = normalizeAudience(audience);
  }
  if (recipientId) {
    where.push('EXISTS (SELECT 1 FROM announcement_recipients x WHERE x.announcement_id = announcements.id AND x.user_id = :recipientId)');
    params.recipientId = String(recipientId);
  }
  const rows = sql(`SELECT ${adminAnnouncementMeta}
                    FROM announcements
                    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                    ORDER BY updated_at DESC, id ASC`).all(params);
  return rows.map(row => ({
    id: row.id,
    title: row.title,
    contentText: previewFor(row),
    audience: row.audience || 'all',
    recipientCount: row.recipient_count,
    status: row.status,
    publishedAt: row.published_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    summary: true,
  }));
}

export function getAdminAnnouncement(id) {
  const row = sql(`SELECT ${adminAnnouncementMeta}, content FROM announcements WHERE id = :id`).get({ id });
  if (!row) throw Object.assign(new Error('公告不存在'), { statusCode: 404 });
  return announcementFromRow(row, recipientsFor(row.id));
}

// List views never read full bodies from the database: only the short preview text is cached,
// and a body is read (one row at a time) only when its preview is missing or the row changed.
const previewCache = new Map();
const previewCacheLimit = 1_000;
const summaryTextLength = 240;

function previewText(contentText) {
  const preview = Array.from(contentText);
  return preview.length > summaryTextLength ? `${preview.slice(0, summaryTextLength).join('')}…` : contentText;
}

function rememberPreview(row, contentText) {
  const preview = previewText(contentText);
  if (previewCache.size >= previewCacheLimit) previewCache.delete(previewCache.keys().next().value);
  previewCache.set(`${row.id}:${row.version}`, preview);
  return preview;
}

function previewFor(row) {
  const cached = previewCache.get(`${row.id}:${row.version}`);
  if (cached !== undefined) return cached;
  const content = row.content ?? sql('SELECT content FROM announcements WHERE id = :id').get({ id: row.id })?.content;
  return rememberPreview(row, content ? contentFields(content).contentText : '');
}

function publicNotification(row, { summary = false } = {}) {
  const base = { id: row.id, title: row.title, publishedAt: row.published_at || row.created_at, updatedAt: row.updated_at, isRead: Boolean(row.is_read) };
  if (summary) return { ...base, contentText: previewFor(row), summary: true };
  const { contentHtml, contentText } = contentFields(row.content);
  rememberPreview(row, contentText);
  return { ...base, contentHtml, contentText };
}

const publicNotificationMeta = `a.id, a.title, a.published_at, a.created_at, a.updated_at, a.version,
                            CASE WHEN r.announcement_id IS NULL THEN 0 ELSE 1 END AS is_read`;
const publicNotificationColumns = `${publicNotificationMeta}, a.content`;

export function unreadNotificationCount(userId, { apiSite = false, at = now() } = {}) {
  return sql(`SELECT COUNT(*) AS count
              FROM announcements a
              LEFT JOIN announcement_reads r
                ON r.announcement_id = a.id AND r.user_id = :userId
              WHERE ${publicWhere()} AND r.announcement_id IS NULL`).get({ userId, now: at, apiSite: Number(apiSite) }).count;
}

// The summary view leaves out full bodies so background refreshes stay small.
export function listNotifications(userId, { limit = 200, summary = false, apiSite = false } = {}) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 200));
  const params = { userId, now: now(), limit: safeLimit, apiSite: Number(apiSite) };
  const items = sql(`SELECT ${summary ? publicNotificationMeta : publicNotificationColumns}
                     FROM announcements a
                     LEFT JOIN announcement_reads r
                       ON r.announcement_id = a.id AND r.user_id = :userId
                     WHERE ${publicWhere()}
                     ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id ASC
                     LIMIT :limit`).all(params).map(row => publicNotification(row, { summary }));
  return { items, unreadCount: unreadNotificationCount(userId, { apiSite, at: params.now }) };
}

export function getNotification(userId, announcementId, { apiSite = false } = {}) {
  const row = sql(`SELECT ${publicNotificationColumns}
                   FROM announcements a
                   LEFT JOIN announcement_reads r
                     ON r.announcement_id = a.id AND r.user_id = :userId
                   WHERE a.id = :announcementId AND ${publicWhere()}`).get({ userId, announcementId, now: now(), apiSite: Number(apiSite) });
  if (!row) throw Object.assign(new Error('消息不存在'), { statusCode: 404 });
  return publicNotification(row);
}

export function createAnnouncement({ title, content, status = 'draft', audience = 'all', recipientIds = [] }, { actorUserId = null, createdAt = now() } = {}) {
  const normalizedTitle = normalizeText(title, '公告标题', 120);
  const normalizedContent = contentFields(content, { rejectDroppedImages:true });
  const normalizedStatus = normalizeStatus(status);
  const normalizedAudience = normalizeAudience(audience);
  const recipients = normalizedAudience === 'users' ? normalizeRecipientIds(recipientIds) : [];
  const id = randomUUID();
  const publishedAt = normalizedStatus === 'published' ? createdAt : null;
  const doc = { id, title: normalizedTitle, ...normalizedContent, status: normalizedStatus, audience: normalizedAudience, recipientIds: recipients, publishedAt, createdBy: actorUserId, updatedBy: actorUserId, createdAt, updatedAt: createdAt, version: 1 };
  tx(() => {
    sql(`INSERT INTO announcements(id, title, content, status, audience, published_at, created_by, updated_by, created_at, updated_at, version, doc_json)
         VALUES(:id, :title, :content, :status, :audience, :publishedAt, :createdBy, :updatedBy, :createdAt, :updatedAt, 1, :docJson)`).run({
      id, title: normalizedTitle, content: normalizedContent.content, status: normalizedStatus, audience: normalizedAudience, publishedAt, createdBy: actorUserId, updatedBy: actorUserId, createdAt, updatedAt: createdAt, docJson: JSON.stringify(doc),
    });
    replaceRecipients(id, normalizedAudience, recipients);
  });
  return doc;
}

export function updateAnnouncement(id, input = {}, { actorUserId = null, expectedVersion } = {}) {
  const row = sql('SELECT * FROM announcements WHERE id = :id').get({ id });
  if (!row) throw Object.assign(new Error('公告不存在'), { statusCode: 404 });
  if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== row.version) {
    throw Object.assign(new Error('公告已被其他操作更新，请刷新后重试'), { statusCode: 409 });
  }
  const title = input.title === undefined ? row.title : normalizeText(input.title, '公告标题', 120);
  const content = input.content === undefined ? contentFields(row.content) : contentFields(input.content, { rejectDroppedImages:true });
  const status = normalizeStatus(input.status, row.status);
  const audience = normalizeAudience(input.audience, row.audience || 'all');
  const recipientsChanged = input.audience !== undefined || input.recipientIds !== undefined;
  const recipientIds = audience !== 'users' ? []
    : input.recipientIds !== undefined ? normalizeRecipientIds(input.recipientIds)
    : recipientsChanged ? normalizeRecipientIds(recipientIdsFor(row.id)) : recipientIdsFor(row.id);
  const updatedAt = now();
  const publishedAt = status === 'published' ? (row.published_at || updatedAt) : null;
  const version = row.version + 1;
  const doc = { id: row.id, title, ...content, status, audience, recipientIds, publishedAt, createdBy: row.created_by, updatedBy: actorUserId, createdAt: row.created_at, updatedAt, version };
  tx(() => {
    const result = sql(`UPDATE announcements
         SET title = :title, content = :content, status = :status, audience = :audience, published_at = :publishedAt,
             updated_by = :updatedBy, updated_at = :updatedAt, version = :version, doc_json = :docJson
         WHERE id = :id AND version = :expectedVersion`).run({
      id: row.id, title, content:content.content, status, audience, publishedAt, updatedBy: actorUserId, updatedAt, version, expectedVersion: row.version, docJson: JSON.stringify(doc),
    });
    if (result.changes !== 1) throw Object.assign(new Error('公告已被其他操作更新，请刷新后重试'), { statusCode: 409 });
    if (recipientsChanged) replaceRecipients(row.id, audience, recipientIds);
  });
  return doc;
}

export function markNotificationRead(userId, announcementId, { apiSite = false, readAt = now() } = {}) {
  const result = tx(() => {
    const exists = sql(`SELECT 1 AS found FROM announcements a WHERE a.id = :announcementId AND ${publicWhere()}`).get({ announcementId, userId, now: readAt, apiSite: Number(apiSite) });
    if (!exists) throw Object.assign(new Error('消息不存在'), { statusCode: 404 });
    sql(`INSERT INTO announcement_reads(announcement_id, user_id, read_at)
         VALUES(:announcementId, :userId, :readAt)
         ON CONFLICT(announcement_id, user_id) DO UPDATE SET read_at = excluded.read_at`).run({ announcementId, userId, readAt });
    return { ok: true };
  });
  return result;
}

export function markAllNotificationsRead(userId, { apiSite = false, readAt = now() } = {}) {
  return tx(() => sql(`INSERT INTO announcement_reads(announcement_id, user_id, read_at)
                       SELECT a.id, :userId, :readAt
                       FROM announcements a
                       LEFT JOIN announcement_reads r
                         ON r.announcement_id = a.id AND r.user_id = :userId
                       WHERE ${publicWhere()} AND r.announcement_id IS NULL`).run({ userId, readAt, now: readAt, apiSite: Number(apiSite) }).changes);
}

export const __test = { announcementFromRow, contentFields, normalizeText, normalizeStatus, normalizeAudience, publicWhere, PUBLIC_STATUSES, sanitizeAnnouncementHtml, stripAnnouncementMarkup };
