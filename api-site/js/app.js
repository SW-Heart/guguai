// GuGu AI 开放平台: public pages, sign-in, routing, overview, model plaza, keys, logs and top-up.
import { $, $$, api, copyText, escapeHtml, formatDate, formatNumber, formatTime, hooks, loadCatalog, loadKeyList, defaultSeconds, modelFacts, priceUnit, modelLogoHtml, modelModeText, modelName, populateFilters, state, taskStatusText, toast, typeLabel } from './core.js?v=11';
import { mountSampleWidget, refreshSampleTabs, renderSampleTabs, sampleWidgetHtml, setSampleScenario } from './docs.js?v=25';
import { initDocs, openDocsSearch, renderDocs } from './docs-view.js?v=16';
import { hydrateIcons, icon } from './icons.js?v=2';
import { loadTasks, openTask, paramSummary, renderUsage, setUsageMetric, setUsageRange, statusBadge, stopTaskPolling } from './insights.js?v=15';
import { enhanceSelects, syncSelects } from './select.js?v=2';
import { startLoginDemo, stopLoginDemo } from './login-demo.js?v=2';
import { initNotices, noticePageChanged, startNotices, stopNotices } from './notifications.js?v=9';
import { pauseHome, renderHome } from './home.js?v=2';
import { PAGE_META, fullTitle } from './page-meta.js?v=1';
import { modelCard } from './plaza.js?v=1';
import { initBalanceAlert, loadBalanceAlert, renderAlertStatus } from './balance-alert.js?v=2';
import { closeClientMenu, initClientDownload, updateCreatorCard } from './client-download.js?v=1';

const VIEWS = Object.freeze({
  '/':{ title:'', public:true, render:() => renderHome() },
  '/dashboard':{ title:'概览', render:() => renderOverview() },
  '/models':{ title:'模型广场', public:true, render:() => renderModels() },
  '/docs':{ title:'接口文档', public:true, render:() => renderDocs(currentPath(), { redirect:path => { history.replaceState({}, '', path); route(); } }) },
  '/keys':{ title:'API 密钥', render:() => loadKeys() },
  '/tasks':{ title:'任务记录', render:() => loadTasks({ reset:true }) },
  '/usage':{ title:'用量统计', render:() => renderUsage() },
  '/logs':{ title:'调用日志', render:() => loadLogs({ reset:true }) },
  '/billing':{ title:'充值', render:() => renderBilling() },
});
Object.assign(state, { logCursor:null, loginMode:'sms', payOrder:null, replacedPayOrders:[], payTimer:null, editingKeyId:null, sessionReady:false, createKeyNext:false });

// ---------------------------------------------------------------- screens

// Home, models and docs are open to everyone; console pages ask guests to
// sign in at their own address, so signing in lands on the page they wanted.
function showScreen(name) {
  document.body.dataset.screen = name;
  $('#bootScreen').hidden = name !== 'boot';
  $('#authScreen').hidden = name !== 'guest';
  $('#appShell').hidden = name !== 'app';
}

function showLogin() {
  stopPayPolling();
  state.payOrder = null;
  state.replacedPayOrders = [];
  stopTaskPolling();
  closeAccountMenu();
  closeClientMenu();
  $$('dialog[open]').forEach(dialog => dialog.close());
  $('#loginSub').textContent = state.createKeyNext ? '登录后即可创建 API 密钥' : '使用 GuGu AI 账号登录';
  showScreen('guest');
  startLoginDemo('#authDemo');
  document.title = '登录 · GuGu AI 开放平台';
  refreshCaptcha();
  loadCatalog().then(models => {
    if (models.length) $('#authModelCount').textContent = String(models.length);
  }).catch(() => {});
  setTimeout(() => $(state.loginMode === 'sms' ? '[name="phone"]' : '[name="identifier"]', $('#loginForm'))?.focus(), 50);
}

function signedIn() {
  renderAccount();
  route();
  startNotices();
  if (state.createKeyNext && currentPath() === '/keys') openKeyDialog();
  state.createKeyNext = false;
}

// ---------------------------------------------------------------- account

function renderAccount() {
  $('.account-menu').hidden = !state.user;
  if (!state.user) return;
  const name = state.user.displayName || state.user.username || 'GuGu AI 用户';
  $('#accountName').textContent = name;
  $('#accountFullName').textContent = name;
  $('#accountMeta').textContent = state.user.phone ? `手机号 ${state.user.phone}` : (state.user.username ? `账号 ${state.user.username}` : '');
  $('#accountAvatar').textContent = Array.from(name)[0].toUpperCase();
  renderBalance();
}

function renderBalance() {
  const value = state.wallet ? Number(state.wallet.available ?? state.wallet.balance) : null;
  const available = value === null ? '—' : formatNumber(value, 2);
  $('#headerBalance').textContent = available;
  $('#billingBalance').textContent = available;
  $('#billingYuan').textContent = value === null ? '' : `约合 ¥${formatNumber(value * 0.1, 2)}`;
  renderAlertStatus();
}

async function refreshWallet() {
  if (!state.user) return;
  try {
    state.wallet = await api('/api/credits');
    renderBalance();
  } catch { /* the header keeps the last value */ }
}

async function loadSession() {
  try {
    state.user = (await api('/api/auth/me', { quiet:true })).user;
  } catch { state.user = null; }
  if (state.user) await refreshWallet();
}

function signedOut() {
  state.user = null;
  state.wallet = null;
  state.keys = [];
  stopNotices();
  renderAccount();
  route();
}
hooks.onSignedOut = () => { signedOut(); toast('登录已过期，请重新登录'); };

function closeAccountMenu() {
  $('#accountPopover').hidden = true;
  $('#accountButton').setAttribute('aria-expanded', 'false');
}

function toggleAccountMenu() {
  const open = $('#accountPopover').hidden;
  $('#accountPopover').hidden = !open;
  $('#accountButton').setAttribute('aria-expanded', String(open));
  if (open) $('#accountPopover [role="menuitem"]').focus();
}

// ---------------------------------------------------------------- routing

const currentPath = () => location.pathname.replace(/(.)\/+$/, '$1');

