import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { configureCursors } from '../lib/store.mjs';
import { configureLedger, adjustCredits, grantSignupBonus, walletOf } from '../lib/ledger.mjs';
import { createPricingVersion, currentPricing, pricingSnapshot, modelPrice, modelPriceFields, videoBillingUnit, liveLlmRates } from '../lib/pricing.mjs';
import { isModelEnabled, modelControl, publicVideoCapabilitiesWithControls, updateModelControl, withModelDescriptions } from '../lib/model-controls.mjs';
import { registerUser, insertUser } from '../lib/store.mjs';
import { IMAGE_MODEL_DESCRIPTIONS } from '../lib/model-descriptions.mjs';

let workDir;

function freshDb() {
  resetForTests();
  workDir = mkdtempSync(path.join(tmpdir(), 'admin-core-'));
  openDatabase({ file: path.join(workDir, 'studio.db') });
  configureCursors('admin-test-cursor-secret');
  configureLedger({ llmRates: { inputYuanPerMillion: 3, outputYuanPerMillion: 6, inputMicroPerToken: 3, outputMicroPerToken: 6 }, llmProtocol: 'test', llmModel: 'test-model' });
}

function cleanupDb() {
  closeDatabase({ checkpoint: false });
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  workDir = null;
}

function makeUser(username = `user_${randomUUID().slice(0, 8)}`, role = 'user') {
  const createdAt = new Date().toISOString();
  const user = { id: randomUUID(), username, role, status: 'active', passwordHash: 'scrypt:x:y', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt, updatedAt: createdAt };
  insertUser(user);
  return user;
}

function assertWalletInvariant(userId) {
  const row = sql(`SELECT credit_balance_micro AS balance, credit_held_micro AS held,
    COALESCE((SELECT SUM(amount_micro) FROM credit_entries WHERE user_id = :userId), 0) AS ledger,
    COALESCE((SELECT SUM(reserved_micro) FROM billing_holds WHERE user_id = :userId AND status = 'held'), 0) AS heldSum
    FROM users WHERE id = :userId`).get({ userId });
  assert.equal(row.balance, row.ledger);
  assert.equal(row.held, row.heldSum);
  assert.ok(row.held <= row.balance);
}

