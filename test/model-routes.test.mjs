import test from 'node:test';
import assert from 'node:assert/strict';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import {
  __test as routeTest,
  checkModelRoutes,
  consolidateSeedanceModelRoutes,
  createModelRoute,
  deleteModelRoute,
  modelRoute,
  createModelRouteCredential,
  ensureDefaultModelRoutes,
  listModelRouteChannels,
  listModelRoutes,
  availableModelRouteQualities,
  publicModelPrices,
  modelRouteCharge,
  modelRouteQualities,
  publicRoutePriceVersion,
  routeCredential,
  SEEDANCE_ROUTE_MODEL_IDS,
  selectAndClaimModelRoute,
  selectModelRoute,
  updateModelRoute,
  updateModelRouteCredential,
  updateRoutePolicy,
  withModelRouteSnapshot,
} from '../lib/model-routes.mjs';
import { publicVideoCapabilitiesWithControls } from '../lib/model-controls.mjs';
import { canvasGenerationOptions, canvasGenerationPayload, reconcileCanvasGenerationDraft } from '../public/features/drama/canvas-generation.js';
import { normalizeShotVideoParameters } from '../public/features/drama/pure.js';

const originalKeys = {};
for (const name of ['DIW_KEY', 'WJ_TJWD_KEY', 'WJ_SD_PY_900_KEY', 'CNTCN_KEY', 'AUTODL_COMFYUI_KEY', 'MODEL_ROUTE_CREDENTIAL_SECRET', 'YK_API_KEY']) originalKeys[name] = process.env[name];

function freshDb() {
  resetForTests();
  openDatabase({ file: ':memory:' });
  process.env.YK_API_KEY = 'yk-test';
  process.env.DIW_KEY = 'diw-test';
  process.env.WJ_TJWD_KEY = 'wj-test';
  process.env.WJ_SD_PY_900_KEY = 'wj-py-test';
  process.env.CNTCN_KEY = 'cntcn-test';
  process.env.AUTODL_COMFYUI_KEY = 'autodl-test';
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'model-route-test-secret';
  ensureDefaultModelRoutes();
  sql("UPDATE model_routes SET catalog_status='available'").run();
}