function navigate(path) {
  $$('dialog[open]').forEach(dialog => dialog.close());
  const [pathname, hash = ''] = path.split('#');
  if (pathname + (hash ? `#${hash}` : '') !== location.pathname + location.hash) history.pushState({}, '', path);
  route();
  if (!hash) window.scrollTo({ top:0 });
}

function route() {
  const path = currentPath().startsWith('/docs/') ? '/docs' : currentPath();
  const view = VIEWS[path];
  const open = !view || Boolean(view.public);
  if (path !== '/keys') state.createKeyNext = false;
  if (path !== '/') { pauseHome(); stopLoginDemo(); }
  if (!open && !state.user) {
    if (state.sessionReady) showLogin(); else showScreen('boot');
    return;
  }
  showScreen('app');
  $('#appShell').classList.toggle('is-public', open);
  $('#appShell').classList.toggle('is-home', path === '/');
  const shown = view ? path : 'not-found';
  $$('.view').forEach(element => { element.hidden = element.dataset.view !== shown; });
  $$('.side-nav [data-route], .top-nav [data-route]').forEach(link => {
    const active = link.dataset.route === path;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  // Pages inside the docs name themselves once drawn.
  if (path !== '/docs' || currentPath() === '/docs') document.title = fullTitle(PAGE_META[path]?.title || (view ? view.title : '页面不存在'));
  setMenu(false);
  closeAccountMenu();
  closeClientMenu();
  if (path !== '/tasks') stopTaskPolling();
  $('#appShell').classList.toggle('is-docs', path === '/docs');
  view?.render();
  noticePageChanged();
}

function setMenu(open) {
  const shell = $('#appShell');
  const toggle = $('.menu-toggle');
  shell.classList.toggle('menu-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? '收起导航' : '展开导航');
}

// ---------------------------------------------------------------- overview

function greeting() {
  const hour = new Date().getHours();
  const time = hour < 6 ? '夜深了' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  return `${time}，${state.user.displayName || state.user.username || ''}`;
}

async function renderOverview() {
  $('#greeting').textContent = greeting();
  const stats = $('#overviewStats');
  if (!stats.children.length) stats.innerHTML = '<div class="stat skeleton"></div>'.repeat(4);
  loadCatalog().then(() => renderSampleTabs('overview')).catch(() => renderSampleTabs('overview'));
  renderRecentTasks();
  try {
    const data = await api('/api/console/overview');
    state.baseUrl = data.baseUrl;
    $('#baseUrl').textContent = data.baseUrl;
    renderSampleTabs('overview');
    stats.innerHTML = `
      <div class="stat"><span>可用积分</span><b>${formatNumber(data.available, 2)}</b><small>约 ¥${formatNumber(Number(data.available) * 0.1, 2)} · <a href="/billing" data-route="/billing">充值</a></small></div>
      <div class="stat"><span>今日调用</span><b>${formatNumber(data.today.requests, 0)}</b><small>${data.today.errors ? `失败 ${data.today.errors} 次 · ` : ''}消耗 ${formatNumber(data.today.credits, 2)} 积分</small></div>
      <div class="stat"><span>近 30 天消耗</span><b>${formatNumber(data.last30Days.credits, 2)}</b><small>共 ${formatNumber(data.last30Days.requests, 0)} 次调用 · <a href="/usage" data-route="/usage">用量统计</a></small></div>
      <div class="stat"><span>可用密钥</span><b>${formatNumber(data.keys.active, 0)}</b><small>共 ${data.keys.total} 个 · <a href="/keys" data-route="/keys">管理</a></small></div>`;
    const step = $('#stepKey');
    step.classList.toggle('is-done', data.keys.active > 0);
    updateCreatorCard({ apiInUse:data.keys.total > 0 || data.last30Days.requests > 0 });
    $('#stepKeyText').textContent = data.keys.active > 0 ? `已有 ${data.keys.active} 个可用密钥。密钥只在创建时显示一次。` : '密钥只在创建时显示一次，请妥善保存。';
  } catch (error) {
    stats.innerHTML = `<p class="empty-state">概览读取失败：${escapeHtml(error.message)}</p>`;
  }
}

async function renderRecentTasks() {
  const list = $('#recentTasks');
  try {
    await loadCatalog().catch(() => {});
    const { tasks } = await api('/api/console/tasks?limit=6');
    list.innerHTML = tasks.length ? tasks.map(task => `<li><button type="button" class="recent-item" data-task-open="${escapeHtml(task.id)}">
      ${modelLogoHtml({ id:task.model, name:modelName(task.model) })}
      <span class="recent-main"><b>${escapeHtml(modelName(task.model))}</b><small>${escapeHtml(paramSummary(task) || typeLabel(task.kind))} · ${escapeHtml(formatTime(task.createdAt).slice(5, 16))}</small></span>
      ${statusBadge(task)}
    </button></li>`).join('')
      : `<li class="recent-empty"><p>还没有任务</p><span>完成快速开始后，最近的生成任务会显示在这里。</span><a class="secondary-button compact" href="/models" data-route="/models">浏览模型广场</a></li>`;
  } catch (error) {
    list.innerHTML = `<li class="recent-empty"><p>任务读取失败</p><span>${escapeHtml(error.message)}</span></li>`;
  }
}

// ---------------------------------------------------------------- model plaza

const plaza = { filter:'all', query:'' };

async function renderModels() {
  const grid = $('#modelGrid');
  // The page may already carry the cards the server drew.
  if (!state.catalog && !grid.childElementCount) grid.innerHTML = '<div class="model-card skeleton"></div>'.repeat(6);
  try {
    const catalog = await loadCatalog();
    const counts = { all:catalog.length };
    for (const type of ['image', 'video', 'music']) counts[type] = catalog.filter(model => model.type === type).length;
    $$('#modelFilter [data-filter]').forEach(button => {
      button.hidden = button.dataset.filter !== 'all' && !counts[button.dataset.filter];
      button.setAttribute('aria-pressed', String(button.dataset.filter === plaza.filter));
      button.textContent = `${{ all:'全部', image:'图片', video:'视频', music:'音乐' }[button.dataset.filter]} ${counts[button.dataset.filter]}`;
    });
    const query = plaza.query.trim().toLowerCase();
    const items = catalog.filter(model => (plaza.filter === 'all' || model.type === plaza.filter)
      && (!query || `${model.name} ${model.id} ${model.description || ''}`.toLowerCase().includes(query)));
    grid.innerHTML = items.length ? items.map(modelCard).join('')
      : `<div class="empty-panel compact"><p>没有找到“${escapeHtml(plaza.query)}”相关的模型</p><span>试试搜索 Seedance、Kling、GPT、Suno 等模型名称。</span><button class="secondary-button compact" type="button" data-action="clear-model-search">清除搜索</button></div>`;
  } catch (error) {
    grid.innerHTML = `<div class="empty-panel compact"><p>模型读取失败</p><span>${escapeHtml(error.message)}</span><button class="secondary-button compact" type="button" data-action="reload-models">重新加载</button></div>`;
  } finally { grid.setAttribute('aria-busy', 'false'); }
}

function openModelDialog(modelId) {
  const model = state.catalog?.find(item => item.id === modelId);
  if (!model) return;
  const dialog = $('#modelDialog');
  const rows = model.pricing || [];
  const perSecond = rows.some(row => row.unit === 'second');
  const seconds = defaultSeconds(model);
  const example = row => {
    if (model.type === 'music') return `每次至少 2 首，约 ${formatNumber(row.credits * 2, 2)} 积分起`;
    if (model.type !== 'video') return '';
    if (row.unit !== 'second') return '不限时长，每次固定价格';
    return seconds ? `${seconds} 秒视频约 ${formatNumber(row.credits * seconds, 2)} 积分` : '';
  };
  $('#modelDialogHead').innerHTML = `${modelLogoHtml(model)}
    <div class="model-dialog-title"><h2 id="modelDialogTitle">${escapeHtml(model.name)}</h2><span>${escapeHtml(typeLabel(model.type))} · ${escapeHtml(modelModeText(model))}</span></div>
    <button class="icon-button" type="button" data-action="close-dialog" aria-label="关闭">${icon('x')}</button>`;
  $('#modelDialogBody').innerHTML = `
    ${model.description ? `<p class="model-dialog-desc">${escapeHtml(model.description)}</p>` : ''}
    <ul class="fact-chips">${modelFacts(model).map(fact => `<li>${icon(fact.icon)}<span>${escapeHtml(fact.label)}</span><b>${escapeHtml(fact.value)}</b></li>`).join('')}</ul>
    <section class="model-dialog-section">
      <div class="section-head"><h3>计费</h3><span class="panel-hint">${model.type === 'video' ? (perSecond ? '按生成的视频秒数计费' : '按次计费') : model.type === 'music' ? '按生成的歌曲数计费' : '按生成张数计费'}，生成失败自动退回</span></div>
      ${rows.length ? `<div class="price-list">${rows.map(row => `<div class="price-row">
        <span class="price-spec">${escapeHtml(row.quality)}${example(row) ? `<small>${escapeHtml(example(row))}</small>` : ''}</span>
        <span class="price-value"><b>${formatNumber(row.credits, 4)}</b> 积分 / ${escapeHtml(priceUnit(model, row))}</span>
        <span class="price-yuan">约 ¥${formatNumber(row.yuan, 4)}</span>
      </div>`).join('')}</div>` : '<p class="empty-state">暂无价格</p>'}
    </section>
    <section class="model-dialog-section">
      <div class="section-head"><h3>调用示例</h3><span class="panel-hint">将 sk-gugu-... 换成你的 API 密钥</span></div>
      ${sampleWidgetHtml('model', model, { response:true })}
    </section>
    <footer class="model-dialog-foot">
      <button class="model-id" type="button" data-copy="${escapeHtml(model.id)}" aria-label="复制模型 ID ${escapeHtml(model.id)}"><code>${escapeHtml(model.id)}</code>${icon('copy')}</button>
      <a class="secondary-button compact" href="/docs/models/${escapeHtml(model.id)}" data-route="/docs/models/${escapeHtml(model.id)}">${icon('book')}全部参数说明</a>
    </footer>`;
  mountSampleWidget('model', model);
  dialog.showModal();
  $('#modelDialogBody').scrollTop = 0;
}

let searchTimer = null;
function onModelSearch(event) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { plaza.query = event.target.value; renderModels(); }, 120);
}

// ---------------------------------------------------------------- keys

function keyStatus(key) {
  if (key.expired) return '<span class="status status-muted">已过期</span>';
  return key.status === 'active' ? '<span class="status status-ok">可用</span>' : '<span class="status status-muted">已停用</span>';
}

function keyUsage(key) {
  if (key.creditLimit === null) return `<span class="usage-text">已用 ${formatNumber(key.usedCredits, 2)} 积分 · 不限额</span>`;
  const ratio = key.creditLimit > 0 ? Math.min(1, key.usedCredits / key.creditLimit) : 1;
  return `<span class="usage-text">已用 ${formatNumber(key.usedCredits, 2)} / ${formatNumber(key.creditLimit, 2)} 积分</span>
    <span class="usage-bar${ratio >= .9 ? ' is-high' : ''}" role="progressbar" aria-label="额度使用" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><span style="width:${Math.max(2, ratio * 100)}%"></span></span>`;
}

async function loadKeys() {
  const list = $('#keyList');
  if (!state.keys.length) list.innerHTML = `<div class="key-list" aria-busy="true" aria-label="正在加载密钥">${'<div class="key-card is-loading" aria-hidden="true"><div class="sk-stack"><i class="sk w-40 h-lg"></i><i class="sk w-60"></i></div><div class="sk-stack"><i class="sk w-70"></i><i class="sk w-100 h-xs"></i></div><div class="sk-row"><i class="sk w-30"></i><i class="sk w-30"></i><i class="sk w-30"></i></div><div class="sk-row"><i class="sk sk-button"></i><i class="sk sk-button"></i><i class="sk sk-button"></i></div></div>'.repeat(3)}</div>`;
  try {
    const keys = await loadKeyList({ force:true });
    list.innerHTML = keys.length ? `<div class="key-list">${keys.map(key => `<article class="key-card${key.status !== 'active' || key.expired ? ' is-inactive' : ''}">
      <div class="key-main">
        <div class="key-title"><h2>${escapeHtml(key.name)}</h2>${keyStatus(key)}</div>
        <code class="key-hint">${escapeHtml(key.hint)}</code>
      </div>
      <div class="key-usage">${keyUsage(key)}</div>
      <dl class="key-meta">
        <div><dt>有效期至</dt><dd>${formatDate(key.expiresAt)}</dd></div>
        <div><dt>最近使用</dt><dd>${key.lastUsedAt ? formatTime(key.lastUsedAt) : '尚未使用'}</dd></div>
        <div><dt>创建时间</dt><dd>${formatTime(key.createdAt)}</dd></div>
      </dl>
      <div class="key-actions">
        <button class="secondary-button compact" type="button" data-key-action="edit" data-key="${key.id}">编辑</button>
        <button class="secondary-button compact" type="button" data-key-action="toggle" data-key="${key.id}">${key.status === 'active' ? '停用' : '启用'}</button>
        <button class="ghost-button compact danger" type="button" data-key-action="delete" data-key="${key.id}">删除</button>
      </div>
    </article>`).join('')}</div>`
      : `<div class="empty-panel"><span class="empty-icon">${icon('key')}</span><p>还没有 API 密钥</p><span>创建密钥后即可调用接口，可以为不同项目分别创建并设置额度。</span><button class="primary-button" type="button" data-action="create-key">${icon('plus')}创建第一个密钥</button></div>`;
  } catch (error) {
    list.innerHTML = `<div class="empty-panel"><p>密钥读取失败</p><span>${escapeHtml(error.message)}</span></div>`;
  }
}

function openKeyDialog(key = null) {
  state.editingKeyId = key?.id || null;
  const form = $('#keyForm');
  form.reset();
  $('#keyDialogTitle').textContent = key ? '编辑 API 密钥' : '创建 API 密钥';
  $('#keySubmit').textContent = key ? '保存' : '创建';
  $('#keyFormError').hidden = true;
  const keepOption = form.elements.expires.querySelector('option[value="keep"]');
  keepOption.hidden = !key;
  if (key) {
    form.elements.name.value = key.name;
    form.elements.creditLimit.value = key.creditLimit ?? '';
    form.elements.expires.value = key.expiresAt ? 'keep' : '';
    keepOption.textContent = key.expiresAt ? `保持不变（${formatDate(key.expiresAt)}）` : '保持不变';
  }
  syncSelects(form);
  $('#keyDialog').showModal();
  form.elements.name.focus();
}

// "创建密钥" also sits on public pages: guests sign in first, then the form opens.
function startCreateKey() {
  if (state.user && ['/dashboard', '/keys'].includes(currentPath())) { openKeyDialog(); return; }
  state.createKeyNext = true;
  navigate('/keys');
  if (!state.user) return;
  state.createKeyNext = false;
  openKeyDialog();
}

async function submitKeyForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#keyFormError');
  const name = form.elements.name.value.trim();
  if (!name) { error.textContent = '请填写密钥名称'; error.hidden = false; form.elements.name.focus(); return; }
  const payload = { name, creditLimit:form.elements.creditLimit.value === '' ? null : Number(form.elements.creditLimit.value) };
  const expires = form.elements.expires.value;
  if (expires !== 'keep') payload.expiresAt = expires ? new Date(Date.now() + Number(expires) * 86400_000).toISOString() : null;
  const submit = $('#keySubmit');
  submit.disabled = true;
  try {
    if (state.editingKeyId) {
      await api(`/api/console/keys/${state.editingKeyId}`, { method:'PATCH', body:payload });
      $('#keyDialog').close();
      toast('密钥已保存');
    } else {
      const data = await api('/api/console/keys', { method:'POST', body:payload });
      $('#keyDialog').close();
      $('#newSecret').textContent = data.secret;
      $('#secretDialog').showModal();
    }
    state.keys = [];
    if (currentPath() === '/keys') await loadKeys();
    if (currentPath() === '/dashboard') renderOverview();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
}

async function handleKeyAction(button) {
  const key = state.keys.find(item => item.id === button.dataset.key);
  if (!key) return;
  const action = button.dataset.keyAction;
  if (action === 'edit') return openKeyDialog(key);
  if (action === 'toggle') {
    button.disabled = true;
    try {
      await api(`/api/console/keys/${key.id}`, { method:'PATCH', body:{ status:key.status === 'active' ? 'disabled' : 'active' } });
      toast(key.status === 'active' ? '密钥已停用，使用它的请求会立即失败' : '密钥已启用');
      await loadKeys();
    } catch (error) { toast(error.message); button.disabled = false; }
    return;
  }
  if (action === 'delete') {
    confirmAction({
      title:'删除密钥', accept:'删除', danger:true, iconName:'trash',
      text:`删除后，使用“${key.name}”（${key.hint}）的请求会立即失败，且无法恢复。`,
      onAccept:async () => {
        await api(`/api/console/keys/${key.id}`, { method:'DELETE' });
        toast('密钥已删除');
        loadKeys();
      },
    });
  }
}

// ---------------------------------------------------------------- confirm

const CONFIRM_ICONS = {
  trash:'<svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>',
  logout:'<svg viewBox="0 0 24 24"><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/></svg>',
};

/** One confirmation dialog for every irreversible or session-ending action. */
function confirmAction({ title, text, accept, danger = false, iconName, onAccept }) {
  const dialog = $('#confirmDialog');
  const button = $('#confirmAccept');
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmIcon').innerHTML = CONFIRM_ICONS[iconName] || '';
  $('#confirmIcon').classList.toggle('is-danger', danger);
  button.textContent = accept;
  button.className = danger ? 'danger-button' : 'primary-button';
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try { await onAccept(); dialog.close(); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  };
  dialog.showModal();
}

// ---------------------------------------------------------------- logs

function logResult(log) {
  if (log.statusCode >= 400) return `<span class="status status-error">${log.statusCode}</span><span class="log-error">${escapeHtml(log.errorMessage || '')}</span>`;
  const task = log.taskStatus;
  const taskText = task ? `${taskStatusText[task.status] || task.status}${task.refunded ? '，已退回积分' : ''}` : '';
  return `<span class="status status-ok">${log.statusCode}</span>${taskText ? `<span class="muted">${escapeHtml(taskText)}</span>` : ''}`;
}

// Logs are kept for 30 days, so a few quick ranges cover every need.
function logRange(value) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (value === 'today') return { from:today };
  if (value === 'yesterday') return { from:new Date(today.getTime() - 86400_000), to:today };
  if (value === '7') return { from:new Date(Date.now() - 7 * 86400_000) };
  return {};
}

