import { createTrialCode, listTrialClaims, listTrialCodes, updateTrialCode } from './trial-passes.mjs';
import { testTextModel } from './text-model-test.mjs';
import { textModels } from './text-models.mjs';
import { randomInt, randomUUID } from 'node:crypto';
import { bodyBuffer, sendJson } from '../server/http-protocol.mjs';
import { sql, tx } from './db.mjs';
import { clientIp, createLoginAttemptLimiter, hashPassword, hashToken, normalizePhoneNumber, randomToken, verifyPassword } from './auth.mjs';
import { appendAuditEvent, appendSystemEvent } from './audit.mjs';
import { adjustCredits } from './ledger.mjs';
import { microToCredits } from './billing.mjs';
import { createPricingVersion, currentPricing, pricingHistory, parsePrice, modelPriceFields } from './pricing.mjs';
import { listModelControls, updateModelControl } from './model-controls.mjs';
import { checkImageChannel, createImageRoute, deleteImageRoute, IMAGE_ROUTE_MODELS, imageRouteHealth, listImageChannels, listImageRoutePolicies, listImageRoutes, updateImageRoute, updateImageRoutePolicy } from './image-routes.mjs';
import { checkModelRoutes, consolidateSeedanceModelRoutes, deleteModelRoute, createModelRoute, createModelRouteCredential, listModelRouteChannels, listModelRoutes, listRoutePolicies, publicModelPrices, updateModelRoute, updateModelRouteCredential, updateRoutePolicy } from './model-routes.mjs';
import { decodeCursor, encodeCursor, findUserByPhoneNumber, insertUser, loginNameTaken, parseLimit } from './store.mjs';
import { createAnnouncement, getAdminAnnouncement, listAdminAnnouncements, updateAnnouncement } from './notifications.mjs';
import { countNewFeedback, getAdminFeedback, listAdminFeedback, replyToFeedback, updateFeedback } from './feedback.mjs';
import {
  getAdminSupportContext,
  getAdminSupportConversation,
  getAdminSupportMessages,
  getAdminSupportUnreadSummary,
  getSupportAttachment,
  listAdminSupportConversations,
  markAdminSupportRead,
  registerSupportAttachment,
  sendAdminSupportMessage,
  SUPPORT_QUICK_REPLIES,
  updateAdminSupportConversation,
} from './support-chat.mjs';
import {
  detectSupportImageType,
  putSupportAttachmentObject,
  sendSupportAttachmentResponse,
  SUPPORT_CHAT_MAX_IMAGE_BYTES,
  supportChatObjectKey,
} from './support-chat-media.mjs';
import { attachAdminSupportStream, updateAdminStreamFocus } from './support-chat-hub.mjs';
import { isSupportLogKey, signedSupportLogUrl } from './support-logs.mjs';
import { promptPrecheckStats } from './prompt-precheck-stats.mjs';
import { discountableModelPrices, listUserModelDiscounts, replaceUserModelDiscounts } from './user-discounts.mjs';
import { usageReport } from './usage-report.mjs';
import { countedTask, countedTaskId } from './generation-tasks.mjs';
import { findIssue, issueCounts, issueEvents, issueFilters, issueSelect, publicIssue, resolveOpenIssues, setIssueStatus, stackLocation } from './error-issues.mjs';

const ADMIN_SESSION_MAX_AGE = 4 * 60 * 60;
const adminLoginLimiter = createLoginAttemptLimiter({ maxAttempts: 5, windowMs: 15 * 60_000 });
const now = () => new Date().toISOString();
const totalSpentExpression = `COALESCE(SUM(CASE
  WHEN amount_micro < 0 THEN -amount_micro
  WHEN type = 'generation_refund' THEN -amount_micro
  ELSE 0
END), 0)`;
const parseCookies = (header = '') => Object.fromEntries(header.split(';').map(part => part.trim().split('='))
  .filter(item => item[0]).map(([key, ...rest]) => [key, decodeURIComponent(rest.join('='))]));
const publicAdmin = user => ({ id: user.id, username: user.username, role: user.role, status: user.status, createdAt: user.createdAt });

async function bodyJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('请求体过大'), { statusCode: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('JSON 格式不正确'), { statusCode: 400 }); }
}

function requestId(req) {
  const value = String(req.headers['x-request-id'] || '').trim();
  return value && value.length <= 100 ? value : randomUUID();
}

function requestAudit(req, id) {
  return { requestId: id, ip: clientIp(req), userAgent: req.headers['user-agent'] || null };
}

function adminSession(req) {
  const token = parseCookies(req.headers.cookie).gugu_admin_session;
  if (!token) return null;
  const row = sql(`
    SELECT s.token_hash AS tokenHash, s.csrf_token_hash AS csrfTokenHash, s.expires_at AS expiresAt,
           u.id, u.username, u.role, u.status, u.created_at AS createdAt, u.doc_json
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = :tokenHash AND s.scope = 'admin'
  `).get({ tokenHash: hashToken(token) });
  if (!row || row.expiresAt <= now() || row.status !== 'active' || row.role !== 'admin') {
    if (row) sql('DELETE FROM sessions WHERE token_hash = :tokenHash').run({ tokenHash: row.tokenHash });
    return null;
  }
  return { token, tokenHash: row.tokenHash, csrfTokenHash: row.csrfTokenHash, user: { id: row.id, username: row.username, role: row.role, status: row.status, createdAt: row.createdAt } };
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function requireAdmin(req, res, { write = false } = {}) {
  const session = adminSession(req);
  if (!session) { sendJson(res, 401, { error: '请先登录管理员账号' }); return null; }
  if (write) {
    if (!originAllowed(req)) { sendJson(res, 403, { error: '请求来源不允许' }); return null; }
    const csrf = String(req.headers['x-csrf-token'] || '');
    if (!csrf || csrf.length > 256 || hashToken(csrf) !== session.csrfTokenHash) { sendJson(res, 403, { error: '管理员操作凭证无效' }); return null; }
  }
  return session;
}

function setAdminCookie(res, token) {
  res.setHeader('Set-Cookie', `gugu_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}

function clearAdminCookie(res) {
  res.setHeader('Set-Cookie', 'gugu_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
}

function rowDoc(row, field = 'doc_json') {
  if (!row) return null;
  try { return JSON.parse(row[field]); } catch { return null; }
}

function totalSpentMicro(userId) {
  return sql(`SELECT ${totalSpentExpression} AS total_spent_micro
              FROM credit_entries
              WHERE user_id = :userId`).get({ userId }).total_spent_micro;
}

function pageQuery({ scope, table, where = [], params = {}, timeColumn = 'created_at', idColumn = 'id', numericSort = false, limit, cursor, select = '*' }) {
  const conditions = [...where];
  const queryParams = { ...params, limit: limit + 1 };
  const total = sql(`SELECT COUNT(*) AS total FROM ${table} WHERE ${conditions.length ? conditions.join(' AND ') : '1=1'}`).get(params).total;
  const position = decodeCursor(scope, cursor);
  if (position) {
    // Cursor values travel as strings; numeric sort keys are cast back before comparing.
    const cursorTime = numericSort ? 'CAST(:cursorTime AS INTEGER)' : ':cursorTime';
    conditions.push(`(${timeColumn} < ${cursorTime} OR (${timeColumn} = ${cursorTime} AND ${idColumn} > :cursorId))`);
    queryParams.cursorTime = position.t;
    queryParams.cursorId = position.i;
  }
  const rows = sql(`SELECT ${select}, ${timeColumn} AS __sort_time, ${idColumn} AS __sort_id FROM ${table} WHERE ${conditions.length ? conditions.join(' AND ') : '1=1'} ORDER BY ${timeColumn} DESC, ${idColumn} ASC LIMIT :limit`).all(queryParams);
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return { rows: items, total, nextCursor: hasMore && last ? encodeCursor(scope, { t: String(last.__sort_time), i: last.__sort_id }) : null };
}

function userRow(row) {
  const spentMicro = row.total_spent_micro ?? totalSpentMicro(row.id);
  return {
    id: row.id, username: row.username, phoneNumber: row.phone_number || null, nickname: row.nickname || null, role: row.role, status: row.status,
    credits: microToCredits(row.credit_balance_micro), held: microToCredits(row.credit_held_micro),
    totalSpent: microToCredits(spentMicro),
    available: microToCredits(Math.max(0, row.credit_balance_micro - row.credit_held_micro)),
    createdAt: row.created_at, updatedAt: row.updated_at, disabledAt: row.disabled_at,
    lastActiveAt: row.last_active_at || null,
    adminNote: row.admin_note || '',
    adminAlias: row.admin_alias || '',
    modelDiscountCount: Number(row.model_discount_count ?? sql('SELECT COUNT(*) AS count FROM user_model_discounts WHERE user_id = :id').get({ id: row.id }).count) || 0,
  };
}

// Every sort is descending; users who were never active sort last.
const USER_SORTS = {
  created: 'created_at',
  balance: 'credit_balance_micro',
  spent: 'total_spent_micro',
  active: "COALESCE(last_active_at, '')",
};

function listUsers(url) {
  const where = [];
  const params = {};
  const query = String(url.searchParams.get('query') || '').trim();
  const status = String(url.searchParams.get('status') || '').trim();
  const role = String(url.searchParams.get('role') || '').trim();
  if (query) { where.push('(admin_alias LIKE :query OR username LIKE :query OR nickname LIKE :query OR phone_number LIKE :query OR id = :exactId)'); params.query = `%${query}%`; params.exactId = query; }
  if (['active', 'disabled'].includes(status)) { where.push('status = :status'); params.status = status; }
  if (['user', 'admin'].includes(role)) { where.push('role = :role'); params.role = role; }
  const sort = Object.hasOwn(USER_SORTS, url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'created';
  // Spent is derived, so that sort reads from a projection that exposes it as a column.
  const table = sort === 'spent'
    ? `(SELECT users.*, (SELECT ${totalSpentExpression} FROM credit_entries WHERE credit_entries.user_id = users.id) AS total_spent_micro FROM users) AS users`
    : 'users';
  const spentColumn = sort === 'spent' ? 'total_spent_micro' : `(SELECT ${totalSpentExpression} FROM credit_entries WHERE credit_entries.user_id = users.id) AS total_spent_micro`;
  const page = pageQuery({ scope: `admin-users:${sort}`, table, timeColumn: USER_SORTS[sort], numericSort: sort === 'balance' || sort === 'spent', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, username, role, status, credit_balance_micro, credit_held_micro,
    phone_number, nickname, ${spentColumn},
    created_at, updated_at, disabled_at, last_active_at, admin_note, admin_alias,
    (SELECT COUNT(*) FROM user_model_discounts WHERE user_model_discounts.user_id = users.id) AS model_discount_count` });
  return { items: page.rows.map(userRow), total: page.total, nextCursor: page.nextCursor };
}

