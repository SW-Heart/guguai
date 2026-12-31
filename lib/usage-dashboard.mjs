import { sql } from './db.mjs';
import { countedTask } from './generation-tasks.mjs';
import { modelPerformance, signupFunnel } from './admin-insights.mjs';
import { beijingDate, beijingDay, CONSUMPTION_TYPES, MODEL_NAMES, PAYMENTS_SQL, TEXT_MODEL_ID } from './business-report.mjs';

// Usage figures for the admin overview. Days are Beijing days, administrators
// are left out, and credits and payments follow the daily business report.
const DAY_MS = 86_400_000;
const MAX_DAILY_BUCKETS = 92;
const TOP_USERS = 10;

const credits = micro => Number(micro || 0) / 1_000_000;
const ratio = (part, whole) => whole ? Math.round(part / whole * 1000) / 10 : null;
const invalid = message => Object.assign(new Error(message), { code: 'INVALID_RANGE' });
const shiftDate = (date, days) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
const shiftInstant = (iso, days) => new Date(Date.parse(iso) + days * DAY_MS).toISOString();
const daysBetween = (start, end) => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;

function firstDate(today) {
  const row = sql("SELECT MIN(created_at) AS at FROM users WHERE role = 'user'").get();
  return row.at ? beijingDate(new Date(row.at)) : today;
}

function resolveDates({ range, start, end }, today) {
  if (range === 'today') return [today, today];
  if (range === 'yesterday') return [shiftDate(today, -1), shiftDate(today, -1)];
  if (range === '7d') return [shiftDate(today, -6), today];
  if (range === '30d') return [shiftDate(today, -29), today];
  if (range === 'all') return [firstDate(today), today];
  if (range !== 'custom') throw invalid('统计时间范围不正确');
  try { beijingDay(start || ''); beijingDay(end || ''); }
  catch { throw invalid('请选择开始日期和结束日期'); }
  if (start > end) throw invalid('开始日期不能晚于结束日期');
  if (start > today) throw invalid('开始日期不能晚于今天');
  // Earlier than the first account there is nothing to count, only empty buckets.
  const first = firstDate(today);
  const last = end > today ? today : end;
  return [start < first && first <= last ? first : start, last];
}

const ACTIVITY_SQL = `
  SELECT user_id, created_at FROM generations WHERE created_at >= :from AND created_at < :to
  UNION ALL
  SELECT user_id, created_at FROM llm_usage WHERE created_at >= :from AND created_at < :to`;

function totals({ from, to }) {
  const range = { from, to };
  const active = sql(`SELECT COUNT(*) AS total, COALESCE(SUM(created_at >= :from), 0) AS fresh FROM users
    WHERE role = 'user' AND id IN (SELECT user_id FROM (${ACTIVITY_SQL}))`).get(range);
  const signups = sql("SELECT COUNT(*) AS total FROM users WHERE role = 'user' AND created_at >= :from AND created_at < :to").get(range);
  const tasks = sql(`SELECT COUNT(*) AS total, COALESCE(SUM(g.status = 'completed'), 0) AS completed, COALESCE(SUM(g.status = 'failed'), 0) AS failed
    FROM generations g JOIN users u ON u.id = g.user_id
    WHERE u.role = 'user' AND ${countedTask('g')} AND g.created_at >= :from AND g.created_at < :to`).get(range);
  const spent = sql(`SELECT -SUM(e.amount_micro) AS micro FROM credit_entries e JOIN users u ON u.id = e.user_id
    WHERE u.role = 'user' AND e.type IN ${CONSUMPTION_TYPES} AND e.created_at >= :from AND e.created_at < :to`).get(range);
  const paid = sql(`SELECT COALESCE(SUM(p.fen), 0) AS fen, COUNT(DISTINCT p.user_id) AS users FROM (${PAYMENTS_SQL}) p JOIN users u ON u.id = p.user_id
    WHERE u.role = 'user' AND p.at >= :from AND p.at < :to`).get(range);
  return {
    activeUsers: Number(active.total),
    activeNewUsers: Number(active.fresh),
    newUsers: Number(signups.total),
    tasks: Number(tasks.total),
    completed: Number(tasks.completed),
    failed: Number(tasks.failed),
    successRate: ratio(Number(tasks.completed), Number(tasks.completed) + Number(tasks.failed)),
    credits: credits(spent.micro),
    rechargeYuan: Number(paid.fen) / 100,
    payingUsers: Number(paid.users),
  };
}

