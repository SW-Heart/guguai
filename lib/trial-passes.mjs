/**
 * Free Midjourney generations for new users who enter a campaign code.
 *
 * Each code is one channel's campaign with its own places and closing time. An
 * account claims once in its lifetime, whichever code it uses, and so does a
 * computer. One use pays for one group of pictures: it is taken in the same
 * transaction that records the charge and comes back in the one that records
 * the refund, so retries never take or return it twice.
 */
import { sql, tx } from './db.mjs';
import { appendAuditEvent } from './audit.mjs';
import { withUserLock } from './user-lock.mjs';

export const TRIAL_USES = 2;
export const TRIAL_NEW_USER_DAYS = 7;
export const TRIAL_VALID_DAYS = 7;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// A use returned near or after the deadline can still be spent for this long.
export const TRIAL_RETURN_GRACE_MS = DAY_MS;
const MAX_CLAIMS_LIMIT = 100_000;

let clock = () => Date.now();
const iso = ms => new Date(ms).toISOString();
const fail = (message, statusCode = 409, code = '') => { throw Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) }); };

export function ensureTrialPasses(handle) {
  handle.exec(`
    CREATE TABLE IF NOT EXISTS trial_codes (
      code        TEXT PRIMARY KEY,
      enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      max_claims  INTEGER NOT NULL CHECK (max_claims > 0),
      claim_count INTEGER NOT NULL DEFAULT 0 CHECK (claim_count >= 0 AND claim_count <= max_claims),
      expires_at  TEXT,
      note        TEXT NOT NULL DEFAULT '',
      created_by  TEXT,
      created_at  TEXT NOT NULL,
      updated_by  TEXT,
      updated_at  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trial_claims (
      user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      code       TEXT NOT NULL REFERENCES trial_codes(code),
      device_id  TEXT NOT NULL UNIQUE,
      uses_total INTEGER NOT NULL CHECK (uses_total > 0),
      claimed_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trial_claims_code ON trial_claims(code, claimed_at DESC, user_id);
    CREATE TABLE IF NOT EXISTS trial_uses (
      generation_id TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES trial_claims(user_id) ON DELETE CASCADE,
      used_at       TEXT NOT NULL,
      returned_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_trial_uses_user ON trial_uses(user_id, returned_at);`);
}

export const normalizeTrialCode = value => String(value ?? '').trim().toUpperCase();

const claimOf = userId => sql(`SELECT *, (SELECT COUNT(*) FROM trial_uses WHERE user_id = trial_claims.user_id AND returned_at IS NULL) AS used
  FROM trial_claims WHERE user_id = :userId`).get({ userId });

/** Free groups the account can still make right now. */
export function trialUsesLeft(userId) {
  const claim = claimOf(userId);
  return claim && claim.expires_at > iso(clock()) ? Math.max(0, claim.uses_total - claim.used) : 0;
}

/** Why this account is not a new user, or an empty string. */
function newUserProblem(userId) {
  const user = sql('SELECT created_at FROM users WHERE id = :userId').get({ userId });
  if (!user) return '账号不存在';
  if (!(Date.parse(user.created_at) > clock() - TRIAL_NEW_USER_DAYS * DAY_MS)) return `免费体验仅限注册 ${TRIAL_NEW_USER_DAYS} 天内的新用户领取`;
  if (sql("SELECT 1 FROM credit_entries WHERE user_id = :userId AND type IN ('alipay_purchase', 'wechat_purchase') LIMIT 1").get({ userId })) return '免费体验仅限还没有充值过的新用户领取';
  if (sql('SELECT 1 FROM generations WHERE user_id = :userId LIMIT 1').get({ userId })) return '免费体验仅限还没有生成过作品的新用户领取';
  return '';
}

/** What the client shows: uses left, and whether to offer the code field. */
export function trialStatus(userId) {
  const claim = claimOf(userId);
  if (claim) return { total:claim.uses_total, remaining:trialUsesLeft(userId), expiresAt:claim.expires_at, canClaim:false };
  const open = sql('SELECT 1 FROM trial_codes WHERE enabled = 1 AND claim_count < max_claims AND (expires_at IS NULL OR expires_at > :now) LIMIT 1').get({ now:iso(clock()) });
  return { total:0, remaining:0, expiresAt:null, canClaim:Boolean(open) && !newUserProblem(userId) };
}

