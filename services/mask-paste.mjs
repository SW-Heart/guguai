import { Worker } from 'node:worker_threads';
import { createCanvas, loadImage } from '@napi-rs/canvas';

// Our own account redraws the whole picture, so the area to change is painted in one flat colour first and
// only what was drawn there is put back into the original. Midjourney also shifts the colours a little
// everywhere (January 2027), which is undone before. An object may reach over the edge of the area, such as
// flowers held in front of a chest: that part comes along as long as it touches the area and stays near it.
const PAINTS = Object.freeze([{ name:'magenta', rgb:[255, 0, 255] }, { name:'green', rgb:[0, 255, 0] }]);
// The comparison is made in a small copy: it is quick there and blind to single pixels.
const SMALL_EDGE = 308;
const CHANGED = 34;
const REACH = 0.14;
const HALF = 128;

const canvasOf = (width, height) => createCanvas(width, height).getContext('2d');
function pixelsOf(image, width, height, background = '') {
  const context = canvasOf(width, height);
  if (background) { context.fillStyle = background; context.fillRect(0, 0, width, height); }
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

/** The cut-out picture with the missing area in a flat colour that the picture itself hardly contains. */
export async function paintCutOut(buffer) {
  const image = await loadImage(buffer);
  const scale = Math.min(1, SMALL_EDGE / Math.max(image.width, image.height));
  const small = pixelsOf(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const near = PAINTS.map(({ rgb }) => {
    let count = 0;
    for (let at = 0; at < small.length; at += 4) if (small[at + 3] >= HALF && rgb.every((value, channel) => Math.abs(small[at + channel] - value) < 90)) count++;
    return count;
  });
  const paint = PAINTS[near[1] < near[0] ? 1 : 0];
  const context = canvasOf(image.width, image.height);
  context.fillStyle = `rgb(${paint.rgb.join(',')})`;
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(image, 0, 0);
  return { buffer:await context.canvas.encode('png'), color:paint.name };
}

/** True within `radius` of a true cell. */
function grown(cells, width, height, radius) {
  const pass = (source, lines, length, step, next) => {
    const out = new Uint8Array(source.length);
    for (let line = 0; line < lines; line++) {
      let last = -Infinity;
      for (let i = 0, at = line * next; i < length; i++, at += step) { if (source[at]) last = i; if (i - last <= radius) out[at] = 1; }
      last = Infinity;
      for (let i = length - 1, at = line * next + i * step; i >= 0; i--, at -= step) { if (source[at]) last = i; if (last - i <= radius) out[at] = 1; }
    }
    return out;
  };
  return pass(pass(cells, height, width, 1, width), width, height, width, 1);
}
const shrunk = (cells, width, height, radius) => grown(cells.map(value => value ? 0 : 1), width, height, radius).map(value => value ? 0 : 1);

/** Gain and offset that bring one channel of the drawing back to the original, ignoring what really changed. */
function colourFit(drawn, original, cells, channel) {
  let keep = cells, gain = 1, offset = 0;
  for (let round = 0; round < 3; round++) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const at of keep) { const x = drawn[at * 4 + channel], y = original[at * 4 + channel]; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const count = keep.length, spread = count * sxx - sx * sx;
    gain = spread > count * count ? Math.min(1.6, Math.max(0.6, (count * sxy - sx * sy) / spread)) : 1;
    offset = (sy - gain * sx) / count;
    const errors = cells.map(at => Math.abs(drawn[at * 4 + channel] * gain + offset - original[at * 4 + channel]));
    const limit = Math.max(4, [...errors].sort((a, b) => a - b)[Math.floor(errors.length * 0.8)]);
    keep = cells.filter((_, index) => errors[index] <= limit);
  }
  return [gain, offset];
}

/** What to take from the drawing: the area, and what sticks out of it. */
function areaToTake(drawn, original, width, height, area) {
  const near = grown(area, width, height, Math.round(REACH * Math.max(width, height)));
  const changed = new Uint8Array(area.length);
  for (let at = 0; at < area.length; at++) {
    if (area[at] || !near[at]) continue;
    for (let channel = 0; channel < 3; channel++) if (Math.abs(drawn[at * 4 + channel] - original[at * 4 + channel]) > CHANGED) changed[at] = 1;
  }
  // Thin lines are outlines that moved a little, not something new.
  const solid = grown(shrunk(changed.map((value, at) => value || area[at] ? 1 : 0), width, height, 1), width, height, 1);
  const take = area.slice(), open = [];
  for (let at = 0; at < area.length; at++) if (area[at]) open.push(at);
  while (open.length) {
    const at = open.pop(), x = at % width;
    for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
      if (next >= 0 && next < take.length && !take[next] && solid[next] && near[next]) { take[next] = 1; open.push(next); }
    }
  }
  return take;
}

