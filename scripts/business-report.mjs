#!/usr/bin/env node
/**
 * 每日经营日报（需在生产目录以服务用户运行）。
 *
 *   node --env-file=.env scripts/business-report.mjs preview [--date 2026-12-27]
 *       只输出日报卡片内容（JSON），不发送。
 *   node --env-file=.env scripts/business-report.mjs send [--date 2026-12-27]
 *       发到飞书群。不带日期时统计北京时间的前一天；带日期可补发任意一天。
 */
import { businessReport, businessReportCard, previousBeijingDate } from '../lib/business-report.mjs';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { notifyBusinessReport } from '../lib/feishu.mjs';

async function main() {
  const [command, flag, value, ...extra] = process.argv.slice(2);
  if (!['preview', 'send'].includes(command) || extra.length || (flag !== undefined && (flag !== '--date' || !value))) {
    throw new Error('用法：business-report.mjs <preview|send> [--date YYYY-MM-DD]');
  }
  const date = value || previousBeijingDate();
  if (date > previousBeijingDate()) throw new Error('这一天还没有结束，不能生成日报');
  openDatabase();
  let card;
  try { card = businessReportCard(businessReport(date)); }
  finally { closeDatabase({ checkpoint: false }); }
  if (command === 'preview') { console.log(JSON.stringify(card, null, 2)); return; }
  const result = await notifyBusinessReport(card);
  console.log(JSON.stringify({ date, ...result }));
  if (result.skipped) process.exitCode = 2;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
