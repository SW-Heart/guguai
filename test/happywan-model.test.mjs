import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, updateModelRoute, modelRouteCharge, publicModelPrices, publicRoutePriceVersion } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { billsReferenceVideoSeconds, VIDEO_MODEL_IDS } from '../lib/video-capabilities.mjs';
import { createGenerationRouteHandler } from '../server/routes/generations.mjs';

async function withRoutes(run) {
  resetForTests();
  openDatabase({ file: ':memory:' });
  const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'happywan-test-secret';
  try {
    ensureDefaultModelRoutes();
    const credential = createModelRouteCredential({ channelName: 'UNMAU', label: 'HappyWan', provider: 'unmau', adapterType: 'diw-video', baseUrl: 'https://mjnewapi.unmau.com', apiKey: 'happywan-test-key' });
    const routes = ['480p', '720p', '1080p'].map(quality => createModelRoute({ logicalModelId: 'happywan', quality, credentialId: credential.id, upstreamModelId: `happywan-${quality}`, durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }));
    await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });
    await run({ routes });
  } finally {
    closeDatabase({ checkpoint: false });
    resetForTests();
    if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
  }
}

test('HappyWan is configured from admin routes with 480p, 720p and 1080p', async () => {
  await withRoutes(async ({ routes }) => {
    assert.ok(modelControl('happywan').enabled);
    const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === 'happywan');
    assert.equal(model.label, 'HappyWan');
    assert.equal(model.iconKey, 'wan');
    for (const mode of model.modes) assert.deepEqual(mode.qualityOptions, ['480p', '720p', '1080p']);
    for (const route of routes) {
      const request = validateControlledVideoRequest({ modelId: 'happywan', quality: route.quality, duration: 10 });
      assert.equal(request.provider, 'route');
      assert.equal(selectModelRoute({ logicalModelId: 'happywan', quality: route.quality, duration: 10, aspectRatio: '16:9' }).id, route.id);
      assert.equal(publicModelPrices().find(price => price.modelId === 'happywan' && price.quality === route.quality).label, 'HappyWan');
    }
    assert.ok(billsReferenceVideoSeconds(VIDEO_MODEL_IDS.HAPPYWAN));
    assert.ok(!billsReferenceVideoSeconds(VIDEO_MODEL_IDS.WAN_3));
  });
});

test('reference video seconds are charged at the same per-second price', async () => {
  await withRoutes(async ({ routes }) => {
    const route = selectModelRoute({ logicalModelId: 'happywan', quality: '720p', duration: 10, aspectRatio: '16:9' });
    assert.equal(modelRouteCharge(route, 10).total, 20);
    const withReference = modelRouteCharge(route, 10, { referenceVideoSeconds: 6.2 });
    assert.equal(withReference.referenceVideoSeconds, 7);
    assert.equal(withReference.referenceVideoCredits, 14);
    assert.equal(withReference.total, 34);
    assert.equal(withReference.costYuan, 1.7);
    // A per-request route spreads its price over the requested duration.
    const perRequest = updateModelRoute(routes[1].id, { billingUnit: 'request', salePriceYuan: 3 });
    const requestCharge = modelRouteCharge(perRequest, 15, { referenceVideoSeconds: 5 });
    assert.equal(requestCharge.total, 40);
  });
});

test('model quote adds reference video seconds only for HappyWan', async () => {
  await withRoutes(async () => {
    const measured = [];
    const handler = createGenerationRouteHandler({
      bodyJson: async req => req.body,
      sendJson: (res, status, value) => { res.status = status; res.value = value; },
      requireUser: () => ({ id: 'user-a' }),
      requireDesktopWorkspaceScope: () => ({ deviceId: 'device-a', workspaceId: 'workspace-a' }),
      safeId: value => String(value || ''),
      validateVideoRequest: validateControlledVideoRequest,
      validateReferenceAssets: async (_userId, ids) => (ids || []).map(String),
      referenceAssetCounts: (_userId, ids) => ({ image: 0, video: ids.length, audio: 0 }),
      billedReferenceVideoSeconds: async (_userId, modelId, ids) => { measured.push([modelId, ids]); return 9; },
      billsReferenceVideoSeconds,
      normalizeQuoteReferenceCounts: value => ({ image: 0, video: 0, audio: 0, ...value }),
      assertReferenceCountsWithinLimits: () => {},
      selectModelRoute,
      publicRoutePriceVersion,
    });
    const quote = async body => {
      const res = {};
      await handler({ method: 'POST', body }, res, new URL('http://localhost/api/model-quote'));
      return res;
    };
    const base = { modelId: 'happywan', generationType: 'REFERENCE', aspectRatio: '16:9', duration: 10, quality: '720p' };
    const estimated = await quote({ ...base, referenceAssetIds: [], referenceCounts: { video: 1 }, referenceVideoSeconds: 4.3 });
    assert.equal(estimated.status, 200);
    assert.equal(estimated.value.credits, 30);
    assert.equal(estimated.value.referenceVideoSeconds, 5);
    const uploaded = await quote({ ...base, referenceAssetIds: ['video-a'] });
    assert.equal(uploaded.value.credits, 38);
    assert.deepEqual(measured, [['happywan', ['video-a']]]);
    const withoutVideo = await quote({ ...base, generationType: 'TEXT', referenceAssetIds: [], referenceVideoSeconds: 8 });
    assert.equal(withoutVideo.value.credits, 20);
    const invalid = await quote({ ...base, referenceAssetIds: [], referenceCounts: { video: 1 }, referenceVideoSeconds: -1 }).catch(error => error);
    assert.equal(invalid.statusCode, 400);
  });
});

test('a video request that only declares reference counts is rejected before any charge', async () => {
  await withRoutes(async () => {
    const seen = [];
    const handler = createGenerationRouteHandler({
      bodyJson: async req => req.body,
      sendJson: (res, status, value) => { res.status = status; res.value = value; },
      requireUser: () => ({ id: 'user-a' }),
      requireDesktopWorkspaceScope: () => ({ deviceId: 'device-a', workspaceId: 'workspace-a' }),
      safeId: value => String(value || ''),
      validateVideoRequest: (input, count) => { seen.push(count); return validateControlledVideoRequest(input, count); },
      validateReferenceAssets: async () => { throw new Error('must not reach the reference check'); },
      ensureUserDirs: async () => {}, charLength: value => value.length, imageSizes: new Set(), imageModelIds: new Set(), fixedModels: {},
      videoModelIds: {}, legacyVideoModelIds: {}, tuziImageSizes: new Set(), tuziImageTiers: new Set(),
    });
    const body = { type: 'video', prompt: '海边散步', modelId: 'happywan', generationType: 'REFERENCE', aspectRatio: '16:9', duration: 10, quality: '720p',
      referenceAssetIds: [], referenceCounts: { video: 1 }, deferReferenceUpload: true };
    const error = await handler({ method: 'POST', headers: {}, body }, {}, new URL('http://localhost/api/generations')).then(() => null, value => value);
    assert.deepEqual(seen, [0]);
    assert.equal(error?.statusCode, 400);
  });
});