function listPaidOrders(url) {
  const ordersSql = `WITH payment_orders AS (
    SELECT out_trade_no, alipay_trade_no AS trade_no, user_id, status, subject,
           total_amount_fen, refunded_amount_fen, credits_micro, paid_at, created_at,
           'alipay' AS provider
    FROM alipay_payment_orders
    UNION ALL
    SELECT out_trade_no, json_extract(doc_json, '$.tradeNo'), user_id,
           json_extract(doc_json, '$.status'),
           'GuGu AI ' || json_extract(doc_json, '$.credits') || ' 积分',
           json_extract(doc_json, '$.totalAmountFen'),
           CASE WHEN json_extract(doc_json, '$.status') = 'REFUNDED'
                THEN json_extract(doc_json, '$.totalAmountFen') ELSE 0 END,
           CAST(ROUND(json_extract(doc_json, '$.credits') * 1000000) AS INTEGER),
           json_extract(doc_json, '$.paidAt'), json_extract(doc_json, '$.createdAt'),
           'wechat'
    FROM wechat_payment_orders
  )`;
  const where = ["o.status IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDING', 'REFUNDED')", 'o.paid_at IS NOT NULL'];
  const params = {};
  const query = String(url.searchParams.get('query') || '').trim();
  const from = String(url.searchParams.get('from') || '').trim();
  const to = String(url.searchParams.get('to') || '').trim();
  if (query) {
    where.push('(u.admin_alias LIKE :query OR u.username LIKE :query OR u.nickname LIKE :query OR u.phone_number LIKE :query OR u.id = :exactQuery OR o.out_trade_no LIKE :query OR o.trade_no LIKE :query)');
    params.query = `%${query}%`;
    params.exactQuery = query;
  }
  if (from) { where.push('o.paid_at >= :from'); params.from = from; }
  if (to) { where.push('o.paid_at < :to'); params.to = to; }

  const conditions = [...where];
  const limit = parseLimit(url.searchParams.get('limit'));
  const queryParams = { ...params, limit: limit + 1 };
  const position = decodeCursor('admin-paid-orders', url.searchParams.get('cursor'));
  if (position) {
    conditions.push(`(o.paid_at < :cursorTime OR (o.paid_at = :cursorTime AND
      (o.out_trade_no > :cursorId OR (o.out_trade_no = :cursorId AND o.provider > :cursorProvider))))`);
    queryParams.cursorTime = position.t;
    queryParams.cursorId = position.i;
    queryParams.cursorProvider = position.p || 'alipay';
  }

  const whereSql = where.join(' AND ');
  const summary = sql(`
    ${ordersSql}
    SELECT COUNT(*) AS total,
           COUNT(DISTINCT o.user_id) AS paying_users,
           COALESCE(SUM(o.total_amount_fen), 0) AS total_amount_fen,
           COALESCE(SUM(o.refunded_amount_fen), 0) AS refunded_amount_fen
    FROM payment_orders o JOIN users u ON u.id = o.user_id
    WHERE ${whereSql}
  `).get(params);
  const rows = sql(`
    ${ordersSql}
    SELECT o.out_trade_no, o.trade_no, o.provider, o.user_id, COALESCE(NULLIF(TRIM(u.admin_alias), ''), u.username) AS username, o.status, o.subject,
           o.total_amount_fen, o.refunded_amount_fen, o.credits_micro, o.paid_at, o.created_at
    FROM payment_orders o JOIN users u ON u.id = o.user_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY o.paid_at DESC, o.out_trade_no ASC, o.provider ASC
    LIMIT :limit
  `).all(queryParams);
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items: items.map(row => ({
      orderNo: row.out_trade_no,
      tradeNo: row.trade_no || null,
      provider: row.provider,
      userId: row.user_id,
      username: row.username,
      status: row.status,
      subject: row.subject,
      amount: row.total_amount_fen / 100,
      amountFen: row.total_amount_fen,
      refundedAmount: row.refunded_amount_fen / 100,
      refundedAmountFen: row.refunded_amount_fen,
      netAmount: (row.total_amount_fen - row.refunded_amount_fen) / 100,
      credits: microToCredits(row.credits_micro),
      paidAt: row.paid_at,
      createdAt: row.created_at,
    })),
    total: summary.total,
    summary: {
      payingUsers: summary.paying_users,
      totalAmount: summary.total_amount_fen / 100,
      refundedAmount: summary.refunded_amount_fen / 100,
      netAmount: (summary.total_amount_fen - summary.refunded_amount_fen) / 100,
    },
    nextCursor: hasMore && last ? encodeCursor('admin-paid-orders', { t: last.paid_at, i: last.out_trade_no, p: last.provider }) : null,
  };
}

function userDetail(id) {
  const row = sql('SELECT * FROM users WHERE id = :id').get({ id });
  if (!row) return null;
  const result = userRow(row);
  result.inviteCode = row.invite_code;
  result.generations = sql(`SELECT COUNT(*) AS count FROM generations WHERE user_id = :id AND ${countedTask()}`).get({ id }).count;
  result.creditEntries = sql('SELECT COUNT(*) AS count FROM credit_entries WHERE user_id = :id').get({ id }).count;
  result.llmUsage = sql('SELECT COUNT(*) AS count FROM llm_usage WHERE user_id = :id').get({ id }).count;
  result.recentCredits = sql('SELECT doc_json FROM credit_entries WHERE user_id = :id ORDER BY created_at DESC, id ASC LIMIT 20').all({ id }).map(row => rowDoc(row));
  result.recentGenerations = sql(`SELECT id, type, status, credit_cost_micro, model_id, created_at, updated_at FROM generations WHERE user_id = :id AND ${countedTask()} ORDER BY created_at DESC, id ASC LIMIT 20`).all({ id }).map(row => ({ id: row.id, type: row.type, status: row.status, creditCost: row.credit_cost_micro === null ? null : microToCredits(row.credit_cost_micro), modelId: row.model_id, createdAt: row.created_at, updatedAt: row.updated_at }));
  return result;
}

function parseSignedCredits(value) {
  const text = String(value ?? '').trim();
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(text) || /^-?0(?:\.0{1,6})?$/.test(text)) throw Object.assign(new Error('调账金额必须是非零数字，最多 6 位小数'), { statusCode: 400 });
  const negative = text.startsWith('-');
  const micro = parsePrice(negative ? text.slice(1) : text, '调账金额');
  return negative ? -micro : micro;
}

function parseExpiry(value, label = '兑换码') {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw Object.assign(new Error(`${label}有效期格式无效`), { statusCode: 400 });
  return date.toISOString();
}

function listModels() {
  return listModelControls().map(item => ({ ...item, providerConfigured: item.kind === 'image' ? Boolean(process.env.DUOMI_API_KEY) : true }));
}

function listRedemptionCodes(url) {
  const conditions = [];
  const params = {};
  const enabled = url.searchParams.get('enabled');
  const query = String(url.searchParams.get('query') || '').trim().toUpperCase();
  if (enabled === '0' || enabled === '1') { conditions.push('enabled = :enabled'); params.enabled = Number(enabled); }
  if (query) { conditions.push('code LIKE :query'); params.query = `%${query}%`; }
  const page = pageQuery({ scope: 'admin-redemptions', table: 'redemption_codes', where: conditions, params, timeColumn: 'created_at', idColumn: 'code', limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: 'code, enabled, max_uses, used_count, expires_at, credits_micro, note, created_by, created_at, updated_at' });
  return { items: page.rows.map(row => ({ code: row.code, enabled: Boolean(row.enabled), maxUses: row.max_uses, usedCount: row.used_count, remaining: Math.max(0, row.max_uses - row.used_count), expiresAt: row.expires_at, credits: microToCredits(row.credits_micro), note: row.note || '', createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at, status: !row.enabled ? 'disabled' : row.expires_at && row.expires_at <= now() ? 'expired' : row.used_count >= row.max_uses ? 'exhausted' : 'active' })), total: page.total, nextCursor: page.nextCursor };
}