/** Claims the free uses. Returns null when the code belongs to no campaign. */
export function claimTrial(userId, input, { deviceId = '' } = {}) {
  const code = normalizeTrialCode(input);
  if (!sql('SELECT 1 FROM trial_codes WHERE code = :code').get({ code })) return null;
  return withUserLock(userId, () => tx(() => {
    const row = sql('SELECT * FROM trial_codes WHERE code = :code').get({ code });
    const now = clock();
    if (claimOf(userId)) fail('你已领取过免费体验，每个账号只能领取一次');
    if (!row.enabled) fail('这个活动已结束');
    if (row.expires_at && row.expires_at <= iso(now)) fail('这个活动已结束');
    if (row.claim_count >= row.max_claims) fail('这个活动的名额已领完');
    const problem = newUserProblem(userId);
    if (problem) fail(problem);
    if (!deviceId) fail('请在 GuGu AI 客户端里领取免费体验');
    if (sql('SELECT 1 FROM trial_claims WHERE device_id = :deviceId').get({ deviceId })) fail('这台电脑已领取过免费体验，每台电脑只能领取一次');
    sql('UPDATE trial_codes SET claim_count = claim_count + 1 WHERE code = :code').run({ code });
    sql(`INSERT INTO trial_claims(user_id, code, device_id, uses_total, claimed_at, expires_at)
      VALUES(:userId, :code, :deviceId, :uses, :at, :expiresAt)`)
      .run({ userId, code, deviceId, uses:TRIAL_USES, at:iso(now), expiresAt:iso(now + TRIAL_VALID_DAYS * DAY_MS) });
    return trialStatus(userId);
  }));
}

/** Takes one use for a group. Call inside the transaction that charges it. */
export function takeTrialUse(userId, generationId) {
  if (trialUsesLeft(userId) < 1) fail('免费体验次数有变化，请确认费用后重新生成', 409, 'TRIAL_CHANGED');
  sql('INSERT INTO trial_uses(generation_id, user_id, used_at) VALUES(:generationId, :userId, :at)').run({ generationId, userId, at:iso(clock()) });
}

/** Returns the use a failed group took, if any. Call inside the refund transaction. */
export function returnTrialUse(userId, generationId) {
  const now = clock();
  const returned = sql('UPDATE trial_uses SET returned_at = :at WHERE generation_id = :generationId AND user_id = :userId AND returned_at IS NULL')
    .run({ at:iso(now), generationId, userId }).changes > 0;
  if (returned) sql('UPDATE trial_claims SET expires_at = :until WHERE user_id = :userId AND expires_at < :until').run({ userId, until:iso(now + TRIAL_RETURN_GRACE_MS) });
  return returned;
}

// ---------------------------------------------------------------- admin

function codeStatus(row) {
  if (!row.enabled) return 'disabled';
  if (row.expires_at && row.expires_at <= iso(clock())) return 'expired';
  return row.claim_count >= row.max_claims ? 'exhausted' : 'active';
}

const publicCode = row => ({ code:row.code, status:codeStatus(row), enabled:Boolean(row.enabled), maxClaims:row.max_claims, claimCount:row.claim_count, expiresAt:row.expires_at, note:row.note, createdAt:row.created_at });

const CLAIM_USES = '(SELECT COUNT(*) FROM trial_uses WHERE trial_uses.user_id = trial_claims.user_id AND returned_at IS NULL)';
const CLAIM_PAID = `EXISTS(SELECT 1 FROM credit_entries WHERE credit_entries.user_id = trial_claims.user_id
  AND type IN ('alipay_purchase', 'wechat_purchase') AND created_at >= trial_claims.claimed_at)`;

