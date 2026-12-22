import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { officialPriceDiscount, priceComparisonRow, requestPricePerSecond } from '../public/state/official-model-prices.js';

const row = (quality, yuan, unit = 'second') => ({ quality, yuan, unit, credits:yuan * 10, label:'Seedance' });
test('discounts compare the selected resolution and map special offers to the same model', () => {
  assert.equal(officialPriceDiscount('seedance-2.0', row('480p', 0.40)).label, '8.7折');
  assert.equal(officialPriceDiscount('seedance-2.5', row('480p', 0.55)).label, '8.3折');
  assert.equal(officialPriceDiscount('seedance-2.5-value', row('720P', 0.18)).label, '1.2折');
  assert.equal(officialPriceDiscount('seedance-2.5', row('4K', 3.00)).label, '5折');
  assert.match(officialPriceDiscount('seedance-2.5-slow', row('4k', 3.00)).detail, /¥6\.03\/秒.*2026-12-03/);
  assert.equal(officialPriceDiscount('seedance-2.0-value', row('720p', 0.15)).label, '1.6折');
  assert.equal(officialPriceDiscount('seedance-2.0-fast', row('720p', 0.15)).label, '1.9折');
  assert.equal(officialPriceDiscount('seedance-2.0-fast-value', row('720p', 0.15)).label, '1.9折');
  assert.equal(officialPriceDiscount('seedance-2.0-fast-value', row('480p', 0.15)).label, officialPriceDiscount('seedance-2.0-fast', row('480p', 0.15)).label);
  assert.equal(officialPriceDiscount('seedance-2.0-mini', row('480p', 0)).label, '0折');
  assert.equal(officialPriceDiscount('seedance-2.0-mini-value', row('480p', 0.1)).label, officialPriceDiscount('seedance-2.0-mini', row('480p', 0.1)).label);
});

test('whole-number discounts omit decimal zero and explain the savings on hover', () => {
  const discount = officialPriceDiscount('seedance-2.0-mini', row('720p', 0.3));
  assert.equal(discount.label, '6折');
  assert.match(discount.detail, /^比官方价格低40%。/);
});

test('Wan standard and value offers compare each resolution against official CNY list prices', () => {
  for (const modelId of ['wan-3.0', 'wan-3.0-value']) {
    for (const [quality, officialYuan] of [['480p', .30], ['720P', .60], ['1080p', 1.20]]) {
      const discount = officialPriceDiscount(modelId, row(quality, officialYuan / 2));
      assert.equal(discount.label, '5折');
      assert.match(discount.detail, /Wan 3.0（北京）/);
      assert.ok(discount.detail.includes(`¥${officialYuan.toFixed(2)}/秒`));
      assert.equal(discount.source, 'https://help.aliyun.com/zh/model-studio/wan3-0-video');
      assert.equal(officialPriceDiscount(modelId, row(quality, officialYuan)), null);
    }
    assert.equal(officialPriceDiscount(modelId, { ...row('720p', 3, 'request'), maxDuration:10 }).label, '5折');
    assert.equal(officialPriceDiscount(modelId, row('4K', .01)), null);
  }
});

test('user-supplied references support H3 resolutions and per-request image prices', () => {
  assert.equal(officialPriceDiscount('minimax-h3-15s', row('480P', 0.05)).label, '1.6折');
  assert.equal(officialPriceDiscount('minimax-h3-15s', row('768p', 0.06)).label, '1.2折');
  assert.equal(officialPriceDiscount('minimax-h3', row('2K', 0.01)), null);
  const gpt2 = officialPriceDiscount('gpt-image-2', row('标准', 0.1, 'request'));
  assert.equal(gpt2.label, '2.9折');
  assert.match(gpt2.detail, /^比官方价格低71%。/);
  assert.equal(officialPriceDiscount('gpt-image-2.5', row('1K', 0.1, 'request')).label, '3.5折');
  assert.equal(officialPriceDiscount('gpt-image-2.5', row('2K', 0.2, 'request')).label, '6.9折');
  assert.equal(officialPriceDiscount('gpt-image-2.5', row('4K', 0.4, 'request')), null);
  assert.equal(officialPriceDiscount('midjourney', row('标准', 0.4, 'request')), null);
  assert.equal(officialPriceDiscount('midjourney', row('标准', 0.16, 'request')).label, '5折');
  assert.equal(officialPriceDiscount('minimax-h3-15s', row('480p', 0.05, 'request')), null);
});

