import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ffmpegPath from 'ffmpeg-static';
import { createReferenceImageFitter, slowReferenceDownloads } from '../services/reference-image-fit.mjs';
import { probeVideo } from '../services/agent-video-analysis.mjs';
import { seedreamModel } from '../lib/seedream.mjs';

const backend = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const MB = 1024 * 1024;

async function withPicture(filter, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'light-ref-'));
  try {
    const source = path.join(dir, 'source.png');
    execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', filter, '-frames:v', '1', '-y', source], { stdio:['ignore', 'ignore', 'inherit'] });
    await run(source, dir, (await fs.stat(source)).size);
  } finally { await fs.rm(dir, { recursive:true, force:true }); }
}
// Grain makes a drawn picture weigh about what a photo saved as PNG does.
const grainy = (strength, format = 'rgb24') => `testsrc2=s=2288x1824,format=rgb24,noise=alls=${strength}:allf=t,format=${format}`;

test('a photo saved as PNG gets much smaller and keeps its size in pixels, also with an unused alpha channel', async () => {
  for (const format of ['rgb24', 'rgba']) await withPicture(grainy(6, format), async (source, dir, size) => {
    assert.ok(size > 2 * MB, String(size));
    const light = await createReferenceImageFitter().lighten(source, MB, dir);
    assert.equal(light.mimeType, 'image/jpeg');
    assert.ok(light.size < size / 2, `${size} -> ${light.size}`);
    const { width, height } = await probeVideo(light.file);
    assert.deepEqual([width, height], [2288, 1824]);
  });
});

test('small pictures are sent as they are', async () => {
  await withPicture('color=c=red:s=800x600', async (source, dir, size) => {
    assert.deepEqual(await createReferenceImageFitter().lighten(source, MB, dir), { file:source, mimeType:null, size, resized:false });
  });
});

test('see-through pictures keep their transparency, also when a retry needs a smaller copy', async () => {
  await withPicture('testsrc2=s=1200x1600,format=rgb24,noise=alls=60:allf=t,format=rgba,pad=2400:1600:1200:0:color=black@0', async (source, dir, size) => {
    assert.ok(size > MB);
    const fitter = createReferenceImageFitter();
    assert.equal((await fitter.lighten(source, MB, dir)).resized, false);
    const retry = await fitter.lighten(source, MB, dir, { slowDownloads:1 });
    assert.equal(retry.mimeType, 'image/png');
    const pixel = execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', retry.file, '-vf', 'format=rgba,crop=1:1:9:9', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { stdio:['ignore', 'pipe', 'ignore'] });
    assert.equal(pixel[3], 0);
  });
});

test('each slow download makes the next copy smaller', async () => {
  await withPicture(grainy(20), async (source, dir) => {
    const fitter = createReferenceImageFitter();
    assert.ok((await fitter.lighten(source, MB, dir, { slowDownloads:1 })).size <= MB);
    assert.ok((await fitter.lighten(source, MB, dir, { slowDownloads:2 })).size <= MB / 2);
    assert.ok((await fitter.lighten(source, MB, dir, { slowDownloads:5 })).size <= MB / 2);
  });
});

test('only download timeouts count as slow downloads', () => {
  assert.equal(slowReferenceDownloads({}), 0);
  assert.equal(slowReferenceDownloads({ generationAttempts:[
    { error:'400 The parameter `image` specified in the request are not valid: Timeout while downloading url=https://x' }, { error:'502 生成失败' }, {},
  ] }), 1);
});

test('only Seedream through Tuzi gets light references, and a failure there never stops the job', async () => {
  const start = backend.indexOf('// Seedream behind Tuzi gives up');
  const source = backend.slice(start, backend.indexOf('async function resolveRefs(', start));
  const lightened = [], sent = [];
  let fail = false;
  const context = vm.createContext({
    r2Reference:{}, maxSentReferenceImageBytes:10 * MB, imageReferenceByteCaps:{}, seedreamModel, slowReferenceDownloads,
    console:{ info() {}, warn() {}, error() {} }, withMediaTempDir:async (_name, run) => run('/tmp'),
    findAsset:(_user, id) => ({ id, kind:'image', mimeType:'image/png', size:4 * MB }), ensureLocalAsset:async () => '/tmp/a.png',
    referenceImageFitter:{
      lighten:async (_file, target, _dir, options) => { lightened.push([target, options.slowDownloads]); if (fail) throw new Error('x'); return { file:'/tmp/a.jpg', mimeType:'image/jpeg', size:MB, resized:true }; },
      fitToBytes:async file => ({ file, resized:false }),
    },
    r2ReferenceImageKey:() => 'key', putR2ReferenceObject:async (_key, file, mimeType) => { sent.push([file, mimeType]); return { attempts:1 }; },
    publicR2ReferenceUrl:() => 'https://example.test/a', scheduleR2ReferenceImageCleanup() {},
  });
  vm.runInContext(source, context);
  const run = task => context.resolveImageRefs('u', ['a'], { id:'t', imageRouteAdapter:'tuzi-image', modelId:'seedream-5.5', ...task });
  await run({ generationAttempts:[{ error:'Timeout while downloading url=x' }] });
  assert.deepEqual(lightened, [[MB, 1]]);
  await run({ modelId:'midjourney' });
  await run({ imageRouteAdapter:'yk-image' });
  assert.equal(lightened.length, 1);
  fail = true;
  await run({});
  assert.deepEqual(sent, [['/tmp/a.jpg', 'image/jpeg'], ['/tmp/a.png', 'image/png'], ['/tmp/a.png', 'image/png'], ['/tmp/a.png', 'image/png']]);
});
