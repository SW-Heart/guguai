import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { insertUser } from '../lib/store.mjs';
import { adjustCredits, chargeGenerationMicro, refundGenerationMicro, walletOf } from '../lib/ledger.mjs';
import { createBalanceAlerts, normalizeEmail } from '../lib/balance-alerts.mjs';
import { createMailer, mailConfigFromEnv } from '../lib/mailer.mjs';

const MINUTE = 60_000;
const M = 1_000_000;

async function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'balance-alerts-'));
  resetForTests();
  openDatabase({ file:path.join(dir, 'test.db') });
  t.after(() => { closeDatabase(); resetForTests(); rmSync(dir, { recursive:true, force:true }); });
  insertUser({ id:'u1', username:'u1', role:'user', status:'active', passwordHash:'x', createdAt:new Date().toISOString() });
  const ctx = { at:Date.now(), mails:[], errors:[], failing:false, n:0 };
  ctx.make = () => createBalanceAlerts({
    mailer:{ configured:true, send:async mail => { if (ctx.failing) throw new Error('smtp down'); ctx.mails.push(mail); } },
    billingUrl:() => 'https://api.example.test/billing',
    reportError:error => ctx.errors.push(error),
    clock:() => ctx.at,
    createCode:() => '123456',
  });
  ctx.alerts = ctx.make();
  ctx.topUp = async credits => adjustCredits('u1', credits * M, { actorUserId:'u1', idempotencyKey:`t${++ctx.n}`, reasonCode:'manual' });
  ctx.charge = async credits => { const id = `g${++ctx.n}`; await chargeGenerationMicro('u1', id, credits * M); return id; };
  ctx.scan = async minutes => { ctx.at += (minutes || 0) * MINUTE; ctx.mails.length = 0; await ctx.alerts.scan(); return ctx.mails.length; };
  ctx.enable = async (threshold = 100) => {
    await ctx.alerts.sendCode('u1', 'me@example.com');
    return ctx.alerts.save('u1', { enabled:true, threshold, email:'me@example.com', code:'123456' });
  };
  return ctx;
}

test('one mail per drop, again after a top-up, and never again after a restart', async t => {
  const ctx = await setup(t);
  await ctx.topUp(150);
  await ctx.enable();
  assert.equal(await ctx.scan(), 0);
  await ctx.charge(60);
  assert.equal(await ctx.scan(1), 1);
  assert.equal(ctx.mails[0].to, 'me@example.com');
  assert.match(ctx.mails[0].text, /当前可用：90 积分（约 ¥9\.00）/);
  assert.match(ctx.mails[0].html, /https:\/\/api\.example\.test\/billing/);
  ctx.alerts = ctx.make();
  assert.equal(await ctx.scan(60 * 24 * 3), 0, 'a balance that stays low is not reported again');
  // The ledger stamps real time, so bring the alert time back in line with it.
  sql("UPDATE balance_alerts SET notified_at = '2020-01-01T00:00:00.000Z'").run({});
  await ctx.topUp(50);
  await ctx.charge(100);
  assert.equal(await ctx.scan(1), 1, 'a top-up spent between two scans still counts');
});

test('a low balance is reported right after enabling; refunds rearm only after a day', async t => {
  const ctx = await setup(t);
  await ctx.topUp(110);
  const job = await ctx.charge(50);
  await ctx.enable();
  assert.equal(await ctx.scan(1), 1);
  await refundGenerationMicro('u1', job, 50 * M);
  assert.equal(walletOf('u1').available, 110);
  assert.equal(await ctx.scan(1), 0);
  await ctx.charge(50);
  assert.equal(await ctx.scan(60), 0, 'failed generations near the line do not repeat the mail');
  await ctx.topUp(-1);
  assert.equal(await ctx.scan(60 * 25), 0, 'still low, nothing recovered');
  sql('UPDATE users SET credit_balance_micro = :b WHERE id = :id').run({ b:120 * M, id:'u1' });
  assert.equal(await ctx.scan(1), 0);
  await ctx.charge(50);
  assert.equal(await ctx.scan(1), 1);
});

