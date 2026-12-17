import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { load } from 'js-yaml';
import { scanWindowsRelease, verifyWindowsRelease, windowsInstaller } from '../scripts/windows-release.mjs';

const version = '0.8.7';
const name = windowsInstaller(version);
const clean = 'Scan starting...\r\nScan finished.\r\nScanning file found no threats.';
const hash = (algorithm, content, format) => createHash(algorithm).update(content).digest(format);

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'windows-release-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exe = path.join(dir, name);
  const unpacked = path.join(dir, 'win-unpacked');
  await mkdir(unpacked);
  await writeFile(path.join(unpacked, 'GuGu AI.exe'), 'test app');
  const setPackage = async content => {
    const sha512 = hash('sha512', content, 'base64');
    const files = [{ url: name, sha512, size: Buffer.byteLength(content) }];
    await writeFile(exe, content);
    await writeFile(path.join(dir, 'latest.yml'), JSON.stringify({ version, path: name, sha512, files }));
  };
  await setPackage('installer');
  return { dir, exe, unpacked, setPackage, checksum: exe + '.sha256' };
}

test('Defender checks installer and unpacked app before emitting the Windows checksum', async t => {
  const { dir, exe, unpacked, checksum } = await fixture(t);
  const commands = [];
  const expected = hash('sha256', 'installer', 'hex');
  const result = await scanWindowsRelease(dir, version, args => { commands.push(args); return clean; });
  assert.deepEqual(commands, [exe, unpacked].map(target => ['-Scan', '-ScanType', '3', '-File', target, '-DisableRemediation']));
  assert.equal(result, expected);
  assert.equal(await readFile(checksum, 'utf8'), expected + '\n');
  assert.equal(await verifyWindowsRelease(dir, version), expected);
});

test('a scan failure, skip, detection or missing completion blocks the checksum', async t => {
  const { dir, checksum } = await fixture(t);
  for (const output of ['', 'Scan starting...', clean + ' file was skipped', clean + ' excluded',
    clean + ' Threat: Test', 'Scan starting... Scan finished. Found 2 threats.']) {
    let count = 0;
    await assert.rejects(scanWindowsRelease(dir, version, () => ++count === 1 ? clean : output), /Defender/);
  }
  await assert.rejects(scanWindowsRelease(dir, version, () => { throw new Error('exit 2'); }), /exit 2/);
  await assert.rejects(readFile(checksum), { code: 'ENOENT' });
});

test('a changed package with a matching replacement feed still fails the scan', async t => {
  const { dir, setPackage, checksum } = await fixture(t);
  await assert.rejects(scanWindowsRelease(dir, version, async () => {
    await setPackage('different');
    return clean;
  }), /扫描期间/);
  await assert.rejects(readFile(checksum), { code: 'ENOENT' });
});

test('publish verification rejects missing or stale checksums, altered content and mixed versions', async t => {
  const { dir, exe, checksum, setPackage } = await fixture(t);
  await assert.rejects(verifyWindowsRelease(dir, version), { code: 'ENOENT' });
  await scanWindowsRelease(dir, version, () => clean);
  await writeFile(exe, 'tampered!');
  await assert.rejects(verifyWindowsRelease(dir, version), /SHA-512/);
  await setPackage('different');
  await assert.rejects(verifyWindowsRelease(dir, version), /SHA-256/);
  await writeFile(path.join(dir, 'latest.yml'), 'version: 0.8.6\n');
  await assert.rejects(verifyWindowsRelease(dir, version), /latest.yml/);
});

test('Windows CI requires scanning before artifact upload and includes checksums', async () => {
  const workflow = load(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  const steps = workflow.jobs['build-windows'].steps;
  const build = steps.findIndex(step => step.run?.includes('desktop:release'));
  const scan = steps.findIndex(step => step.run === 'node scripts/scan-windows-release.mjs');
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(build >= 0 && build < scan && scan < upload);
  assert.ok(!steps[scan]['continue-on-error'] && !steps[upload].if);
  assert.equal(steps[scan].id, 'defender');
  assert.deepEqual(steps[upload].with.path.trim().split('\n'), [
    'release/${{ steps.defender.outputs.installer }}',
    'release/${{ steps.defender.outputs.installer }}.sha256',
    'release/${{ steps.defender.outputs.installer }}.blockmap',
    'release/latest.yml',
  ]);
});

test('macOS package is ad-hoc signed as a whole bundle and verified in CI before upload', async () => {
  const builder = load(await readFile(new URL('../desktop/electron-builder.yml', import.meta.url), 'utf8'));
  assert.equal(builder.mac.identity, '-');
  assert.equal(builder.mac.hardenedRuntime, false);
  const workflow = load(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  const steps = workflow.jobs['build-macos'].steps;
  const build = steps.findIndex(step => step.run?.includes('desktop:release'));
  const verify = steps.findIndex(step => step.run?.includes('codesign --verify --deep --strict'));
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(build >= 0 && build < verify && verify < upload);
});