function cleanupDb() {
  closeDatabase({ checkpoint: false });
  resetForTests();
  for (const [name, value] of Object.entries(originalKeys)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

function createAvailableRoute(input) {
  const route = createModelRoute(input);
  sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({id:route.id});
  return route;
}

test('Seedance route selection, pricing and catalog health', async t => {
  t.beforeEach(freshDb);
  t.afterEach(cleanupDb);

  await t.test('YK channel supports every configurable model without seeding routes', async () => {
    const channel = listModelRouteChannels().find(item => item.id === 'yk-main');
    assert.equal(channel.adapterType, 'yk-video');
    assert.equal(channel.configured, true);
    assert.equal(routeCredential(channel.id), 'yk-test');
    assert.equal(listModelRoutes().some(item => item.provider === 'yk'), false);
    const models = [...new Set(publicModelPrices().map(item => item.modelId))];
    assert.ok(models.length >= 10);
    const ids = [];
    for (const logicalModelId of models) for (const quality of modelRouteQualities(logicalModelId)) {
      const route = createModelRoute({ logicalModelId, quality, credentialId:'yk-main', upstreamModelId:`custom-${logicalModelId}-${quality}`, priority:1, costYuan:0.1, salePriceYuan:0.2 });
      assert.equal(route.adapterType, 'yk-video');
      ids.push(route.id);
    }
    await checkModelRoutes({ routeIds:ids, fetchImpl:async () => new Response(JSON.stringify({data:ids.map(id => ({id:listModelRoutes().find(item => item.id === id).upstreamModelId}))})) });
    assert.ok(listModelRoutes().filter(item => ids.includes(item.id)).every(item => item.catalogStatus === 'available'));
  });

  await t.test('route video billing can switch without duration multiplying a request price', () => {
    const original = listModelRoutes().find(item => item.id === 'mmh3-480-autodl');
    assert.equal(original.billingUnit, 'second');
    const fixed = updateModelRoute(original.id, { billingUnit:'request', costYuan:2, salePriceYuan:10 });
    assert.equal(fixed.billingUnit, 'request');
    assert.equal(modelRouteCharge(fixed, 5).costYuan, 2);
    assert.equal(modelRouteCharge(fixed, 15).costYuan, 2);
    assert.equal(modelRouteCharge(fixed, 5).total, 100);
    assert.equal(modelRouteCharge(fixed, 15).total, 100);
    assert.equal(modelRouteCharge(fixed, 15).quantity, 1);
    assert.equal(publicModelPrices().find(item => item.modelId === original.logicalModelId && item.quality === original.quality).unit, 'request');
    const preserved = updateModelRoute(original.id, { priority:original.priority });
    assert.equal(preserved.billingUnit, 'request');
    const seconds = updateModelRoute(original.id, { billingUnit:'second', salePriceYuan:0.5 });
    assert.equal(modelRouteCharge(seconds, 5).total, 25);
    assert.equal(modelRouteCharge(seconds, 5).costYuan, 10);
    assert.equal(modelRouteCharge(seconds, 15).costYuan, 30);
    assert.equal(modelRouteCharge(seconds, 15).total, 75);
    assert.equal(modelRouteCharge(original, 15).total, 7.5);
    assert.throws(() => updateModelRoute(original.id, { billingUnit:'invalid' }), { statusCode:400 });
  });

  await t.test('deleting a route resets forced selection and survives default initialization', () => {
    const route = listModelRoutes().find(item => item.logicalModelId.startsWith('seedance'));
    updateRoutePolicy(route.logicalModelId, route.quality, route.id);
    assert.throws(() => deleteModelRoute(route.id, { expectedVersion: route.version + 1 }), { statusCode: 409 });
    assert.ok(listModelRoutes().some(item => item.id === route.id));
    deleteModelRoute(route.id, { expectedVersion: route.version });
    assert.equal(sql('SELECT forced_route_id FROM model_route_policies WHERE logical_model_id=:modelId AND quality=:quality').get({ modelId: route.logicalModelId, quality: route.quality }).forced_route_id, null);
    ensureDefaultModelRoutes();
    assert.ok(!listModelRoutes().some(item => item.id === route.id));
    assert.ok(selectModelRoute({ logicalModelId: route.logicalModelId, quality: route.quality, duration: route.durationSeconds, aspectRatio: '16:9' }).id !== route.id);
    assert.equal(sql("SELECT COUNT(*) AS count FROM audit_events WHERE action='model_route.delete'").get().count, 1);
    assert.throws(() => deleteModelRoute(route.id, { expectedVersion: route.version }), { statusCode: 404 });
  });

  await t.test('seeds all priority routes and calculates the exact 20% markup', () => {
    assert.equal(listModelRoutes().length, 27);
    assert.equal(routeTest.saleMicroFromCostFen(215), 25_800_000);
    const selected = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '480p', duration: 15, aspectRatio: '16:9' });
    assert.equal(selected.id, 'sd20-480-diw-nd');
    assert.equal(selected.salePriceYuan, 0.172);
    assert.equal(selected.salePriceCredits, 1.72);
    const fast = selectModelRoute({ logicalModelId: 'seedance-2.0-fast', quality: '720p', duration: 15, aspectRatio: '16:9' });
    assert.equal(fast.id, 'sd20-fast-720-diw-ed');
    assert.equal(fast.provider, 'diw');
    assert.equal(fast.upstreamModelId, 'ed-seedance 2.0 fast 720p');
    assert.equal(fast.costYuan, 0.1);
    assert.equal(fast.salePriceYuan, 0.12);
    assert.equal(fast.salePriceCredits, 1.2);
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '720p').yuan, 0.24);
    const priced = publicModelPrices().find(item => item.modelId === 'seedance-2.0' && item.quality === '480p');
    const durations = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '480p', aspectRatio: '16:9', availableOnly: true }).durations;
    assert.deepEqual([priced.duration, priced.maxDuration], [durations[0], durations.at(-1)], 'public prices expose the full supported duration range');
  });

  await t.test('Seedance Mini uses configured routes, durations, prices and fallback independently', () => {
    const modelId = 'seedance-2.0-mini';
    const visible = () => publicVideoCapabilitiesWithControls().models.find(model => model.id === modelId);
    assert.equal(visible(), undefined);
    const primary = createAvailableRoute({ logicalModelId:modelId, quality:'1080p', credentialId:'diw-main', upstreamModelId:'mini-primary', durations:[5,10,15], priority:1, costYuan:0.5, salePriceYuan:1 });
    const fallback = createAvailableRoute({ logicalModelId:modelId, quality:'1080p', credentialId:'wj-tjwd', upstreamModelId:'mini-fallback', durations:[5,10], priority:2, costYuan:0.6, salePriceYuan:1.2 });
    assert.equal(visible().label, 'Seedance 2.0 Mini');
    for (const mode of visible().modes) {
      assert.deepEqual(mode.qualityOptions, ['1080p']);
      assert.deepEqual(mode.durations, [5,10,15]);
    }
    const request = { logicalModelId:modelId, quality:'1080p', duration:10, aspectRatio:'16:9' };
    for (const image of [0,9]) assert.equal(selectModelRoute({ ...request, referenceCounts:{image,video:3,audio:3} }).id, primary.id);
    const price = publicModelPrices().find(item => item.modelId === modelId && item.quality === '1080p');
    assert.equal(price.label, 'Seedance 2.0 Mini');
    assert.equal(price.yuan, 1);
    assert.equal(modelRouteCharge(primary, 10).total, 100);
    updateRoutePolicy(modelId, '1080p', fallback.id);
    assert.equal(selectModelRoute(request).id, fallback.id);
    updateModelRoute(fallback.id, { adminEnabled:false }, { expectedVersion:fallback.version });
    assert.equal(selectModelRoute(request).id, primary.id);
    updateModelRoute(primary.id, { adminEnabled:false }, { expectedVersion:primary.version });
    assert.equal(visible(), undefined);
  });

  await t.test('balanced policy sends each job to the least busy channel at the quoted price and retries any untried channel', () => {
    const modelId = 'minimax-h3-15s';
    const base = sql("SELECT id FROM model_routes WHERE logical_model_id=:modelId AND quality='480p'").get({ modelId }).id;
    const baseRoute = listModelRoutes().find(item => item.id === base);
    const second = createAvailableRoute({ logicalModelId:modelId, quality:'480p', credentialId:'autodl-main', upstreamModelId:'minimax_h3_zm_u08', durations:[4,5,6,7,8,9,10,11,12,13,14,15], priority:2, costYuan:0.04, salePriceYuan:baseRoute.salePriceYuan });
    const pricier = createAvailableRoute({ logicalModelId:modelId, quality:'480p', credentialId:'autodl-main', upstreamModelId:'minimax_h3_other', durations:[5], priority:3, costYuan:0.04, salePriceYuan:9 });
    const request = { logicalModelId:modelId, quality:'480p', duration:5, aspectRatio:'9:16', referenceCounts:{ image:1 } };
    routeTest.clearRouteReservations();
    // Priority mode keeps sending everything to the first channel.
    assert.equal(selectAndClaimModelRoute(request).id, base);
    assert.equal(selectAndClaimModelRoute(request).id, base);
    assert.throws(() => updateRoutePolicy(modelId, '480p', '', { strategy:'random' }), /选路方式无效/);
    const policy = updateRoutePolicy(modelId, '480p', base, { strategy:'balanced' });
    assert.equal(policy.strategy, 'balanced');
    assert.equal(policy.forcedRouteId, '');
    routeTest.clearRouteReservations();
    const quote = selectModelRoute(request);
    assert.equal(quote.id, base, 'quotes come from the first channel');
    // Jobs arriving together, before any is saved, spread over every channel,
    // the first channel first; each is charged the quoted price.
    const burst = Array.from({ length:6 }, () => selectAndClaimModelRoute(request));
    assert.deepEqual(burst.map(route => route.id), [base, second.id, pricier.id, base, second.id, pricier.id]);
    for (const route of burst) {
      assert.equal(publicRoutePriceVersion(route), publicRoutePriceVersion(quote));
      assert.equal(modelRouteCharge(route, 5).totalMicro, modelRouteCharge(quote, 5).totalMicro);
    }
    assert.equal(modelRouteCharge(burst[2], 5).unitCostYuan, 0.04, 'the cost is that of the channel doing the work');
    // Saved jobs in progress count instead of reservations; finished and long
    // stuck jobs do not count.
    routeTest.clearRouteReservations();
    sql(`INSERT INTO users(id, username, password_hash, created_at, doc_json) VALUES('lb-user', 'lb-user', 'hash', 'now', '{}')`).run();
    const at = new Date().toISOString();
    const stuck = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
    const job = (id, routeId, status = 'running', createdAt = at) => sql(`INSERT INTO generations(id, user_id, type, status, created_at, updated_at, doc_json) VALUES(:id, 'lb-user', 'video', :status, :createdAt, :createdAt, :doc)`).run({ id, status, createdAt, doc:JSON.stringify({ routeId }) });
    job('lb-0', base); job('lb-1', base); job('lb-2', second.id); job('lb-3', pricier.id, 'queued');
    job('lb-4', second.id, 'completed'); job('lb-5', second.id, 'running', stuck);
    assert.equal(selectAndClaimModelRoute(request).id, second.id, 'ties go to the higher priority channel');
    assert.equal(selectAndClaimModelRoute(request).id, pricier.id);
    assert.equal(selectAndClaimModelRoute(request).id, base);
    // A retry after the second channel failed may go back to a higher-priority one.
    routeTest.clearRouteReservations();
    assert.equal(selectAndClaimModelRoute({ ...request, excludeRouteIds:[second.id], afterPriority:2 }).id, pricier.id);
    assert.equal(selectAndClaimModelRoute({ ...request, excludeRouteIds:[second.id, pricier.id], afterPriority:3 }).id, base);
    assert.equal(updateRoutePolicy(modelId, '480p', '', { strategy:'priority' }).strategy, 'priority');
    assert.equal(selectAndClaimModelRoute(request).id, base);
    sql("DELETE FROM generations WHERE user_id='lb-user'").run();
    routeTest.clearRouteReservations();
  });

  await t.test('Seedance 2.5 1080p appears only with an available configured route', () => {
    const qualities = modelId => publicVideoCapabilitiesWithControls().models.find(model => model.id === modelId).modes.map(mode => mode.qualityOptions);
    assert.ok(qualities('seedance-2.5').every(options => !options.includes('1080p')));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '1080p').available, false);
    const route = createAvailableRoute({ logicalModelId:'seedance-2.5', quality:'1080p', credentialId:'diw-main', upstreamModelId:'seedance-2.5-1080p-test', priority:1, costYuan:10, salePriceYuan:12 });
    assert.ok(qualities('seedance-2.5').every(options => options.includes('1080p')));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '1080p').yuan, 12);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'1080p', duration:30, aspectRatio:'16:9' }).id, route.id);
    updateRoutePolicy('seedance-2.5', '1080p', route.id);
    updateModelRoute(route.id, { adminEnabled:false }, { expectedVersion:route.version });
    assert.ok(qualities('seedance-2.5').every(options => !options.includes('1080p')));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '1080p').available, false);
    assert.throws(() => createModelRoute({ logicalModelId:'seedance-2.0-fast', quality:'1080p', credentialId:'diw-main', upstreamModelId:'invalid-1080p', priority:1, costYuan:1, salePriceYuan:2 }), { statusCode:400 });
  });

  await t.test('Seedance 2.0 hides a resolution when its routes are unavailable', () => {
    assert.ok(availableModelRouteQualities('seedance-2.0').includes('480p'));
    for (const route of listModelRoutes().filter(item => item.logicalModelId === 'seedance-2.0' && item.quality === '480p')) {
      updateModelRoute(route.id, { adminEnabled:false }, { expectedVersion:route.version });
    }
    const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === 'seedance-2.0');
    assert.ok(model.modes.every(mode => !mode.qualityOptions.includes('480p')));
    assert.ok(model.modes.every(mode => mode.qualityOptions.includes('720p')));
  });

  await t.test('Seedance 2.0 shares 1080p routes across text and reference requests', () => {
    const mode = type => publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.0')?.modes.find(mode => mode.generationType === type) || {qualityOptions:[]};
    const price = () => publicModelPrices().find(item => item.modelId === 'seedance-2.0' && item.quality === '1080p');
    assert.ok(!mode('TEXT').qualityOptions.includes('1080p'));
    assert.ok(!mode('REFERENCE').qualityOptions.includes('1080p'));
    const route = createAvailableRoute({ logicalModelId:SEEDANCE_ROUTE_MODEL_IDS.TEXT, quality:'1080p', credentialId:'diw-main', upstreamModelId:'sd20-1080p', durations:[5,10,15], priority:1, costYuan:1, salePriceYuan:2 });
    assert.equal(route.logicalModelId, 'seedance-2.0');
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(mode(type).qualityOptions.includes('1080p'));
    assert.deepEqual(mode('TEXT').durationsByQuality['1080p']['16:9'], [5,10,15]);
    assert.equal(price().yuan, 2);
    assert.equal(modelRouteCharge(route, 10).total, 200);
    updateRoutePolicy(SEEDANCE_ROUTE_MODEL_IDS.IMAGE, '1080p', route.id);
    const fallback = createAvailableRoute({ logicalModelId:SEEDANCE_ROUTE_MODEL_IDS.IMAGE, quality:'1080p', credentialId:'wj-tjwd', upstreamModelId:'sd20-fallback-1080p', priority:2, costYuan:1, salePriceYuan:3 });
    for (const image of [0, 1]) assert.equal(selectModelRoute({ logicalModelId:'seedance-2.0', quality:'1080p', duration:15, aspectRatio:'16:9', referenceCounts:{image} }).id, route.id);
    assert.throws(() => updateModelRoute(route.id, { logicalModelId:'seedance-2.0-fast' }), { statusCode:400 });
    updateModelRouteCredential('diw-main', { enabled:false });
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(mode(type).qualityOptions.includes('1080p'));
    assert.equal(price().yuan, 3);
    updateModelRoute(fallback.id, { adminEnabled:false });
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(!mode(type).qualityOptions.includes('1080p'));
    assert.equal(price().available, false);
    updateModelRouteCredential('diw-main', { enabled:true });
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(mode(type).qualityOptions.includes('1080p'));
    delete process.env.DIW_KEY;
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(!mode(type).qualityOptions.includes('1080p'));
    process.env.DIW_KEY = 'diw-test';
    const restored = listModelRoutes().find(item => item.id === route.id);
    deleteModelRoute(route.id, { expectedVersion:restored.version });
    for (const type of ['TEXT', 'REFERENCE']) assert.ok(!mode(type).qualityOptions.includes('1080p'));
  });

  await t.test('Seedance 2.0 frontend choices follow live 1080p availability', () => {
    const config = () => ({ videoCapabilities:publicVideoCapabilitiesWithControls() });
    const draft = { type:'video', modelId:'seedance-2.0', mode:'TEXT', prompt:'镜头推进', aspect:'16:9', quality:'1080p', duration:10, attachments:[] };
    assert.ok(!canvasGenerationOptions(draft, config()).qualities.includes('1080p'));
    const route = createAvailableRoute({ logicalModelId:SEEDANCE_ROUTE_MODEL_IDS.TEXT, quality:'1080p', credentialId:'diw-main', upstreamModelId:'sd20-1080p', durations:[5,10,15], priority:1, costYuan:1, salePriceYuan:2 });
    assert.ok(canvasGenerationOptions(draft, config()).qualities.includes('1080p'));
    assert.equal(canvasGenerationPayload(draft, config()).quality, '1080p');
    const shot = { aspectRatio:'16:9', duration:10, generation:{ quality:'1080p' } };
    const mode = () => config().videoCapabilities.models.find(model => model.id === 'seedance-2.0').modes.find(mode => mode.generationType === 'TEXT');
    normalizeShotVideoParameters(shot, mode());
    assert.equal(shot.generation.quality, '1080p');
    updateModelRoute(route.id, { adminEnabled:false });
    assert.ok(!canvasGenerationOptions(draft, config()).qualities.includes('1080p'));
    reconcileCanvasGenerationDraft(draft, config());
    normalizeShotVideoParameters(shot, mode());
    assert.notEqual(draft.quality, '1080p');
    assert.notEqual(shot.generation.quality, '1080p');
  });

  await t.test('Fast route is included in the public dynamic price catalog', () => {
    const price = publicModelPrices().find(item => item.modelId === 'seedance-2.0-fast' && item.quality === '720p');
    assert.deepEqual(price && {
      label: price.label,
      duration: price.duration,
      available: price.available,
      credits: price.credits,
      yuan: price.yuan,
      selectedRouteId: price.selectedRouteId,
    }, {
      label: 'Seedance 2.0 Fast', duration: 15, available: true, credits: 1.2, yuan: 0.12,
      selectedRouteId: 'sd20-fast-720-diw-ed',
    });
  });

  await t.test('historical Seedance aliases share selection, pricing and duplicate checks', () => {
    const route = createAvailableRoute({ logicalModelId:'seedance2.0_img', quality:'720p', credentialId:'diw-main', upstreamModelId:'seedance-shared-test', priority:1, costYuan:1, salePriceYuan:2 });
    assert.equal(route.logicalModelId, 'seedance-2.0');
    for (const logicalModelId of ['seedance-2.0', SEEDANCE_ROUTE_MODEL_IDS.TEXT, SEEDANCE_ROUTE_MODEL_IDS.IMAGE]) {
      for (const image of [0, 1]) assert.equal(selectModelRoute({ logicalModelId, quality:'720p', duration:15, aspectRatio:'16:9', referenceCounts:{image} }).id, route.id);
      assert.throws(() => createModelRoute({ logicalModelId, quality:'720p', credentialId:'diw-main', upstreamModelId:'seedance-shared-test', priority:2, costYuan:1, salePriceYuan:2 }), { statusCode:409 });
    }
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.0' && item.quality === '720p').selectedRouteId, route.id);
  });

  await t.test('consolidation merges historical routes without startup and survives reseeding', () => {
    const id = 'sd20-480-diw-nd';
    sql(`INSERT INTO model_routes(id, logical_model_id, display_name, provider, adapter_type, base_url, credential_id, upstream_model_id, quality, duration_seconds, priority, cost_fen, sale_price_fen, admin_enabled, catalog_status, catalog_message, catalog_details_json, catalog_checked_at, consecutive_failures, version, updated_by, updated_at, runtime_failures, auto_disabled_at, auto_disabled_reason, durations_json, billing_unit) SELECT 'historical-image', 'seedance-2.0-img', display_name, provider, adapter_type, base_url, credential_id, upstream_model_id, quality, duration_seconds, priority, 300, 400, admin_enabled, catalog_status, catalog_message, catalog_details_json, catalog_checked_at, consecutive_failures, 7, 'admin', '2099-01-01', runtime_failures, auto_disabled_at, auto_disabled_reason, '[5,15]', 'second' FROM model_routes WHERE id=:id`).run({id});
    sql(`INSERT INTO model_route_policies(logical_model_id, quality, forced_route_id, version, updated_at) VALUES('seedance-2.0-text', '480p', :id, 4, '2098-01-01')`).run({id});
    sql(`INSERT INTO model_route_policies(logical_model_id, quality, forced_route_id, version, updated_at) VALUES('seedance-2.0-img', '480p', 'historical-image', 5, '2099-01-01')`).run();
    consolidateSeedanceModelRoutes();
    assert.ok(!listModelRoutes().some(route => route.id === id));
    const retained = listModelRoutes().find(route => route.id === 'historical-image');
    assert.equal(retained.logicalModelId, 'seedance-2.0');
    assert.equal(retained.costFen, 300);
    assert.equal(retained.salePriceYuan, 4);
    assert.deepEqual(retained.durations, [5,15]);
    assert.equal(sql("SELECT forced_route_id FROM model_route_policies WHERE logical_model_id='seedance-2.0' AND quality='480p'").get().forced_route_id, retained.id);
    assert.equal(sql("SELECT COUNT(*) AS n FROM model_route_policies WHERE logical_model_id IN ('seedance-2.0-text','seedance-2.0-img')").get().n, 0);
    const before = listModelRoutes();
    ensureDefaultModelRoutes();
    assert.deepEqual(listModelRoutes(), before);
    assert.equal(sql("SELECT COUNT(*) AS n FROM audit_events WHERE action='model_route.consolidate'").get().n, 1);
  });

  await t.test('route priorities stay unique inside a pool and other routes make room', () => {
    const pool = { logicalModelId: 'seedance-2.5', quality: '720p' };
    const priorities = () => listModelRoutes().filter(item => item.logicalModelId === pool.logicalModelId && item.quality === pool.quality).map(item => [item.id, item.priority]);
    for (const { id } of listModelRoutes().filter(item => item.logicalModelId === pool.logicalModelId && item.quality === pool.quality)) deleteModelRoute(id, { expectedVersion: modelRoute(id).version });
    const make = (name, priority) => createModelRoute({ ...pool, credentialId: 'diw-main', upstreamModelId: name, priority, costYuan: 1, salePriceYuan: 2 });
    const [a, b, c] = [make('a', 1), make('b', 2), make('c', 3)];
    const d = make('d', 1);
    assert.deepEqual(priorities(), [[d.id, 1], [a.id, 2], [b.id, 3], [c.id, 4]]);
    const current = listModelRoutes().find(item => item.id === c.id);
    updateModelRoute(c.id, { priority: 1 }, { expectedVersion: current.version });
    assert.deepEqual(priorities(), [[c.id, 1], [d.id, 2], [a.id, 3], [b.id, 4]]);
    assert.equal(selectModelRoute({ ...pool, duration: c.durationSeconds, aspectRatio: '16:9' }).id, c.id);
    // Routes of other pools keep their priorities.
    const outside = () => listModelRoutes().filter(item => item.logicalModelId !== pool.logicalModelId || item.quality !== pool.quality).map(item => [item.id, item.priority, item.version]);
    const before = outside();
    assert.ok(before.length > 0);
    make('e', 1);
    assert.deepEqual(outside(), before);
  });

  await t.test('route priorities are renumbered without gaps after edits and deletes', () => {
    const pool = { logicalModelId: 'seedance-2.5', quality: '720p' };
    const routes = () => listModelRoutes().filter(item => item.logicalModelId === pool.logicalModelId && item.quality === pool.quality);
    const priorities = () => routes().map(item => [item.id, item.priority]);
    for (const { id } of routes()) deleteModelRoute(id, { expectedVersion: modelRoute(id).version });
    const make = (name, priority) => createModelRoute({ ...pool, credentialId: 'diw-main', upstreamModelId: name, priority, costYuan: 1, salePriceYuan: 2 });
    const [a, b, c] = [make('gap-a', 1), make('gap-b', 4), make('gap-c', 7)];
    assert.deepEqual(priorities(), [[a.id, 1], [b.id, 2], [c.id, 3]]);
    // Historical gaps (1, 4, 7) are closed by the next edit in the pool.
    sql('UPDATE model_routes SET priority = CASE id WHEN :a THEN 1 WHEN :b THEN 4 ELSE 7 END WHERE id IN (:a, :b, :c)').run({ a: a.id, b: b.id, c: c.id });
    const current = () => routes().find(item => item.id === b.id);
    updateModelRoute(b.id, { priority: 1 }, { expectedVersion: current().version });
    assert.deepEqual(priorities(), [[b.id, 1], [a.id, 2], [c.id, 3]]);
    updateModelRoute(b.id, { priority: 20 }, { expectedVersion: current().version });
    assert.deepEqual(priorities(), [[a.id, 1], [c.id, 2], [b.id, 3]]);
    const removed = routes().find(item => item.id === a.id);
    deleteModelRoute(a.id, { expectedVersion: removed.version });
    assert.deepEqual(priorities(), [[c.id, 1], [b.id, 2]]);
  });

  await t.test('manual choice is preferred but still falls back after it is disabled', () => {
    const policy = updateRoutePolicy('seedance-2.0', '720p', 'sd20-720-diw-ed', { expectedVersion: 1 });
    assert.equal(policy.forcedRouteId, 'sd20-720-diw-ed');
    assert.equal(selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '16:9' }).id, 'sd20-720-diw-ed');
    const route = listModelRoutes().find(item => item.id === 'sd20-720-diw-ed');
    updateModelRoute(route.id, { adminEnabled: false }, { expectedVersion: route.version });
    assert.equal(selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '16:9' }).id, 'sd20-720-diw-md');
  });

  await t.test('route-specific reference limits skip the WJ image-only key', () => {
    updateRoutePolicy('seedance-2.0', '720p', 'sd20-720-wj-py900', { expectedVersion: 1 });
    const imageOnly = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '1:1', referenceCounts: { image: 9 } });
    assert.equal(imageOnly.id, 'sd20-720-wj-py900');
    const withVideo = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '1:1', referenceCounts: { image: 1, video: 1 } });
    assert.equal(withVideo.id, 'sd20-720-diw-cd');
  });

  await t.test('CD route is selected only when at least one reference image is present', () => {
    const text = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '9:16', referenceCounts: { image: 0 } });
    assert.notEqual(text.id, 'sd20-720-diw-cd');
    const reference = selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '720p', duration: 15, aspectRatio: '9:16', referenceCounts: { image: 1 } });
    assert.equal(reference.id, 'sd20-720-diw-cd');
  });

  await t.test('missing catalog models are disabled and automatically return when listed again', async () => {
    const response = ids => async () => new Response(JSON.stringify({ data: ids.map(id => ({ id })) }), { status: 200, headers: { 'content-type': 'application/json' } });
    await checkModelRoutes({ routeIds: ['sd20-480-diw-nd'], fetchImpl: response([]) });
    assert.equal(sql("SELECT catalog_status FROM model_routes WHERE id='sd20-480-diw-nd'").get().catalog_status, 'missing');
    assert.notEqual(selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '480p', duration: 15, aspectRatio: '16:9' }).id, 'sd20-480-diw-nd');
    await checkModelRoutes({ routeIds: ['sd20-480-diw-nd'], fetchImpl: response(['nd-seedance-2.0 480p']) });
    assert.equal(selectModelRoute({ logicalModelId: 'seedance-2.0', quality: '480p', duration: 15, aspectRatio: '16:9' }).id, 'sd20-480-diw-nd');
  });

  await t.test('Fast route visibility follows the DIW model catalog monitor', async () => {
    const response = ids => async () => new Response(JSON.stringify({ data: ids.map(id => ({ id })) }), { status: 200, headers: { 'content-type': 'application/json' } });
    await checkModelRoutes({ routeIds: ['sd20-fast-720-diw-ed'], fetchImpl: response([]) });
    assert.equal(sql("SELECT catalog_status FROM model_routes WHERE id='sd20-fast-720-diw-ed'").get().catalog_status, 'missing');
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.0-fast' && item.quality === '720p').available, false);
    await checkModelRoutes({ routeIds: ['sd20-fast-720-diw-ed'], fetchImpl: response(['ed-seedance 2.0 fast 720p']) });
    assert.equal(sql("SELECT catalog_status FROM model_routes WHERE id='sd20-fast-720-diw-ed'").get().catalog_status, 'available');
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.0-fast' && item.quality === '720p').available, true);
  });

  await t.test('admin can add a channel route with an independent user price', () => {
    const channels = listModelRouteChannels();
    assert.equal(channels.find(item => item.id === 'wj-py900').configured, true);
    const created = createModelRoute({
      logicalModelId: 'seedance-2.0', quality: '720p', credentialId: 'wj-py900', upstreamModelId: 'custom-seedance-720p',
      priority: 12, costYuan: 1.23, salePriceYuan: 4.56,
    }, { actorUserId: 'admin' });
    assert.equal(created.costYuan, 1.23);
    assert.equal(created.salePriceYuan, 4.56);
    assert.equal(created.salePriceCredits, 45.6);
    assert.equal(created.salePriceConfigured, true);
    assert.equal(created.catalogStatus, 'unknown');
    assert.throws(() => createModelRoute({
      logicalModelId: 'seedance-2.0', quality: '720p', credentialId: 'wj-py900', upstreamModelId: 'custom-seedance-720p',
      priority: 13, costYuan: 1, salePriceYuan: 2,
    }), /相同的上游模型 ID/);
  });

  await t.test('multiple WJ credentials can be added and keep independent model catalogs', async () => {
    const credential = createModelRouteCredential({ channelName: 'WJ', label: 'Seedance 2.5 专用 Key', provider: 'wj', adapterType: 'wj-video', baseUrl: 'https://www.weijinapi.top', apiKey: 'wj-new-model-key' }, { actorUserId: 'admin' });
    assert.equal(credential.channelName, 'WJ');
    assert.equal(credential.configured, true);
    assert.equal(credential.keyHint, '••••••••••••-key');
    assert.equal(Object.hasOwn(credential, 'apiKey'), false);
    assert.notEqual(sql('SELECT api_key_ciphertext FROM model_route_credentials WHERE id = :id').get({ id: credential.id }).api_key_ciphertext, 'wj-new-model-key');
    assert.equal(routeCredential(credential.id), 'wj-new-model-key');
    const created = createModelRoute({ logicalModelId: 'seedance-2.5', quality: '720p', credentialId: credential.id, upstreamModelId: 'seedance2.5-new-model', priority: 1, costYuan: 8, salePriceYuan: 10 });
    let authorization = '';
    await checkModelRoutes({ routeIds: [created.id], fetchImpl: async (_url, options) => { authorization = options.headers.Authorization; return new Response(JSON.stringify({ data: [{ id: 'seedance2.5-new-model' }] }), { status: 200 }); } });
    assert.equal(authorization, 'Bearer wj-new-model-key');
    assert.equal(listModelRouteChannels().find(item => item.id === credential.id).label, 'WJ · Seedance 2.5 专用 Key');
  });

  await t.test('catalog check skips routes deleted or edited while the catalog request is in flight', async () => {
    const credential = createModelRouteCredential({ channelName: 'WJ', label: '并发检查 Key', provider: 'wj', adapterType: 'wj-video', baseUrl: 'https://race.example.com', apiKey: 'wj-race-key' }, { actorUserId: 'admin' });
    // Kept sits ahead of the deleted route, so closing the gap does not touch it.
    const kept = createModelRoute({ logicalModelId: 'seedance-2.5', quality: '720p', credentialId: credential.id, upstreamModelId: 'race-kept', priority: 1, costYuan: 8, salePriceYuan: 10 });
    const edited = createModelRoute({ logicalModelId: 'seedance-2.5', quality: '720p', credentialId: credential.id, upstreamModelId: 'race-edited', priority: 2, costYuan: 8, salePriceYuan: 10 });
    const removed = createModelRoute({ logicalModelId: 'seedance-2.5', quality: '720p', credentialId: credential.id, upstreamModelId: 'race-removed', priority: 3, costYuan: 8, salePriceYuan: 10 });
    const items = await checkModelRoutes({ routeIds: [removed.id, edited.id, kept.id], fetchImpl: async () => {
      deleteModelRoute(removed.id, { expectedVersion: removed.version });
      updateModelRoute(edited.id, { upstreamModelId: 'race-edited-v2' }, { expectedVersion: edited.version });
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    } });
    assert.deepEqual(items.map(item => item.id), [kept.id]);
    assert.equal(items[0].catalogStatus, 'missing');
    assert.equal(sql('SELECT catalog_status FROM model_routes WHERE id=:id').get({ id: edited.id }).catalog_status, 'unknown');
  });
});


