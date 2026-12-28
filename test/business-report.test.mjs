import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { beijingDay, businessReport, businessReportCard, previousBeijingDate } from '../lib/business-report.mjs';
import { notifyBusinessReport } from '../lib/feishu.mjs';

const script = new URL('../scripts/business-report.mjs', import.meta.url).pathname;
let sequence = 0;
const user = (id, { role = 'user', alias = null, balance = 0, createdAt = '2026-12-01T00:00:00.000Z' } = {}) =>
  sql(`INSERT INTO users(id, username, admin_alias, password_hash, role, credit_balance_micro, created_at, doc_json) VALUES(:id, :id, :alias, 'x', :role, :balance, :createdAt, '{}')`)
    .run({ id, alias, role, balance: balance * 1e6, createdAt });
const entry = (userId, type, amount, createdAt, modelId = null) => {
  const id = `e${++sequence}`;
  sql(`INSERT INTO credit_entries(id, user_id, idempotency_key, type, amount_micro, balance_after_micro, created_at, doc_json) VALUES(:id, :userId, :id, :type, :amount, 0, :createdAt, :doc)`)
    .run({ id, userId, type, amount: Math.round(amount * 1e6), createdAt, doc: JSON.stringify(modelId ? { modelId } : {}) });
};
const wechat = (id, userId, doc) => sql(`INSERT INTO wechat_payment_orders(out_trade_no, user_id, app_id, doc_json) VALUES(:id, :userId, 'app', :doc)`).run({ id, userId, doc: JSON.stringify(doc) });
const video = (id, userId, { status = 'completed', micro, costYuan, createdAt }) =>
  sql(`INSERT INTO generations(id, user_id, type, status, credit_cost_micro, credit_status, pricing_snapshot_json, model_id, created_at, updated_at, doc_json)
    VALUES(:id, :userId, 'video', :status, :micro, 'charged', :snapshot, 'happywan', :createdAt, :createdAt, '{}')`)
    .run({ id, userId, status, micro, snapshot: costYuan === null ? null : JSON.stringify({ costYuan }), createdAt });

