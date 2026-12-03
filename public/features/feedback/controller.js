// 建议与需求：账户菜单里的反馈弹窗，以及“我的反馈”处理进度。
export const FEEDBACK_CATEGORIES = Object.freeze([
  { value:'suggestion', label:'功能建议', placeholder:'哪里用起来不顺手，或者希望怎样改进？' },
  { value:'feature', label:'新功能需求', placeholder:'希望增加什么功能？用来完成什么创作？' },
  { value:'model', label:'模型需求', placeholder:'想用哪个模型？主要用来生成什么内容？' },
  { value:'bug', label:'问题反馈', placeholder:'遇到了什么问题？大概在什么时间、哪个页面出现？' },
]);
export const FEEDBACK_STATUS_LABELS = Object.freeze({ new:'已收到', reviewing:'评估中', planned:'已采纳', done:'已上线', declined:'暂不考虑' });
export const FEEDBACK_MIN_LENGTH = 5;
export const FEEDBACK_MAX_LENGTH = 2000;

const categoryLabel = value => FEEDBACK_CATEGORIES.find(item => item.value === value)?.label || '建议';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));

export function feedbackContentError(value) {
  const length = Array.from(String(value || '').trim()).length;
  if (!length) return '请写下你的建议或需求';
  if (length < FEEDBACK_MIN_LENGTH) return `请至少写 ${FEEDBACK_MIN_LENGTH} 个字，方便我们理解你的想法`;
  if (length > FEEDBACK_MAX_LENGTH) return `内容不能超过 ${FEEDBACK_MAX_LENGTH} 个字`;
  return '';
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function feedbackHistoryMarkup(items = []) {
  if (!items.length) return '<p class="feedback-history-empty">还没有提交过建议</p>';
  return items.map(item => `<article class="feedback-history-item">
    <header><span>${escapeHtml(categoryLabel(item.category))} · ${escapeHtml(formatDate(item.createdAt))}</span><b class="feedback-status is-${escapeHtml(item.status)}">${escapeHtml(FEEDBACK_STATUS_LABELS[item.status] || '已收到')}</b></header>
    <p>${escapeHtml(item.content)}</p>
    ${item.replied ? '<small>我们已回复你，请在消息通知中查看</small>' : ''}
  </article>`).join('');
}

export function createFeedbackController({ api, toast, closeNotifications = () => {}, getClientInfo = () => ({}) } = {}) {
  let restoreFocus = null;
  let category = FEEDBACK_CATEGORIES[0].value;
  let historyRequest = 0;

  const $ = selector => document.querySelector(selector);

  function setError(message = '') {
    const element = $('#feedbackError');
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('hidden', !message);
  }

  function updateCount() {
    const count = Array.from($('#feedbackContent')?.value || '').length;
    const element = $('#feedbackCount');
    if (element) element.textContent = `${count} / ${FEEDBACK_MAX_LENGTH}`;
  }

  function selectCategory(value) {
    const selected = FEEDBACK_CATEGORIES.find(item => item.value === value) || FEEDBACK_CATEGORIES[0];
    category = selected.value;
    document.querySelectorAll('[data-feedback-category]').forEach(button => {
      const active = button.dataset.feedbackCategory === category;
      button.classList.toggle('selected', active);
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    const textarea = $('#feedbackContent');
    if (textarea) textarea.placeholder = selected.placeholder;
  }

  async function loadHistory() {
    const list = $('#feedbackHistoryList');
    const summary = $('#feedbackHistoryCount');
    if (!list) return;
    const request = ++historyRequest;
    list.innerHTML = '<p class="feedback-history-empty">正在加载…</p>';
    try {
      const { items = [] } = await api('/api/feedback/mine');
      if (request !== historyRequest) return;
      list.innerHTML = feedbackHistoryMarkup(items);
      if (summary) summary.textContent = items.length ? `${items.length}` : '';
    } catch {
      if (request !== historyRequest) return;
      list.innerHTML = '<p class="feedback-history-empty">暂时无法加载，请稍后再试</p>';
    }
  }

  function closeDialog() {
    const dialog = $('#feedbackDialog');
    if (dialog?.open) dialog.close();
  }

  function openDialog() {
    const dialog = $('#feedbackDialog');
    if (!dialog || dialog.open) return;
    restoreFocus = $('#accountButton');
    closeNotifications();
    $('#accountMenu')?.classList.add('hidden');
    $('#accountButton')?.setAttribute('aria-expanded', 'false');
    setError();
    selectCategory(category);
    updateCount();
    const submit = $('#submitFeedback');
    submit.disabled = false;
    submit.textContent = '提交';
    $('#feedbackHistory').open = false;
    void loadHistory();
    dialog.showModal();
    requestAnimationFrame(() => $('#feedbackContent')?.focus());
  }

  function clientInfo() {
    const info = getClientInfo() || {};
    return { platform:info.platform ? `${info.platform}${info.arch ? `-${info.arch}` : ''}` : 'web', appVersion:info.version || '' };
  }

  async function submit(event) {
    event.preventDefault();
    setError();
    const content = $('#feedbackContent').value.trim();
    const contentError = feedbackContentError(content);
    if (contentError) { setError(contentError); $('#feedbackContent').focus(); return; }
    const button = $('#submitFeedback');
    button.disabled = true;
    button.textContent = '提交中…';
    try {
      await api('/api/feedback', { method:'POST', body:JSON.stringify({ category, content, contact:$('#feedbackContact').value.trim(), client:clientInfo() }) });
      $('#feedbackContent').value = '';
      $('#feedbackContact').value = '';
      updateCount();
      toast('已收到，感谢你的建议');
      closeDialog();
    } catch (error) {
      setError(error.message || '提交失败，请稍后再试');
      button.disabled = false;
      button.textContent = '提交';
    }
  }

  function moveCategory(event) {
    const offsets = { ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1 };
    if (!(event.key in offsets)) return;
    event.preventDefault();
    const index = FEEDBACK_CATEGORIES.findIndex(item => item.value === category);
    const next = FEEDBACK_CATEGORIES[(index + offsets[event.key] + FEEDBACK_CATEGORIES.length) % FEEDBACK_CATEGORIES.length];
    selectCategory(next.value);
    document.querySelector(`[data-feedback-category="${next.value}"]`)?.focus();
  }

  function init() {
    const dialog = $('#feedbackDialog');
    const button = $('#feedbackButton');
    if (!dialog || !button || dialog.dataset.bound === 'true') return;
    button.onclick = event => { event.stopPropagation(); openDialog(); };
    $('#closeFeedback').onclick = closeDialog;
    $('#cancelFeedback').onclick = closeDialog;
    document.querySelectorAll('[data-feedback-category]').forEach(item => { item.onclick = () => selectCategory(item.dataset.feedbackCategory); });
    $('#feedbackCategories')?.addEventListener('keydown', moveCategory);
    $('#feedbackContent').addEventListener('input', () => { updateCount(); setError(); });
    $('#feedbackForm').addEventListener('submit', submit);
    dialog.addEventListener('click', event => { if (event.target === dialog) closeDialog(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
    dialog.addEventListener('close', () => {
      const restore = restoreFocus;
      restoreFocus = null;
      setError();
      requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); });
    });
    dialog.dataset.bound = 'true';
  }

  return Object.freeze({ init, open:openDialog });
}
