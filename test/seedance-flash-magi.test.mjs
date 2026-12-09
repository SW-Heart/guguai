import test from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { publicVideoCapabilities, validateVideoRequest } from '../lib/video-capabilities.mjs';
import { modelControl, publicVideoCapabilitiesWithControls } from '../lib/model-controls.mjs';
import { createModelRoute, ensureDefaultModelRoutes, listModelRoutes, modelRouteQualities, publicModelPrices, selectModelRoute } from '../lib/model-routes.mjs';
import { officialPriceDiscount } from '../public/state/official-model-prices.js';
import { modelLogoUrl } from '../public/components/model-logo.js';
import { defaultVideoDuration } from '../public/features/generation/video-defaults.js';
import { isValueVideoTask, routedRetryWindowFor, valueRoutedRetryWindowMs } from '../services/generation-retry.mjs';

const models = [
  { id:'seedance-2.5-flash', label:'Seedance 2.5 Flash', iconKey:'bytedance', logo:'bytedance-color' },
  { id:'magi-2', label:'MAGI 2', iconKey:'sandai', logo:'sandai' },
  { id:'seedance-2.5-flash-value', label:'Seedance 2.5 Flash 特价', iconKey:'bytedance', logo:'bytedance-color' },
  { id:'magi-2-value', label:'MAGI 2 特价', iconKey:'sandai', logo:'sandai' },
];

test('Seedance 2.5 Flash, MAGI 2 and their special offers use admin routes at 480p, 720p and 1080p', () => {
  const originalKey = process.env.DIW_KEY;
  resetForTests();
  openDatabase({ file: ':memory:' });
  process.env.DIW_KEY = 'test-flash-magi-key';
  try {
    ensureDefaultModelRoutes();
    const catalog = publicVideoCapabilities().models;
    for (const { id, label, iconKey, logo } of models) {
      const model = catalog.find(item => item.id === id);
      assert.equal(model.label, label);
      assert.equal(model.iconKey, iconKey);
      assert.ok(model.modes.every(mode => mode.qualityOptions.join() === '480p,720p,1080p'));
      assert.deepEqual(modelRouteQualities(id), ['480p', '720p', '1080p']);
      assert.equal(modelControl(id).enabled, true);
      assert.equal(listModelRoutes().filter(route => route.logicalModelId === id).length, 0);
      assert.ok(publicModelPrices().filter(price => price.modelId === id).every(price => !price.available));
      assert.equal(publicModelPrices().find(price => price.modelId === id).label, label);
      assert.equal(modelLogoUrl(id), `/icons/models/${logo}.svg?v=1`);
      assert.equal(defaultVideoDuration(id, [5, 10, 30]), 30);

      for (const quality of ['480p', '720p', '1080p']) {
        const route = createModelRoute({ logicalModelId:id, quality, credentialId:'diw-main', upstreamModelId:`${id}-${quality}`, priority:1, durations:[5, 10, 30], costYuan:0.1, salePriceYuan:0.2 });
        sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({ id: route.id });
        assert.equal(selectModelRoute({ logicalModelId:id, quality, duration:10, aspectRatio:'16:9' }).id, route.id);
        assert.equal(validateVideoRequest({ modelId:id, generationType:'TEXT', aspectRatio:'16:9', quality }).duration, 30);
      }
      const mode = publicVideoCapabilitiesWithControls().models.find(item => item.id === id).modes.find(item => item.generationType === 'TEXT');
      assert.deepEqual(mode.qualityOptions, ['480p', '720p', '1080p']);
    }
    assert.throws(() => validateVideoRequest({ modelId:'seedance-2.5-flash', generationType:'TEXT', aspectRatio:'16:9', quality:'4k' }));
  } finally {
    closeDatabase({ checkpoint:false });
    resetForTests();
    if (originalKey === undefined) delete process.env.DIW_KEY; else process.env.DIW_KEY = originalKey;
  }
});

const row = (quality, yuan) => ({ quality, yuan, unit:'second', credits:yuan * 10 });
test('price cards compare Seedance 2.5 Flash and MAGI 2 with their official prices', () => {
  assert.equal(officialPriceDiscount('seedance-2.5-flash', row('480p', 0.22)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.5-flash', row('720P', 0.495)).label, '5折');
  assert.match(officialPriceDiscount('seedance-2.5-flash', row('720p', 0.5)).detail, /¥0\.99\/秒.*2026-12-08/);
  // Volcengine does not sell Flash at 1080p, and Sand AI sells MAGI 2 only at 1080p.
  assert.equal(officialPriceDiscount('seedance-2.5-flash', row('1080p', 0.1)), null);
  assert.equal(officialPriceDiscount('magi-2', row('480p', 0.1)), null);
  const magi = officialPriceDiscount('magi-2', row('1080p', 0.285));
  assert.equal(magi.label, '5折');
  assert.match(magi.detail, /MAGI 2 官方美元价.*¥0\.57\/秒/);
  assert.equal(officialPriceDiscount('magi-2', row('1080p', 0.6)), null);
  // Special offers compare against the same official price as the full model.
  assert.equal(officialPriceDiscount('seedance-2.5-flash-value', row('720p', 0.495)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.5-flash-value', row('1080p', 0.1)), null);
  assert.equal(officialPriceDiscount('magi-2-value', row('1080p', 0.285)).label, '5折');
});

test('special offers of Seedance 2.5 Flash and MAGI 2 keep trying channels as long as other offers', () => {
  for (const videoModelId of ['seedance-2.5-flash-value', 'magi-2-value']) {
    assert.equal(isValueVideoTask({ videoModelId }), true);
    assert.equal(routedRetryWindowFor({ videoModelId }), valueRoutedRetryWindowMs);
  }
  for (const videoModelId of ['seedance-2.5-flash', 'magi-2']) assert.equal(isValueVideoTask({ videoModelId }), false);
});