function addTimeRange(url, where, params) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from) { where.push('created_at >= :from'); params.from = from; }
  if (to) { where.push('created_at < :to'); params.to = to; }
}

// 管理后台统一显示名：备注名优先，其次昵称、用户名、手机号。
function adminDisplayName(prefix = '') {
  const column = name => prefix ? `${prefix}.${name}` : name;
  return `COALESCE(NULLIF(TRIM(${column('admin_alias')}), ''), NULLIF(${column('nickname')}, ''), NULLIF(${column('username')}, ''), NULLIF(${column('phone_number')}, ''))`;
}

function userNicknameColumn(table, userColumn = 'user_id', alias = 'user_nickname') {
  return `(SELECT ${adminDisplayName()} FROM users WHERE users.id = ${table}.${userColumn}) AS ${alias}`;
}

const ADMIN_ALIAS_MAX_LENGTH = 40;
function parseAdminAlias(value) {
  const alias = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (Array.from(alias).length > ADMIN_ALIAS_MAX_LENGTH) throw Object.assign(new Error(`备注名最多 ${ADMIN_ALIAS_MAX_LENGTH} 个字`), { statusCode: 400 });
  return alias;
}

function listGenerations(url) {
  const where = [];
  const params = {};
  const taskId = String(url.searchParams.get('taskId') || url.searchParams.get('generationId') || '').trim();
  const userId = url.searchParams.get('userId');
  const modelId = url.searchParams.get('modelId');
  const status = url.searchParams.get('status');
  const type = url.searchParams.get('type');
  addTimeRange(url, where, params);
  if (taskId) { where.push(`id = ${countedTaskId(':taskId')}`); params.taskId = taskId; }
  else where.push(countedTask());
  if (userId) { where.push('user_id = :userId'); params.userId = userId; }
  if (modelId) { where.push('model_id = :modelId'); params.modelId = modelId; }
  if (status) { where.push('status = :status'); params.status = status; }
  if (type) { where.push('type = :type'); params.type = type; }
  const page = pageQuery({ scope: 'admin-generations', table: 'generations', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, user_id, ${userNicknameColumn('generations')}, type, status, credit_cost_micro, credit_status, pricing_version, model_id, provider, asset_id, created_at, updated_at, doc_json` });
  return { items: page.rows.map(row => ({ id: row.id, userId: row.user_id, userNickname: row.user_nickname || '', type: row.type, status: row.status, creditCost: row.credit_cost_micro === null ? Number(row.credit_cost || 0) : microToCredits(row.credit_cost_micro), creditStatus: row.credit_status, pricingVersion: row.pricing_version, modelId: row.model_id, provider: row.provider, assetId: row.asset_id, createdAt: row.created_at, updatedAt: row.updated_at, details: rowDoc(row) })), total: page.total, nextCursor: page.nextCursor };
}

function listCredits(url) {
  const where = [];
  const params = {};
  const taskId = String(url.searchParams.get('taskId') || url.searchParams.get('generationId') || '').trim();
  if (taskId) { where.push('generation_id = :taskId'); params.taskId = taskId; }
  if (url.searchParams.get('userId')) { where.push('user_id = :userId'); params.userId = url.searchParams.get('userId'); }
  if (url.searchParams.get('type')) { where.push('type = :type'); params.type = url.searchParams.get('type'); }
  if (url.searchParams.get('modelId')) { where.push('(generation_id IN (SELECT id FROM generations WHERE model_id = :modelId) OR request_id IN (SELECT id FROM llm_usage WHERE model = :modelId))'); params.modelId = url.searchParams.get('modelId'); }
  addTimeRange(url, where, params);
  const page = pageQuery({ scope: 'admin-credits', table: 'credit_entries', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, user_id, ${userNicknameColumn('credit_entries')}, actor_user_id, type, reason_code, note, amount_micro, balance_after_micro, generation_id, request_id, created_at, doc_json` });
  return { items: page.rows.map(row => ({ id: row.id, userId: row.user_id, userNickname: row.user_nickname || '', actorUserId: row.actor_user_id, type: row.type, reasonCode: row.reason_code, note: row.note, amount: microToCredits(Math.abs(row.amount_micro)) * (row.amount_micro < 0 ? -1 : 1), balanceAfter: microToCredits(row.balance_after_micro), generationId: row.generation_id, requestId: row.request_id, createdAt: row.created_at, details: rowDoc(row) })), total: page.total, nextCursor: page.nextCursor };
}

function listLlmUsage(url) {
  const where = [];
  const params = {};
  if (url.searchParams.get('userId')) { where.push('user_id = :userId'); params.userId = url.searchParams.get('userId'); }
  if (url.searchParams.get('modelId')) { where.push('model = :modelId'); params.modelId = url.searchParams.get('modelId'); }
  addTimeRange(url, where, params);
  const page = pageQuery({ scope: 'admin-llm', table: 'llm_usage', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, user_id, ${userNicknameColumn('llm_usage')}, status, model, input_tokens, output_tokens, charged_micro, created_at, doc_json` });
  return { items: page.rows.map(row => {
    const details = rowDoc(row);
    return { id: row.id, userId: row.user_id, userNickname: row.user_nickname || '', status: row.status, modelId: row.model,
      inputTokens: row.input_tokens, outputTokens: row.output_tokens,
      uncachedInputTokens: details.uncachedInputTokens ?? row.input_tokens,
      cacheReadTokens: details.cacheReadTokens ?? null, cacheCreationTokens: details.cacheCreationTokens ?? null,
      inputRateYuanPerMillion: details.inputRateYuanPerMillion ?? null, outputRateYuanPerMillion: details.outputRateYuanPerMillion ?? null,
      cacheReadRateYuanPerMillion: details.cacheReadRateYuanPerMillion ?? null, cacheCreationRateYuanPerMillion: details.cacheCreationRateYuanPerMillion ?? null,
      charged: row.charged_micro === null ? null : microToCredits(row.charged_micro), createdAt: row.created_at, details };
  }), total: page.total, nextCursor: page.nextCursor };
}

function listAudit(url) {
  const where = [];
  const params = {};
  if (url.searchParams.get('userId')) { where.push('(actor_user_id = :userId OR target_id = :userId)'); params.userId = url.searchParams.get('userId'); }
  if (url.searchParams.get('action')) { where.push('action = :action'); params.action = url.searchParams.get('action'); }
  addTimeRange(url, where, params);
  const page = pageQuery({ scope: 'admin-audit', table: 'audit_events', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, actor_user_id, ${userNicknameColumn('audit_events', 'actor_user_id', 'actor_nickname')}, action, target_type, target_id, request_id, status, before_json, after_json, metadata_json, created_at` });
  return { items: page.rows.map(row => ({ id: row.id, actorUserId: row.actor_user_id, actorNickname: row.actor_nickname || '', action: row.action, targetType: row.target_type, targetId: row.target_id, requestId: row.request_id, status: row.status, before: rowDoc({ doc_json: row.before_json }), after: rowDoc({ doc_json: row.after_json }), metadata: rowDoc({ doc_json: row.metadata_json }), createdAt: row.created_at })), total: page.total, nextCursor: page.nextCursor };
}

