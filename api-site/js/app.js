// GuGu AI API platform: entry point, routing, account, keys, logs and top-up.
import { $, $$, api, copyText, escapeHtml, formatDate, formatNumber, formatTime, hooks, loadCatalog, modelName, modelSpecHtml, populateFilters, priceSummary, state, taskStatusText, toast, typeLabel } from './core.js?v=1';
import { renderDocs, renderSampleTabs } from './docs.js?v=1';
import { loadTasks, openTask, renderUsage, setUsageRange, stopTaskPolling } from './insights.js?v=1';

const VIEWS = Object.freeze({
  '/':{ title:'概览', login:true, render:() => renderOverview() },
  '/models':{ title:'模型', render:() => renderModels() },
  '/docs':{ title:'接口文档', render:() => renderDocs() },
  '/keys':{ title:'API 密钥', login:true, render:() => loadKeys() },
  '/tasks':{ title:'任务记录', login:true, render:() => loadTasks({ reset:true }) },
  '/usage':{ title:'用量统计', login:true, render:() => renderUsage() },
  '/logs':{ title:'调用日志', login:true, render:() => loadLogs({ reset:true }) },
  '/billing':{ title:'充值', login:true, render:() => renderBilling() },
});
Object.assign(state, { logCursor:null, loginMode:'sms', payOrder:null, payTimer:null, editingKeyId:null });

// ---------------------------------------------------------------- account

function renderAccount() {
  $('[data-action="login"]').hidden = Boolean(state.user);
  $('#accountChip').hidden = !state.user;
  if (state.user) {
    $('#accountName').textContent = state.user.displayName || state.user.username;
    $('#headerBalance').textContent = formatNumber(state.wallet?.available ?? state.wallet?.balance, 2);
  }
  $$('[data-auth-required]').forEach(element => { element.hidden = !state.user; });
}

async function loadSession() {
  try {
    const data = await api('/api/auth/me', { quiet:true });
    state.user = data.user;
    await refreshWallet();
  } catch { state.user = null; }
  renderAccount();
}

async function refreshWallet() {
  if (!state.user) return;
  try {
    state.wallet = await api('/api/credits');
    const available = formatNumber(state.wallet.available ?? state.wallet.balance, 2);
    $('#headerBalance').textContent = available;
    $('#billingBalance').textContent = available;
  } catch { /* header keeps the last value */ }
}

function signedOut() {
  state.user = null;
  state.wallet = null;
  state.keys = [];
  stopPayPolling();
  stopTaskPolling();
  renderAccount();
  route();
}
hooks.onSignedOut = signedOut;

// ---------------------------------------------------------------- routing

const currentPath = () => location.pathname.replace(/(.)\/+$/, '$1');

function navigate(path) {
  if (path !== location.pathname) history.pushState({}, '', path);
  route();
  window.scrollTo({ top:0 });
}

