import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { openDatabase, closeDatabase, sql, resetForTests } from '../lib/db.mjs';
import { llmRatesFromEnv } from '../lib/billing.mjs';
import { configureLedger, chargeGenerationMicro, refundGenerationMicro, grantSignupBonus, walletOf, recentCreditEntries } from '../lib/ledger.mjs';
import {
  discountableModelPrices, discountedSnapshot, discountEntryFields, listUserModelDiscounts, parseDiscountRate,
  replaceUserModelDiscounts, userModelDiscountBp,
} from '../lib/user-discounts.mjs';
import { createGenerationRouteHandler } from '../server/routes/generations.mjs';

let workDir;

function freshDb() {
  resetForTests();
  workDir = mkdtempSync(path.join(tmpdir(), 'discount-'));
  openDatabase({ file:path.join(workDir, 'studio.db') });
  configureLedger({ llmRates:llmRatesFromEnv({ YUAN_PER_CREDIT:'0.1' }), llmProtocol:'openai-compatible', llmModel:'test-model' });
}

function cleanupDb() {
  closeDatabase({ checkpoint:false });
  if (workDir) rmSync(workDir, { recursive:true, force:true });
  workDir = null;
}

function makeUser(credits = 100) {
  const id = randomUUID();
  sql(`INSERT INTO users(id, username, password_hash, role, credit_balance_micro, credit_held_micro, created_at, doc_json)
       VALUES(:id, :username, 'scrypt:x:y', 'user', 0, 0, :createdAt, :docJson)`)
    .run({ id, username:`u_${id.slice(0, 8)}`, createdAt:new Date().toISOString(), docJson:JSON.stringify({ id }) });
  grantSignupBonus(id, credits);
  return id;
}

test('discount input accepts 0.01–0.99 and empty clears it', () => {
  assert.equal(parseDiscountRate('0.8'), 8000);
  assert.equal(parseDiscountRate('.85'), 8500);
  assert.equal(parseDiscountRate(0.75), 7500);
  assert.equal(parseDiscountRate(''), null);
  assert.equal(parseDiscountRate(null), null);
  for (const bad of ['0', '1', '1.0', '0.001', '8', '-0.8', 'abc', '0.00001']) {
    assert.throws(() => parseDiscountRate(bad), /0\.01 到 0\.99/, bad);
  }
});

test('discounted snapshot keeps the original price and changes the price version', () => {
  const base = { version:3, totalMicro:12_500_000, total:12.5, priceVersion:'v1-abc', salePriceYuan:1.25 };
  const discounted = discountedSnapshot(base, 8000);
  assert.equal(discounted.totalMicro, 10_000_000);
  assert.equal(discounted.total, 10);
  assert.equal(discounted.originalTotalMicro, 12_500_000);
  assert.equal(discounted.salePriceYuan, 1);
  assert.equal(discounted.priceVersion, 'v1-abc-d8000');
  assert.equal(discountedSnapshot(base, null), base);
  assert.deepEqual(discountEntryFields(discounted, discounted.totalMicro), { discountBp:8000, originalAmountMicro:12_500_000 });
  assert.deepEqual(discountEntryFields(discounted, 0), {});
  assert.deepEqual(discountEntryFields(base, base.totalMicro), {});
});

