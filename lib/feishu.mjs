const MAX_FAILURE_REASON_LENGTH = 8_000;
const MAX_FIELD_LENGTH = 500;
const SEND_TIMEOUT_MS = 5_000;
const SEND_RETRY_DELAYS_MS = [0, 500, 1_500];

const trimField = (value, limit = MAX_FIELD_LENGTH) => String(value ?? '').trim().slice(0, limit) || '未知';

function formatBeijingTime(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '未知';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).format(date).replace(/\//g, '-');
}

function upstreamFailureReason(error, task = {}) {
  const candidates = [
    error?.upstreamMessage,
    error?.cause?.upstreamMessage,
    error?.cause?.message,
    error?.message,
    task?.error,
  ];
  return trimField(candidates.find(value => String(value ?? '').trim()), MAX_FAILURE_REASON_LENGTH);
}

function generationFailureCard({ task, user, error, createdAt = new Date() } = {}) {
  const model = task?.videoModelId || task?.modelId || task?.model || '未知';
  const channel = task?.routeDisplayName || task?.provider || task?.routeId || error?.provider || '未知';
  const username = user?.username || user?.nickname || task?.ownerId || '未知';
  const taskId = task?.id || '未知';
  const reason = upstreamFailureReason(error, task);
  const fields = [
    { is_short: true, text: { tag: 'plain_text', content: `模型：${trimField(model)}` } },
    { is_short: true, text: { tag: 'plain_text', content: `上游渠道：${trimField(channel)}` } },
  ];
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'red',
        title: { tag: 'plain_text', content: '生成任务失败' },
      },
      elements: [
        { tag: 'div', fields },
        { tag: 'div', text: { tag: 'plain_text', content: `任务 ID：${trimField(taskId)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `用户名：${trimField(username)}` } },
        { tag: 'hr' },
        { tag: 'div', text: { tag: 'plain_text', content: `失败原因：${reason}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `时间：${formatBeijingTime(createdAt)}` } },
      ],
    },
  };
}

const rechargeProviderLabels = { alipay: '支付宝', wechat: '微信支付' };

function formatYuanFromFen(amountFen) {
  const fen = Number(amountFen);
  return Number.isFinite(fen) ? `¥${(fen / 100).toFixed(2)}` : '未知';
}

function rechargeSuccessCard({ user, provider, outTradeNo, amountFen, credits, paidAt = new Date() } = {}) {
  const username = user?.username || user?.nickname || user?.id || '未知';
  const fields = [
    { is_short: true, text: { tag: 'plain_text', content: `充值金额：${formatYuanFromFen(amountFen)}` } },
    { is_short: true, text: { tag: 'plain_text', content: `到账积分：${Number.isFinite(Number(credits)) ? Number(credits) : '未知'}` } },
  ];
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'green',
        title: { tag: 'plain_text', content: '用户充值到账' },
      },
      elements: [
        { tag: 'div', fields },
        { tag: 'div', text: { tag: 'plain_text', content: `用户名：${trimField(username)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `支付方式：${trimField(rechargeProviderLabels[provider] || provider)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `订单号：${trimField(outTradeNo)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `时间：${formatBeijingTime(paidAt)}` } },
      ],
    },
  };
}

const feedbackCategoryLabels = { suggestion: '功能建议', feature: '新功能需求', model: '模型需求', bug: '问题反馈' };

function feedbackCard({ user, feedback } = {}) {
  const username = user?.nickname || user?.username || user?.id || '未知';
  const content = Array.from(String(feedback?.content || ''));
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'indigo',
        title: { tag: 'plain_text', content: `新的${feedbackCategoryLabels[feedback?.category] || '建议与需求'}` },
      },
      elements: [
        { tag: 'div', text: { tag: 'plain_text', content: content.length > 600 ? `${content.slice(0, 600).join('')}…` : content.join('') } },
        { tag: 'div', text: { tag: 'plain_text', content: `用户：${trimField(username)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `时间：${formatBeijingTime(feedback?.createdAt || new Date())}` } },
      ],
    },
  };
}

function backupFailureCard({ reason, at = new Date() } = {}) {
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'red',
        title: { tag: 'plain_text', content: '数据库备份失败' },
      },
      elements: [
        { tag: 'div', text: { tag: 'plain_text', content: `原因：${trimField(reason, MAX_FAILURE_REASON_LENGTH)}` } },
        { tag: 'div', text: { tag: 'plain_text', content: `时间：${formatBeijingTime(at)}` } },
      ],
    },
  };
}

