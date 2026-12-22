import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatPriceSheet } from '../public/features/admin/price-sheet.js';

const now = Date.parse('2026-12-16T06:30:00Z');
const items = [
  { modelId: 'seedance-2.5', label: 'Seedance 2.5', quality: '480p', unit: 'second', maxDuration: 30, credits: 3.5, yuan: 0.35000000000000003 },
  { modelId: 'seedance-2.5', label: 'Seedance 2.5', quality: '4k', unit: 'second', maxDuration: 30, credits: 10, yuan: 1 },
  { modelId: 'seedance-2.5-flash', label: 'Seedance 2.5 Flash', quality: '480p', unit: 'second', maxDuration: 30, yuan: 0.29 },
  { modelId: 'seedance-2.5-value', label: 'Seedance 2.5 特价', quality: '720p', unit: 'request', maxDuration: 30, yuan: 6 },
  { modelId: 'happywan-value', label: 'HappyWan 特价', quality: '480p', unit: 'request', maxDuration: 45, yuan: 6.6 },
  { modelId: 'grok', label: 'Grok 1.5', quality: '480p', unit: 'second', duration: null, yuan: 0.15 },
  { modelId: 'grok', label: 'Grok 1.5', quality: '720p', unit: 'second', duration: null, yuan: 0.15 },
  { modelId: 'hidden', label: 'Hidden', quality: '480p', unit: 'second', maxDuration: 10, yuan: 1, available: false },
  { modelId: 'nano-banana-2.1', label: 'Nano Banana 2.1', quality: '1K', unit: 'request', duration: null, yuan: 0.1 },
  { modelId: 'nano-banana-2.1', label: 'Nano Banana 2.1', quality: '2K', unit: 'request', duration: null, yuan: 0.1 },
  { modelId: 'midjourney', label: 'Midjourney', quality: '标准', unit: 'request', duration: null, yuan: 0.4, imagesPerRequest: 4 },
  { modelId: 'suno', label: 'Suno v6.1', kind: 'audio', quality: '单曲', unit: 'song', yuan: 0.25, available: true },
  { modelId: 'speech', label: 'MiniMax Speech 2.8 HD', kind: 'audio', quality: '标准', unit: 'ten_thousand_characters', yuan: 3.5, available: true },
];

test('price sheet shows only yuan per image, skips voice models, and puts specials next to their base model', () => {
  const { text, modelCount } = formatPriceSheet({ items }, { now });
  assert.equal(modelCount, 8);
  assert.equal(text, [
    'GuGu AI 模型价格（2026-12-16 14:30 更新）',
    '',
    '—— 视频 ——',
    'Seedance 2.5',
    '480p ¥0.35/秒 · 4K ¥1/秒',
    'Seedance 2.5 特价（按次，最长 30 秒）',
    '720p ¥6/次',
    'Seedance 2.5 Flash',
    '480p ¥0.29/秒',
    'HappyWan 特价（按次，最长 45 秒）',
    '480p ¥6.6/次（约 ¥0.15/秒）',
    'Grok 1.5',
    '480p / 720p ¥0.15/秒',
    '',
    '—— 图片 ——',
    'Nano Banana 2.1',
    '1K / 2K ¥0.1/张',
    'Midjourney ¥0.1/张',
    '',
    '—— 音乐 ——',
    'Suno v6.1 ¥0.25/首',
  ].join('\n'));
  assert.doesNotMatch(text, /积分|Speech/);
});

test('admin copy button fetches live public prices on each click', () => {
  const source = readFileSync(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
  assert.match(source, /features\/admin\/price-sheet\.js\?v=1/);
  assert.match(source, /data-copy-prices/);
  assert.match(source, /formatPriceSheet\(await api\('\/api\/public\/model-prices'\)\)/);
});

test('website price cards and highlights show Midjourney per image', async () => {
  const { renderPriceCatalog, priceHighlights } = await import('../public/price-catalog.js');
  const payload = { items: [{ modelId: 'midjourney', label: 'Midjourney', quality: '标准', unit: 'request', duration: null, credits: 4, yuan: 0.4, imagesPerRequest: 4 }] };
  const html = renderPriceCatalog(payload);
  assert.match(html, /¥0\.10<span>\/ 张<\/span>/);
  assert.match(html, /1\.00 积分 \/ 张/);
  assert.match(html, /每次生成 4 张/);
  assert.match(renderPriceCatalog({ items: [{ ...payload.items[0], credits: 7, yuan: 0.7 }] }), /¥0\.175<span>/);
  assert.equal(priceHighlights(payload).image, 0.1);
});
