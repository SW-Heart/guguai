import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, publicModelPrices, modelRouteQualities, listModelRoutes } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { isValueVideoTask } from '../services/generation-retry.mjs';
import { officialPriceDiscount } from '../public/state/official-model-prices.js';
import { defaultVideoDuration } from '../public/features/generation/video-defaults.js';
import { modelLogoUrl } from '../public/components/model-logo.js';
import { billsReferenceVideoSeconds } from '../lib/video-capabilities.mjs';
import { loadPromptOptimizationGuidance } from '../lib/prompt-optimization.mjs';

const durations = Array.from({ length: 42 }, (_, index) => index + 4);
const models = [
  { id: 'seedance-2.6', label: 'Seedance 2.6', qualities: ['720p', '1080p', '4k'] },
  { id: 'seedance-2.6-value', label: 'Seedance 2.6 特价', qualities: ['720p', '1080p', '4k'] },
  { id: 'seedance-2.6-flash', label: 'Seedance 2.6 Flash', qualities: ['720p', '1080p'] },
  { id: 'seedance-2.6-flash-value', label: 'Seedance 2.6 Flash 特价', qualities: ['720p', '1080p'] },
];

for (const { id: modelId, label, qualities } of models) {
  test(`${label} is configured through admin routes at ${qualities.join(', ')}, 4–45 seconds, 50 images, 10 videos and 10 audio clips`, async () => {
    resetForTests();
    openDatabase({ file: ':memory:' });
    const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'seedance-26-test-secret';
    try {
      ensureDefaultModelRoutes();
      assert.deepEqual(modelRouteQualities(modelId), qualities);
      assert.ok(modelControl(modelId).enabled);
      assert.equal(listModelRoutes().filter(route => route.logicalModelId === modelId).length, 0);
      // Without a configured route the model stays hidden from users.
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
      const credential = createModelRouteCredential({ channelName: 'YK', label, provider: 'yk', adapterType: 'yk-video', baseUrl: 'https://yk.example.com', apiKey: 'seedance-26-yk-key' });
      assert.throws(() => createModelRoute({ logicalModelId: modelId, quality: '480p', credentialId: credential.id, upstreamModelId: `${modelId}-480p`, priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }), /分辨率无效/);
      if (!qualities.includes('4k')) assert.throws(() => createModelRoute({ logicalModelId: modelId, quality: '4k', credentialId: credential.id, upstreamModelId: `${modelId}-4k`, priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }), /分辨率无效/);
      const routes = qualities.map(quality => createModelRoute({ logicalModelId: modelId, quality, credentialId: credential.id, upstreamModelId: `${modelId}-${quality}`, priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }));
      assert.deepEqual(routes[0].durations, durations);
      assert.deepEqual(routes[0].capabilities.ratios, ['16:9', '9:16', '1:1']);
      assert.deepEqual([routes[0].capabilities.image, routes[0].capabilities.video, routes[0].capabilities.audio], [50, 10, 10]);
      await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });

      const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
      assert.equal(model.label, label);
      assert.equal(model.iconKey, 'bytedance');
      assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'REFERENCE']);
      for (const mode of model.modes) {
        assert.deepEqual(mode.qualityOptions, qualities);
        assert.deepEqual(mode.durations, durations);
      }
      const reference = model.modes.find(mode => mode.generationType === 'REFERENCE');
      assert.equal(reference.maxImages, 50);
      assert.deepEqual(reference.referenceLimits, { image: 50, video: 10, audio: 10, total: 70 });
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 45, aspectRatio: '16:9', referenceCounts: { image: 50, video: 10, audio: 10 } }).id, routes[0].id);
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 10, aspectRatio: '16:9', referenceCounts: { image: 51 } }), null);
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 46, aspectRatio: '16:9' }), null);
      for (const [index, quality] of qualities.entries()) {
        assert.equal(validateControlledVideoRequest({ modelId, quality }).duration, 15);
        assert.equal(validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality, duration: 30 }, 3).provider, 'route');
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 30, aspectRatio: '9:16', referenceCounts: { image: 2, video: 1, audio: 1 } }).id, routes[index].id);
        assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).label, label);
      }
      assert.throws(() => validateControlledVideoRequest({ modelId, quality: '480p', duration: 10 }));
      assert.deepEqual(publicModelPrices().filter(price => price.modelId === modelId).map(price => price.quality), qualities);
    } finally {
      closeDatabase({ checkpoint: false });
      resetForTests();
      if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
      else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
    }
  });
}

const row = (quality, yuan) => ({ quality, yuan, unit: 'second', credits: yuan * 10 });
test('price cards compare Seedance 2.6 and 2.6 Flash with the official prices', () => {
  assert.equal(officialPriceDiscount('seedance-2.6', row('720p', 0.755)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.6', row('1080P', 1.87)).label, '5折');
  assert.match(officialPriceDiscount('seedance-2.6', row('4k', 3)).detail, /¥6\.03\/秒.*2026-12-18/);
  assert.equal(officialPriceDiscount('seedance-2.6-flash', row('720p', 0.3)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.6-flash', row('1080p', 0.61)).label, '5折');
  // Special offers compare against the same official price as the full model.
  assert.equal(officialPriceDiscount('seedance-2.6-value', row('720p', 0.755)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.6-flash-value', row('1080p', 0.61)).label, '5折');
  assert.equal(officialPriceDiscount('seedance-2.6-flash-value', row('4k', 0.1)), null);
  // Sold per request: 7.56 yuan for 5 seconds is the official 720p rate, not a discount.
  assert.equal(officialPriceDiscount('seedance-2.6', { quality: '720p', unit: 'request', yuan: 7.56, maxDuration: 5 }), null);
});

test('Seedance 2.6 models are routed in the clients, listed in admin and use the Seedance writing guide', async () => {
  for (const { id } of models) {
    assert.equal(isValueVideoTask({ videoModelId: id }), id.endsWith('-value'));
    assert.equal(defaultVideoDuration(id, durations), 15);
    assert.equal(modelLogoUrl(id), '/icons/models/bytedance-color.svg?v=1');
    assert.ok(!billsReferenceVideoSeconds(id));
    const guidance = await loadPromptOptimizationGuidance({ modelId: id, mode: 'TEXT' });
    assert.match(JSON.stringify(guidance), /seedance-25-writing/);
  }
  const read = path => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const admin = read('guguadmin.js');
  for (const { id, label } of models) assert.ok(admin.includes(`'${id}': '${label}'`));
  assert.match(admin, /const families = \[[^\]]*'seedance-2\.6', 'seedance-2\.6-value', 'seedance-2\.6-flash', 'seedance-2\.6-flash-value'/);
  assert.match(admin, /'seedance-2\.6-flash': \['720p', '1080p'\]/);
  for (const path of ['app.js', 'drama-studio.js']) assert.match(read(path), /'seedance-2\.6','seedance-2\.6-value','seedance-2\.6-flash','seedance-2\.6-flash-value'/);
});
