// 在线客服 SSE 实时事件中心（单机内存广播 + 心跳保活）。
import { randomUUID } from 'node:crypto';

const HEARTBEAT_MS = 25_000;
const MAX_STREAMS_PER_USER = 6;
const MAX_ADMIN_STREAMS = 24;

const userStreams = new Map(); // userId -> Set<entry>
const adminStreams = new Map(); // streamId -> entry

function writeSse(res, event, data) {
  if (!res || res.writableEnded || res.destroyed) return false;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function writeHeartbeat(res) {
  if (!res || res.writableEnded || res.destroyed) return false;
  try {
    res.write(': ping\n\n');
    return true;
  } catch {
    return false;
  }
}

function beginSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
}

export function attachUserSupportStream(req, res, userId, initialPayload = {}) {
  beginSse(res);
  const key = String(userId || '');
  let set = userStreams.get(key);
  if (!set) {
    set = new Set();
    userStreams.set(key, set);
  }
  while (set.size >= MAX_STREAMS_PER_USER) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    oldest.close();
  }
  const entry = {
    id: randomUUID(),
    userId: key,
    res,
    timer: null,
    close() {
      if (entry.timer) { clearInterval(entry.timer); entry.timer = null; }
      const bucket = userStreams.get(key);
      if (bucket) {
        bucket.delete(entry);
        if (!bucket.size) userStreams.delete(key);
      }
      if (!res.writableEnded && !res.destroyed) {
        try { res.end(); } catch {}
      }
    },
  };
  set.add(entry);
  entry.timer = setInterval(() => {
    if (!writeHeartbeat(res)) entry.close();
  }, HEARTBEAT_MS);
  entry.timer.unref?.();
  req.on('close', entry.close);
  res.on('close', entry.close);
  res.on('error', entry.close);
  writeSse(res, 'connected', { ok: true, ...initialPayload });
  return entry;
}

export function attachAdminSupportStream(req, res, { adminId, conversationId = '' } = {}, initialPayload = {}) {
  beginSse(res);
  while (adminStreams.size >= MAX_ADMIN_STREAMS) {
    const oldest = adminStreams.values().next().value;
    if (!oldest) break;
    oldest.close();
  }
  const id = randomUUID();
  const entry = {
    id,
    adminId: String(adminId || ''),
    activeConversationId: String(conversationId || ''),
    res,
    timer: null,
    close() {
      if (entry.timer) { clearInterval(entry.timer); entry.timer = null; }
      adminStreams.delete(id);
      if (!res.writableEnded && !res.destroyed) {
        try { res.end(); } catch {}
      }
    },
  };
  adminStreams.set(id, entry);
  entry.timer = setInterval(() => {
    if (!writeHeartbeat(res)) entry.close();
  }, HEARTBEAT_MS);
  entry.timer.unref?.();
  req.on('close', entry.close);
  res.on('close', entry.close);
  res.on('error', entry.close);
  writeSse(res, 'connected', { ok: true, streamId: id, ...initialPayload });
  return entry;
}

export function updateAdminStreamFocus(adminId, conversationId = '') {
  const targetAdmin = String(adminId || '');
  for (const entry of adminStreams.values()) {
    if (!targetAdmin || entry.adminId === targetAdmin) {
      entry.activeConversationId = String(conversationId || '');
    }
  }
}

export function hasActiveAdminViewer(conversationId) {
  const target = String(conversationId || '');
  if (!target) return false;
  for (const entry of adminStreams.values()) {
    if (entry.activeConversationId === target && !entry.res.writableEnded && !entry.res.destroyed) {
      return true;
    }
  }
  return false;
}

export function publishToSupportUser(userId, event, payload) {
  const set = userStreams.get(String(userId || ''));
  if (!set?.size) return 0;
  let delivered = 0;
  for (const entry of [...set]) {
    if (writeSse(entry.res, event, payload)) delivered += 1;
    else entry.close();
  }
  return delivered;
}

export function publishToSupportAdmins(event, payload) {
  if (!adminStreams.size) return 0;
  let delivered = 0;
  for (const entry of [...adminStreams.values()]) {
    if (writeSse(entry.res, event, payload)) delivered += 1;
    else entry.close();
  }
  return delivered;
}

export function closeAllSupportStreams() {
  for (const set of [...userStreams.values()]) {
    for (const entry of [...set]) entry.close();
  }
  for (const entry of [...adminStreams.values()]) entry.close();
}

export function supportStreamStats() {
  let userCount = 0;
  for (const set of userStreams.values()) userCount += set.size;
  return { userStreams: userCount, adminStreams: adminStreams.size };
}
