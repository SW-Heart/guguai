import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, publicModelPrices, modelRouteQualities } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { isValueVideoTask } from '../services/generation-retry.mjs';
import { modelLogoUrl } from '../public/components/model-logo.js';
import { createRoutedProvider } from '../providers/routed.mjs';

for (const [modelId, label] of [['kling-4.5', 'Kling 4.5'], ['kling-4.5-value', 'Kling 4.5 特价']]) {
  test(`${label} offers text and up to 6 reference images at 480p and 1080p on any channel`, async () => {
    resetForTests();
    openDatabase({ file: ':memory:' });
    const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'kling-45-test-secret';
    try {
      ensureDefaultModelRoutes();
      assert.deepEqual(modelRouteQualities(modelId), ['480p', '1080p']);
      assert.ok(modelControl(modelId).enabled);
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
      const credential = createModelRouteCredential({ channelName: 'DIW', label, provider: 'diw', adapterType: 'diw-video', baseUrl: 'https://diw.example.com', apiKey: 'kling-45-diw-key' });
      assert.throws(() => createModelRoute({ logicalModelId: modelId, quality: '720p', credentialId: credential.id, upstreamModelId: `${modelId}-720p`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }), /分辨率无效/);
      const routes = ['480p', '1080p'].map(quality => createModelRoute({ logicalModelId: modelId, quality, credentialId: credential.id, upstreamModelId: `${modelId}-${quality}`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }));
      await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });

      const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
      assert.equal(model.label, label);
      assert.equal(model.iconKey, 'kling');
      assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'REFERENCE']);
      for (const mode of model.modes) assert.deepEqual(mode.qualityOptions, ['480p', '1080p']);
      const reference = model.modes.find(mode => mode.generationType === 'REFERENCE');
      assert.equal(reference.maxImages, 6);
      assert.deepEqual(reference.referenceLimits, { image: 6, video: 0, audio: 0, total: 6 });
      for (const [index, quality] of ['480p', '1080p'].entries()) {
        assert.equal(validateControlledVideoRequest({ modelId, quality, duration: 10 }).provider, 'route');
        assert.equal(validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality, duration: 10 }, 6).provider, 'route');
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', referenceCounts: { image: 2 } }).id, routes[index].id);
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', referenceCounts: { image: 7 } }), null);
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', referenceCounts: { image: 1, video: 1 } }), null);
        assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).label, label);
      }
      assert.ok(!publicModelPrices().some(price => price.modelId === modelId && price.quality === '720p'));
      assert.throws(() => validateControlledVideoRequest({ modelId, quality: '720p', duration: 10 }));
      assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality: '1080p', duration: 10 }, 7));
      assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality: '1080p', duration: 10 }, 2), /不支持首尾帧模式/);
    } finally {
      closeDatabase({ checkpoint: false });
      resetForTests();
      if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
      else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
    }
  });
}

test('Kling 4.5 images go out as the usual image list of each channel', () => {
  const fn = () => {};
  const provider = createRoutedProvider({ fetchJson: fn, sleep: fn, routeCredential: () => 'key', videoPollRemainingMs: fn, videoPollRequestSignal: fn, videoPollTimeoutError: fn, videoPollStartedAt: fn, videoMaxPollDurationMs: 1000, notifyVideoProgress: fn, upstreamRequestErrorDetail: fn, isDefinitiveSubmitRejection: fn, errorMessage: fn });
  const images = ['https://cdn.test/1.png', 'https://cdn.test/2.png'];
  const task = { videoModelId: 'kling-4.5', model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: 10, quality: '1080p', aspectRatio: '16:9', generationType: 'REFERENCE', referenceLimits: { image: 6, video: 0, audio: 0 } };
  assert.deepEqual(provider.payload({ ...task, routeAdapter: 'diw-video' }, { images, videos: [], audios: [] }).images, images);
  const yk = provider.payload({ ...task, routeAdapter: 'yk-video' }, { images, videos: [], audios: [] });
  assert.equal(yk.generation_mode, 'reference');
  assert.deepEqual(yk.media, [{ type: 'image', label: '图片1', url: images[0] }, { type: 'image', label: '图片2', url: images[1] }]);
});

test('Kling 4.5 and its special offer are routed in the clients, listed in admin and share the Kling logo', () => {
  assert.ok(isValueVideoTask({ videoModelId: 'kling-4.5-value' }));
  assert.ok(!isValueVideoTask({ videoModelId: 'kling-4.5' }));
  const read = path => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const admin = read('guguadmin.js');
  assert.match(admin, /'kling-4\.5': 'Kling 4\.5'/);
  assert.match(admin, /'kling-4\.5-value': 'Kling 4\.5 特价'/);
  assert.match(admin, /const families = \[[^\]]*'kling-4\.0', 'kling-4\.5', 'kling-4\.5-value'/);
  assert.match(admin, /'kling-4\.5': \['480p', '1080p'\], 'kling-4\.5-value': \['480p', '1080p'\]/);
  for (const path of ['app.js', 'drama-studio.js']) assert.match(read(path), /'kling-4\.5','kling-4\.5-value'/);
  assert.match(admin, /\['kling-4\.5', 'kling-4\.5-value'\]\.includes\(selectedModelId\) \? \(kind === 'image' \? 6 : 0\)/);
  assert.match(read('state/official-model-prices.js'), /'kling-4\.5-value':'kling-4\.5'/);
  assert.equal(modelLogoUrl('kling-4.5'), modelLogoUrl('kling-4.0'));
  assert.equal(modelLogoUrl('kling-4.5-value'), modelLogoUrl('kling-4.0'));
});
