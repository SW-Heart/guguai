// 用户端在线客服对话控制器：多会话切换、新建对话、标记已解决、清理已解决记录、粘贴/拖拽传图、关联任务/订单、诊断日志。
const MAX_MESSAGE_CHARS = 2000;
const MAX_STAGED_IMAGES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const POLL_UNREAD_MS = 25_000;
const TIME_GAP_MS = 5 * 60_000;

const QUICK_TOPICS = Object.freeze([
  {
    id: 'generation',
    label: '生成异常 / 积分',
    prefix: '我的生成任务遇到问题：',
    openContexts: true,
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
  },
  {
    id: 'payment',
    label: '充值与订单',
    prefix: '我有一笔充值订单需要核对：',
    openContexts: true,
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/></svg>',
  },
  {
    id: 'usage',
    label: '使用咨询',
    prefix: '想咨询一下关于使用的问题：',
    openContexts: false,
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
  },
  {
    id: 'other',
    label: '其他问题',
    prefix: '',
    openContexts: false,
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  },
]);

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function formatTimeDivider(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const isYesterday = d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate();
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (sameDay) return hm;
  if (isYesterday) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function formatShortTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function generationStatusLabel(status) {
  return ({ completed: '已完成', failed: '失败', running: '生成中', queued: '排队中' })[status] || status || '未知';
}

function orderStatusLabel(status) {
  const key = String(status || '').toLowerCase();
  return ({ paid: '已支付', pending: '待支付', pending_payment: '待支付', closed: '已关闭', refunded: '已退款', refunding: '退款中', partially_refunded: '部分退款' })[key] || status || '未知';
}

function providerLabel(provider) {
  return ({ alipay: '支付宝', wechat: '微信支付' })[provider] || provider || '';
}

function renderContextCardHtml(meta = {}) {
  if (!meta || !meta.cardType) return '';
  if (meta.cardType === 'generation') {
    const title = `生成任务 · ${meta.modelName || meta.modelId || '创作任务'}`;
    const status = generationStatusLabel(meta.status);
    const parts = [status];
    if (meta.creditCost !== null && meta.creditCost !== undefined) parts.push(`${meta.creditCost} 积分`);
    if (meta.createdAt) parts.push(formatShortTime(meta.createdAt));
    const err = meta.errorSummary ? `<span class="support-msg-card-meta">${escapeHtml(meta.errorSummary)}</span>` : '';
    return `<div class="support-msg-card"><span class="support-msg-card-title"><span>${escapeHtml(title)}</span><span>${escapeHtml(status)}</span></span><span class="support-msg-card-meta">${escapeHtml(parts.join(' · '))}</span>${err}</div>`;
  }
  if (meta.cardType === 'order') {
    const title = `充值订单 · ¥${Number(meta.amount || 0).toFixed(2)}`;
    const status = orderStatusLabel(meta.status);
    const parts = [providerLabel(meta.provider), meta.credits ? `${meta.credits} 积分` : '', meta.orderNo].filter(Boolean);
    return `<div class="support-msg-card"><span class="support-msg-card-title"><span>${escapeHtml(title)}</span><span>${escapeHtml(status)}</span></span><span class="support-msg-card-meta">${escapeHtml(parts.join(' · '))}</span></div>`;
  }
  if (meta.cardType === 'support_log') {
    const title = `诊断日志 · 编号 ${meta.reference || ''}`;
    const parts = [meta.platform, meta.version ? `v${meta.version}` : '', meta.sizeBytes ? `${Math.max(1, Math.round(meta.sizeBytes / 1024))} KB` : ''].filter(Boolean);
    return `<div class="support-msg-card"><span class="support-msg-card-title"><span>${escapeHtml(title)}</span><span>已上传</span></span><span class="support-msg-card-meta">${escapeHtml(parts.join(' · '))}</span></div>`;
  }
  return '';
}

export function createSupportChatController({
  api,
  toast = () => {},
  closeNotifications = () => {},
  getClientInfo = () => ({}),
  getSyncInfo = () => ({}),
  getCurrentRoute = () => '',
  accountSnapshot = () => null,
  isAccountCurrent = () => true,
} = {}) {
  const $ = selector => document.querySelector(selector);

  let isOpen = false;
  let viewMode = 'chat'; // 'chat' | 'history'
  let loaded = false;
  let loadingMore = false;
  let hasMore = false;
  let sending = false;
  let sendingLog = false;
  let unreadCount = 0;
  let conversation = null;
  let conversationsList = [];
  let messages = [];
  let stagedImages = [];
  let stagedContext = null;
  let contextPickerOpen = false;
  let recentContexts = null;
  let sse = null;
  let sseReconnectTimer = 0;
  let pollTimer = 0;
  let closeAnimTimer = 0;
  let liveConnected = false;
  let activeAccount = null;
  let isComposing = false;
  let restoreFocus = null;
  let bound = false;

  const isDesktopLogsAvailable = () => typeof window !== 'undefined' && typeof window.guguDesktop?.logs?.collect === 'function';

  function clientMeta() {
    const info = getClientInfo() || {};
    return {
      platform: info.platform ? `${info.platform}${info.arch ? `-${info.arch}` : ''}` : 'web',
      appVersion: info.version || '',
      route: String(getCurrentRoute() || '').slice(0, 60),
    };
  }

  function lastSeq() {
    return messages.reduce((max, item) => (Number(item.seq) > max ? Number(item.seq) : max), 0);
  }

  function firstSeq() {
    for (const item of messages) {
      if (Number(item.seq) > 0) return Number(item.seq);
    }
    return 0;
  }

  function countText(value) {
    const n = Math.max(0, Number(value) || 0);
    return n > 99 ? '99+' : String(n);
  }

  function renderBadges() {
    const text = countText(unreadCount);
    const railBadge = $('#supportChatBadge');
    if (railBadge) {
      railBadge.textContent = text;
      railBadge.classList.toggle('hidden', unreadCount <= 0);
      railBadge.setAttribute('aria-label', `${unreadCount} 条客服未读消息`);
    }
    const menuBadge = $('#accountSupportBadge');
    if (menuBadge) {
      menuBadge.textContent = text;
      menuBadge.classList.toggle('hidden', unreadCount <= 0);
    }
    const railBtn = $('#supportChatButton');
    if (railBtn) railBtn.setAttribute('aria-expanded', String(isOpen));

    const otherUnread = conversationsList.some(c => c.id !== conversation?.id && Number(c.unreadCount) > 0);
    const historyDot = $('#supportChatHistoryDot');
    if (historyDot) historyDot.classList.toggle('hidden', !otherUnread);
  }

  function setError(message = '') {
    const el = $('#supportChatError');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
  }

  function updateConnectionIndicator() {
    const dot = $('#supportChatLiveDot');
    if (!dot) return;
    dot.classList.toggle('is-offline', !liveConnected);
    dot.title = liveConnected ? '已连接' : '连接同步中…';
  }

  function renderViewChrome() {
    const historyView = $('#supportChatHistoryView');
    const convView = $('#supportChatConversationView');
    const sessionBar = $('#supportChatSessionBar');
    const historyBtn = $('#supportChatHistoryBtn');

    if (historyBtn) historyBtn.setAttribute('aria-pressed', String(viewMode === 'history'));
    if (historyView) historyView.classList.toggle('hidden', viewMode !== 'history');
    if (convView) convView.classList.toggle('hidden', viewMode === 'history');

    if (!sessionBar) return;
    if (viewMode !== 'chat' || !conversation) {
      sessionBar.classList.add('hidden');
      sessionBar.innerHTML = '';
      return;
    }
    const resolved = conversation.status === 'resolved';
    sessionBar.classList.remove('hidden');
    sessionBar.innerHTML = `
      <div class="support-session-meta">
        <span class="support-session-pill${resolved ? ' is-resolved' : ''}">${resolved ? '已解决' : '进行中'}</span>
        <span class="support-session-title">${escapeHtml(conversation.title || '当前咨询')}</span>
      </div>
      ${resolved
        ? '<button type="button" class="support-session-action" data-session-new>新建对话</button>'
        : '<button type="button" class="support-session-action" data-session-resolve>已解决</button>'}`;
  }

  function renderHistoryView() {
    const view = $('#supportChatHistoryView');
    if (!view) return;
    const cards = conversationsList.length
      ? `<div class="support-history-list">${conversationsList.map(item => {
          const isCurrent = item.id === conversation?.id;
          const resolved = item.status === 'resolved';
          return `
            <div class="support-history-card${isCurrent ? ' is-current' : ''}">
              <button type="button" class="support-history-open" data-open-conv="${escapeHtml(item.id)}">
                <span class="support-history-row-top">
                  <span class="support-history-title">${escapeHtml(item.title || '在线咨询')}</span>
                  <span class="support-history-time">${escapeHtml(formatTimeDivider(item.lastMessageAt || item.updatedAt))}</span>
                </span>
                <span class="support-history-row-sub">
                  <span class="support-history-preview">${escapeHtml(item.lastMessagePreview || '')}</span>
                  <span class="support-history-tags">
                    ${item.unreadCount > 0 ? `<span class="support-history-unread">${countText(item.unreadCount)}</span>` : ''}
                    <span class="support-session-pill${resolved ? ' is-resolved' : ''}">${resolved ? '已解决' : '进行中'}</span>
                  </span>
                </span>
              </button>
              ${resolved ? `<button type="button" class="support-history-del" data-hide-conv="${escapeHtml(item.id)}" title="移除记录" aria-label="移除该记录"><svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></button>` : ''}
            </div>`;
        }).join('')}</div>`
      : '<p class="support-history-empty">暂无咨询记录，点击右上角可随时发起新对话。</p>';

    view.innerHTML = `
      <div class="support-history-top">
        <strong>咨询记录</strong>
        <button type="button" class="support-history-new-btn" data-history-new>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          <span>新建对话</span>
        </button>
      </div>
      ${cards}`;
  }

  function updateSendState() {
    const input = $('#supportChatInput');
    const sendBtn = $('#supportChatSend');
    if (!sendBtn || !input) return;
    const hasText = Boolean(input.value.trim());
    const uploading = stagedImages.some(item => item.uploading);
    const hasImages = stagedImages.some(item => item.attachment && !item.error);
    sendBtn.disabled = sending || uploading || (!hasText && !hasImages && !stagedContext);
    sendBtn.textContent = sending ? '发送中…' : '发送';
  }

  function autoResizeInput() {
    const input = $('#supportChatInput');
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(124, Math.max(42, input.scrollHeight))}px`;
  }

  function isNearBottom(container) {
    if (!container) return true;
    return container.scrollHeight - container.scrollTop - container.clientHeight < 72;
  }

  function scrollToBottom({ smooth = false } = {}) {
    const list = $('#supportChatMessages');
    if (!list) return;
    $('#supportChatJump')?.classList.add('hidden');
    if (smooth) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
    else list.scrollTop = list.scrollHeight;
  }

  function renderStaged() {
    const wrap = $('#supportChatStaged');
    if (!wrap) return;
    const hasAny = Boolean(stagedContext) || stagedImages.length > 0;
    wrap.classList.toggle('hidden', !hasAny);
    if (!hasAny) {
      wrap.innerHTML = '';
      updateSendState();
      return;
    }
    let html = '';
    if (stagedContext) {
      const title = stagedContext.cardType === 'generation'
        ? `关联任务：${stagedContext.modelName || stagedContext.modelId || '创作任务'}（${generationStatusLabel(stagedContext.status)}）`
        : stagedContext.cardType === 'order'
          ? `关联订单：¥${Number(stagedContext.amount || 0).toFixed(2)}（${orderStatusLabel(stagedContext.status)}）`
          : '已关联记录';
      const detail = stagedContext.cardType === 'generation'
        ? (stagedContext.errorSummary || formatShortTime(stagedContext.createdAt))
        : (stagedContext.orderNo || '');
      html += `<div class="support-staged-card"><div class="support-staged-card-info"><b>${escapeHtml(title)}</b><small>${escapeHtml(detail)}</small></div><button type="button" class="support-staged-remove" data-remove-context aria-label="取消关联"><svg viewBox="0 0 24 24"><path d="m18 6-12 12M6 6l12 12"/></svg></button></div>`;
    }
    if (stagedImages.length) {
      html += `<div class="support-staged-images">${stagedImages.map(item => `
        <div class="support-staged-thumb${item.uploading ? ' is-uploading' : ''}">
          <img src="${escapeHtml(item.previewUrl)}" alt="待发送图片">
          <button type="button" class="support-staged-thumb-del" data-remove-image="${escapeHtml(item.localId)}" aria-label="移除图片"><svg viewBox="0 0 24 24"><path d="m18 6-12 12M6 6l12 12"/></svg></button>
        </div>`).join('')}</div>`;
    }
    wrap.innerHTML = html;
    updateSendState();
  }

  function renderContextPicker() {
    const picker = $('#supportContextPicker');
    const toggleBtn = $('#supportAttachContextBtn');
    if (!picker) return;
    picker.classList.toggle('hidden', !contextPickerOpen);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(contextPickerOpen));
    if (!contextPickerOpen) return;
    if (!recentContexts) {
      picker.innerHTML = '<div class="support-context-picker-head"><span>选择要附带的最近记录</span><button type="button" class="support-staged-remove" data-close-picker aria-label="关闭"><svg viewBox="0 0 24 24"><path d="m18 6-12 12M6 6l12 12"/></svg></button></div><p class="support-history-empty" style="padding:10px 0">正在读取…</p>';
      return;
    }
    const gens = recentContexts.generations || [];
    const orders = recentContexts.orders || [];
    const items = [
      ...gens.map((g, idx) => ({
        key: `g:${idx}`,
        title: `${g.modelName || g.modelId || '生成任务'}`,
        sub: `${g.errorSummary || formatShortTime(g.createdAt)}${g.creditCost !== null ? ` · ${g.creditCost} 积分` : ''}`,
        tag: generationStatusLabel(g.status),
        tagClass: g.status === 'failed' ? 'is-failed' : (g.status === 'completed' ? 'is-ok' : ''),
      })),
      ...orders.map((o, idx) => ({
        key: `o:${idx}`,
        title: `充值 ¥${Number(o.amount || 0).toFixed(2)}（${providerLabel(o.provider)}）`,
        sub: `${o.orderNo} · ${formatShortTime(o.paidAt || o.createdAt)}`,
        tag: orderStatusLabel(o.status),
        tagClass: String(o.status || '').toLowerCase() === 'paid' ? 'is-ok' : '',
      })),
    ];
    picker.innerHTML = `
      <div class="support-context-picker-head">
        <span>选择要附带的最近记录</span>
        <button type="button" class="support-staged-remove" data-close-picker aria-label="关闭"><svg viewBox="0 0 24 24"><path d="m18 6-12 12M6 6l12 12"/></svg></button>
      </div>
      ${items.length ? `<div class="support-context-picker-list">${items.map(item => `
        <button type="button" class="support-context-option" data-pick-context="${escapeHtml(item.key)}">
          <span class="support-context-option-main"><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.sub)}</small></span>
          <span class="support-context-tag ${item.tagClass}">${escapeHtml(item.tag)}</span>
        </button>`).join('')}</div>` : '<p class="support-history-empty" style="padding:10px 0">暂无最近的任务或订单记录</p>'}`;
  }

  function renderMessages({ preserveScroll = false, stickBottom = false } = {}) {
    const list = $('#supportChatMessages');
    if (!list) return;
    renderViewChrome();
    const prevHeight = list.scrollHeight;
    const prevTop = list.scrollTop;
    const wasBottom = stickBottom || isNearBottom(list);

    const parts = [];
    if (hasMore) {
      parts.push(`<button type="button" class="support-chat-load-more" id="supportChatLoadMore" ${loadingMore ? 'disabled' : ''}>${loadingMore ? '正在加载…' : '查看更早消息'}</button>`);
    }

    if (!messages.length) {
      parts.push(`
        <section class="support-chat-welcome">
          <div class="support-welcome-head"><span class="brand-gem" aria-hidden="true"></span><h3>你好，有什么可以帮你？</h3></div>
          <p>遇到生成异常、积分核对或使用疑问，直接发消息或粘贴截图，我们会尽快帮你定位解决。</p>
          <div class="support-chat-topics">
            ${QUICK_TOPICS.map(topic => `<button type="button" class="support-chat-topic" data-support-topic="${escapeHtml(topic.id)}">${topic.icon}<span>${escapeHtml(topic.label)}</span></button>`).join('')}
          </div>
        </section>`);
    } else {
      let lastTimeMs = 0;
      let prevSender = '';
      const lastUserSeq = [...messages].reverse().find(m => m.senderType === 'user' && Number(m.seq) > 0)?.seq || 0;
      const adminReadSeq = Number(conversation?.adminLastReadSeq) || 0;

      for (const msg of messages) {
        const msgMs = Date.parse(msg.createdAt || '') || 0;
        if (msgMs && (!lastTimeMs || msgMs - lastTimeMs > TIME_GAP_MS)) {
          parts.push(`<div class="support-chat-time-divider">${escapeHtml(formatTimeDivider(msg.createdAt))}</div>`);
          prevSender = '';
        }
        if (msgMs) lastTimeMs = msgMs;

        if (msg.senderType === 'system') {
          parts.push(`<div class="support-chat-system">${escapeHtml(msg.body)}</div>`);
          prevSender = 'system';
          continue;
        }

        const isUser = msg.senderType === 'user';
        const grouped = prevSender === msg.senderType;
        prevSender = msg.senderType;
        const cardHtml = renderContextCardHtml(msg.meta);
        const imagesHtml = Array.isArray(msg.attachments) && msg.attachments.length
          ? `<div class="support-msg-images">${msg.attachments.map(att => `<button type="button" class="support-msg-image-btn" data-preview-image="${escapeHtml(att.url)}"><img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.fileName || '图片')}" loading="lazy"></button>`).join('')}</div>`
          : '';
        const imageOnly = !msg.body && !cardHtml && Boolean(imagesHtml);
        const bodyHtml = msg.body ? `<span>${escapeHtml(msg.body)}</span>` : '';

        let footHtml = '';
        if (msg.failed) {
          footHtml = `<div class="support-msg-foot"><span class="danger-text">发送失败</span><button type="button" class="support-msg-retry" data-retry-local="${escapeHtml(msg.localId)}">重试</button></div>`;
        } else if (msg.pending) {
          footHtml = '<div class="support-msg-foot">发送中…</div>';
        } else if (isUser && Number(msg.seq) === lastUserSeq && lastUserSeq > 0) {
          footHtml = `<div class="support-msg-foot">${adminReadSeq >= lastUserSeq ? '已读' : '已送达'}</div>`;
        }

        // 不展示后台客服账号名（如 admin），仅通过左右气泡视觉区分，干净克制
        parts.push(`
          <div class="support-msg-row ${isUser ? 'is-user' : 'is-admin'}${grouped ? ' is-grouped' : ''}${msg.pending ? ' is-pending' : ''}">
            <div class="support-msg-bubble${imageOnly ? ' is-image-only' : ''}">${cardHtml}${bodyHtml}${imagesHtml}</div>
            ${footHtml}
          </div>`);
      }
    }

    list.innerHTML = parts.join('');
    if (preserveScroll) {
      list.scrollTop = prevTop + (list.scrollHeight - prevHeight);
    } else if (wasBottom) {
      scrollToBottom();
    } else {
      $('#supportChatJump')?.classList.remove('hidden');
    }
  }

  function upsertHistoryItem(conv) {
    if (!conv?.id) return;
    const idx = conversationsList.findIndex(item => item.id === conv.id);
    if (idx >= 0) conversationsList[idx] = { ...conversationsList[idx], ...conv };
    else conversationsList.unshift(conv);
    conversationsList.sort((a, b) => {
      if ((b.unreadCount > 0) !== (a.unreadCount > 0)) return b.unreadCount > 0 ? 1 : -1;
      if ((b.status === 'open') !== (a.status === 'open')) return b.status === 'open' ? 1 : -1;
      return String(b.lastMessageAt || b.updatedAt || '').localeCompare(String(a.lastMessageAt || a.updatedAt || ''));
    });
    if (viewMode === 'history') renderHistoryView();
    renderBadges();
  }

  function mergeIncomingMessage(message, nextConversation = null) {
    if (nextConversation) {
      upsertHistoryItem(nextConversation);
      if (!conversation || conversation.id === nextConversation.id) {
        conversation = { ...(conversation || {}), ...nextConversation };
      }
    }
    if (!message) return false;
    if (conversation && message.conversationId && message.conversationId !== conversation.id) {
      return false;
    }
    const exists = messages.some(item => (message.id && item.id === message.id) || (message.seq && item.seq === message.seq));
    if (exists) {
      messages = messages.map(item => ((message.id && item.id === message.id) || (message.seq && item.seq === message.seq) ? message : item));
      return false;
    }
    messages.push(message);
    messages.sort((a, b) => (Number(a.seq) || Number.MAX_SAFE_INTEGER) - (Number(b.seq) || Number.MAX_SAFE_INTEGER));
    return true;
  }

  async function markRead() {
    const seq = lastSeq();
    if (!seq || !isOpen || viewMode !== 'chat' || !conversation?.id) return;
    const requestAccount = accountSnapshot();
    try {
      const result = await api('/api/support-chat/read', {
        method: 'POST',
        body: JSON.stringify({ conversationId: conversation.id, lastReadSeq: seq }),
      });
      if (!isAccountCurrent(requestAccount)) return;
      if (result.conversation) {
        conversation = result.conversation;
        upsertHistoryItem(result.conversation);
      }
      unreadCount = Number(result.unreadCount) || 0;
      renderBadges();
    } catch {}
  }

  async function loadConversationsList() {
    const requestAccount = accountSnapshot();
    try {
      const data = await api('/api/support-chat/conversations?limit=40');
      if (!isAccountCurrent(requestAccount)) return;
      conversationsList = Array.isArray(data.items) ? data.items : [];
      unreadCount = Number(data.unreadCount) || 0;
      renderBadges();
      if (viewMode === 'history') renderHistoryView();
    } catch {}
  }

  async function loadUnread({ silent = true } = {}) {
    const requestAccount = accountSnapshot();
    if (!requestAccount) return;
    try {
      const data = await api('/api/support-chat/unread');
      if (!isAccountCurrent(requestAccount)) return;
      const prev = unreadCount;
      unreadCount = Number(data.unreadCount) || 0;
      renderBadges();
      if (!silent && !isOpen && unreadCount > prev) {
        toast('客服回复了你的消息');
      }
      if (isOpen && viewMode === 'chat' && conversation?.id && Number(data.lastMessageSeq) > lastSeq()) {
        await syncIncremental();
      }
    } catch {}
  }

  async function loadConversation({ conversationId = '', initial = false } = {}) {
    const requestAccount = accountSnapshot();
    try {
      const query = new URLSearchParams({ limit: '50' });
      if (conversationId) query.set('conversationId', conversationId);
      const data = await api(`/api/support-chat/conversation?${query}`);
      if (!isAccountCurrent(requestAccount)) return;
      conversation = data.conversation || null;
      messages = Array.isArray(data.items) ? data.items : [];
      hasMore = Boolean(data.hasMore);
      unreadCount = Number(data.totalUnreadCount ?? data.unreadCount) || 0;
      loaded = true;
      if (conversation) upsertHistoryItem(conversation);
      renderBadges();
      renderMessages({ stickBottom: initial || true });
      if (isOpen && viewMode === 'chat' && (conversation?.unreadCount || 0) > 0) void markRead();
    } catch (error) {
      if (isAccountCurrent(requestAccount)) setError(error.message || '消息加载失败，请稍后重试');
    }
  }

  async function syncIncremental() {
    const requestAccount = accountSnapshot();
    if (!conversation?.id) return;
    const after = lastSeq();
    if (!loaded || !after) return loadConversation({ conversationId: conversation.id, initial: false });
    try {
      const data = await api(`/api/support-chat/conversation?conversationId=${encodeURIComponent(conversation.id)}&afterSeq=${after}&limit=100`);
      if (!isAccountCurrent(requestAccount)) return;
      if (data.conversation) {
        conversation = data.conversation;
        upsertHistoryItem(data.conversation);
      }
      let added = false;
      for (const item of data.items || []) {
        if (mergeIncomingMessage(item)) added = true;
      }
      unreadCount = Number(data.totalUnreadCount ?? data.unreadCount) || 0;
      renderBadges();
      if (added) {
        renderMessages();
        if (isOpen && viewMode === 'chat' && !document.hidden) void markRead();
      }
    } catch {}
  }

  async function loadOlderMessages() {
    const before = firstSeq();
    if (!conversation?.id || !before || loadingMore || !hasMore) return;
    const requestAccount = accountSnapshot();
    loadingMore = true;
    renderMessages({ preserveScroll: true });
    try {
      const data = await api(`/api/support-chat/conversation?conversationId=${encodeURIComponent(conversation.id)}&beforeSeq=${before}&limit=50`);
      if (!isAccountCurrent(requestAccount)) return;
      const incoming = Array.isArray(data.items) ? data.items : [];
      const existingIds = new Set(messages.map(m => m.id));
      messages = [...incoming.filter(m => !existingIds.has(m.id)), ...messages];
      hasMore = Boolean(data.hasMore);
    } catch (error) {
      if (isAccountCurrent(requestAccount)) setError(error.message || '加载历史消息失败');
    } finally {
      loadingMore = false;
      if (isAccountCurrent(requestAccount)) renderMessages({ preserveScroll: true });
    }
  }

  function startNewConversation() {
    viewMode = 'chat';
    conversation = null;
    messages = [];
    hasMore = false;
    stagedImages.forEach(item => URL.revokeObjectURL(item.previewUrl));
    stagedImages = [];
    stagedContext = null;
    contextPickerOpen = false;
    setError('');
    renderStaged();
    renderContextPicker();
    renderMessages({ stickBottom: true });
    requestAnimationFrame(() => $('#supportChatInput')?.focus());
  }

  async function resolveCurrentConversation() {
    if (!conversation?.id) return;
    const requestAccount = accountSnapshot();
    try {
      const data = await api(`/api/support-chat/conversations/${encodeURIComponent(conversation.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'resolved' }),
      });
      if (!isAccountCurrent(requestAccount)) return;
      if (data.conversation) {
        conversation = data.conversation;
        upsertHistoryItem(data.conversation);
      }
      if (data.message) mergeIncomingMessage(data.message);
      unreadCount = Number(data.totalUnreadCount) || 0;
      renderBadges();
      renderMessages({ stickBottom: true });
      toast('已标记为已解决');
    } catch (error) {
      if (isAccountCurrent(requestAccount)) setError(error.message || '操作失败，请稍后重试');
    }
  }

  async function hideHistoryConversation(conversationId) {
    const requestAccount = accountSnapshot();
    try {
      const data = await api(`/api/support-chat/conversations/${encodeURIComponent(conversationId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ hidden: true }),
      });
      if (!isAccountCurrent(requestAccount)) return;
      conversationsList = conversationsList.filter(item => item.id !== conversationId);
      if (conversation?.id === conversationId) {
        conversation = null;
        messages = [];
        hasMore = false;
      }
      unreadCount = Number(data.totalUnreadCount) || 0;
      renderBadges();
      renderHistoryView();
      toast('已移除该条记录');
    } catch (error) {
      if (isAccountCurrent(requestAccount)) toast(error.message || '移除失败');
    }
  }

  function disconnectStream() {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = 0;
    if (sse) {
      try { sse.close(); } catch {}
      sse = null;
    }
    liveConnected = false;
    updateConnectionIndicator();
  }

  function connectStream() {
    if (!isOpen || typeof EventSource === 'undefined') return;
    disconnectStream();
    const requestAccount = accountSnapshot();
    const source = new EventSource('/api/support-chat/stream');
    sse = source;

    source.addEventListener('connected', () => {
      if (!isAccountCurrent(requestAccount)) { source.close(); return; }
      liveConnected = true;
      updateConnectionIndicator();
      if (loaded && conversation?.id) void syncIncremental();
    });

    source.addEventListener('message', event => {
      if (!isAccountCurrent(requestAccount)) { source.close(); return; }
      try {
        const data = JSON.parse(event.data || '{}');
        if (typeof data.totalUnreadCount === 'number') unreadCount = data.totalUnreadCount;
        if (data.conversation) upsertHistoryItem(data.conversation);
        const sameConv = conversation && data.conversation?.id === conversation.id;
        if (sameConv) {
          const wasNearBottom = isNearBottom($('#supportChatMessages'));
          const added = mergeIncomingMessage(data.message, data.conversation);
          if (added) {
            renderMessages({ stickBottom: wasNearBottom || data.message?.senderType === 'user' });
            if (isOpen && viewMode === 'chat' && data.message?.senderType === 'admin') void markRead();
          }
        } else if (data.message?.senderType === 'admin') {
          toast('客服回复了你的另一条咨询');
        }
        renderBadges();
      } catch {}
    });

    source.addEventListener('read', event => {
      if (!isAccountCurrent(requestAccount)) return;
      try {
        const data = JSON.parse(event.data || '{}');
        if (data.actor === 'admin' && data.adminLastReadSeq && conversation?.id === data.conversationId) {
          conversation = { ...conversation, adminLastReadSeq: data.adminLastReadSeq };
          renderMessages({ preserveScroll: true });
        } else if (typeof data.totalUnreadCount === 'number') {
          unreadCount = data.totalUnreadCount;
          renderBadges();
        }
      } catch {}
    });

    source.onerror = () => {
      if (sse !== source) return;
      liveConnected = false;
      updateConnectionIndicator();
      try { source.close(); } catch {}
      sse = null;
      if (isOpen && isAccountCurrent(requestAccount)) {
        clearTimeout(sseReconnectTimer);
        sseReconnectTimer = window.setTimeout(() => {
          if (isOpen && isAccountCurrent(requestAccount)) connectStream();
        }, 3000);
      }
    };
  }

  async function uploadImageFiles(fileList) {
    const files = [...(fileList || [])].filter(file => file && file.type?.startsWith('image/'));
    if (!files.length) return;
    setError('');
    const requestAccount = accountSnapshot();
    const remain = MAX_STAGED_IMAGES - stagedImages.length;
    if (remain <= 0) {
      setError(`单条消息最多附带 ${MAX_STAGED_IMAGES} 张图片`);
      return;
    }
    const batch = files.slice(0, remain);
    if (files.length > remain) setError(`最多可附带 ${MAX_STAGED_IMAGES} 张图片，已选取前 ${remain} 张`);

    for (const file of batch) {
      if (file.size > MAX_IMAGE_BYTES) {
        setError(`图片「${file.name || '截图'}」超过 10MB，请压缩后再发`);
        continue;
      }
      const localId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = URL.createObjectURL(file);
      const entry = { localId, previewUrl, attachment: null, uploading: true, error: '' };
      stagedImages.push(entry);
      renderStaged();
      try {
        const query = new URLSearchParams();
        if (file.name) query.set('fileName', file.name);
        if (conversation?.id) query.set('conversationId', conversation.id);
        const result = await api(`/api/support-chat/attachments?${query}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
        });
        if (!isAccountCurrent(requestAccount)) return;
        entry.attachment = result.attachment;
        entry.uploading = false;
      } catch (error) {
        if (!isAccountCurrent(requestAccount)) return;
        entry.uploading = false;
        entry.error = error.message || '图片上传失败';
        stagedImages = stagedImages.filter(item => item.localId !== localId);
        URL.revokeObjectURL(previewUrl);
        setError(entry.error);
      }
      renderStaged();
    }
  }

  async function openContextPicker() {
    contextPickerOpen = !contextPickerOpen;
    renderContextPicker();
    if (!contextPickerOpen) return;
    const requestAccount = accountSnapshot();
    try {
      const data = await api('/api/support-chat/recent-contexts');
      if (!isAccountCurrent(requestAccount)) return;
      recentContexts = data;
      renderContextPicker();
    } catch {
      if (isAccountCurrent(requestAccount)) {
        recentContexts = { generations: [], orders: [] };
        renderContextPicker();
      }
    }
  }

  async function sendDesktopDiagnosticLog() {
    if (sendingLog || !isDesktopLogsAvailable()) return;
    const requestAccount = accountSnapshot();
    sendingLog = true;
    setError('');
    const btn = $('#supportSendLogBtn');
    if (btn) { btn.disabled = true; btn.textContent = '上传日志中…'; }
    try {
      const bundle = await window.guguDesktop.logs.collect();
      if (!bundle?.bytes?.length) throw new Error('暂时没有可上传的客户端日志');
      const query = new URLSearchParams();
      const info = getClientInfo() || {};
      const sync = getSyncInfo() || {};
      query.set('note', '来自在线客服一键诊断日志');
      query.set('contact', '在线客服对话');
      if (info.version) query.set('version', info.version);
      if (info.platform) query.set('platform', `${info.platform}-${info.arch || ''}`);
      if (sync.deviceId) query.set('deviceId', sync.deviceId);
      const uploaded = await api(`/api/support/logs?${query}`, {
        method: 'POST',
        body: new Blob([bundle.bytes], { type: bundle.mimeType }),
        headers: { 'Content-Type': bundle.mimeType },
      });
      if (!isAccountCurrent(requestAccount)) return;
      const result = await api('/api/support-chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversation?.id || '',
          createNew: !conversation?.id,
          body: '我已上传客户端诊断日志，请帮我排查。',
          contextCard: { cardType: 'support_log', logId: uploaded.id },
          client: clientMeta(),
        }),
      });
      if (!isAccountCurrent(requestAccount)) return;
      conversation = result.conversation || conversation;
      mergeIncomingMessage(result.message, result.conversation);
      renderMessages({ stickBottom: true });
      toast(`诊断日志已发送（编号 ${uploaded.reference}）`);
    } catch (error) {
      if (isAccountCurrent(requestAccount)) setError(error.message || '上传诊断日志失败');
    } finally {
      sendingLog = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg><span>诊断日志</span>';
      }
    }
  }

  async function sendMessage(retryPayload = null) {
    if (sending) return;
    setError('');
    const input = $('#supportChatInput');
    const body = retryPayload ? retryPayload.body : String(input?.value || '').trim();
    if (Array.from(body).length > MAX_MESSAGE_CHARS) {
      setError(`单条消息不能超过 ${MAX_MESSAGE_CHARS} 字`);
      return;
    }
    const readyImages = retryPayload
      ? retryPayload.attachments
      : stagedImages.filter(item => item.attachment && !item.error).map(item => item.attachment);
    const contextCard = retryPayload ? retryPayload.contextCard : stagedContext;
    if (!body && !readyImages.length && !contextCard) return;

    const targetConvId = retryPayload ? retryPayload.conversationId : (conversation?.id || '');
    const requestAccount = accountSnapshot();
    const localId = retryPayload?.localId || `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const optimistic = {
      localId,
      seq: 0,
      id: '',
      conversationId: targetConvId,
      senderType: 'user',
      body,
      attachments: readyImages,
      meta: contextCard || {},
      createdAt: new Date().toISOString(),
      pending: true,
      failed: false,
      retryPayload: { localId, conversationId: targetConvId, body, attachments: readyImages, contextCard },
    };

    if (retryPayload) {
      messages = messages.map(m => (m.localId === localId ? optimistic : m));
    } else {
      messages.push(optimistic);
      if (input) { input.value = ''; autoResizeInput(); }
      stagedImages.forEach(item => URL.revokeObjectURL(item.previewUrl));
      stagedImages = [];
      stagedContext = null;
      contextPickerOpen = false;
      renderStaged();
      renderContextPicker();
    }

    sending = true;
    updateSendState();
    renderMessages({ stickBottom: true });

    try {
      const result = await api('/api/support-chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: targetConvId,
          createNew: !targetConvId,
          body,
          attachmentIds: readyImages.map(item => item.id),
          contextCard,
          client: clientMeta(),
        }),
      });
      if (!isAccountCurrent(requestAccount)) return;
      messages = messages.filter(m => m.localId !== localId);
      conversation = result.conversation || conversation;
      mergeIncomingMessage(result.message, result.conversation);
      unreadCount = Number(result.totalUnreadCount) || 0;
      renderBadges();
      renderMessages({ stickBottom: true });
    } catch (error) {
      if (!isAccountCurrent(requestAccount)) return;
      messages = messages.map(m => (m.localId === localId ? { ...m, pending: false, failed: true } : m));
      setError(error.message || '消息发送失败，请重试');
      renderMessages({ preserveScroll: true });
    } finally {
      sending = false;
      updateSendState();
    }
  }

  function openImagePreview(url) {
    const dlg = $('#supportImageLightbox');
    const img = $('#supportImageLightboxImg');
    if (!dlg || !img || !url) return;
    img.src = url;
    if (!dlg.open) dlg.showModal();
  }

  function open({ contextCard = null, prefill = '', trigger = null, createNew = false } = {}) {
    const drawer = $('#supportChatDrawer');
    if (!drawer) return;
    closeNotifications();
    $('#accountMenu')?.classList.add('hidden');
    $('#accountButton')?.setAttribute('aria-expanded', 'false');

    if (createNew) {
      conversation = null;
      messages = [];
      hasMore = false;
    }
    viewMode = 'chat';
    if (contextCard) {
      stagedContext = contextCard;
      renderStaged();
    }
    if (prefill) {
      const input = $('#supportChatInput');
      if (input && !input.value.trim()) {
        input.value = prefill;
        autoResizeInput();
        updateSendState();
      }
    }

    if (!isOpen) {
      restoreFocus = trigger || document.activeElement;
      isOpen = true;
      clearTimeout(closeAnimTimer);
      drawer.classList.remove('is-closing');
      drawer.classList.remove('hidden');
      drawer.setAttribute('aria-hidden', 'false');
      renderBadges();
      const logBtn = $('#supportSendLogBtn');
      if (logBtn) logBtn.classList.toggle('hidden', !isDesktopLogsAvailable());
      void loadConversationsList();
      if (!loaded && !createNew) void loadConversation({ initial: true });
      else {
        renderMessages({ stickBottom: true });
        if (conversation?.id) void syncIncremental();
        if (conversation?.unreadCount > 0) void markRead();
      }
      connectStream();
    } else {
      renderMessages({ stickBottom: true });
    }
    requestAnimationFrame(() => $('#supportChatInput')?.focus());
  }

  function close() {
    const drawer = $('#supportChatDrawer');
    if (!drawer || !isOpen) return;
    isOpen = false;
    contextPickerOpen = false;
    renderContextPicker();
    disconnectStream();
    renderBadges();
    clearTimeout(closeAnimTimer);
    drawer.classList.add('is-closing');
    drawer.setAttribute('aria-hidden', 'true');
    closeAnimTimer = window.setTimeout(() => {
      if (!isOpen) {
        drawer.classList.add('hidden');
        drawer.classList.remove('is-closing');
      }
    }, 150);
    const restore = restoreFocus;
    restoreFocus = null;
    if (restore?.isConnected && !restore.disabled) restore.focus();
  }

  function toggle(trigger) {
    if (isOpen) close();
    else open({ trigger });
  }

  function startBackgroundPolling() {
    clearInterval(pollTimer);
    pollTimer = window.setInterval(() => {
      if (!document.hidden && activeAccount && isAccountCurrent(activeAccount)) {
        void loadUnread({ silent: false });
      }
    }, POLL_UNREAD_MS);
  }

  function onAccountEnter() {
    activeAccount = accountSnapshot();
    loaded = false;
    viewMode = 'chat';
    conversation = null;
    conversationsList = [];
    messages = [];
    unreadCount = 0;
    recentContexts = null;
    renderBadges();
    void loadUnread({ silent: true });
    startBackgroundPolling();
  }

  function reset() {
    clearInterval(pollTimer);
    pollTimer = 0;
    clearTimeout(closeAnimTimer);
    disconnectStream();
    isOpen = false;
    viewMode = 'chat';
    loaded = false;
    hasMore = false;
    sending = false;
    unreadCount = 0;
    conversation = null;
    conversationsList = [];
    messages = [];
    stagedImages.forEach(item => URL.revokeObjectURL(item.previewUrl));
    stagedImages = [];
    stagedContext = null;
    contextPickerOpen = false;
    recentContexts = null;
    activeAccount = null;
    const drawer = $('#supportChatDrawer');
    if (drawer) {
      drawer.classList.add('hidden');
      drawer.classList.remove('is-closing');
      drawer.setAttribute('aria-hidden', 'true');
    }
    const input = $('#supportChatInput');
    if (input) { input.value = ''; autoResizeInput(); }
    renderStaged();
    renderContextPicker();
    renderViewChrome();
    renderBadges();
  }

  function init() {
    if (bound) return;
    const drawer = $('#supportChatDrawer');
    if (!drawer) return;
    bound = true;

    const railBtn = $('#supportChatButton');
    if (railBtn) railBtn.addEventListener('click', event => { event.stopPropagation(); toggle(railBtn); });

    const menuBtn = $('#accountSupportButton');
    if (menuBtn) menuBtn.addEventListener('click', event => { event.stopPropagation(); open({ trigger: $('#accountButton') }); });

    $('#supportChatClose')?.addEventListener('click', close);

    const dockToggle = $('#supportChatDockToggle');
    const savedDock = (() => { try { return localStorage.getItem('gugu_support_dock') || 'left'; } catch { return 'left'; } })();
    if (savedDock === 'right') drawer.classList.add('is-dock-right');
    dockToggle?.addEventListener('click', () => {
      const right = drawer.classList.toggle('is-dock-right');
      try { localStorage.setItem('gugu_support_dock', right ? 'right' : 'left'); } catch {}
    });

    // 历史列表 / 新建对话切换
    $('#supportChatHistoryBtn')?.addEventListener('click', () => {
      viewMode = viewMode === 'history' ? 'chat' : 'history';
      renderViewChrome();
      if (viewMode === 'history') {
        renderHistoryView();
        void loadConversationsList();
      } else {
        renderMessages({ stickBottom: false });
      }
    });
    $('#supportChatNewBtn')?.addEventListener('click', startNewConversation);

    $('#supportChatSessionBar')?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-session-resolve]')) void resolveCurrentConversation();
      else if (target.closest('[data-session-new]')) startNewConversation();
    });

    $('#supportChatHistoryView')?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-history-new]')) { startNewConversation(); return; }
      const delBtn = target.closest('[data-hide-conv]');
      if (delBtn) { void hideHistoryConversation(delBtn.dataset.hideConv); return; }
      const openBtn = target.closest('[data-open-conv]');
      if (openBtn) {
        viewMode = 'chat';
        renderViewChrome();
        void loadConversation({ conversationId: openBtn.dataset.openConv, initial: true });
      }
    });

    const input = $('#supportChatInput');
    const fileInput = $('#supportImageFileInput');
    if (input) {
      input.addEventListener('input', () => { autoResizeInput(); updateSendState(); setError(''); });
      input.addEventListener('compositionstart', () => { isComposing = true; });
      input.addEventListener('compositionend', () => { isComposing = false; });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !isComposing && !event.isComposing) {
          event.preventDefault();
          void sendMessage();
        }
      });
      input.addEventListener('paste', event => {
        const items = [...(event.clipboardData?.items || [])];
        const imageFiles = items.filter(item => item.kind === 'file' && item.type?.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
        if (imageFiles.length) {
          event.preventDefault();
          void uploadImageFiles(imageFiles);
        }
      });
    }

    $('#supportChatSend')?.addEventListener('click', () => { void sendMessage(); });
    $('#supportAttachImageBtn')?.addEventListener('click', () => { fileInput?.click(); });
    fileInput?.addEventListener('change', () => {
      if (fileInput.files?.length) void uploadImageFiles(fileInput.files);
      fileInput.value = '';
    });
    $('#supportAttachContextBtn')?.addEventListener('click', () => { void openContextPicker(); });
    $('#supportSendLogBtn')?.addEventListener('click', () => { void sendDesktopDiagnosticLog(); });
    $('#supportChatJump')?.addEventListener('click', () => { scrollToBottom({ smooth: true }); });

    // 拖拽上传截图
    let dragDepth = 0;
    drawer.addEventListener('dragenter', event => {
      if (viewMode !== 'chat' || ![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
      dragDepth += 1;
      drawer.classList.add('is-dragover');
    });
    drawer.addEventListener('dragover', event => {
      if (viewMode !== 'chat' || ![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
    });
    drawer.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) drawer.classList.remove('is-dragover');
    });
    drawer.addEventListener('drop', event => {
      event.preventDefault();
      dragDepth = 0;
      drawer.classList.remove('is-dragover');
      if (viewMode === 'chat' && event.dataTransfer?.files?.length) void uploadImageFiles(event.dataTransfer.files);
    });

    const list = $('#supportChatMessages');
    list?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('#supportChatLoadMore')) { void loadOlderMessages(); return; }
      const topicBtn = target.closest('[data-support-topic]');
      if (topicBtn) {
        const topic = QUICK_TOPICS.find(t => t.id === topicBtn.dataset.supportTopic);
        if (topic && input) {
          if (topic.prefix) input.value = topic.prefix;
          autoResizeInput();
          updateSendState();
          input.focus();
          if (topic.openContexts && !contextPickerOpen) void openContextPicker();
        }
        return;
      }
      const previewBtn = target.closest('[data-preview-image]');
      if (previewBtn) { openImagePreview(previewBtn.dataset.previewImage); return; }
      const retryBtn = target.closest('[data-retry-local]');
      if (retryBtn) {
        const failed = messages.find(m => m.localId === retryBtn.dataset.retryLocal);
        if (failed?.retryPayload) void sendMessage(failed.retryPayload);
      }
    });
    list?.addEventListener('scroll', () => {
      if (isNearBottom(list)) $('#supportChatJump')?.classList.add('hidden');
    });

    $('#supportChatStaged')?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-remove-context]')) {
        stagedContext = null;
        renderStaged();
        return;
      }
      const delImg = target.closest('[data-remove-image]');
      if (delImg) {
        const id = delImg.dataset.removeImage;
        const found = stagedImages.find(item => item.localId === id);
        if (found) URL.revokeObjectURL(found.previewUrl);
        stagedImages = stagedImages.filter(item => item.localId !== id);
        renderStaged();
      }
    });

    $('#supportContextPicker')?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-close-picker]')) {
        contextPickerOpen = false;
        renderContextPicker();
        return;
      }
      const opt = target.closest('[data-pick-context]');
      if (opt && recentContexts) {
        const [kind, idxText] = String(opt.dataset.pickContext || '').split(':');
        const idx = Number(idxText);
        const card = kind === 'g' ? recentContexts.generations?.[idx] : recentContexts.orders?.[idx];
        if (card) {
          stagedContext = card;
          contextPickerOpen = false;
          renderStaged();
          renderContextPicker();
          input?.focus();
        }
      }
    });

    const lightbox = $('#supportImageLightbox');
    $('#supportImageLightboxClose')?.addEventListener('click', () => lightbox?.close());
    lightbox?.addEventListener('click', event => { if (event.target === lightbox) lightbox.close(); });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && isOpen && !lightbox?.open) close();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && activeAccount && isAccountCurrent(activeAccount)) {
        if (isOpen && viewMode === 'chat' && conversation?.id) void syncIncremental();
        else void loadUnread({ silent: false });
      }
    });
  }

  return Object.freeze({ init, open, close, toggle, onAccountEnter, reset, loadUnread });
}
