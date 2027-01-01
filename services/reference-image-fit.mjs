import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { probeVideo } from './agent-video-analysis.mjs';

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio:['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) return resolve();
      reject(new Error(`参考图压缩失败${stderr.trim() ? `：${stderr.trim().slice(0, 500)}` : ''}`));
    });
  });
}

// Tried in order until the file fits: first only re-encode as JPEG, then
// shrink the long edge step by step.
const ATTEMPTS = Object.freeze([
  { maxEdge:0, quality:3 },
  { maxEdge:4096, quality:4 },
  { maxEdge:3072, quality:5 },
  { maxEdge:2048, quality:5 },
  { maxEdge:1536, quality:6 },
  { maxEdge:1024, quality:8 },
]);

// Same pixels, light compression: hard to tell from the original by eye.
const LIGHT_QUALITIES = Object.freeze([2, 4]);
const LIGHT_ENOUGH = 2; // times the target size
// What a provider that could not download the picture in time gets next.
const LIGHT_RETRY_SCALES = Object.freeze([1, 0.5]);

// JPEG has no transparency: without this, cut-out pictures get a black background.
const WHITE_BACKGROUND = 'format=rgba,split[picture][copy];[copy]drawbox=c=white:t=fill:replace=1[white];[white][picture]overlay=format=rgb,format=yuvj444p';

/** Whether any part of the picture is see-through. A PNG that merely has an alpha channel is not. */
function readsTransparent(executable, file) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'format=rgba,alphaextract,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-', '-frames:v', '1', '-f', 'null', '-'], { stdio:['ignore', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.once('error', reject);
    child.once('close', () => {
      const lowest = /YMIN=(\d+)/.exec(output)?.[1];
      if (lowest === undefined) reject(new Error('无法读取图片透明度'));
      else resolve(Number(lowest) < 255);
    });
  });
}

/**
 * Channels cap the size of each reference image, some also of all of them
 * together. A file over the cap is re-encoded as JPEG, and scaled down
 * only when that is not enough, so the request still goes through.
 */
