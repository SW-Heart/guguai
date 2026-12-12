import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { scanWindowsRelease, windowsInstaller } from './windows-release.mjs';
import pkg from '../package.json' with { type: 'json' };

if (process.platform !== 'win32') throw new Error('需要在 Windows 构建机运行 Defender 扫描');
const platform = path.join(process.env.ProgramData, 'Microsoft', 'Windows Defender', 'Platform');
const versions = existsSync(platform) ? readdirSync(platform) : [];
const defender = versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  .map(version => path.join(platform, version, 'MpCmdRun.exe'))
  .find(file => existsSync(file)) ?? path.join(process.env.ProgramFiles, 'Windows Defender', 'MpCmdRun.exe');
if (!existsSync(defender)) throw new Error('找不到 Microsoft Defender MpCmdRun.exe');

function runDefender(args) {
  console.log(defender, ...args);
  try {
    const output = execFileSync(defender, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    console.log(output);
    return output;
  } catch (error) {
    console.error(error.stdout);
    throw error;
  }
}

for (let attempt = 1; attempt <= 3; attempt++) {
  try {
    runDefender(['-SignatureUpdate', '-MMPC']);
    break;
  } catch (error) {
    if (attempt === 3) throw error;
    await delay(15000);
  }
}
const digest = await scanWindowsRelease(path.resolve('release'), pkg.version, runDefender);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `installer=${windowsInstaller(pkg.version)}\n`);
console.log(`Windows ${pkg.version} Defender 扫描通过，SHA-256 ${digest}`);