test('unknown, incomparable, invalid and non-discounted prices have no badge', () => {
  for (const model of ['gpt-image-2.5', 'gpt-image-2', 'midjourney', 'unknown']) {
    assert.equal(officialPriceDiscount(model, row('480p', 0.01)), null);
  }
  for (const item of [row('4K', 0.01), row('480p', 0.1, 'request'), row('480p', 0.46), row('480p', 0.8), row('480p', -1), row('480p', NaN), row('480p', Infinity), row('480p', null), row('480p', 0.459)]) {
    assert.equal(officialPriceDiscount('seedance-2.0', item), null);
  }
});

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
test('cards initialize on the cheapest tier and carry independent discount values for each tier', () => {
  const context = vm.createContext({ officialPriceDiscount, priceComparisonRow, requestPricePerSecond, esc:String, creditText:String, modelIcon:() => '' });
  vm.runInContext(app.slice(app.indexOf('const priceUnitLabels ='), app.indexOf('function renderModelPrices(')), context);
  const html = context.modelPriceCard('seedance-2.0', [row('720p', 0.5), row('480p', 0.4)], 'video');
  assert.match(html, /class="price-model-discount"[^>]*>8.7折/);
  assert.match(html, /data-discount="5.1折"/);
  assert.match(html, /title="比官方价格低13%。按官方 16:9、无参考视频/);
  assert.match(html, /<header class="price-model-card-head">.*class="price-model-discount".*<\/header>/);
  assert.match(context.modelPriceCard('midjourney', [row('标准', 0.4, 'request')], 'image'), /class="price-model-discount" hidden/);
  const mjCard = context.modelPriceCard('midjourney', [{ ...row('标准', 0.7, 'request'), credits:7, imagesPerRequest:4 }, { ...row('2K', 0.8, 'request'), credits:8, imagesPerRequest:4 }], 'image');
  assert.match(mjCard, /price-model-amount">0\.175</, 'a per-image price is not rounded');
  assert.match(mjCard, /data-amount="0\.20"/);
  assert.match(mjCard, /1\.75 积分 \/ 张/);
});

test('tier clicks update and hide the badge along with the displayed price', () => {
  let onClick;
  const badge = { setAttribute(name, value) { this[name] = value; } };
  const amount = {};
  const card = {
    querySelectorAll:() => [],
    querySelector:selector => ({ '.price-model-discount':badge, '.price-model-amount':amount })[selector],
  };
  const tier = { closest:() => card, classList:{ contains:() => false }, dataset:{ amount:'0.50', discount:'5.1折', discountDetail:'参考价说明' } };
  const context = vm.createContext({ $:() => ({ addEventListener(_, fn) { onClick = fn; } }) });
  vm.runInContext(app.slice(app.indexOf("$('#modelPriceBody')?.addEventListener('click'"), app.indexOf("$('#modelPriceButton').onclick")), context);
  onClick({ target:{ closest:() => tier } });
  assert.equal(badge.textContent, '5.1折');
  assert.equal(badge.title, '参考价说明');
  assert.equal(badge.hidden, false);
  assert.equal(amount.textContent, '0.50');
  tier.dataset.discount = '';
  tier.dataset.discountDetail = '';
  onClick({ target:{ closest:() => tier } });
  assert.equal(badge.hidden, true);
  assert.equal(badge.title, '');
});

test('Wan cards display their discount at the top right and include discounts for resolution changes', () => {
  const context = vm.createContext({ officialPriceDiscount, priceComparisonRow, requestPricePerSecond, esc:String, creditText:String, modelIcon:() => '' });
  vm.runInContext(app.slice(app.indexOf('const priceUnitLabels ='), app.indexOf('function renderModelPrices(')), context);
  for (const modelId of ['wan-3.0', 'wan-3.0-value']) {
    const rows = [row('480p', .15), row('720p', .12), row('1080p', .36)].map(item => ({ ...item, label:'Wan 3.0' }));
    const html = context.modelPriceCard(modelId, rows, 'video');
    assert.match(html, /<header class="price-model-card-head">.*class="price-model-discount"[^>]*>2折<\/span><\/header>/);
    assert.match(html, /data-discount="5折"/);
    assert.match(html, /data-discount="3折"/);
    const perRequest = context.modelPriceCard(modelId, [{ ...row('480p', 1.5, 'request'), label:'Wan 3.0' }], 'video', 10);
    assert.match(perRequest, /class="price-model-discount"[^>]*>5折/);
  }
});

test('Kling 4.0 compares 720p and 1080p against its converted official list price', () => {
  assert.equal(officialPriceDiscount('kling-4.0', row('720p', 0.22)).label, '2折');
  assert.equal(officialPriceDiscount('kling-4.0', row('1080p', 0.30)).label, '1.8折');
  assert.match(officialPriceDiscount('kling-4.0', row('720p', 0.22)).detail, /¥1\.11\/秒/);
  assert.equal(officialPriceDiscount('kling-4.0', row('480p', 0.10)), null);
  assert.equal(officialPriceDiscount('kling-4.0', row('1080p', 1.67)), null);
});

test('Kling 4.5 compares 480p and 1080p with its supplied list price and Kling 4.5 特价 is compared over 45 seconds', () => {
  assert.equal(officialPriceDiscount('kling-4.5', row('480p', 0.20)).label, '5折');
  assert.match(officialPriceDiscount('kling-4.5', row('1080p', 0.75)).detail, /Kling 4\.5 官方参考价 ¥1\.50\/秒/);
  assert.equal(officialPriceDiscount('kling-4.5', row('720p', 0.10)), null);
  assert.equal(officialPriceDiscount('kling-4.5', row('1080p', 1.50)), null);
  const value = officialPriceDiscount('kling-4.5-value', { ...row('1080p', 9, 'request'), maxDuration:15 });
  assert.equal(value.label, '1.4折');
  assert.match(value.detail, /每次 ¥9\.00，按最长 45 秒折算约 ¥0\.20\/秒。$/);
  assert.equal(officialPriceDiscount('kling-4.5-value', { ...row('480p', 4.5, 'request'), maxDuration:15 }).label, '2.5折');
});

test('discount feature refreshes the script and style entry cache keys', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /\/app\.js\?v=698/);
  assert.match(html, /\/styles\.css\?v=462/);
  assert.match(app, /official-model-prices\.js\?v=20'/);
});

test('per-request video prices compare per second over the longest available length', () => {
  const perRequest = { ...row('480p', 1.5, 'request'), maxDuration:15 };
  const discount = officialPriceDiscount('minimax-h3-15s', perRequest);
  assert.equal(discount.label, '3.1折');
  assert.match(discount.detail, /每次 ¥1\.50，按最长 15 秒折算约 ¥0\.10\/秒。$/);
  assert.equal(officialPriceDiscount('seedance-2.0', { ...row('480p', 7.5, 'request'), maxDuration:15 }), null);
  assert.equal(officialPriceDiscount('seedance-2.0', { ...row('480p', 1, 'request'), maxDuration:0 }), null);
  assert.equal(officialPriceDiscount('midjourney', { ...row('标准', 0.16, 'request'), maxDuration:10 }).label, '5折');
});

test('per-request video cards show the per-second equivalent and its discount', () => {
  const context = vm.createContext({ officialPriceDiscount, priceComparisonRow, requestPricePerSecond, esc:String, creditText:String, modelIcon:() => '' });
  vm.runInContext(app.slice(app.indexOf('const priceUnitLabels ='), app.indexOf('function renderModelPrices(')), context);
  const fromRoute = context.modelPriceCard('minimax-h3-15s', [{ ...row('480p', 1.5, 'request'), maxDuration:15 }], 'video');
  assert.match(fromRoute, /class="price-model-discount"[^>]*>3.1折/);
  assert.match(fromRoute, /<span class="price-model-unit">\/ 次（≈¥0\.10\/s）<\/span>/);
  const fromCapabilities = context.modelPriceCard('seedance-2.0', [row('480p', 3, 'request'), row('720p', 6, 'request')], 'video', 20);
  assert.match(fromCapabilities, /<span class="price-model-unit">\/ 次（≈¥0\.15\/s）<\/span>/);
  assert.match(fromCapabilities, /data-unit="\/ 次（≈¥0\.30\/s）"/);
  assert.doesNotMatch(context.modelPriceCard('midjourney', [row('标准', 0.4, 'request')], 'image', 20), /≈/);
});

test('price catalog places music after images and hides speech even when it is the only category', () => {
  const body = {};
  const context = vm.createContext({ state:{ config:{} }, $:() => body, videoModelOptions:() => [], modelPriceCard:id => id });
  vm.runInContext(app.slice(app.indexOf('function catalogPriceItems('), app.indexOf('const modelPriceAutoOpenKey')), context);
  const speech = { ...row('标准', 0.2, 'character'), available:true, kind:'audio', modelId:'speech-2.8-hd' };
  context.renderModelPrices([
    speech,
    { ...speech, modelId:'suno-v6.1', unit:'song' },
    { ...speech, kind:'image', modelId:'gpt-image-2', unit:'request' },
    { ...speech, kind:'video', modelId:'seedance-2.0', unit:'second' }
  ]);
  assert.match(body.innerHTML, /视频模型.*图像模型.*音乐模型.*按首计费.*suno-v6\.1/);
  assert.doesNotMatch(body.innerHTML, /语音模型|speech-2/);
  context.renderModelPrices([speech]);
  assert.match(body.innerHTML, /暂时没有可用的模型价格/);
});

test('HappyWan cards compare with Wan 3.0 list prices and HappyWan 特价 is compared over 45 seconds', () => {
  assert.equal(officialPriceDiscount('happywan', row('720p', .30)).label, '5折');
  assert.match(officialPriceDiscount('happywan', row('1080p', .60)).detail, /Wan 3.0（北京）.*¥1\.20\/秒/);
  const value = officialPriceDiscount('happywan-value', { ...row('480p', 4.5, 'request'), maxDuration:15 });
  assert.equal(value.label, '3.4折');
  assert.match(value.detail, /每次 ¥4\.50，按最长 45 秒折算约 ¥0\.10\/秒。$/);
  const context = vm.createContext({ officialPriceDiscount, priceComparisonRow, requestPricePerSecond, esc:String, creditText:String, modelIcon:() => '' });
  vm.runInContext(app.slice(app.indexOf('const priceUnitLabels ='), app.indexOf('function renderModelPrices(')), context);
  const html = context.modelPriceCard('happywan-value', [{ ...row('480p', 4.5, 'request'), maxDuration:15, label:'HappyWan 特价' }, { ...row('720p', 9, 'request'), maxDuration:15, label:'HappyWan 特价' }], 'video');
  assert.match(html, /class="price-model-discount"[^>]*>3.4折<\/span><\/header>/);
  assert.match(html, /≈¥0\.10\/s/);
  assert.match(html, /data-discount="3.4折"/);
});
