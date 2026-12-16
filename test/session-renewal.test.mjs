import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests } from '../lib/db.mjs';
import { createSessionRecord, insertUser, userForSession } from '../lib/store.mjs';
import { __test } from '../server.mjs';

const day = 24 * 60 * 60 * 1000;
const createdAt = new Date().toISOString();
const response = () => { const headers = {}; return { headersSent:false, headers, getHeader:name => headers[name], setHeader:(name, value) => { headers[name] = value; } }; };
const request = token => ({ headers:{ cookie:`studio_session=${token}` } });
const login = (token, expiresInMs, scope = 'user') => createSessionRecord({ tokenHash:__test.tokenHash(token), userId:'session-user', scope, expiresAt:new Date(Date.now() + expiresInMs).toISOString(), createdAt });
const expiresAt = token => Date.parse(userForSession(__test.tokenHash(token), new Date().toISOString()).sessionExpiresAt);

beforeEach(() => {
  resetForTests();
  openDatabase({ file:':memory:' });
  insertUser({ id:'session-user', username:'session_user', role:'user', status:'active', passwordHash:'test', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt, updatedAt:createdAt });
});
afterEach(() => closeDatabase({ checkpoint:false }));

test('a login in use is extended to a full term along with its cookie', () => {
  login('aging-token', 60 * 1000);
  const res = response();
  assert.equal(__test.currentUser(request('aging-token'), res).id, 'session-user');
  assert.ok(expiresAt('aging-token') > Date.now() + __test.sessionMaxAge * 1000 - 60 * 1000);
  assert.match(res.headers['Set-Cookie'], new RegExp(`^studio_session=aging-token;.*Max-Age=${__test.sessionMaxAge}`));
});

test('renewal happens at most once a day and never revives or touches other logins', () => {
  login('fresh-token', __test.sessionMaxAge * 1000 - day / 2);
  const before = expiresAt('fresh-token');
  const res = response();
  __test.currentUser(request('fresh-token'), res);
  assert.equal(expiresAt('fresh-token'), before);
  assert.equal(res.headers['Set-Cookie'], undefined);

  login('expired-token', -1000);
  assert.equal(__test.currentUser(request('expired-token'), response()), null);

  login('quiet-token', 60 * 1000);
  const quietBefore = expiresAt('quiet-token');
  __test.currentUser(request('quiet-token'));
  assert.equal(expiresAt('quiet-token'), quietBefore);
});