test('discounts are stored per model resolution and replaced as a whole', () => {
  freshDb();
  try {
    const userId = makeUser();
    const prices = discountableModelPrices();
    assert.ok(prices.length > 0);
    assert.ok(prices.every(item => ['image', 'video'].includes(item.contentType)));
    assert.ok(!prices.some(item => item.modelId === 'llm' || item.modelId === 'video-upscale' || item.modelId.startsWith('speech')));
    const seedream = prices.filter(item => item.modelId === 'seedream-5.5');
    assert.ok(seedream.length >= 2, 'each resolution is its own price unit');

    const [first, second] = seedream;
    const saved = replaceUserModelDiscounts(userId, { [first.key]:'0.8', [second.key]:'' }, { actorUserId:'admin' });
    assert.deepEqual(saved, { [first.key]:0.8 });
    assert.equal(userModelDiscountBp(userId, first.modelId, first.quality), 8000);
    assert.equal(userModelDiscountBp(userId, second.modelId, second.quality), null);
    assert.equal(userModelDiscountBp(randomUUID(), first.modelId, first.quality), null);

    replaceUserModelDiscounts(userId, { [second.key]:'0.5' });
    assert.deepEqual(listUserModelDiscounts(userId), { [second.key]:0.5 });
    replaceUserModelDiscounts(userId, {});
    assert.deepEqual(listUserModelDiscounts(userId), {});

    assert.throws(() => replaceUserModelDiscounts(userId, { 'not-a-model:1k':'0.8' }), /无法设置折扣/);
    assert.throws(() => replaceUserModelDiscounts(userId, { [first.key]:'1.2' }), /0\.01 到 0\.99/);
    assert.throws(() => replaceUserModelDiscounts('missing-user', { [first.key]:'0.8' }), /用户不存在/);
    const audit = sql("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'user.update_model_discounts' AND target_id = :userId").get({ userId });
    assert.equal(audit.count, 3);
  } finally { cleanupDb(); }
});

test('refund of a discounted charge returns exactly what was charged and keeps the discount', async () => {
  freshDb();
  try {
    const userId = makeUser(100);
    await chargeGenerationMicro(userId, 'gen-d', 8_000_000, { modelId:'gpt-image-2', contentType:'image', discountBp:8000, originalAmountMicro:10_000_000 });
    assert.equal(walletOf(userId).balance, 92);
    await refundGenerationMicro(userId, 'gen-d', 8_000_000);
    assert.equal(walletOf(userId).balance, 100);
    // The signup bonus can share a timestamp with the charge and refund.
    const entries = recentCreditEntries(userId).filter(entry => entry.generationId === 'gen-d');
    const refund = entries.find(entry => entry.type === 'generation_refund');
    const charge = entries.find(entry => entry.type === 'generation_charge');
    assert.equal(refund.type, 'generation_refund');
    assert.equal(refund.discountBp, 8000);
    assert.equal(refund.originalAmountMicro, 10_000_000);
    assert.equal(charge.discountBp, 8000);

    await chargeGenerationMicro(userId, 'gen-plain', 5_000_000, {});
    await refundGenerationMicro(userId, 'gen-plain', 5_000_000);
    const plainRefund = recentCreditEntries(userId, 10).find(entry => entry.generationId === 'gen-plain' && entry.type === 'generation_refund');
    assert.equal(plainRefund.discountBp, undefined);
  } finally { cleanupDb(); }
});

