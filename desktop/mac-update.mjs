import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createDownloadDeadline } from './media-download.mjs';

// This feed ships one Apple Silicon ZIP and a DMG for first installs and older clients.
function macArchive(info, feedUrl) {
  const base = new URL(feedUrl);
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('更新地址无效');
  const archives = info.files.filter(file => {
    const url = new URL(file.url, base);
    if (url.origin !== base.origin || url.username || url.password || url.protocol !== 'https:') {
      throw new Error('更新文件地址无效');
    }
    return url.pathname.toLowerCase().endsWith('.zip');
  });
  const [zip] = archives;
  if (archives.length !== 1 || !Number.isSafeInteger(zip.size) || zip.size <= 0 ||
      !/^[A-Za-z0-9+/]{86}==$/.test(zip.sha512)) {
    throw new Error('更新文件信息不完整');
  }
  return zip;
}

export async function downloadMacUpdate(updater, { updateInfo, cancellationToken }, feedUrl, timeoutMs) {
  const zip = macArchive(updateInfo, feedUrl);
  const deadline = createDownloadDeadline({ timeoutMs });
  const cancel = () => cancellationToken.cancel();
  deadline.signal.addEventListener('abort', cancel, { once: true });
  updater.on('download-progress', deadline.touch);
  let file;
  try {
    // electron-updater handles differential transfer, fallback and the native loopback feed.
    [file] = await updater.downloadUpdate(cancellationToken);
  } finally {
    deadline.close();
    deadline.signal.removeEventListener('abort', cancel);
    updater.off('download-progress', deadline.touch);
  }
  if (!path.isAbsolute(file) || !file.toLowerCase().endsWith('.zip')) throw new Error('更新文件无效');
  // A same-session retry can reuse an existing path without checking its contents.
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if ((await stat(file)).size !== zip.size || hash.digest('base64') !== zip.sha512) {
    await unlink(file);
    throw new Error('更新文件校验失败');
  }
  return file;
}

// With autoInstallOnAppQuit disabled, the ZIP is still held by electron-updater.
// Stage it only on explicit confirmation. Wait for native verification first so
// failed attempts cannot leave a deferred quitAndInstall listener behind.
export function installMacUpdate(updater, nativeUpdater, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      nativeUpdater.off('error', fail);
      nativeUpdater.off('update-not-available', fail);
      nativeUpdater.off('update-downloaded', ready);
      nativeUpdater.off('before-quit-for-update', quitting);
    };
    const fail = error => {
      cleanup();
      reject(new Error('无法完成更新，请重新检查。若仍然失败，请从官网下载并安装新版。', { cause: error }));
    };
    const quitting = () => {
      cleanup();
      resolve(true);
    };
    const ready = () => {
      try { updater.quitAndInstall(); }
      catch (error) { fail(error); }
    };
    const timer = setTimeout(fail, timeoutMs);
    nativeUpdater.once('error', fail);
    nativeUpdater.once('update-not-available', fail);
    nativeUpdater.once('update-downloaded', ready);
    nativeUpdater.once('before-quit-for-update', quitting);
    try { nativeUpdater.checkForUpdates(); }
    catch (error) { fail(error); }
  });
}
