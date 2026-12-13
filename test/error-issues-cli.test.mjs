import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { errorFingerprint, touchIssue } from '../lib/error-issues.mjs';
import { __test as feishu } from '../lib/feishu.mjs';

const script = new URL('../scripts/error-issues.mjs', import.meta.url).pathname;

test('error-issues CLI lists open issues and changes their status', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gugu-issues-cli-'));
  try {
    openDatabase({ file: path.join(dir, 'studio.db') });
    const fingerprint = errorFingerprint({ source: 'server', category: 'test.cli', message: '巡检测试错误' });
    touchIssue({ fingerprint, source: 'server', level: 'error', category: 'test.cli', message: '巡检测试错误', at: new Date().toISOString() });
    closeDatabase({ checkpoint: true });
    const env = { ...process.env, DATA_DIR: dir, FEISHU_WEBHOOK: '' };
    const run = (...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const listed = JSON.parse(run('list', '--events', '3'));
    assert.equal(listed.openCount, 1);
    assert.equal(listed.items[0].fingerprint, fingerprint);
    assert.ok(Array.isArray(listed.items[0].recentEvents));
    const resolved = JSON.parse(run('set', fingerprint, 'resolved', '--note', '已在 abc123 修复'));
    assert.deepEqual(resolved, { fingerprint, status: 'resolved', note: '已在 abc123 修复' });
    assert.equal(JSON.parse(run('list')).openCount, 0);
    assert.throws(() => run('set', fingerprint, 'done'));
    const report = path.join(dir, 'report.md');
    writeFileSync(report, '**今日无异常**');
    assert.throws(() => run('report', report), error => error.status === 2);
  } finally {
    closeDatabase({ checkpoint: false });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('issue triage card keeps markdown and trims long reports', () => {
  const card = feishu.issueTriageCard({ title: '每日异常巡检 · 2 个已处理', markdown: 'x'.repeat(7000), at: new Date('2026-12-12T16:00:00Z') });
  assert.equal(card.card.header.title.content, '每日异常巡检 · 2 个已处理');
  assert.equal(card.card.elements[0].tag, 'markdown');
  assert.equal(Array.from(card.card.elements[0].content).length, 6001);
  assert.match(card.card.elements[1].elements[0].content, /2026-12-13 00:00:00/);
});
