import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPublicUrl } from '../lib/remote-media.mjs';
import { createAuthRouteHandler } from '../server/routes/auth.mjs';

const fakeLookup = table => (host, options, callback) => {
  if (!(host in table)) return callback(Object.assign(new Error('ENOTFOUND'), { code:'ENOTFOUND' }));
  callback(null, table[host].map(address => ({ address, family:address.includes(':') ? 6 : 4 })));
};

test('reference links must point at the public internet', async () => {
  const lookup = fakeLookup({ 'cdn.example.com':['93.184.216.34'], 'rebind.example.com':['93.184.216.34', '169.254.169.254'], 'v6.example.com':['::1'] });
  assert.equal((await assertPublicUrl('https://cdn.example.com/a.png', { lookup })).hostname, 'cdn.example.com');
  assert.ok(await assertPublicUrl('https://93.184.216.34/a.png', { lookup }));
  for (const url of [
    'https://127.0.0.1/x.png', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x.png', 'https://[::ffff:127.0.0.1]/x.png',
    'https://10.1.2.3/x.png', 'https://192.168.1.1/x.png', 'https://localhost/x.png', 'https://api.localhost/x.png',
    'https://metadata.google.internal/x', 'https://intranet/x.png', 'https://rebind.example.com/x.png', 'https://v6.example.com/x.png',
  ]) await assert.rejects(assertPublicUrl(url, { lookup }), /公开可访问/, url);
  await assert.rejects(assertPublicUrl('https://missing.example.com/x.png', { lookup }), /无法解析/);
});

test('password sign-up is closed unless explicitly enabled', async () => {
  const sent = [];
  const deps = { sendJson:(res, status, body) => sent.push([status, body]), bodyJson:async () => ({ username:'si_tester_1', password:'password1234' }), registerUser:() => { throw new Error('must not register'); } };
  const closed = createAuthRouteHandler(deps);
  assert.equal(await closed({ method:'POST' }, {}, new URL('http://x/api/auth/register')), true);
  assert.deepEqual(sent.pop(), [403, { error:'请使用手机号验证码注册' }]);
});

test('a cancel that lands while references are checked stops the deferred task from starting', async () => {
  const { createGenerationRouteHandler } = await import('../server/routes/generations.mjs');
  const tasks = new Map([['gen-race', { id:'gen-race', type:'image', requestId:'req-race', status:'queued', awaitingReferences:true, creditStatus:'charged', expectedReferenceCounts:{ image:1, video:0, audio:0 }, referenceLimits:{} }]]);
  const clone = value => value && JSON.parse(JSON.stringify(value));
  const jobs = [];
  const sent = [];
  let route;
  const bodies = { complete:{ taskIds:['gen-race'], referenceAssetIds:['asset-1'] }, cancel:{ taskIds:['gen-race'] } };
  route = createGenerationRouteHandler({
    bodyJson:async req => req.body,
    sendJson:(_res, status, body) => sent.push({ status, body }),
    requireUser:() => ({ id:'user-1' }),
    requireDesktopWorkspaceScope:() => ({ deviceId:'d', workspaceId:'w' }),
    findGeneration:(_userId, id) => clone(tasks.get(id)),
    saveGeneration:(_userId, task) => tasks.set(task.id, clone(task)),
    safeId:value => String(value || '').replace(/[^\w-]/g, ''),
    // The user cancels while the references are still being checked.
    validateReferenceAssets:async ids => { await route({ method:'POST', body:bodies.cancel }, {}, new URL('http://x/api/generations/references/cancel')); return ids; },
    referenceAssetCounts:() => ({ image:1, video:0, audio:0 }),
    normalizeQuoteReferenceCounts:counts => counts,
    enqueueGenerationJob:job => jobs.push(job),
    failGeneration:async (_userId, task) => { task.status = 'failed'; task.creditStatus = 'refunded'; },
    publicGeneration:task => ({ id:task.id, status:task.status }),
    walletOf:() => ({ balance:0 }),
    now:() => '2026-12-11T00:00:00.000Z',
  });
  await route({ method:'POST', body:bodies.complete }, {}, new URL('http://x/api/generations/references/complete'));
  assert.equal(jobs.length, 0);
  assert.equal(tasks.get('gen-race').status, 'failed');
  assert.equal(tasks.get('gen-race').creditStatus, 'refunded');
  assert.equal(sent.at(-1).status, 409);
});