async function loadLogs({ reset = false } = {}) {
  const body = $('#logTable tbody');
  const more = $('#moreLogs');
  const form = $('#logFilters');
  if (reset) {
    state.logCursor = null;
    body.innerHTML = '<tr><td colspan="8" class="empty-cell">正在读取…</td></tr>';
    await loadCatalog().catch(() => {});
    populateFilters(form);
  }
  const params = new URLSearchParams({ limit:'50' });
  for (const name of ['key', 'model', 'outcome']) if (form.elements[name].value) params.set(name, form.elements[name].value);
  const range = logRange(form.elements.range.value);
  if (range.from) params.set('from', range.from.toISOString());
  if (range.to) params.set('to', range.to.toISOString());
  if (!reset && state.logCursor) params.set('before', state.logCursor);
  more.disabled = true;
  try {
    const data = await api(`/api/console/logs?${params}`);
    const rows = data.logs.map(log => `<tr${log.statusCode >= 400 ? ' class="is-error"' : ''}>
      <td data-label="时间" class="nowrap">${formatTime(log.createdAt)}</td>
      <td data-label="请求"><code class="plain">${escapeHtml(log.method)} ${escapeHtml(log.path)}</code>${log.taskId ? `<button class="link-button block" type="button" data-task-open="${escapeHtml(log.taskId)}">查看任务</button>` : ''}</td>
      <td data-label="结果"><span class="result-cell">${logResult(log)}</span></td>
      <td data-label="模型">${escapeHtml(log.model ? modelName(log.model) : '—')}</td>
      <td data-label="密钥">${escapeHtml(log.keyName || '—')}</td>
      <td data-label="扣费" class="num">${log.credits ? formatNumber(log.credits, 4) : '—'}</td>
      <td data-label="耗时" class="num nowrap">${formatNumber(log.latencyMs, 0)} ms</td>
      <td data-label="请求 ID"><button class="id-button" type="button" data-copy="${escapeHtml(log.requestId)}" title="复制请求 ID">${escapeHtml(log.requestId.slice(0, 8))}${icon('copy')}</button></td>
    </tr>`).join('');
    const filtered = ['key', 'model', 'outcome', 'range'].some(name => form.elements[name].value);
    if (reset) body.innerHTML = rows || `<tr><td colspan="8" class="empty-cell">${filtered ? '没有符合条件的调用记录，换个筛选条件试试。' : '还没有调用记录。'}</td></tr>`;
    else body.insertAdjacentHTML('beforeend', rows);
    state.logCursor = data.nextCursor;
    more.hidden = !data.hasMore;
  } catch (error) {
    if (reset) body.innerHTML = `<tr><td colspan="8" class="empty-cell">日志读取失败：${escapeHtml(error.message)}</td></tr>`;
    else toast(error.message);
  } finally { more.disabled = false; }
}