const BUCKET_FORMATS = { hour: '%Y-%m-%d %H', day: '%Y-%m-%d', month: '%Y-%m' };

function bucketKeys(start, end, unit) {
  if (unit === 'hour') return Array.from({ length: 24 }, (_, hour) => `${start} ${String(hour).padStart(2, '0')}`);
  const days = Array.from({ length: daysBetween(start, end) }, (_, index) => shiftDate(start, index));
  return unit === 'day' ? days : [...new Set(days.map(day => day.slice(0, 7)))];
}

function buckets(start, end, unit, now) {
  const range = { from: beijingDay(start).from, to: beijingDay(end).to };
  const key = column => `strftime('${BUCKET_FORMATS[unit]}', ${column}, '+8 hours')`;
  const rows = new Map(bucketKeys(start, end, unit).map(bucket => [bucket, { bucket, activeUsers: 0, newUsers: 0, tasks: 0, completed: 0, failed: 0, credits: 0, rechargeYuan: 0 }]));
  const merge = (items, apply) => { for (const item of items) { const row = rows.get(item.bucket); if (row) apply(row, item); } };
  merge(sql(`SELECT ${key('a.created_at')} AS bucket, COUNT(DISTINCT a.user_id) AS total FROM (${ACTIVITY_SQL}) a JOIN users u ON u.id = a.user_id
    WHERE u.role = 'user' GROUP BY bucket`).all(range), (row, item) => { row.activeUsers = Number(item.total); });
  merge(sql(`SELECT ${key('created_at')} AS bucket, COUNT(*) AS total FROM users
    WHERE role = 'user' AND created_at >= :from AND created_at < :to GROUP BY bucket`).all(range), (row, item) => { row.newUsers = Number(item.total); });
  merge(sql(`SELECT ${key('g.created_at')} AS bucket, COUNT(*) AS total, SUM(g.status = 'completed') AS completed, SUM(g.status = 'failed') AS failed
    FROM generations g JOIN users u ON u.id = g.user_id
    WHERE u.role = 'user' AND ${countedTask('g')} AND g.created_at >= :from AND g.created_at < :to GROUP BY bucket`).all(range), (row, item) => {
    row.tasks = Number(item.total); row.completed = Number(item.completed); row.failed = Number(item.failed);
  });
  merge(sql(`SELECT ${key('e.created_at')} AS bucket, -SUM(e.amount_micro) AS micro FROM credit_entries e JOIN users u ON u.id = e.user_id
    WHERE u.role = 'user' AND e.type IN ${CONSUMPTION_TYPES} AND e.created_at >= :from AND e.created_at < :to GROUP BY bucket`).all(range), (row, item) => { row.credits = credits(item.micro); });
  merge(sql(`SELECT ${key('p.at')} AS bucket, SUM(p.fen) AS fen FROM (${PAYMENTS_SQL}) p JOIN users u ON u.id = p.user_id
    WHERE u.role = 'user' AND p.at >= :from AND p.at < :to GROUP BY bucket`).all(range), (row, item) => { row.rechargeYuan = Number(item.fen) / 100; });
  const hour = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 13).replace('T', ' ');
  const current = hour.slice(0, { hour: 13, day: 10, month: 7 }[unit]);
  return [...rows.values()].map(row => ({
    ...row,
    successRate: ratio(row.completed, row.completed + row.failed),
    // Hours that have not started yet have no value, rather than a zero.
    upcoming: row.bucket > current,
    ongoing: row.bucket === current,
  }));
}

