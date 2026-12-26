/**
 * Credit accounting on SQLite.
 *
 * Every operation updates the wallet and appends its ledger entry inside one
 * transaction, so the invariant `balance == SUM(entries.amount_micro)` holds
 * even if the process dies mid-operation. The old implementation wrote
 * users.json and the ledger file separately and unwound by hand, which left a
 * window where a crash produced a balance with no matching entry.
 *
 * Idempotency is enforced by the UNIQUE(user_id, idempotency_key) constraint on
 * credit_entries: replaying `charge-{generationId}` can never double-charge.
 *
 * The transaction bodies are deliberately synchronous. node:sqlite is a
 * synchronous API, and awaiting inside a transaction would let unrelated work
 * interleave on the shared connection.
 */
import { randomUUID } from 'node:crypto';
import { sql, tx } from './db.mjs';
import { withUserLock } from './user-lock.mjs';
import { returnTrialUse } from './trial-passes.mjs';
import { creditsToMicro, llmCostMicro, microToCredits } from './billing.mjs';

let config = { llmRates: null, llmProtocol: 'openai-compatible', llmModel: '' };

export function configureLedger({ llmRates, llmProtocol, llmModel }) {
  config = { llmRates, llmProtocol, llmModel };
}

const now = () => new Date().toISOString();

// ---------------------------------------------------------------- wallet

function selectUser(userId) {
  return sql(`
    SELECT id, username, role, credit_balance_micro AS balanceMicro,
           credit_held_micro AS heldMicro, doc_json
    FROM users WHERE id = :userId`).get({ userId });
}

function snapshot(balanceMicro, heldMicro) {
  const availableMicro = Math.max(0, balanceMicro - heldMicro);
  return {
    balance: microToCredits(balanceMicro),
    held: microToCredits(heldMicro),
    available: microToCredits(availableMicro),
    balanceMicro,
    heldMicro,
    availableMicro,
  };
}

/** Writes both wallet columns in one statement so the CHECK constraints never
 *  observe an intermediate state where held > balance. */
function writeWallet(userId, balanceMicro, heldMicro) {
  const row = sql('SELECT doc_json FROM users WHERE id = :userId').get({ userId });
  const doc = row ? JSON.parse(row.doc_json) : {};
  doc.creditBalanceMicro = balanceMicro;
  doc.creditHeldMicro = heldMicro;
  doc.credits = microToCredits(balanceMicro);
  sql(`
    UPDATE users
    SET credit_balance_micro = :balanceMicro,
        credit_held_micro    = :heldMicro,
        doc_json             = :docJson
    WHERE id = :userId`).run({ userId, balanceMicro, heldMicro, docJson: JSON.stringify(doc) });
}

function appendEntry(userId, idempotencyKey, entry) {
  const amountMicro = entry.amountMicro ?? 0;
  const record = {
    id: randomUUID(),
    userId,
    ...entry,
    amount: microToCredits(Math.abs(amountMicro)) * (amountMicro < 0 ? -1 : 1),
    amountMicro,
    createdAt: now(),
  };
  sql(`
    INSERT INTO credit_entries(id, user_id, actor_user_id, idempotency_key, type, reason_code, note, external_ref,
                               amount_micro, balance_after_micro, generation_id, request_id, created_at, doc_json)
    VALUES(:id, :userId, :actorUserId, :idempotencyKey, :type, :reasonCode, :note, :externalRef,
           :amountMicro, :balanceAfterMicro, :generationId, :requestId, :createdAt, :docJson)`).run({
    id: record.id,
    userId,
    actorUserId: record.actorUserId ?? null,
    idempotencyKey,
    type: record.type,
    reasonCode: record.reasonCode ?? null,
    note: record.note ?? null,
    externalRef: record.externalRef ?? null,
    amountMicro,
    balanceAfterMicro: record.balanceAfterMicro,
    generationId: record.generationId ?? null,
    requestId: record.requestId ?? null,
    createdAt: record.createdAt,
    docJson: JSON.stringify(record),
  });
  return record;
}

