import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { openDatabase, closeDatabase, sql, resetForTests } from '../lib/db.mjs';
import { modelPerformance, signupFunnel } from '../lib/admin-insights.mjs';
import { countedTaskId } from '../lib/generation-tasks.mjs';
import { usageReport } from '../lib/usage-report.mjs';
import { usageDashboard } from '../lib/usage-dashboard.mjs';
import { compare, niceMax } from '../public/features/admin/usage-dashboard.js';

const NOW = '2026-10-20T00:00:00.000Z';

function seed() {
  const user = (id, createdAt, role = 'user') => sql(`INSERT INTO users(id, username, password_hash, role, created_at, doc_json)
    VALUES(:id, :id, 'scrypt:x:y', :role, :createdAt, '{}')`).run({ id, role, createdAt });
  const generation = (id, userId, { status = 'completed', createdAt, modelId = 'seedance-2.0', costMicro = 0, creditStatus = 'charged', costYuan = null, seconds = 60 }) => {
    const finishedAt = new Date(new Date(createdAt).getTime() + seconds * 1000).toISOString();
    sql(`INSERT INTO generations(id, user_id, type, status, credit_cost_micro, credit_status, pricing_snapshot_json, model_id, created_at, updated_at, doc_json)
      VALUES(:id, :userId, 'video', :status, :costMicro, :creditStatus, :snapshot, :modelId, :createdAt, :updatedAt, :doc)`).run({
      id, userId, status, costMicro, creditStatus, modelId, createdAt, updatedAt: finishedAt,
      snapshot: costYuan === null ? null : JSON.stringify({ costYuan }),
      doc: JSON.stringify(status === 'completed' ? { finishedAt } : {}),
    });
  };
  // a: signed up 10 days ago, generated, came back on day 3, paid by Alipay.
  user('a', '2026-10-10T00:00:00.000Z');
  generation('a1', 'a', { createdAt: '2026-10-10T01:00:00.000Z', costMicro: 100_000_000, costYuan: 6, seconds: 120 });
  generation('a2', 'a', { createdAt: '2026-10-13T00:00:00.000Z', status: 'failed', creditStatus: 'refunded', costMicro: 100_000_000, costYuan: 6 });
  sql(`INSERT INTO alipay_payment_orders(out_trade_no, user_id, status, subject, total_amount_fen, credits_micro, paid_at, created_at, updated_at, doc_json)
    VALUES('ALI-1', 'a', 'PAID', 'x', 1000, 100000000, '2026-10-11T00:00:00.000Z', '2026-10-11T00:00:00.000Z', '2026-10-11T00:00:00.000Z', '{}')`).run();
  // b: signed up 9 days ago, only a failed generation, paid by WeChat.
  user('b', '2026-10-11T00:00:00.000Z');
  generation('b1', 'b', { createdAt: '2026-10-11T02:00:00.000Z', status: 'failed', creditStatus: 'refunded', modelId: 'gpt-image' });
  sql(`INSERT INTO wechat_payment_orders(out_trade_no, user_id, app_id, doc_json) VALUES('WX-1', 'b', 'app', :doc)`)
    .run({ doc: JSON.stringify({ status: 'PAID', paidAt: '2026-10-12T00:00:00.000Z' }) });
  // c: signed up 2 days ago (too new for the 7-day check), image without cost data.
  user('c', '2026-10-18T00:00:00.000Z');
  generation('c1', 'c', { createdAt: '2026-10-18T01:00:00.000Z', modelId: 'gpt-image', costMicro: 20_000_000, seconds: 30 });
  // d: signed up, never generated; unpaid WeChat order does not count.
  user('d', '2026-10-19T00:00:00.000Z');
  sql(`INSERT INTO wechat_payment_orders(out_trade_no, user_id, app_id, doc_json) VALUES('WX-2', 'd', 'app', :doc)`)
    .run({ doc: JSON.stringify({ status: 'PENDING_PAYMENT' }) });
  // Admin activity stays out of every number.
  user('admin', '2026-10-15T00:00:00.000Z', 'admin');
  generation('x1', 'admin', { createdAt: '2026-10-15T01:00:00.000Z', costMicro: 500_000_000, costYuan: 1 });
}

