import assert from 'node:assert/strict';
import test from 'node:test';
import { startStallMonitor } from '../lib/stall-monitor.mjs';
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { createApiPlatformRepository } from '../repositories/api-platform.mjs';
import { createGenerationRepository } from '../repositories/generations.mjs';
import { generationQueueStats } from '../repositories/generation-jobs.mjs';
import { countedTask } from '../lib/generation-tasks.mjs';

test('a blocked server is reported with the requests that came just before', t => {
  let clock = 0;
  const reports = [];
  const monitor = startStallMonitor({ now:() => clock, report:(error, options) => reports.push({ message:error.message, ...options }) });
  t.after(() => monitor.stop());
  clock = 600; monitor.check();
  assert.equal(reports.length, 0);
  for (let index = 0; index < 7; index += 1) monitor.noteRequest('GET', `/api/${index}`);
  clock = 21_100;
  for (let index = 0; index < 7; index += 1) monitor.noteRequest('GET', `/queued/${index}`);
  monitor.check();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].category, 'server.stall');
  assert.equal(reports[0].details.stalledMs, 20_000);
  assert.deepEqual(reports[0].details.recentRequests.map(item => item.request), ['/api/2', '/api/3', '/api/4', '/api/5', '/api/6'].map(path => `GET ${path}`));
  clock = 21_600; monitor.check();
  assert.equal(reports.length, 1);
});

test('key usage looks up each generation by id and leaves out refunds', t => {
  openDatabase({ file:':memory:' });
  t.after(() => closeDatabase({ checkpoint:false }));
  const queries = [];
  const repo = createApiPlatformRepository({ sql:text => { queries.push(text); return sql(text); }, tx:run => run() });
  sql(`INSERT INTO users(id,username,password_hash,created_at,credit_balance_micro,credit_held_micro,doc_json) VALUES('u','u','hash','2026-01-01',0,0,'{}')`).run();
  const { key } = repo.createKey('u', { name:'k', creditLimitMicro:null, expiresAt:null });
  for (const [id, cost, status] of [['g1', 5, 'charged'], ['g2', 7, 'refunded'], ['g3', 11, null]]) {
    sql(`INSERT INTO generations(id,user_id,type,status,credit_cost_micro,credit_status,created_at,updated_at,doc_json) VALUES(:id,'u','image','completed',:cost,:status,'2026-01-01','2026-01-01','{}')`).run({ id, cost, status });
  }
  const addTask = (id, ids) => sql(`INSERT INTO api_tasks(id,user_id,key_id,kind,model_id,request_id,request_hash,generation_ids,params_json,created_at) VALUES(:id,'u',:key,'image','m',:id,'h',:ids,'{}','2026-01-01')`).run({ id, key:key.id, ids:JSON.stringify(ids) });
  addTask('t1', ['g1', 'g2']);
  addTask('t2', ['g3']);
  assert.equal(repo.keyUsageMicro(key.id), 16);
  const plan = sql(`EXPLAIN QUERY PLAN ${queries.at(-1)}`).all({ keyId:key.id }).map(row => row.detail).join('\n');
  assert.match(plan, /SEARCH g USING COVERING INDEX idx_gen_cost \(id=\?/);
});

test('the recovery sweep does not read the text of finished tasks', t => {
  openDatabase({ file:':memory:' });
  t.after(() => closeDatabase({ checkpoint:false }));
  const queries = [];
  const repo = createGenerationRepository({ sql:text => { queries.push(text); return sql(text); }, keysetPage() {}, scopeWhere() {}, parseDoc() {} });
  repo.listPendingGenerations();
  const plan = sql(`EXPLAIN QUERY PLAN ${queries.at(-1)}`).all().map(row => row.detail).join('\n');
  for (const index of ['idx_gen_pending', 'idx_gen_archive_pending', 'idx_gen_refund_failed']) assert.match(plan, new RegExp(`USING INDEX ${index} `));
});

test('counting tasks and hourly checks stay out of the full rows', t => {
  openDatabase({ file:':memory:' });
  t.after(() => closeDatabase({ checkpoint:false }));
  sql(`INSERT INTO users(id,username,password_hash,created_at,credit_balance_micro,credit_held_micro,doc_json) VALUES('u','u','hash','2026-01-01',0,0,'{}')`).run();
  const add = (id, modelId, doc = {}, status = 'completed', credit = null) => sql(`INSERT INTO generations(id,user_id,type,status,model_id,credit_status,created_at,updated_at,doc_json)
    VALUES(:id,'u','image',:status,:modelId,:credit,'2026-01-01','2026-01-01',:doc)`).run({ id, status, modelId, credit, doc:JSON.stringify(doc) });
  for (let index = 0; index < 4; index += 1) add(`mj-${index}`, 'midjourney', { midjourneyOutputIndex:index });
  add('mj-old', 'midjourney-v8.2');
  add('no-model', null, { midjourneyOutputIndex:2 });
  add('other', 'gpt-image-2', { midjourneyOutputIndex:3 }, 'running');
  add('refund-1', 'x', {}, 'failed', 'refund_failed');
  add('refund-2', 'x', {}, 'failed', 'billing_reconcile_required');
  add('refunded', 'x', {}, 'failed', 'refunded');
  const ids = alias => sql(`SELECT ${alias}.id FROM generations ${alias} WHERE ${countedTask(alias)} ORDER BY id`).all().map(row => row.id);
  const expected = ['mj-0', 'mj-old', 'no-model', 'other', 'refund-1', 'refund-2', 'refunded'];
  assert.deepEqual(ids('generations'), expected);
  assert.deepEqual(ids('g'), expected);
  // A picture that stops being one of several is counted again.
  sql("UPDATE generations SET doc_json = '{}' WHERE id = 'mj-3'").run();
  assert.ok(ids('g').includes('mj-3'));
  const stats = generationQueueStats();
  assert.deepEqual([stats.pendingGenerations, stats.refundPendingGenerations], [1, 2]);
  const plan = query => sql(`EXPLAIN QUERY PLAN ${query}`).all().map(row => row.detail).join('\n');
  const counted = plan(`SELECT COUNT(*) FROM generations WHERE ${countedTask()}`);
  assert.match(counted, /SCAN generations USING (?:COVERING )?INDEX idx_gen_other_pictures/);
  assert.doesNotMatch(counted, /SCAN generations$/m);
  assert.match(plan("SELECT SUM(CASE WHEN type = 'generation_refund' THEN -amount_micro ELSE 0 END) FROM credit_entries WHERE user_id = 'u'"), /COVERING INDEX idx_credits_user_spent/);
  const queries = [];
  createApiPlatformRepository({ sql:text => { queries.push(text); return sql(text); }, tx:run => run() }).staleReferenceAssets('2026-01-01');
  assert.match(sql(`EXPLAIN QUERY PLAN ${queries.at(-1)}`).all({ before:'x', limit:1 }).map(row => row.detail).join('\n'), /INDEX idx_assets_api_reference/);
});
