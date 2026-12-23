import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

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

// JPEG has no transparency: without this, cut-out pictures get a black background.
const WHITE_BACKGROUND = 'format=rgba,split[picture][copy];[copy]drawbox=c=white:t=fill:replace=1[white];[white][picture]overlay=format=rgb,format=yuvj444p';

/**
 * Channels cap the size of each reference image, some also of all of them
 * together. A file over the cap is re-encoded as JPEG, and scaled down
 * only when that is not enough, so the request still goes through.
 */
export function createReferenceImageFitter({ executable = ffmpegPath, run = runProcess, maxParallel = 2 } = {}) {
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

  return Object.freeze({ fitToBytes });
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
