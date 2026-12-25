import { createCanvas, loadImage } from '@napi-rs/canvas';
import { MASKED_EDIT_RATIOS } from '../lib/midjourney-models.mjs';

// Results are at most 1456 pixels long, so sending a larger picture gains nothing.
const MAX_EDGE = 1536;
// Decoding holds every pixel in memory. The largest picture made here is about 19 million.
const MAX_PIXELS = 20_000_000;
// Midjourney's own pictures miss their nominal ratio by up to 1.5%.
const RATIO_TOLERANCE = 0.025;
// Masks saved as JPEG or resized have soft edges.
const HALF = 128;

const refuse = (message, param) => { throw Object.assign(new Error(message), { statusCode:400, apiParam:param }); };
const differs = (a, b) => Math.abs(a / b - 1);

function maskedEditRatio(width, height) {
  const ratio = width / height;
  return MASKED_EDIT_RATIOS.find(item => { const [w, h] = item.split(':').map(Number); return differs(ratio, w / h) <= RATIO_TOLERANCE; }) || '';
}

/** Width and height from the file header, so an oversized picture is refused before it is decoded. */
function headerSize(buffer) {
  if (buffer.length > 24 && buffer.toString('latin1', 1, 4) === 'PNG') return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
  if (buffer.length > 30 && buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
    const kind = buffer.toString('latin1', 12, 16);
    if (kind === 'VP8X') return [buffer.readUIntLE(24, 3) + 1, buffer.readUIntLE(27, 3) + 1];
    if (kind === 'VP8L') { const bits = buffer.readUInt32LE(21); return [(bits & 0x3fff) + 1, (bits >>> 14 & 0x3fff) + 1]; }
    if (kind === 'VP8 ') return [buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff];
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    for (let at = 2; at + 9 < buffer.length && buffer[at] === 0xff;) {
      const marker = buffer[at + 1];
      if (marker === 0xff) { at++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [buffer.readUInt16BE(at + 7), buffer.readUInt16BE(at + 5)];
      at += 2 + buffer.readUInt16BE(at + 2);
    }
  }
  return [0, 0];
}

async function decode(buffer, param) {
  const [width, height] = headerSize(buffer);
  if (!(width > 0 && height > 0)) refuse(`${param} 无法读取，请使用 PNG、JPEG 或 WebP 图片`, param);
  if (width * height > MAX_PIXELS) refuse(`${param} 的像素过大，请缩小到 2000 万像素以内`, param);
  let image;
  try { image = await loadImage(buffer); } catch { refuse(`${param} 无法读取，请使用 PNG、JPEG 或 WebP 图片`, param); }
  if (!(image.width > 0 && image.height > 0)) refuse(`${param} 无法读取，请使用 PNG、JPEG 或 WebP 图片`, param);
  return image;
}

/**
 * The picture with the area to redraw cut out, as a PNG. The mask marks that
 * area with transparency; one without any transparency marks it in white.
 */
export function cutOutMask(imageBuffer, maskBuffer) {
  // One at a time: a pair of large pictures takes about 200 MB while it is worked on.
  const result = queue.then(() => cutOut(imageBuffer, maskBuffer));
  queue = result.catch(() => {});
  return result;
}
let queue = Promise.resolve();

async function cutOut(imageBuffer, maskBuffer) {
  const image = await decode(imageBuffer, 'image');
  const mask = await decode(maskBuffer, 'mask');
  const ratio = maskedEditRatio(image.width, image.height);
  if (!ratio) refuse(`局部重画支持的画幅为 ${MASKED_EDIT_RATIOS.join('、')}，请先裁剪原图`, 'image');
  if (differs(mask.width / mask.height, image.width / image.height) > 0.01) refuse('mask 的宽高比例需与 image 一致', 'mask');
  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
  const read = picture => {
    const context = createCanvas(width, height).getContext('2d');
    context.drawImage(picture, 0, 0, width, height);
    return { context, pixels:context.getImageData(0, 0, width, height) };
  };
  const marks = read(mask).pixels.data;
  let transparent = false;
  for (let index = 3; index < marks.length && !transparent; index += 4) transparent = marks[index] < HALF;
  const { context, pixels } = read(image);
  let cut = 0;
  for (let index = 0; index < marks.length; index += 4) {
    const marked = transparent ? marks[index + 3] < HALF : (marks[index] + marks[index + 1] + marks[index + 2]) / 3 >= HALF;
    if (marked) cut++;
    // Transparency the picture already had must not be redrawn as well.
    pixels.data[index + 3] = marked ? 0 : 255;
  }
  if (!cut) refuse('mask 中没有要重画的区域，请把该区域设为透明，或在黑白图中涂成白色', 'mask');
  if (cut === width * height) refuse('mask 覆盖了整张图片，请只标出要重画的区域', 'mask');
  context.putImageData(pixels, 0, 0);
  return { buffer:await context.canvas.encode('png'), width, height, ratio };
}
