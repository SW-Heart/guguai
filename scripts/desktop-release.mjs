import OSS from 'ali-oss';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyWindowsRelease, windowsInstaller } from './windows-release.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
try { process.loadEnvFile(path.join(root, '.env.desktop-release')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const releaseDir = path.join(root, 'release');
const packagePath = path.join(root, 'package.json');
const originalPackageJson = await fs.readFile(packagePath, 'utf8');
const packageJson = JSON.parse(originalPackageJson);
const args = process.argv.slice(2);
const publish = args.includes('--publish');
const skipBuild = args.includes('--skip-build');
const mandatory = args.includes('--mandatory') || ['1', 'true', 'yes'].includes(String(process.env.DESKTOP_UPDATE_MANDATORY || '').trim().toLowerCase());
const builderTargets = args.filter(value => ['--mac', '--win', '--linux', '--all', '--x64', '--arm64', '--ia32', '--universal'].includes(value));
const valueArg = name => args.find(value => value.startsWith(`${name}=`))?.slice(name.length + 1) || '';
const version = packageJson.version;
const windowsName = windowsInstaller(version);
const checksumName = windowsName + '.sha256';
const updatePrefix = String(valueArg('--prefix') || process.env.DESKTOP_UPDATE_OSS_PREFIX || 'model-studio/desktop-updates').replace(/^\/+|\/+$/g, '');
const publicUrl = String(valueArg('--base-url') || process.env.DESKTOP_UPDATE_PUBLIC_URL || process.env.GUGU_UPDATE_URL || '').trim().replace(/\/$/, '');
const apiBase = String(valueArg('--api-base') || process.env.DESKTOP_API_BASE || process.env.GUGU_API_BASE || packageJson.guguApiBase || '').trim().replace(/\/$/, '');
const mimeTypes = {
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.zip': 'application/zip',
  '.dmg': 'application/x-apple-diskimage',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.sha256': 'text/plain; charset=utf-8',
  '.nsis.7z': 'application/x-7z-compressed',
  '.7z': 'application/x-7z-compressed',
  '.blockmap': 'application/octet-stream',
  '.AppImage': 'application/octet-stream',
};

function usage() {
  console.log(`GuGu AI 桌面发布工具（当前版本 ${version}）

用法：
  DESKTOP_API_BASE=https://api.example.com DESKTOP_UPDATE_PUBLIC_URL=https://download.example.com/gugu-ai npm run desktop:release
                                                   构建并列出待发布文件
  DESKTOP_API_BASE=https://api.example.com DESKTOP_UPDATE_PUBLIC_URL=https://download.example.com/gugu-ai npm run desktop:release -- --publish
                                                   构建并上传到 OSS
  npm run desktop:release -- --publish --skip-build 已有 release/ 文件时直接上传
  npm run desktop:release -- --mandatory --publish 发布需要强制安装的破坏性更新

发布时还会在同一 OSS 目录同步官网安装包与 Windows 校验文件：
  latest-windows.exe、latest-mac.dmg、latest-windows.exe.sha256

可选参数：
  --mandatory      将 latest*.yml 标记为必须更新，隐藏“稍后提醒”
  --prefix=...    OSS 更新目录，默认 model-studio/desktop-updates
  --base-url=...  用户端 GUGU_UPDATE_URL 对应的公开地址
  --api-base=...   用户端线上创作服务 API 地址（生产包必填）
  --mac/--win/--linux  指定构建平台，可组合使用
  --x64/--arm64        指定目标架构
`);
}

if (args.includes('--help') || args.includes('-h')) {
  usage();
  process.exit(0);
}

function run(command, commandArgs) {
  return new Promise((resolve, reject) => {
    // Windows exposes npm as a .cmd shim, which needs a shell when launched
    // through child_process.spawn. Without this, the GitHub Windows runner
    // fails immediately with spawn EINVAL before electron-builder starts.
    const child = spawn(command, commandArgs, {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} 退出码 ${code}`)));
  });
}

function isPublishable(name) {
  if (name === 'builder-debug.yml') return false;
  if (/\.exe(?:\.blockmap|\.sha256)?$/i.test(name)) {
    return [windowsName, windowsName + '.blockmap', checksumName].includes(name);
  }
  if (name.endsWith('.blockmap')) return name.includes(version);
  if (/^latest(?:-(?:mac|linux|win))?\.yml$/i.test(name)) return true;
  return name.includes(version) && /\.(dmg|zip|7z|AppImage|deb|rpm)$/i.test(name);
}

function contentType(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.nsis.7z')) return mimeTypes['.nsis.7z'];
  return mimeTypes[path.extname(name)] || 'application/octet-stream';
}

async function uploadBody(sourceName) {
  if (!mandatory || !/^latest(?:-(?:mac|linux|win))?\.yml$/i.test(sourceName)) return path.join(releaseDir, sourceName);
  const source = await fs.readFile(path.join(releaseDir, sourceName), 'utf8');
  const marked = source.replace(/^mandatory:\s*.*$/m, 'mandatory: true');
  return /^mandatory:/m.test(source) ? Buffer.from(marked) : Buffer.from(`mandatory: true\n${source}`);
}

function validateUrl(value, label) {
  if (!value) return;
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`${label}必须是完整的 http:// 或 https:// 地址`); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error(`${label}必须是完整的 http:// 或 https:// 地址`);
}

validateUrl(publicUrl, 'DESKTOP_UPDATE_PUBLIC_URL');
validateUrl(apiBase, 'DESKTOP_API_BASE');

if (!skipBuild) {
  if (publicUrl || apiBase) {
    const buildPackage = {
      ...packageJson,
      ...(publicUrl ? { guguUpdateUrl: publicUrl } : {}),
      ...(apiBase ? { guguApiBase: apiBase } : {}),
    };
    await fs.writeFile(packagePath, `${JSON.stringify(buildPackage, null, 2)}\n`);
  }
  try {
    const distArgs = ['run', 'desktop:dist'];
    if (builderTargets.length) distArgs.push('--', ...builderTargets);
    await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', distArgs);
  } finally {
    if (publicUrl || apiBase) await fs.writeFile(packagePath, originalPackageJson);
  }
}

const files = (await fs.readdir(releaseDir)).filter(isPublishable).sort();
if (!files.length) throw new Error(`release/ 中没有找到版本 ${version} 的桌面发布文件`);
const feedFiles = files.filter(name => /^latest(?:-(?:mac|linux|win))?\.yml$/i.test(name));
if (!feedFiles.length) throw new Error('发布清单缺少 latest-*.yml，客户端无法检查更新');
const differentialPackages = files.filter(name => name.includes(version) && /\.(zip|7z|AppImage)$/i.test(name));
const missingBlockmaps = differentialPackages.filter(name => !files.includes(`${name}.blockmap`));
if (missingBlockmaps.length) throw new Error(`发布清单缺少增量更新 blockmap：${missingBlockmaps.join(', ')}`);
const stableAliases = [
  {
    sourceName: files.find(name => name.includes(version) && /-mac-arm64\.dmg$/i.test(name)),
    objectName: 'latest-mac.dmg',
  },
  {
    sourceName: files.find(name => name === windowsName),
    objectName: 'latest-windows.exe',
  },
  {
    sourceName: files.find(name => name === checksumName),
    objectName: 'latest-windows.exe.sha256',
  },
].filter(entry => entry.sourceName);
if (publish || (skipBuild && files.includes(checksumName))) {
  if (!files.includes(checksumName)) throw new Error(`缺少 ${checksumName}，请下载通过 Defender 扫描的完整 Windows Artifact`);
  console.log('Windows SHA-256 校验通过', await verifyWindowsRelease(releaseDir, version));
}
console.log(`\n版本 ${version} 待发布文件（${files.length} 个）：`);
files.forEach(file => console.log(`  - ${file}`));
console.log('\n官网稳定下载别名（发布时同步）：');
stableAliases.forEach(({ objectName, sourceName }) => console.log(`  - ${objectName} <- ${sourceName}`));

if (!publish) {
  console.log('\n当前为预览模式，没有上传。确认无误后追加 --publish。');
  process.exit(0);
}

const required = ['DESKTOP_UPDATE_OSS_ACCESS_KEY_ID', 'DESKTOP_UPDATE_OSS_ACCESS_KEY_SECRET', 'DESKTOP_UPDATE_OSS_ENDPOINT', 'DESKTOP_UPDATE_OSS_BUCKET'];
const missing = required.filter(name => !process.env[name]);
if (missing.length) throw new Error(`缺少桌面更新 OSS 配置：${missing.join(', ')}`);
if (!publicUrl) throw new Error('发布时必须提供 DESKTOP_UPDATE_PUBLIC_URL 或 GUGU_UPDATE_URL');
if (!apiBase) throw new Error('发布时必须提供 DESKTOP_API_BASE 或 GUGU_API_BASE');
if (stableAliases.length !== 3) {
  throw new Error('发布清单必须同时包含当前版本的 macOS arm64 DMG、Windows x64 EXE 和 SHA-256 校验文件');
}

const ossTimeout = Number(process.env.DESKTOP_UPDATE_OSS_TIMEOUT_MS || 600000);
const client = new OSS({
  accessKeyId: process.env.DESKTOP_UPDATE_OSS_ACCESS_KEY_ID,
  accessKeySecret: process.env.DESKTOP_UPDATE_OSS_ACCESS_KEY_SECRET,
  endpoint: process.env.DESKTOP_UPDATE_OSS_ENDPOINT,
  bucket: process.env.DESKTOP_UPDATE_OSS_BUCKET,
  secure: true,
  timeout: Number.isFinite(ossTimeout) && ossTimeout > 0 ? ossTimeout : 600000,
});

const uploadEntries = [
  ...files.map(name => ({ sourceName: name, objectName: name })),
  ...stableAliases,
];
for (const { objectName, sourceName } of uploadEntries) {
  const objectKey = `${updatePrefix}/${objectName}`;
  const cacheControl = /^latest(?:-|\.|$)/i.test(objectName) ? 'no-cache, max-age=0' : 'public, max-age=31536000, immutable';
  await client.put(objectKey, await uploadBody(sourceName), { headers: { 'Content-Type': contentType(objectName), 'Cache-Control': cacheControl } });
  console.log(`已上传 ${publicUrl}/${objectName}`);
}

console.log(`\n客户端 API 地址：${apiBase}`);
console.log(`客户端更新地址：${publicUrl}`);