const SMS_ALERT_TITLES = {
  volume: '短信验证码发送量异常',
  global: '短信验证码已达到全站发送上限',
  blocked: '短信验证码请求被大量拦截',
  captcha: '图形验证码大量验证失败',
};
const SMS_BLOCK_REASONS = { cooldown: '冷却中', phone: '单号码超限', ip: '单 IP 超限', global: '全站超限' };

function smsAlertCard({ kind, at = new Date(), sent = 0, blocked = 0, blockedByReason = {}, captchaFailures = 0, topClients = [], thresholds = {} } = {}) {
  const reasons = Object.entries(blockedByReason).map(([reason, count]) => `${SMS_BLOCK_REASONS[reason] || reason} ${count}`).join('，') || '无';
  const clients = topClients.length ? topClients.map(item => `${item.ip}（${item.count}）`).join('，') : '无';
  const lines = [
    `过去 1 小时：发送 ${sent} 条（告警阈值 ${thresholds.sendThreshold ?? '-'}），拦截 ${blocked} 次（${reasons}），图形验证码失败 ${captchaFailures} 次`,
    `请求最多的 IP：${clients}`,
    kind === 'global' ? '新用户暂时收不到验证码，请尽快确认是否遭到刷量，必要时封禁来源 IP 或调整 SMS_GLOBAL_HOURLY_LIMIT。' : '请确认是否遭到刷量，必要时封禁来源 IP。',
    `时间：${formatBeijingTime(at)}`,
  ];
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: kind === 'global' ? 'red' : 'orange', title: { tag: 'plain_text', content: SMS_ALERT_TITLES[kind] || '短信验证码异常' } },
      elements: lines.map(content => ({ tag: 'div', text: { tag: 'plain_text', content } })),
    },
  };
}

const SIGNUP_SOURCES = { desktop: '桌面客户端', api: '开放平台', web: '网页' };

function newUserCard({ user, source, ip, todayCount, createdAt = new Date() } = {}) {
  const account = user?.phoneNumber || user?.username || user?.id || '未知';
  const lines = [
    `账号：${trimField(account)}`,
    `注册方式：手机号验证码（${SIGNUP_SOURCES[source] || '未知来源'}）`,
    ...(ip ? [`IP：${trimField(ip, 64)}`] : []),
    ...(Number.isSafeInteger(todayCount) && todayCount > 0 ? [`今天第 ${todayCount} 位新用户`] : []),
    `时间：${formatBeijingTime(createdAt)}`,
  ];
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: 'green', title: { tag: 'plain_text', content: '新用户注册' } },
      elements: lines.map(content => ({ tag: 'div', text: { tag: 'plain_text', content } })),
    },
  };
}

function feishuWebhook(env = process.env) {
  const webhook = String(env.FEISHU_WEBHOOK || '').trim();
  return /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]+(?:\?.*)?$/.test(webhook) ? webhook : '';
}