function findEntry(userId, idempotencyKey) {
  const row = sql(`
    SELECT doc_json FROM credit_entries
    WHERE user_id = :userId AND idempotency_key = :idempotencyKey`).get({ userId, idempotencyKey });
  return row ? JSON.parse(row.doc_json) : null;
}

export function walletOf(userId) {
  const user = selectUser(userId);
  return user ? snapshot(user.balanceMicro, user.heldMicro) : null;
}

export function redeemCreditCode(userId, input) {
  const code = typeof input === 'string' ? input.trim().toUpperCase() : '';
  if (!/^[A-Z0-9-]{8,40}$/.test(code)) throw Object.assign(new Error('请输入有效的兑换码'), { statusCode:400 });
  return withUserLock(userId, () => tx(() => {
    const user = selectUser(userId);
    if (!user) throw Object.assign(new Error('账号不存在'), { statusCode:404 });
    const row = sql('SELECT * FROM redemption_codes WHERE code = :code').get({ code });
    const fail = message => { throw Object.assign(new Error(message), { statusCode:409 }); };
    if (!row) fail('兑换码无效，请检查后重试');
    if (sql('SELECT 1 FROM redemption_code_uses WHERE code = :code AND user_id = :userId').get({ code, userId })) fail('你已使用过此兑换码');
    if (!row.enabled) fail('兑换码已停用');
    const usedAt = now();
    if (row.expires_at && row.expires_at <= usedAt) fail('兑换码已过期');
    if (row.used_count >= row.max_uses) fail('兑换码已兑完');
    const balanceMicro = user.balanceMicro + row.credits_micro;
    if (!Number.isSafeInteger(balanceMicro)) fail('积分余额超出上限，请联系客服');
    const updated = sql(`UPDATE redemption_codes SET used_count = used_count + 1, updated_at = :usedAt
      WHERE code = :code AND enabled = 1 AND used_count < max_uses AND (expires_at IS NULL OR expires_at > :usedAt)`)
      .run({ code, usedAt }).changes;
    if (updated !== 1) fail('兑换码暂不可用，请重新尝试');
    sql(`INSERT INTO redemption_code_uses(id, code, user_id, username_snapshot, credits_micro, used_at)
      VALUES(:id, :code, :userId, :username, :creditsMicro, :usedAt)`)
      .run({ id:randomUUID(), code, userId, username:user.username, creditsMicro:row.credits_micro, usedAt });
    writeWallet(userId, balanceMicro, user.heldMicro);
    appendEntry(userId, `redemption-${code}`, { type:'code_redemption', amountMicro:row.credits_micro,
      balanceAfter:microToCredits(balanceMicro), balanceAfterMicro:balanceMicro, note:'兑换码兑换' });
    return { ...snapshot(balanceMicro, user.heldMicro), credits:microToCredits(row.credits_micro) };
  }));
}

// ---------------------------------------------------------------- holds

function selectHold(userId, id) {
  const row = sql('SELECT doc_json FROM billing_holds WHERE user_id = :userId AND id = :id')
    .get({ userId, id });
  return row ? JSON.parse(row.doc_json) : null;
}

function writeHold(userId, hold) {
  sql(`
    INSERT INTO billing_holds(id, user_id, type, status, reserved_micro, charged_micro,
                              created_at, updated_at, doc_json)
    VALUES(:id, :userId, :type, :status, :reservedMicro, :chargedMicro,
           :createdAt, :updatedAt, :docJson)
    ON CONFLICT(user_id, id) DO UPDATE SET
      status         = excluded.status,
      charged_micro  = excluded.charged_micro,
      updated_at     = excluded.updated_at,
      doc_json       = excluded.doc_json`).run({
    id: hold.id,
    userId,
    type: hold.type ?? 'llm',
    status: hold.status,
    reservedMicro: hold.reservedMicro,
    chargedMicro: hold.chargedMicro ?? null,
    createdAt: hold.createdAt,
    updatedAt: hold.updatedAt,
    docJson: JSON.stringify(hold),
  });
}