function consumption(range) {
  // The API task ids are collected once instead of being looked up per entry.
  const rows = sql(`
    WITH api_work AS MATERIALIZED (
      SELECT DISTINCT j.value AS id FROM api_tasks t CROSS JOIN json_each(t.generation_ids) j WHERE t.created_at < :to
    )
    SELECT CASE WHEN e.type = 'llm_capture' THEN '${TEXT_MODEL_ID}'
                ELSE COALESCE(g.model_id, json_extract(e.doc_json, '$.modelId'), '') END AS modelId,
           CASE WHEN e.type = 'llm_capture' THEN 'text' ELSE COALESCE(g.type, '') END AS type,
           e.generation_id IS NOT NULL AND e.generation_id IN (SELECT id FROM api_work) AS viaApi,
           -SUM(e.amount_micro) AS micro
      FROM credit_entries e JOIN users u ON u.id = e.user_id LEFT JOIN generations g ON g.id = e.generation_id
     WHERE u.role = 'user' AND e.type IN ${CONSUMPTION_TYPES} AND e.created_at >= :from AND e.created_at < :to
     GROUP BY 1, 2, 3`).all(range);
  const kinds = new Map();
  const models = new Map();
  const sources = { app: 0, api: 0 };
  const add = (map, key, value) => map.set(key, (map.get(key) || 0) + value);
  for (const row of rows) {
    const value = credits(row.micro);
    const kind = ['image', 'video', 'text'].includes(row.type) ? row.type : row.type ? 'audio' : 'other';
    add(kinds, kind, value);
    add(models, row.modelId, value);
    sources[row.viaApi ? 'api' : 'app'] += value;
  }
  return {
    models,
    kinds: [...kinds].map(([key, value]) => ({ key, credits: value })).filter(item => item.credits > 0).sort((a, b) => b.credits - a.credits),
    sources: Object.entries(sources).map(([key, value]) => ({ key, credits: value })).filter(item => item.credits > 0).sort((a, b) => b.credits - a.credits),
  };
}

function modelRows(range, spent) {
  const rows = modelPerformance(range).map(row => ({ ...row, name: MODEL_NAMES.get(row.modelId) || null, credits: spent.get(row.modelId) || 0 }));
  const listed = new Set(rows.map(row => row.modelId));
  const text = sql(`SELECT COUNT(*) AS total, COUNT(DISTINCT l.user_id) AS users FROM llm_usage l JOIN users u ON u.id = l.user_id
    WHERE u.role = 'user' AND l.created_at >= :from AND l.created_at < :to`).get(range);
  const blank = { completed: 0, failed: 0, pending: 0, successRate: null, avgSeconds: null, revenueYuan: null, costYuan: null, grossProfitYuan: null, grossMarginRate: null, costCoverage: null };
  if (Number(text.total)) rows.push({ ...blank, modelId: TEXT_MODEL_ID, name: MODEL_NAMES.get(TEXT_MODEL_ID), type: 'text', total: Number(text.total), users: Number(text.users), credits: spent.get(TEXT_MODEL_ID) || 0 });
  listed.add(TEXT_MODEL_ID);
  // Work submitted before the range but settled inside it still used credits here.
  for (const [modelId, value] of spent) {
    if (listed.has(modelId) || !value) continue;
    rows.push({ ...blank, modelId, name: MODEL_NAMES.get(modelId) || (modelId ? null : '未知模型'), type: '', total: 0, users: 0, credits: value });
  }
  return rows.sort((a, b) => b.credits - a.credits || b.total - a.total);
}