// ---------------------------------------------------------------- billing

const RECHARGE_AMOUNTS = [10, 100, 500, 1000, 5000];
let selectedAmount = null;
async function renderBilling() {
  refreshWallet();
  const presets = $('#amountPresets');
  if (!presets.children.length) {
    const amounts = RECHARGE_AMOUNTS;
    presets.innerHTML = amounts.map((amount, index) => `<button type="button" role="radio" aria-checked="${index === 0}" data-amount="${amount}"><b>¥${amount}</b><span>${formatNumber(amount * 10, 0)} 积分</span></button>`).join('');
    selectedAmount = amounts[0];
    updateRechargeButton();
  }
  loadBills();
  loadBalanceAlert();
}

function rechargeAmount() {
  const custom = $('#rechargeForm').elements.amount.value.trim();
  return custom ? Number(custom) : selectedAmount;
}

function updateRechargeButton() {
  const amount = rechargeAmount();
  const valid = Number.isInteger(amount) && amount >= 1 && amount <= 10000;
  $('#rechargeSubmit').textContent = valid ? `微信支付 ¥${amount}` : '微信支付';
  $('#rechargeSummary').innerHTML = valid ? `到账 <b>${formatNumber(amount * 10, 0)}</b> 积分` : '请选择或输入充值金额';
}

