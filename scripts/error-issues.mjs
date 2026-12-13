#!/usr/bin/env node
/**
 * 异常中心命令行工具，供每日异常巡检使用（需在生产目录以服务用户运行）。
 *
 *   node --env-file=.env scripts/error-issues.mjs list [--limit 50] [--events 5]
 *       输出未处理问题及最近记录（JSON）。
 *   node --env-file=.env scripts/error-issues.mjs set <fingerprint> <open|resolved|ignored> [--note 备注]
 *       修改问题状态和备注，等同后台的“解决 / 忽略 / 重新打开”。
 *   node --env-file=.env scripts/error-issues.mjs report <markdown 文件> [--title 标题]
 *       把巡检报告发到飞书群。
 */
import { readFileSync } from 'node:fs';
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { issueEvents, issueSelect, publicIssue, setIssueStatus } from '../lib/error-issues.mjs';
import { notifyIssueTriageReport } from '../lib/feishu.mjs';

const [command, ...rest] = process.argv.slice(2);
function option(name, fallback = '') {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 && index + 1 < rest.length ? rest[index + 1] : fallback;
}
const positional = rest.filter((value, index) => !value.startsWith('--') && !(index > 0 && rest[index - 1].startsWith('--')));
const clampInt = (value, fallback, max) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));

async function main() {
  if (command === 'report') {
    const file = positional[0];
    if (!file) throw new Error('用法：report <markdown 文件> [--title 标题]');
    const result = await notifyIssueTriageReport({ title: option('title', '每日异常巡检'), markdown: readFileSync(file, 'utf8') });
    console.log(JSON.stringify(result));
    if (result.skipped) process.exitCode = 2;
    return;
  }
  openDatabase();
  try {
    if (command === 'list') {
      const limit = clampInt(option('limit'), 50, 200);
      const events = clampInt(option('events'), 5, 20);
      const rows = sql(`SELECT ${issueSelect} FROM error_issues WHERE status = 'open' ORDER BY last_seen_at DESC LIMIT :limit`).all({ limit });
      const items = rows.map(publicIssue).map(issue => ({ ...issue, recentEvents: issueEvents(issue.fingerprint, events) }));
      console.log(JSON.stringify({ openCount: sql(`SELECT COUNT(*) AS count FROM error_issues WHERE status = 'open'`).get().count, items }, null, 2));
      return;
    }
    if (command === 'set') {
      const [fingerprint, status] = positional;
      if (!fingerprint || !status) throw new Error('用法：set <fingerprint> <open|resolved|ignored> [--note 备注]');
      const note = rest.includes('--note') ? option('note') : undefined;
      const { after } = setIssueStatus(fingerprint, { status, note });
      console.log(JSON.stringify({ fingerprint: after.fingerprint, status: after.status, note: after.note }));
      return;
    }
    throw new Error('未知命令，可用：list / set / report');
  } finally {
    closeDatabase({ checkpoint: false });
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