export function listTrialCodes() {
  const stats = new Map(sql(`SELECT code, SUM(used > 0) AS activeUsers, SUM(used) AS uses, SUM(paid) AS paidUsers
    FROM (SELECT code, ${CLAIM_USES} AS used, ${CLAIM_PAID} AS paid FROM trial_claims) GROUP BY code`).all().map(row => [row.code, row]));
  return sql('SELECT * FROM trial_codes ORDER BY created_at DESC, code').all().map(row => {
    const { activeUsers = 0, uses = 0, paidUsers = 0 } = stats.get(row.code) || {};
    return { ...publicCode(row), activeUsers, uses, paidUsers };
  });
}

export function listTrialClaims(code) {
  return sql(`SELECT user_id AS userId, claimed_at AS claimedAt, expires_at AS expiresAt, uses_total AS total, ${CLAIM_USES} AS used, ${CLAIM_PAID} AS paid,
    (SELECT COALESCE(NULLIF(TRIM(admin_alias), ''), NULLIF(nickname, ''), username) FROM users WHERE users.id = trial_claims.user_id) AS username
    FROM trial_claims WHERE code = :code ORDER BY claimed_at DESC, user_id LIMIT 1000`).all({ code:normalizeTrialCode(code) }).map(row => ({ ...row, paid:Boolean(row.paid) }));
}

function codeFields(input, before = null) {
  const maxClaims = input.maxClaims === undefined && before ? before.max_claims : Number(input.maxClaims);
  if (!Number.isSafeInteger(maxClaims) || maxClaims < 1 || maxClaims > MAX_CLAIMS_LIMIT) fail(`名额须为 1–${MAX_CLAIMS_LIMIT} 的整数`, 400);
  if (before && maxClaims < before.claim_count) fail(`名额不能少于已领取的 ${before.claim_count} 人`, 400);
  let expiresAt = before?.expires_at ?? null;
  if (input.expiresAt !== undefined) {
    const time = input.expiresAt ? Date.parse(input.expiresAt) : null;
    if (Number.isNaN(time)) fail('截止时间格式无效', 400);
    expiresAt = time === null ? null : iso(time);
  }
  const note = input.note === undefined ? before?.note ?? '' : String(input.note).trim().slice(0, 100);
  return { maxClaims, expiresAt, note };
}

export function createTrialCode(input, { actorUserId = null, audit = {} } = {}) {
  const code = normalizeTrialCode(input.code);
  if (!/^[A-Z0-9-]{4,24}$/.test(code)) fail('活动码须为 4–24 位字母、数字或短横线', 400);
  const fields = codeFields(input);
  return tx(() => {
    if (sql('SELECT 1 FROM trial_codes WHERE code = :code UNION SELECT 1 FROM redemption_codes WHERE code = :code').get({ code })) fail('这个活动码已存在，请换一个');
    sql(`INSERT INTO trial_codes(code, max_claims, expires_at, note, created_by, created_at, updated_at)
      VALUES(:code, :maxClaims, :expiresAt, :note, :actorUserId, :at, :at)`).run({ code, ...fields, actorUserId, at:iso(clock()) });
    const after = publicCode(sql('SELECT * FROM trial_codes WHERE code = :code').get({ code }));
    appendAuditEvent({ actorUserId, action:'trial_code.create', targetType:'trial_code', targetId:code, after, ...audit });
    return after;
  });
}

export function updateTrialCode(value, input, { actorUserId = null, audit = {} } = {}) {
  const code = normalizeTrialCode(value);
  return tx(() => {
    const before = sql('SELECT * FROM trial_codes WHERE code = :code').get({ code });
    if (!before) fail('活动码不存在', 404);
    const fields = codeFields(input, before);
    const enabled = input.enabled === undefined ? before.enabled : input.enabled ? 1 : 0;
    sql(`UPDATE trial_codes SET enabled = :enabled, max_claims = :maxClaims, expires_at = :expiresAt, note = :note, updated_by = :actorUserId, updated_at = :at
      WHERE code = :code`).run({ code, enabled, ...fields, actorUserId, at:iso(clock()) });
    const after = publicCode(sql('SELECT * FROM trial_codes WHERE code = :code').get({ code }));
    appendAuditEvent({ actorUserId, action:'trial_code.update', targetType:'trial_code', targetId:code, before:publicCode(before), after, ...audit });
    return after;
  });
}

export const __test = { setClock(fn) { clock = typeof fn === 'function' ? fn : () => Date.now(); } };