/** Puts the redrawn area of one picture back into the original, and returns it as a PNG. */
export async function pasteRedrawn(cutOutBuffer, drawnBuffer) {
  const cut = await loadImage(cutOutBuffer), drawing = await loadImage(drawnBuffer);
  const larger = drawing.height > cut.height ? drawing : cut;
  const height = larger.height, width = Math.round(cut.width * height / cut.height);
  const scale = Math.min(1, SMALL_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const original = pixelsOf(cut, w, h), drawn = pixelsOf(drawing, w, h);
  const area = new Uint8Array(w * h);
  for (let at = 0; at < area.length; at++) {
    area[at] = original[at * 4 + 3] < 250 ? 1 : 0;
  }
  const around = grown(area, w, h, Math.round(0.025 * Math.max(w, h)));
  let cells = [];
  for (let at = 0; at < area.length; at++) if (!around[at]) cells.push(at);
  if (cells.length < area.length * 0.02) cells = [];
  const fits = [0, 1, 2].map(channel => cells.length ? colourFit(drawn, original, cells, channel) : [1, 0]);
  const tables = fits.map(([gain, offset]) => Uint8ClampedArray.from({ length:256 }, (_, value) => value * gain + offset));
  const recolour = pixels => { for (let at = 0; at < pixels.length; at += 4) for (let channel = 0; channel < 3; channel++) pixels[at + channel] = tables[channel][pixels[at + channel]]; };
  recolour(drawn);
  const take = grown(areaToTake(drawn, original, w, h, area), w, h, 1);

  const mask = canvasOf(w, h), maskPixels = mask.createImageData(w, h);
  for (let at = 0; at < take.length; at++) maskPixels.data[at * 4 + 3] = take[at] ? 255 : 0;
  mask.putImageData(maskPixels, 0, 0);
  const layer = canvasOf(width, height);
  layer.imageSmoothingQuality = 'high';
  layer.drawImage(drawing, 0, 0, width, height);
  const full = layer.getImageData(0, 0, width, height);
  recolour(full.data);
  layer.putImageData(full, 0, 0);
  layer.globalCompositeOperation = 'destination-in';
  layer.filter = `blur(${Math.max(1, 3 * height / 1232)}px)`;
  layer.drawImage(mask.canvas, 0, 0, width, height);
  // The whole drawing lies underneath, so the hole is never left showing at the seam.
  const result = canvasOf(width, height);
  result.putImageData(full, 0, 0);
  result.imageSmoothingQuality = 'high';
  result.drawImage(cut, 0, 0, width, height);
  result.drawImage(layer.canvas, 0, 0);
  return result.canvas.encode('png');
}

/** Does that for the files of one job, in place. It takes about a second for each, so a thread of its own does it. */
export function pasteRedrawnFiles(cutOutFile, files) {
  const result = queue.then(() => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mask-paste-worker.mjs', import.meta.url), { workerData:{ cutOutFile, files }, execArgv:['--no-warnings'] });
    worker.once('error', reject);
    worker.once('exit', code => code ? reject(new Error(`局部重画合成失败（${code}）`)) : resolve());
  }));
  queue = result.catch(() => {});
  return result;
}
let queue = Promise.resolve();
