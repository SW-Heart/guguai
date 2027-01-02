// 用户端在线客服路由（仅已登录用户可用，支持多会话与软隐藏历史）。
import {
  getSupportAttachment,
  getUserSupportConversation,
  getUserSupportUnread,
  listUserSupportConversations,
  listUserSupportRecentContexts,
  markUserSupportRead,
  registerSupportAttachment,
  sendUserSupportMessage,
  updateUserSupportConversation,
} from '../../lib/support-chat.mjs';
import {
  detectSupportImageType,
  putSupportAttachmentObject,
  sendSupportAttachmentResponse,
  SUPPORT_CHAT_MAX_IMAGE_BYTES,
  supportChatObjectKey,
} from '../../lib/support-chat-media.mjs';
import { attachUserSupportStream } from '../../lib/support-chat-hub.mjs';

const MESSAGE_WINDOW_MS = 60_000;
const MESSAGE_LIMIT_PER_WINDOW = 20;
const ATTACHMENT_WINDOW_MS = 10 * 60_000;
const ATTACHMENT_LIMIT_PER_WINDOW = 15;

function createWindowLimiter(windowMs, maxCount) {
  const buckets = new Map();
  return function allow(key, now = Date.now()) {
    const id = String(key || '');
    const list = (buckets.get(id) || []).filter(ts => now - ts < windowMs);
    if (list.length >= maxCount) {
      buckets.set(id, list);
      return false;
    }
    list.push(now);
    buckets.set(id, list);
    if (buckets.size > 5000) {
      for (const [k, timestamps] of buckets) {
        if (!timestamps.length || now - timestamps[timestamps.length - 1] >= windowMs) buckets.delete(k);
      }
    }
    return true;
  };
}

function requestBaseUrl(req) {
  const configured = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = String(req.headers.host || '').trim();
  if (!host) return '';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  return `${proto}://${host}`;
}

export function createSupportChatRouteHandler({ bodyJson, bodyBuffer, sendJson, requireUser } = {}) {
  const allowMessage = createWindowLimiter(MESSAGE_WINDOW_MS, MESSAGE_LIMIT_PER_WINDOW);
  const allowAttachment = createWindowLimiter(ATTACHMENT_WINDOW_MS, ATTACHMENT_LIMIT_PER_WINDOW);

  return async function handleSupportChatRoute(req, res, url) {
    if (!url.pathname.startsWith('/api/support-chat')) return false;

    const user = requireUser(req, res);
    if (!user) return true;

    if (url.pathname === '/api/support-chat/unread' && req.method === 'GET') {
      sendJson(res, 200, getUserSupportUnread(user.id));
      return true;
    }

    if (url.pathname === '/api/support-chat/conversations' && req.method === 'GET') {
      sendJson(res, 200, listUserSupportConversations(user.id, {
        limit: url.searchParams.get('limit'),
      }));
      return true;
    }

    const userConvMatch = url.pathname.match(/^\/api\/support-chat\/conversations\/([\w-]+)$/);
    if (userConvMatch && req.method === 'PATCH') {
      const input = await bodyJson(req, 16_000);
      sendJson(res, 200, updateUserSupportConversation(user.id, userConvMatch[1], {
        status: input?.status,
        hidden: input?.hidden,
      }));
      return true;
    }

    if (url.pathname === '/api/support-chat/conversation' && req.method === 'GET') {
      sendJson(res, 200, getUserSupportConversation(user.id, {
        conversationId: url.searchParams.get('conversationId') || '',
        afterSeq: url.searchParams.get('afterSeq'),
        beforeSeq: url.searchParams.get('beforeSeq'),
        limit: url.searchParams.get('limit'),
      }));
      return true;
    }

    if (url.pathname === '/api/support-chat/recent-contexts' && req.method === 'GET') {
      sendJson(res, 200, listUserSupportRecentContexts(user.id));
      return true;
    }

    if (url.pathname === '/api/support-chat/messages' && req.method === 'POST') {
      if (!allowMessage(user.id)) {
        sendJson(res, 429, { error: '发送消息太频繁，请稍后再试' });
        return true;
      }
      const input = await bodyJson(req, 64_000);
      const result = sendUserSupportMessage(user.id, input, {
        client: input?.client,
        baseUrl: requestBaseUrl(req),
      });
      sendJson(res, 201, result);
      return true;
    }

    if (url.pathname === '/api/support-chat/read' && req.method === 'POST') {
      const input = await bodyJson(req, 16_000);
      sendJson(res, 200, markUserSupportRead(user.id, input?.lastReadSeq, {
        conversationId: input?.conversationId || '',
      }));
      return true;
    }

    if (url.pathname === '/api/support-chat/attachments' && req.method === 'POST') {
      if (!allowAttachment(user.id)) {
        sendJson(res, 429, { error: '上传图片过于频繁，请稍后再试' });
        return true;
      }
      const buffer = await bodyBuffer(req, SUPPORT_CHAT_MAX_IMAGE_BYTES);
      const detected = detectSupportImageType(buffer);
      if (!detected) {
        sendJson(res, 400, { error: '仅支持上传 PNG、JPG、WebP 或 GIF 图片' });
        return true;
      }
      const rawName = String(url.searchParams.get('fileName') || '').trim();
      const conversationId = String(url.searchParams.get('conversationId') || '').trim();
      const objectKey = supportChatObjectKey(user.id, detected.ext);
      await putSupportAttachmentObject(objectKey, buffer, detected.mimeType);
      const attachment = registerSupportAttachment({
        userId: user.id,
        conversationId,
        uploaderType: 'user',
        uploaderId: user.id,
        objectKey,
        mimeType: detected.mimeType,
        fileName: rawName || `screenshot.${detected.ext}`,
        sizeBytes: buffer.length,
      });
      sendJson(res, 201, { attachment });
      return true;
    }

    const attachmentMatch = url.pathname.match(/^\/api\/support-chat\/attachments\/([\w-]+)$/);
    if (attachmentMatch && req.method === 'GET') {
      const attachment = getSupportAttachment(attachmentMatch[1], { userId: user.id, isAdmin: false });
      await sendSupportAttachmentResponse(res, attachment);
      return true;
    }

    if (url.pathname === '/api/support-chat/stream' && req.method === 'GET') {
      const unread = getUserSupportUnread(user.id);
      attachUserSupportStream(req, res, user.id, unread);
      return true;
    }

    return false;
  };
}
