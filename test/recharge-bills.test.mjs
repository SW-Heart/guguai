import test from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { insertUser } from '../lib/store.mjs';
import { creditAlipayPurchase } from '../lib/ledger.mjs';
import { listRechargeBills } from '../lib/recharge-bills.mjs';

const at = minute => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();

test('top-up bills list only completed top-ups of the account, newest first', async t => {
  resetForTests();
  openDatabase({ file:':memory:' });
  t.after(() => { closeDatabase({ checkpoint:false }); resetForTests(); });
  for (const id of ['a', 'b']) insertUser({ id, username:id, role:'user', status:'active', passwordHash:'x', createdAt:at(0) });
  const wechat = (id, userId, doc) => sql("INSERT INTO wechat_payment_orders(out_trade_no, user_id, app_id, doc_json) VALUES(:id, :userId, 'app', :doc)").run({ id, userId, doc:JSON.stringify(doc) });
  const alipay = (id, status, refunded, paidAt) => sql(`INSERT INTO alipay_payment_orders(out_trade_no, user_id, status, subject, total_amount_fen, credits_micro, refunded_amount_fen, paid_at, created_at, updated_at, doc_json)
    VALUES(:id, 'a', :status, 's', 5000, 500000000, :refunded, :paidAt, :now, :now, '{}')`).run({ id, status, refunded, paidAt, now:at(0) });
  wechat('WX1', 'a', { status:'PAID', totalAmountFen:1050, credits:105, paidAt:at(5) });
  wechat('WX2', 'a', { status:'REFUNDED', totalAmountFen:1000, credits:100, paidAt:at(4) });
  wechat('WX3', 'a', { status:'PENDING_PAYMENT', totalAmountFen:1000, credits:100, paidAt:null });
  wechat('WX4', 'b', { status:'PAID', totalAmountFen:1000, credits:100, paidAt:at(9) });
  alipay('ALI1', 'PARTIALLY_REFUNDED', 2000, at(3));
  alipay('ALI2', 'PENDING_PAYMENT', 0, null);
  sql(`INSERT INTO redemption_codes(code, enabled, max_uses, used_count, credits_micro, note, created_by, created_at, updated_at) VALUES('GUGU-TEST', 1, 5, 1, 20000000, '', 'a', :now, :now)`).run({ now:at(0) });
  sql(`INSERT INTO redemption_code_uses(id, code, user_id, username_snapshot, credits_micro, used_at) VALUES('use1', 'GUGU-TEST', 'a', 'a', 20000000, :now)`).run({ now:at(5) });
  await creditAlipayPurchase('a', 'WX1', 105_000_000, { provider:'wechat', bonusMicro:10_000_000 });

  const { bills, nextCursor } = listRechargeBills('a');
  assert.equal(nextCursor, null);
  assert.deepEqual(bills.map(bill => [bill.method, bill.orderId, bill.amountYuan, bill.refundedYuan, bill.credits, bill.bonusCredits, bill.status]), [
    ['code', null, null, 0, 20, 0, 'paid'],
    ['wechat', 'WX1', 10.5, 0, 105, 10, 'paid'],
    ['wechat', 'WX2', 10, 10, 100, 0, 'refunded'],
    ['alipay', 'ALI1', 50, 20, 500, 0, 'partially_refunded'],
  ]);

  const paged = [];
  let before = '';
  do { const page = listRechargeBills('a', { limit:1, before }); paged.push(...page.bills); before = page.nextCursor; } while (before);
  assert.deepEqual(paged, bills, 'paging neither repeats nor skips entries with the same time');
});
