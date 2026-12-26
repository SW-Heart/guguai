import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { ensureDefaultImageRoutes } from '../lib/image-routes.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { chargeGenerationMicro, creditAlipayPurchase, grantSignupBonus, recentCreditEntries, refundGenerationMicro, walletOf } from '../lib/ledger.mjs';
import { findGeneration, insertUser } from '../lib/store.mjs';
import { claimTrial, createTrialCode, listTrialClaims, listTrialCodes, takeTrialUse, trialStatus, trialUsesLeft, updateTrialCode, __test as trialTest } from '../lib/trial-passes.mjs';
import { redeemableCode, trialClaimedText, trialCostText, trialUsesFor } from '../public/features/credits/trial.js';

const DAY = 86_400_000;
function addUser({ ageDays = 0 } = {}) {
  const at = new Date(Date.now() - ageDays * DAY).toISOString(), id = randomUUID();
  insertUser({ id, username:`u${id.slice(0, 8)}`, passwordHash:'x', role:'user', status:'active', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt:at, updatedAt:at });
  return id;
}
function memory(t) {
  openDatabase({ file:':memory:' });
  t.after(() => { trialTest.setClock(null); closeDatabase({ checkpoint:false }); });
}
const refused = async (run, pattern) => {
  const error = await Promise.resolve().then(run).then(() => null, value => value);
  assert.ok(error, `expected ${pattern}`);
  assert.equal(error.statusCode, 409);
  assert.match(error.message, pattern);
};

test('only a new user claims, once per account and per computer', async t => {
  memory(t);
  createTrialCode({ code:'xhs2026', maxClaims:10, note:'小红书' });
  createTrialCode({ code:'BILI2026', maxClaims:10 });
  const user = addUser();
  assert.equal(trialStatus(user).canClaim, true);
  assert.equal(claimTrial(user, 'GUGU-OTHER', { deviceId:'device-a' }), null, 'other codes are left to the credit redemption');
  await refused(() => claimTrial(user, 'XHS2026'), /客户端/);
  const claimed = await claimTrial(user, ' xhs2026 ', { deviceId:'device-a' });
  assert.deepEqual([claimed.total, claimed.remaining, claimed.canClaim], [2, 2, false]);
  assert.equal(Math.round((Date.parse(claimed.expiresAt) - Date.now()) / DAY), 7);
  await refused(() => claimTrial(user, 'BILI2026', { deviceId:'device-b' }), /每个账号只能领取一次/);
  await refused(() => claimTrial(addUser(), 'BILI2026', { deviceId:'device-a' }), /每台电脑只能领取一次/);
  const old = addUser({ ageDays:8 });
  assert.equal(trialStatus(old).canClaim, false);
  await refused(() => claimTrial(old, 'XHS2026', { deviceId:'device-c' }), /7 天内/);
  const paid = addUser();
  await creditAlipayPurchase(paid, 'order-1', 1_000_000);
  await refused(() => claimTrial(paid, 'XHS2026', { deviceId:'device-c' }), /充值/);
  const active = addUser();
  sql("INSERT INTO generations(id, user_id, type, status, created_at, updated_at, doc_json) VALUES('g', :active, 'image', 'failed', 'now', 'now', '{}')").run({ active });
  await refused(() => claimTrial(active, 'XHS2026', { deviceId:'device-c' }), /生成过作品/);
  assert.equal(listTrialCodes().find(row => row.code === 'XHS2026').claimCount, 1);
});