const BILL_METHODS = { wechat:'微信支付', alipay:'支付宝', code:'兑换码' };
const BILL_STATUSES = { paid:['ok', '已到账'], refunding:['progress', '退款中'], partially_refunded:['muted', '部分退款'], refunded:['muted', '已退款'] };
let billCursor = '';
let billRequest = 0;

function billRow(bill) {
  const [kind, label] = BILL_STATUSES[bill.status] || BILL_STATUSES.paid;
  const refund = bill.refundedYuan ? `<span class="bill-extra">已退 ¥${formatNumber(bill.refundedYuan, 2)}</span>` : '';
  const bonus = bill.bonusCredits ? `<span class="bill-extra">含赠送 ${formatNumber(bill.bonusCredits, 2)}</span>` : '';
  return `<tr>
    <td data-label="时间" class="nowrap">${formatTime(bill.time)}</td>
    <td data-label="充值方式">${BILL_METHODS[bill.method] || '充值'}</td>
    <td data-label="金额" class="num">${bill.amountYuan === null ? '—' : `¥${formatNumber(bill.amountYuan, 2)}${refund}`}</td>
    <td data-label="到账积分" class="num">${formatNumber(bill.credits + bill.bonusCredits, 2)}${bonus}</td>
    <td data-label="状态"><span class="status status-${kind}">${label}</span></td>
    <td data-label="订单号">${bill.orderId ? `<button class="id-button" type="button" data-copy="${escapeHtml(bill.orderId)}" title="复制订单号">${escapeHtml(bill.orderId)}${icon('copy')}</button>` : '—'}</td>
  </tr>`;
}

