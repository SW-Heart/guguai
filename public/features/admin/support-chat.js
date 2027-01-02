// 管理后台 · 在线客服三栏工作台模块。
const TIME_GAP_MS = 5 * 60_000;
const MAX_STAGED_IMAGES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function formatRelative(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${d.getMonth() + 1}/${d.getDate()} ${d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function formatDivider(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function statusPill(pill, status) {
  const key = String(status || '').toLowerCase();
  const map = {
    completed: ['已完成', 'ok'],
    failed: ['失败', 'danger'],
    running: ['生成中', 'info'],
    queued: ['排队中', 'warn'],
    paid: ['已支付', 'ok'],
    pending: ['待支付', 'warn'],
    pending_payment: ['待支付', 'warn'],
    refunded: ['已退款', 'muted'],
    refunding: ['退款中', 'warn'],
    partially_refunded: ['部分退款', 'warn'],
    closed: ['已关闭', 'muted'],
  };
  const [label, kind] = map[key] || [status || '未知', 'muted'];
  return pill(label, kind);
}

function providerLabel(provider) {
  return ({ alipay: '支付宝', wechat: '微信支付' })[provider] || provider || '';
}

function displayName(conv, esc) {
  const primary = conv.adminAlias || conv.nickname || conv.username || conv.phoneNumber || conv.userId || '未知用户';
  const secondary = conv.phoneNumber && conv.phoneNumber !== primary ? ` · ${conv.phoneNumber}` : '';
  return `${esc(primary)}${secondary ? `<span class="muted">${esc(secondary)}</span>` : ''}`;
}

function plainDisplayName(conv) {
  return conv.adminAlias || conv.nickname || conv.username || conv.phoneNumber || conv.userId || '未知用户';
}

export function createAdminSupportChat({
  api,
  esc,
  toast,
  toastError,
  pageHead,
  pill,
  icon,
  date,
  money,
  copyText,
  showCreditAdjustment,
  jumpToTaskLog,
  onUnreadSummary = () => {},
}) {
  let root = null;
  let active = false;
  let statusFilter = 'waiting';
  let searchQuery = '';
  let conversations = [];
  let selectedId = '';
  let messages = [];
  let hasMore = false;
  let loadingMore = false;
  let contextData = null;
  let quickReplies = [];
  let stagedImages = [];
  let sending = false;
  let isComposing = false;
  let unreadSummary = { unreadConversations: 0, unreadMessages: 0, openConversations: 0, waitingConversations: 0 };
  let searchTimer = 0;

  const $ = (sel, scope = root) => scope?.querySelector(sel) || null;
  const $$ = (sel, scope = root) => [...(scope?.querySelectorAll(sel) || [])];

  function selectedConv() {
    return conversations.find(item => item.id === selectedId) || null;
  }

  function lastSeq() {
    return messages.reduce((max, item) => (Number(item.seq) > max ? Number(item.seq) : max), 0);
  }

  function firstSeq() {
    return messages.length ? Number(messages[0].seq) || 0 : 0;
  }

  async function reportFocus(conversationId = '') {
    try {
      await api('/api/admin/support-chat/focus', {
        method: 'POST',
        body: JSON.stringify({ conversationId }),
      });
    } catch {}
  }

  function renderTabs() {
    const waitingCount = unreadSummary.waitingConversations || 0;
    const badge = $('#supportTabWaitingCount');
    if (badge) {
      badge.hidden = !waitingCount;
      badge.textContent = waitingCount > 99 ? '99+' : String(waitingCount);
    }
    $$('[data-support-tab]').forEach(btn => {
      const isCurrent = btn.dataset.supportTab === statusFilter;
      btn.classList.toggle('is-active', isCurrent);
      btn.setAttribute('aria-selected', String(isCurrent));
    });
  }

  function renderQueue() {
    const list = $('#supportQueueList');
    if (!list) return;
    renderTabs();
    if (!conversations.length) {
      const emptyCopy = searchQuery
        ? '没有找到匹配的会话'
        : statusFilter === 'waiting'
          ? '目前没有待回复的用户消息'
          : statusFilter === 'resolved'
            ? '暂无已解决的历史对话'
            : '还没有用户发起过在线客服对话';
      list.innerHTML = `<div class="support-thread-empty"><p>${esc(emptyCopy)}</p></div>`;
      return;
    }
    list.innerHTML = conversations.map(conv => {
      const isSelected = conv.id === selectedId;
      const waiting = conv.status === 'open' && (conv.unreadCount > 0 || conv.lastMessageSender === 'user');
      const statusHtml = conv.status === 'resolved'
        ? '<span class="support-conv-status is-resolved">已解决</span>'
        : waiting
          ? '<span class="support-conv-status is-waiting">待回复</span>'
          : '<span class="support-conv-status">跟进中</span>';
      const initial = Array.from(plainDisplayName(conv).trim())[0]?.toUpperCase() || 'U';
      return `
        <button type="button" class="support-conv-item${isSelected ? ' is-selected' : ''}" data-select-conv="${esc(conv.id)}">
          <span class="support-conv-avatar" aria-hidden="true">${esc(initial)}</span>
          <span class="support-conv-main">
            <span class="support-conv-top">
              <span class="support-conv-name">${displayName(conv, esc)}</span>
              <span class="support-conv-time">${esc(formatRelative(conv.lastMessageAt || conv.updatedAt))}</span>
            </span>
            <span class="support-conv-bottom">
              <span class="support-conv-preview">${esc(conv.lastMessagePreview || '暂无消息')}</span>
              <span class="support-conv-badges">
                ${conv.unreadCount > 0 ? `<span class="support-conv-unread">${conv.unreadCount > 99 ? '99+' : conv.unreadCount}</span>` : ''}
                ${statusHtml}
              </span>
            </span>
          </span>
        </button>`;
    }).join('');
  }

  function renderCardHtml(meta = {}) {
    if (!meta?.cardType) return '';
    if (meta.cardType === 'generation') {
      return `
        <div class="support-admin-card">
          <div class="support-admin-card-head">
            <span>关联生成任务 · ${esc(meta.modelName || meta.modelId || '创作任务')}</span>
            ${statusPill(pill, meta.status)}
          </div>
          <div class="muted">任务 ID：<code>${esc(meta.taskId || '')}</code>${meta.creditCost !== null && meta.creditCost !== undefined ? ` · ${esc(String(meta.creditCost))} 积分` : ''}</div>
          ${meta.errorSummary ? `<div class="danger-text">${esc(meta.errorSummary)}</div>` : ''}
          <div class="support-admin-card-actions">
            <button type="button" class="support-admin-card-link" data-copy="${esc(meta.taskId || '')}" data-copy-label="任务 ID">复制任务 ID</button>
            <button type="button" class="support-admin-card-link" data-open-task-log="${esc(meta.taskId || '')}">在日志中心查看</button>
          </div>
        </div>`;
    }
    if (meta.cardType === 'order') {
      return `
        <div class="support-admin-card">
          <div class="support-admin-card-head">
            <span>关联充值订单 · ¥${Number(meta.amount || 0).toFixed(2)}（${esc(providerLabel(meta.provider))}）</span>
            ${statusPill(pill, meta.status)}
          </div>
          <div class="muted">订单号：<code>${esc(meta.orderNo || '')}</code> · ${esc(String(meta.credits || 0))} 积分</div>
          <div class="support-admin-card-actions">
            <button type="button" class="support-admin-card-link" data-copy="${esc(meta.orderNo || '')}" data-copy-label="订单号">复制订单号</button>
          </div>
        </div>`;
    }
    if (meta.cardType === 'support_log') {
      return `
        <div class="support-admin-card">
          <div class="support-admin-card-head">
            <span>客户端诊断日志 · ${esc(meta.reference || '')}</span>
            ${pill('日志包', 'info')}
          </div>
          <div class="muted">${esc([meta.platform, meta.version ? `v${meta.version}` : '', meta.sizeBytes ? `${Math.max(1, Math.round(meta.sizeBytes / 1024))} KB` : ''].filter(Boolean).join(' · '))}</div>
          <div class="support-admin-card-actions">
            <a class="support-admin-card-link" href="/api/admin/logs/client/${encodeURIComponent(meta.logId || '')}/download" target="_blank" rel="noopener">下载诊断日志</a>
          </div>
        </div>`;
    }
    return '';
  }

  function renderThread({ preserveScroll = false, stickBottom = false } = {}) {
    const head = $('#supportThreadHead');
    const body = $('#supportThreadMessages');
    const composerWrap = $('#supportComposerWrap');
    const conv = selectedConv();

    if (!conv) {
      if (head) head.innerHTML = '<div class="support-thread-user"><b>在线客服对话</b><small>从左侧选择一位用户开始回复</small></div>';
      if (body) body.innerHTML = '<div class="support-thread-empty"><p>选择左侧会话即可查看历史消息并回复</p></div>';
      if (composerWrap) composerWrap.classList.add('hidden');
      return;
    }

    if (composerWrap) composerWrap.classList.remove('hidden');
    const client = conv.lastClient || {};
    const clientInfo = client.platform ? `${client.platform}${client.appVersion ? ` v${client.appVersion}` : ''}` : '网页端';
    if (head) {
      const topicPart = conv.title ? `主题：${conv.title} · ` : '';
      head.innerHTML = `
        <div class="support-thread-user">
          <b>${displayName(conv, esc)}</b>
          <small>${esc(topicPart)}来源：${esc(clientInfo)}${client.route ? ` · 页面：${esc(client.route)}` : ''}</small>
        </div>
        <div class="support-thread-actions">
          ${conv.status === 'resolved'
            ? `<button type="button" class="btn btn-sm" data-set-status="open">重新开启</button>`
            : `<button type="button" class="btn btn-sm btn-primary" data-set-status="resolved">标记已解决</button>`}
        </div>`;
    }

    if (!body) return;
    const prevHeight = body.scrollHeight;
    const prevTop = body.scrollTop;
    const nearBottom = stickBottom || (body.scrollHeight - body.scrollTop - body.clientHeight < 80);

    const parts = [];
    if (hasMore) {
      parts.push(`<button type="button" class="btn btn-sm btn-ghost" style="align-self:center" id="supportAdminLoadMore" ${loadingMore ? 'disabled' : ''}>${loadingMore ? '加载中…' : '加载更早消息'}</button>`);
    }

    let lastTimeMs = 0;
    const lastAdminSeq = [...messages].reverse().find(m => m.senderType === 'admin')?.seq || 0;
    const userReadSeq = Number(conv.userLastReadSeq) || 0;

    for (const msg of messages) {
      const ms = Date.parse(msg.createdAt || '') || 0;
      if (ms && (!lastTimeMs || ms - lastTimeMs > TIME_GAP_MS)) {
        parts.push(`<div class="support-admin-time">${esc(formatDivider(msg.createdAt))}</div>`);
      }
      if (ms) lastTimeMs = ms;

      if (msg.senderType === 'system') {
        parts.push(`<div class="support-admin-system">${esc(msg.body)}</div>`);
        continue;
      }

      const isAdmin = msg.senderType === 'admin';
      const cardHtml = renderCardHtml(msg.meta);
      const imagesHtml = Array.isArray(msg.attachments) && msg.attachments.length
        ? `<div class="support-admin-msg-images">${msg.attachments.map(att => `<button type="button" class="support-admin-img-btn" data-admin-preview-img="${esc(att.url)}"><img src="${esc(att.url)}" alt="${esc(att.fileName || '图片')}" loading="lazy"></button>`).join('')}</div>`
        : '';
      const imageOnly = !msg.body && !cardHtml && Boolean(imagesHtml);
      const readHint = isAdmin && msg.seq === lastAdminSeq ? (userReadSeq >= lastAdminSeq ? ' · 用户已读' : ' · 未读') : '';
      parts.push(`
        <div class="support-admin-msg ${isAdmin ? 'is-admin' : 'is-user'}">
          <span class="support-admin-msg-meta">${esc(isAdmin ? (msg.senderName || '管理员') : plainDisplayName(conv))}${readHint}</span>
          <div class="support-admin-bubble${imageOnly ? ' is-image-only' : ''}">${cardHtml}${msg.body ? `<span>${esc(msg.body)}</span>` : ''}${imagesHtml}</div>
        </div>`);
    }

    body.innerHTML = parts.length ? parts.join('') : '<div class="support-thread-empty"><p>暂无消息记录</p></div>';
    if (preserveScroll) body.scrollTop = prevTop + (body.scrollHeight - prevHeight);
    else if (nearBottom) body.scrollTop = body.scrollHeight;
  }

  function renderStagedImages() {
    const wrap = $('#supportAdminStaged');
    const sendBtn = $('#supportAdminSend');
    const input = $('#supportAdminInput');
    if (wrap) {
      wrap.classList.toggle('hidden', !stagedImages.length);
      wrap.innerHTML = stagedImages.map(item => `
        <div class="support-admin-thumb">
          <img src="${esc(item.previewUrl)}" alt="待发送图片">
          <button type="button" class="support-admin-thumb-del" data-admin-del-img="${esc(item.localId)}" aria-label="移除">×</button>
        </div>`).join('');
    }
    if (sendBtn) {
      const uploading = stagedImages.some(item => item.uploading);
      const hasReady = stagedImages.some(item => item.attachment);
      sendBtn.disabled = sending || uploading || (!input?.value.trim() && !hasReady);
      sendBtn.textContent = sending ? '发送中…' : '发送回复';
    }
  }

  function renderContext() {
    const box = $('#supportCtxBody');
    if (!box) return;
    if (!selectedId) {
      box.innerHTML = '<div class="support-thread-empty"><p>选中对话后，这里将自动展示用户余额、近期任务与充值订单</p></div>';
      return;
    }
    if (!contextData || contextData.conversation?.id !== selectedId) {
      box.innerHTML = '<div class="support-thread-empty"><p>正在读取用户上下文…</p></div>';
      return;
    }

    const { user, recentGenerations = [], recentOrders = [], recentLogs = [] } = contextData;
    box.innerHTML = `
      <section class="support-ctx-section">
        <h3 class="support-ctx-title"><span>账号与余额</span><button type="button" class="btn btn-sm btn-ghost" data-refresh-ctx>刷新</button></h3>
        <div class="support-ctx-balance">
          <div>
            <strong>${esc(money(user.credits))}</strong>
            <small>可用 ${esc(money(user.availableCredits))}${user.heldCredits > 0 ? ` · 冻结 ${esc(money(user.heldCredits))}` : ''} 积分</small>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-ctx-adjust-credits>调整积分</button>
        </div>
        <dl class="support-ctx-kv">
          <dt>账号</dt><dd><code>${esc(user.username || '')}</code></dd>
          <dt>手机号</dt><dd>${user.phoneNumber ? `<button type="button" class="btn-link" data-copy="${esc(user.phoneNumber)}" data-copy-label="手机号">${esc(user.phoneNumber)}</button>` : '—'}</dd>
          <dt>昵称</dt><dd>${esc(user.nickname || '—')}</dd>
          <dt>注册时间</dt><dd>${esc(date(user.createdAt))}</dd>
          <dt>最近活跃</dt><dd>${esc(user.lastActiveAt ? date(user.lastActiveAt) : '—')}</dd>
        </dl>
      </section>

      <section class="support-ctx-section">
        <h3 class="support-ctx-title"><span>管理员备注</span></h3>
        <form id="supportUserNoteForm" class="support-ctx-note-form">
          <input id="supportUserAlias" type="text" maxlength="60" placeholder="备注名（方便识别用户）" value="${esc(user.adminAlias || '')}">
          <textarea id="supportUserNote" maxlength="2000" placeholder="记录用户情况、处理进度等内部备注">${esc(user.adminNote || '')}</textarea>
          <div><button type="submit" class="btn btn-sm">保存备注</button></div>
        </form>
      </section>

      <section class="support-ctx-section">
        <h3 class="support-ctx-title"><span>最近生成任务（${recentGenerations.length}）</span></h3>
        <div class="support-ctx-list">
          ${recentGenerations.length ? recentGenerations.map(g => `
            <div class="support-ctx-card${g.status === 'failed' ? ' is-failed' : ''}">
              <div class="support-ctx-card-top">
                <b title="${esc(g.modelId)}">${esc(g.modelId || g.type || '生成任务')}</b>
                ${statusPill(pill, g.status)}
              </div>
              ${g.error ? `<div class="support-ctx-card-err">${esc(g.error)}</div>` : ''}
              <div class="support-ctx-card-sub">
                <span>${esc(formatRelative(g.createdAt))}${g.creditCost !== null ? ` · ${esc(String(g.creditCost))} 积分` : ''}</span>
                <button type="button" class="support-admin-card-link" data-open-task-log="${esc(g.id)}">查日志</button>
              </div>
            </div>`).join('') : '<span class="muted">暂无生成记录</span>'}
        </div>
      </section>

      <section class="support-ctx-section">
        <h3 class="support-ctx-title"><span>最近充值订单（${recentOrders.length}）</span></h3>
        <div class="support-ctx-list">
          ${recentOrders.length ? recentOrders.map(o => `
            <div class="support-ctx-card">
              <div class="support-ctx-card-top">
                <b>¥${Number(o.amount || 0).toFixed(2)} · ${esc(providerLabel(o.provider))}</b>
                ${statusPill(pill, o.status)}
              </div>
              <div class="support-ctx-card-sub">
                <span>${esc(String(o.credits))} 积分 · ${esc(formatRelative(o.paidAt || o.createdAt))}</span>
                <button type="button" class="support-admin-card-link" data-copy="${esc(o.orderNo)}" data-copy-label="订单号">复制单号</button>
              </div>
            </div>`).join('') : '<span class="muted">暂无充值记录</span>'}
        </div>
      </section>

      ${recentLogs.length ? `
      <section class="support-ctx-section">
        <h3 class="support-ctx-title"><span>客户端诊断日志（${recentLogs.length}）</span></h3>
        <div class="support-ctx-list">
          ${recentLogs.map(log => `
            <div class="support-ctx-card">
              <div class="support-ctx-card-top">
                <b>编号 ${esc(log.reference)}</b>
                <a class="support-admin-card-link" href="/api/admin/logs/client/${encodeURIComponent(log.id)}/download" target="_blank" rel="noopener">下载</a>
              </div>
              <div class="support-ctx-card-sub">
                <span>${esc([log.platform, log.version ? `v${log.version}` : ''].filter(Boolean).join(' · ') || '客户端日志')}</span>
                <span>${esc(formatRelative(log.createdAt))}</span>
              </div>
            </div>`).join('')}
        </div>
      </section>` : ''}`;
  }

  async function loadConversations({ keepSelection = true } = {}) {
    try {
      const params = new URLSearchParams({ status: statusFilter, limit: '100' });
      if (searchQuery) params.set('query', searchQuery);
      const data = await api(`/api/admin/support-chat/conversations?${params}`);
      conversations = Array.isArray(data.items) ? data.items : [];
      if (data.summary) {
        unreadSummary = data.summary;
        onUnreadSummary(unreadSummary);
      }
      if (selectedId && !conversations.some(c => c.id === selectedId)) {
        if (!keepSelection) selectedId = '';
        else {
          // 如果是从飞书直达链接进来的会话不在当前 Tab 下，切到全部再加载一次或单独读取该会话
          try {
            const single = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(selectedId)}`);
            if (single.conversation) conversations = [single.conversation, ...conversations];
          } catch { selectedId = ''; }
        }
      }
      if (!selectedId && conversations.length) {
        await selectConversation(conversations[0].id);
        return;
      }
      renderQueue();
      renderThread();
    } catch (error) {
      toastError(error);
    }
  }

  async function loadContext(conversationId) {
    try {
      const data = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(conversationId)}/context`);
      if (selectedId !== conversationId) return;
      contextData = data;
      renderContext();
    } catch (error) {
      if (selectedId === conversationId) toastError(error);
    }
  }

  async function markSelectedRead() {
    if (!selectedId) return;
    const seq = lastSeq();
    if (!seq) return;
    try {
      const data = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(selectedId)}/read`, {
        method: 'POST',
        body: JSON.stringify({ lastReadSeq: seq }),
      });
      if (data.conversation) upsertConversation(data.conversation);
      if (data.unreadSummary) {
        unreadSummary = data.unreadSummary;
        onUnreadSummary(unreadSummary);
      }
      renderQueue();
    } catch {}
  }

  async function selectConversation(conversationId) {
    if (!conversationId) return;
    selectedId = conversationId;
    messages = [];
    hasMore = false;
    contextData = null;
    stagedImages.forEach(item => URL.revokeObjectURL(item.previewUrl));
    stagedImages = [];
    renderQueue();
    renderThread();
    renderStagedImages();
    renderContext();
    void reportFocus(conversationId);

    try {
      const [msgData] = await Promise.all([
        api(`/api/admin/support-chat/conversations/${encodeURIComponent(conversationId)}/messages?limit=80`),
        loadContext(conversationId),
      ]);
      if (selectedId !== conversationId) return;
      if (msgData.conversation) upsertConversation(msgData.conversation);
      messages = Array.isArray(msgData.items) ? msgData.items : [];
      hasMore = Boolean(msgData.hasMore);
      renderQueue();
      renderThread({ stickBottom: true });
      if ((msgData.conversation?.unreadCount || 0) > 0) void markSelectedRead();
    } catch (error) {
      if (selectedId === conversationId) toastError(error);
    }
  }

  async function loadOlderMessages() {
    const before = firstSeq();
    if (!selectedId || !before || loadingMore || !hasMore) return;
    loadingMore = true;
    renderThread({ preserveScroll: true });
    try {
      const data = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(selectedId)}/messages?beforeSeq=${before}&limit=60`);
      const incoming = Array.isArray(data.items) ? data.items : [];
      const seen = new Set(messages.map(m => m.id));
      messages = [...incoming.filter(m => !seen.has(m.id)), ...messages];
      hasMore = Boolean(data.hasMore);
    } catch (error) {
      toastError(error);
    } finally {
      loadingMore = false;
      renderThread({ preserveScroll: true });
    }
  }

  function upsertConversation(conv) {
    if (!conv?.id) return;
    const idx = conversations.findIndex(item => item.id === conv.id);
    if (idx >= 0) conversations[idx] = { ...conversations[idx], ...conv };
    else conversations.unshift(conv);
    conversations.sort((a, b) => {
      if ((b.unreadCount > 0) !== (a.unreadCount > 0)) return b.unreadCount > 0 ? 1 : -1;
      return String(b.lastMessageAt || b.updatedAt || '').localeCompare(String(a.lastMessageAt || a.updatedAt || ''));
    });
  }

  async function uploadAdminImages(fileList) {
    if (!selectedId) return;
    const files = [...(fileList || [])].filter(file => file && file.type?.startsWith('image/'));
    if (!files.length) return;
    const remain = MAX_STAGED_IMAGES - stagedImages.length;
    if (remain <= 0) { toast(`单条最多附带 ${MAX_STAGED_IMAGES} 张图片`); return; }
    for (const file of files.slice(0, remain)) {
      if (file.size > MAX_IMAGE_BYTES) { toast(`图片超过 10MB，请压缩后上传`); continue; }
      const localId = `aimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const previewUrl = URL.createObjectURL(file);
      const entry = { localId, previewUrl, attachment: null, uploading: true };
      stagedImages.push(entry);
      renderStagedImages();
      try {
        const params = new URLSearchParams({ conversationId: selectedId });
        if (file.name) params.set('fileName', file.name);
        const result = await api(`/api/admin/support-chat/attachments?${params}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
        });
        entry.attachment = result.attachment;
        entry.uploading = false;
      } catch (error) {
        stagedImages = stagedImages.filter(item => item.localId !== localId);
        URL.revokeObjectURL(previewUrl);
        toastError(error);
      }
      renderStagedImages();
    }
  }

  async function sendReply() {
    if (!selectedId || sending) return;
    const input = $('#supportAdminInput');
    const body = String(input?.value || '').trim();
    const readyIds = stagedImages.filter(item => item.attachment).map(item => item.attachment.id);
    if (!body && !readyIds.length) return;

    sending = true;
    renderStagedImages();
    try {
      const result = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(selectedId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body, attachmentIds: readyIds }),
      });
      if (input) input.value = '';
      stagedImages.forEach(item => URL.revokeObjectURL(item.previewUrl));
      stagedImages = [];
      if (result.conversation) upsertConversation(result.conversation);
      if (result.message && !messages.some(m => m.id === result.message.id)) {
        messages.push(result.message);
      }
      if (result.unreadSummary) {
        unreadSummary = result.unreadSummary;
        onUnreadSummary(unreadSummary);
      }
      renderQueue();
      renderThread({ stickBottom: true });
    } catch (error) {
      toastError(error);
    } finally {
      sending = false;
      renderStagedImages();
      input?.focus();
    }
  }

  async function setStatus(nextStatus) {
    if (!selectedId) return;
    try {
      const result = await api(`/api/admin/support-chat/conversations/${encodeURIComponent(selectedId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (result.conversation) upsertConversation(result.conversation);
      if (result.message && !messages.some(m => m.id === result.message.id)) {
        messages.push(result.message);
      }
      if (result.unreadSummary) {
        unreadSummary = result.unreadSummary;
        onUnreadSummary(unreadSummary);
      }
      toast(nextStatus === 'resolved' ? '已标记为已解决' : '对话已重新开启');
      renderQueue();
      renderThread({ stickBottom: true });
    } catch (error) {
      toastError(error);
    }
  }

  function handleStreamEvent(type, payload = {}) {
    if (payload.unreadSummary) {
      unreadSummary = payload.unreadSummary;
      onUnreadSummary(unreadSummary);
    }
    if (!active) return;

    if (type === 'message' && payload.conversation) {
      upsertConversation(payload.conversation);
      if (payload.conversation.id === selectedId && payload.message) {
        if (!messages.some(m => m.id === payload.message.id)) {
          messages.push(payload.message);
          messages.sort((a, b) => Number(a.seq) - Number(b.seq));
        }
        renderThread({ stickBottom: true });
        if (payload.message.senderType === 'user' && !document.hidden) {
          void markSelectedRead();
        }
      }
      renderQueue();
    } else if (type === 'read' && payload.conversationId) {
      const conv = conversations.find(c => c.id === payload.conversationId);
      if (conv) {
        if (payload.actor === 'user' && payload.userLastReadSeq) conv.userLastReadSeq = payload.userLastReadSeq;
        if (payload.actor === 'admin' && payload.adminLastReadSeq) {
          conv.adminLastReadSeq = payload.adminLastReadSeq;
          conv.unreadCount = 0;
        }
      }
      renderQueue();
      if (payload.conversationId === selectedId) renderThread({ preserveScroll: true });
    } else if (type === 'conversation' && payload.conversation) {
      upsertConversation(payload.conversation);
      renderQueue();
      if (payload.conversation.id === selectedId) renderThread({ preserveScroll: true });
    }
  }

  async function mount(container, { initialConversationId = '' } = {}) {
    root = container;
    active = true;
    if (initialConversationId) {
      selectedId = initialConversationId;
      statusFilter = 'all';
    }
    root.innerHTML = pageHead('supportChatAdminTitle', '在线客服', '实时回复用户咨询，右侧直接查看账号余额、生成任务与订单上下文', `<button class="btn btn-sm" type="button" id="supportAdminRefresh">${icon('rotate')}刷新</button>`) + `
      <div class="support-admin-shell">
        <section class="support-admin-pane" aria-label="客服会话列表">
          <div class="support-queue-head">
            <div class="support-queue-tabs" role="tablist">
              <button type="button" role="tab" class="support-queue-tab" data-support-tab="waiting"><span>待回复</span><span id="supportTabWaitingCount" class="support-queue-tab-count" hidden>0</span></button>
              <button type="button" role="tab" class="support-queue-tab" data-support-tab="all">全部</button>
              <button type="button" role="tab" class="support-queue-tab" data-support-tab="resolved">已解决</button>
            </div>
            <label class="support-queue-search">
              ${icon('search')}
              <input id="supportQueueSearch" data-search type="search" placeholder="搜索昵称、手机号或消息" value="${esc(searchQuery)}" autocomplete="off">
            </label>
          </div>
          <div id="supportQueueList" class="support-queue-list"></div>
        </section>

        <section id="supportChatPane" class="support-admin-pane support-chat-pane" aria-label="当前对话">
          <header id="supportThreadHead" class="support-thread-head"></header>
          <div id="supportThreadMessages" class="support-thread-messages" aria-live="polite"></div>
          <div id="supportComposerWrap" class="hidden">
            <div id="supportQuickBar" class="support-quick-bar" aria-label="快捷回复"></div>
            <div id="supportAdminStaged" class="support-admin-staged hidden"></div>
            <div class="support-admin-composer">
              <textarea id="supportAdminInput" maxlength="2000" placeholder="输入回复内容，可直接粘贴截图…（Enter 发送，Shift+Enter 换行）"></textarea>
              <div class="support-admin-composer-foot">
                <div>
                  <input id="supportAdminFileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
                  <button type="button" id="supportAdminAttachBtn" class="btn btn-sm">上传图片</button>
                </div>
                <button type="button" id="supportAdminSend" class="btn btn-sm btn-primary" disabled>发送回复</button>
              </div>
            </div>
          </div>
        </section>

        <aside class="support-admin-pane support-ctx-pane" aria-label="用户上下文">
          <div id="supportCtxBody" class="support-ctx-scroll"></div>
        </aside>
      </div>
      <dialog id="supportAdminLightbox" class="support-admin-lightbox"><img id="supportAdminLightboxImg" alt="图片预览"></dialog>`;

    bindEvents();
    if (!quickReplies.length) {
      try {
        quickReplies = (await api('/api/admin/support-chat/quick-replies')).items || [];
      } catch {}
    }
    const quickBar = $('#supportQuickBar');
    if (quickBar) {
      quickBar.innerHTML = quickReplies.map(item => `<button type="button" class="support-quick-chip" data-quick-reply="${esc(item.id)}" title="${esc(item.text)}">${esc(item.label)}</button>`).join('');
    }
    await loadConversations({ keepSelection: Boolean(selectedId) });
    if (selectedId) await selectConversation(selectedId);
  }

  function bindEvents() {
    $('#supportAdminRefresh')?.addEventListener('click', () => {
      void loadConversations({ keepSelection: true });
      if (selectedId) void loadContext(selectedId);
    });

    $$('[data-support-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        statusFilter = btn.dataset.supportTab;
        renderTabs();
        void loadConversations({ keepSelection: false });
      });
    });

    $('#supportQueueSearch')?.addEventListener('input', event => {
      searchQuery = event.target.value.trim();
      clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => { void loadConversations({ keepSelection: true }); }, 240);
    });

    $('#supportQueueList')?.addEventListener('click', event => {
      const btn = event.target.closest?.('[data-select-conv]');
      if (btn) void selectConversation(btn.dataset.selectConv);
    });

    $('#supportThreadHead')?.addEventListener('click', event => {
      const btn = event.target.closest?.('[data-set-status]');
      if (btn) void setStatus(btn.dataset.setStatus);
    });

    $('#supportThreadMessages')?.addEventListener('click', event => {
      if (event.target.closest?.('#supportAdminLoadMore')) { void loadOlderMessages(); return; }
      const imgBtn = event.target.closest?.('[data-admin-preview-img]');
      if (imgBtn) {
        const dlg = $('#supportAdminLightbox');
        const img = $('#supportAdminLightboxImg');
        if (dlg && img) { img.src = imgBtn.dataset.adminPreviewImg; dlg.showModal(); }
        return;
      }
      const taskBtn = event.target.closest?.('[data-open-task-log]');
      if (taskBtn) jumpToTaskLog(taskBtn.dataset.openTaskLog);
    });

    $('#supportQuickBar')?.addEventListener('click', event => {
      const chip = event.target.closest?.('[data-quick-reply]');
      if (!chip) return;
      const found = quickReplies.find(item => item.id === chip.dataset.quickReply);
      const input = $('#supportAdminInput');
      if (found && input) {
        input.value = input.value.trim() ? `${input.value.trim()}\n${found.text}` : found.text;
        renderStagedImages();
        input.focus();
      }
    });

    const input = $('#supportAdminInput');
    if (input) {
      input.addEventListener('input', renderStagedImages);
      input.addEventListener('compositionstart', () => { isComposing = true; });
      input.addEventListener('compositionend', () => { isComposing = false; });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !isComposing && !event.isComposing) {
          event.preventDefault();
          void sendReply();
        }
      });
      input.addEventListener('paste', event => {
        const items = [...(event.clipboardData?.items || [])];
        const files = items.filter(i => i.kind === 'file' && i.type?.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
        if (files.length) { event.preventDefault(); void uploadAdminImages(files); }
      });
    }

    const fileInput = $('#supportAdminFileInput');
    $('#supportAdminAttachBtn')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
      if (fileInput.files?.length) void uploadAdminImages(fileInput.files);
      fileInput.value = '';
    });
    $('#supportAdminSend')?.addEventListener('click', () => { void sendReply(); });

    $('#supportAdminStaged')?.addEventListener('click', event => {
      const del = event.target.closest?.('[data-admin-del-img]');
      if (!del) return;
      const found = stagedImages.find(item => item.localId === del.dataset.adminDelImg);
      if (found) URL.revokeObjectURL(found.previewUrl);
      stagedImages = stagedImages.filter(item => item.localId !== del.dataset.adminDelImg);
      renderStagedImages();
    });

    const chatPane = $('#supportChatPane');
    if (chatPane) {
      let dragDepth = 0;
      chatPane.addEventListener('dragenter', event => {
        if (!selectedId || ![...(event.dataTransfer?.types || [])].includes('Files')) return;
        event.preventDefault();
        dragDepth += 1;
        chatPane.classList.add('is-dragover');
      });
      chatPane.addEventListener('dragover', event => {
        if (!selectedId || ![...(event.dataTransfer?.types || [])].includes('Files')) return;
        event.preventDefault();
      });
      chatPane.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) chatPane.classList.remove('is-dragover');
      });
      chatPane.addEventListener('drop', event => {
        event.preventDefault();
        dragDepth = 0;
        chatPane.classList.remove('is-dragover');
        if (selectedId && event.dataTransfer?.files?.length) void uploadAdminImages(event.dataTransfer.files);
      });
    }

    $('#supportCtxBody')?.addEventListener('click', event => {
      if (event.target.closest?.('[data-refresh-ctx]') && selectedId) { void loadContext(selectedId); return; }
      if (event.target.closest?.('[data-ctx-adjust-credits]') && contextData?.user) {
        void showCreditAdjustment(contextData.user.id, contextData.user, () => {
          if (selectedId) void loadContext(selectedId);
        });
        return;
      }
      const taskBtn = event.target.closest?.('[data-open-task-log]');
      if (taskBtn) jumpToTaskLog(taskBtn.dataset.openTaskLog);
    });

    $('#supportCtxBody')?.addEventListener('submit', async event => {
      if (event.target?.id !== 'supportUserNoteForm' || !contextData?.user) return;
      event.preventDefault();
      const alias = $('#supportUserAlias')?.value ?? '';
      const note = $('#supportUserNote')?.value ?? '';
      try {
        const res = await api(`/api/admin/users/${encodeURIComponent(contextData.user.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ adminAlias: alias, adminNote: note }),
        });
        if (res.user) {
          contextData.user = { ...contextData.user, adminAlias: res.user.adminAlias || '', adminNote: res.user.adminNote || '' };
          const conv = selectedConv();
          if (conv) conv.adminAlias = res.user.adminAlias || '';
          renderQueue();
          renderThread({ preserveScroll: true });
          toast('用户备注已保存');
        }
      } catch (error) {
        toastError(error);
      }
    });

    const lightbox = $('#supportAdminLightbox');
    lightbox?.addEventListener('click', () => lightbox.close());
  }

  function unmount() {
    active = false;
    void reportFocus('');
  }

  return Object.freeze({ mount, unmount, handleStreamEvent });
}