test('channel durations are editable for historical routes and drive selected capabilities', () => {
  freshDb();
  try {
    const id = 'sd25-480-diw-vd';
    const historical = listModelRoutes().find(route => route.id === id);
    assert.deepEqual(historical.durations, [30]);
    assert.equal(historical.costYuan, 0.15);
    const edited = updateModelRoute(id, { durations: '30, 5, 6, 7, 15, 20, 5', costYuan: 0.125, salePriceYuan: 0.25 });
    assert.deepEqual(edited.durations, [5,6,7,15,20,30]);
    assert.equal(edited.costYuan, 0.125);
    assert.equal(edited.salePriceMicro * 7, 17_500_000);
    assert.equal(modelRouteCharge(edited, 7).totalMicro, 17_500_000);
    assert.equal(modelRouteCharge(edited, 7).costYuan, 0.875);
    assert.equal(modelRouteCharge(edited, 30).total, 75);
    assert.throws(() => modelRouteCharge(edited, 8), /不支持所选时长/);
    const parameters = publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.5').modes[0];
    assert.deepEqual(parameters.durationsByQuality['480p']['16:9'], edited.durations);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'480p', duration:7 }).id, id);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'480p', duration:8 }), null);
    updateModelRoute(id, { durations:[30] });
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'480p', duration:7 }), null);
    assert.throws(() => updateModelRoute(id, { durations:[] }), /整数秒数/);
    assert.deepEqual(listModelRoutes().find(route => route.id === id).durations, [30]);
    const created = createModelRoute({ logicalModelId:'seedance-2.5', quality:'720p', credentialId:'diw-main', upstreamModelId:'custom-duration', priority:1, costYuan:0.1, salePriceYuan:0.2, durations:[5,7] });
    assert.deepEqual(created.durations, [5,7]);
    assert.equal(created.salePriceMicro * 5, 10_000_000);
    assert.ok(availableModelRouteQualities('seedance-2.5').includes('720p'));
  } finally { cleanupDb(); }
});