function writeLlmUsage(userId, usage) {
  sql(`
    INSERT INTO llm_usage(id, user_id, status, model, input_tokens, output_tokens,
                          charged_micro, created_at, doc_json)
    VALUES(:id, :userId, :status, :model, :inputTokens, :outputTokens,
           :chargedMicro, :createdAt, :docJson)
    ON CONFLICT(user_id, id) DO UPDATE SET
      status        = excluded.status,
      model         = excluded.model,
      input_tokens  = excluded.input_tokens,
      output_tokens = excluded.output_tokens,
      charged_micro = excluded.charged_micro,
      doc_json      = excluded.doc_json`).run({
    id: usage.id,
    userId,
    status: usage.status ?? null,
    model: usage.model ?? null,
    inputTokens: Number.isSafeInteger(usage.inputTokens) ? usage.inputTokens : null,
    outputTokens: Number.isSafeInteger(usage.outputTokens) ? usage.outputTokens : null,
    chargedMicro: Number.isSafeInteger(usage.chargedMicro) ? usage.chargedMicro : null,
    createdAt: usage.createdAt,
    docJson: JSON.stringify(usage),
  });
}

export function llmUsageOf(userId, id) {
  const row = sql('SELECT doc_json FROM llm_usage WHERE user_id = :userId AND id = :id')
    .get({ userId, id });
  return row ? JSON.parse(row.doc_json) : null;
}

// ---------------------------------------------------------------- operations

export function chargeGenerationMicro(userId, generationId, costMicro, metadata = {}) {
  return withUserLock(userId, () => tx(() => {
    const key = `charge-${generationId}`;
    const replay = findEntry(userId, key);
    const user = selectUser(userId);
    if (!user) return { status: 401, error: '账号不存在' };
    if (replay) return snapshot(user.balanceMicro, user.heldMicro);
    if (!Number.isSafeInteger(costMicro) || costMicro < 0) throw new Error('生成费用无效');

    const availableMicro = Math.max(0, user.balanceMicro - user.heldMicro);
    if (availableMicro < costMicro) {
      return {
        status: 402,
        error: `积分不足，本次需要 ${microToCredits(costMicro)} 积分，当前可用 ${microToCredits(availableMicro)} 积分`,
        balance: microToCredits(user.balanceMicro),
        available: microToCredits(availableMicro),
      };
    }

    const balanceMicro = user.balanceMicro - costMicro;
    writeWallet(userId, balanceMicro, user.heldMicro);
    const { onCharged, ...entryMetadata } = metadata;
    appendEntry(userId, key, {
      type: 'generation_charge', amountMicro: -costMicro,
      balanceAfter: microToCredits(balanceMicro), balanceAfterMicro: balanceMicro,
      generationId, ...entryMetadata, note: entryMetadata.note || '生成任务预扣费',
    });
    onCharged?.();
    return snapshot(balanceMicro, user.heldMicro);
  }));
}

export function chargeGeneration(userId, generationId, cost) {
  return Promise.resolve().then(() => chargeGenerationMicro(userId, generationId, creditsToMicro(cost)));
}

export function refundGenerationMicro(userId, generationId, costMicro, metadata = {}) {
  return withUserLock(userId, () => tx(() => {
    const key = `refund-${generationId}`;
    const user = selectUser(userId);
    if (!user) throw new Error('退款账号不存在');
    if (findEntry(userId, key)) return microToCredits(user.balanceMicro);
    if (!Number.isSafeInteger(costMicro) || costMicro < 0) throw new Error('退款金额无效');

    const balanceMicro = user.balanceMicro + costMicro;
    writeWallet(userId, balanceMicro, user.heldMicro);
    returnTrialUse(userId, generationId);
    // A refund of a discounted charge carries the same discount, so records show both.
    const charge = findEntry(userId, `charge-${generationId}`);
    const discount = charge?.discountBp && -charge.amountMicro === costMicro
      ? { discountBp: charge.discountBp, originalAmountMicro: charge.originalAmountMicro } : {};
    appendEntry(userId, key, {
      type: 'generation_refund', amountMicro: costMicro,
      balanceAfter: microToCredits(balanceMicro), balanceAfterMicro: balanceMicro,
      generationId, ...discount, ...metadata, note: metadata.note || '生成失败自动退回',
    });
    return microToCredits(balanceMicro);
  }));
}

