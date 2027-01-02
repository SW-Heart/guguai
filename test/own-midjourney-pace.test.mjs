import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, midjourneyEditRoute, ownMidjourneyPace, selectImageRoute } from '../lib/image-routes.mjs';
import { createOwnMidjourneyPace, fastMinutesLeftToday, relaxWaitSeconds } from '../services/own-midjourney-pace.mjs';

const DAY = 86_400_000;
const keys = { MJAPI_API_KEY:'k', TUZI_DEFAULT_API_KEY:'k', APILIO_API_KEY:'k' };
const saved = Object.fromEntries(Object.keys(keys).map(key => [key, process.env[key]]));
before(() => {
  openDatabase({ file:':memory:' });
  Object.assign(process.env, keys);
  ensureDefaultModelRoutes(); ensureDefaultImageRoutes();
  sql("INSERT INTO users (id, username, role, status, password_hash, created_at, updated_at, doc_json) VALUES ('u', 'u', 'user', 'active', 'x', '', '', '{}')").run();
});
after(() => {
  closeDatabase({ checkpoint:false });
  for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
});
beforeEach(() => { sql('DELETE FROM generations').run(); ownMidjourneyPace.update(null); });

let count = 0;
function draws(number, doc = {}, { provider = 'mjapi', status = 'running' } = {}) {
  for (let i = 0; i < number; i++) {
    const id = `g${count++}`, at = new Date().toISOString();
    sql(`INSERT INTO generations (id, user_id, type, status, provider, created_at, updated_at, doc_json) VALUES (:id, 'u', 'image', :status, :provider, :at, :at, :doc)`)
      .run({ id, status, provider, at, doc:JSON.stringify({ id, midjourneyPrimaryId:id, midjourneyOptions:{ resolution:'1k' }, ...doc }) });
  }
}
const fastTime = (minutes = 600) => ownMidjourneyPace.update({ remainingMinutes:minutes, usedTodayMinutes:0, renewAt:Date.now() + 20 * DAY });
const pick = (resolution, options = {}) => { const route = selectImageRoute('midjourney-v8.2', { resolution, ...options }); return `${route.provider} ${route.upstreamModelId}`.trim(); };

test('the wait follows from the jobs in line', () => {
  const jobs = (number, kind = '1k', ago = 0) => Array.from({ length:number }, () => ({ kind, sinceMs:1e6 - ago * 1000 }));
  assert.equal(relaxWaitSeconds(jobs(2), 1e6), 0);
  assert.equal(relaxWaitSeconds(jobs(3), 1e6), 83);
  assert.equal(relaxWaitSeconds(jobs(3, '1k', 60), 1e6), 23);
  assert.equal(relaxWaitSeconds(jobs(3, '1k', 600), 1e6), 15, 'late, but not done');
  assert.equal(relaxWaitSeconds(jobs(6), 1e6), 166);
  assert.equal(relaxWaitSeconds(jobs(3, '4k'), 1e6), 125);
});

test('fast time is spread over the days until the account renews', () => {
  const now = Date.parse('2027-01-02T23:00:00+08:00'), renewAt = Date.parse('2027-01-12T00:00:00+08:00');
  assert.equal(fastMinutesLeftToday({ remainingMinutes:170, usedTodayMinutes:10, renewAt }, now), 8);
  assert.ok(fastMinutesLeftToday({ remainingMinutes:100, usedTodayMinutes:80, renewAt }, now) < 0);
  assert.equal(fastMinutesLeftToday({ remainingMinutes:5, usedTodayMinutes:100, renewAt:now + 3_600_000 }, now), 5);
  assert.equal(fastMinutesLeftToday({ remainingMinutes:170, usedTodayMinutes:0, renewAt:now }, now), 0);
});

test('groups sent since the last report count too, and unknown time allows none', () => {
  const now = Date.parse('2027-01-02T12:00:00+08:00');
  const pace = createOwnMidjourneyPace({ unfinishedJobs:() => [], nowMs:() => now });
  const report = { remainingMinutes:2.5, usedTodayMinutes:0, renewAt:now + 3_600_000 };
  assert.equal(pace.fastAllowed(), false);
  pace.update(report);
  for (let i = 0; i < 2; i++) { assert.equal(pace.fastAllowed(), true); pace.sentToFast(); }
  assert.equal(pace.fastAllowed(), false);
  pace.update({ ...report, renewAt:NaN });
  assert.equal(pace.fastAllowed(), false);
});

test('jobs start in relax; with a line, standard groups take fast time and 2K waits', () => {
  fastTime();
  draws(2);
  assert.deepEqual([pick('1k'), pick('2k')], ['mjapi', 'mjapi']);
  draws(1);
  assert.deepEqual([pick('1k'), pick('2k')], ['mjapi fast', 'mjapi']);
  assert.deepEqual([midjourneyEditRoute({ resolution:'1k' }).id, midjourneyEditRoute({ resolution:'2k' }).id], ['img-midjourney-edit-mjapi-fast', 'img-midjourney-edit-mjapi']);
  ownMidjourneyPace.update(null);
  assert.equal(pick('1k'), 'mjapi', 'without fast time it waits as well');
});

test('a line of more than 3 minutes sends jobs to the other channels, in their order', () => {
  draws(9);
  assert.deepEqual([pick('1k'), pick('2k')], ['tuzi', 'tuzi']);
  assert.equal(midjourneyEditRoute({ resolution:'2k' }).provider, 'apilio');
  fastTime();
  assert.deepEqual([pick('1k'), pick('2k')], ['mjapi fast', 'tuzi']);
  ownMidjourneyPace.update(null);
  delete process.env.TUZI_DEFAULT_API_KEY;
  try { assert.equal(pick('2k'), 'mjapi', 'nobody else can draw it'); } finally { process.env.TUZI_DEFAULT_API_KEY = 'k'; }
});

test('only unfinished relax jobs are counted, each group once, with the 4K copies and variations of fast pictures', () => {
  fastTime();
  draws(5, {}, { status:'completed' });
  draws(5, {}, { provider:'tuzi' });
  draws(5, { imageUpstreamModelId:'fast' });
  draws(5, { midjourneyPrimaryId:'another' });
  assert.equal(pick('1k'), 'mjapi');
  draws(2, { imageUpstreamModelId:'fast', image4k:{ index:0 } });
  draws(1, { imageUpstreamModelId:'fast', midjourneyAction:{ kind:'vary' } });
  assert.equal(pick('1k'), 'mjapi fast');
});

test("only jobs really sent to fast mode use up today's share", () => {
  draws(3);
  fastTime(30);
  for (let i = 0; i < 5; i++) assert.equal(pick('1k'), 'mjapi fast', 'a price preview');
  assert.equal(pick('1k', { claim:true }), 'mjapi fast');
  assert.equal(pick('1k', { claim:true }), 'mjapi', 'about 1.5 minutes a day');
  fastTime(0);
  assert.equal(pick('1k', { excludeRouteIds:['img-midjourney-v82-mjapi'], failoverOnly:true }), 'tuzi');
  assert.equal(pick('2k', { excludeRouteIds:['img-midjourney-v82-mjapi'], failoverOnly:true }), 'tuzi');
});