test('Minimax H3 uses AutoDL routes with configurable workflows, resolutions and prices', async t => {
  t.beforeEach(freshDb);
  t.afterEach(cleanupDb);

  await t.test('seeded AutoDL routes keep the previous per-second prices and 1-15 second durations', () => {
    const route768 = selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', duration: 9, aspectRatio: '9:16' });
    assert.equal(route768.id, 'mmh3-768-autodl');
    assert.equal(route768.adapterType, 'autodl-comfyui');
    assert.equal(route768.credentialId, 'autodl-main');
    assert.deepEqual(route768.durations, Array.from({ length: 15 }, (_, index) => index + 1));
    assert.equal(route768.salePriceCredits, 0.6);
    assert.equal(modelRouteCharge(route768, 9).total, 5.4);
    assert.equal(selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '480p', duration: 5, aspectRatio: '16:9' }).salePriceCredits, 0.5);
    assert.equal(selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', duration: 5, aspectRatio: '1:1' }), null);
    assert.equal(routeCredential('autodl-main'), 'autodl-test');
  });

  await t.test('caller supplied default prices override the seeded price on first initialization only', () => {
    resetForTests();
    openDatabase({ file: ':memory:' });
    ensureDefaultModelRoutes({ defaultSalePriceYuan: route => route.logicalModelId === 'minimax-h3-15s' ? 0.08 : null });
    assert.equal(listModelRoutes().find(item => item.id === 'mmh3-768-autodl').salePriceCredits, 0.8);
    assert.equal(listModelRoutes().find(item => item.id === 'sd20-480-diw-nd').salePriceConfigured, false);
    ensureDefaultModelRoutes({ defaultSalePriceYuan: () => 0.01 });
    assert.equal(listModelRoutes().find(item => item.id === 'mmh3-768-autodl').salePriceCredits, 0.8);
  });

  await t.test('1088p and 1440p appear only after an available route is configured', () => {
    const minimaxModes = () => publicVideoCapabilitiesWithControls().models.find(model => model.id === 'minimax-h3-15s')?.modes || [];
    assert.deepEqual(minimaxModes().find(mode => mode.generationType === 'TEXT').qualityOptions, ['480p', '768p']);
    assert.equal(publicModelPrices().find(item => item.modelId === 'minimax-h3-15s' && item.quality === '1440p').available, false);
    assert.throws(() => createModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '720p', credentialId: 'autodl-main', upstreamModelId: 'wf', priority: 1, costYuan: 0, salePriceYuan: 0.1 }), { statusCode: 400 });
    const route = createAvailableRoute({ logicalModelId: 'minimax-h3-15s', quality: '1440p', credentialId: 'autodl-main', upstreamModelId: 'minimax_h3_1440', priority: 1, costYuan: 0.05, salePriceYuan: 0.12, durations: '5, 10' });
    assert.deepEqual(route.durations, [5, 10]);
    const text = minimaxModes().find(mode => mode.generationType === 'TEXT');
    assert.deepEqual(text.qualityOptions, ['480p', '768p', '1440p']);
    assert.deepEqual(text.durationsByQuality['1440p']['16:9'], [5, 10]);
    assert.equal(text.pricingByQuality, undefined);
    assert.equal(publicModelPrices().find(item => item.modelId === 'minimax-h3-15s' && item.quality === '1440p').credits, 1.2);
    assert.equal(selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '1440p', duration: 15, aspectRatio: '16:9' }), null);
  });

  await t.test('priority order and fallback stay inside one Minimax resolution pool', () => {
    const backup = createAvailableRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', credentialId: 'autodl-main', upstreamModelId: 'minimax_h3_backup', priority: 1, costYuan: 0.04, salePriceYuan: 0.07, durations: Array.from({ length: 15 }, (_, index) => index + 1) });
    assert.equal(selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', duration: 9, aspectRatio: '16:9' }).id, backup.id);
    assert.equal(listModelRoutes().find(item => item.id === 'mmh3-768-autodl').priority, 2);
    const fallback = selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', duration: 9, aspectRatio: '16:9', excludeRouteIds: [backup.id], afterPriority: backup.priority });
    assert.equal(fallback.id, 'mmh3-768-autodl');
    assert.equal(selectModelRoute({ logicalModelId: 'minimax-h3-15s', quality: '768p', duration: 9, aspectRatio: '16:9', excludeRouteIds: [backup.id, fallback.id], afterPriority: fallback.priority }), null);
  });

  await t.test('AutoDL credentials are accepted and checked without a model catalog request', async () => {
    const credential = createModelRouteCredential({ channelName: 'AutoDL', label: '备用 Key', provider: 'autodl', adapterType: 'autodl-comfyui', baseUrl: 'https://autodl.example', apiKey: 'autodl-backup' });
    assert.ok(listModelRouteChannels().some(item => item.id === credential.id && item.adapterType === 'autodl-comfyui'));
    sql("UPDATE model_routes SET catalog_status='unknown' WHERE logical_model_id='minimax-h3-15s'").run();
    let fetched = 0;
    const items = await checkModelRoutes({ routeIds: ['mmh3-768-autodl', 'mmh3-480-autodl'], fetchImpl: async () => { fetched++; throw new Error('unexpected'); } });
    assert.equal(fetched, 0);
    assert.deepEqual(items.map(item => item.catalogStatus), ['available', 'available']);
  });
});