export function refundGeneration(userId, generationId, cost) {
  return Promise.resolve().then(() => refundGenerationMicro(userId, generationId, creditsToMicro(cost)));
}

/** Adds or removes credits through the same locked, transactional ledger path. */
export function adjustCredits(userId, amountMicro, { actorUserId, idempotencyKey, reasonCode, note = '', externalRef = null, onAudit = null } = {}) {
  return withUserLock(userId, () => tx(() => {
    if (!Number.isSafeInteger(amountMicro) || amountMicro === 0) throw Object.assign(new Error('调账金额必须是非零安全整数'), { statusCode: 400 });
    if (!idempotencyKey) throw Object.assign(new Error('调账幂等键不能为空'), { statusCode: 400 });
    const existing = findEntry(userId, idempotencyKey);
    if (existing) return { ...snapshot(selectUser(userId).balanceMicro, selectUser(userId).heldMicro), entry: existing, replay: true };
    const user = selectUser(userId);
    if (!user) throw Object.assign(new Error('账号不存在'), { statusCode: 404 });
    const balanceMicro = user.balanceMicro + amountMicro;
    if (balanceMicro < user.heldMicro || balanceMicro < 0) throw Object.assign(new Error('调账后余额不能低于冻结积分'), { statusCode: 409 });
    writeWallet(userId, balanceMicro, user.heldMicro);
    const entry = appendEntry(userId, idempotencyKey, {
      type: 'admin_credit_adjustment', amountMicro, balanceAfter: microToCredits(balanceMicro),
      balanceAfterMicro: balanceMicro, actorUserId, reasonCode, note: String(note).slice(0, 500), externalRef,
    });
    onAudit?.({ before: snapshot(user.balanceMicro, user.heldMicro), after: snapshot(balanceMicro, user.heldMicro), entry });
    return { ...snapshot(balanceMicro, user.heldMicro), entry, replay: false };
  }));
}

/** Credits a paid Alipay order exactly once and lets the caller update its
 * payment row in the same SQLite transaction. */
export function creditAlipayPurchase(userId, outTradeNo, amountMicro, { onCredited = null, provider = 'alipay', bonusMicro = 0, bonusNote = '充值活动赠送' } = {}) {
  return withUserLock(userId, () => tx(() => {
    if (!outTradeNo) throw Object.assign(new Error('支付宝商户订单号不能为空'), { statusCode: 400 });
    if (!Number.isSafeInteger(amountMicro) || amountMicro <= 0) throw Object.assign(new Error('到账积分无效'), { statusCode: 400 });
    if (!Number.isSafeInteger(bonusMicro) || bonusMicro < 0) throw Object.assign(new Error('赠送积分无效'), { statusCode: 400 });
    const idempotencyKey = `${provider}-payment-${outTradeNo}`;
    const existing = findEntry(userId, idempotencyKey);
    const user = selectUser(userId);
    if (!user) throw Object.assign(new Error('账号不存在'), { statusCode: 404 });
    if (existing) {
      onCredited?.({ replay: true, entry: existing, balanceMicro: user.balanceMicro });
      return { ...snapshot(user.balanceMicro, user.heldMicro), entry: existing, replay: true };
    }

    const balanceMicro = user.balanceMicro + amountMicro;
    if (!Number.isSafeInteger(balanceMicro)) throw Object.assign(new Error('到账后积分余额超出安全范围'), { statusCode: 409 });
    writeWallet(userId, balanceMicro, user.heldMicro);
    const entry = appendEntry(userId, idempotencyKey, {
      type: `${provider}_purchase`,
      amountMicro,
      balanceAfter: microToCredits(balanceMicro),
      balanceAfterMicro: balanceMicro,
      externalRef: outTradeNo,
      note: provider === 'wechat' ? '微信充值到账' : '支付宝充值到账',
    });
    let finalMicro = balanceMicro;
    let bonusEntry = null;
    if (bonusMicro > 0) {
      // The bonus shares the purchase transaction, so a replayed payment can
      // never grant it twice and a crash can never grant it alone.
      finalMicro = balanceMicro + bonusMicro;
      if (!Number.isSafeInteger(finalMicro)) throw Object.assign(new Error('到账后积分余额超出安全范围'), { statusCode: 409 });
      writeWallet(userId, finalMicro, user.heldMicro);
      bonusEntry = appendEntry(userId, purchaseBonusKey(provider, outTradeNo), {
        type: 'promotion_bonus',
        amountMicro: bonusMicro,
        balanceAfter: microToCredits(finalMicro),
        balanceAfterMicro: finalMicro,
        externalRef: outTradeNo,
        note: bonusNote,
      });
    }
    onCredited?.({ replay: false, entry, bonusEntry, balanceMicro: finalMicro });
    return { ...snapshot(finalMicro, user.heldMicro), entry, bonusEntry, replay: false };
  }));
}

