import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { supportContactError } from '../public/features/support/controller.js';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('the feedback form asks for a contact, recommends email and names the reply time', async () => {
  const html = await read('public/index.html');
  const dialog = html.slice(html.indexOf('<dialog id="supportLogDialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="supportLogDialog"')));
  assert.match(dialog, /<form id="supportLogForm" class="form-dialog-card" novalidate>/);
  assert.match(dialog, /<input id="supportLogContact"[^>]*required/);
  assert.match(dialog, /建议填写邮箱/);
  assert.match(dialog, /24 小时内处理并联系你/);
  assert.match(dialog, /微信搜索 aigcog/);
});

test('a contact is required and an email must be well formed', () => {
  assert.equal(supportContactError(''), '请填写联系方式，建议填写邮箱');
  assert.equal(supportContactError('   '), '请填写联系方式，建议填写邮箱');
  assert.equal(supportContactError('name@'), '邮箱格式不正确，请检查后重试');
  assert.equal(supportContactError('a@b'), '邮箱格式不正确，请检查后重试');
  assert.equal(supportContactError('ab'), '联系方式长度为 3–100 个字符');
  assert.equal(supportContactError('x'.repeat(101)), '联系方式长度为 3–100 个字符');
  assert.equal(supportContactError('name@example.com'), '');
  assert.equal(supportContactError('13800138000'), '');
  assert.equal(supportContactError('wechat_id'), '');
});

test('the contact is sent with the logs, stored and shown to the team', async () => {
  const controller = await read('public/features/support/controller.js');
  assert.match(controller, /query\.set\('contact', contact\)/);
  assert.match(controller, /24 小时内处理，并通过你留下的联系方式联系你/);
  const route = await read('server/routes/files.mjs');
  assert.match(route, /url\.searchParams\.get\('contact'\)[^\n]*\.slice\(0, 100\)/);
  assert.match(route, /details:\{ objectKey, size:bundle\.length, note, contact,/);
  assert.match(await read('lib/admin-api.mjs'), /contact: details\.contact \|\| ''/);
  const admin = await read('public/guguadmin.js');
  assert.match(admin, /'用户', '联系方式', '版本 \/ 平台'/);
  assert.match(await read('public/app.js'), /\.\/features\/support\/controller\.js\?v=3'/);
});