test('catalog builds read the route table once instead of once per selection', () => {
  freshDb();
  try {
    withModelRouteSnapshot(() => {
      assert.equal(listModelRoutes(), listModelRoutes());
      publicVideoCapabilitiesWithControls();
      assert.equal(listModelRoutes(), listModelRoutes());
    });
    assert.notEqual(listModelRoutes(), listModelRoutes());
    const route = listModelRoutes().find(item => item.catalogStatus === 'available');
    sql("UPDATE model_routes SET catalog_status='missing' WHERE id=:id").run({ id: route.id });
    assert.equal(withModelRouteSnapshot(() => listModelRoutes().find(item => item.id === route.id).catalogStatus), 'missing');
  } finally { cleanupDb(); }
});

test('Seedance 2.5 offers 4k once an available route is configured', async t => {
  t.beforeEach(freshDb);
  t.afterEach(cleanupDb);

  await t.test('4k route pool exists only for Seedance 2.5 family', () => {
    for (const modelId of ['seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-value']) assert.deepEqual(modelRouteQualities(modelId), ['480p', '720p', '1080p', '4k']);
    for (const modelId of ['seedance-2.5-flash', 'seedance-2.5-flash-value', 'seedance-2.0', 'seedance-2.0-fast', 'wan-3.0', 'minimax-h3-15s']) assert.ok(!modelRouteQualities(modelId).includes('4k'));
    assert.throws(() => createModelRoute({ logicalModelId:'seedance-2.5-flash', quality:'4k', credentialId:'diw-main', upstreamModelId:'x', priority:1, costYuan:1, salePriceYuan:2 }), { statusCode:400 });
    for (const modelId of ['seedance-2.5', 'seedance-2.5-value']) assert.equal(sql("SELECT quality FROM model_route_policies WHERE logical_model_id=:modelId AND quality='4k'").get({ modelId })?.quality, '4k');
  });

  await t.test('4k becomes selectable and priced after configuration', () => {
    const textMode = () => publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.5').modes.find(mode => mode.generationType === 'TEXT');
    assert.ok(!textMode().qualityOptions.includes('4k'));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '4k').available, false);
    const route = createAvailableRoute({ logicalModelId:'seedance-2.5', quality:'4k', credentialId:'diw-main', upstreamModelId:'vd-seedance-2.5-4k', priority:1, costYuan:1, salePriceYuan:2, durations:[5, 10] });
    assert.deepEqual(textMode().qualityOptions, ['480p', '720p', '4k']);
    assert.deepEqual(textMode().durationsByQuality['4k']['16:9'], [5, 10]);
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5' && item.quality === '4k').credits, 20);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'4k', duration:10, aspectRatio:'9:16' }).id, route.id);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'1080p', duration:10, aspectRatio:'9:16' })?.id === route.id, false);
    const valueMode = () => publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.5-value')?.modes.find(mode => mode.generationType === 'TEXT');
    assert.ok(!valueMode()?.qualityOptions.includes('4k'));
  });

  await t.test('Seedance 2.5 value edition offers 4k once its own route is configured', () => {
    const valueMode = () => publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.5-value').modes.find(mode => mode.generationType === 'REFERENCE');
    createAvailableRoute({ logicalModelId:'seedance-2.5-value', quality:'1080p', credentialId:'diw-main', upstreamModelId:'vd-seedance-2.5-value-1080p', priority:1, costYuan:1, salePriceYuan:2, durations:[5, 10] });
    assert.ok(!valueMode().qualityOptions.includes('4k'));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5-value' && item.quality === '4k').available, false);
    const route = createAvailableRoute({ logicalModelId:'seedance-2.5-value', quality:'4k', credentialId:'diw-main', upstreamModelId:'vd-seedance-2.5-value-4k', priority:1, costYuan:1, salePriceYuan:2, durations:[5, 10] });
    assert.ok(valueMode().qualityOptions.includes('4k'));
    assert.equal(publicModelPrices().find(item => item.modelId === 'seedance-2.5-value' && item.quality === '4k').available, true);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5-value', quality:'4k', duration:10, aspectRatio:'16:9' }).id, route.id);
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'4k', duration:10, aspectRatio:'16:9' })?.id === route.id, false);
  });
});

