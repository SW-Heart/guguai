// Message center for the API platform: the bell in the top bar, its panel and
// the message dialog. Messages are the same announcements the GuGu AI client shows.
//
// Rules (kept in step with the client):
// - unread messages pop up once after sign-in, at most MAX_DIALOG_MESSAGES in a row;
// - a message that arrives while the page is open waits for the next page switch,
//   so it never interrupts work on the current page;
// - a message counts as read once it is shown; "稍后再看" leaves the rest unread;
// - nothing pops up over another open dialog.
import { $, $$, api, escapeHtml, formatTime, state, toast } from './core.js?v=10';

const MAX_DIALOG_MESSAGES = 4;
const POLL_DELAY = 60_000;
// A failed full message is asked for again after these waits, so a short
// outage does not leave the dialog on its cut-off preview.
const FULL_RETRY_DELAYS = [1_000, 2_000, 4_000, 8_000, 15_000];

const ICONS = Object.freeze({
  checkAll:'<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
  bell:'<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  inbox:'<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
});
const svg = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const notice = {
  items:[],
  unread:0,
  filter:'all',
  loaded:false,
  error:false,
  session:0,
  timer:0,
  autoShown:false,
  knownIds:null,
  arrivedIds:new Set(),
  queue:[],
  index:0,
  openId:'',
  restoreFocus:null,
};
const fullRequests = new Map();

const countText = count => (count > 99 ? '99+' : String(Math.max(0, count)));

function relativeTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const today = new Date();
  const time = date.toLocaleTimeString('zh-CN', { hour:'2-digit', minute:'2-digit', hour12:false });
  if (date.toDateString() === today.toDateString()) return `今天 ${time}`;
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
  const pad = number => String(number).padStart(2, '0');
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()}-${day}`;
}

const previewText = item => String(item?.contentText || '').replace(/\s+/g, ' ').trim();

function contentMarkup(item) {
  if (item?.contentHtml) return String(item.contentHtml);
  return `<p>${escapeHtml(item?.contentText || '').replace(/\n/g, '<br>')}</p>`;
}

// ---------------------------------------------------------------- render

function renderBell() {
  const badge = $('#noticeBadge');
  const button = $('#noticeButton');
  badge.textContent = countText(notice.unread);
  badge.hidden = notice.unread === 0;
  button.classList.toggle('has-unread', notice.unread > 0);
  button.setAttribute('aria-label', notice.unread ? `消息通知，${notice.unread} 条未读` : '消息通知');
}

function renderPanel() {
  const list = $('#noticeList');
  $('#noticeSummary').textContent = notice.unread ? `${countText(notice.unread)} 条未读` : '全部已读';
  $('#noticeReadAll').disabled = notice.unread === 0;
  $$('#noticeFilter [data-notice-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.noticeFilter === notice.filter)));
  $('#noticeUnreadTabCount').textContent = notice.unread ? countText(notice.unread) : '';
  const items = notice.filter === 'unread' ? notice.items.filter(item => !item.isRead) : notice.items;
  if (!notice.loaded) {
    list.innerHTML = notice.error
      ? `<div class="notice-empty">${svg('inbox')}<b>消息加载失败</b><button class="secondary-button compact" type="button" data-notice-retry>重新加载</button></div>`
      : '<div class="notice-loading" aria-label="正在加载"><i></i><i></i><i></i></div>';
    return;
  }
  if (!items.length) {
    list.innerHTML = `<div class="notice-empty">${svg(notice.filter === 'unread' ? 'checkAll' : 'inbox')}<b>${notice.filter === 'unread' ? '没有未读消息' : '暂无消息'}</b><span>${notice.filter === 'unread' ? '所有消息都已读完' : '平台公告和通知会出现在这里'}</span></div>`;
    return;
  }
  list.innerHTML = items.map(item => `<button type="button" class="notice-item${item.isRead ? '' : ' is-unread'}" data-notice-id="${escapeHtml(item.id)}">
      <span class="notice-item-dot" aria-hidden="true"></span>
      <span class="notice-item-main"><span class="notice-item-top"><b>${escapeHtml(item.title)}</b><time datetime="${escapeHtml(item.publishedAt || '')}" title="${escapeHtml(formatTime(item.publishedAt))}">${escapeHtml(relativeTime(item.publishedAt))}</time></span><span class="notice-item-text">${escapeHtml(previewText(item)) || '查看详情'}</span></span>
      ${item.isRead ? '' : '<span class="visually-hidden">未读</span>'}
    </button>`).join('');
}

function render() {
  renderBell();
  if (!$('#noticePanel').hidden) renderPanel();
}

// ---------------------------------------------------------------- panel

function setPanel(open) {
  const panel = $('#noticePanel');
  if (open === !panel.hidden) return;
  panel.hidden = !open;
  $('#noticeButton').setAttribute('aria-expanded', String(open));
  if (open) {
    renderPanel();
    void load();
  }
}

export function closeNoticePanel() { setPanel(false); }

// ---------------------------------------------------------------- data

const isCurrent = session => session === notice.session && Boolean(state.user);

async function load() {
  const session = notice.session;
  try {
    const result = await api('/api/notifications?limit=200&view=summary');
    if (!isCurrent(session)) return;
    const full = new Map(notice.items.filter(item => item.contentHtml).map(item => [item.id, item]));
    notice.items = (Array.isArray(result.items) ? result.items : []).map(item => {
      const previous = full.get(item.id);
      return previous && previous.updatedAt === item.updatedAt ? { ...item, contentHtml:previous.contentHtml, contentText:previous.contentText, summary:false } : item;
    });
    notice.unread = Number(result.unreadCount) || 0;
    notice.loaded = true;
    notice.error = false;
    trackArrivals();
    render();
    prefetchUnread();
    if (!notice.autoShown) {
      notice.autoShown = true;
      openUnread(notice.items.filter(item => !item.isRead));
    }
  } catch {
    if (!isCurrent(session)) return;
    notice.error = !notice.loaded;
    render();
  }
}

function trackArrivals() {
  const ids = notice.items.map(item => item.id);
  if (notice.knownIds) {
    for (const item of notice.items) if (!notice.knownIds.has(item.id) && !item.isRead) notice.arrivedIds.add(item.id);
  }
  notice.knownIds = new Set(ids);
  notice.arrivedIds = new Set([...notice.arrivedIds].filter(id => notice.knownIds.has(id)));
}

async function loadFull(id, session) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await api(`/api/notifications/${encodeURIComponent(id)}`); }
    catch (error) {
      if ([401, 403, 404].includes(Number(error?.status)) || attempt >= FULL_RETRY_DELAYS.length) throw error;
      await new Promise(resolve => { setTimeout(resolve, FULL_RETRY_DELAYS[attempt]); });
      if (!isCurrent(session)) return null;
    }
  }
}

function fetchFull(item) {
  const key = `${item.id}:${item.updatedAt || ''}`;
  if (fullRequests.has(key)) return fullRequests.get(key);
  const session = notice.session;
  const request = loadFull(item.id, session)
    .then(result => (result?.item?.contentHtml && isCurrent(session) ? { contentHtml:result.item.contentHtml, contentText:result.item.contentText } : null))
    .catch(() => null)
    .then(full => {
      if (!full) fullRequests.delete(key);
      if (full) {
        Object.assign(item, full, { summary:false });
        const current = notice.items.find(entry => entry.id === item.id && entry.updatedAt === item.updatedAt);
        if (current && current !== item) Object.assign(current, full, { summary:false });
      }
      return full;
    });
  fullRequests.set(key, request);
  return request;
}

function prefetchUnread() {
  notice.items.filter(item => !item.isRead && !item.contentHtml).slice(0, MAX_DIALOG_MESSAGES).forEach(item => { void fetchFull(item); });
}

async function markRead(id) {
  const item = notice.items.find(entry => entry.id === id);
  if (!item || item.isRead) return;
  const session = notice.session;
  item.isRead = true;
  notice.unread = Math.max(0, notice.unread - 1);
  render();
  try {
    const result = await api(`/api/notifications/${encodeURIComponent(id)}/read`, { method:'POST', body:{} });
    if (isCurrent(session) && Number.isFinite(Number(result?.unreadCount))) { notice.unread = Number(result.unreadCount); render(); }
  } catch {
    if (!isCurrent(session)) return;
    item.isRead = false;
    notice.unread += 1;
    render();
    toast('消息状态更新失败，请稍后重试');
  }
}

async function markAllRead() {
  if (!notice.unread) return;
  const session = notice.session;
  const previous = notice.items.map(item => [item, item.isRead]);
  const previousUnread = notice.unread;
  notice.items.forEach(item => { item.isRead = true; });
  notice.unread = 0;
  render();
  try {
    await api('/api/notifications/read-all', { method:'POST', body:{} });
    if (isCurrent(session)) toast('已全部标为已读');
  } catch {
    if (!isCurrent(session)) return;
    previous.forEach(([item, isRead]) => { item.isRead = isRead; });
    notice.unread = previousUnread;
    render();
    toast('消息状态更新失败，请稍后重试');
  }
}

// ---------------------------------------------------------------- dialog

function showMessage() {
  const item = notice.queue[notice.index];
  const dialog = $('#noticeDialog');
  const body = $('#noticeDialogBody');
  notice.openId = item.id;
  $('#noticeDialogTitle').textContent = item.title || '消息通知';
  const time = $('#noticeDialogTime');
  time.textContent = formatTime(item.publishedAt);
  time.dateTime = item.publishedAt || '';
  body.innerHTML = contentMarkup(item);
  body.scrollTop = 0;
  const multiple = notice.queue.length > 1;
  const last = notice.index >= notice.queue.length - 1;
  $('#noticeDialogStep').hidden = !multiple;
  $('#noticeDialogStep').textContent = multiple ? `第 ${notice.index + 1} 条，共 ${notice.queue.length} 条` : '';
  $('#noticeDialogDots').hidden = !multiple;
  $('#noticeDialogDots').innerHTML = multiple ? notice.queue.map((_, index) => `<i class="${index === notice.index ? 'is-current' : index < notice.index ? 'is-done' : ''}"></i>`).join('') : '';
  $('#noticeDialogDone').textContent = last ? '知道了' : '下一条';
  $('#noticeDialogLater').hidden = last;
  dialog.classList.remove('is-switching');
  void dialog.offsetWidth;
  dialog.classList.add('is-switching');
  if (!item.contentHtml) {
    void fetchFull(item).then(full => {
      if (full && notice.openId === item.id && dialog.open) body.innerHTML = contentMarkup(item);
    });
  }
  void markRead(item.id);
}

function openMessages(items, trigger = null) {
  if (!items.length) return false;
  const dialog = $('#noticeDialog');
  notice.restoreFocus = trigger || document.activeElement;
  notice.queue = items.slice(0, MAX_DIALOG_MESSAGES);
  notice.index = 0;
  showMessage();
  if (!dialog.open) dialog.showModal();
  return true;
}

const anotherDialogOpen = () => $$('dialog[open]').length > 0;

function openUnread(items) {
  if (!items.length || anotherDialogOpen() || document.hidden) return false;
  return openMessages(items);
}

function next() {
  if (notice.index >= notice.queue.length - 1) { $('#noticeDialog').close(); return; }
  notice.index += 1;
  showMessage();
}

// ---------------------------------------------------------------- lifecycle

function schedulePoll() {
  clearTimeout(notice.timer);
  notice.timer = setTimeout(async () => {
    if (!state.user) return;
    if (!document.hidden) await load();
    schedulePoll();
  }, POLL_DELAY);
}

/** Starts the message center for the signed-in account. */
export function startNotices() {
  stopNotices();
  notice.session += 1;
  void load();
  schedulePoll();
}

/** Clears everything when the account signs out. */
export function stopNotices() {
  clearTimeout(notice.timer);
  notice.session += 1;
  Object.assign(notice, { items:[], unread:0, filter:'all', loaded:false, error:false, autoShown:false, knownIds:null, arrivedIds:new Set(), queue:[], index:0, openId:'' });
  fullRequests.clear();
  setPanel(false);
  if ($('#noticeDialog').open) $('#noticeDialog').close();
  renderBell();
}

/** Called after every page switch: messages that came in meanwhile show up now. */
export function noticePageChanged() {
  setPanel(false);
  if (!notice.arrivedIds.size) return;
  const items = notice.items.filter(item => !item.isRead && notice.arrivedIds.has(item.id));
  if (openUnread(items)) notice.arrivedIds = new Set();
}

export function initNotices() {
  const button = $('#noticeButton');
  const panel = $('#noticePanel');
  const dialog = $('#noticeDialog');
  const center = $('.notice-center');
  button.addEventListener('click', () => setPanel(panel.hidden));
  panel.addEventListener('click', event => {
    const filter = event.target.closest('[data-notice-filter]');
    if (filter) { notice.filter = filter.dataset.noticeFilter; renderPanel(); return; }
    if (event.target.closest('#noticeReadAll')) { void markAllRead(); return; }
    if (event.target.closest('[data-notice-retry]')) { notice.error = false; renderPanel(); void load(); return; }
    const entry = event.target.closest('[data-notice-id]');
    if (!entry) return;
    const item = notice.items.find(candidate => candidate.id === entry.dataset.noticeId);
    if (!item) return;
    setPanel(false);
    openMessages([item], button);
  });
  document.addEventListener('click', event => {
    // The path is fixed at dispatch, so a click that re-rendered the list still counts as inside.
    if (!panel.hidden && !event.composedPath().includes(center)) setPanel(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { setPanel(false); button.focus(); }
  });
  $('#noticeDialogDone').addEventListener('click', next);
  $('#noticeDialogLater').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    notice.openId = '';
    notice.queue = [];
    notice.index = 0;
    const target = notice.restoreFocus;
    notice.restoreFocus = null;
    requestAnimationFrame(() => { if (target?.isConnected && !target.disabled && !$('#appShell').hidden) target.focus(); });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.user) void load();
  });
  renderBell();
}
