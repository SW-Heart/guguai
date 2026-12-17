import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { notarize } from '@electron/notarize';
import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap.js';
import { dump, load } from 'js-yaml';

// electron-builder staples the app before packaging, but only signs the disk image.
export async function finalizeDmg(dir, version, staple) {
  const manifest = path.join(dir, 'latest-mac.yml');
  const feed = load(await readFile(manifest, 'utf8'));
  const name = `GuGu-AI-${version}-mac-arm64.dmg`;
  const entry = feed.files?.find(file => file.url === name);
  if (feed.version !== version || !entry) throw new Error(`Missing ${name} in current latest-mac.yml`);

  const dmg = path.resolve(dir, name);
  await staple(dmg);
  // Stapling changes the DMG bytes after electron-builder generated its update metadata.
  const { size, sha512 } = await buildBlockMap(dmg, 'gzip', dmg + '.blockmap');
  Object.assign(entry, { size, sha512 });
  if (feed.path === name) feed.sha512 = sha512;
  await writeFile(manifest, dump(feed, { lineWidth: -1 }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  await finalizeDmg('release', version, appPath => notarize({
    appPath,
    appleId: process.env.APPLE_ID,
    appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
    teamId: process.env.APPLE_TEAM_ID,
  }));
}