async function postCard(webhook, payload, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new TypeError('飞书通知缺少 fetch 实现');
  const response = await fetchImpl(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const text = await response.text();
  let result = null;
  try { result = text ? JSON.parse(text) : null; } catch { /* Feishu may return an empty body on success. */ }
  if (!response.ok || (result && Number(result.code ?? result.StatusCode ?? 0) !== 0)) {
    throw new Error(`飞书通知失败：HTTP ${response.status}${result?.msg || result?.StatusMessage ? `，${result.msg || result.StatusMessage}` : ''}`);
  }
  return result;
}

async function sendCard(payload, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const webhook = feishuWebhook(env);
  if (!webhook) return { skipped: true, reason: 'FEISHU_WEBHOOK 未配置或格式无效' };
  let lastError;
  for (let attempt = 0; attempt < SEND_RETRY_DELAYS_MS.length; attempt++) {
    if (SEND_RETRY_DELAYS_MS[attempt]) await new Promise(resolve => setTimeout(resolve, SEND_RETRY_DELAYS_MS[attempt]));
    try {
      await postCard(webhook, payload, fetchImpl);
      return { sent: true, attempt: attempt + 1 };
    } catch (sendError) {
      lastError = sendError;
    }
  }
  throw lastError || new Error('飞书通知失败');
}

export function notifyGenerationFailure({ task, user, error, createdAt = new Date(), env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(generationFailureCard({ task, user, error, createdAt }), { env, fetchImpl });
}

export function notifySmsAlert(alert, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(smsAlertCard(alert), { env, fetchImpl }).catch(error => {
    console.error('[feishu] 短信告警发送失败', { kind: alert?.kind, message: error.message });
  });
}

const OWN_ACCOUNT_REASONS = {
  human_verification: 'Midjourney 要求真人验证',
  account_off: '账号已被停用',
};

function ownAccountCard({ kind, reason = '', minutes, at = new Date() } = {}) {
  const back = kind === 'back';
  const verification = reason === 'human_verification';
  const lines = back
    ? [`停了约 ${minutes} 分钟，新任务重新优先使用自建账号。`]
    : [
      `原因：${OWN_ACCOUNT_REASONS[reason] || (/^consecutive_failures/.test(reason) ? '连续多次画图失败' : '账号暂时不能用')}`,
      '影响：新任务已自动改用其他渠道，用户可以照常画图，成本会高一些。',
      verification
        ? '处理：打开 https://mjadmin.guguai.xyz ，在账号列表里点开验证，按页面完成后标记为完成。之后会自动恢复。'
        : '处理：打开 https://mjadmin.guguai.xyz 查看账号状态。',
      ...(reason && !OWN_ACCOUNT_REASONS[reason] ? [`详情：${trimField(reason, 200)}`] : []),
    ];
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: back ? 'green' : 'red', title: { tag: 'plain_text', content: back ? '自建 MJ 账号已恢复' : '自建 MJ 账号不能画图了' } },
      elements: [...lines, `时间：${formatBeijingTime(at)}`].map(content => ({ tag: 'div', text: { tag: 'plain_text', content } })),
    },
  };
}

export function notifyOwnAccount(event, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(ownAccountCard(event), { env, fetchImpl }).catch(error => {
    console.error('[feishu] 自建账号提醒发送失败', { kind: event?.kind, message: error.message });
  });
}

export function notifyNewUser({ user, source, ip, todayCount, createdAt = new Date(), env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(newUserCard({ user, source, ip, todayCount, createdAt }), { env, fetchImpl });
}

// Sign-up must not wait on, or fail because of, the notification.
export function dispatchNewUserNotification({ user, source, ip }) {
  void (async () => {
    let todayCount = null;
    try {
      const { sql } = await import('./db.mjs');
      // Beijing midnight, as an ISO instant, bounds "today".
      const beijingMidnight = new Date(Math.floor((Date.now() + 8 * 3600_000) / 86_400_000) * 86_400_000 - 8 * 3600_000).toISOString();
      todayCount = Number(sql('SELECT COUNT(*) AS count FROM users WHERE created_at >= :since').get({ since: beijingMidnight }).count) || null;
    } catch (countError) {
      console.error('[feishu] 新用户卡片统计今日注册数失败', { userId: user?.id, message: countError.message });
    }
    await notifyNewUser({ user, source, ip, todayCount, createdAt: new Date(user?.createdAt || Date.now()) });
  })().catch(notificationError => {
    console.error('[feishu] 新用户卡片发送失败', { userId: user?.id, message: notificationError.message });
  });
}

export function notifyBackupFailure({ reason, at = new Date(), env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(backupFailureCard({ reason, at }), { env, fetchImpl });
}

export function notifyRechargeSuccess({ user, provider, outTradeNo, amountFen, credits, paidAt = new Date(), env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(rechargeSuccessCard({ user, provider, outTradeNo, amountFen, credits, paidAt }), { env, fetchImpl });
}

/** Fire-and-forget recharge card for the payment modules: it runs after the
 * credit has committed and never lets a lookup or send failure reach the payment flow. */
export function dispatchRechargeNotification({ userId, provider, outTradeNo, amountFen, credits, paidAt }) {
  void (async () => {
    let user = null;
    try { user = (await import('./store.mjs')).findUserById(userId); }
    catch (lookupError) { console.error('[feishu] 充值到账卡片读取用户名失败', { outTradeNo, message: lookupError.message }); }
    await notifyRechargeSuccess({ user: user || { id: userId }, provider, outTradeNo, amountFen, credits, paidAt });
  })().catch(notificationError => {
    console.error('[feishu] 充值到账卡片发送失败', { outTradeNo, message: notificationError.message });
  });
}

export function notifyNewFeedback({ user, feedback, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(feedbackCard({ user, feedback }), { env, fetchImpl });
}

function supportMessageCard({ user, conversation, message, adminUrl = '' } = {}) {
  const displayName = user?.adminAlias || user?.nickname || user?.username || user?.phoneNumber || user?.id || '未知用户';
  const phone = user?.phoneNumber && user.phoneNumber !== displayName ? `（${user.phoneNumber}）` : '';
  const bodyChars = Array.from(String(message?.body || '').trim());
  const preview = bodyChars.length
    ? (bodyChars.length > 500 ? `${bodyChars.slice(0, 500).join('')}…` : bodyChars.join(''))
    : (message?.kind === 'support_log' ? '[上传了诊断日志]' : (message?.attachments?.length ? `[发送了 ${message.attachments.length} 张图片]` : '[新消息]'));
  const attachmentsNote = message?.attachments?.length && bodyChars.length ? `附带 ${message.attachments.length} 张图片` : '';
  const client = conversation?.lastClient || {};
  const clientText = client.platform
    ? `${client.platform}${client.appVersion ? ` v${client.appVersion}` : ''}`
    : '网页端';
  const elements = [
    { tag: 'div', text: { tag: 'plain_text', content: preview } },
    ...(attachmentsNote ? [{ tag: 'div', text: { tag: 'plain_text', content: attachmentsNote } }] : []),
    { tag: 'hr' },
    {
      tag: 'div',
      fields: [
        { is_short: true, text: { tag: 'plain_text', content: `用户：${trimField(`${displayName}${phone}`, 120)}` } },
        { is_short: true, text: { tag: 'plain_text', content: `来源：${trimField(clientText, 80)}` } },
      ],
    },
    { tag: 'div', text: { tag: 'plain_text', content: `时间：${formatBeijingTime(message?.createdAt || new Date())}` } },
  ];
  if (adminUrl) {
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          type: 'primary',
          text: { tag: 'plain_text', content: '前往后台回复' },
          url: adminUrl,
        },
      ],
    });
  }
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'blue',
        title: { tag: 'plain_text', content: '新的客服咨询消息' },
      },
      elements,
    },
  };
}