test('existing route tables accept 4k after upgrade', () => {
  resetForTests();
  openDatabase({ file: ':memory:' });
  try {
    for (const name of ['model_routes', 'model_route_policies']) {
      assert.match(sql("SELECT sql FROM sqlite_master WHERE type='table' AND name=:name").get({ name }).sql, /'1440p', '4k'/);
    }
    assert.ok(sql("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_model_routes_selection'").get());
  } finally { closeDatabase({ checkpoint:false }); resetForTests(); }
});

test('route names follow the current channel, key name and upstream model ID', () => {
  freshDb();
  try {
    const route = createModelRoute({ logicalModelId:'seedance-2.0', quality:'720p', credentialId:'diw-main', upstreamModelId:'az-happywan', priority:1, costYuan:1, salePriceYuan:2, displayName:'自定义名称' });
    assert.equal(route.displayName, 'DIW · 主 Key · az-happywan');
    const moved = updateModelRoute(route.id, { credentialId:'yk-main', upstreamModelId:'yk-video-happywan-gf' }, { expectedVersion: route.version });
    assert.equal(moved.displayName, 'YK · 主 Key · yk-video-happywan-gf');
    updateModelRouteCredential('yk-main', { label:'备用 Key' });
    assert.equal(listModelRoutes().find(item => item.id === route.id).displayName, 'YK · 备用 Key · yk-video-happywan-gf');
    sql("UPDATE model_routes SET display_name='DIW · 主 Key · 2, 3, 4' WHERE id=:id").run({ id: route.id });
    ensureDefaultModelRoutes();
    assert.equal(listModelRoutes().find(item => item.id === route.id).displayName, 'YK · 备用 Key · yk-video-happywan-gf');
    assert.equal(listModelRoutes().find(item => item.id === 'sd20-480-diw-nd').displayName, 'DIW · 主 Key · nd-seedance-2.0 480p');
    assert.throws(() => createModelRoute({ logicalModelId:'seedance-2.0', quality:'720p', credentialId:'diw-main', upstreamModelId:'2, 3, 4, 5', priority:1, costYuan:1, salePriceYuan:2 }), { statusCode:400 });
    assert.throws(() => updateModelRoute(route.id, { upstreamModelId:'a\nb' }), { statusCode:400 });
  } finally { cleanupDb(); }
});
