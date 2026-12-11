import assert from 'node:assert/strict';
import test from 'node:test';
import { createSmsAlertMonitor } from '../lib/sms-alerts.mjs';
import { __test } from '../lib/feishu.mjs';

test('send volume above the hourly threshold raises one alert per cooldown window', () => {
  const alerts = [];
  const monitor = createSmsAlertMonitor({ notify: alert => alerts.push(alert), sendThreshold: 3 });
  monitor.recordSent('203.0.113.1', 0);
  monitor.recordSent('203.0.113.1', 1);
  assert.equal(alerts.length, 0);
  monitor.recordSent('203.0.113.2', 2);
  monitor.recordSent('203.0.113.2', 3);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'volume');
  assert.equal(alerts[0].sent, 3);
  assert.deepEqual(alerts[0].topClients[0], { ip: '203.0.113.1', count: 2 });
  // Old sends fall out of the window; a new burst after the cooldown alerts again.
  for (let index = 0; index < 3; index++) monitor.recordSent('203.0.113.3', 3600_000 + 10 + index);
  assert.equal(alerts.length, 2);
});

test('reaching the site-wide cap alerts immediately; other blocks and captcha failures alert past their thresholds', () => {
  const alerts = [];
  const monitor = createSmsAlertMonitor({ notify: alert => alerts.push(alert), blockedThreshold: 2, captchaFailureThreshold: 2 });
  monitor.recordBlocked('global', '198.51.100.1', 0);
  assert.deepEqual(alerts.map(alert => alert.kind), ['global']);
  monitor.recordBlocked('ip', '198.51.100.2', 1);
  assert.deepEqual(alerts.map(alert => alert.kind), ['global', 'blocked']);
  assert.deepEqual(alerts[1].blockedByReason, { global: 1, ip: 1 });
  monitor.recordCaptchaFailure('198.51.100.3', 2);
  monitor.recordCaptchaFailure('198.51.100.3', 3);
  assert.deepEqual(alerts.map(alert => alert.kind), ['global', 'blocked', 'captcha']);
});

test('a failing alert channel never breaks sending', () => {
  const monitor = createSmsAlertMonitor({ notify: () => { throw new Error('down'); }, sendThreshold: 1 });
  assert.doesNotThrow(() => monitor.recordSent('203.0.113.1', 0));
  const rejecting = createSmsAlertMonitor({ notify: () => Promise.reject(new Error('down')), sendThreshold: 1 });
  assert.doesNotThrow(() => rejecting.recordSent('203.0.113.1', 0));
});

test('the Feishu card summarises volume, block reasons and top clients', () => {
  const card = __test.smsAlertCard({ kind: 'global', at: new Date('2026-12-11T08:00:00Z'), sent: 100, blocked: 4, blockedByReason: { global: 3, ip: 1 }, captchaFailures: 7, topClients: [{ ip: '198.51.100.1', count: 60 }], thresholds: { sendThreshold: 30 } });
  assert.equal(card.card.header.title.content, '短信验证码已达到全站发送上限');
  assert.equal(card.card.header.template, 'red');
  const text = card.card.elements.map(element => element.text.content).join('\n');
  assert.match(text, /发送 100 条（告警阈值 30）/);
  assert.match(text, /全站超限 3，单 IP 超限 1/);
  assert.match(text, /198\.51\.100\.1（60）/);
  assert.match(text, /SMS_GLOBAL_HOURLY_LIMIT/);
});

test('the new-user card shows the account, sign-up channel, IP and today\'s count', () => {
  const card = __test.newUserCard({ user:{ id:'u1', username:'13800138000', phoneNumber:'13800138000' }, source:'desktop', ip:'198.51.100.20', todayCount:3, createdAt:new Date('2026-12-11T08:00:00Z') });
  assert.equal(card.card.header.title.content, '新用户注册');
  const text = card.card.elements.map(element => element.text.content).join('\n');
  assert.match(text, /账号：13800138000/);
  assert.match(text, /手机号验证码（桌面客户端）/);
  assert.match(text, /IP：198\.51\.100\.20/);
  assert.match(text, /今天第 3 位新用户/);
  assert.match(text, /2026/);
});