test('places, closing time and switching off are enforced, also for simultaneous claims', async t => {
  memory(t);
  createTrialCode({ code:'FULL', maxClaims:2 });
  const results = await Promise.allSettled(Array.from({ length:4 }, (_, index) => claimTrial(addUser(), 'FULL', { deviceId:`device-${index}` })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 2);
  const user = addUser(), claim = () => claimTrial(user, 'FULL', { deviceId:'device-z' });
  await refused(claim, /名额已领完/);
  assert.throws(() => updateTrialCode('FULL', { maxClaims:1 }), /不能少于/);
  updateTrialCode('FULL', { maxClaims:5, enabled:false });
  await refused(claim, /已结束/);
  updateTrialCode('FULL', { enabled:true, expiresAt:new Date(Date.now() - 1000).toISOString() });
  await refused(claim, /已结束/);
  assert.equal(listTrialCodes()[0].status, 'expired');
  updateTrialCode('FULL', { expiresAt:'' });
  assert.equal((await claim()).remaining, 2);
  assert.throws(() => createTrialCode({ code:'full', maxClaims:1 }), /已存在/);
  for (const bad of [{ code:'abc', maxClaims:1 }, { code:'活动码啊', maxClaims:1 }, { code:'GOOD', maxClaims:0 }, { code:'GOOD', maxClaims:1, expiresAt:'x' }]) assert.throws(() => createTrialCode(bad), error => error.statusCode === 400);
});

test('a use is taken and returned exactly once, and a late failure leaves time to use it', async t => {
  memory(t);
  createTrialCode({ code:'ONCE', maxClaims:5 });
  const user = addUser();
  await claimTrial(user, 'ONCE', { deviceId:'device-a' });
  const charge = id => chargeGenerationMicro(user, id, 0, { onCharged:() => takeTrialUse(user, id) });
  await charge('g1'); await charge('g1');
  assert.equal(trialUsesLeft(user), 1);
  await charge('g2');
  await refused(() => charge('g3'), /次数有变化/);
  assert.equal(recentCreditEntries(user).length, 2, 'a refused charge leaves no entry');
  await refundGenerationMicro(user, 'g1', 0); await refundGenerationMicro(user, 'g1', 0);
  assert.equal(trialUsesLeft(user), 1);
  const [stats] = listTrialCodes(), [row] = listTrialClaims('once');
  assert.deepEqual([stats.activeUsers, stats.uses, stats.paidUsers, row.used, row.paid], [1, 1, 0, 1, false]);
  await creditAlipayPurchase(user, 'order-2', 1_000_000);
  assert.equal(listTrialCodes()[0].paidUsers, 1);

  trialTest.setClock(() => Date.now() + 8 * DAY);
  assert.equal(trialUsesLeft(user), 0, 'expired');
  await refundGenerationMicro(user, 'g2', 0);
  assert.equal(trialUsesLeft(user), 2);
  assert.equal(Math.round((Date.parse(trialStatus(user).expiresAt) - Date.now()) / DAY), 9);
});

test('the client shows free uses only where the server grants them', () => {
  const trial = { remaining:2, expiresAt:new Date(Date.now() + DAY).toISOString() };
  assert.equal(trialUsesFor(trial, 1), 1);
  assert.equal(trialUsesFor(trial, 2, { pending:1 }), 1);
  assert.equal(trialUsesFor(trial, 1, { editing:true }), 0);
  assert.equal(trialUsesFor({ ...trial, expiresAt:new Date(Date.now() - 1).toISOString() }, 1), 0);
  assert.equal(trialUsesFor(null, 1), 0);
  assert.equal(trialUsesFor({ remaining:0, expiresAt:null, canClaim:true }, 1), 0);
  assert.equal(trialCostText(2), '本次免费，剩余 2 次');
  assert.match(trialClaimedText(trial), /2 次 Midjourney 免费体验，1 天内有效/);
  assert.deepEqual([' xhs2026 ', 'abc', '活动码'].map(redeemableCode), ['XHS2026', '', '']);
  const admin = readFileSync(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
  assert.match(admin, /trial-codes\.js\?v=1/);
});

test('free groups cost nothing, come back on failure, and edits, the API and stale prices never use them', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-trial-'));
  Object.assign(process.env, { DATA_DIR:dir, TTAPI_API_KEY:'ttapi-test', TUZI_DEFAULT_API_KEY:'tuzi-test' });
  const { __test } = await import('../server.mjs');
  openDatabase({ file:path.join(dir, 'studio.db') });
  const originalFetch = globalThis.fetch;
  try {
    ensureDefaultModelRoutes(); ensureDefaultImageRoutes();
    globalThis.fetch = async () => new Response(JSON.stringify({ status:'FAILED', code:400, message:'invalid parameter', description:'invalid parameter' }), { status:400, headers:{ 'Content-Type':'application/json' } });
    createTrialCode({ code:'FLOW', maxClaims:10 });
    const scope = { deviceId:'trial-device', workspaceId:'trial-workspace' };
    let device = 0;
    const newcomer = async (credits = 0) => {
      const id = addUser();
      if (credits) await grantSignupBonus(id, credits);
      await claimTrial(id, 'FLOW', { deviceId:`flow-device-${++device}` });
      return id;
    };
    const submit = (id, extra = {}, options = {}, args = { trial:true }) => __test.generationRoute.submit({ user:{ id }, scope, ...args,
      input:{ type:'image', modelId:'midjourney', prompt:'a cat', quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k', ...options }, ...extra } });

    // No credits are needed, and pressing three times at once uses two.
    const user = await newcomer();
    const requestId = 'trial-request-1';
    const first = await submit(user, { requestId, expectedTrialUses:1 });
    assert.equal(first.status, 202);
    assert.deepEqual([first.data.tasks.length, first.data.tasks[0].creditCost, first.data.tasks[0].trialUse, first.data.trial.remaining, first.data.balance], [4, 0, true, 1, 0]);
    assert.equal((await submit(user, { requestId, expectedTrialUses:1 })).data.tasks[0].id, first.data.tasks[0].id);
    assert.equal(trialUsesLeft(user), 1, 'the same request again takes nothing');
    const rush = await Promise.all([1, 2, 3].map(() => submit(user, { expectedTrialUses:1 })));
    assert.deepEqual(rush.map(result => result.status).sort(), [202, 409, 409]);
    assert.ok(rush.filter(result => result.status === 409).every(result => result.data.code === 'TRIAL_CHANGED'));
    assert.equal((await submit(user)).status, 402, 'then the normal price applies');

    // The use returns after the last retry fails.
    const read = () => findGeneration(user, first.data.tasks[0].id, scope);
    for (let index = 0; index < 12 && read().status !== 'failed'; index++) await __test.processGenerationTask(user, read());
    assert.deepEqual([read().status, read().creditStatus, trialUsesLeft(user), walletOf(user).balance], ['failed', 'refunded', 1, 0]);
    assert.match(__test.publicGeneration(read()).error, /免费次数已退回/);

    // Two groups with one use left: one free, one paid.
    const two = await submit(await newcomer(20), { quantity:8, modelId:'midjourney-v8.2' }, { resolution:'2k' });
    assert.deepEqual([two.data.trial.remaining, two.data.balance], [0, 20]);
    const mixed = await newcomer(20);
    await submit(mixed);
    const partly = await submit(mixed, { quantity:8, expectedTrialUses:1 });
    assert.deepEqual([partly.data.balance, partly.data.tasks[0].creditCost, partly.data.tasks[4].creditCost], [13, 0, 7]);

    // Quotes agree with the charge; other callers and edits pay.
    const paying = await newcomer(20);
    const quote = await submit(paying, {}, {}, { trial:true, previewOnly:true });
    assert.deepEqual([quote.data.credits, quote.data.trialUses], [0, 1]);
    assert.equal((await submit(paying, {}, {}, {})).data.balance, 13, 'the API pays');
    assert.equal((await submit(paying, { modelId:'midjourney-v8.2', prompt:'a girl --edit https://img.example/a.png' })).data.balance, 8, 'edits pay');
    assert.equal((await submit(paying, { modelId:'gpt-image-2.5', size:'1:1', quality:'1k', quantity:1, midjourneyOptions:undefined })).data.trial, undefined);
    assert.equal(trialUsesLeft(paying), 2);
    updateTrialCode('FLOW', { enabled:false });
    assert.equal((await submit(paying, { expectedTrialUses:1 })).data.trial.remaining, 1, 'a claimed use outlives the campaign');
  } finally {
    globalThis.fetch = originalFetch;
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});