function topUsers(range) {
  return sql(`
    WITH used AS (
      SELECT user_id, -SUM(amount_micro) AS micro FROM credit_entries
       WHERE type IN ${CONSUMPTION_TYPES} AND created_at >= :from AND created_at < :to GROUP BY user_id
    ), work AS (
      SELECT user_id, COUNT(*) AS tasks FROM generations
       WHERE ${countedTask()} AND created_at >= :from AND created_at < :to GROUP BY user_id
    ), paid AS (
      SELECT user_id, SUM(fen) AS fen FROM (${PAYMENTS_SQL}) WHERE at >= :from AND at < :to GROUP BY user_id
    )
    SELECT u.id, COALESCE(NULLIF(TRIM(u.admin_alias), ''), NULLIF(TRIM(u.nickname), ''), u.username) AS name,
           COALESCE(used.micro, 0) AS usedMicro, COALESCE(work.tasks, 0) AS tasks, COALESCE(paid.fen, 0) AS paidFen, u.credit_balance_micro AS balanceMicro
      FROM users u LEFT JOIN used ON used.user_id = u.id LEFT JOIN work ON work.user_id = u.id LEFT JOIN paid ON paid.user_id = u.id
     WHERE u.role = 'user' AND (COALESCE(used.micro, 0) > 0 OR COALESCE(work.tasks, 0) > 0)
     ORDER BY usedMicro DESC, tasks DESC, u.id LIMIT ${TOP_USERS}`).all(range)
    .map(row => ({ id: row.id, name: row.name, credits: credits(row.usedMicro), tasks: Number(row.tasks), paidYuan: Number(row.paidFen) / 100, balance: credits(row.balanceMicro) }));
}

/**
 * @param {{ range?:'today'|'yesterday'|'7d'|'30d'|'all'|'custom', start?:string, end?:string, now?:Date }} options
 */
export function usageDashboard({ range = '7d', start = null, end = null, now = new Date() } = {}) {
  const today = beijingDate(now);
  const [startDate, endDate] = resolveDates({ range, start, end }, today);
  const days = daysBetween(startDate, endDate);
  const period = { from: beijingDay(startDate).from, to: beijingDay(endDate).to };
  const unit = days === 1 ? 'hour' : days <= MAX_DAILY_BUCKETS ? 'day' : 'month';
  let previous = null;
  if (range !== 'all') {
    const previousStart = shiftDate(startDate, -days);
    const previousEnd = shiftDate(endDate, -days);
    // A period still in progress is compared with the same elapsed time before it.
    const elapsedTo = period.to > now.toISOString() ? now.toISOString() : period.to;
    previous = {
      start: previousStart, end: previousEnd, partial: elapsedTo !== period.to,
      totals: totals({ from: beijingDay(previousStart).from, to: shiftInstant(elapsedTo, -days) }),
      trend: unit === 'month' ? null : buckets(previousStart, previousEnd, unit, now),
    };
  }
  const { models: spentByModel, kinds, sources } = consumption(period);
  const accounts = sql(`SELECT COUNT(*) AS total, COALESCE(SUM(credit_balance_micro), 0) AS balance, COALESCE(SUM(credit_held_micro), 0) AS held
    FROM users WHERE role = 'user'`).get();
  const count = query => Number(sql(query).get().total);
  return {
    range: { key: range, start: startDate, end: endDate, days, unit },
    totals: totals(period),
    trend: buckets(startDate, endDate, unit, now),
    previous,
    consumption: { kinds, sources },
    users: topUsers(period),
    models: modelRows(period, spentByModel),
    funnel: signupFunnel({ ...period, now: now.toISOString() }),
    exceptions: {
      reconcile: count("SELECT COUNT(*) AS total FROM billing_holds WHERE status = 'billing_reconcile_required'"),
      refundFailed: count("SELECT COUNT(*) AS total FROM generations WHERE credit_status = 'refund_failed'"),
      openIssues: count("SELECT COUNT(*) AS total FROM error_issues WHERE status = 'open'"),
    },
    accounts: { total: Number(accounts.total), balance: credits(accounts.balance), held: credits(accounts.held) },
  };
}