test('admin insights funnel and model performance', async t => {
  resetForTests();
  const workDir = mkdtempSync(path.join(tmpdir(), 'admin-insights-'));
  openDatabase({ file: path.join(workDir, 'studio.db') });
  t.after(() => { closeDatabase({ checkpoint: false }); rmSync(workDir, { recursive: true, force: true }); });
  seed();

  await t.test('funnel counts each step for people who signed up', () => {
    assert.deepEqual(signupFunnel({ now: NOW }), {
      registered: 4, generated: 3, succeeded: 2, paid: 2,
      generatedRate: 75, succeededRate: 50, paidRate: 50,
      returnEligible: 2, returned: 1, returnedRate: 50,
    });
  });

  await t.test('funnel only includes signups inside the range', () => {
    const funnel = signupFunnel({ from: '2026-10-17T00:00:00.000Z', to: NOW, now: NOW });
    assert.equal(funnel.registered, 2);
    assert.equal(funnel.succeeded, 1);
    assert.equal(funnel.returnEligible, 0);
    assert.equal(funnel.returnedRate, null);
  });

  await t.test('models report success rate, speed and margin', () => {
    const models = modelPerformance();
    const seedance = models.find(item => item.modelId === 'seedance-2.0');
    const image = models.find(item => item.modelId === 'gpt-image');
    assert.deepEqual(seedance, {
      modelId: 'seedance-2.0', type: 'video', total: 2, users: 1, completed: 1, failed: 1, pending: 0,
      successRate: 50, avgSeconds: 120, revenueYuan: 10, costYuan: 6,
      grossProfitYuan: 4, grossMarginRate: 40, costCoverage: 100,
    });
    assert.equal(image.successRate, 50);
    assert.equal(image.revenueYuan, 2);
    assert.equal(image.costYuan, null);
    assert.equal(image.grossProfitYuan, null);
  });

  await t.test('a Midjourney job of four pictures counts as one task', () => {
    const ids = ['m0', 'm1', 'm2', 'm3'];
    ids.forEach((id, index) => sql(`INSERT INTO generations(id, user_id, type, status, credit_cost_micro, credit_status, model_id, created_at, updated_at, doc_json)
      VALUES(:id, 'a', 'image', 'completed', :cost, :credit, 'midjourney', '2026-10-12T00:00:00.000Z', '2026-10-12T00:01:00.000Z', :doc)`).run({
      id, cost: index ? 0 : 10_000_000, credit: index ? 'included' : 'charged',
      doc: JSON.stringify({ midjourneyOutputIndex: index, midjourneyOutputIds: ids, midjourneyPrimaryId: 'm0' }),
    }));
    const job = modelPerformance().find(item => item.modelId === 'midjourney');
    assert.equal(job.total, 1);
    assert.equal(job.completed, 1);
    assert.equal(job.revenueYuan, 1);
    const found = id => sql(`SELECT id FROM generations WHERE id = ${countedTaskId(':id')}`).all({ id }).map(row => row.id);
    assert.deepEqual(found('m2'), ['m0']);
    assert.deepEqual(found('m0'), ['m0']);
    assert.deepEqual(found('a1'), ['a1']);
    assert.deepEqual(found('missing'), []);
  });

  await t.test('model range filters by generation time', () => {
    const models = modelPerformance({ from: '2026-10-18T00:00:00.000Z', to: NOW });
    assert.deepEqual(models.map(item => item.modelId), ['gpt-image']);
  });
});