async function loadBills({ reset = true } = {}) {
  const body = $('#billTable tbody');
  const more = $('#moreBills');
  const request = ++billRequest;
  more.disabled = true;
  try {
    const data = await api(`/api/console/bills${reset ? '' : `?${new URLSearchParams({ before:billCursor })}`}`);
    if (request !== billRequest) return;
    const rows = data.bills.map(billRow).join('');
    if (reset) body.innerHTML = rows || '<tr><td colspan="6" class="empty-cell">还没有充值记录。</td></tr>';
    else body.insertAdjacentHTML('beforeend', rows);
    billCursor = data.nextCursor || '';
    more.hidden = !billCursor;
  } catch (error) {
    if (request !== billRequest) return;
    if (reset) { body.innerHTML = `<tr><td colspan="6" class="empty-cell">读取失败：${escapeHtml(error.message)}</td></tr>`; more.hidden = true; }
    else toast(error.message);
  } finally { if (request === billRequest) more.disabled = false; }
}

function stopPayPolling() { clearTimeout(state.payTimer); state.payTimer = null; }

const PAY_RESULTS = {
  paid:{ icon:'check', title:'支付成功', text:'积分已到账，可以继续调用了。' },
  closed:{ icon:'x', title:'订单已关闭', text:'订单已超时或被取消，请重新发起支付。' },
};

function setPayState(mode) {
  const dialog = $('#payDialog');
  dialog.dataset.state = mode;
  const result = PAY_RESULTS[mode];
  if (!result) return;
  $('#payResultIcon').innerHTML = icon(result.icon);
  $('#payResultTitle').textContent = result.title;
  $('#payResultText').textContent = result.text;
}

// A buyer can start a new order and still pay the previous QR code, so replaced
// orders stay under watch until they settle or the polling window ends.
function replacePayOrder(orderId) {
  if (state.payOrder && state.payOrder !== orderId) state.replacedPayOrders = [state.payOrder, ...state.replacedPayOrders].slice(0, 3);
  state.payOrder = orderId;
}

// A stalled connection must not hold up the next check.
async function queryPayOrder(orderId) {
  let timer;
  try {
    return await Promise.race([
      api(`/api/payments/wechat/orders/${orderId}/query`, { method:'POST' }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('网络连接较慢，请稍后再试')), 20_000); }),
    ]);
  } finally { clearTimeout(timer); }
}

async function checkPayment({ manual = false } = {}) {
  const orderIds = [state.payOrder, ...state.replacedPayOrders].filter(Boolean);
  if (!orderIds.length) return;
  const results = await Promise.allSettled(orderIds.map(queryPayOrder));
  const orders = results.map((result, index) => ({ id:orderIds[index], status:result.value?.order?.status, error:result.reason }))
    .filter(item => item.id === state.payOrder || state.replacedPayOrders.includes(item.id));
  const paid = orders.some(item => item.status === 'PAID');
  const ended = orders.filter(item => ['PAID', 'CLOSED', 'REFUNDED', 'REFUNDING'].includes(item.status)).map(item => item.id);
  const current = orders.find(item => item.id === state.payOrder);
  state.replacedPayOrders = state.replacedPayOrders.filter(id => !ended.includes(id));
  if (paid) {
    // The unpaid QR code may still be paid later; keep watching it quietly.
    if (ended.includes(state.payOrder)) state.payOrder = null;
    replacePayOrder(null);
    setPayState('paid');
    if (!$('#payDialog').open) toast('充值成功，积分已到账');
    state.wallet = null;
    try { await refreshWallet(); } catch {}
    loadBills();
  } else if (current && ended.includes(current.id)) {
    state.payOrder = null;
    setPayState('closed');
  } else if (manual && current) {
    const rejected = current.error?.status >= 400 && current.error.status < 500;
    toast(rejected ? current.error.message : current.error ? '正在确认付款，到账后会自动显示' : '暂未查到支付结果，请稍候');
  }
}

function schedulePayPolling(startedAt = Date.now()) {
  stopPayPolling();
  const timer = setTimeout(async () => {
    await checkPayment();
    // A newer order or a sign-out has taken over the schedule.
    if (state.payTimer !== timer || (!state.payOrder && !state.replacedPayOrders.length)) return;
    if (Date.now() - startedAt > 10 * 60_000) {
      if (state.payOrder) $('#payStatus').textContent = '如已完成支付，请点击“我已支付”';
      return;
    }
    schedulePayPolling(startedAt);
  }, 3000);
  state.payTimer = timer;
}

async function submitRecharge(event) {
  event.preventDefault();
  const error = $('#rechargeError');
  error.hidden = true;
  const amount = rechargeAmount();
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000) { error.textContent = '请输入 1–10000 的整数金额'; error.hidden = false; return; }
  const submit = $('#rechargeSubmit');
  submit.disabled = true;
  try {
    const data = await api('/api/payments/wechat/orders', { method:'POST', body:{ amount:String(amount) } });
    replacePayOrder(data.order.outTradeNo);
    const qr = $('#payQr');
    qr.hidden = !data.qrCodeUrl;
    if (data.qrCodeUrl) qr.src = data.qrCodeUrl; else qr.removeAttribute('src');
    const link = $('#payLink');
    link.hidden = !data.paymentUrl;
    if (data.paymentUrl) link.href = data.paymentUrl;
    $('#payAmount').innerHTML = `<b>¥${escapeHtml(data.order.totalAmount)}</b><span>到账 ${formatNumber(data.order.credits, 0)} 积分</span>`;
    $('#payStatus').innerHTML = '<span class="pay-dot"></span>请使用微信扫一扫完成支付';
    setPayState('pending');
    $('#payDialog').showModal();
    schedulePayPolling();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
}

