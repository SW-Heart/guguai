import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const slice = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const node = () => ({ dataset:{ state:'pending' }, setAttribute() {}, removeAttribute() {}, textContent:'', innerHTML:'', open:true });

// Order status by id; an Error stands for a failed request.
function shared(answers) {
  const nodes = new Map();
  const timers = [];
  return {
    timers, asked:[],
    $:selector => { if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector); },
    setTimeout:fn => { timers.push(fn); return timers.length; },
    clearTimeout:id => { if (id) timers[id - 1] = null; },
    pending:() => timers.filter(Boolean).length,
    async tick() { const index = timers.findLastIndex(Boolean); const fn = timers[index]; timers[index] = null; await fn(); await new Promise(resolve => setImmediate(resolve)); },
    async api(url) {
      const id = url.split('/').at(-2);
      const answer = answers[id];
      if (answer instanceof Error) throw answer;
      return { order:{ status:answer, credits:50 } };
    },
  };
}

function client(answers) {
  const app = read('../public/app.js');
  const env = shared(answers);
  const statuses = [];
  const successes = [];
  const state = { user:{ id:'u' }, alipayOrderNo:'', creditWallet:{ balance:90 } };
  const context = vm.createContext({
    ...env, state, console, Date, Promise,
    window:{ setTimeout:env.setTimeout },
    sessionStorage:{ setItem() {}, removeItem() {} }, alipayOrderStorageKey:() => 'key',
    accountScope:{ snapshot:() => 1, isCurrent:() => true },
    setAlipayStatus:message => statuses.push(message), closeWechatPayDialog() {}, markWechatPayExpired() {},
    loadCredits:async () => {}, setCreditBalance() {}, creditText:String, renderCreditPurchase() {},
    showPaymentSuccess:credits => successes.push(credits),
  });
  vm.runInContext(slice(app, 'let alipayPaymentPollTimer', 'let wechatPayCountdownTimer'), context);
  vm.runInContext(slice(app, 'function stopAlipayPaymentPolling()', 'async function startAlipayTopup()'), context);
  const order = id => { context.trackPaymentOrder(id); context.scheduleAlipayPaymentPolling(); };
  return { ...env, state, statuses, successes, order, context };
}

function platform(answers) {
  const app = read('../api-site/js/app.js');
  const env = shared(answers);
  const modes = [];
  const state = { payOrder:null, replacedPayOrders:[], payTimer:null };
  const context = vm.createContext({
    ...env, state, Date, Promise, setPayState:mode => modes.push(mode), toast() {}, refreshWallet:async () => {}, loadLedger() {},
  });
  vm.runInContext(slice(app, 'function stopPayPolling()', 'const PAY_RESULTS'), context);
  vm.runInContext(slice(app, 'function replacePayOrder(', 'async function submitRecharge('), context);
  const order = id => { context.replacePayOrder(id); context.schedulePayPolling(); };
  return { ...env, state, modes, order, context };
}

test('client reports a payment made on the QR code of a replaced order', async () => {
  const answers = { WXa:'PENDING_PAYMENT', WXb:'PENDING_PAYMENT' };
  const page = client(answers);
  page.order('WXa');
  page.order('WXb');
  await page.tick();
  assert.deepEqual(page.successes, []);
  answers.WXa = 'PAID';
  await page.tick();
  assert.deepEqual(page.successes, [50]);
  assert.equal(page.state.alipayOrderNo, '');
  // The newer code can still be paid, and that payment is reported too.
  assert.equal(page.pending(), 1);
  answers.WXb = 'PAID';
  await page.tick();
  assert.deepEqual(page.successes, [50, 50]);
  assert.equal(page.pending(), 0);
});

test('client keeps checking after a failed request', async () => {
  const answers = { WXa:new Error('offline') };
  const page = client(answers);
  page.order('WXa');
  await page.tick();
  assert.equal(page.pending(), 1);
  assert.ok(!page.statuses.includes('offline'));
  await page.context.refreshAlipayPayment();
  assert.equal(page.statuses.at(-1), '正在确认付款，到账后会自动显示。');
  assert.equal(page.pending(), 1);
  answers.WXa = 'PAID';
  await page.tick();
  assert.deepEqual(page.successes, [50]);
});

test('overlapping checks report one payment once', async () => {
  const page = client({ WXa:'PAID' });
  page.order('WXa');
  await Promise.all([page.context.refreshAlipayPayment(), page.context.refreshAlipayPayment({ polling:true })]);
  assert.deepEqual(page.successes, [50]);
});

test('client tells the buyer when the current order is closed', async () => {
  const page = client({ WXa:'CLOSED' });
  page.order('WXa');
  await page.tick();
  assert.equal(page.statuses.at(-1), '订单已关闭，请重新购买。');
  assert.equal(page.pending(), 0);
});

test('API platform reports payments on replaced orders and survives failed checks', async () => {
  const answers = { WXa:'PENDING_PAYMENT', WXb:new Error('offline') };
  const page = platform(answers);
  page.order('WXa');
  page.order('WXb');
  await page.tick();
  assert.deepEqual(page.modes, []);
  assert.equal(page.state.payOrder, 'WXb');
  answers.WXa = 'PAID';
  await page.context.checkPayment();
  assert.deepEqual(page.modes, ['paid']);
  assert.equal(page.state.payOrder, null);
  assert.deepEqual([...page.state.replacedPayOrders], ['WXb']);
});