function purchaseBonusKey(provider, outTradeNo) {
  return `${provider}-payment-bonus-${outTradeNo}`;
}

/** Promotion credits actually granted with a paid order (0 when none). */
export function purchaseBonusMicro(userId, outTradeNo, provider = 'alipay') {
  const entry = findEntry(userId, purchaseBonusKey(provider, outTradeNo));
  return Number.isSafeInteger(entry?.amountMicro) && entry.amountMicro > 0 ? entry.amountMicro : 0;
}

export function reserveAlipayRefundCredits(userId, outRequestNo, amountMicro, { provider = 'alipay', onReserved = null } = {}) {
  return withUserLock(userId, () => tx(() => {
    if (!outRequestNo || !Number.isSafeInteger(amountMicro) || amountMicro <= 0) throw Object.assign(new Error('退款积分冻结参数无效'), { statusCode: 400 });
    const existing = selectHold(userId, outRequestNo);
    if (existing) { onReserved?.(); return existing; }
    const user = selectUser(userId);
    if (!user) throw Object.assign(new Error('账号不存在'), { statusCode: 404 });
    const availableMicro = Math.max(0, user.balanceMicro - user.heldMicro);
    if (availableMicro < amountMicro) throw Object.assign(new Error('可用积分不足，无法发起退款'), { statusCode: 409 });
    const createdAt = now();
    const hold = { id: outRequestNo, type: `${provider}_refund`, status: 'held', reservedMicro: amountMicro, chargedMicro: null, createdAt, updatedAt: createdAt };
    writeWallet(userId, user.balanceMicro, user.heldMicro + amountMicro);
    writeHold(userId, hold);
    onReserved?.();
    return hold;
  }));
}

export function captureAlipayRefundCredits(userId, outRequestNo, { provider = 'alipay', onCaptured = null } = {}) {
  return withUserLock(userId, () => tx(() => {
    const hold = selectHold(userId, outRequestNo);
    if (!hold) throw Object.assign(new Error('退款积分冻结记录不存在'), { statusCode: 409 });
    const user = selectUser(userId);
    if (!user) throw Object.assign(new Error('账号不存在'), { statusCode: 404 });
    const idempotencyKey = `${provider}-refund-${outRequestNo}`;
    const existing = findEntry(userId, idempotencyKey);
    if (existing || hold.status === 'captured') { onCaptured?.(); return { ...snapshot(user.balanceMicro, user.heldMicro), replay: true }; }
    if (hold.status !== 'held' || user.heldMicro < hold.reservedMicro || user.balanceMicro < hold.reservedMicro) {
      throw Object.assign(new Error('退款积分冻结状态异常'), { statusCode: 409 });
    }
    const balanceMicro = user.balanceMicro - hold.reservedMicro;
    const heldMicro = user.heldMicro - hold.reservedMicro;
    writeWallet(userId, balanceMicro, heldMicro);
    appendEntry(userId, idempotencyKey, {
      type: `${provider}_refund`,
      amountMicro: -hold.reservedMicro,
      balanceAfter: microToCredits(balanceMicro),
      balanceAfterMicro: balanceMicro,
      externalRef: outRequestNo,
      note: provider === 'wechat' ? '微信退款扣回积分' : '支付宝退款扣回积分',
    });
    hold.status = 'captured';
    hold.chargedMicro = hold.reservedMicro;
    hold.updatedAt = now();
    writeHold(userId, hold);
    onCaptured?.();
    return { ...snapshot(balanceMicro, heldMicro), replay: false };
  }));
}

