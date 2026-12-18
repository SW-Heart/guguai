import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { downloadMacUpdate } from '../desktop/mac-update.mjs';

const feed = 'https://updates.test/releases';
const bytes = Buffer.from('update bytes');
const zip = { url: 'GuGu-AI-0.9.0-mac-arm64.zip', size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };
const dmg = { ...zip, url: 'GuGu-AI-0.9.0-mac-arm64.dmg' };
const info = { updateInfo: { files: [dmg, zip] } };

test('macOS rejects missing, untrusted or incomplete ZIP metadata before downloading', async () => {
  const updater = new EventEmitter();
  updater.downloadUpdate = assert.fail;
  for (const files of [
    [dmg], [zip, zip], [{ ...zip, sha512: '' }], [{ ...zip, size: 0 }],
    [{ ...zip, url: 'https://other.test/update.zip' }],
    [{ ...zip, url: 'https://user@updates.test/update.zip' }],
    [{ ...zip, url: 'http://updates.test/update.zip' }],
  ]) {
    await assert.rejects(downloadMacUpdate(updater, { updateInfo: { files } }, feed), /更新文件/);
  }
  await assert.rejects(downloadMacUpdate(updater, info, 'http://updates.test'), /地址无效/);
});

test('macOS verifies the actual ZIP including same-session cache hits and removes corrupted copies', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gugu-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, zip.url);
  const updater = new EventEmitter();
  updater.downloadUpdate = async () => [target];
  for (const payload of [bytes.subarray(0, 5), Buffer.alloc(bytes.length), Buffer.concat([bytes, bytes])]) {
    await writeFile(target, payload);
    await assert.rejects(downloadMacUpdate(updater, info, feed), /校验失败/);
    await assert.rejects(access(target), { code: 'ENOENT' });
  }
  await writeFile(target, bytes);
  assert.equal(await downloadMacUpdate(updater, info, feed), target);
  assert.equal(updater.listenerCount('download-progress'), 0);
});

test('stalled macOS transfers are cancelled and release their progress listeners', async t => {
  const updater = new EventEmitter();
  const token = new EventEmitter();
  token.cancel = () => token.emit('cancel');
  updater.downloadUpdate = cancellation => new Promise((resolve, reject) => {
    cancellation.once('cancel', () => reject(new Error('cancelled')));
  });
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  await assert.rejects(downloadMacUpdate(updater, { ...info, cancellationToken: token }, feed, 20), /cancelled/);
  assert.equal(updater.listenerCount('download-progress'), 0);
});
