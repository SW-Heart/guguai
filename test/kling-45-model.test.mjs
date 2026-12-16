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
  test(`${label} offers text and first/last frame at 480p and 1080p, with frames only on YK lines`, async () => {
    resetForTests();
    openDatabase({ file: ':memory:' });
    const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'kling-45-test-secret';
    try {
      ensureDefaultModelRoutes();
      assert.deepEqual(modelRouteQualities(modelId), ['480p', '1080p']);
      assert.ok(modelControl(modelId).enabled);
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
      const diw = createModelRouteCredential({ channelName: 'DIW', label, provider: 'diw', adapterType: 'diw-video', baseUrl: 'https://diw.example.com', apiKey: 'kling-45-diw-key' });
      assert.throws(() => createModelRoute({ logicalModelId: modelId, quality: '720p', credentialId: diw.id, upstreamModelId: `${modelId}-720p`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }), /分辨率无效/);
      const diwRoutes = ['480p', '1080p'].map(quality => createModelRoute({ logicalModelId: modelId, quality, credentialId: diw.id, upstreamModelId: `${modelId}-${quality}`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }));
      const probe = routes => checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });
      await probe(diwRoutes);

      // A line that cannot take frames offers text only.
      let model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
      assert.equal(model.label, label);
      assert.equal(model.iconKey, 'kling');
      assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT']);
      assert.equal(selectModelRoute({ logicalModelId: modelId, quality: '1080p', duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 1 } }), null);

      const yk = createModelRouteCredential({ channelName: 'YK', label, provider: 'yk', adapterType: 'yk-video', baseUrl: 'https://yk.example.com', apiKey: 'kling-45-yk-key' });
      const ykRoutes = ['480p', '1080p'].map(quality => createModelRoute({ logicalModelId: modelId, quality, credentialId: yk.id, upstreamModelId: `yk-${modelId}-${quality}`, durations: [5, 10, 15], priority: 2, costYuan: 0.1, salePriceYuan: 0.2 }));
      await probe(ykRoutes);
      model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
      assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'FIRST&LAST']);
      for (const mode of model.modes) assert.deepEqual(mode.qualityOptions, ['480p', '1080p']);
      const frames = model.modes.find(mode => mode.generationType === 'FIRST&LAST');
      assert.deepEqual([frames.minImages, frames.maxImages], [1, 2]);
      assert.deepEqual(frames.referenceLimits, { image: 2, video: 0, audio: 0, total: 2 });

      for (const [index, quality] of ['480p', '1080p'].entries()) {
        assert.equal(validateControlledVideoRequest({ modelId, quality, duration: 10 }).provider, 'route');
        assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'TEXT' }).id, diwRoutes[index].id);
        for (const image of [1, 2]) {
          assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image } }).id, ykRoutes[index].id);
          assert.equal(validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality, duration: 10 }, image).generationType, 'FIRST&LAST');
        }
        assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).label, label);
      }
      assert.ok(!publicModelPrices().some(price => price.modelId === modelId && price.quality === '720p'));
      assert.throws(() => validateControlledVideoRequest({ modelId, quality: '720p', duration: 10 }));
      assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality: '1080p', duration: 10 }, 1), /不支持参考元素模式/);
      assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality: '1080p', duration: 10 }, 3));
    } finally {
      closeDatabase({ checkpoint: false });
      resetForTests();
      if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
      else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
    }
  });
}

test('YK sends one image as first_frame and two as first_last_frame, without videos or audio', () => {
  const fn = () => {};
  const provider = createRoutedProvider({ fetchJson: fn, sleep: fn, routeCredential: () => 'key', videoPollRemainingMs: fn, videoPollRequestSignal: fn, videoPollTimeoutError: fn, videoPollStartedAt: fn, videoMaxPollDurationMs: 1000, notifyVideoProgress: fn, upstreamRequestErrorDetail: fn, isDefinitiveSubmitRejection: fn, errorMessage: fn });
  const task = { routeAdapter: 'yk-video', model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: '10', quality: '1080p', aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceLimits: { image: 9, video: 3, audio: 3 } };
  const refs = images => ({ images, videos: ['https://cdn.test/v.mp4'], audios: ['https://cdn.test/a.wav'] });
  assert.deepEqual(provider.payload(task, refs(['https://cdn.test/first.png'])), { model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: 10, resolution: '1080p', ratio: '16:9', sound: true, generation_mode: 'first_frame', media: [{ type: 'image', label: '图片1', url: 'https://cdn.test/first.png' }] });
  assert.deepEqual(provider.payload(task, refs(['https://cdn.test/first.png', 'https://cdn.test/last.png'])), { model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: 10, resolution: '1080p', ratio: '16:9', sound: true, generation_mode: 'first_last_frame', media: [{ type: 'image', label: '图片1', url: 'https://cdn.test/first.png' }, { type: 'image', label: '图片2', url: 'https://cdn.test/last.png' }] });
  assert.throws(() => provider.payload({ ...task, routeAdapter: 'diw-video' }, refs(['https://cdn.test/first.png'])), /不支持首帧或首尾帧/);
  assert.equal(provider.payload({ ...task, generationType: 'TEXT' }, { images: [], videos: [], audios: [] }).generation_mode, undefined);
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
  assert.match(read('app.js'), /function videoShowsFrameSlots\(mode=videoGenerationParameters\(\)\.mode\) \{\n  return mode === 'FIRST&LAST' \|\| \(supportsVideoFirstLast\(\) && !supportsVideoMode\('REFERENCE'\)\);/);
  assert.match(read('state/official-model-prices.js'), /'kling-4\.5-value':'kling-4\.5'/);
  assert.equal(modelLogoUrl('kling-4.5'), modelLogoUrl('kling-4.0'));
  assert.equal(modelLogoUrl('kling-4.5-value'), modelLogoUrl('kling-4.0'));
});
