import { sql } from './db.mjs';
import { microToCredits } from './billing.mjs';
import { purchaseBonusMicro } from './ledger.mjs';

const STATUSES = { PARTIALLY_REFUNDED:'partially_refunded', REFUNDING:'refunding', REFUNDED:'refunded' };

/** Completed top-ups of one account, newest first. Orders that were never paid are not bills. */
export function listRechargeBills(userId, { limit = 20, before = '' } = {}) {
  const [beforeTime = '', beforeId = ''] = String(before).split('|');
  const rows = sql(`
    SELECT * FROM (
      SELECT out_trade_no AS id, 'wechat' AS method, json_extract(doc_json, '$.paidAt') AS time,
             json_extract(doc_json, '$.totalAmountFen') AS amountFen,
             CAST(ROUND(json_extract(doc_json, '$.credits') * 1000000) AS INTEGER) AS creditsMicro,
             CASE WHEN json_extract(doc_json, '$.status') = 'REFUNDED' THEN json_extract(doc_json, '$.totalAmountFen') ELSE 0 END AS refundedFen,
             json_extract(doc_json, '$.status') AS status
      FROM wechat_payment_orders WHERE user_id = :userId AND json_extract(doc_json, '$.paidAt') IS NOT NULL
      UNION ALL
      SELECT out_trade_no, 'alipay', paid_at, total_amount_fen, credits_micro, refunded_amount_fen, status
      FROM alipay_payment_orders WHERE user_id = :userId AND paid_at IS NOT NULL
      UNION ALL
      SELECT id, 'code', used_at, NULL, credits_micro, 0, 'PAID'
      FROM redemption_code_uses WHERE user_id = :userId
    )
    WHERE :beforeTime = '' OR time < :beforeTime OR (time = :beforeTime AND id < :beforeId)
    ORDER BY time DESC, id DESC LIMIT :limit`).all({ userId, beforeTime, beforeId, limit:limit + 1 });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    bills:page.map(row => ({
      // A redemption has no order number the customer could use.
      orderId:row.method === 'code' ? null : row.id,
      method:row.method,
      time:row.time,
      amountYuan:row.amountFen === null ? null : row.amountFen / 100,
      refundedYuan:row.refundedFen / 100,
      credits:microToCredits(row.creditsMicro),
      bonusCredits:row.method === 'code' ? 0 : microToCredits(purchaseBonusMicro(userId, row.id, row.method)),
      status:STATUSES[row.status] || 'paid',
    })),
    nextCursor:rows.length > limit ? `${last.time}|${last.id}` : null,
  };
}
