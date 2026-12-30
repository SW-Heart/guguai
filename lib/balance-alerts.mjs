/**
 * Low-balance e-mail alerts for API platform accounts.
 *
 * A periodic scan compares each wallet with its alert line, so every way the
 * balance can change is covered without touching the billing code. One e-mail
 * goes out per drop below the line; `armed` says whether the next drop may send.
 */
import { createHash, randomInt } from 'node:crypto';
import { sql } from './db.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const RETRY_DELAYS = [MINUTE, 5 * MINUTE, 15 * MINUTE];
// After the quick retries fail, the mailbox is tried again at this pace.
const FAILED_RETRY_DELAY = 6 * HOUR;
const REFUND_REARM_DELAY = 24 * HOUR;
const MIN_MAIL_INTERVAL = 10 * MINUTE;
const CODE_TTL = 10 * MINUTE;
const CODE_ATTEMPTS = 5;
const MAX_THRESHOLD = 10_000_000;

const iso = at => new Date(at).toISOString();
const credits = micro => Number((Number(micro || 0) / 1_000_000).toFixed(6));
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode, publicMessage:message }); };
const formatCredits = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(value);
const formatYuan = value => new Intl.NumberFormat('zh-CN', { minimumFractionDigits:2, maximumFractionDigits:2 }).format(value * 0.1);

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9_-])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(email) || email.includes('..')) return '';
  return email;
}

function parseThreshold(value) {
  const amount = value === null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > MAX_THRESHOLD) fail(`提醒值需在 0.01–${MAX_THRESHOLD} 积分之间`);
  return Math.round(amount * 100) * 10_000;
}

function layout(title, body, action = '') {
  return `<!doctype html><html lang="zh-CN"><body style="margin:0;padding:32px 16px;background:#f4f5fa;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#202338">
<div style="max-width:480px;margin:0 auto;padding:32px;border:1px solid #e4e6ef;border-radius:16px;background:#fff">
<p style="margin:0 0 24px;color:#5655da;font-size:14px;font-weight:600">GuGu AI 开放平台</p>
<h1 style="margin:0 0 16px;font-size:20px">${title}</h1>
${body}${action}
</div></body></html>`;
}

export function codeEmail(code) {
  return {
    subject:`${code} 是你的邮箱验证码`,
    text:`你正在 GuGu AI 开放平台设置余额提醒邮箱。\n\n验证码：${code}\n\n10 分钟内有效。如果不是你本人操作，忽略这封邮件即可。`,
    html:layout('验证提醒邮箱', `<p style="margin:0 0 16px;font-size:14px;line-height:1.7">你正在设置余额提醒邮箱，验证码为：</p>
<p style="margin:0 0 16px;font-size:30px;font-weight:700;letter-spacing:6px">${code}</p>
<p style="margin:0;color:#6b7086;font-size:13px;line-height:1.7">10 分钟内有效。如果不是你本人操作，忽略这封邮件即可。</p>`),
  };
}

export function lowBalanceEmail({ available, threshold, billingUrl }) {
  const balance = `${formatCredits(available)} 积分（约 ¥${formatYuan(available)}）`;
  const line = `${formatCredits(threshold)} 积分`;
  return {
    subject:`余额提醒：可用积分仅剩 ${formatCredits(available)}`,
    text:`你的可用积分已低于设置的 ${line}。\n\n当前可用：${balance}\n\n积分不足时将无法创建新任务，请及时充值：${billingUrl}\n\n你可以在充值页面修改或关闭余额提醒。`,
    html:layout('可用积分不足', `<p style="margin:0 0 8px;font-size:14px;line-height:1.7">你的可用积分已低于设置的 ${line}，当前可用：</p>
<p style="margin:0 0 16px;font-size:24px;font-weight:700">${balance}</p>
<p style="margin:0 0 24px;font-size:14px;line-height:1.7">积分不足时将无法创建新任务，请及时充值。</p>`,
    `<a href="${billingUrl}" style="display:inline-block;padding:12px 28px;border-radius:10px;background:#5655da;color:#fff;font-size:14px;font-weight:600;text-decoration:none">去充值</a>
<p style="margin:24px 0 0;color:#6b7086;font-size:12px">你可以在充值页面修改或关闭余额提醒。</p>`),
  };
}

const selectAlert = userId => sql(`
  SELECT enabled, threshold_micro AS thresholdMicro, email, armed, notified_at AS notifiedAt
  FROM balance_alerts WHERE user_id = :userId`).get({ userId });