export function notifySupportMessage({ user, conversation, message, adminUrl = '', env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(supportMessageCard({ user, conversation, message, adminUrl }), { env, fetchImpl });
}

/** Fire-and-forget: a Feishu outage never blocks the user from sending support messages. */
export function dispatchSupportMessageNotification({ user, conversation, message, adminUrl = '' }) {
  void notifySupportMessage({ user, conversation, message, adminUrl }).catch(error => {
    console.error('[feishu] 客服消息提醒卡片发送失败', { conversationId: conversation?.id, messageId: message?.id, message: error.message });
  });
}

/** Fire-and-forget: a Feishu outage never affects saving the user's feedback. */
export function dispatchFeedbackNotification({ user, feedback }) {
  void notifyNewFeedback({ user, feedback }).catch(error => {
    console.error('[feishu] 建议与需求卡片发送失败', { feedbackId: feedback?.id, message: error.message });
  });
}

// 每日异常巡检报告：正文由巡检流程整理好，这里只负责截断和排版。
function issueTriageCard({ title, markdown, at = new Date() } = {}) {
  const body = Array.from(String(markdown || '').trim() || '今天没有需要处理的异常。');
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: 'indigo', title: { tag: 'plain_text', content: trimField(title || '每日异常巡检', 100) } },
      elements: [
        { tag: 'markdown', content: body.length > 6000 ? `${body.slice(0, 6000).join('')}…` : body.join('') },
        { tag: 'note', elements: [{ tag: 'plain_text', content: `巡检时间：${formatBeijingTime(at)}` }] },
      ],
    },
  };
}

export function notifyIssueTriageReport({ title, markdown, at = new Date(), env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(issueTriageCard({ title, markdown, at }), { env, fetchImpl });
}

export function notifyBusinessReport(card, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return sendCard(card, { env, fetchImpl });
}

export const __test = { ownAccountCard, issueTriageCard, newUserCard, smsAlertCard, feedbackCard, supportMessageCard, formatBeijingTime, upstreamFailureReason, generationFailureCard, rechargeSuccessCard, feishuWebhook, postCard };