function imageHandler({ input, discounts = {}, charges }) {
  const records = new Map();
  let id = 0;
  return createGenerationRouteHandler({
    bodyJson:async () => input,
    sendJson:(_res, status, body) => { _res.statusCode = status; _res.body = body; },
    requireUser:() => ({ id:'user-1' }),
    requireDesktopWorkspaceScope:() => ({ deviceId:'device-1', workspaceId:'workspace-1' }),
    findGeneration:(_userId, generationId) => records.get(generationId) || null,
    listGenerations:() => ({ items:[] }),
    setPageHeaders:() => {}, parseLimit:() => 100, safeId:value => String(value || ''),
    publicGeneration:task => task, publicDramaProject:project => project, loadDramaProject:async () => null,
    validateVideoRequest:() => { throw new Error('unexpected video validation'); },
    validateReferenceAssets:async () => [], referenceAssetCounts:() => ({}), normalizeQuoteReferenceCounts:() => ({}),
    assertReferenceCountsWithinLimits:() => {}, selectModelRoute:() => null, publicRoutePriceVersion:() => '',
    currentPricing:() => ({ imagePerRequestMicro:10_000_000 }),
    pricingSnapshot:pricing => ({ version:'price-1', total:pricing.imagePerRequestMicro / 1_000_000, totalMicro:pricing.imagePerRequestMicro }),
    staticPriceVersion:() => 'static-1', creditsToMicro:value => Math.round(Number(value) * 1_000_000), charLength:value => Array.from(value).length,
    modelDiscountBp:(userId, modelId, quality) => discounts[`${userId}|${modelId}:${String(quality).toLowerCase()}`] ?? null,
    walletOf:() => ({ balance:100 }),
    chargeGenerationMicro:async (_userId, generationId, costMicro, metadata) => { charges.push({ generationId, costMicro, metadata }); metadata.onCharged(); return { balance:92 }; },
    chargeGenerationBatchMicro:async (_userId, items) => { items.forEach(item => { charges.push(item); item.metadata.onCharged(); }); return { balance:92 }; },
    createGenerationRequest:() => {}, findGenerationRequest:() => null, generationRequestFingerprint:() => 'fingerprint',
    enqueueGenerationJob:() => {}, saveGeneration:(_userId, task) => { records.set(task.id, task); return task; },
    failGeneration:async () => {}, saveDramaProject:async () => {}, ensureUserDirs:async () => {},
    randomId:() => `generated-${++id}`, now:() => '2026-12-14T00:00:00.000Z', resolveVideoPrompt:() => '', buildShotVideoPrompt:() => '',
    isModelEnabled:() => true, fixedModels:{ image:'gpt-image-2' }, imageSizes:new Set(['1:1']), imageModelIds:new Set(['gpt-image-2', 'midjourney']),
    tuziImageModelId:'gpt-image-2.5', tuziImageSizes:new Set(), tuziImageTiers:new Set(), tuziImageCredits:{},
    videoModelIds:{}, legacyVideoModelIds:{}, storyboardEngineVersion:1, r2ReferenceConfigured:true, r2ReferencePublicBaseUrl:'https://reference.test',
    providerAvailability:{ duomi:true, tuzi:false, ttapi:false, cntcn:false, autodl:false, oai:false, oaiVeo:false, oaiMinimax:false },
    runtimeMetrics:{ idempotencyConflicts:0 }, activeGenerations:new Set(),
  });
}

test('image generation charges the discounted price and records the original', async () => {
  const input = { type:'image', modelId:'gpt-image-2', prompt:'a red door', size:'1:1', quality:'medium', referenceAssetIds:[] };
  const charges = [];
  const handler = imageHandler({ input, charges, discounts:{ 'user-1|gpt-image-2:标准':8000 } });
  const submission = { user:{ id:'user-1' }, scope:{ deviceId:'device-1', workspaceId:'workspace-1' }, input };

  const preview = await handler.submit({ ...submission, previewOnly:true });
  assert.equal(preview.data.costMicro, 8_000_000);
  assert.equal(preview.data.discount, 0.8);
  assert.equal(preview.data.originalCredits, 10);

  const response = {};
  await handler({ method:'POST', headers:{} }, response, new URL('http://localhost/api/generations'));
  assert.equal(response.statusCode, 202);
  assert.equal(response.body.creditCostMicro, 8_000_000);
  assert.equal(response.body.pricingSnapshot.originalTotalMicro, 10_000_000);
  assert.equal(charges[0].costMicro, 8_000_000);
  assert.equal(charges[0].metadata.discountBp, 8000);
  assert.equal(charges[0].metadata.originalAmountMicro, 10_000_000);
});

test('image generation without a discount for that resolution is charged in full', async () => {
  const input = { type:'image', modelId:'gpt-image-2', prompt:'a red door', size:'1:1', quality:'medium', referenceAssetIds:[] };
  const charges = [];
  const handler = imageHandler({ input, charges, discounts:{ 'someone-else|gpt-image-2:标准':5000 } });
  const response = {};
  await handler({ method:'POST', headers:{} }, response, new URL('http://localhost/api/generations'));
  assert.equal(response.statusCode, 202);
  assert.equal(charges[0].costMicro, 10_000_000);
  assert.equal(charges[0].metadata.discountBp, undefined);
  assert.equal(response.body.pricingSnapshot.discountBp, undefined);
});
