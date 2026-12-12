import assert from 'node:assert/strict';
import test from 'node:test';
import { openWindowsUpdateInstaller } from '../desktop/windows-update.mjs';

test('opening the installer reports shell failures before the caller can quit', async () => {
  let finish;
  const opened = openWindowsUpdateInstaller('C:\\Temp\\update.exe', () => new Promise(resolve => { finish = resolve; }));
  finish('用户取消了操作');
  await assert.rejects(opened, /用户取消/);
  await assert.rejects(openWindowsUpdateInstaller('C:\\Temp\\update.exe', async () => { throw new Error('denied'); }), /denied/);
  assert.equal(await openWindowsUpdateInstaller('C:\\Temp\\update.exe', async () => ''), true);
});

test('Windows updates reject invalid paths before opening the installer', async () => {
  for (const target of ['relative.exe', 'C:\\Temp\\update.msi', 'C:\\Temp\\update.exe\nother.exe', 'C:\\Temp\\a\0b.exe']) {
    await assert.rejects(openWindowsUpdateInstaller(target, () => assert.fail('must not launch')), /路径无效/);
  }
});