export function createBalanceAlerts({ mailer, billingUrl, reportError = () => {}, clock = () => Date.now(), createCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0') }) {
  const codes = new Map();
  const hash = (userId, email, code) => createHash('sha256').update(`${userId}\0${email}\0${code}`).digest('hex');

  function status(userId) {
    const row = selectAlert(userId);
    return {
      available:mailer.configured,
      enabled:Boolean(row?.enabled),
      threshold:row ? credits(row.thresholdMicro) : null,
      email:row?.email || '',
      notifiedAt:row && !row.armed ? row.notifiedAt : null,
    };
  }

  async function sendCode(userId, input) {
    if (!mailer.configured) fail('邮件提醒暂时不可用，请稍后再试', 503);
    const email = normalizeEmail(input);
    if (!email) fail('请输入正确的邮箱地址');
    const at = clock();
    for (const [key, entry] of codes) if (entry.expiresAt <= at) codes.delete(key);
    const code = createCode();
    const entry = { email, hash:hash(userId, email, code), expiresAt:at + CODE_TTL, attempts:0 };
    codes.set(userId, entry);
    try {
      await mailer.send({ to:email, ...codeEmail(code) });
    } catch (error) {
      if (codes.get(userId) === entry) codes.delete(userId);
      const message = '验证码发送失败，请检查邮箱地址后重试';
      throw Object.assign(new Error(message, { cause:error }), { statusCode:502, publicMessage:message });
    }
  }

  function checkCode(userId, email, input) {
    const code = String(input ?? '').trim();
    if (!/^\d{6}$/.test(code)) fail('请输入邮件中的 6 位验证码');
    const entry = codes.get(userId);
    if (!entry || entry.email !== email || entry.expiresAt <= clock()) fail('验证码已失效，请重新获取');
    if (entry.hash !== hash(userId, email, code)) {
      entry.attempts += 1;
      if (entry.attempts >= CODE_ATTEMPTS) { codes.delete(userId); fail('验证码错误次数过多，请重新获取'); }
      fail('验证码不正确');
    }
    codes.delete(userId);
  }

  function save(userId, input = {}) {
    const row = selectAlert(userId);
    const at = iso(clock());
    if (input.enabled === false) {
      sql('UPDATE balance_alerts SET enabled = 0, updated_at = :at WHERE user_id = :userId').run({ userId, at });
      return status(userId);
    }
    if (!mailer.configured) fail('邮件提醒暂时不可用，请稍后再试', 503);
    const thresholdMicro = parseThreshold(input.threshold);
    const email = normalizeEmail(input.email);
    if (!email) fail('请输入正确的邮箱地址');
    // A saved address has already been confirmed; only a new one needs a code.
    if (row?.email !== email) checkCode(userId, email, input.code);
    const unchanged = row?.enabled && row.thresholdMicro === thresholdMicro && row.email === email;
    if (!unchanged) sql(`
      INSERT INTO balance_alerts(user_id, enabled, threshold_micro, email, armed, created_at, updated_at)
      VALUES(:userId, 1, :thresholdMicro, :email, 1, :at, :at)
      ON CONFLICT(user_id) DO UPDATE SET enabled = 1, threshold_micro = excluded.threshold_micro, email = excluded.email,
        armed = 1, attempts = 0, next_attempt_at = NULL, revision = revision + 1, updated_at = excluded.updated_at`)
      .run({ userId, thresholdMicro, email, at });
    return status(userId);
  }

  // A top-up that lifted the balance over the line counts even if it was spent
  // before this scan. Refunds alone only count after a day, so failed
  // generations near the line do not send mail after mail.
  function rearm(at) {
    sql(`
      UPDATE balance_alerts SET armed = 1, attempts = 0, next_attempt_at = NULL
      WHERE enabled = 1 AND armed = 0 AND (
        EXISTS (
          SELECT 1 FROM credit_entries e
          WHERE e.user_id = balance_alerts.user_id AND e.created_at > balance_alerts.notified_at
            AND e.type IN ('alipay_purchase', 'wechat_purchase', 'promotion_bonus', 'code_redemption', 'admin_credit_adjustment')
            AND e.amount_micro > 0 AND e.balance_after_micro >= balance_alerts.threshold_micro)
        OR (notified_at <= :dayAgo AND EXISTS (
          SELECT 1 FROM users u WHERE u.id = balance_alerts.user_id
            AND u.credit_balance_micro - u.credit_held_micro >= balance_alerts.threshold_micro)))`)
      .run({ dayAgo:iso(at - REFUND_REARM_DELAY) });
  }

  async function deliver(row) {
    // Settings changed while the mail was going out keep their own fresh state.
    const guard = { userId:row.userId, revision:row.revision };
    // Entries written during sending must still count as newer than this alert.
    const startedAt = iso(clock());
    try {
      await mailer.send({ to:row.email, ...lowBalanceEmail({ available:credits(row.availableMicro), threshold:credits(row.thresholdMicro), billingUrl:billingUrl() }) });
      sql(`UPDATE balance_alerts SET armed = 0, notified_at = :startedAt, attempts = 0, next_attempt_at = NULL
        WHERE user_id = :userId AND revision = :revision`).run({ ...guard, startedAt });
      return true;
    } catch (error) {
      const exhausted = row.attempts >= RETRY_DELAYS.length;
      sql(`UPDATE balance_alerts SET attempts = :attempts, next_attempt_at = :nextAt
        WHERE user_id = :userId AND revision = :revision`)
        .run({ ...guard, attempts:row.attempts + 1, nextAt:iso(clock() + (exhausted ? FAILED_RETRY_DELAY : RETRY_DELAYS[row.attempts])) });
      if (row.attempts === RETRY_DELAYS.length) reportError(error, { userId:row.userId });
      return false;
    }
  }

  let running = false;
  async function scan() {
    if (running || !mailer.configured) return 0;
    running = true;
    try {
      const at = clock();
      rearm(at);
      const due = sql(`
        SELECT a.user_id AS userId, a.email, a.threshold_micro AS thresholdMicro, a.attempts, a.revision,
               u.credit_balance_micro - u.credit_held_micro AS availableMicro
        FROM balance_alerts a JOIN users u ON u.id = a.user_id
        WHERE a.enabled = 1 AND a.armed = 1 AND u.status = 'active'
          AND u.credit_balance_micro - u.credit_held_micro < a.threshold_micro
          AND (a.next_attempt_at IS NULL OR a.next_attempt_at <= :at)
          AND (a.notified_at IS NULL OR a.notified_at <= :recent)
        ORDER BY a.next_attempt_at, a.user_id LIMIT 50`).all({ at:iso(at), recent:iso(at - MIN_MAIL_INTERVAL) });
      let sent = 0;
      for (const row of due) if (await deliver(row)) sent += 1;
      return sent;
    } finally { running = false; }
  }

  return { status, sendCode, save, scan };
}
