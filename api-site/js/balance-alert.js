// Low-balance e-mail alert on the top-up page.
import { $, api, formatNumber, formatTime, state, toast } from './core.js?v=11';

let settings = null;
let loadId = 0;
let codeTimer = 0;

const form = () => $('#alertForm');
const emailValue = () => form().elements.email.value.trim().toLowerCase();

function showError(message = '') {
  $('#alertError').textContent = message;
  $('#alertError').hidden = !message;
}

/** Also called whenever the balance in the header changes. */
export function renderAlertStatus() {
  if (!settings) return;
  const badge = $('#alertStatus');
  const available = state.wallet ? Number(state.wallet.available ?? state.wallet.balance) : null;
  const low = settings.enabled && available !== null && available < settings.threshold;
  badge.className = `status ${!settings.enabled ? 'status-muted' : low ? 'status-warn' : 'status-ok'}`;
  badge.textContent = !settings.enabled ? '未开启' : low ? '余额偏低' : '已开启';
  $('#alertEmailHint').textContent = settings.enabled && settings.notifiedAt ? `${formatTime(settings.notifiedAt)} 已发送提醒` : '';
}

function renderInputs() {
  const threshold = Number(form().elements.threshold.value);
  $('#alertYuan').textContent = threshold > 0 ? `约 ¥${formatNumber(threshold * 0.1, 2)}` : '';
  // An address that was confirmed before needs no new code.
  $('#alertCodeRow').hidden = !emailValue() || emailValue() === settings?.email;
}

function apply(next) {
  settings = next;
  const fields = form().elements;
  $('#alertPanel').hidden = !next.available;
  fields.threshold.value = next.threshold ?? '';
  fields.email.value = next.email;
  fields.code.value = '';
  $('#alertSubmit').textContent = next.enabled ? '保存' : '开启提醒';
  $('#alertDisable').hidden = !next.enabled;
  showError();
  renderInputs();
  renderAlertStatus();
}

export async function loadBalanceAlert() {
  const id = ++loadId;
  const user = state.user?.id;
  // Never show one account's address to the next one.
  if (settings && settings.user !== user) { settings = null; $('#alertPanel').hidden = true; }
  try {
    const next = await api('/api/console/balance-alert');
    if (id === loadId && state.user?.id === user) apply({ ...next, user });
  } catch { /* the rest of the page works without it */ }
}

function startCountdown(seconds) {
  clearInterval(codeTimer);
  const button = $('#alertSendCode');
  const until = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    button.disabled = left > 0;
    button.textContent = left > 0 ? `${left} 秒后重新获取` : '重新获取';
    if (left <= 0) clearInterval(codeTimer);
  };
  tick();
  codeTimer = setInterval(tick, 1000);
}

async function sendCode() {
  showError();
  const field = form().elements.email;
  if (!field.checkValidity() || !emailValue()) { showError('请输入正确的邮箱地址'); field.focus(); return; }
  const button = $('#alertSendCode');
  button.disabled = true;
  try {
    const result = await api('/api/console/balance-alert/code', { method:'POST', body:{ email:emailValue() } });
    startCountdown(result.retryAfter || 60);
    toast('验证码已发送，请查看邮箱');
    form().elements.code.focus();
  } catch (error) {
    showError(error.message);
    if (error.data?.retryAfter <= 60) startCountdown(error.data.retryAfter);
    else button.disabled = false;
  }
}

async function save(body, message) {
  const user = state.user?.id;
  const buttons = [$('#alertSubmit'), $('#alertDisable')];
  loadId += 1;
  showError();
  buttons.forEach(button => { button.disabled = true; });
  try {
    const next = await api('/api/console/balance-alert', { method:'PUT', body });
    if (state.user?.id !== user) return;
    apply({ ...next, user });
    toast(message);
  } catch (error) {
    showError(error.message);
  } finally { buttons.forEach(button => { button.disabled = false; }); }
}

function submit(event) {
  event.preventDefault();
  const fields = form().elements;
  const threshold = Number(fields.threshold.value);
  if (!(threshold > 0)) { showError('请输入提醒积分'); fields.threshold.focus(); return; }
  if (!emailValue() || !fields.email.checkValidity()) { showError('请输入正确的邮箱地址'); fields.email.focus(); return; }
  const code = fields.code.value.trim();
  if (!$('#alertCodeRow').hidden && !/^\d{6}$/.test(code)) { showError('请输入邮件中的 6 位验证码'); fields.code.focus(); return; }
  void save({ enabled:true, threshold, email:emailValue(), code }, settings?.enabled ? '已保存' : '余额提醒已开启');
}

export function initBalanceAlert() {
  form().addEventListener('submit', submit);
  form().addEventListener('input', renderInputs);
  $('#alertSendCode').addEventListener('click', () => { void sendCode(); });
  $('#alertDisable').addEventListener('click', () => { void save({ enabled:false }, '余额提醒已关闭'); });
}
