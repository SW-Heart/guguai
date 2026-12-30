// Low-balance e-mail alert: a button on the top-up card that opens a dialog.
import { $, api, formatNumber, state, toast } from './core.js?v=11';

let settings = null;
let loadId = 0;
let codeTimer = 0;
let editingEmail = true;

const form = () => $('#alertForm');
const emailValue = () => form().elements.email.value.trim().toLowerCase();

function showError(message = '') {
  $('#alertError').textContent = message;
  $('#alertError').hidden = !message;
}

/** Also called whenever the balance in the header changes. */
export function renderAlertStatus() {
  const button = $('#alertButton');
  button.hidden = !settings?.available;
  if (!settings) return;
  const available = state.wallet ? Number(state.wallet.available ?? state.wallet.balance) : null;
  const low = settings.enabled && available !== null && available < settings.threshold;
  button.classList.toggle('is-on', settings.enabled && !low);
  button.classList.toggle('is-low', low);
  $('#alertButtonText').textContent = settings.enabled ? `低于 ${formatNumber(settings.threshold, 2)} 积分时提醒` : '余额提醒';
}

function renderYuan() {
  const threshold = Number(form().elements.threshold.value);
  $('#alertYuan').textContent = threshold > 0 ? `约 ¥${formatNumber(threshold * 0.1, 2)}` : '';
}

function setEmailEditing(editing) {
  editingEmail = editing;
  $('#alertEmailSaved').hidden = editing;
  $('#alertEmailEdit').hidden = !editing;
  $('#alertEmailLabel').textContent = settings?.email ? '新的通知邮箱' : '通知邮箱';
}

function open() {
  const fields = form().elements;
  form().reset();
  fields.threshold.value = settings.threshold ?? '';
  $('#alertEmailText').textContent = settings.email;
  $('#alertSubmit').textContent = settings.enabled ? '保存' : '开启提醒';
  $('#alertDisable').hidden = !settings.enabled;
  setEmailEditing(!settings.email);
  showError();
  renderYuan();
  $('#alertDialog').showModal();
  fields.threshold.focus();
}

export async function loadBalanceAlert() {
  const id = ++loadId;
  const user = state.user?.id;
  // Never show one account's address to the next one.
  if (settings && settings.user !== user) { settings = null; renderAlertStatus(); }
  try {
    const next = await api('/api/console/balance-alert');
    if (id !== loadId || state.user?.id !== user) return;
    settings = { ...next, user };
    renderAlertStatus();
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

function checkEmail() {
  const field = form().elements.email;
  if (emailValue() && field.checkValidity()) return true;
  showError('请输入正确的邮箱地址');
  field.focus();
  return false;
}

async function sendCode() {
  showError();
  if (!checkEmail()) return;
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
    settings = { ...next, user };
    renderAlertStatus();
    $('#alertDialog').close();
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
  const body = { enabled:true, threshold, email:settings.email };
  if (editingEmail) {
    if (!checkEmail()) return;
    body.email = emailValue();
    body.code = fields.code.value.trim();
    // The address already in use needs no new code.
    if (body.email !== settings.email && !/^\d{6}$/.test(body.code)) { showError('请输入邮件中的 6 位验证码'); fields.code.focus(); return; }
  }
  void save(body, settings.enabled ? '已保存' : '余额提醒已开启');
}

export function initBalanceAlert() {
  $('#alertButton').addEventListener('click', open);
  form().addEventListener('submit', submit);
  form().elements.threshold.addEventListener('input', renderYuan);
  $('#alertEmailChange').addEventListener('click', () => { setEmailEditing(true); showError(); form().elements.email.focus(); });
  $('#alertCancel').addEventListener('click', () => {
    // Backing out of an address change returns to the saved address first.
    if (editingEmail && settings?.email) { form().elements.email.value = ''; form().elements.code.value = ''; showError(); setEmailEditing(false); }
    else $('#alertDialog').close();
  });
  $('#alertSendCode').addEventListener('click', () => { void sendCode(); });
  $('#alertDisable').addEventListener('click', () => { void save({ enabled:false }, '余额提醒已关闭'); });
}