function listSystem(url) {
  const where = [];
  const params = {};
  const taskId = String(url.searchParams.get('taskId') || url.searchParams.get('generationId') || '').trim();
  if (taskId) { where.push('generation_id = :taskId'); params.taskId = taskId; }
  if (url.searchParams.get('userId')) { where.push('user_id = :userId'); params.userId = url.searchParams.get('userId'); }
  if (url.searchParams.get('modelId')) { where.push('model_id = :modelId'); params.modelId = url.searchParams.get('modelId'); }
  if (url.searchParams.get('level')) { where.push('level = :level'); params.level = url.searchParams.get('level'); }
  addTimeRange(url, where, params);
  const page = pageQuery({ scope: 'admin-system', table: 'system_events', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, level, category, request_id, user_id, ${userNicknameColumn('system_events')}, model_id, generation_id, message, details_json, created_at` });
  return { items: page.rows.map(row => ({ id: row.id, level: row.level, category: row.category, requestId: row.request_id, userId: row.user_id, userNickname: row.user_nickname || '', modelId: row.model_id, generationId: row.generation_id, message: row.message, details: rowDoc({ doc_json: row.details_json }), createdAt: row.created_at })), total: page.total, nextCursor: page.nextCursor };
}

// 异常中心：按问题（同类错误合并）列出，最近出现的排在前面。
function listIssues(url) {
  const filters = { status: String(url.searchParams.get('status') || 'open'), source: String(url.searchParams.get('source') || ''), level: String(url.searchParams.get('level') || ''), query: String(url.searchParams.get('query') || '') };
  const { where, params } = issueFilters(filters);
  const page = pageQuery({ scope: 'admin-issues', table: 'error_issues', where, params, timeColumn: 'last_seen_at', idColumn: 'fingerprint', limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: issueSelect });
  return { items: page.rows.map(publicIssue), total: page.total, nextCursor: page.nextCursor, counts: issueCounts(filters), serverTime: now() };
}

// 客户端上传的诊断日志包共用 system_events 表，用 category 区分。日志包本身
// 在对象存储里，这里只列出元数据，下载走单独的签名跳转接口。
// 日志中心未读角标：前端带上各类日志“已看到的最新时间”，这里只数之后新增的条数。
const UNREAD_LOG_SOURCES = {
  generations: { table: 'generations', where: [countedTask()] },
  client: { table: 'system_events', where: ["category = 'client_log'"] },
};
function countUnreadLogs(url) {
  const counts = {};
  for (const [key, source] of Object.entries(UNREAD_LOG_SOURCES)) {
    const since = String(url.searchParams.get(key) || '').trim();
    if (!since || Number.isNaN(Date.parse(since))) { counts[key] = 0; continue; }
    const where = [...source.where, 'created_at > :since'];
    counts[key] = sql(`SELECT COUNT(*) AS total FROM ${source.table} WHERE ${where.join(' AND ')}`).get({ since }).total;
  }
  return { counts, serverTime: new Date().toISOString() };
}

function listClientLogs(url) {
  const where = ["category = 'client_log'"];
  const params = {};
  if (url.searchParams.get('userId')) { where.push('user_id = :userId'); params.userId = url.searchParams.get('userId'); }
  addTimeRange(url, where, params);
  const page = pageQuery({ scope: 'admin-client-log', table: 'system_events', where, params, limit: parseLimit(url.searchParams.get('limit')), cursor: url.searchParams.get('cursor'), select: `id, user_id, ${userNicknameColumn('system_events')}, message, details_json, created_at` });
  return {
    items: page.rows.map(row => {
      const details = rowDoc({ doc_json: row.details_json }) || {};
      return {
        id: row.id,
        reference: row.id.slice(0, 8),
        userId: row.user_id,
        userNickname: row.user_nickname || '',
        username: details.username || '',
        note: details.note || '',
        contact: details.contact || '',
        message: row.message,
        size: Number(details.size) || 0,
        appVersion: details.appVersion || '',
        platform: details.platform || '',
        deviceId: details.deviceId || '',
        downloadable: Boolean(details.objectKey),
        details,
        createdAt: row.created_at,
      };
    }),
    total: page.total,
    nextCursor: page.nextCursor,
  };
}

function overview(url) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const range = from && to ? 'created_at >= :from AND created_at < :to' : '1=1';
  const rangeParams = from && to ? { from, to } : {};
  const users = sql(`SELECT COUNT(*) AS total, SUM(status = 'active') AS active, SUM(status = 'disabled') AS disabled FROM users`).get();
  const wallet = sql('SELECT COALESCE(SUM(credit_balance_micro),0) AS balance, COALESCE(SUM(credit_held_micro),0) AS held FROM users').get();
  const generations = sql(`SELECT COUNT(*) AS total, SUM(status = 'completed') AS completed, SUM(status = 'failed') AS failed, SUM(status IN ('queued','running')) AS pending FROM generations WHERE ${range} AND ${countedTask()}`).get(rangeParams);
  const spent = sql(`SELECT ${totalSpentExpression} AS spent FROM credit_entries WHERE created_at >= COALESCE(:from, '0000') AND created_at < COALESCE(:to, '9999')`).get({ from: from || null, to: to || null });
  return {
    users: { total: users.total, active: users.active || 0, disabled: users.disabled || 0 },
    credits: { balance: microToCredits(wallet.balance), held: microToCredits(wallet.held), spent: microToCredits(spent.spent) },
    generations: { total: generations.total, completed: generations.completed || 0, failed: generations.failed || 0, pending: generations.pending || 0 },
    exceptions: {
      reconcile: sql("SELECT COUNT(*) AS count FROM billing_holds WHERE status = 'billing_reconcile_required'").get().count,
      refundFailed: sql("SELECT COUNT(*) AS count FROM generations WHERE credit_status = 'refund_failed'").get().count,
      systemErrors: sql("SELECT COUNT(*) AS count FROM system_events WHERE level IN ('error','critical')").get().count,
      openIssues: sql("SELECT COUNT(*) AS count FROM error_issues WHERE status = 'open'").get().count,
    },
  };
}

async function login(req, res, id) {
  const input = await bodyJson(req);
  const username = String(input.username || '').trim().toLowerCase();
  const password = String(input.password || '');
  if (adminLoginLimiter.isBlocked(req, username)) {
    appendAuditEvent({ action: 'admin.login', targetType: 'session', status: 'rate_limited', metadata: { username }, ...requestAudit(req, id) });
    return sendJson(res, 429, { error: '尝试次数过多，请稍后再试' });
  }
  const row = sql('SELECT id, username, role, status, password_hash AS passwordHash, created_at AS createdAt FROM users WHERE username = :username').get({ username });
  const valid = row ? await verifyPassword(password, row.passwordHash) : false;
  if (!valid || row.role !== 'admin' || row.status !== 'active') {
    adminLoginLimiter.recordFailure(req, username);
    appendAuditEvent({ action: 'admin.login', targetType: 'session', status: 'failed', metadata: { username }, ...requestAudit(req, id) });
    return sendJson(res, 401, { error: '管理员账号或密码不正确' });
  }
  adminLoginLimiter.reset(req, username);
  const token = randomToken();
  const csrf = randomToken();
  const createdAt = now();
  sql(`INSERT INTO sessions(token_hash, user_id, scope, csrf_token_hash, expires_at, created_at)
       VALUES(:tokenHash, :userId, 'admin', :csrfHash, :expiresAt, :createdAt)`).run({
    tokenHash: hashToken(token), userId: row.id, csrfHash: hashToken(csrf),
    expiresAt: new Date(Date.now() + ADMIN_SESSION_MAX_AGE * 1000).toISOString(), createdAt,
  });
  appendAuditEvent({ actorUserId: row.id, action: 'admin.login', targetType: 'session', status: 'succeeded', ...requestAudit(req, id) });
  setAdminCookie(res, token);
  return sendJson(res, 200, { admin: { id: row.id, username: row.username, role: row.role, status: row.status, createdAt: row.createdAt }, csrfToken: csrf });
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function generatedPassword(length = 12) {
  let value = '';
  for (let index = 0; index < length; index += 1) value += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return value;
}

async function handleAuthorized(req, res, url, session, id, { generationControl = null } = {}) {
  if (url.pathname === '/api/admin/auth/session' && req.method === 'GET') {
    const csrf = randomToken();
    sql('UPDATE sessions SET csrf_token_hash = :csrfHash WHERE token_hash = :tokenHash').run({ csrfHash: hashToken(csrf), tokenHash: session.tokenHash });
    return sendJson(res, 200, { admin: session.user, csrfToken: csrf });
  }
  if (url.pathname === '/api/admin/auth/logout' && req.method === 'POST') {
    sql('DELETE FROM sessions WHERE token_hash = :tokenHash').run({ tokenHash: session.tokenHash });
    clearAdminCookie(res);
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === '/api/admin/overview' && req.method === 'GET') return sendJson(res, 200, overview(url));
  if (url.pathname === '/api/admin/usage' && req.method === 'GET') {
    try { return sendJson(res, 200, await usageReport({ range: url.searchParams.get('range') || '7d', start: url.searchParams.get('start'), end: url.searchParams.get('end') })); }
    catch (error) {
      if (error.code === 'INVALID_RANGE') return sendJson(res, 400, { error: error.message });
      throw error;
    }
  }
  if (url.pathname === '/api/admin/users' && req.method === 'GET') return sendJson(res, 200, listUsers(url));
  if (url.pathname === '/api/admin/users' && req.method === 'POST') {
    const input = await bodyJson(req);
    const phone = normalizePhoneNumber(input.phone);
    if (!phone) return sendJson(res, 400, { error: '请输入正确的手机号' });
    const typed = String(input.password ?? '');
    if (typed && (typed.length < 8 || typed.length > 128)) return sendJson(res, 400, { error: '密码长度需为 8–128 位' });
    const password = typed || generatedPassword();
    const passwordHash = await hashPassword(password);
    const adminNote = String(input.adminNote ?? '').trim().slice(0, 2000);
    const createdAt = now();
    const userId = randomUUID();
    const result = tx(() => {
      if (findUserByPhoneNumber(phone) || loginNameTaken(phone)) return null;
      // 与短信注册相同：手机号同时作为登录名，之后也能用验证码登录同一个账号。
      insertUser({ id: userId, username: phone, phoneNumber: phone, role: 'user', status: 'active', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, passwordHash, adminNote: adminNote || null, createdAt, updatedAt: createdAt });
      const after = userDetail(userId);
      appendAuditEvent({ actorUserId: session.user.id, action: 'user.create', targetType: 'user', targetId: userId, after: { username: phone, phoneNumber: phone, role: 'user', status: 'active', adminNote }, ...requestAudit(req, id) });
      return after;
    });
    if (!result) return sendJson(res, 409, { error: '该手机号已注册' });
    return sendJson(res, 201, { user: result, password: typed ? null : password });
  }
  if (url.pathname === '/api/admin/payment-orders' && req.method === 'GET') return sendJson(res, 200, listPaidOrders(url));

  const userMatch = url.pathname.match(/^\/api\/admin\/users\/([\w-]+)$/);
  if (userMatch && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const beforeRow = sql('SELECT * FROM users WHERE id = :id').get({ id: userMatch[1] });
    if (!beforeRow) return sendJson(res, 404, { error: '用户不存在' });
    // 只更新请求里给出的字段，保存备注名不会清掉备注，反之亦然。
    const changes = {};
    if (Object.hasOwn(input, 'adminNote')) changes.adminNote = String(input.adminNote ?? '').slice(0, 2000);
    if (Object.hasOwn(input, 'adminAlias')) changes.adminAlias = parseAdminAlias(input.adminAlias);
    if (!Object.keys(changes).length) return sendJson(res, 400, { error: '没有需要保存的内容' });
    const updatedAt = now();
    tx(() => {
      if (Object.hasOwn(changes, 'adminNote')) {
        sql('UPDATE users SET admin_note = :note, updated_at = :updatedAt WHERE id = :id').run({ id: userMatch[1], note: changes.adminNote, updatedAt });
        appendAuditEvent({ actorUserId: session.user.id, action: 'user.update_note', targetType: 'user', targetId: userMatch[1], before: { adminNote: beforeRow.admin_note || '' }, after: { adminNote: changes.adminNote }, ...requestAudit(req, id) });
      }
      if (Object.hasOwn(changes, 'adminAlias')) {
        sql('UPDATE users SET admin_alias = :alias, updated_at = :updatedAt WHERE id = :id').run({ id: userMatch[1], alias: changes.adminAlias || null, updatedAt });
        appendAuditEvent({ actorUserId: session.user.id, action: 'user.update_alias', targetType: 'user', targetId: userMatch[1], before: { adminAlias: beforeRow.admin_alias || '' }, after: { adminAlias: changes.adminAlias }, ...requestAudit(req, id) });
      }
    });
    return sendJson(res, 200, { user: userDetail(userMatch[1]) });
  }
  if (userMatch && req.method === 'GET') {
    const detail = userDetail(userMatch[1]);
    return detail ? sendJson(res, 200, { user: detail }) : sendJson(res, 404, { error: '用户不存在' });
  }
  const discountMatch = url.pathname.match(/^\/api\/admin\/users\/([\w-]+)\/model-discounts$/);
  if (discountMatch && req.method === 'GET') {
    if (!sql('SELECT 1 FROM users WHERE id = :id').get({ id: discountMatch[1] })) return sendJson(res, 404, { error: '用户不存在' });
    return sendJson(res, 200, { prices: discountableModelPrices(), discounts: listUserModelDiscounts(discountMatch[1]) });
  }
  if (discountMatch && req.method === 'PUT') {
    const input = await bodyJson(req);
    const discounts = replaceUserModelDiscounts(discountMatch[1], input.discounts, { actorUserId: session.user.id, audit: requestAudit(req, id) });
    return sendJson(res, 200, { discounts });
  }
  const disableMatch = url.pathname.match(/^\/api\/admin\/users\/([\w-]+)\/(disable|enable|revoke-sessions)$/);
  if (disableMatch && req.method === 'POST') {
    const userId = disableMatch[1];
    const action = disableMatch[2];
    return tx(() => {
      const beforeRow = sql('SELECT * FROM users WHERE id = :userId').get({ userId });
      if (!beforeRow) return sendJson(res, 404, { error: '用户不存在' });
      if (action === 'revoke-sessions') {
        const count = sql('DELETE FROM sessions WHERE user_id = :userId').run({ userId }).changes;
        appendAuditEvent({ actorUserId: session.user.id, action: 'user.revoke_sessions', targetType: 'user', targetId: userId, before: { sessionCount: count }, after: { sessionCount: 0 }, ...requestAudit(req, id) });
        return sendJson(res, 200, { ok: true, revoked: count });
      }
      if (beforeRow.role === 'admin' && action === 'disable') {
        const activeAdmins = sql("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'").get().count;
        if (activeAdmins <= 1) return sendJson(res, 409, { error: '不能禁用最后一个管理员' });
      }
      const status = action === 'disable' ? 'disabled' : 'active';
      const updatedAt = now();
      sql(`UPDATE users SET status = :status, disabled_at = :disabledAt, disabled_by = :disabledBy, updated_at = :updatedAt WHERE id = :userId`).run({ userId, status, disabledAt: status === 'disabled' ? updatedAt : null, disabledBy: status === 'disabled' ? session.user.id : null, updatedAt });
      if (status === 'disabled') sql('DELETE FROM sessions WHERE user_id = :userId').run({ userId });
      const after = userDetail(userId);
      appendAuditEvent({ actorUserId: session.user.id, action: `user.${action}`, targetType: 'user', targetId: userId, before: userRow(beforeRow), after, ...requestAudit(req, id) });
      return sendJson(res, 200, { user: after });
    });
  }

  const adjustMatch = url.pathname.match(/^\/api\/admin\/users\/([\w-]+)\/credit-adjustments$/);
  if (adjustMatch && req.method === 'POST') {
    const input = await bodyJson(req);
    const amountMicro = parseSignedCredits(input.amount);
    const result = await adjustCredits(adjustMatch[1], amountMicro, {
      actorUserId: session.user.id,
      idempotencyKey: String(input.idempotencyKey || randomUUID()),
      reasonCode: String(input.reasonCode || 'other').slice(0, 60),
      note: input.note,
      onAudit: ({ before, after, entry }) => appendAuditEvent({ actorUserId: session.user.id, action: 'user.credit_adjustment', targetType: 'user', targetId: adjustMatch[1], before, after: { ...after, entryId: entry.id }, ...requestAudit(req, id) }),
    });
    return sendJson(res, 200, { ...result, amount: microToCredits(Math.abs(amountMicro)) * (amountMicro < 0 ? -1 : 1) });
  }

  if (url.pathname === '/api/admin/models' && req.method === 'GET') return sendJson(res, 200, { items: listModels() });
  const modelMatch = url.pathname.match(/^\/api\/admin\/models\/([\w.-]+)$/);
  if (modelMatch && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const model = updateModelControl(modelMatch[1], input, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { model });
  }

  if(url.pathname==='/api/admin/text-models/test'&&req.method==='POST'){
    const input=await bodyJson(req),before=textModels.get();
    if(input.expectedVersion!==before.version)throw Object.assign(new Error('配置已更新，请刷新后重试'),{statusCode:409});
    const item=before.items.find(row=>row.id===input.id);
    if(!item)throw Object.assign(new Error('模型不存在，请刷新后重试'),{statusCode:404});
    const {passed,message}=await testTextModel(item);
    const saved=tx(()=>{
      const result=textModels.recordTest(item.id,input.expectedVersion,passed);
      appendAuditEvent({actorUserId:session.user.id,action:'text_models.test',targetType:'text_models',targetId:item.id,before,after:result,...requestAudit(req,id)});
      return result;
    });
    return sendJson(res,200,{...saved,passed,message});
  }
  if(url.pathname==='/api/admin/text-models'){
    if(req.method==='GET')return sendJson(res,200,textModels.get());
    if(req.method==='PUT'){
      const input=await bodyJson(req);
      const result=tx(()=>{const before=textModels.get();const saved=textModels.save(input.items,input.expectedVersion);appendAuditEvent({actorUserId:session.user.id,action:'text_models.update',targetType:'text_models',targetId:'catalog',before,after:saved,...requestAudit(req,id)});return saved;});
      return sendJson(res,200,result);
    }
  }
  if (url.pathname === '/api/admin/model-route-credentials' && req.method === 'GET') {
    const imageRoutes = listImageRoutes();
    const items = listModelRouteChannels().map(item => ({ ...item, routeCount: sql('SELECT COUNT(*) AS count FROM model_routes WHERE credential_id = :id').get({ id: item.id }).count + imageRoutes.filter(route => route.credentialId === item.id).length }));
    return sendJson(res, 200, { items });
  }
  if (url.pathname === '/api/admin/model-route-credentials' && req.method === 'POST') {
    const input = await bodyJson(req);
    const credential = createModelRouteCredential(input, { actorUserId: session.user.id, audit: requestAudit(req, id) });
    return sendJson(res, 201, { credential });
  }
  const credentialMatch = url.pathname.match(/^\/api\/admin\/model-route-credentials\/([\w-]+)$/);
  if (credentialMatch && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const credential = updateModelRouteCredential(credentialMatch[1], input, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { credential });
  }
  if (url.pathname === '/api/admin/model-route-credentials/check' && req.method === 'POST') {
    const input = await bodyJson(req);
    const credentialId = String(input.credentialId || '').trim();
    if (!credentialId) return sendJson(res, 400, { error: '渠道 Key 不能为空' });
    if (listImageChannels().some(channel => channel.id === credentialId)) {
      const result = await checkImageChannel(credentialId);
      appendAuditEvent({ actorUserId: session.user.id, action: 'model_route_credential.check', targetType: 'model_route_credential', targetId: credentialId, after: result, ...requestAudit(req, id) });
      return sendJson(res, 200, { items: [], image: result });
    }
    const routeIds = sql('SELECT id FROM model_routes WHERE credential_id = :credentialId').all({ credentialId }).map(row => row.id);
    const items = await checkModelRoutes({ routeIds });
    appendAuditEvent({ actorUserId: session.user.id, action: 'model_route_credential.check', targetType: 'model_route_credential', targetId: credentialId, after: { checked: items.length }, ...requestAudit(req, id) });
    return sendJson(res, 200, { items });
  }

  if (url.pathname === '/api/admin/model-routes' && req.method === 'GET') {
    consolidateSeedanceModelRoutes();
    const items = listModelRoutes();
    const policies = listRoutePolicies();
    return sendJson(res, 200, { items, policies, prices: publicModelPrices(), channels: listModelRouteChannels() });
  }
  if (url.pathname === '/api/admin/model-routes' && req.method === 'POST') {
    const input = await bodyJson(req);
    const route = createModelRoute({
      logicalModelId: input.logicalModelId,
      quality: input.quality,
      credentialId: input.credentialId,
      upstreamModelId: input.upstreamModelId,
      priority: input.priority,
      durations: input.durations,
      aspectRatios: input.aspectRatios,
      referenceLimits: input.referenceLimits,
      textPlaceholderImage: input.textPlaceholderImage ?? false,
      costYuan: input.costYuan,
      billingUnit: input.billingUnit,
      salePriceYuan: input.salePriceYuan,
      adminEnabled: input.adminEnabled,
    }, { actorUserId: session.user.id, audit: requestAudit(req, id) });
    return sendJson(res, 201, { route });
  }
  const routeMatch = url.pathname.match(/^\/api\/admin\/model-routes\/([\w-]+)$/);
  if (routeMatch && req.method === 'DELETE') {
    const input = await bodyJson(req);
    const route = deleteModelRoute(routeMatch[1], { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { route });
  }
  if (routeMatch && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const route = updateModelRoute(routeMatch[1], input, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { route });
  }
  if (url.pathname === '/api/admin/model-routes/check' && req.method === 'POST') {
    const input = await bodyJson(req);
    const routeIds = Array.isArray(input.routeIds) ? input.routeIds.map(String) : null;
    const items = await checkModelRoutes({ routeIds });
    appendAuditEvent({ actorUserId: session.user.id, action: 'model_route.check', targetType: 'model_route', targetId: routeIds?.join(',') || 'all', after: { checked: items.length }, ...requestAudit(req, id) });
    return sendJson(res, 200, { items, prices: publicModelPrices() });
  }
  if (url.pathname === '/api/admin/model-route-policy' && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const policy = updateRoutePolicy(String(input.logicalModelId || ''), String(input.quality || ''), input.forcedRouteId, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, strategy: input.strategy, audit: requestAudit(req, id) });
    return sendJson(res, 200, { policy, prices: publicModelPrices() });
  }

  if (url.pathname === '/api/admin/image-routes' && req.method === 'GET') {
    return sendJson(res, 200, { items: listImageRoutes().map(route => ({ ...route, pausedUntil: imageRouteHealth.pausedUntil(route.id) })), policies: listImageRoutePolicies(), models: IMAGE_ROUTE_MODELS, channels: listImageChannels() });
  }
  if (url.pathname === '/api/admin/image-routes' && req.method === 'POST') {
    const input = await bodyJson(req);
    const route = createImageRoute({ modelId: input.modelId, credentialId: input.credentialId, upstreamModelId: input.upstreamModelId, priority: input.priority, adminEnabled: input.adminEnabled }, { actorUserId: session.user.id, audit: requestAudit(req, id) });
    return sendJson(res, 201, { route });
  }
  const imageRouteMatch = url.pathname.match(/^\/api\/admin\/image-routes\/([\w.-]+)$/);
  if (imageRouteMatch && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const route = updateImageRoute(imageRouteMatch[1], { credentialId: input.credentialId, upstreamModelId: input.upstreamModelId, priority: input.priority, adminEnabled: input.adminEnabled }, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { route });
  }
  if (imageRouteMatch && req.method === 'DELETE') {
    const input = await bodyJson(req);
    const route = deleteImageRoute(imageRouteMatch[1], { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { route });
  }
  if (url.pathname === '/api/admin/image-route-policy' && req.method === 'PATCH') {
    const input = await bodyJson(req);
    const policy = updateImageRoutePolicy(String(input.modelId || ''), input.forcedRouteId, { actorUserId: session.user.id, expectedVersion: input.expectedVersion, audit: requestAudit(req, id) });
    return sendJson(res, 200, { policy });
  }

  if (url.pathname === '/api/admin/pricing' && req.method === 'GET') return sendJson(res, 200, { current: currentPricing(), history: pricingHistory(), fields:modelPriceFields() });
  if (url.pathname === '/api/admin/pricing' && req.method === 'POST') {
    const input = await bodyJson(req);
    const pricing = createPricingVersion({ imagePerRequest: input.imagePerRequest, videoPerSecond: input.videoPerSecond, modelPrices:input.modelPrices, videoBillingModes:input.videoBillingModes, actorUserId: session.user.id, expectedVersion: input.expectedVersion, note: input.note, audit: requestAudit(req, id) });
    return sendJson(res, 201, { pricing });
  }

  if (url.pathname === '/api/admin/trial-codes' && req.method === 'GET') return sendJson(res, 200, { items:listTrialCodes() });
  if (url.pathname === '/api/admin/trial-codes' && req.method === 'POST') {
    const input = await bodyJson(req);
    return sendJson(res, 201, { trialCode:createTrialCode(input, { actorUserId:session.user.id, audit:requestAudit(req, id) }) });
  }
  const trialMatch = url.pathname.match(/^\/api\/admin\/trial-codes\/([A-Z0-9-]+)(\/claims)?$/i);
  if (trialMatch && trialMatch[2] && req.method === 'GET') return sendJson(res, 200, { items:listTrialClaims(trialMatch[1]) });
  if (trialMatch && !trialMatch[2] && req.method === 'PATCH') {
    const input = await bodyJson(req);
    return sendJson(res, 200, { trialCode:updateTrialCode(trialMatch[1], input, { actorUserId:session.user.id, audit:requestAudit(req, id) }) });
  }

  if (url.pathname === '/api/admin/redemption-codes' && req.method === 'GET') return sendJson(res, 200, listRedemptionCodes(url));
  if (url.pathname === '/api/admin/redemption-codes' && req.method === 'POST') {
    const input = await bodyJson(req);
    const quantity = Number(input.quantity ?? 1);
    if (!/^\d+$/.test(String(input.quantity ?? 1)) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) return sendJson(res, 400, { error:'数量须为 1–1000 的整数' });
    const creditsMicro = parsePrice(input.credits, '兑换积分');
    if (creditsMicro <= 0) return sendJson(res, 400, { error:'兑换积分必须大于 0' });
    const createdAt = now();
    const credits = microToCredits(creditsMicro);
    const redemptionCodes = tx(() => Array.from({ length:quantity }, () => {
      const code = `GUGU-${randomUUID().replaceAll('-', '').toUpperCase()}`;
      sql(`INSERT INTO redemption_codes(code, enabled, max_uses, used_count, expires_at, credits_micro, note, created_by, created_at, updated_at)
        VALUES(:code, 1, 1, 0, NULL, :creditsMicro, '', :createdBy, :createdAt, :createdAt)`)
        .run({ code, creditsMicro, createdBy:session.user.id, createdAt });
      appendAuditEvent({ actorUserId:session.user.id, action:'redemption.create', targetType:'redemption_code', targetId:code,
        after:{ code, maxUses:1, credits }, ...requestAudit(req, id) });
      return { code, credits, maxUses:1, usedCount:0, remaining:1, expiresAt:null, enabled:true };
    }));
    return sendJson(res, 201, { redemptionCodes, quantity, credits });
  }
  const redemptionMatch = url.pathname.match(/^\/api\/admin\/redemption-codes\/([A-Z0-9-]+)(\/uses)?$/i);
  if (redemptionMatch && !redemptionMatch[2] && req.method === 'GET') {
    const row = sql('SELECT * FROM redemption_codes WHERE code = :code').get({ code: redemptionMatch[1].toUpperCase() });
    return row ? sendJson(res, 200, { redemptionCode: { code: row.code, enabled: Boolean(row.enabled), maxUses: row.max_uses, usedCount: row.used_count, remaining: row.max_uses - row.used_count, expiresAt: row.expires_at, credits: microToCredits(row.credits_micro), note: row.note || '' } }) : sendJson(res, 404, { error: '兑换码不存在' });
  }
  if (redemptionMatch && !redemptionMatch[2] && req.method === 'PATCH') {
    const code = redemptionMatch[1].toUpperCase();
    const input = await bodyJson(req);
    const row = sql('SELECT * FROM redemption_codes WHERE code = :code').get({ code });
    if (!row) return sendJson(res, 404, { error: '兑换码不存在' });
    const enabled = input.enabled === undefined ? row.enabled : (input.enabled ? 1 : 0);
    const expiresAt = input.expiresAt === undefined ? row.expires_at : parseExpiry(input.expiresAt, '兑换码');
    const maxUses = input.maxUses === undefined ? row.max_uses : Number(input.maxUses);
    if (!Number.isSafeInteger(maxUses) || maxUses < row.used_count || maxUses < 1 || maxUses > 1_000_000) return sendJson(res, 400, { error: '最大使用次数不能小于已使用次数' });
    const before = { code: row.code, enabled: Boolean(row.enabled), maxUses: row.max_uses, usedCount: row.used_count, expiresAt: row.expires_at, credits: microToCredits(row.credits_micro), note: row.note || '' };
    const updatedAt = now();
    const creditsMicro = input.credits === undefined ? row.credits_micro : parsePrice(input.credits, '兑换积分');
    if (creditsMicro <= 0) return sendJson(res, 400, { error:'兑换积分必须大于 0' });
    tx(() => {
      sql(`UPDATE redemption_codes SET enabled = :enabled, max_uses = :maxUses, expires_at = :expiresAt, credits_micro = :creditsMicro, note = :note, updated_by = :updatedBy, updated_at = :updatedAt WHERE code = :code`).run({ code, enabled, maxUses, expiresAt, creditsMicro, note: input.note === undefined ? row.note : String(input.note).slice(0, 500), updatedBy: session.user.id, updatedAt });
      const after = sql('SELECT * FROM redemption_codes WHERE code = :code').get({ code });
      appendAuditEvent({ actorUserId: session.user.id, action: 'redemption.update', targetType: 'redemption_code', targetId: code, before, after: { enabled: Boolean(after.enabled), maxUses: after.max_uses, usedCount: after.used_count, expiresAt: after.expires_at, credits: microToCredits(after.credits_micro), note: after.note || '' }, ...requestAudit(req, id) });
    });
    return sendJson(res, 200, { ok: true });
  }
  if (redemptionMatch && url.pathname.endsWith('/uses') && req.method === 'GET') {
    const code = redemptionMatch[1].toUpperCase();
    const rows = sql('SELECT id, code, user_id AS userId, COALESCE((SELECT NULLIF(TRIM(admin_alias), \'\') FROM users WHERE users.id = redemption_code_uses.user_id), username_snapshot) AS username, credits_micro AS creditsMicro, used_at AS usedAt FROM redemption_code_uses WHERE code = :code ORDER BY used_at DESC, id ASC').all({ code });
    return sendJson(res, 200, { items: rows.map(row => ({ ...row, credits: microToCredits(row.creditsMicro) })) });
  }

  if (url.pathname === '/api/admin/announcements' && req.method === 'GET') {
    return sendJson(res, 200, { items: listAdminAnnouncements({ status: String(url.searchParams.get('status') || ''), audience: String(url.searchParams.get('audience') || ''), recipientId: String(url.searchParams.get('recipientId') || '') }) });
  }
  if (url.pathname === '/api/admin/announcements' && req.method === 'POST') {
    const input = await bodyJson(req, 1_000_000);
    const announcement = createAnnouncement({ title: input.title, content: input.content, status: input.status, audience: input.audience, recipientIds: input.recipientIds }, { actorUserId: session.user.id });
    appendAuditEvent({ actorUserId: session.user.id, action: 'announcement.create', targetType: 'announcement', targetId: announcement.id, after: announcement, ...requestAudit(req, id) });
    return sendJson(res, 201, { announcement });
  }
  const announcementMatch = url.pathname.match(/^\/api\/admin\/announcements\/([\w-]+)$/);
  if (announcementMatch && req.method === 'GET') {
    return sendJson(res, 200, { announcement: getAdminAnnouncement(announcementMatch[1]) });
  }
  if (announcementMatch && req.method === 'PATCH') {
    const input = await bodyJson(req, 1_000_000);
    const before = getAdminAnnouncement(announcementMatch[1]);
    const announcement = updateAnnouncement(announcementMatch[1], input, { actorUserId: session.user.id, expectedVersion: input.expectedVersion });
    appendAuditEvent({ actorUserId: session.user.id, action: 'announcement.update', targetType: 'announcement', targetId: announcement.id, before, after: announcement, ...requestAudit(req, id) });
    return sendJson(res, 200, { announcement });
  }

  if (url.pathname === '/api/admin/feedback' && req.method === 'GET') {
    return sendJson(res, 200, listAdminFeedback({ status: String(url.searchParams.get('status') || ''), category: String(url.searchParams.get('category') || ''), query: String(url.searchParams.get('query') || '') }));
  }
  if (url.pathname === '/api/admin/feedback/unread' && req.method === 'GET') return sendJson(res, 200, { newCount: countNewFeedback() });
  const feedbackMatch = url.pathname.match(/^\/api\/admin\/feedback\/([\w-]+)$/);
  if (feedbackMatch && req.method === 'GET') return sendJson(res, 200, { feedback: getAdminFeedback(feedbackMatch[1]) });
  if (feedbackMatch && req.method === 'PATCH') {
    const input = await bodyJson(req, 20_000);
    const { before, after } = updateFeedback(feedbackMatch[1], { status: input.status, adminNote: input.adminNote }, { actorUserId: session.user.id, expectedVersion: input.expectedVersion });
    appendAuditEvent({ actorUserId: session.user.id, action: 'feedback.update', targetType: 'feedback', targetId: after.id, before, after, ...requestAudit(req, id) });
    return sendJson(res, 200, { feedback: after });
  }
  const feedbackReplyMatch = url.pathname.match(/^\/api\/admin\/feedback\/([\w-]+)\/reply$/);
  if (feedbackReplyMatch && req.method === 'POST') {
    const input = await bodyJson(req, 1_000_000);
    const { before, after, announcement } = replyToFeedback(feedbackReplyMatch[1], { title: input.title, content: input.content, status: input.status }, { actorUserId: session.user.id, expectedVersion: input.expectedVersion });
    appendAuditEvent({ actorUserId: session.user.id, action: 'announcement.create', targetType: 'announcement', targetId: announcement.id, after: announcement, ...requestAudit(req, id) });
    appendAuditEvent({ actorUserId: session.user.id, action: 'feedback.reply', targetType: 'feedback', targetId: after.id, before, after, ...requestAudit(req, id) });
    return sendJson(res, 200, { feedback: after, announcement });
  }

  /* ---------- 在线客服 ---------- */
  if (url.pathname === '/api/admin/support-chat/unread' && req.method === 'GET') {
    return sendJson(res, 200, getAdminSupportUnreadSummary());
  }
  if (url.pathname === '/api/admin/support-chat/quick-replies' && req.method === 'GET') {
    return sendJson(res, 200, { items: SUPPORT_QUICK_REPLIES });
  }
  if (url.pathname === '/api/admin/support-chat/stream' && req.method === 'GET') {
    const conversationId = String(url.searchParams.get('conversationId') || '').trim();
    attachAdminSupportStream(req, res, { adminId: session.user.id, conversationId }, { unreadSummary: getAdminSupportUnreadSummary() });
    return true;
  }
  if (url.pathname === '/api/admin/support-chat/focus' && req.method === 'POST') {
    const input = await bodyJson(req, 8_000);
    updateAdminStreamFocus(session.user.id, String(input?.conversationId || '').trim());
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === '/api/admin/support-chat/conversations' && req.method === 'GET') {
    return sendJson(res, 200, listAdminSupportConversations({
      status: String(url.searchParams.get('status') || 'open'),
      query: String(url.searchParams.get('query') || ''),
      limit: url.searchParams.get('limit'),
    }));
  }
  const supportConvMatch = url.pathname.match(/^\/api\/admin\/support-chat\/conversations\/([\w-]+)$/);
  if (supportConvMatch && req.method === 'GET') {
    return sendJson(res, 200, { conversation: getAdminSupportConversation(supportConvMatch[1]) });
  }
  if (supportConvMatch && req.method === 'PATCH') {
    const input = await bodyJson(req, 16_000);
    const result = updateAdminSupportConversation(supportConvMatch[1], { status: input.status, assignedAdminId: input.assignedAdminId }, { actorUserId: session.user.id, actorName: session.user.username });
    appendAuditEvent({ actorUserId: session.user.id, action: 'support_chat.update', targetType: 'support_conversation', targetId: result.after.id, before: result.before, after: result.after, ...requestAudit(req, id) });
    return sendJson(res, 200, { conversation: result.after, message: result.adminMessage, unreadSummary: result.unreadSummary });
  }
  const supportMsgMatch = url.pathname.match(/^\/api\/admin\/support-chat\/conversations\/([\w-]+)\/messages$/);
  if (supportMsgMatch && req.method === 'GET') {
    return sendJson(res, 200, getAdminSupportMessages(supportMsgMatch[1], {
      afterSeq: url.searchParams.get('afterSeq'),
      beforeSeq: url.searchParams.get('beforeSeq'),
      limit: url.searchParams.get('limit'),
    }));
  }
  if (supportMsgMatch && req.method === 'POST') {
    const input = await bodyJson(req, 64_000);
    const result = sendAdminSupportMessage(supportMsgMatch[1], session.user, input);
    return sendJson(res, 201, result);
  }
  const supportReadMatch = url.pathname.match(/^\/api\/admin\/support-chat\/conversations\/([\w-]+)\/read$/);
  if (supportReadMatch && req.method === 'POST') {
    const input = await bodyJson(req, 16_000);
    return sendJson(res, 200, markAdminSupportRead(supportReadMatch[1], input?.lastReadSeq));
  }
  const supportCtxMatch = url.pathname.match(/^\/api\/admin\/support-chat\/conversations\/([\w-]+)\/context$/);
  if (supportCtxMatch && req.method === 'GET') {
    return sendJson(res, 200, getAdminSupportContext(supportCtxMatch[1]));
  }
  if (url.pathname === '/api/admin/support-chat/attachments' && req.method === 'POST') {
    const conversationId = String(url.searchParams.get('conversationId') || '').trim();
    if (!conversationId) return sendJson(res, 400, { error: '缺少会话标识' });
    const conv = getAdminSupportConversation(conversationId);
    const buffer = await bodyBuffer(req, SUPPORT_CHAT_MAX_IMAGE_BYTES);
    const detected = detectSupportImageType(buffer);
    if (!detected) return sendJson(res, 400, { error: '仅支持上传 PNG、JPG、WebP 或 GIF 图片' });
    const rawName = String(url.searchParams.get('fileName') || '').trim();
    const objectKey = supportChatObjectKey(conv.userId, detected.ext);
    await putSupportAttachmentObject(objectKey, buffer, detected.mimeType);
    const attachment = registerSupportAttachment({
      userId: conv.userId,
      conversationId: conv.id,
      uploaderType: 'admin',
      uploaderId: session.user.id,
      objectKey,
      mimeType: detected.mimeType,
      fileName: rawName || `reply.${detected.ext}`,
      sizeBytes: buffer.length,
    });
    return sendJson(res, 201, { attachment });
  }
  const supportAttMatch = url.pathname.match(/^\/api\/admin\/support-chat\/attachments\/([\w-]+)$/);
  if (supportAttMatch && req.method === 'GET') {
    const attachment = getSupportAttachment(supportAttMatch[1], { isAdmin: true });
    await sendSupportAttachmentResponse(res, attachment);
    return true;
  }

  if (url.pathname === '/api/admin/prompt-precheck' && req.method === 'GET') return sendJson(res, 200, promptPrecheckStats({ days:url.searchParams.get('days') === '30' ? 30 : 7 }));
  if (url.pathname === '/api/admin/logs/unread' && req.method === 'GET') return sendJson(res, 200, countUnreadLogs(url));
  if (url.pathname === '/api/admin/logs/generations' && req.method === 'GET') return sendJson(res, 200, listGenerations(url));
  // 运行中任务的人工干预：查看可切换线路、切换线路、停止并退款。
  const generationControlMatch = url.pathname.match(/^\/api\/admin\/generations\/([\w-]+)\/(routes|switch-route|stop)$/);
  if (generationControlMatch) {
    if (!generationControl) return sendJson(res, 503, { error: '任务管理暂不可用' });
    const [, generationId, action] = generationControlMatch;
    if (action === 'routes' && req.method === 'GET') return sendJson(res, 200, generationControl.routeOptions(generationId));
    if (action === 'switch-route' && req.method === 'POST') {
      const input = await bodyJson(req, 10_000);
      const result = generationControl.switchRoute(generationId, input.routeId, { actorUserId: session.user.id });
      appendAuditEvent({ actorUserId: session.user.id, action: 'generation.switch_route', targetType: 'generation', targetId: generationId, before: result.before, after: result.after, metadata: { userId: result.userId }, ...requestAudit(req, id) });
      return sendJson(res, 200, { ok: true, task: result.after });
    }
    if (action === 'stop' && req.method === 'POST') {
      const result = await generationControl.stop(generationId, { actorUserId: session.user.id });
      appendAuditEvent({ actorUserId: session.user.id, action: 'generation.stop', targetType: 'generation', targetId: generationId, before: result.before, after: result.after, metadata: { userId: result.userId }, ...requestAudit(req, id) });
      return sendJson(res, 200, { ok: true, task: result.after });
    }
  }
  if (url.pathname === '/api/admin/logs/credits' && req.method === 'GET') return sendJson(res, 200, listCredits(url));
  if (url.pathname === '/api/admin/logs/llm' && req.method === 'GET') return sendJson(res, 200, listLlmUsage(url));
  if (url.pathname === '/api/admin/logs/audit' && req.method === 'GET') return sendJson(res, 200, listAudit(url));
  if (url.pathname === '/api/admin/logs/system' && req.method === 'GET') return sendJson(res, 200, listSystem(url));
  if (url.pathname === '/api/admin/logs/client' && req.method === 'GET') return sendJson(res, 200, listClientLogs(url));
  if (url.pathname === '/api/admin/error-issues' && req.method === 'GET') return sendJson(res, 200, listIssues(url));
  if (url.pathname === '/api/admin/error-issues/open-count' && req.method === 'GET') return sendJson(res, 200, { openCount: issueCounts().open });
  if (url.pathname === '/api/admin/error-issues/resolve-all' && req.method === 'POST') {
    const input = await bodyJson(req, 10_000);
    const filters = { before: input.before, source: String(input.source || ''), level: String(input.level || ''), query: String(input.query || '') };
    const result = resolveOpenIssues(filters, { actorUserId: session.user.id });
    appendAuditEvent({ actorUserId: session.user.id, action: 'error_issue.resolve_all', targetType: 'error_issue', targetId: 'bulk', after: { resolved: result.resolved }, metadata: { ...filters, cutoff: result.cutoff }, ...requestAudit(req, id) });
    return sendJson(res, 200, result);
  }
  const issueMatch = url.pathname.match(/^\/api\/admin\/error-issues\/([a-f0-9]{8,64})$/);
  if (issueMatch && req.method === 'GET') {
    const issue = findIssue(issueMatch[1]);
    return issue ? sendJson(res, 200, { issue, events: issueEvents(issue.fingerprint) }) : sendJson(res, 404, { error: '问题不存在' });
  }
  if (issueMatch && req.method === 'PATCH') {
    const input = await bodyJson(req, 20_000);
    const result = setIssueStatus(issueMatch[1], { status: input.status, note: input.note }, { actorUserId: session.user.id });
    appendAuditEvent({ actorUserId: session.user.id, action: 'error_issue.update', targetType: 'error_issue', targetId: result.after.fingerprint, before: { status: result.before.status, note: result.before.note }, after: { status: result.after.status, note: result.after.note }, ...requestAudit(req, id) });
    return sendJson(res, 200, { issue: result.after });
  }
  const clientLogDownloadMatch = url.pathname.match(/^\/api\/admin\/logs\/client\/([\w-]+)\/download$/);
  if (clientLogDownloadMatch && req.method === 'GET') {
    const row = sql("SELECT id, user_id, details_json, created_at FROM system_events WHERE id = :id AND category = 'client_log'").get({ id: clientLogDownloadMatch[1] });
    if (!row) return sendJson(res, 404, { error: '客户端日志记录不存在' });
    const objectKey = (rowDoc({ doc_json: row.details_json }) || {}).objectKey;
    if (!objectKey || !isSupportLogKey(objectKey)) return sendJson(res, 404, { error: '日志包对象缺失' });
    const location = await signedSupportLogUrl(objectKey, { fileName: `gugu-client-logs-${row.id.slice(0, 8)}.log.gz` });
    appendAuditEvent({ actorUserId: session.user.id, action: 'client_log.download', targetType: 'client_log', targetId: row.id, metadata: { userId: row.user_id }, ...requestAudit(req, id) });
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
    res.end();
    return true;
  }
  if (url.pathname === '/api/admin/billing/reconcile' && req.method === 'GET') {
    const rows = sql(`SELECT h.*, COALESCE(NULLIF(TRIM(u.admin_alias), ''), u.username) AS username FROM billing_holds h JOIN users u ON u.id = h.user_id WHERE h.status = 'billing_reconcile_required' ORDER BY h.updated_at DESC`).all();
    return sendJson(res, 200, { items: rows.map(row => ({ id: row.id, userId: row.user_id, username: row.username, status: row.status, details: rowDoc(row), updatedAt: row.updated_at })) });
  }
  return false;
}

export async function handleAdminRequest(req, res, options = {}) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (!url.pathname.startsWith('/api/admin/')) return false;
  const id = requestId(req);
  try {
    if (url.pathname === '/api/admin/auth/login' && req.method === 'POST') return await login(req, res, id);
    const session = requireAdmin(req, res, { write: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) });
    if (!session) return true;
    const handled = await handleAuthorized(req, res, url, session, id, options);
    if (!handled && !res.headersSent) sendJson(res, 404, { error: '后台接口不存在' });
    return true;
  } catch (error) {
    if (error.statusCode) return sendJson(res, error.statusCode, { error: error.message });
    try { appendSystemEvent({ level: 'error', category: 'admin_api', requestId: id, message: error.message || '后台接口失败', details: { method: req.method, path: url.pathname, code: error.code, stack: String(error.stack || '').slice(0, 4000) }, location: stackLocation(error.stack) }); } catch {}
    if (res.headersSent) return res.end();
    return sendJson(res, 500, { error: '后台服务错误' });
  }
}

export const __test = { parseSignedCredits, parseCookies, originAllowed, publicAdmin };
