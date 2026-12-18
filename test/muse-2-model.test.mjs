import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, publicModelPrices, modelRouteQualities } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { isValueVideoTask } from '../services/generation-retry.mjs';
import { officialPriceDiscount } from '../public/state/official-model-prices.js';
import { defaultVideoDuration } from '../public/features/generation/video-defaults.js';
import { modelLogoUrl } from '../public/components/model-logo.js';
import { billsReferenceVideoSeconds } from '../lib/video-capabilities.mjs';

for (const [modelId, label] of [['muse-2.0', 'Muse 2.0'], ['muse-2.0-value', 'Muse 2.0 特价']]) {
  test(`${label} follows Meta's spec: 720p only, 4–30 seconds, six ratios, 20 images, 5 videos and 5 audio clips`, async () => {
    resetForTests();
    openDatabase({ file: ':memory:' });
    const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'muse-2-test-secret';
    try {
      ensureDefaultModelRoutes();
      assert.deepEqual(modelRouteQualities(modelId), ['720p']);
      assert.ok(modelControl(modelId).enabled);
      // Without a configured route the model stays hidden from users.
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
      const credential = createModelRouteCredential({ channelName: 'YK', label, provider: 'yk', adapterType: 'yk-video', baseUrl: 'https://yk.example.com', apiKey: 'muse-2-yk-key' });
      assert.throws(() => createModelRoute({ logicalModelId: modelId, quality: '1080p', credentialId: credential.id, upstreamModelId: `${modelId}-1080p`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }), /分辨率无效/);
      const routes = [createModelRoute({ logicalModelId: modelId, quality: '720p', credentialId: credential.id, upstreamModelId: 'muse-video-2.0', priority: 1, costYuan: 0.1, salePriceYuan: 0.2 })];
      assert.deepEqual(routes[0].durations, Array.from({ length: 27 }, (_, index) => index + 4));
      assert.deepEqual(routes[0].capabilities.ratios, ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
      await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });

      const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
      assert.equal(model.label, label);
      assert.equal(model.iconKey, 'meta');
      assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'REFERENCE']);
      for (const mode of model.modes) {
        assert.deepEqual(mode.qualityOptions, ['720p']);
        assert.deepEqual(mode.durations, Array.from({ length: 27 }, (_, index) => index + 4));
        assert.deepEqual(mode.aspectRatios, ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
      }
      const reference = model.modes.find(mode => mode.generationType === 'REFERENCE');
      assert.equal(reference.maxImages, 20);
      assert.deepEqual(reference.referenceLimits, { image: 20, video: 5, audio: 5, total: 30 });
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 30, aspectRatio: '21:9', referenceCounts: { image: 20, video: 5, audio: 5 } }).id, routes[0].id);
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 10, aspectRatio: '16:9', referenceCounts: { image: 21 } }), null);
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '720p', duration: 31, aspectRatio: '16:9' }), null);
      for (const [index, quality] of ['720p'].entries()) {
        assert.equal(validateControlledVideoRequest({ modelId, quality, duration: 10 }).provider, 'route');
        assert.equal(validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality, duration: 10 }, 3).provider, 'route');
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', referenceCounts: { image: 2, video: 1, audio: 1 } }).id, routes[index].id);
        assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).label, label);
      }
      assert.throws(() => validateControlledVideoRequest({ modelId, quality: '1080p', duration: 10 }));
      assert.ok(!publicModelPrices().some(price => price.modelId === modelId && price.quality !== '720p'));
    } finally {
      closeDatabase({ checkpoint: false });
      resetForTests();
      if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
      else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
    }
  });
}

test('Muse 2.0 and its special offer are routed in the clients and listed in admin', () => {
  assert.ok(isValueVideoTask({ videoModelId: 'muse-2.0-value' }));
  assert.ok(!isValueVideoTask({ videoModelId: 'muse-2.0' }));
  assert.equal(defaultVideoDuration('muse-2.0', [4, 10, 30]), 10);
  assert.equal(defaultVideoDuration('muse-2.0-value', [4, 10, 30]), 10);
  // Compared with Meta's $0.08/s list price, converted at 7.1 CNY/USD.
  assert.equal(officialPriceDiscount('muse-2.0-value', { quality: '720p', unit: 'second', yuan: 0.285 }).label, '5折');
  // Reference video is not billed separately for Muse.
  assert.ok(!billsReferenceVideoSeconds('muse-2.0') && !billsReferenceVideoSeconds('muse-2.0-value'));
  assert.equal(modelLogoUrl('muse-2.0'), '/icons/models/meta-color.svg?v=1');
  assert.equal(modelLogoUrl('muse-2.0-value'), modelLogoUrl('muse-2.0'));
  const read = path => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const admin = read('guguadmin.js');
  assert.match(admin, /'muse-2\.0': 'Muse 2\.0'/);
  assert.match(admin, /'muse-2\.0-value': 'Muse 2\.0 特价'/);
  assert.match(admin, /const families = \[[^\]]*'kling-4\.5-value', 'muse-2\.0', 'muse-2\.0-value'/);
  for (const path of ['app.js', 'drama-studio.js']) assert.match(read(path), /'muse-2\.0','muse-2\.0-value'/);
  assert.equal(read('app.js').match(/'muse-2\.0','muse-2\.0-value'/g).length, 2);
});