test('the SMS send route reports captcha failures, blocks and sends to the alert monitor', async () => {
  const events = [];
  const smsAlerts = { recordSent:ip => events.push(['sent', ip]), recordBlocked:(reason, ip) => events.push(['blocked', reason, ip]), recordCaptchaFailure:ip => events.push(['captcha', ip]) };
  let captchaOk = false, blockedReason = '';
  const route = createAuthRouteHandler({
    bodyJson:async () => ({ phone:'13800138000', captchaId:'c', captchaCode:'x' }),
    sendJson:() => {},
    clientIp:() => '198.51.100.9',
    normalizePhoneNumber:value => value,
    captchaStore:{ verify:() => ({ ok:captchaOk }) },
    smsConfig:{ configured:true, intervalSeconds:60, validTimeSeconds:300 },
    smsSendLimiter:{ check:() => (blockedReason ? { remainingMs:1000, reason:blockedReason } : { remainingMs:0, reason:'' }), record:() => {} },
    sendSmsVerifyCode:async () => {},
    smsAlerts,
  });
  const send = () => route({ method:'POST' }, {}, new URL('http://x/api/auth/sms/send'));
  await send();
  captchaOk = true; blockedReason = 'global';
  await send();
  blockedReason = '';
  await send();
  assert.deepEqual(events, [['captcha', '198.51.100.9'], ['blocked', 'global', '198.51.100.9'], ['sent', '198.51.100.9']]);
});

test('a new SMS account triggers one sign-up notification; an existing or concurrently created account does not', async () => {
  const notified = [];
  const accounts = new Map();
  let nextId = 0;
  const route = createAuthRouteHandler({
    bodyJson:async () => ({ phone:'13800138000', code:'123456' }),
    sendJson:() => {},
    clientIp:() => '198.51.100.20',
    normalizePhoneNumber:value => value,
    smsConfig:{ configured:true },
    smsVerifyLimiter:{ isBlocked:() => false, reset:() => {}, recordFailure:() => {} },
    checkSmsVerifyCode:async () => ({ verified:true }),
    findUserByPhoneNumber:phone => accounts.get(phone) || null,
    createSmsUser:({ user }) => { if (!accounts.has(user.phoneNumber)) accounts.set(user.phoneNumber, user); return accounts.get(user.phoneNumber); },
    hashPassword:async () => 'hash',
    randomId:() => `user-${++nextId}`,
    randomSecret:() => 'secret',
    ensureUserDirs:async () => {},
    createSession:() => 'token',
    setSessionCookie:() => {},
    publicUser:user => user,
    now:() => '2026-12-11T00:00:00.000Z',
    signupSource:() => 'desktop',
    onUserCreated:event => notified.push(event),
  });
  const login = () => route({ method:'POST' }, {}, new URL('http://x/api/auth/sms/login'));
  await login();
  await login();
  assert.equal(notified.length, 1);
  assert.equal(notified[0].user.phoneNumber, '13800138000');
  assert.equal(notified[0].source, 'desktop');
  assert.equal(notified[0].ip, '198.51.100.20');

  // Lost a race: the repository hands back the account another request created.
  const raced = createAuthRouteHandler({ ...{
    bodyJson:async () => ({ phone:'13900139000', code:'123456' }), sendJson:() => {}, clientIp:() => 'x', normalizePhoneNumber:v => v,
    smsConfig:{ configured:true }, smsVerifyLimiter:{ isBlocked:() => false, reset:() => {}, recordFailure:() => {} },
    checkSmsVerifyCode:async () => ({ verified:true }), findUserByPhoneNumber:() => null,
    createSmsUser:() => ({ id:'someone-else', phoneNumber:'13900139000', status:'active' }),
    hashPassword:async () => 'h', randomId:() => 'mine', randomSecret:() => 's', ensureUserDirs:async () => {},
    createSession:() => 't', setSessionCookie:() => {}, publicUser:u => u, now:() => 'n',
  }, onUserCreated:event => notified.push(event) });
  await raced({ method:'POST' }, {}, new URL('http://x/api/auth/sms/login'));
  assert.equal(notified.length, 1);
});