function withDatabase(t) {
  resetForTests();
  const dir = mkdtempSync(path.join(tmpdir(), 'business-report-'));
  openDatabase({ file: path.join(dir, 'studio.db') });
  t.after(() => { closeDatabase({ checkpoint: false }); rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

test('a Beijing day runs from 16:00 UTC to 16:00 UTC', () => {
  assert.deepEqual(beijingDay('2026-12-27'), { date: '2026-12-27', from: '2026-12-26T16:00:00.000Z', to: '2026-12-27T16:00:00.000Z' });
  assert.equal(previousBeijingDate(new Date('2026-12-28T00:00:00.000Z')), '2026-12-27');
  assert.equal(previousBeijingDate(new Date('2026-12-27T15:59:59.000Z')), '2026-12-26');
  for (const bad of ['2026-02-30', '12-27', '']) assert.throws(() => beijingDay(bad));
});

test('the report separates money, use and gifts, and leaves administrators out', t => {
  withDatabase(t);
  user('a', { alias: '大客户', balance: 500 });
  user('b', { createdAt: '2026-12-26T16:00:00.000Z' });
  user('boss', { role: 'admin' });
  // First and last instant of the day count; the next instant does not.
  entry('a', 'generation_charge', -100, '2026-12-26T16:00:00.000Z', 'midjourney');
  entry('a', 'generation_charge', -20, '2026-12-27T15:59:59.999Z', 'happywan');
  entry('a', 'generation_refund', 20, '2026-12-27T15:59:59.999Z', 'happywan');
  entry('a', 'generation_charge', -7, '2026-12-27T16:00:00.000Z', 'midjourney');
  entry('a', 'generation_charge', 0, '2026-12-27T01:00:00.000Z', 'midjourney');
  entry('b', 'llm_capture', -0.4, '2026-12-27T02:00:00.000Z');
  entry('b', 'code_redemption', 50, '2026-12-27T02:00:00.000Z');
  entry('b', 'admin_credit_adjustment', -5, '2026-12-27T02:00:00.000Z');
  entry('b', 'wechat_purchase', 110, '2026-12-27T03:00:00.000Z');
  entry('a', 'generation_charge', -40, '2026-12-26T10:00:00.000Z', 'midjourney');
  entry('boss', 'generation_charge', -999, '2026-12-27T02:00:00.000Z', 'midjourney');
  entry('boss', 'code_redemption', 999, '2026-12-27T02:00:00.000Z');
  // The paid price counts, not the credits with their bonus; unpaid orders do not.
  wechat('w1', 'b', { status: 'PAID', totalAmountFen: 1000, paidAt: '2026-12-27T03:00:00.000Z' });
  wechat('w2', 'b', { status: 'PENDING_PAYMENT', totalAmountFen: 9900, createdAt: '2026-12-27T03:00:00.000Z' });
  wechat('w3', 'a', { status: 'REFUNDED', totalAmountFen: 400, paidAt: '2026-12-26T03:00:00.000Z', updatedAt: '2026-12-27T05:00:00.000Z' });
  sql(`INSERT INTO alipay_payment_orders(out_trade_no, user_id, status, subject, total_amount_fen, credits_micro, paid_at, created_at, updated_at, doc_json)
    VALUES('ali', 'a', 'PAID', 'x', 3000, 300000000, '2026-12-27T04:00:00.000Z', '2026-12-27T04:00:00.000Z', '2026-12-27T04:00:00.000Z', '{}')`).run();
  video('v1', 'a', { micro: 10_000_000, costYuan: 0.6, createdAt: '2026-12-27T04:00:00.000Z' });
  video('v2', 'boss', { micro: 10_000_000, costYuan: 9, createdAt: '2026-12-27T04:00:00.000Z' });

  const report = businessReport('2026-12-27');
  assert.deepEqual(report.recharge, { yuan: 40, orders: 2, users: 2, previousYuan: 4, weekAverageYuan: 44 / 7 });
  assert.equal(report.refundYuan, 4);
  assert.equal(report.consumption.credits, 100.4);
  assert.equal(report.consumption.users, 2);
  assert.equal(report.consumption.previousCredits, 40);
  assert.equal(report.giftCredits, 50);
  assert.equal(report.newUsers, 1);
  // The balance is the one at the end of that day, so re-sending an old day stays right.
  assert.deepEqual(report.users, [
    { name: '大客户', credits: 100, paidYuan: 30, balance: 507 },
    { name: 'b', credits: 0.4, paidYuan: 10, balance: 0 },
  ]);
  assert.deepEqual(report.models, [
    { name: 'Midjourney V9', credits: 100, charges: 1, users: 1 },
    { name: '文字对话', credits: 0.4, charges: 1, users: 1 },
    { name: 'HappyWan', credits: 0, charges: 1, users: 1 },
  ]);
  assert.equal(report.video.costYuan, 0.6);
  assert.equal(Math.round(report.video.rate), 40);
  assert.equal(report.video.complete, true);
});

test('the card lists ten rows and folds the rest, and a quiet day still makes a card', t => {
  withDatabase(t);
  for (let index = 1; index <= 12; index++) {
    user(`u${index}`);
    entry(`u${index}`, 'generation_charge', -index * 10, '2026-12-27T01:00:00.000Z', `model-${index}`);
  }
  const { card } = businessReportCard(businessReport('2026-12-27'));
  assert.equal(card.header.title.content, '经营日报 · 12 月 27 日');
  const tables = card.elements.filter(item => item.tag === 'table');
  assert.equal(tables.length, 2);
  for (const table of tables) {
    assert.equal(table.rows.length, 10);
    const names = table.columns.map(column => column.name).sort();
    for (const row of table.rows) assert.deepEqual(Object.keys(row).sort(), names);
  }
  const text = JSON.stringify(card);
  assert.match(text, /其他 2 人：消耗 30，充值 ¥0/);
  assert.match(text, /其他 2 个模型：消耗 30/);

  const quiet = businessReportCard(businessReport('2026-12-20')).card;
  assert.equal(quiet.elements.some(item => item.tag === 'table'), false);
  assert.match(JSON.stringify(quiet), /充值\*\* ¥0，0 笔/);
  assert.doesNotMatch(JSON.stringify(quiet), /NaN|undefined|-0/);
});

test('the command previews without sending and refuses an unfinished day', async t => {
  const dir = withDatabase(t);
  closeDatabase({ checkpoint: true });
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, DATA_DIR: dir, FEISHU_WEBHOOK: '' }, encoding: 'utf8' });
  const preview = run('preview', '--date', '2026-12-20');
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).msg_type, 'interactive');
  assert.equal(run('send', '--date', '2026-12-20').status, 2);
  assert.equal(run('preview', '--date', '2999-01-01').status, 1);
  assert.equal(run('preview', '--dates', '2026-12-20').status, 1);
  assert.equal(run().status, 1);

  let sent;
  const card = JSON.parse(preview.stdout);
  await notifyBusinessReport(card, { env: { FEISHU_WEBHOOK: 'https://open.feishu.cn/open-apis/bot/v2/hook/test' }, fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return new Response('{"code":0}'); } });
  assert.deepEqual(sent, card);
});