function route() {
  const path = currentPath();
  const view = VIEWS[path];
  const needsLogin = Boolean(view?.login && !state.user);
  const shown = !view ? 'not-found' : needsLogin ? 'login' : path;
  $$('.view').forEach(element => { element.hidden = element.dataset.view !== shown; });
  $$('.side-nav [data-route]').forEach(link => {
    const active = link.dataset.route === path;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.title = `${!view ? '页面不存在' : needsLogin ? '登录' : view.title} · GuGu AI 开放平台`;
  if (path !== '/tasks') stopTaskPolling();
  if (!view) return;
  if (needsLogin) { showLogin(); return; }
  view.render();
}

// ---------------------------------------------------------------- models

let modelFilter = 'all';
async function renderModels() {
  const list = $('#modelList');
  try {
    const catalog = await loadCatalog();
    const items = catalog.filter(model => modelFilter === 'all' || model.type === modelFilter);
    list.innerHTML = items.length ? items.map(model => `<details class="model-entry" id="model-${escapeHtml(model.id)}">
      <summary>
        <span class="model-name"><b>${escapeHtml(model.name)}</b><span class="type-tag type-${model.type}">${typeLabel(model.type)}</span></span>
        <span class="model-id"><code>${escapeHtml(model.id)}</code><button class="ghost-button compact" type="button" data-copy="${escapeHtml(model.id)}" aria-label="复制模型 ID ${escapeHtml(model.id)}">复制</button></span>
        <span class="model-price">${escapeHtml(priceSummary(model))}</span>
        <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="model-detail">${modelSpecHtml(model)}</div>
    </details>`).join('') : '<p class="empty-state">当前没有可调用的模型，请稍后刷新。</p>';
  } catch (error) {
    list.innerHTML = `<p class="empty-state">模型读取失败：${escapeHtml(error.message)}</p>`;
  } finally { list.setAttribute('aria-busy', 'false'); }
}


// ---------------------------------------------------------------- overview

async function renderOverview() {
  const stats = $('#overviewStats');
  await loadCatalog().catch(() => {});
  renderSampleTabs('overview');
  try {
    const data = await api('/api/console/overview');
    $('#baseUrl').textContent = data.baseUrl;
    state.baseUrl = data.baseUrl;
    renderSampleTabs('overview');
    stats.innerHTML = `
      <div class="stat"><span>可用积分</span><b>${formatNumber(data.available, 2)}</b><small>约 ¥${formatNumber(Number(data.available) * 0.1, 2)} · <a href="/billing" data-route="/billing">充值</a></small></div>
      <div class="stat"><span>今日调用</span><b>${formatNumber(data.today.requests, 0)}</b><small>消耗 ${formatNumber(data.today.credits, 2)} 积分${data.today.errors ? ` · 失败 ${data.today.errors} 次` : ''}</small></div>
      <div class="stat"><span>近 30 天调用</span><b>${formatNumber(data.last30Days.requests, 0)}</b><small>消耗 ${formatNumber(data.last30Days.credits, 2)} 积分</small></div>
      <div class="stat"><span>可用密钥</span><b>${formatNumber(data.keys.active, 0)}</b><small>共 ${data.keys.total} 个 · <a href="/keys" data-route="/keys">管理</a></small></div>`;
  } catch (error) {
    stats.innerHTML = `<p class="empty-state">概览读取失败：${escapeHtml(error.message)}</p>`;
  }
}

// ---------------------------------------------------------------- keys

function keyStatus(key) {
  if (key.expired) return '<span class="status status-muted">已过期</span>';
  return key.status === 'active' ? '<span class="status status-ok">可用</span>' : '<span class="status status-muted">已停用</span>';
}

async function loadKeys() {
  const body = $('#keyTable tbody');
  body.innerHTML = '<tr><td colspan="7" class="empty-cell">正在读取…</td></tr>';
  try {
    const data = await api('/api/console/keys');
    state.keys = data.keys;
    body.innerHTML = data.keys.length ? data.keys.map(key => `<tr>
      <td data-label="名称"><b>${escapeHtml(key.name)}</b><small class="muted block">创建于 ${formatTime(key.createdAt)}</small></td>
      <td data-label="密钥"><code>${escapeHtml(key.hint)}</code></td>
      <td data-label="状态">${keyStatus(key)}</td>
      <td data-label="已用 / 额度">${formatNumber(key.usedCredits, 2)} / ${key.creditLimit === null ? '不限' : formatNumber(key.creditLimit, 2)}</td>
      <td data-label="有效期至">${formatDate(key.expiresAt)}</td>
      <td data-label="最近使用">${key.lastUsedAt ? formatTime(key.lastUsedAt) : '尚未使用'}</td>
      <td class="row-actions">
        <button class="ghost-button compact" type="button" data-key-action="toggle" data-key="${key.id}">${key.status === 'active' ? '停用' : '启用'}</button>
        <button class="ghost-button compact" type="button" data-key-action="edit" data-key="${key.id}">编辑</button>
        <button class="ghost-button compact danger" type="button" data-key-action="delete" data-key="${key.id}">删除</button>
      </td></tr>`).join('') : '<tr><td colspan="7" class="empty-cell">还没有 API 密钥。点击“创建密钥”开始使用。</td></tr>';
  } catch (error) {
    body.innerHTML = `<tr><td colspan="7" class="empty-cell">密钥读取失败：${escapeHtml(error.message)}</td></tr>`;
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
  $('#keyDialog').showModal();
  form.elements.name.focus();
}

async function submitKeyForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#keyFormError');
  const name = form.elements.name.value.trim();
  if (!name) { error.textContent = '请填写密钥名称'; error.hidden = false; return; }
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
    await loadKeys();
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
      toast(key.status === 'active' ? '密钥已停用' : '密钥已启用');
      await loadKeys();
    } catch (error) { toast(error.message); button.disabled = false; }
    return;
  }
  if (action === 'delete') {
    $('#confirmText').textContent = `删除后，使用“${key.name}”（${key.hint}）的请求会立即失败，且无法恢复。`;
    const dialog = $('#confirmDialog');
    const accept = $('#confirmAccept');
    accept.onclick = async () => {
      accept.disabled = true;
      try {
        await api(`/api/console/keys/${key.id}`, { method:'DELETE' });
        dialog.close();
        toast('密钥已删除');
        await loadKeys();
      } catch (error) { toast(error.message); }
      finally { accept.disabled = false; }
    };
    dialog.showModal();
  }
}


