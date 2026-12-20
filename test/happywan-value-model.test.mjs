import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, publicModelPrices } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { billsReferenceVideoSeconds, VIDEO_MODEL_IDS } from '../lib/video-capabilities.mjs';
import { isValueVideoTask } from '../services/generation-retry.mjs';
import { officialPriceDiscount } from '../public/state/official-model-prices.js';

test('HappyWan 特价 is configured from admin routes like the other special-offer models', async () => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'happywan-value-test-secret';
  try {
    ensureDefaultModelRoutes();
    const credential = createModelRouteCredential({ channelName: 'UNMAU', label: 'HappyWan 特价', provider: 'unmau', adapterType: 'diw-video', baseUrl: 'https://mjnewapi.unmau.com', apiKey: 'happywan-value-test-key' });
    const routes = ['480p', '720p', '1080p'].map(quality => createModelRoute({ logicalModelId: 'happywan-value', quality, credentialId: credential.id, upstreamModelId: `happywan-value-${quality}`, durations: [5, 10, 15], priority: 1, costYuan: 0.05, salePriceYuan: 0.1 }));
    await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });

    assert.ok(modelControl('happywan-value').enabled);
    const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === 'happywan-value');
    assert.equal(model.label, 'HappyWan 特价');
    assert.equal(model.iconKey, 'wan');
    assert.match(model.description, /按次计费/);
    assert.match(model.description, /参考视频时长按相同单价另计/);
    for (const mode of model.modes) assert.deepEqual(mode.qualityOptions, ['480p', '720p', '1080p']);
    for (const route of routes) {
      const request = validateControlledVideoRequest({ modelId: 'happywan-value', quality: route.quality, duration: 10 });
      assert.equal(request.provider, 'route');
      assert.equal(selectModelRoute({ logicalModelId: 'happywan-value', quality: route.quality, duration: 10, aspectRatio: '16:9' }).id, route.id);
      assert.equal(publicModelPrices().find(price => price.modelId === 'happywan-value' && price.quality === route.quality).label, 'HappyWan 特价');
    }
  } finally {
    closeDatabase({ checkpoint: false });
    resetForTests();
    if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
  }
});

test('HappyWan 特价 keeps reference video billing, the long retry window and the HappyWan price baseline', () => {
  assert.ok(billsReferenceVideoSeconds(VIDEO_MODEL_IDS.HAPPYWAN_VALUE));
  assert.ok(isValueVideoTask({ videoModelId: 'happywan-value' }));
  const read = path => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  assert.match(read('app.js'), /referenceVideoBilledModelIds = new Set\(\['happywan','happywan-value'\]\)/);
  assert.match(read('state/official-model-prices.js'), /'happywan-value':'happywan'/);
  assert.match(read('guguadmin.js'), /'happywan', 'happywan-value', 'kling-4\.0'/);
  assert.match(read('components/model-logo.js'), /'happywan-value': 'qwen-color'/);
  assert.equal(typeof officialPriceDiscount, 'function');
});
