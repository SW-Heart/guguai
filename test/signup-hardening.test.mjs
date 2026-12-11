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