// ---------------------------------------------------------------- logs

function logResult(log) {
  if (log.statusCode >= 400) return `<span class="status status-error">${log.statusCode}</span> <span class="log-error">${escapeHtml(log.errorMessage || '')}</span>`;
  const task = log.taskStatus;
  const taskText = task ? ` · ${taskStatusText[task.status] || task.status}${task.refunded ? '，已退回积分' : ''}` : '';
  return `<span class="status status-ok">${log.statusCode}</span>${escapeHtml(taskText)}`;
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
  if (form.elements.from.value) params.set('from', new Date(`${form.elements.from.value}T00:00:00`).toISOString());
  if (form.elements.to.value) params.set('to', new Date(new Date(`${form.elements.to.value}T00:00:00`).getTime() + 86400_000).toISOString());
  if (!reset && state.logCursor) params.set('before', state.logCursor);
  more.disabled = true;
  try {
    const data = await api(`/api/console/logs?${params}`);
    const rows = data.logs.map(log => `<tr>
      <td data-label="时间">${formatTime(log.createdAt)}</td>
      <td data-label="密钥">${escapeHtml(log.keyName || '—')}</td>
      <td data-label="请求"><code>${escapeHtml(log.method)} ${escapeHtml(log.path)}</code>${log.taskId ? `<button class="ghost-button compact mono block" type="button" data-task-open="${escapeHtml(log.taskId)}">${escapeHtml(log.taskId)}</button>` : ''}</td>
      <td data-label="模型">${escapeHtml(log.model ? modelName(log.model) : '—')}</td>
      <td data-label="结果">${logResult(log)}</td>
      <td data-label="扣费" class="num">${log.credits ? formatNumber(log.credits, 4) : '—'}</td>
      <td data-label="耗时" class="num">${formatNumber(log.latencyMs, 0)} ms</td>
      <td data-label="请求 ID"><button class="ghost-button compact mono" type="button" data-copy="${escapeHtml(log.requestId)}" aria-label="复制请求 ID">${escapeHtml(log.requestId.slice(0, 8))}</button></td>
    </tr>`).join('');
    if (reset) body.innerHTML = rows || '<tr><td colspan="8" class="empty-cell">没有符合条件的调用记录。</td></tr>';
    else body.insertAdjacentHTML('beforeend', rows);
    state.logCursor = data.nextCursor;
    more.hidden = !data.hasMore;
  } catch (error) {
    if (reset) body.innerHTML = `<tr><td colspan="8" class="empty-cell">日志读取失败：${escapeHtml(error.message)}</td></tr>`;
    else toast(error.message);
  } finally { more.disabled = false; }
}


// ---------------------------------------------------------------- billing

let selectedAmount = null;
async function renderBilling() {
  await refreshWallet();
  const presets = $('#amountPresets');
  if (!presets.children.length) {
    let amounts = [10, 50, 100, 500];
    try {
      const data = await api('/api/public/credit-packages');
      const packaged = (data.packages || []).map(item => Number(item.amount)).filter(value => Number.isInteger(value) && value >= 1 && value <= 10000);
      if (packaged.length) amounts = packaged;
    } catch { /* default amounts */ }
    presets.innerHTML = amounts.map((amount, index) => `<button type="button" role="radio" aria-checked="${index === 0}" data-amount="${amount}"><b>¥${amount}</b><span>${formatNumber(amount * 10, 0)} 积分</span></button>`).join('');
    selectedAmount = amounts[0];
  }
  loadLedger();
}