test('admin core controls', async t => {
  t.beforeEach(freshDb);
  t.afterEach(cleanupDb);

  await t.test('global pricing creates immutable versions and exact snapshots', () => {
    const first = currentPricing();
    assert.equal(first.imagePerRequest, 1);
    assert.equal(first.videoPerSecond, 1);
    const admin = makeUser('admin_price', 'admin');
    const second = createPricingVersion({ imagePerRequest: '1.5', videoPerSecond: '0.8', actorUserId: admin.id, expectedVersion: first.version });
    assert.equal(second.imagePerRequestMicro, 1_500_000);
    assert.equal(second.videoPerSecondMicro, 800_000);
    assert.deepEqual(pricingSnapshot(second, 'image'), { version: second.version, billingUnit: 'request', unitPriceMicro: 1_500_000, unitPrice: 1.5, quantity: 1, totalMicro: 1_500_000, total: 1.5 });
    assert.equal(pricingSnapshot(second, 'video', 8).totalMicro, 6_400_000);
    assert.equal(currentPricing().version, second.version);
    assert.throws(() => createPricingVersion({ imagePerRequest: '2', videoPerSecond: '2', actorUserId: admin.id, expectedVersion: first.version }), /价格已被其他管理员修改/);
    assert.equal(sql('SELECT COUNT(*) AS count FROM audit_events WHERE action = \'pricing.create_version\'').get().count, 1);
  });

  await t.test('model prices are validated, versioned and preserve omitted settings', () => {
    const admin = makeUser('model_prices', 'admin');
    const args = { imagePerRequest:1, videoPerSecond:1, actorUserId:admin.id };
    const before = currentPricing();
    const rates = liveLlmRates({ yuanPerCredit:0.1, inputYuanPerMillion:3, outputYuanPerMillion:6, inputMicroPerToken:30, outputMicroPerToken:60 });
    const saved = createPricingVersion({ ...args, modelPrices:{ 'gpt-image-2.5:2k':0, 'grok:720p':2.75, 'llm:input':0.01 } });
    assert.equal(modelPrice(saved, 'gpt-image-2.5', '2K', 2), 0);
    assert.equal(modelPrice(before, 'gpt-image-2.5', '2K', 2), 2);
    assert.equal(modelPriceFields(saved).find(item => item.key === 'grok:720p').amount, 2.75);
    assert.equal(rates.inputYuanPerMillion, 0.01);
    assert.equal(rates.inputMicroPerToken, 0.09999999999999999);
    assert.deepEqual(createPricingVersion(args).modelPrices, saved.modelPrices);
    for (const modelPrices of [{ unknown:1 }, { 'grok:720p':-1 }, { 'grok:720p':'1.1234567' }, []]) {
      assert.throws(() => createPricingVersion({ ...args, modelPrices }), error => error.statusCode === 400);
    }
  });

  await t.test('video billing defaults to seconds, can switch and preserves historical snapshots', () => {
    const admin = makeUser('video_modes', 'admin');
    const args = { imagePerRequest:1, videoPerSecond:1, actorUserId:admin.id };
    const before = currentPricing();
    assert.equal(videoBillingUnit(before, 'grok'), 'second');
    const saved = createPricingVersion({ ...args, modelPrices:{ 'grok:720p':10 }, videoBillingModes:{ grok:'request' } });
    const field = modelPriceFields(saved).find(item => item.key === 'grok:720p');
    assert.equal(field.unit, '次');
    assert.equal(field.amount, 10);
    const snapshotPricing = { ...saved, videoPerSecondMicro:10_000_000, videoBillingUnit:videoBillingUnit(saved, 'grok') };
    const snapshot = pricingSnapshot(snapshotPricing, 'video', 10);
    assert.equal(snapshot.total, 10);
    assert.equal(pricingSnapshot(snapshotPricing, 'video', 30).total, 10);
    assert.equal(snapshot.quantity, 1);
    assert.deepEqual(createPricingVersion(args).videoBillingModes, { grok:'request' });
    const next = createPricingVersion({ ...args, videoBillingModes:{ grok:'second' } });
    assert.equal(pricingSnapshot({ ...snapshotPricing, videoBillingUnit:videoBillingUnit(next, 'grok') }, 'video', 30).total, 300);
    assert.equal(snapshot.total, 10);
    assert.equal(videoBillingUnit(before, 'grok'), 'second');
    for (const modes of [[], {unknown:'request'}, {grok:'invalid'}, {'gpt-image-2':'request'}]) {
      assert.throws(() => createPricingVersion({ ...args, videoBillingModes:modes }), { statusCode:400 });
    }
  });

  await t.test('cache prices are configurable and zero prices survive later versions', () => {
    const admin = makeUser('cache_prices', 'admin');
    const args = { imagePerRequest:1, videoPerSecond:1, actorUserId:admin.id };
    const rates = liveLlmRates({ yuanPerCredit:0.1, inputYuanPerMillion:3, outputYuanPerMillion:6, inputMicroPerToken:30, outputMicroPerToken:60 });
    assert.equal(rates.cacheReadMicroPerToken, 30);
    const saved = createPricingVersion({ ...args, modelPrices:{ 'llm:cache-read':0, 'llm:cache-creation':3.75 } });
    assert.equal(rates.cacheReadMicroPerToken, 0);
    assert.equal(rates.cacheCreationMicroPerToken, 37.5);
    const snapshot = { ...rates };
    assert.equal(snapshot.cacheReadYuanPerMillion, 0);
    const fields = modelPriceFields(saved);
    assert.equal(fields.find(item => item.key === 'llm:cache-read').amount, 0);
    assert.equal(fields.find(item => item.key === 'llm:cache-creation').amount, 3.75);
    const next = createPricingVersion({ ...args, modelPrices:{ 'llm:cache-read':0.2 } });
    assert.equal(next.modelPrices['llm:cache-creation'], 3.75);
    assert.equal(rates.cacheReadMicroPerToken, 2);
    assert.equal(snapshot.cacheReadMicroPerToken, 0);
    for (const price of [-1, '1.1234567', 'invalid']) {
      assert.throws(() => createPricingVersion({ ...args, modelPrices:{'llm:cache-read':price} }), error => error.statusCode === 400);
    }
  });

  await t.test('model controls affect public catalog and enforce disabled state', () => {
    assert.equal(isModelEnabled('grok'), true);
    const admin = makeUser('admin_model', 'admin');
    const before = sql('SELECT version FROM model_controls WHERE model_id = \'grok\'').get().version;
    updateModelControl('grok', { userVisible: false, enabled: false, sortOrder: 99 }, { actorUserId: admin.id, expectedVersion: before });
    assert.equal(isModelEnabled('grok'), false);
    assert.equal(publicVideoCapabilitiesWithControls().models.some(model => model.id === 'grok'), false);
    assert.equal(sql('SELECT COUNT(*) AS count FROM audit_events WHERE action = \'model.update_control\'').get().count, 1);
  });

  await t.test('current model descriptions are written once and then kept for the admin console', () => {
    const admin = makeUser('admin_description', 'admin');
    const version = modelId => modelControl(modelId).version;
    const original = IMAGE_MODEL_DESCRIPTIONS['gpt-image-2'];
    assert.equal(modelControl('gpt-image-2').description, original);
    assert.ok(modelControl('seedance-2.0').description);
    // Writing descriptions is not an admin edit and leaves default tracking alone.
    assert.equal(version('gpt-image-2'), 1);
    updateModelControl('gpt-image-2', { description: '  适合快速出图\n  和草图探索 ' }, { actorUserId: admin.id, expectedVersion: version('gpt-image-2') });
    assert.equal(modelControl('gpt-image-2').description, '适合快速出图 和草图探索');
    assert.equal(withModelDescriptions([{ id: 'gpt-image-2', description: original }])[0].description, '适合快速出图 和草图探索');
    assert.equal(modelControl('gpt-image-2').enabled, true);
    assert.throws(() => updateModelControl('gpt-image-2', { description: '字'.repeat(121) }, { actorUserId: admin.id, expectedVersion: version('gpt-image-2') }), { statusCode: 400 });
    assert.throws(() => updateModelControl('gpt-image-2', { description: 12 }, { actorUserId: admin.id, expectedVersion: version('gpt-image-2') }), { statusCode: 400 });
    updateModelControl('gpt-image-2', { sortOrder: modelControl('gpt-image-2').sortOrder }, { actorUserId: admin.id, expectedVersion: version('gpt-image-2') });
    assert.equal(modelControl('gpt-image-2').description, '适合快速出图 和草图探索');
    // Restarting the service keeps the admin text instead of the built-in text.
    closeDatabase({ checkpoint: false });
    resetForTests();
    openDatabase({ file: path.join(workDir, 'studio.db') });
    assert.equal(modelControl('gpt-image-2').description, '适合快速出图 和草图探索');
    // An empty description hides the text and also survives restarts.
    updateModelControl('gpt-image-2', { description: '' }, { actorUserId: admin.id, expectedVersion: version('gpt-image-2') });
    closeDatabase({ checkpoint: false });
    resetForTests();
    openDatabase({ file: path.join(workDir, 'studio.db') });
    assert.equal(modelControl('gpt-image-2').description, '');
    assert.equal(withModelDescriptions([{ id: 'gpt-image-2', description: original }])[0].description, '');
  });

  await t.test('model sort order stays unique inside a kind and other models make room', () => {
    const admin = makeUser('admin_sort', 'admin');
    const order = kind => sql('SELECT model_id, sort_order FROM model_controls WHERE kind = :kind ORDER BY sort_order, model_id').all({ kind }).map(row => [row.model_id, row.sort_order]);
    const version = modelId => sql('SELECT version FROM model_controls WHERE model_id = :modelId').get({ modelId }).version;
    // Image defaults are gpt-image-2.6=0, gpt-image-2=1, gpt-image-2.5=2, midjourney=3.
    updateModelControl('midjourney', { sortOrder: 0 }, { actorUserId: admin.id, expectedVersion: version('midjourney') });
    assert.deepEqual(order('image'), [['midjourney', 0], ['gpt-image-2.6', 1], ['gpt-image-2', 2], ['gpt-image-2.5', 3], ['nano-banana-2.1', 4], ['seedream-5.0', 5], ['seedream-5.5', 6], ['nano-banana-3', 7], ['midjourney-v8.2', 8], ['midjourney-niji-8', 9], ['midjourney-4k', 10]]);
    assert.equal(version('gpt-image-2'), 2);
    assert.throws(() => updateModelControl('gpt-image-2', { enabled: false }, { actorUserId: admin.id, expectedVersion: 1 }), { statusCode: 409 });
    updateModelControl('midjourney', { sortOrder: 3 }, { actorUserId: admin.id, expectedVersion: version('midjourney') });
    assert.deepEqual(order('image'), [['gpt-image-2.6', 0], ['gpt-image-2', 1], ['gpt-image-2.5', 2], ['midjourney', 3], ['nano-banana-2.1', 4], ['seedream-5.0', 5], ['seedream-5.5', 6], ['nano-banana-3', 7], ['midjourney-v8.2', 8], ['midjourney-niji-8', 9], ['midjourney-4k', 10]]);
    // Video models are a separate group and were not touched.
    assert.equal(sql("SELECT COUNT(*) AS count FROM model_controls WHERE kind = 'video' AND version > 1").get().count, 0);
    // Saving without changing the order leaves historical duplicates alone.
    updateModelControl('grok', { enabled: true }, { actorUserId: admin.id, expectedVersion: version('grok') });
    assert.equal(sql("SELECT COUNT(*) AS count FROM model_controls WHERE model_id = 'minimax-h3'").get().count, 0);
    assert.equal(sql("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'model.update_control' AND target_id = 'midjourney' AND metadata_json LIKE '%gpt-image-2%'").get().count, 2);
    assert.equal(sql("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'model.update_control' AND target_id = 'grok' AND metadata_json IS NOT NULL").get().count, 0);
  });

  await t.test('manual adjustment is idempotent and preserves ledger invariants', async () => {
    const user = makeUser('adjust_target');
    grantSignupBonus(user.id, 20);
    const first = await adjustCredits(user.id, 1_500_000, { actorUserId: 'admin', idempotencyKey: 'adjust-1', reasonCode: 'promotion', note: 'test' });
    const replay = await adjustCredits(user.id, 1_500_000, { actorUserId: 'admin', idempotencyKey: 'adjust-1', reasonCode: 'promotion', note: 'test' });
    assert.equal(first.balance, 21.5);
    assert.equal(replay.replay, true);
    assert.equal(walletOf(user.id).balance, 21.5);
    assert.equal(sql('SELECT COUNT(*) AS count FROM credit_entries WHERE user_id = :id AND type = \'admin_credit_adjustment\'').get({ id: user.id }).count, 1);
    assertWalletInvariant(user.id);
    await assert.rejects(() => adjustCredits(user.id, -22_000_000, { actorUserId: 'admin', idempotencyKey: 'adjust-2', reasonCode: 'manual_deduction' }), /冻结积分|账号/);
    assertWalletInvariant(user.id);
  });

  await t.test('configured invite code consumes exactly its available uses in registration transaction', () => {
    const admin = makeUser('admin_invite', 'admin');
    const code = 'ADMIN-TEST-USES';
    sql(`INSERT INTO invite_codes(code, enabled, max_uses, used_count, signup_bonus_micro, created_by, created_at, updated_at)
         VALUES(:code, 1, 2, 0, 12_500_000, :admin, :time, :time)`).run({ code, admin: admin.id, time: new Date().toISOString() });
    const create = name => registerUser({ user: { id: randomUUID(), username: name, role: 'user', status: 'active', passwordHash: 'scrypt:x:y', credits: 0, creditBalanceMicro: 0, creditHeldMicro: 0, createdAt: new Date().toISOString() }, inviteCode: code, grantBonus: grantSignupBonus });
    const a = create('invite_a');
    const b = create('invite_b');
    const c = create('invite_c');
    assert.equal(a.user.credits, 12.5);
    assert.equal(b.user.credits, 12.5);
    assert.equal(c.status, 409);
    assert.equal(sql('SELECT used_count FROM invite_codes WHERE code = :code').get({ code }).used_count, 2);
    assert.equal(sql('SELECT COUNT(*) AS count FROM invite_code_uses WHERE code = :code').get({ code }).count, 2);
    assert.equal(sql('SELECT COUNT(*) AS count FROM users WHERE username LIKE \'invite_%\'').get().count, 2);
  });
});
