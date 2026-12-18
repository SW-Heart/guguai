import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { downloadMacUpdate, installMacUpdate } from '../desktop/mac-update.mjs';

const require = createRequire(import.meta.url);

async function macFixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gugu-native-update-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const native = new EventEmitter();
  let proxy;
  let checks = 0;
  let restarts = 0;
  native.setFeedURL = options => { proxy = options; };
  native.checkForUpdates = () => { checks++; };
  native.quitAndInstall = () => { restarts++; native.emit('before-quit-for-update'); };

  // Run the installed updater under Node with a fake Electron host. No app is launched.
  const electron = require.resolve('electron');
  const original = require.cache[electron];
  require.cache[electron] = { exports: { autoUpdater: native } };
  t.after(() => {
    if (original) require.cache[electron] = original;
    else delete require.cache[electron];
  });
  const { MacUpdater } = require('electron-updater');
  const feed = 'https://updates.test/releases/';
  const app = { version: '1.0.0', isPackaged: true, baseCachePath: dir, appUpdateConfigPath: path.join(dir, 'app-update.yml') };
  await writeFile(app.appUpdateConfigPath, 'updaterCacheDirName: test-updater\n');
  const updater = new MacUpdater({ provider: 'generic', url: feed, useMultipleRangeRequest: false }, app);
  t.after(() => updater.closeServerIfExists());
  updater.logger = null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.disableDifferentialDownload = false;
  const bytes = Buffer.from('test update');
  const meta = { size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };
  const info = { version: '1.0.1', files: [{ ...meta, url: 'client.dmg' }, { ...meta, url: 'client-1.0.1.zip' }] };
  updater.getUpdateInfoAndProvider = async () => ({ info, provider: await updater.clientPromise });
  let fullDownloads = 0;
  updater.httpExecutor = {
    async download(url, file, options) {
      fullDownloads++;
      assert.equal(url.href, feed + 'client-1.0.1.zip');
      assert.equal(options.sha512, meta.sha512);
      await writeFile(file, bytes);
    },
  };

  return {
    dir, feed, bytes, updater, native,
    get checks() { return checks; },
    get restarts() { return restarts; },
    get proxy() { return proxy; },
    get fullDownloads() { return fullDownloads; },
  };
}

test('real MacUpdater downloads a ZIP, waits for confirmation, then hands it to Electron once', async t => {
  const fixture = await macFixture(t);
  const { updater, native, feed, bytes, dir } = fixture;
  const result = await updater.checkForUpdates();
  assert.equal(result.isUpdateAvailable, true);
  assert.equal(result.downloadPromise, null);
  const file = await downloadMacUpdate(updater, result, feed);
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readFile(path.join(dir, 'test-updater', 'update.zip')), bytes);
  assert.equal(fixture.checks, 0);
  assert.equal(fixture.restarts, 0);

  const first = installMacUpdate(updater, native);
  native.emit('error', new Error('native validation failed'));
  await assert.rejects(first, /重新检查/);
  assert.equal(fixture.restarts, 0);
  const retry = installMacUpdate(updater, native);
  assert.equal(fixture.checks, 2);
  assert.equal(fixture.restarts, 0);
  const response = await fetch(fixture.proxy.url, { headers: fixture.proxy.headers });
  const update = await response.json();
  const payload = await fetch(update.url);
  assert.deepEqual(Buffer.from(await payload.arrayBuffer()), bytes);
  native.emit('update-downloaded');
  assert.equal(await retry, true);
  assert.equal(fixture.restarts, 1);
});

test('failed or timed-out native handoffs cannot trigger a later restart', async () => {
  for (const mode of ['throw', 'unavailable', 'timeout', 'quit-error']) {
    const native = new EventEmitter();
    let attempts = 0;
    const updater = { quitAndInstall() { attempts++; throw Error('native quit failed'); } };
    native.checkForUpdates = () => {
      if (mode === 'throw') throw Error('unavailable');
      if (mode === 'unavailable') native.emit('update-not-available');
      if (mode === 'quit-error') native.emit('update-downloaded');
    };
    await assert.rejects(installMacUpdate(updater, native, 20), /重新检查/);
    assert.deepEqual(native.eventNames(), []);
    native.emit('update-downloaded');
    assert.equal(attempts, mode === 'quit-error' ? 1 : 0);
  }
});

for (const fallback of [false, true]) {
  test(fallback ? 'missing blockmap falls back to a full ZIP' : 'only changed bytes are downloaded with a cached ZIP', async t => {
    const fixture = await macFixture(t);
    const { updater, bytes, feed } = fixture;
    const helper = await updater.getOrCreateDownloadHelper();
    await mkdir(helper.cacheDir, { recursive: true });
    await writeFile(path.join(helper.cacheDir, 'update.zip'), 'test before');
    const ranges = [];
    const maps = [];
    updater.httpExecutor.downloadToBuffer = async url => {
      maps.push(url.href);
      if (fallback) throw Error('missing map');
      const old = url.href.includes('1.0.0');
      const file = { name: 'file', offset: 0, sizes: [5, 6], checksums: ['common', old ? 'before' : 'after'] };
      return gzipSync(JSON.stringify({ version: '2', files: [file] }));
    };
    updater.httpExecutor.createRequest = (options, respond) => {
      ranges.push(options.headers.range);
      const request = new EventEmitter();
      request.end = () => respond(Object.assign(Readable.from([bytes.subarray(5)]), { statusCode: 206 }));
      return request;
    };
    updater.httpExecutor.addErrorAndTimeoutHandlers = () => {};
    const result = await updater.checkForUpdates();
    const file = await downloadMacUpdate(updater, result, feed);
    assert.deepEqual(await readFile(file), bytes);
    assert.equal(fixture.fullDownloads, fallback ? 1 : 0);
    assert.deepEqual(ranges, fallback ? [] : ['bytes=5-10']);
    assert.equal(maps[0], feed + 'client-1.0.1.zip.blockmap');
    if (!fallback) assert.equal(maps[1], feed + 'client-1.0.0.zip.blockmap');
    assert.equal(fixture.checks, 0);
    assert.equal(fixture.restarts, 0);
  });
}
