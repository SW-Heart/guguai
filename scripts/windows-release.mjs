import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { load } from 'js-yaml';

export function windowsInstaller(version) {
  return `GuGu-AI-${version}-win-x64.exe`;
}

async function installerDigest(dir, version) {
  const name = windowsInstaller(version);
  const feed = load(await readFile(path.join(dir, 'latest.yml'), 'utf8'));
  const entry = feed?.files?.find(file => file.url === name);
  if (feed?.version !== version || feed.path !== name || !entry || entry.sha512 !== feed.sha512) {
    throw new Error(`latest.yml 与 Windows 安装包 ${name} 不匹配`);
  }
  const sha256 = createHash('sha256');
  const sha512 = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(path.join(dir, name))) {
    sha256.update(chunk);
    sha512.update(chunk);
    size += chunk.length;
  }
  if (!size || size !== entry.size || sha512.digest('base64') !== entry.sha512) {
    throw new Error(`${name} 大小或 SHA-512 与 latest.yml 不一致`);
  }
  return sha256.digest('hex');
}

export async function verifyWindowsRelease(dir, version) {
  const name = windowsInstaller(version);
  const expected = await readFile(path.join(dir, name + '.sha256'), 'utf8');
  const actual = await installerDigest(dir, version);
  if (expected.trim() !== actual) throw new Error(`${name} SHA-256 与 Windows 构建产物不一致`);
  return actual;
}

export async function scanWindowsRelease(dir, version, runDefender) {
  const name = windowsInstaller(version);
  const unpacked = path.join(dir, 'win-unpacked');
  if (!(await stat(path.join(unpacked, 'GuGu AI.exe'))).isFile()) throw new Error('缺少 Windows 主程序');
  const before = await installerDigest(dir, version);
  for (const target of [path.join(dir, name), unpacked]) {
    // Custom report-only scans include archives and ignore runner path exclusions.
    const output = await runDefender(['-Scan', '-ScanType', '3', '-File', target, '-DisableRemediation']);
    if (/\b(?:skipped|excluded|threat)\b|cannot be scanned|not performed|found [1-9]\d* threats?/i.test(output)
        || !/\bScan starting\b[\s\S]*\bScan finished\b/i.test(output)) {
      throw new Error(`Defender 未确认扫描通过：${target}，请检查扫描日志`);
    }
  }
  const after = await installerDigest(dir, version);
  if (before !== after) throw new Error('扫描期间 Windows 安装包已改变');
  await writeFile(path.join(dir, name + '.sha256'), after + '\n', 'utf8');
  return after;
}