test('failed mail is retried three times, reported once, then retried slowly', async t => {
  const ctx = await setup(t);
  await ctx.enable();
  ctx.failing = true;
  for (const minutes of [0, 1, 5]) { await ctx.scan(minutes); assert.equal(ctx.errors.length, 0); }
  await ctx.scan(15);
  assert.equal(ctx.errors.length, 1);
  ctx.failing = false;
  assert.equal(await ctx.scan(60), 0);
  assert.equal(await ctx.scan(300), 1);
});

test('a new address needs its code; a confirmed one does not', async t => {
  const ctx = await setup(t);
  const save = input => () => ctx.alerts.save('u1', { enabled:true, threshold:100, email:'me@example.com', ...input });
  assert.throws(save({ code:'123456' }), /已失效/);
  await ctx.alerts.sendCode('u1', 'Me@Example.com');
  assert.throws(save({ email:'other@example.com', code:'123456' }), /已失效/);
  assert.throws(save({ code:'000000' }), /不正确/);
  assert.equal(save({ code:'123456' })().enabled, true);
  assert.equal(save({ threshold:200 })().threshold, 200);
  assert.equal(ctx.alerts.save('u1', { enabled:false }).enabled, false);
  assert.equal(await ctx.scan(1), 0);
  assert.equal(save({})().enabled, true, 'turning it back on keeps the address');
  for (const threshold of [0, -1, 'x', null, 1e9]) assert.throws(save({ threshold }), /提醒值/);

  await ctx.alerts.sendCode('u1', 'new@example.com');
  for (let i = 0; i < 4; i += 1) assert.throws(save({ email:'new@example.com', code:'000000' }), /不正确/);
  assert.throws(save({ email:'new@example.com', code:'000000' }), /次数过多/);
  assert.throws(save({ email:'new@example.com', code:'123456' }), /已失效/);
  await ctx.alerts.sendCode('u1', 'new@example.com');
  ctx.at += 10 * MINUTE;
  assert.throws(save({ email:'new@example.com', code:'123456' }), /已失效/);
});

test('addresses and mailbox settings', async () => {
  assert.equal(normalizeEmail(' A.b+c@QQ.com '), 'a.b+c@qq.com');
  for (const bad of ['', 'a@b', 'a@b.com,c@d.com', 'a@b.com\nBcc: c@d.com', '<a@b.com>', 'a..b@c.com', 'a b@c.com']) assert.equal(normalizeEmail(bad), '', bad);
  assert.equal(mailConfigFromEnv({ MAIL_SMTP_USER:'a@b.com' }).configured, false);
  let options; let sent;
  const mailer = createMailer({ config:mailConfigFromEnv({ MAIL_SMTP_USER:'a@b.com', MAIL_SMTP_PASSWORD:'p.' }), createTransport:value => { options = value; return { sendMail:async mail => { sent = mail; } }; } });
  await mailer.send({ to:'c@d.com', subject:'s', text:'t', html:'h' });
  assert.deepEqual([options.host, options.port, options.secure, options.auth.pass], ['smtp.qiye.aliyun.com', 465, true, 'p.']);
  assert.equal(sent.from.address, 'a@b.com');
});

test('top-up page loads the alert module with matching cache keys', () => {
  const read = file => readFileSync(new URL(`../api-site/${file}`, import.meta.url), 'utf8');
  assert.ok(read('index.html').includes('/js/app.js?v=41'));
  assert.ok(read('js/app.js').includes("./balance-alert.js?v=1"));
  assert.ok(read('js/app.js').includes("./docs-view.js?v=16"));
  assert.ok(read('js/docs-view.js').includes("./docs-guides.js?v=15"));
});
