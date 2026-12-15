/**
 * Per-user image/video discounts.
 *
 * A discount is set on the smallest price unit, `modelId:quality` (the same
 * key the pricing table uses), and stored as basis points: 0.8 → 8000.
 * Prices are discounted when a task is quoted and created, so the charge, the
 * refund and the shown price always agree; changing a discount later never
 * touches tasks that were already submitted.
 */
import { sql, tx } from './db.mjs';
import { appendAuditEvent } from './audit.mjs';
import { modelPriceFields } from './pricing.mjs';
import { publicModelPrices } from './model-routes.mjs';
import { microToCredits } from './billing.mjs';

export const DISCOUNT_BP_SCALE = 10_000;

export function discountPriceKey(modelId, quality) {
  return `${String(modelId || '').trim().toLowerCase()}:${String(quality ?? '').trim().toLowerCase()}`;
}

/** Accepts 0.01–0.99 with at most four decimals; empty clears the discount. */
export function parseDiscountRate(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const invalid = () => Object.assign(new Error('折扣请填写 0.01 到 0.99 之间的数字，例如 0.8 表示 8 折；留空表示不打折'), { statusCode:400 });
  if (!/^0?\.\d{1,4}$/.test(text)) throw invalid();
  const bp = Math.round(Number(text) * DISCOUNT_BP_SCALE);
  if (!Number.isSafeInteger(bp) || bp < 100 || bp >= DISCOUNT_BP_SCALE) throw invalid();
  return bp;
}

export function discountRate(bp) {
  return Number.isSafeInteger(bp) && bp > 0 ? bp / DISCOUNT_BP_SCALE : null;
}

/** Image and video price units an administrator can discount. */
export function discountableModelPrices() {
  const items = new Map();
  for (const field of modelPriceFields()) {
    if (!['image', 'video'].includes(field.contentType)) continue;
    items.set(field.key, { key:field.key, modelId:field.modelId, label:field.label, quality:field.quality, contentType:field.contentType, credits:field.amount, unit:field.unit });
  }
  for (const price of publicModelPrices()) {
    const key = discountPriceKey(price.modelId, price.quality);
    if (items.has(key)) continue;
    items.set(key, { key, modelId:price.modelId, label:price.label, quality:price.quality, contentType:'video', credits:price.credits, unit:price.unit === 'request' ? '次' : '秒' });
  }
  return [...items.values()];
}

export function userModelDiscountBp(userId, modelId, quality) {
  if (!userId || !modelId) return null;
  const row = sql('SELECT discount_bp FROM user_model_discounts WHERE user_id = :userId AND price_key = :key')
    .get({ userId, key:discountPriceKey(modelId, quality) });
  return row?.discount_bp ?? null;
}

export function listUserModelDiscounts(userId) {
  return Object.fromEntries(sql('SELECT price_key, discount_bp FROM user_model_discounts WHERE user_id = :userId ORDER BY price_key')
    .all({ userId }).map(row => [row.price_key, discountRate(row.discount_bp)]));
}

/**
 * Replaces a user's whole discount table. `discounts` maps price keys to a
 * rate (0.8) or an empty value; keys outside the image/video price list are
 * rejected so a typo cannot silently do nothing.
 */
export function replaceUserModelDiscounts(userId, discounts, { actorUserId = null, audit = {} } = {}) {
  if (!discounts || typeof discounts !== 'object' || Array.isArray(discounts)) throw Object.assign(new Error('折扣设置格式无效'), { statusCode:400 });
  const known = new Set(discountableModelPrices().map(item => item.key));
  const next = new Map();
  for (const [rawKey, value] of Object.entries(discounts)) {
    const key = String(rawKey).trim().toLowerCase();
    const bp = parseDiscountRate(value);
    if (bp === null) continue;
    if (!known.has(key)) throw Object.assign(new Error('包含无法设置折扣的模型，请刷新后重试'), { statusCode:400 });
    next.set(key, bp);
  }
  return tx(() => {
    if (!sql('SELECT 1 FROM users WHERE id = :userId').get({ userId })) throw Object.assign(new Error('用户不存在'), { statusCode:404 });
    const before = listUserModelDiscounts(userId);
    const updatedAt = new Date().toISOString();
    sql('DELETE FROM user_model_discounts WHERE user_id = :userId').run({ userId });
    for (const [key, bp] of next) {
      sql(`INSERT INTO user_model_discounts(user_id, price_key, discount_bp, updated_at, updated_by)
        VALUES(:userId, :key, :bp, :updatedAt, :actorUserId)`).run({ userId, key, bp, updatedAt, actorUserId });
    }
    const after = listUserModelDiscounts(userId);
    appendAuditEvent({ actorUserId, action:'user.update_model_discounts', targetType:'user', targetId:userId, before, after, ...audit });
    return after;
  });
}

/**
 * Applies a discount to a pricing snapshot. The original price stays in the
 * snapshot so records can show it; the price version changes with the
 * discount, so a quote made before a discount change is re-confirmed.
 */
export function discountedSnapshot(snapshot, bp) {
  if (!snapshot || !Number.isSafeInteger(bp) || bp <= 0 || bp >= DISCOUNT_BP_SCALE) return snapshot;
  const totalMicro = Math.round(snapshot.totalMicro * bp / DISCOUNT_BP_SCALE);
  return {
    ...snapshot,
    originalTotalMicro:snapshot.totalMicro,
    originalTotal:microToCredits(snapshot.totalMicro),
    discountBp:bp,
    totalMicro,
    total:microToCredits(totalMicro),
    ...(snapshot.salePriceYuan !== undefined ? { salePriceYuan:totalMicro / 10_000_000 } : {}),
    ...(snapshot.priceVersion ? { priceVersion:discountedPriceVersion(snapshot.priceVersion, bp) } : {}),
  };
}

export function discountedPriceVersion(priceVersion, bp) {
  return priceVersion && bp ? `${priceVersion}-d${bp}` : priceVersion;
}

/** Ledger fields describing a discounted charge (empty when none). */
export function discountEntryFields(snapshot, chargedMicro) {
  if (!snapshot?.discountBp || !Number.isSafeInteger(chargedMicro) || chargedMicro <= 0) return {};
  return { discountBp:snapshot.discountBp, originalAmountMicro:snapshot.originalTotalMicro };
}