async function loadLedger() {
  const body = $('#ledgerTable tbody');
  const labels = { generation_charge:'生成扣费', generation_refund:'失败退回', alipay_purchase:'充值', wechat_purchase:'微信充值', signup_bonus:'注册赠送', admin_credit_adjustment:'积分调整', llm:'智能助手', llm_capture:'智能助手', alipay_refund:'退款', wechat_refund:'退款' };
  try {
    const data = state.wallet?.transactions ? state.wallet : await api('/api/credits');
    const rows = (data.transactions || []).slice(0, 30);
    body.innerHTML = rows.length ? rows.map(item => `<tr><td>${formatTime(item.createdAt)}</td><td>${escapeHtml(labels[item.type] || (Number(item.amount) >= 0 ? '积分增加' : '积分消耗'))}${item.modelId ? ` · ${escapeHtml(item.modelId)}` : ''}</td><td class="num ${Number(item.amount) >= 0 ? 'positive' : ''}">${Number(item.amount) >= 0 ? '+' : ''}${formatNumber(item.amount, 4)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty-cell">还没有积分记录。</td></tr>';
  } catch (error) {
    body.innerHTML = `<tr><td colspan="3" class="empty-cell">读取失败：${escapeHtml(error.message)}</td></tr>`;
  }
}

function stopPayPolling() { clearTimeout(state.payTimer); state.payTimer = null; }

function finishPayment(title, message) {
  stopPayPolling();
  state.payOrder = null;
  $('#payTitle').textContent = title;
  $('#payStatus').textContent = message;
}

async function checkPayment({ manual = false } = {}) {
  const orderId = state.payOrder;
  if (!orderId) return;
  try {
    const data = await api(`/api/payments/wechat/orders/${orderId}/query`, { method:'POST' });
    if (state.payOrder !== orderId) return;
    if (data.order?.status === 'PAID') {
      finishPayment('支付成功', '支付成功，积分已到账。');
      state.wallet = null;
      await refreshWallet();
      loadLedger();
      toast('充值成功');
    } else if (data.order?.status === 'CLOSED') {
      finishPayment('订单已关闭', '订单已关闭，请重新发起支付。');
    } else if (manual) toast('暂未查到支付结果，请稍候');
  } catch (error) { if (manual) toast(error.message); }
}

function schedulePayPolling(startedAt = Date.now()) {
  stopPayPolling();
  state.payTimer = setTimeout(async () => {
    await checkPayment();
    if (!state.payOrder) return;
    if (Date.now() - startedAt > 10 * 60_000) { $('#payStatus').textContent = '如已完成支付，请点击“我已支付”刷新结果。'; return; }
    schedulePayPolling(startedAt);
  }, 3000);
}

async function submitRecharge(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#rechargeError');
  error.hidden = true;
  const custom = form.elements.amount.value.trim();
  const amount = custom ? Number(custom) : selectedAmount;
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000) { error.textContent = '请输入 1–10000 的整数金额'; error.hidden = false; return; }
  const submit = $('#rechargeSubmit');
  submit.disabled = true;
  stopPayPolling();
  try {
    const data = await api('/api/payments/wechat/orders', { method:'POST', body:{ amount:String(amount) } });
    state.payOrder = data.order.outTradeNo;
    const panel = $('#payPanel');
    panel.hidden = false;
    $('#payTitle').textContent = '微信扫码支付';
    $('#payAmount').innerHTML = `支付 <b>¥${escapeHtml(data.order.totalAmount)}</b>，到账 ${formatNumber(data.order.credits, 0)} 积分`;
    $('#payStatus').textContent = '请使用微信扫码，支付完成后积分会自动到账。';
    const qr = $('#payQr');
    qr.hidden = !data.qrCodeUrl;
    if (data.qrCodeUrl) qr.src = data.qrCodeUrl;
    const link = $('#payLink');
    link.hidden = !data.paymentUrl;
    if (data.paymentUrl) link.href = data.paymentUrl;
    panel.scrollIntoView({ behavior:'smooth', block:'nearest' });
    schedulePayPolling();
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
}

let captchaId = '';
async function refreshCaptcha() {
  try {
    const data = await api('/api/auth/captcha', { quiet:true });
    captchaId = data.challengeId;
    $('#captchaImage').src = data.image;
  } catch { /* the user can retry */ }
}

function showLogin() {
  if (!captchaId) refreshCaptcha();
}

let smsCooldown = 0;
async function sendSms(button) {
  const form = $('#loginForm');
  const error = $('#loginError');
  error.hidden = true;
  button.disabled = true;
  try {
    const data = await api('/api/auth/sms/send', { method:'POST', quiet:true, body:{ phone:form.elements.phone.value, captchaId, captchaCode:form.elements.captchaCode.value } });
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
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const data = state.loginMode === 'sms'
      ? await api('/api/auth/sms/login', { method:'POST', quiet:true, body:{ phone:form.elements.phone.value, code:form.elements.code.value } })
      : await api('/api/auth/login', { method:'POST', quiet:true, body:{ identifier:form.elements.identifier.value, password:form.elements.password.value } });
    state.user = data.user;
    form.reset();
    await refreshWallet();
    renderAccount();
    route();
    toast('登录成功');
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
}

async function logout() {
  try { await api('/api/auth/logout', { method:'POST', quiet:true }); } catch { /* the local state resets anyway */ }
  signedOut();
}


// ---------------------------------------------------------------- events

function initMenu() {
  const shell = $('#app-shell');
  const menu = $('.menu-toggle');
  const setOpen = open => {
    shell.classList.toggle('menu-open', open);
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? '收起导航' : '展开导航');
  };
  menu.addEventListener('click', () => setOpen(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => { if (event.target.closest('.side-nav a') || (!event.target.closest('.side-nav') && !event.target.closest('.menu-toggle'))) setOpen(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && shell.classList.contains('menu-open')) { setOpen(false); menu.focus(); } });
}

document.addEventListener('click', event => {
  const routeLink = event.target.closest('a[data-route]');
  if (routeLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigate(routeLink.dataset.route);
    return;
  }
  const copy = event.target.closest('[data-copy]');
  if (copy) { event.preventDefault(); event.stopPropagation(); copyText(copy.dataset.copy); return; }
  const copyTarget = event.target.closest('[data-copy-target]');
  if (copyTarget) { copyText($(`#${copyTarget.dataset.copyTarget}`).textContent); return; }
  const taskOpen = event.target.closest('[data-task-open]');
  if (taskOpen) { openTask(taskOpen.dataset.taskOpen); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'login') navigate(VIEWS[currentPath()]?.login ? currentPath() : '/');
  if (action === 'logout') logout();
  if (action === 'create-key') openKeyDialog();
  if (action === 'close-dialog') event.target.closest('dialog')?.close();
  if (action === 'refresh-captcha') refreshCaptcha();
  if (action === 'send-sms') sendSms(event.target.closest('button'));
  if (action === 'refresh-tasks') loadTasks({ reset:true });
  const keyAction = event.target.closest('[data-key-action]');
  if (keyAction) handleKeyAction(keyAction);
  const loginMode = event.target.closest('[data-login-mode]');
  if (loginMode) setLoginMode(loginMode.dataset.loginMode);
  const sample = event.target.closest('[data-sample]');
  if (sample) { state.sample = sample.dataset.sample; renderSampleTabs('overview'); }
  const range = event.target.closest('#usageRange [data-days]');
  if (range) setUsageRange(Number(range.dataset.days));
  const filter = event.target.closest('#modelFilter [data-filter]');
  if (filter) {
    modelFilter = filter.dataset.filter;
    $$('#modelFilter [data-filter]').forEach(button => button.setAttribute('aria-pressed', String(button === filter)));
    renderModels();
  }
  const amount = event.target.closest('[data-amount]');
  if (amount) {
    selectedAmount = Number(amount.dataset.amount);
    $$('#amountPresets [data-amount]').forEach(button => button.setAttribute('aria-checked', String(button === amount)));
    $('#rechargeForm').elements.amount.value = '';
  }
});

$('#keyForm').addEventListener('submit', submitKeyForm);
$('#loginForm').addEventListener('submit', submitLogin);
$('#rechargeForm').addEventListener('submit', submitRecharge);
$('#payCheck').addEventListener('click', () => checkPayment({ manual:true }));
$('#logFilters').addEventListener('submit', event => { event.preventDefault(); loadLogs({ reset:true }); });
$('#taskFilters').addEventListener('submit', event => { event.preventDefault(); loadTasks({ reset:true }); });
$('#moreLogs').addEventListener('click', () => loadLogs());
$('#moreTasks').addEventListener('click', () => loadTasks());
$('#secretDialog').addEventListener('close', () => { $('#newSecret').textContent = ''; });
$('#taskDialog').addEventListener('close', () => { $$('#taskDialog video').forEach(video => video.pause()); });
window.addEventListener('popstate', route);

initMenu();
loadSession().then(route);
