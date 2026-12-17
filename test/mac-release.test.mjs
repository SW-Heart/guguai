import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { dump, load } from 'js-yaml';
import { finalizeDmg } from '../scripts/notarize-mac-dmg.mjs';

test('macOS uploads require Developer ID signatures and notarization', async () => {
  const config = load(await readFile(new URL('../desktop/electron-builder.yml', import.meta.url), 'utf8'));
  for (const option of ['forceCodeSigning', 'hardenedRuntime', 'notarize']) assert.equal(config.mac[option], true);
  assert.equal(config.dmg.sign, true);
  assert.notEqual(config.mac.identity, '-');
  const workflow = load(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  const { steps } = workflow.jobs['build-macos'];
  const build = steps.findIndex(step => step.run?.includes('desktop:release'));
  const verify = steps.findIndex(step => step.run?.includes('stapler validate'));
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(build >= 0 && build < verify && verify < upload);
  assert.match(steps[build].run, /--mac --arm64[\s\S]*notarize-mac-dmg/);
  assert.match(steps[verify].run, /ffmpeg-static\/ffmpeg/);
  assert.match(steps[verify].run, /codesign --verify --deep --strict/);
  assert.doesNotMatch(JSON.stringify(steps), /Signature=adhoc/);
  assert.match(steps[verify].run, /spctl --assess/);
  assert.ok(!steps[verify]['continue-on-error'] && !steps[upload].if);
});

test('DMG stapling refreshes the feed and blockmap without changing ZIP metadata', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gugu-dmg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const name = 'GuGu-AI-1.2.3-mac-arm64.dmg';
  const file = path.join(dir, name);
  const manifest = path.join(dir, 'latest-mac.yml');
  const zip = { url: name.replace('.dmg', '.zip'), sha512: 'zip', size: 42 };
  const feed = { version: '1.2.3', path: zip.url, sha512: zip.sha512, files: [zip, { url: name, size: 3, sha512: 'old' }] };
  await writeFile(manifest, dump(feed));
  await writeFile(file, 'dmg');
  await assert.rejects(finalizeDmg(dir, '1.2.4', assert.fail), /Missing/);
  await assert.rejects(finalizeDmg(dir, '1.2.3', async () => { throw Error('rejected'); }), /rejected/);
  assert.deepEqual(load(await readFile(manifest, 'utf8')), feed);
  await finalizeDmg(dir, '1.2.3', target => appendFile(target, '-ticket'));
  const sha512 = createHash('sha512').update('dmg-ticket').digest('base64');
  feed.files[1] = { url: name, size: 10, sha512 };
  assert.deepEqual(load(await readFile(manifest, 'utf8')), feed);
  const map = JSON.parse(gunzipSync(await readFile(file + '.blockmap')));
  assert.deepEqual(map.files[0].sizes, [10]);
});