test('usage dashboard totals, comparison, buckets and breakdowns use Beijing days without administrators', async t => {
  resetForTests();
  const workDir = mkdtempSync(path.join(tmpdir(), 'usage-dashboard-'));
  openDatabase({ file: path.join(workDir, 'studio.db') });
  t.after(() => { closeDatabase({ checkpoint: false }); rmSync(workDir, { recursive: true, force: true }); });
  seed();
  const entry = (id, userId, type, micro, createdAt, generationId = null) => sql(`INSERT INTO credit_entries(id, user_id, idempotency_key, type, amount_micro, balance_after_micro, generation_id, created_at, doc_json)
    VALUES(:id, :userId, :id, :type, :micro, 0, :generationId, :createdAt, '{}')`).run({ id, userId, type, micro, generationId, createdAt });
  entry('e1', 'c', 'generation_charge', -20_000_000, '2026-10-18T01:00:00.000Z', 'c1');
  entry('e2', 'a', 'generation_charge', -100_000_000, '2026-10-10T01:00:00.000Z', 'a1');
  entry('e3', 'c', 'llm_capture', -5_000_000, '2026-10-18T17:00:00.000Z');
  entry('e4', 'admin', 'generation_charge', -500_000_000, '2026-10-18T01:00:00.000Z', 'x1');
  sql(`INSERT INTO llm_usage(id, user_id, status, model, charged_micro, created_at, doc_json) VALUES('l1', 'c', 'settled', 'm', 5000000, '2026-10-18T17:00:00.000Z', '{}')`).run();
  sql(`INSERT INTO api_tasks(id, user_id, key_id, kind, model_id, request_id, request_hash, generation_ids, params_json, created_at)
    VALUES('t1', 'c', 'k', 'image', 'gpt-image', 'r', 'h', '["c1"]', '{}', '2026-10-18T01:00:00.000Z')`).run();
  const now = new Date('2026-10-20T04:30:00.000Z');

  const week = usageDashboard({ range: '7d', now });
  assert.deepEqual([week.range.start, week.range.end, week.range.unit, week.trend.length], ['2026-10-14', '2026-10-20', 'day', 7]);
  assert.deepEqual(week.totals, { activeUsers: 1, activeNewUsers: 1, newUsers: 2, tasks: 1, completed: 1, failed: 0, successRate: 100, credits: 25, rechargeYuan: 0, payingUsers: 0 });
  assert.deepEqual([week.previous.start, week.previous.end, week.previous.partial, week.previous.totals.credits, week.previous.totals.rechargeYuan], ['2026-10-07', '2026-10-13', true, 100, 10]);
  assert.equal(week.trend.find(row => row.bucket === '2026-10-19').credits, 5, 'the evening in UTC belongs to the next Beijing day');
  assert.deepEqual(week.consumption.kinds, [{ key: 'video', credits: 20 }, { key: 'text', credits: 5 }]); // the seed stores every generation as a video
  assert.deepEqual(week.consumption.sources, [{ key: 'api', credits: 20 }, { key: 'app', credits: 5 }]);
  assert.deepEqual(week.models.map(item => [item.modelId, item.credits, item.users]), [['gpt-image', 20, 1], ['text-chat', 5, 1]]);
  assert.deepEqual(week.users.map(item => [item.id, item.credits, item.tasks]), [['c', 25, 1]]);

  const today = usageDashboard({ range: 'today', now });
  assert.equal(today.trend.length, 24);
  assert.deepEqual(today.trend.filter(row => !row.upcoming).at(-1).bucket, '2026-10-20 12');
  const all = usageDashboard({ range: 'all', now });
  assert.deepEqual([all.range.start, all.previous, all.totals.credits], ['2026-10-10', null, 125]);
  assert.equal(usageDashboard({ range: 'custom', start: '2020-01-01', end: '2030-01-01', now }).range.start, '2026-10-10');
  for (const bad of [{ range: 'custom' }, { range: 'custom', start: '2026-10-05', end: '2026-10-01' }, { range: 'custom', start: '2026-10-21', end: '2026-10-22' }, { range: 'x' }]) {
    assert.throws(() => usageDashboard({ ...bad, now }), { code: 'INVALID_RANGE' });
  }
});

test('usage report runs beside the main thread, shares repeated questions and passes range errors on', async t => {
  resetForTests();
  const workDir = mkdtempSync(path.join(tmpdir(), 'usage-report-'));
  openDatabase({ file: path.join(workDir, 'studio.db') });
  t.after(() => { closeDatabase({ checkpoint: false }); rmSync(workDir, { recursive: true, force: true }); });
  seed();
  const first = usageReport({ range: 'all' });
  assert.equal(usageReport({ range: 'all' }), first);
  const [report] = await Promise.all([first, assert.rejects(usageReport({ range: 'custom' }), { code: 'INVALID_RANGE' })]);
  assert.equal(report.accounts.total, 4);
  assert.deepEqual(report.exceptions, { reconcile: 0, refundFailed: 0, openIssues: 0 });
  assert.notEqual(usageReport({ range: 'all' }), first, 'a finished answer is not reused');
  await usageReport({ range: 'all' });
});

test('usage cards describe the change and chart scales stay readable', () => {
  assert.deepEqual(compare('tasks', 12, 10), { text: '+20%', tone: 'up' });
  assert.deepEqual(compare('successRate', 90, 92.5), { text: '−2.5 个百分点', tone: 'down' });
  assert.deepEqual(compare('tasks', 3, 0), { text: '上期为 0', tone: 'flat' });
  assert.equal(compare('successRate', null, 90), null);
  assert.equal(niceMax(3, true), 4);
  assert.equal(niceMax(1234), 2000);
});