export function releaseAlipayRefundCredits(userId, outRequestNo, { onReleased = null } = {}) {
  return withUserLock(userId, () => tx(() => {
    const hold = selectHold(userId, outRequestNo);
    const user = selectUser(userId);
    if (!hold || !user || hold.status !== 'held') return user ? snapshot(user.balanceMicro, user.heldMicro) : null;
    writeWallet(userId, user.balanceMicro, Math.max(0, user.heldMicro - hold.reservedMicro));
    hold.status = 'released';
    hold.updatedAt = now();
    writeHold(userId, hold);
    onReleased?.();
    return snapshot(user.balanceMicro, Math.max(0, user.heldMicro - hold.reservedMicro));
  }));
}

export function reserveLlmCredits(userId, requestId, reservedMicro, metadata = {}) {
  return withUserLock(userId, () => tx(() => {
    const existing = selectHold(userId, requestId);
    if (existing) return existing;

    const user = selectUser(userId);
    if (!user) return { status: 401, error: '账号不存在' };

    const availableMicro = Math.max(0, user.balanceMicro - user.heldMicro);
    if (availableMicro < reservedMicro) {
      return {
        status: 402,
        error: `积分不足，本次最多需要 ${microToCredits(reservedMicro)} 积分，当前可用 ${microToCredits(availableMicro)} 积分`,
        ...snapshot(user.balanceMicro, user.heldMicro),
      };
    }

    const heldMicro = user.heldMicro + reservedMicro;
    const hold = {
      id: requestId, userId, type: 'llm', status: 'held', reservedMicro,
      ...metadata, llmRates:{ ...(metadata.llmRates || config.llmRates) }, createdAt: now(), updatedAt: now(),
    };
    writeWallet(userId, user.balanceMicro, heldMicro);
    writeHold(userId, hold);
    appendEntry(userId, `hold-${requestId}`, {
      type: 'llm_hold',
      amountMicro: 0,
      heldMicro: reservedMicro,
      balanceAfter: microToCredits(user.balanceMicro),
      balanceAfterMicro: user.balanceMicro,
      requestId,
      note: 'LLM 调用额度冻结',
    });
    return { ...hold, wallet: snapshot(user.balanceMicro, heldMicro) };
  }));
}