function setBillingTab(name, { focus = false } = {}) {
  $$('[data-billing-tab]').forEach(tab => {
    const active = tab.dataset.billingTab === name;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && focus) tab.focus();
  });
  $('#rechargeForm').hidden = name !== 'recharge';
  $('#redeemForm').hidden = name !== 'redeem';
}

async function submitRedeem(event) {
  event.preventDefault();
  const form = $('#redeemForm');
  const error = $('#redeemError');
  error.hidden = true;
  const code = form.elements.code.value.trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,40}$/.test(code)) { error.textContent = '请输入有效的兑换码'; error.hidden = false; form.elements.code.focus(); return; }
  const submit = $('#redeemSubmit');
  submit.disabled = true;
  try {
    const data = await api('/api/credits/redeem', { method:'POST', body:{ code } });
    form.reset();
    toast(`兑换成功，${formatNumber(data.credits, 0)} 积分已到账`);
    state.wallet = null;
    await refreshWallet();
    loadBills();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
}

// ---------------------------------------------------------------- login

function setLoginMode(mode) {
  state.loginMode = mode;
  $$('[data-login-mode]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.loginMode === mode)));
  $$('[data-login-fields]').forEach(group => { group.hidden = group.dataset.loginFields !== mode; });
  $('#loginError').hidden = true;
  $(mode === 'sms' ? '[name="phone"]' : '[name="identifier"]', $('#loginForm')).focus();
}

let captchaId = '';
async function refreshCaptcha() {
  try {
    const data = await api('/api/auth/captcha', { quiet:true });
    captchaId = data.challengeId;
    $('#captchaImage').src = data.image;
  } catch { /* the user can retry */ }
}

let smsCooldown = 0;
async function sendSms(button) {
  const form = $('#loginForm');
  const error = $('#loginError');
  error.hidden = true;
  if (!/^1\d{10}$/.test(form.elements.phone.value.trim())) { error.textContent = '请输入正确的手机号'; error.hidden = false; form.elements.phone.focus(); return; }
  if (!form.elements.captchaCode.value.trim()) { error.textContent = '请先输入图形验证码'; error.hidden = false; form.elements.captchaCode.focus(); return; }
  button.disabled = true;
  try {
    const data = await api('/api/auth/sms/send', { method:'POST', quiet:true, body:{ phone:form.elements.phone.value.trim(), captchaId, captchaCode:form.elements.captchaCode.value } });
    toast('验证码已发送');
    smsCooldown = Number(data.cooldownSeconds) || 60;
    const tick = () => {
      if (smsCooldown <= 0) { button.disabled = false; button.textContent = '获取验证码'; return; }
      button.textContent = `${smsCooldown} 秒后重发`;
      smsCooldown--;
      setTimeout(tick, 1000);
    };
    tick();
    form.elements.code.focus();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
    button.disabled = false;
    refreshCaptcha();
    form.elements.captchaCode.value = '';
  }
}

async function submitLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#loginError');
  error.hidden = true;
  const sms = state.loginMode === 'sms';
  const missing = sms
    ? (!form.elements.phone.value.trim() && 'phone') || (!form.elements.code.value.trim() && 'code')
    : (!form.elements.identifier.value.trim() && 'identifier') || (!form.elements.password.value && 'password');
  if (missing) {
    error.textContent = { phone:'请输入手机号', code:'请输入短信验证码', identifier:'请输入账号或手机号', password:'请输入密码' }[missing];
    error.hidden = false;
    form.elements[missing].focus();
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  submit.textContent = '正在登录…';
  try {
    const data = sms
      ? await api('/api/auth/sms/login', { method:'POST', quiet:true, body:{ phone:form.elements.phone.value.trim(), code:form.elements.code.value.trim() } })
      : await api('/api/auth/login', { method:'POST', quiet:true, body:{ identifier:form.elements.identifier.value.trim(), password:form.elements.password.value } });
    state.user = data.user;
    form.reset();
    await refreshWallet();
    signedIn();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally { submit.disabled = false; submit.textContent = '登录'; }
}

async function logout() {
  try { await api('/api/auth/logout', { method:'POST', quiet:true }); } catch { /* the local state resets anyway */ }
  history.pushState({}, '', '/');
  signedOut();
  window.scrollTo({ top:0 });
}

// ---------------------------------------------------------------- events

document.addEventListener('click', event => {
  if (!event.target.closest('.account-menu')) closeAccountMenu();
  const routeLink = event.target.closest('a[data-route]');
  if (routeLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigate(routeLink.dataset.route);
    return;
  }
  const copy = event.target.closest('[data-copy]');
  if (copy) { event.preventDefault(); event.stopPropagation(); copyText(copy.dataset.copy); return; }
  const copyCode = event.target.closest('[data-copy-code]');
  if (copyCode) copyText(copyCode.parentElement.querySelector('.code-block').textContent);
  if (event.target.closest('[data-docs-search]')) openDocsSearch();
  const copyTarget = event.target.closest('[data-copy-target]');
  if (copyTarget) { copyText($(`#${copyTarget.dataset.copyTarget}`).textContent); return; }
  const copySample = event.target.closest('[data-copy-sample]');
  if (copySample) { copyText(copySample.closest('.code-card').querySelector('[data-sample-output]').textContent); return; }
  const modelOpen = event.target.closest('[data-model-open]');
  // Before the models have loaded, or with a modifier key, the link just opens the model's docs.
  if (modelOpen) {
    if (!state.catalog || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    openModelDialog(modelOpen.dataset.modelOpen);
    return;
  }
  const taskOpen = event.target.closest('[data-task-open]');
  if (taskOpen) { openTask(taskOpen.dataset.taskOpen); return; }
  if (event.target.closest('#accountButton')) { toggleAccountMenu(); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'logout') {
    closeAccountMenu();
    confirmAction({ title:'退出登录', text:'退出后需要重新登录才能管理密钥和查看用量，已创建的 API 密钥不受影响，可以继续调用。', accept:'退出登录', iconName:'logout', onAccept:logout });
  }
  if (action === 'create-key') startCreateKey();
  if (action === 'close-dialog') event.target.closest('dialog')?.close();
  if (action === 'close-menu') setMenu(false);
  if (action === 'refresh-captcha') refreshCaptcha();
  if (action === 'send-sms') sendSms(event.target.closest('button'));
  if (action === 'refresh-tasks') loadTasks({ reset:true });
  if (action === 'reload-models') { state.catalog = null; renderModels(); }
  if (action === 'clear-model-search') { plaza.query = ''; $('#modelSearch').value = ''; renderModels(); $('#modelSearch').focus(); }
  if (event.target.closest('.menu-toggle')) setMenu(!$('#appShell').classList.contains('menu-open'));
  const keyAction = event.target.closest('[data-key-action]');
  if (keyAction) handleKeyAction(keyAction);
  const loginMode = event.target.closest('[data-login-mode]');
  if (loginMode) setLoginMode(loginMode.dataset.loginMode);
  const sample = event.target.closest('[data-sample]');
  if (sample) { state.sample = sample.dataset.sample; refreshSampleTabs(); }
  const scenario = event.target.closest('[data-scenario-tabs] [data-scenario]');
  if (scenario) setSampleScenario(scenario.closest('[data-scenario-tabs]').dataset.scenarioTabs, scenario.dataset.scenario);
  const range = event.target.closest('#usageRange [data-days]');
  if (range) setUsageRange(Number(range.dataset.days));
  const metricTab = event.target.closest('#usageStats [data-metric]');
  if (metricTab) setUsageMetric(metricTab.dataset.metric);
  const filter = event.target.closest('#modelFilter [data-filter]');
  if (filter) { plaza.filter = filter.dataset.filter; renderModels(); }
  const kind = event.target.closest('#taskKind [data-kind]');
  if (kind) {
    $('#taskFilters').elements.kind.value = kind.dataset.kind;
    $$('#taskKind [data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button === kind)));
    loadTasks({ reset:true });
  }
  const outcome = event.target.closest('#logOutcome [data-outcome]');
  if (outcome) {
    $('#logFilters').elements.outcome.value = outcome.dataset.outcome;
    $$('#logOutcome [data-outcome]').forEach(button => button.setAttribute('aria-pressed', String(button === outcome)));
    loadLogs({ reset:true });
  }
  const billingTab = event.target.closest('[data-billing-tab]');
  if (billingTab) setBillingTab(billingTab.dataset.billingTab);
  const amount = event.target.closest('[data-amount]');
  if (amount) {
    selectedAmount = Number(amount.dataset.amount);
    $$('#amountPresets [data-amount]').forEach(button => button.setAttribute('aria-checked', String(button === amount)));
    $('#rechargeForm').elements.amount.value = '';
    updateRechargeButton();
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!$('#accountPopover').hidden) { closeAccountMenu(); $('#accountButton').focus(); }
    if ($('#appShell').classList.contains('menu-open')) setMenu(false);
  }
  // Task rows open with the keyboard as well as the pointer.
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('tr[data-task-open]')) {
    event.preventDefault();
    openTask(event.target.dataset.taskOpen);
  }
});

// Filters apply as soon as they change; there is no separate submit step.
for (const id of ['taskFilters', 'logFilters']) {
  $(`#${id}`).addEventListener('submit', event => event.preventDefault());
  $(`#${id}`).addEventListener('change', () => (id === 'taskFilters' ? loadTasks : loadLogs)({ reset:true }));
}
$('#keyForm').addEventListener('submit', submitKeyForm);
$('#loginForm').addEventListener('submit', submitLogin);
$('#rechargeForm').addEventListener('submit', submitRecharge);
$('#redeemForm').addEventListener('submit', submitRedeem);
$('.billing-tabs').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = $('[data-billing-tab][aria-selected="true"]').dataset.billingTab;
  setBillingTab(event.key === 'Home' ? 'recharge' : event.key === 'End' ? 'redeem' : current === 'recharge' ? 'redeem' : 'recharge', { focus:true });
});
$('#rechargeForm').elements.amount.addEventListener('input', () => {
  if ($('#rechargeForm').elements.amount.value.trim()) $$('#amountPresets [data-amount]').forEach(button => button.setAttribute('aria-checked', 'false'));
  updateRechargeButton();
});
$('#payCheck').addEventListener('click', async () => {
  await checkPayment({ manual:true });
  // Checking by hand starts a new period of automatic checks.
  if (state.payOrder || state.replacedPayOrders.length) schedulePayPolling();
});
$('#moreLogs').addEventListener('click', () => loadLogs());
$('#moreBills').addEventListener('click', () => loadBills({ reset:false }));
$('#moreTasks').addEventListener('click', () => loadTasks());
$('#modelSearch').addEventListener('input', onModelSearch);
$('#secretDialog').addEventListener('close', () => { $('#newSecret').textContent = ''; });
$('#taskDrawer').addEventListener('close', () => { $$('#taskDrawer video').forEach(video => video.pause()); });
// Every dialog closes when the dimmed area outside it is clicked. The press
// must also start outside, so selecting text and releasing outside is safe.
let pressedOutside = false;
const outside = (dialog, event) => {
  const box = dialog.getBoundingClientRect();
  return event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
};
$$('dialog').forEach(dialog => {
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(dialog, event); });
  dialog.addEventListener('click', event => {
    if (pressedOutside && outside(dialog, event)) dialog.close();
    pressedOutside = false;
  });
});
window.addEventListener('popstate', () => {
  $$('dialog[open]').forEach(dialog => dialog.close());
  route();
});

hydrateIcons();
initClientDownload();
enhanceSelects();
initNotices();
initBalanceAlert();
initDocs({ navigate });
// Public pages open at once; only console pages wait for the session.
route();
loadSession().then(() => {
  state.sessionReady = true;
  // An open public page stays as it is; only its account entry appears.
  if ($('#appShell').hidden) state.user ? signedIn() : route();
  else if (state.user) { renderAccount(); startNotices(); }
});