export function createReferenceImageFitter({ executable = ffmpegPath, run = runProcess, probe = probeVideo, runTransparencyCheck = readsTransparent, maxParallel = 2 } = {}) {
  // Re-encoding is CPU work on our own machine; many jobs may ask at once.
  let running = 0;
  const waiting = [];
  async function runLimited(...args) {
    if (running >= maxParallel) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try { return await run(...args); }
    finally {
      const next = waiting.shift();
      if (next) next(); // hands its place over
      else running--;
    }
  }

  async function fitToBytes(sourceFile, maxBytes, targetDir) {
    const { size } = await fs.stat(sourceFile);
    if (!(maxBytes > 0) || size <= maxBytes) return { file:sourceFile, mimeType:null, size, resized:false };
    if (!executable) throw new Error('当前环境未安装图片处理组件');
    const base = path.join(targetDir, `${path.basename(sourceFile).replace(/\.[^.]+$/, '')}-fit`);
    for (const [index, attempt] of ATTEMPTS.entries()) {
      const output = `${base}-${index}.jpg`;
      const scale = attempt.maxEdge
        ? `,scale='if(gt(iw,ih),min(iw,${attempt.maxEdge}),-2)':'if(gt(iw,ih),-2,min(ih,${attempt.maxEdge}))'`
        : '';
      await runLimited(executable, ['-hide_banner', '-loglevel', 'error', '-i', sourceFile, '-vf', `${WHITE_BACKGROUND}${scale}`, '-frames:v', '1', '-q:v', String(attempt.quality), '-an', '-y', output]);
      const fitted = (await fs.stat(output)).size;
      if (fitted <= maxBytes) return { file:output, mimeType:'image/jpeg', size:fitted, resized:true };
      await fs.unlink(output).catch(() => {});
    }
    throw new Error('参考图过大，请换一张较小的图片');
  }

  // Some channels refuse formats, very small or very long pictures. Those are
  // re-encoded, padded to an allowed shape and enlarged; others stay as they are.
  async function fitToRules(sourceFile, mimeType, { mimeTypes, minEdge, maxAspect }, targetDir) {
    const { width, height } = await probe(sourceFile);
    const long = Math.max(width, height), short = Math.min(width, height);
    if (mimeTypes.includes(mimeType) && short >= minEdge && long <= short * maxAspect) return { file:sourceFile, mimeType, resized:false };
    if (!executable) throw new Error('当前环境未安装图片处理组件');
    const output = path.join(targetDir, `${path.basename(sourceFile).replace(/\.[^.]+$/, '')}-rules.jpg`);
    const aspect = maxAspect * 0.98; // rounding must not end up over the limit
    const pad = long > short * maxAspect ? `,pad=w='max(iw,ceil(ih/${aspect}))':h='max(ih,ceil(iw/${aspect}))':x='(ow-iw)/2':y='(oh-ih)/2':color=black` : '';
    const enlarge = `,scale=w='ceil(iw*max(1,${minEdge}/min(iw,ih)))':h='ceil(ih*max(1,${minEdge}/min(iw,ih)))'`;
    await runLimited(executable, ['-hide_banner', '-loglevel', 'error', '-i', sourceFile, '-vf', `${WHITE_BACKGROUND}${pad}${enlarge}`, '-frames:v', '1', '-q:v', '2', '-an', '-y', output]);
    return { file:output, mimeType:'image/jpeg', resized:true };
  }

  /**
   * Makes a picture quicker to download without a visible loss. targetBytes is
   * a goal, not a limit: the size in pixels stays, and see-through pictures stay
   * as they are. After slowDownloads failed downloads, speed comes first and the
   * copy shrinks as well.
   */
  async function lighten(sourceFile, targetBytes, targetDir, { slowDownloads = 0 } = {}) {
    const { size } = await fs.stat(sourceFile);
    const original = { file:sourceFile, mimeType:null, size, resized:false };
    const retryScale = slowDownloads ? LIGHT_RETRY_SCALES[Math.min(slowDownloads, LIGHT_RETRY_SCALES.length) - 1] : 0;
    if (size <= targetBytes * (retryScale || 1)) return original;
    if (!executable) return original;
    const base = path.join(targetDir, `${path.basename(sourceFile).replace(/\.[^.]+$/, '')}-light`);
    if (await runTransparencyCheck(executable, sourceFile)) {
      if (!retryScale) return original;
      const maxEdge = Math.round(2048 * Math.sqrt(retryScale));
      const output = `${base}.png`;
      await runLimited(executable, ['-hide_banner', '-loglevel', 'error', '-i', sourceFile, '-vf', `scale='if(gt(iw,ih),min(iw,${maxEdge}),-2)':'if(gt(iw,ih),-2,min(ih,${maxEdge}))'`, '-frames:v', '1', '-y', output]);
      const smaller = (await fs.stat(output)).size;
      return smaller < size ? { file:output, mimeType:'image/png', size:smaller, resized:true } : original;
    }
    if (retryScale) return fitToBytes(sourceFile, targetBytes * retryScale, targetDir);
    let best = original;
    for (const quality of LIGHT_QUALITIES) {
      const output = `${base}-${quality}.jpg`;
      await runLimited(executable, ['-hide_banner', '-loglevel', 'error', '-i', sourceFile, '-vf', WHITE_BACKGROUND, '-frames:v', '1', '-q:v', String(quality), '-an', '-y', output]);
      const smaller = (await fs.stat(output)).size;
      if (smaller < best.size) best = { file:output, mimeType:'image/jpeg', size:smaller, resized:true };
      if (best.size <= targetBytes * LIGHT_ENOUGH) break;
    }
    return best;
  }

  return Object.freeze({ fitToBytes, fitToRules, lighten });
}

/**
 * Per-image byte budget for a request: each image under the single-image cap
 * and all of them together under the total cap, with a little headroom.
 */
export function referenceImageByteBudget({ count, maxImageBytes, maxTotalBytes, headroom = 0.95 }) {
  const n = Math.max(1, Number(count) || 1);
  const each = Math.min(maxImageBytes || Infinity, (maxTotalBytes || Infinity) / n);
  return Number.isFinite(each) ? Math.floor(each * headroom) : 0;
}

// How the provider behind Tuzi's Seedream reports a link it could not download in time.
const SLOW_REFERENCE_DOWNLOAD = /timeout while downloading/i;
export function slowReferenceDownloads(task) {
  return (task?.generationAttempts || []).filter(attempt => SLOW_REFERENCE_DOWNLOAD.test(attempt.error || '')).length;
}