export function settleLlmCredits(userId, requestId, result, metadata = {}) {
  return withUserLock(userId, () => tx(() => {
    const hold = selectHold(userId, requestId);
    if (!hold) throw new Error('LLM 计费冻结记录不存在');
    if (hold.status === 'settled') return llmUsageOf(userId, requestId);
    if (hold.status !== 'held') throw new Error(`LLM 计费记录状态不允许结算：${hold.status}`);

    const rates = hold.llmRates || config.llmRates;
    const actualMicro = llmCostMicro(result.usage.inputTokens, result.usage.outputTokens, rates, result.usage);
    if (actualMicro > hold.reservedMicro) {
      throw Object.assign(new Error('LLM 实际费用超过预授权额度，需人工核账'), { billingReconcileRequired: true });
    }

    const user = selectUser(userId);
    if (!user) throw new Error('账号不存在');
    if (user.balanceMicro < actualMicro || user.heldMicro < hold.reservedMicro) {
      throw new Error('LLM 结算余额状态异常');
    }

    const balanceMicro = user.balanceMicro - actualMicro;
    const heldMicro = user.heldMicro - hold.reservedMicro;
    const usage = {
      id: requestId, userId, status: 'settled',
      provider: config.llmProtocol, providerRequestId: result.providerRequestId,
      configuredModel: config.llmModel, model: result.model || config.llmModel,
      inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
      cacheReadTokens: result.usage.cacheReadTokens ?? 0,
      cacheCreationTokens: result.usage.cacheCreationTokens ?? 0,
      uncachedInputTokens: result.usage.inputTokens - (result.usage.cacheReadTokens ?? 0) - (result.usage.cacheCreationTokens ?? 0),
      inputRateYuanPerMillion: rates.inputYuanPerMillion,
      outputRateYuanPerMillion: rates.outputYuanPerMillion,
      cacheReadRateYuanPerMillion: rates.cacheReadYuanPerMillion ?? rates.inputYuanPerMillion,
      cacheCreationRateYuanPerMillion: rates.cacheCreationYuanPerMillion ?? rates.inputYuanPerMillion,
      chargedMicro: actualMicro, chargedCredits: microToCredits(actualMicro),
      ...metadata, createdAt: now(), settledAt: now(),
    };

    writeWallet(userId, balanceMicro, heldMicro);
    writeLlmUsage(userId, usage);
    writeHold(userId, {
      ...hold,
      status: 'settled',
      chargedMicro: actualMicro,
      updatedAt: now(),
      settledAt: now(),
    });
    appendEntry(userId, `capture-${requestId}`, {
      type: 'llm_capture',
      amountMicro: -actualMicro,
      releasedHoldMicro: hold.reservedMicro,
      balanceAfter: microToCredits(balanceMicro),
      balanceAfterMicro: balanceMicro,
      requestId,
      model: usage.model,
      note: 'LLM 实际 Token 结算',
    });
    return { ...usage, wallet: snapshot(balanceMicro, heldMicro) };
  }));
}

export function releaseLlmCredits(userId, requestId, reason) {
  return withUserLock(userId, () => tx(() => {
    const hold = selectHold(userId, requestId);
    if (!hold || hold.status === 'released') return null;
    if (hold.status !== 'held') return hold;

    const user = selectUser(userId);
    if (!user) throw new Error('账号不存在');

    const heldMicro = Math.max(0, user.heldMicro - hold.reservedMicro);
    const released = {
      ...hold,
      status: 'released',
      reason: String(reason || '调用未完成').slice(0, 500),
      updatedAt: now(),
      releasedAt: now(),
    };

    writeWallet(userId, user.balanceMicro, heldMicro);
    writeHold(userId, released);
    appendEntry(userId, `release-${requestId}`, {
      type: 'llm_release',
      amountMicro: 0,
      releasedHoldMicro: hold.reservedMicro,
      balanceAfter: microToCredits(user.balanceMicro),
      balanceAfterMicro: user.balanceMicro,
      requestId,
      note: 'LLM 未完成，释放冻结额度',
    });
    return { ...released, wallet: snapshot(user.balanceMicro, heldMicro) };
  }));
}

/**
 * Parks a hold for manual reconciliation when actual cost exceeded the
 * reservation. The held amount is released so the user is not left with funds
 * frozen indefinitely, but no charge is taken: the discrepancy needs a human.
 */
export function markLlmBillingReconcile(userId, requestId, error) {
  return withUserLock(userId, () => tx(() => {
    const hold = selectHold(userId, requestId);
    if (!hold) return null;

    const user = selectUser(userId);
    if (!user) throw new Error('账号不存在');

    const wasHeld = hold.status === 'held';
    const heldMicro = wasHeld ? Math.max(0, user.heldMicro - hold.reservedMicro) : user.heldMicro;

    const marked = {
      ...hold,
      status: 'billing_reconcile_required',
      error: String(error?.message || error).slice(0, 500),
      updatedAt: now(),
    };

    if (wasHeld) {
      writeWallet(userId, user.balanceMicro, heldMicro);
      appendEntry(userId, `release-${requestId}`, {
        type: 'llm_release',
        amountMicro: 0,
        releasedHoldMicro: hold.reservedMicro,
        balanceAfter: microToCredits(user.balanceMicro),
        balanceAfterMicro: user.balanceMicro,
        requestId,
        note: 'LLM 费用超出预授权，冻结额度已释放并转人工核账',
      });
    }
    writeHold(userId, marked);
    writeLlmUsage(userId, {
      id: requestId, userId, status: marked.status,
      provider: config.llmProtocol, configuredModel: config.llmModel,
      error: marked.error, createdAt: hold.createdAt, updatedAt: now(),
    });
    return marked;
  }));
}

