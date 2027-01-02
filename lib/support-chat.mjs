// 在线客服对话核心服务：支持按问题拆分多会话、未读汇总、附件校验、上下文聚合、SSE 推送与飞书提醒。
import { randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';
import { microToCredits } from './billing.mjs';
import { dispatchSupportMessageNotification } from './feishu.mjs';
import { hasActiveAdminViewer, publishToSupportAdmins, publishToSupportUser } from './support-chat-hub.mjs';

export const SUPPORT_CHAT_MAX_BODY = 2000;
export const SUPPORT_CHAT_MAX_ATTACHMENTS = 4;
export const SUPPORT_CHAT_MAX_OPEN_PER_USER = 5;
export const SUPPORT_CHAT_FEISHU_COOLDOWN_MS = Math.max(30_000, Number(process.env.SUPPORT_CHAT_FEISHU_COOLDOWN_MS || 3 * 60_000));

export const SUPPORT_QUICK_REPLIES = Object.freeze([
  { id: 'greet', label: '开场问候', text: '您好，请问遇到了什么问题？方便的话可以直接粘贴截图或说明情况，我马上帮您排查。' },
  { id: 'checking', label: '正在排查', text: '收到，我这边正在帮您核对，请稍等片刻。' },
  { id: 'refunded', label: '已补回积分', text: '已为您补回对应积分，请刷新页面查看余额。' },
  { id: 'fixed', label: '请刷新重试', text: '该问题已处理完成，请刷新页面或重启客户端后重试。' },
  { id: 'need_log', label: '请发诊断日志', text: '如果您使用的是桌面客户端，可以点击输入框左下角的「诊断日志」一键发送给我排查。' },
  { id: 'closing', label: '结束语', text: '好的，后续如果还有任何问题，随时在这里发消息联系我们，祝创作愉快！' },
]);

const nowIso = () => new Date().toISOString();
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const charLength = value => Array.from(String(value ?? '')).length;

const UNIFIED_ORDERS_CTE = `WITH unified_payment_orders AS (
  SELECT out_trade_no, user_id, status, subject,
         total_amount_fen, refunded_amount_fen, credits_micro, paid_at, created_at,
         'alipay' AS provider
  FROM alipay_payment_orders
  UNION ALL
  SELECT out_trade_no, user_id,
         COALESCE(json_extract(doc_json, '$.status'), 'PENDING_PAYMENT') AS status,
         'GuGu AI ' || COALESCE(json_extract(doc_json, '$.credits'), 0) || ' 积分' AS subject,
         COALESCE(json_extract(doc_json, '$.totalAmountFen'), 0) AS total_amount_fen,
         CASE WHEN json_extract(doc_json, '$.status') = 'REFUNDED'
              THEN COALESCE(json_extract(doc_json, '$.totalAmountFen'), 0) ELSE 0 END AS refunded_amount_fen,
         CAST(ROUND(COALESCE(json_extract(doc_json, '$.credits'), 0) * 1000000) AS INTEGER) AS credits_micro,
         json_extract(doc_json, '$.paidAt') AS paid_at,
         json_extract(doc_json, '$.createdAt') AS created_at,
         'wechat' AS provider
  FROM wechat_payment_orders
)`;

function parseJson(text, fallback) {
  try {
    const parsed = JSON.parse(text || '');
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function normalizeBody(value) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').replace(/\n{5,}/g, '\n\n\n\n').trim();
  if (charLength(text) > SUPPORT_CHAT_MAX_BODY) {
    throw fail(`消息内容不能超过 ${SUPPORT_CHAT_MAX_BODY} 个字`, 400);
  }
  return text;
}

function normalizeClient(value) {
  const input = value && typeof value === 'object' ? value : {};
  const client = {};
  for (const key of ['platform', 'appVersion', 'route']) {
    const text = String(input[key] ?? '').trim().slice(0, 80);
    if (text) client[key] = text;
  }
  return client;
}

function previewForMessage({ body = '', attachments = [], kind = 'text', meta = {} }) {
  const flat = String(body || '').replace(/\s+/g, ' ').trim();
  if (flat) {
    const chars = Array.from(flat);
    return chars.length > 80 ? `${chars.slice(0, 80).join('')}…` : flat;
  }
  if (kind === 'support_log') return `[诊断日志${meta?.reference ? ` ${meta.reference}` : ''}]`;
  if (kind === 'context_card') {
    if (meta?.cardType === 'generation') return `[关联任务 ${meta?.modelName || meta?.taskId || ''}]`.trim();
    if (meta?.cardType === 'order') return `[关联订单 ${meta?.orderNo || ''}]`.trim();
    return '[问题卡片]';
  }
  if (attachments.length === 1) return '[图片]';
  if (attachments.length > 1) return `[${attachments.length} 张图片]`;
  return '[新消息]';
}

function titleForConversation({ explicitTitle = '', body = '', attachments = [], kind = 'text', meta = {} }) {
  const clean = String(explicitTitle || '').replace(/\s+/g, ' ').trim();
  const base = clean || previewForMessage({ body, attachments, kind, meta });
  const chars = Array.from(base);
  return chars.length > 32 ? `${chars.slice(0, 32).join('')}…` : base;
}

function formatAttachmentForRole(item, isAdmin) {
  const base = isAdmin ? '/api/admin/support-chat/attachments' : '/api/support-chat/attachments';
  return {
    id: item.id,
    mimeType: item.mimeType || 'image/png',
    fileName: item.fileName || '',
    sizeBytes: Number(item.sizeBytes) || 0,
    url: `${base}/${encodeURIComponent(item.id)}`,
  };
}

function mapMessageRow(row, { isAdmin = false } = {}) {
  const rawAttachments = parseJson(row.attachments_json, []);
  const attachments = Array.isArray(rawAttachments)
    ? rawAttachments.map(item => formatAttachmentForRole(item, isAdmin))
    : [];
  const meta = parseJson(row.meta_json, {});
  const isStaff = row.sender_type === 'admin';
  return {
    seq: Number(row.seq),
    id: row.id,
    conversationId: row.conversation_id,
    senderType: row.sender_type,
    // 用户端严禁暴露管理员后台账号名或内部 ID
    senderId: !isAdmin && isStaff ? null : (row.sender_id || null),
    senderName: !isAdmin && isStaff ? '在线客服' : (row.sender_name || (isStaff ? '客服' : '')),
    kind: row.kind || 'text',
    body: row.body || '',
    attachments,
    meta,
    createdAt: row.created_at,
  };
}

function mapConversationForUser(row) {
  return {
    id: row.id,
    title: row.title || row.last_message_preview || '在线咨询',
    status: row.status,
    lastMessageSeq: Number(row.last_message_seq) || 0,
    lastMessageSender: row.last_message_sender || '',
    lastMessagePreview: row.last_message_preview || '',
    lastMessageAt: row.last_message_at || null,
    unreadCount: Number(row.user_unread_count) || 0,
    userLastReadSeq: Number(row.user_last_read_seq) || 0,
    adminLastReadSeq: Number(row.admin_last_read_seq) || 0,
    resolvedAt: row.resolved_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapConversationForAdmin(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title || row.last_message_preview || '在线咨询',
    username: row.username || '',
    nickname: row.nickname || '',
    phoneNumber: row.phone_number || '',
    adminAlias: row.admin_alias || '',
    userStatus: row.user_status || 'active',
    credits: row.credit_balance_micro !== undefined && row.credit_balance_micro !== null
      ? microToCredits(row.credit_balance_micro)
      : null,
    status: row.status,
    assignedAdminId: row.assigned_admin_id || null,
    lastMessageSeq: Number(row.last_message_seq) || 0,
    lastMessageSender: row.last_message_sender || '',
    lastMessagePreview: row.last_message_preview || '',
    lastMessageAt: row.last_message_at || null,
    unreadCount: Number(row.admin_unread_count) || 0,
    userUnreadCount: Number(row.user_unread_count) || 0,
    userLastReadSeq: Number(row.user_last_read_seq) || 0,
    adminLastReadSeq: Number(row.admin_last_read_seq) || 0,
    lastClient: parseJson(row.last_client_json, {}),
    resolvedAt: row.resolved_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ADMIN_CONVERSATION_COLUMNS = `
  c.*,
  u.username,
  u.nickname,
  u.phone_number,
  u.admin_alias,
  u.status AS user_status,
  u.credit_balance_micro
`;

function createSupportConversationRow(userId, { title = '', createdAt = nowIso(), client = null } = {}) {
  const id = randomUUID();
  const clientJson = JSON.stringify(normalizeClient(client || {}));
  sql(`INSERT INTO support_conversations(
         id, user_id, title, status, last_client_json, created_at, updated_at
       ) VALUES(:id, :userId, :title, 'open', :clientJson, :createdAt, :createdAt)`).run({
    id, userId, title, clientJson, createdAt,
  });
  return sql('SELECT * FROM support_conversations WHERE id = :id').get({ id });
}

export function getUserSupportUnread(userId) {
  const summary = sql(`SELECT
                         COALESCE(SUM(user_unread_count), 0) AS unread_count,
                         SUM(CASE WHEN user_unread_count > 0 THEN 1 ELSE 0 END) AS unread_conversations,
                         COALESCE(MAX(last_message_seq), 0) AS last_message_seq,
                         MAX(last_message_at) AS last_message_at
                       FROM support_conversations
                       WHERE user_id = :userId AND user_hidden_at IS NULL AND last_message_seq > 0`).get({ userId });
  const latestOpen = sql(`SELECT id FROM support_conversations
                          WHERE user_id = :userId AND user_hidden_at IS NULL AND status = 'open' AND last_message_seq > 0
                          ORDER BY COALESCE(last_message_at, updated_at) DESC, id ASC LIMIT 1`).get({ userId });
  return {
    conversationId: latestOpen?.id || null,
    unreadCount: Number(summary?.unread_count) || 0,
    unreadConversations: Number(summary?.unread_conversations) || 0,
    lastMessageSeq: Number(summary?.last_message_seq) || 0,
    lastMessageAt: summary?.last_message_at || null,
  };
}

export function listUserSupportConversations(userId, { limit = 30 } = {}) {
  const safeLimit = Math.max(1, Math.min(60, Number(limit) || 30));
  const rows = sql(`SELECT * FROM support_conversations
                    WHERE user_id = :userId AND user_hidden_at IS NULL AND last_message_seq > 0
                    ORDER BY
                      CASE WHEN user_unread_count > 0 THEN 0 ELSE 1 END ASC,
                      CASE WHEN status = 'open' THEN 0 ELSE 1 END ASC,
                      COALESCE(last_message_at, updated_at) DESC,
                      id ASC
                    LIMIT :limit`).all({ userId, limit: safeLimit });
  const unread = getUserSupportUnread(userId);
  return {
    items: rows.map(mapConversationForUser),
    unreadCount: unread.unreadCount,
    unreadConversations: unread.unreadConversations,
  };
}

function queryMessages(conversationId, { afterSeq = 0, beforeSeq = 0, limit = 50, isAdmin = false } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const after = Math.max(0, Number(afterSeq) || 0);
  const before = Math.max(0, Number(beforeSeq) || 0);

  if (after > 0) {
    const rows = sql(`SELECT * FROM support_messages
                      WHERE conversation_id = :conversationId AND seq > :after
                      ORDER BY seq ASC LIMIT :limit`).all({ conversationId, after, limit: safeLimit });
    return {
      items: rows.map(row => mapMessageRow(row, { isAdmin })),
      hasMore: false,
    };
  }

  const rows = before > 0
    ? sql(`SELECT * FROM support_messages
           WHERE conversation_id = :conversationId AND seq < :before
           ORDER BY seq DESC LIMIT :limit`).all({ conversationId, before, limit: safeLimit + 1 })
    : sql(`SELECT * FROM support_messages
           WHERE conversation_id = :conversationId
           ORDER BY seq DESC LIMIT :limit`).all({ conversationId, limit: safeLimit + 1 });

  const hasMore = rows.length > safeLimit;
  const page = hasMore ? rows.slice(0, safeLimit) : rows;
  page.reverse();
  return {
    items: page.map(row => mapMessageRow(row, { isAdmin })),
    hasMore,
  };
}

export function listUserSupportRecentContexts(userId) {
  const generations = sql(`SELECT id, type, status, model_id, credit_cost_micro, created_at, doc_json
                           FROM generations
                           WHERE user_id = :userId
                           ORDER BY CASE WHEN status = 'failed' THEN 0 ELSE 1 END ASC, created_at DESC, id ASC
                           LIMIT 6`).all({ userId }).map(row => {
    const doc = parseJson(row.doc_json, {});
    return {
      cardType: 'generation',
      taskId: row.id,
      generationType: row.type || '',
      status: row.status || '',
      modelId: row.model_id || doc.videoModelId || doc.modelId || '',
      modelName: String(doc.modelName || row.model_id || '').slice(0, 80),
      creditCost: row.credit_cost_micro === null ? null : microToCredits(row.credit_cost_micro),
      errorSummary: String(doc.userError?.message || doc.error || '').slice(0, 140),
      createdAt: row.created_at,
    };
  });

  const orders = sql(`${UNIFIED_ORDERS_CTE}
                      SELECT out_trade_no, provider, status, total_amount_fen, credits_micro, paid_at, created_at
                      FROM unified_payment_orders
                      WHERE user_id = :userId
                      ORDER BY COALESCE(paid_at, created_at) DESC, out_trade_no ASC
                      LIMIT 4`).all({ userId }).map(row => ({
    cardType: 'order',
    orderNo: row.out_trade_no,
    provider: row.provider,
    status: row.status,
    amount: (Number(row.total_amount_fen) || 0) / 100,
    credits: microToCredits(Number(row.credits_micro) || 0),
    paidAt: row.paid_at || null,
    createdAt: row.created_at,
  }));

  return { generations, orders };
}

export function getUserSupportConversation(userId, { conversationId = '', afterSeq = 0, beforeSeq = 0, limit = 50 } = {}) {
  const targetId = String(conversationId || '').trim();
  const row = targetId
    ? sql('SELECT * FROM support_conversations WHERE id = :id AND user_id = :userId AND user_hidden_at IS NULL').get({ id: targetId, userId })
    : sql(`SELECT * FROM support_conversations
           WHERE user_id = :userId AND user_hidden_at IS NULL AND status = 'open' AND last_message_seq > 0
           ORDER BY COALESCE(last_message_at, updated_at) DESC, id ASC
           LIMIT 1`).get({ userId });

  const unread = getUserSupportUnread(userId);
  if (!row) {
    if (targetId) throw fail('对话不存在或已被移除', 404);
    return {
      conversation: null,
      items: [],
      hasMore: false,
      unreadCount: unread.unreadCount,
      totalUnreadCount: unread.unreadCount,
    };
  }
  const page = queryMessages(row.id, { afterSeq, beforeSeq, limit, isAdmin: false });
  return {
    conversation: mapConversationForUser(row),
    items: page.items,
    hasMore: page.hasMore,
    unreadCount: Number(row.user_unread_count) || 0,
    totalUnreadCount: unread.unreadCount,
  };
}

function resolveValidatedAttachments(conversationId, userId, attachmentIds, uploaderType) {
  if (!Array.isArray(attachmentIds) || !attachmentIds.length) return [];
  const uniqueIds = [...new Set(attachmentIds.map(id => String(id || '').trim()).filter(Boolean))];
  if (uniqueIds.length > SUPPORT_CHAT_MAX_ATTACHMENTS) {
    throw fail(`单条消息最多附带 ${SUPPORT_CHAT_MAX_ATTACHMENTS} 张图片`, 400);
  }
  const results = [];
  for (const id of uniqueIds) {
    const row = sql('SELECT * FROM support_attachments WHERE id = :id').get({ id });
    if (!row || row.uploader_type !== uploaderType) {
      throw fail('附带的图片无效或已失效，请重新上传', 400);
    }
    if (uploaderType === 'user') {
      if (row.user_id !== userId) throw fail('无权使用该图片', 403);
      if (row.conversation_id && row.conversation_id !== conversationId) {
        throw fail('图片不属于当前对话，请重新上传', 400);
      }
      if (!row.conversation_id) {
        sql('UPDATE support_attachments SET conversation_id = :conversationId WHERE id = :id').run({ conversationId, id });
      }
    } else if (row.conversation_id !== conversationId) {
      throw fail('图片不属于当前对话，请重新上传', 400);
    }
    results.push({
      id: row.id,
      mimeType: row.mime_type,
      fileName: row.file_name || '',
      sizeBytes: Number(row.size_bytes) || 0,
    });
  }
  return results;
}

function buildValidatedContextCard(userId, cardInput) {
  if (!cardInput || typeof cardInput !== 'object') return null;
  const type = String(cardInput.cardType || cardInput.type || '').trim();
  if (type === 'generation') {
    const taskId = String(cardInput.taskId || '').trim().slice(0, 120);
    if (!taskId) return null;
    const row = sql('SELECT id, type, status, model_id, credit_cost_micro, created_at, doc_json FROM generations WHERE id = :id AND user_id = :userId').get({ id: taskId, userId });
    if (!row) throw fail('所选生成记录不存在或无权关联', 404);
    const doc = parseJson(row.doc_json, {});
    return {
      cardType: 'generation',
      taskId: row.id,
      generationType: row.type || '',
      status: row.status || '',
      modelId: row.model_id || doc.videoModelId || doc.modelId || '',
      modelName: String(cardInput.modelName || doc.modelName || row.model_id || '').slice(0, 80),
      creditCost: row.credit_cost_micro === null ? null : microToCredits(row.credit_cost_micro),
      errorSummary: String(doc.userError?.message || doc.error || '').slice(0, 200),
      createdAt: row.created_at,
    };
  }
  if (type === 'support_log') {
    const logId = String(cardInput.logId || '').trim().slice(0, 120);
    if (!logId) return null;
    const row = sql("SELECT id, details_json, created_at FROM system_events WHERE id = :id AND user_id = :userId AND category = 'client_log'").get({ id: logId, userId });
    if (!row) throw fail('诊断日志记录不存在', 404);
    const details = parseJson(row.details_json, {});
    return {
      cardType: 'support_log',
      logId: row.id,
      reference: String(details.reference || row.id.slice(0, 8).toUpperCase()),
      version: String(details.version || '').slice(0, 40),
      platform: String(details.platform || '').slice(0, 60),
      sizeBytes: Number(details.sizeBytes) || 0,
      createdAt: row.created_at,
    };
  }
  if (type === 'order') {
    const orderNo = String(cardInput.orderNo || '').trim().slice(0, 120);
    if (!orderNo) return null;
    const row = sql(`${UNIFIED_ORDERS_CTE}
                     SELECT out_trade_no, provider, status, total_amount_fen, credits_micro, paid_at, created_at
                     FROM unified_payment_orders
                     WHERE out_trade_no = :orderNo AND user_id = :userId
                     LIMIT 1`).get({ orderNo, userId });
    if (!row) throw fail('所选订单不存在或无权关联', 404);
    return {
      cardType: 'order',
      orderNo: row.out_trade_no,
      provider: row.provider,
      status: row.status,
      amount: (Number(row.total_amount_fen) || 0) / 100,
      credits: microToCredits(Number(row.credits_micro) || 0),
      paidAt: row.paid_at || null,
      createdAt: row.created_at,
    };
  }
  return null;
}

export function registerSupportAttachment({ userId, conversationId = '', uploaderType = 'user', uploaderId = null, objectKey, mimeType, fileName = '', sizeBytes, createdAt = nowIso() }) {
  return tx(() => {
    let targetConvId = String(conversationId || '').trim() || null;
    let ownerUserId = userId;
    if (targetConvId) {
      const conv = sql('SELECT * FROM support_conversations WHERE id = :id').get({ id: targetConvId });
      if (!conv) throw fail('客服会话不存在', 404);
      if (uploaderType === 'user' && conv.user_id !== userId) throw fail('无权上传到该会话', 403);
      ownerUserId = conv.user_id;
    } else if (uploaderType === 'admin') {
      throw fail('缺少会话标识', 400);
    }

    const id = randomUUID();
    const cleanName = String(fileName || '').replace(/[^\w.\-\u4e00-\u9fa5 ]+/g, '').trim().slice(0, 120);
    sql(`INSERT INTO support_attachments(
           id, conversation_id, user_id, uploader_type, uploader_id, object_key, mime_type, file_name, size_bytes, created_at
         ) VALUES(:id, :conversationId, :userId, :uploaderType, :uploaderId, :objectKey, :mimeType, :fileName, :sizeBytes, :createdAt)`).run({
      id,
      conversationId: targetConvId,
      userId: ownerUserId,
      uploaderType,
      uploaderId: uploaderId || (uploaderType === 'user' ? ownerUserId : null),
      objectKey,
      mimeType,
      fileName: cleanName,
      sizeBytes: Number(sizeBytes),
      createdAt,
    });
    return {
      id,
      conversationId: targetConvId,
      mimeType,
      fileName: cleanName,
      sizeBytes: Number(sizeBytes),
      url: `${uploaderType === 'admin' ? '/api/admin/support-chat/attachments' : '/api/support-chat/attachments'}/${encodeURIComponent(id)}`,
    };
  });
}

export function getSupportAttachment(attachmentId, { userId = null, isAdmin = false } = {}) {
  const row = sql('SELECT * FROM support_attachments WHERE id = :id').get({ id: attachmentId });
  if (!row) throw fail('图片不存在', 404);
  if (!isAdmin && row.user_id !== userId) throw fail('无权查看该图片', 403);
  return {
    id: row.id,
    conversationId: row.conversation_id || null,
    userId: row.user_id,
    objectKey: row.object_key,
    mimeType: row.mime_type,
    fileName: row.file_name,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at,
  };
}

function buildAdminConversationUrl(baseUrl, conversationId) {
  const origin = String(process.env.PUBLIC_SITE_URL || baseUrl || '').trim().replace(/\/+$/, '');
  if (!origin || !/^https?:\/\//i.test(origin)) return '';
  return `${origin}/guguadmin#/supportChat?id=${encodeURIComponent(conversationId)}`;
}

export function sendUserSupportMessage(userId, input = {}, { createdAt = nowIso(), client = null, baseUrl = '', notifyFeishu = true } = {}) {
  const body = normalizeBody(input.body ?? input.content ?? '');
  const normalizedClient = normalizeClient(client || input.client || {});
  const contextCard = buildValidatedContextCard(userId, input.contextCard);
  const requestedConvId = String(input.conversationId || '').trim();
  const forceNew = Boolean(input.createNew);

  const outcome = tx(() => {
    let conv = null;
    if (requestedConvId && !forceNew) {
      conv = sql('SELECT * FROM support_conversations WHERE id = :id AND user_id = :userId').get({ id: requestedConvId, userId });
      if (!conv) throw fail('对话不存在或无权发送', 404);
    } else {
      const openCount = sql("SELECT COUNT(*) AS count FROM support_conversations WHERE user_id = :userId AND status = 'open' AND last_message_seq > 0").get({ userId }).count;
      if (openCount >= SUPPORT_CHAT_MAX_OPEN_PER_USER) {
        throw fail('当前进行中的咨询较多，请先在已有对话中沟通或将已解决的对话标记为已解决', 429);
      }
      conv = createSupportConversationRow(userId, { createdAt, client: normalizedClient });
    }

    const wasResolved = conv.status === 'resolved';
    const attachments = resolveValidatedAttachments(conv.id, userId, input.attachmentIds, 'user');
    if (!body && !attachments.length && !contextCard) {
      throw fail('请输入消息内容或附带图片', 400);
    }

    const kind = contextCard?.cardType === 'support_log'
      ? 'support_log'
      : contextCard
        ? 'context_card'
        : (!body && attachments.length ? 'image' : 'text');
    const preview = previewForMessage({ body, attachments, kind, meta: contextCard || {} });
    const nextTitle = conv.title || titleForConversation({ explicitTitle: input.title, body, attachments, kind, meta: contextCard || {} });
    const userRow = sql('SELECT id, username, nickname, phone_number, admin_alias FROM users WHERE id = :id').get({ id: userId });
    const senderName = userRow?.nickname || userRow?.username || '用户';
    const id = randomUUID();

    const insertResult = sql(`INSERT INTO support_messages(
                                id, conversation_id, sender_type, sender_id, sender_name, kind, body, attachments_json, meta_json, created_at
                              ) VALUES(:id, :conversationId, 'user', :senderId, :senderName, :kind, :body, :attachmentsJson, :metaJson, :createdAt)`).run({
      id,
      conversationId: conv.id,
      senderId: userId,
      senderName,
      kind,
      body,
      attachmentsJson: JSON.stringify(attachments),
      metaJson: JSON.stringify(contextCard || {}),
      createdAt,
    });
    const seq = Number(insertResult.lastInsertRowid);
    const mergedClient = { ...parseJson(conv.last_client_json, {}), ...normalizedClient };

    const activeViewer = hasActiveAdminViewer(conv.id);
    const prevNotifiedMs = conv.last_feishu_notified_at ? Date.parse(conv.last_feishu_notified_at) : 0;
    const nowMs = Date.parse(createdAt);
    const shouldNotifyFeishu = Boolean(
      notifyFeishu
      && !activeViewer
      && (wasResolved || !prevNotifiedMs || (nowMs - prevNotifiedMs) >= SUPPORT_CHAT_FEISHU_COOLDOWN_MS)
    );

    sql(`UPDATE support_conversations
         SET title = :title,
             status = 'open',
             resolved_at = NULL,
             user_hidden_at = NULL,
             last_message_seq = :seq,
             last_message_sender = 'user',
             last_message_preview = :preview,
             last_message_at = :createdAt,
             admin_unread_count = admin_unread_count + 1,
             user_unread_count = 0,
             user_last_read_seq = MAX(user_last_read_seq, :seq),
             last_client_json = :clientJson,
             last_feishu_notified_at = CASE WHEN :markNotified = 1 THEN :createdAt ELSE last_feishu_notified_at END,
             updated_at = :createdAt
         WHERE id = :id`).run({
      id: conv.id,
      title: nextTitle,
      seq,
      preview,
      createdAt,
      clientJson: JSON.stringify(mergedClient),
      markNotified: shouldNotifyFeishu ? 1 : 0,
    });

    const msgRow = sql('SELECT * FROM support_messages WHERE seq = :seq').get({ seq });
    const convAdminRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conv.id });
    return {
      userRow,
      shouldNotifyFeishu,
      userMessage: mapMessageRow(msgRow, { isAdmin: false }),
      adminMessage: mapMessageRow(msgRow, { isAdmin: true }),
      userConversation: mapConversationForUser(convAdminRow),
      adminConversation: mapConversationForAdmin(convAdminRow),
      userUnread: getUserSupportUnread(userId),
      unreadSummary: getAdminSupportUnreadSummary(),
    };
  });

  publishToSupportUser(userId, 'message', {
    message: outcome.userMessage,
    conversation: outcome.userConversation,
    totalUnreadCount: outcome.userUnread.unreadCount,
  });
  publishToSupportAdmins('message', {
    conversation: outcome.adminConversation,
    message: outcome.adminMessage,
    unreadSummary: outcome.unreadSummary,
  });

  if (outcome.shouldNotifyFeishu) {
    dispatchSupportMessageNotification({
      user: {
        id: outcome.userRow?.id || userId,
        username: outcome.userRow?.username || '',
        nickname: outcome.userRow?.nickname || '',
        phoneNumber: outcome.userRow?.phone_number || '',
        adminAlias: outcome.userRow?.admin_alias || '',
      },
      conversation: outcome.adminConversation,
      message: outcome.adminMessage,
      adminUrl: buildAdminConversationUrl(baseUrl, outcome.adminConversation.id),
    });
  }

  return {
    message: outcome.userMessage,
    conversation: outcome.userConversation,
    totalUnreadCount: outcome.userUnread.unreadCount,
  };
}

export function updateUserSupportConversation(userId, conversationId, input = {}, { updatedAt = nowIso() } = {}) {
  const result = tx(() => {
    const conv = sql('SELECT * FROM support_conversations WHERE id = :id AND user_id = :userId').get({ id: conversationId, userId });
    if (!conv) throw fail('对话不存在', 404);

    if (input.hidden === true) {
      if (conv.status !== 'resolved') {
        throw fail('请先将对话标记为已解决，再从列表移除', 400);
      }
      sql('UPDATE support_conversations SET user_hidden_at = :updatedAt, user_unread_count = 0, updated_at = :updatedAt WHERE id = :id').run({
        id: conv.id, updatedAt,
      });
      return {
        hidden: true,
        conversationId: conv.id,
        userUnread: getUserSupportUnread(userId),
      };
    }

    const nextStatus = input.status === undefined ? conv.status : String(input.status || '').trim();
    if (!['open', 'resolved'].includes(nextStatus)) throw fail('会话状态无效', 400);
    const statusChanged = nextStatus !== conv.status;

    let systemMessageRow = null;
    let nextLastSeq = Number(conv.last_message_seq) || 0;
    if (statusChanged) {
      const notice = nextStatus === 'resolved'
        ? '你已将本次咨询标记为已解决，如需继续咨询直接发消息即可。'
        : '已重新开启本次咨询。';
      const id = randomUUID();
      const inserted = sql(`INSERT INTO support_messages(
                              id, conversation_id, sender_type, sender_id, sender_name, kind, body, attachments_json, meta_json, created_at
                            ) VALUES(:id, :conversationId, 'system', :senderId, '', 'system_notice', :body, '[]', :metaJson, :createdAt)`).run({
        id,
        conversationId: conv.id,
        senderId: userId,
        body: notice,
        metaJson: JSON.stringify({ status: nextStatus, by: 'user' }),
        createdAt: updatedAt,
      });
      nextLastSeq = Number(inserted.lastInsertRowid);
      systemMessageRow = sql('SELECT * FROM support_messages WHERE seq = :seq').get({ seq: nextLastSeq });
    }

    sql(`UPDATE support_conversations
         SET status = :status,
             resolved_at = CASE WHEN :status = 'resolved' THEN :updatedAt ELSE NULL END,
             admin_unread_count = CASE WHEN :status = 'resolved' THEN 0 ELSE admin_unread_count END,
             user_unread_count = 0,
             user_last_read_seq = MAX(user_last_read_seq, :lastSeq),
             last_message_seq = :lastSeq,
             updated_at = :updatedAt
         WHERE id = :id`).run({
      id: conv.id,
      status: nextStatus,
      lastSeq: nextLastSeq,
      updatedAt,
    });

    const afterRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conv.id });
    return {
      hidden: false,
      userConversation: mapConversationForUser(afterRow),
      adminConversation: mapConversationForAdmin(afterRow),
      userMessage: systemMessageRow ? mapMessageRow(systemMessageRow, { isAdmin: false }) : null,
      adminMessage: systemMessageRow ? mapMessageRow(systemMessageRow, { isAdmin: true }) : null,
      userUnread: getUserSupportUnread(userId),
      unreadSummary: getAdminSupportUnreadSummary(),
    };
  });

  if (result.hidden) {
    return { ok: true, hidden: true, conversationId: result.conversationId, totalUnreadCount: result.userUnread.unreadCount };
  }
  if (result.adminMessage) {
    publishToSupportAdmins('message', {
      conversation: result.adminConversation,
      message: result.adminMessage,
      unreadSummary: result.unreadSummary,
    });
    publishToSupportUser(userId, 'message', {
      conversation: result.userConversation,
      message: result.userMessage,
      totalUnreadCount: result.userUnread.unreadCount,
    });
  }
  return {
    conversation: result.userConversation,
    message: result.userMessage,
    totalUnreadCount: result.userUnread.unreadCount,
  };
}

export function markUserSupportRead(userId, lastReadSeq = null, { conversationId = '', updatedAt = nowIso() } = {}) {
  const result = tx(() => {
    const targetId = String(conversationId || '').trim();
    const conv = targetId
      ? sql('SELECT * FROM support_conversations WHERE id = :id AND user_id = :userId').get({ id: targetId, userId })
      : sql(`SELECT * FROM support_conversations WHERE user_id = :userId AND user_hidden_at IS NULL AND last_message_seq > 0
             ORDER BY COALESCE(last_message_at, updated_at) DESC, id ASC LIMIT 1`).get({ userId });
    if (!conv) return { conversation: null, unreadCount: 0, totalUnreadCount: 0, changed: false };

    const targetSeq = Math.min(
      Number(conv.last_message_seq) || 0,
      Math.max(Number(conv.user_last_read_seq) || 0, lastReadSeq ? Number(lastReadSeq) || 0 : Number(conv.last_message_seq) || 0)
    );
    const remaining = sql(`SELECT COUNT(*) AS count FROM support_messages
                           WHERE conversation_id = :id AND sender_type = 'admin' AND seq > :seq`).get({ id: conv.id, seq: targetSeq }).count;
    const changed = Number(conv.user_unread_count) !== remaining || Number(conv.user_last_read_seq) !== targetSeq;
    if (changed) {
      sql(`UPDATE support_conversations
           SET user_unread_count = :remaining, user_last_read_seq = :seq, updated_at = :updatedAt
           WHERE id = :id`).run({ id: conv.id, remaining, seq: targetSeq, updatedAt });
    }
    const after = sql('SELECT * FROM support_conversations WHERE id = :id').get({ id: conv.id });
    const total = getUserSupportUnread(userId).unreadCount;
    return {
      conversation: mapConversationForUser(after),
      unreadCount: remaining,
      totalUnreadCount: total,
      changed,
    };
  });

  if (result.changed && result.conversation) {
    publishToSupportUser(userId, 'read', {
      conversationId: result.conversation.id,
      userLastReadSeq: result.conversation.userLastReadSeq,
      unreadCount: result.unreadCount,
      totalUnreadCount: result.totalUnreadCount,
    });
    publishToSupportAdmins('read', {
      conversationId: result.conversation.id,
      actor: 'user',
      userLastReadSeq: result.conversation.userLastReadSeq,
    });
  }
  return {
    conversation: result.conversation,
    unreadCount: result.totalUnreadCount,
    conversationUnreadCount: result.unreadCount,
  };
}

export function getAdminSupportUnreadSummary() {
  const row = sql(`SELECT
                     SUM(CASE WHEN admin_unread_count > 0 THEN 1 ELSE 0 END) AS unread_conversations,
                     COALESCE(SUM(admin_unread_count), 0) AS unread_messages,
                     SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_conversations,
                     SUM(CASE WHEN status = 'open' AND (admin_unread_count > 0 OR last_message_sender = 'user') THEN 1 ELSE 0 END) AS waiting_conversations
                   FROM support_conversations
                   WHERE last_message_seq > 0`).get();
  return {
    unreadConversations: Number(row?.unread_conversations) || 0,
    unreadMessages: Number(row?.unread_messages) || 0,
    openConversations: Number(row?.open_conversations) || 0,
    waitingConversations: Number(row?.waiting_conversations) || 0,
  };
}

export function listAdminSupportConversations({ status = 'open', query = '', limit = 80 } = {}) {
  const where = ['c.last_message_seq > 0'];
  const params = { limit: Math.max(1, Math.min(200, Number(limit) || 80)) };
  const normalizedStatus = String(status || 'open').trim();
  if (normalizedStatus === 'waiting') {
    where.push("c.status = 'open' AND (c.admin_unread_count > 0 OR c.last_message_sender = 'user')");
  } else if (normalizedStatus === 'open' || normalizedStatus === 'resolved') {
    where.push('c.status = :status');
    params.status = normalizedStatus;
  }

  const text = String(query || '').trim();
  if (text) {
    const escaped = `%${text.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
    params.query = escaped;
    params.exact = text;
    where.push(`(
      u.username LIKE :query ESCAPE '\\'
      OR u.nickname LIKE :query ESCAPE '\\'
      OR u.phone_number LIKE :query ESCAPE '\\'
      OR u.admin_alias LIKE :query ESCAPE '\\'
      OR c.title LIKE :query ESCAPE '\\'
      OR c.last_message_preview LIKE :query ESCAPE '\\'
      OR c.user_id = :exact
      OR EXISTS (
        SELECT 1 FROM support_messages m
        WHERE m.conversation_id = c.id AND m.body LIKE :query ESCAPE '\\'
      )
    )`);
  }

  const sqlWhere = `WHERE ${where.join(' AND ')}`;
  const rows = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS}
                    FROM support_conversations c
                    LEFT JOIN users u ON u.id = c.user_id
                    ${sqlWhere}
                    ORDER BY
                      CASE WHEN c.admin_unread_count > 0 THEN 0 ELSE 1 END ASC,
                      CASE WHEN c.status = 'open' AND c.last_message_sender = 'user' THEN 0 ELSE 1 END ASC,
                      COALESCE(c.last_message_at, c.updated_at) DESC,
                      c.id ASC
                    LIMIT :limit`).all(params);

  return {
    items: rows.map(mapConversationForAdmin),
    summary: getAdminSupportUnreadSummary(),
  };
}

export function getAdminSupportConversation(conversationId) {
  const row = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS}
                   FROM support_conversations c
                   LEFT JOIN users u ON u.id = c.user_id
                   WHERE c.id = :id`).get({ id: conversationId });
  if (!row) throw fail('客服会话不存在', 404);
  return mapConversationForAdmin(row);
}

export function getAdminSupportMessages(conversationId, { afterSeq = 0, beforeSeq = 0, limit = 80 } = {}) {
  const conversation = getAdminSupportConversation(conversationId);
  const page = queryMessages(conversationId, { afterSeq, beforeSeq, limit, isAdmin: true });
  return {
    conversation,
    items: page.items,
    hasMore: page.hasMore,
  };
}

export function getAdminSupportContext(conversationId) {
  const conversation = getAdminSupportConversation(conversationId);
  const userId = conversation.userId;
  const userRow = sql('SELECT * FROM users WHERE id = :id').get({ id: userId });
  if (!userRow) throw fail('对应用户不存在', 404);

  const recentGenerations = sql(`SELECT id, type, status, model_id, credit_cost_micro, credit_status, created_at, updated_at, doc_json
                                 FROM generations
                                 WHERE user_id = :userId
                                 ORDER BY created_at DESC, id ASC
                                 LIMIT 8`).all({ userId }).map(row => {
    const doc = parseJson(row.doc_json, {});
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      modelId: row.model_id || doc.videoModelId || doc.modelId || '',
      creditCost: row.credit_cost_micro === null ? null : microToCredits(row.credit_cost_micro),
      creditStatus: row.credit_status || '',
      error: String(doc.userError?.message || doc.error || '').slice(0, 240),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const recentOrders = sql(`${UNIFIED_ORDERS_CTE}
                            SELECT out_trade_no, provider, status, subject, total_amount_fen, refunded_amount_fen, credits_micro, paid_at, created_at
                            FROM unified_payment_orders
                            WHERE user_id = :userId
                            ORDER BY COALESCE(paid_at, created_at) DESC, out_trade_no ASC
                            LIMIT 5`).all({ userId }).map(row => ({
    orderNo: row.out_trade_no,
    provider: row.provider,
    status: row.status,
    subject: row.subject || '',
    amount: (Number(row.total_amount_fen) || 0) / 100,
    refundedAmount: (Number(row.refunded_amount_fen) || 0) / 100,
    credits: microToCredits(Number(row.credits_micro) || 0),
    paidAt: row.paid_at,
    createdAt: row.created_at,
  }));

  const recentLogs = sql(`SELECT id, message, details_json, created_at
                          FROM system_events
                          WHERE user_id = :userId AND category = 'client_log'
                          ORDER BY created_at DESC, id ASC
                          LIMIT 3`).all({ userId }).map(row => {
    const details = parseJson(row.details_json, {});
    return {
      id: row.id,
      reference: String(details.reference || row.id.slice(0, 8).toUpperCase()),
      version: String(details.version || ''),
      platform: String(details.platform || ''),
      note: String(details.note || ''),
      sizeBytes: Number(details.sizeBytes) || 0,
      createdAt: row.created_at,
    };
  });

  return {
    conversation,
    user: {
      id: userRow.id,
      username: userRow.username,
      nickname: userRow.nickname || '',
      phoneNumber: userRow.phone_number || '',
      adminAlias: userRow.admin_alias || '',
      adminNote: userRow.admin_note || '',
      role: userRow.role,
      status: userRow.status,
      credits: microToCredits(userRow.credit_balance_micro),
      heldCredits: microToCredits(userRow.credit_held_micro),
      availableCredits: microToCredits(Math.max(0, userRow.credit_balance_micro - userRow.credit_held_micro)),
      lastActiveAt: userRow.last_active_at || null,
      createdAt: userRow.created_at,
    },
    recentGenerations,
    recentOrders,
    recentLogs,
  };
}

export function sendAdminSupportMessage(conversationId, adminUser, input = {}, { createdAt = nowIso() } = {}) {
  const body = normalizeBody(input.body ?? input.content ?? '');
  const outcome = tx(() => {
    const conv = sql('SELECT * FROM support_conversations WHERE id = :id').get({ id: conversationId });
    if (!conv) throw fail('客服会话不存在', 404);
    const attachments = resolveValidatedAttachments(conv.id, conv.user_id, input.attachmentIds, 'admin');
    if (!body && !attachments.length) {
      throw fail('请输入回复内容或附带图片', 400);
    }
    const kind = !body && attachments.length ? 'image' : 'text';
    const preview = previewForMessage({ body, attachments, kind });
    const senderName = String(adminUser?.nickname || adminUser?.username || '客服').slice(0, 40);
    const id = randomUUID();
    const insertResult = sql(`INSERT INTO support_messages(
                                id, conversation_id, sender_type, sender_id, sender_name, kind, body, attachments_json, meta_json, created_at
                              ) VALUES(:id, :conversationId, 'admin', :senderId, :senderName, :kind, :body, :attachmentsJson, '{}', :createdAt)`).run({
      id,
      conversationId: conv.id,
      senderId: adminUser?.id || null,
      senderName,
      kind,
      body,
      attachmentsJson: JSON.stringify(attachments),
      createdAt,
    });
    const seq = Number(insertResult.lastInsertRowid);
    sql(`UPDATE support_conversations
         SET status = 'open',
             resolved_at = NULL,
             user_hidden_at = NULL,
             assigned_admin_id = COALESCE(assigned_admin_id, :adminId),
             last_message_seq = :seq,
             last_message_sender = 'admin',
             last_message_preview = :preview,
             last_message_at = :createdAt,
             user_unread_count = user_unread_count + 1,
             admin_unread_count = 0,
             admin_last_read_seq = MAX(admin_last_read_seq, :seq),
             updated_at = :createdAt
         WHERE id = :id`).run({
      id: conv.id,
      adminId: adminUser?.id || null,
      seq,
      preview,
      createdAt,
    });

    const msgRow = sql('SELECT * FROM support_messages WHERE seq = :seq').get({ seq });
    const convAdminRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conv.id });
    return {
      userId: conv.user_id,
      userMessage: mapMessageRow(msgRow, { isAdmin: false }),
      adminMessage: mapMessageRow(msgRow, { isAdmin: true }),
      userConversation: mapConversationForUser(convAdminRow),
      adminConversation: mapConversationForAdmin(convAdminRow),
      userUnread: getUserSupportUnread(conv.user_id),
      unreadSummary: getAdminSupportUnreadSummary(),
    };
  });

  publishToSupportUser(outcome.userId, 'message', {
    message: outcome.userMessage,
    conversation: outcome.userConversation,
    totalUnreadCount: outcome.userUnread.unreadCount,
  });
  publishToSupportAdmins('message', {
    conversation: outcome.adminConversation,
    message: outcome.adminMessage,
    unreadSummary: outcome.unreadSummary,
  });

  return {
    message: outcome.adminMessage,
    conversation: outcome.adminConversation,
    unreadSummary: outcome.unreadSummary,
  };
}

export function markAdminSupportRead(conversationId, lastReadSeq = null, { updatedAt = nowIso() } = {}) {
  const result = tx(() => {
    const conv = sql('SELECT * FROM support_conversations WHERE id = :id').get({ id: conversationId });
    if (!conv) throw fail('客服会话不存在', 404);
    const targetSeq = Math.min(
      Number(conv.last_message_seq) || 0,
      Math.max(Number(conv.admin_last_read_seq) || 0, lastReadSeq ? Number(lastReadSeq) || 0 : Number(conv.last_message_seq) || 0)
    );
    const remaining = sql(`SELECT COUNT(*) AS count FROM support_messages
                           WHERE conversation_id = :id AND sender_type = 'user' AND seq > :seq`).get({ id: conv.id, seq: targetSeq }).count;
    const changed = Number(conv.admin_unread_count) !== remaining || Number(conv.admin_last_read_seq) !== targetSeq;
    if (changed) {
      sql(`UPDATE support_conversations
           SET admin_unread_count = :remaining, admin_last_read_seq = :seq, updated_at = :updatedAt
           WHERE id = :id`).run({ id: conv.id, remaining, seq: targetSeq, updatedAt });
    }
    const convAdminRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conv.id });
    return {
      userId: conv.user_id,
      conversation: mapConversationForAdmin(convAdminRow),
      unreadSummary: getAdminSupportUnreadSummary(),
      changed,
    };
  });

  if (result.changed) {
    publishToSupportAdmins('read', {
      conversationId,
      actor: 'admin',
      adminLastReadSeq: result.conversation.adminLastReadSeq,
      unreadSummary: result.unreadSummary,
    });
    publishToSupportUser(result.userId, 'read', {
      conversationId,
      actor: 'admin',
      adminLastReadSeq: result.conversation.adminLastReadSeq,
    });
  }

  return {
    conversation: result.conversation,
    unreadSummary: result.unreadSummary,
  };
}

export function updateAdminSupportConversation(conversationId, input = {}, { actorUserId = null, actorName = '客服', updatedAt = nowIso() } = {}) {
  const result = tx(() => {
    const beforeRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conversationId });
    if (!beforeRow) throw fail('客服会话不存在', 404);
    const before = mapConversationForAdmin(beforeRow);

    const nextStatus = input.status === undefined ? before.status : String(input.status || '').trim();
    if (!['open', 'resolved'].includes(nextStatus)) throw fail('会话状态无效', 400);
    const statusChanged = nextStatus !== before.status;

    let systemMessageRow = null;
    let nextLastSeq = Number(beforeRow.last_message_seq) || 0;
    if (statusChanged) {
      const notice = nextStatus === 'resolved' ? '本次咨询已标记为已解决，如需继续咨询直接发消息即可。' : '对话已重新开启。';
      const id = randomUUID();
      const inserted = sql(`INSERT INTO support_messages(
                              id, conversation_id, sender_type, sender_id, sender_name, kind, body, attachments_json, meta_json, created_at
                            ) VALUES(:id, :conversationId, 'system', :senderId, :senderName, 'system_notice', :body, '[]', :metaJson, :createdAt)`).run({
        id,
        conversationId,
        senderId: actorUserId,
        senderName: actorName,
        body: notice,
        metaJson: JSON.stringify({ status: nextStatus, by: 'admin' }),
        createdAt: updatedAt,
      });
      nextLastSeq = Number(inserted.lastInsertRowid);
      systemMessageRow = sql('SELECT * FROM support_messages WHERE seq = :seq').get({ seq: nextLastSeq });
    }

    sql(`UPDATE support_conversations
         SET status = :status,
             resolved_at = CASE WHEN :status = 'resolved' THEN :updatedAt ELSE NULL END,
             assigned_admin_id = COALESCE(:assignedAdminId, assigned_admin_id),
             admin_unread_count = CASE WHEN :status = 'resolved' THEN 0 ELSE admin_unread_count END,
             admin_last_read_seq = CASE WHEN :status = 'resolved' THEN MAX(admin_last_read_seq, :lastSeq) ELSE admin_last_read_seq END,
             last_message_seq = :lastSeq,
             updated_at = :updatedAt
         WHERE id = :id`).run({
      id: conversationId,
      status: nextStatus,
      assignedAdminId: input.assignedAdminId ?? actorUserId ?? null,
      lastSeq: nextLastSeq,
      updatedAt,
    });

    const afterRow = sql(`SELECT ${ADMIN_CONVERSATION_COLUMNS} FROM support_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :id`).get({ id: conversationId });
    return {
      before,
      after: mapConversationForAdmin(afterRow),
      userConversation: mapConversationForUser(afterRow),
      userMessage: systemMessageRow ? mapMessageRow(systemMessageRow, { isAdmin: false }) : null,
      adminMessage: systemMessageRow ? mapMessageRow(systemMessageRow, { isAdmin: true }) : null,
      userUnread: getUserSupportUnread(beforeRow.user_id),
      unreadSummary: getAdminSupportUnreadSummary(),
    };
  });

  if (result.adminMessage) {
    publishToSupportAdmins('message', {
      conversation: result.after,
      message: result.adminMessage,
      unreadSummary: result.unreadSummary,
    });
    publishToSupportUser(result.after.userId, 'message', {
      conversation: result.userConversation,
      message: result.userMessage,
      totalUnreadCount: result.userUnread.unreadCount,
    });
  } else {
    publishToSupportAdmins('conversation', {
      conversation: result.after,
      unreadSummary: result.unreadSummary,
    });
  }

  return result;
}