/** Grants the signup bonus inside the same transaction that creates the user. */
export function grantSignupBonus(userId, credits) {
  const bonusMicro = creditsToMicro(credits);
  if (findEntry(userId, 'signup-bonus')) return walletOf(userId);
  const user = selectUser(userId);
  if (!user) throw new Error('账号不存在');
  const balanceMicro = user.balanceMicro + bonusMicro;
  writeWallet(userId, balanceMicro, user.heldMicro);
  appendEntry(userId, 'signup-bonus', {
    type: 'signup_bonus',
    amountMicro: bonusMicro,
    balanceAfter: microToCredits(balanceMicro),
    balanceAfterMicro: balanceMicro,
    note: '新注册赠送积分',
  });
  return snapshot(balanceMicro, user.heldMicro);
}

/** Most recent ledger entries, newest first. Reads at most `limit` rows. */
export function recentCreditEntries(userId, limit = 20) {
  return sql(`
    SELECT doc_json FROM credit_entries
    WHERE user_id = :userId
    ORDER BY created_at DESC, id ASC
    LIMIT :limit`).all({ userId, limit }).map(row => {
    const entry = JSON.parse(row.doc_json);
    if (entry.type === 'llm_capture' && !entry.model && entry.requestId) {
      const usageRow = sql(`SELECT model, doc_json FROM llm_usage WHERE user_id = :userId AND id = :requestId`)
        .get({ userId, requestId: entry.requestId });
      let usage = null;
      try { usage = usageRow ? JSON.parse(usageRow.doc_json) : null; } catch {}
      if (usageRow?.model || usage?.configuredModel || usage?.model) return { ...entry, model: usageRow.model || usage.model || usage.configuredModel };
    }
    return entry;
  });
}

export function chargeGenerationBatchMicro(userId, items) {
  return withUserLock(userId, () => tx(() => {
    if (!Array.isArray(items) || !items.length) throw new Error('批量生成任务不能为空');
    const user = selectUser(userId);
    if (!user) return { status: 401, error: '账号不存在' };
    const pending = [];
    let totalMicro = 0;
    const ids = new Set();
    for (const item of items) {
      const generationId = String(item?.generationId || '');
      const costMicro = item?.costMicro;
      if (!generationId || ids.has(generationId)) throw new Error('批量生成任务 ID 无效');
      ids.add(generationId);
      if (!Number.isSafeInteger(costMicro) || costMicro < 0) throw new Error('生成费用无效');
      if (findEntry(userId, `charge-${generationId}`)) continue;
      totalMicro += costMicro;
      if (!Number.isSafeInteger(totalMicro)) throw new Error('批量生成费用超出安全范围');
      pending.push({ ...item, generationId, costMicro });
    }

    const availableMicro = Math.max(0, user.balanceMicro - user.heldMicro);
    if (availableMicro < totalMicro) {
      return {
        status: 402,
        error: `积分不足，本次需要 ${microToCredits(totalMicro)} 积分，当前可用 ${microToCredits(availableMicro)} 积分`,
        balance: microToCredits(user.balanceMicro),
        available: microToCredits(availableMicro),
      };
    }

    let balanceMicro = user.balanceMicro;
    for (const item of pending) {
      const { onCharged, ...entryMetadata } = item.metadata || {};
      balanceMicro -= item.costMicro;
      appendEntry(userId, `charge-${item.generationId}`, {
        type: 'generation_charge', amountMicro: -item.costMicro,
        balanceAfter: microToCredits(balanceMicro), balanceAfterMicro: balanceMicro,
        generationId: item.generationId, ...entryMetadata, note: entryMetadata.note || '生成任务预扣费',
      });
      onCharged?.();
    }
    if (totalMicro) writeWallet(userId, balanceMicro, user.heldMicro);
    return snapshot(balanceMicro, user.heldMicro);
  }));
}
