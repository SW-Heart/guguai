import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { publicVideoCapabilities, validateVideoRequest } from '../lib/video-capabilities.mjs';
import { modelControl, publicVideoCapabilitiesWithControls } from '../lib/model-controls.mjs';
import { createModelRoute, ensureDefaultModelRoutes, listModelRoutes, modelRouteQualities, publicModelPrices, selectModelRoute } from '../lib/model-routes.mjs';
import { isValueVideoTask, routedRetryWindowFor, valueRoutedRetryWindowMs } from '../services/generation-retry.mjs';

test('Seedance 2.5 慢速 mirrors Seedance 2.5 and uses its own configurable routes', () => {
  const originalKey = process.env.DIW_KEY;
  resetForTests();
  openDatabase({ file: ':memory:' });
  process.env.DIW_KEY = 'test-slow-key';
  try {
    ensureDefaultModelRoutes();
    const catalog = publicVideoCapabilities().models;
    const slow = catalog.find(model => model.id === 'seedance-2.5-slow');
    assert.equal(slow.label, 'Seedance 2.5 慢速');
    assert.equal(slow.iconKey, 'bytedance');
    const base = catalog.find(model => model.id === 'seedance-2.5');
    const strip = modes => modes.map(({ key, ...mode }) => mode);
    assert.deepEqual(strip(slow.modes), strip(base.modes));
    assert.deepEqual(modelRouteQualities('seedance-2.5-slow'), ['480p', '720p', '1080p', '4k']);
    assert.equal(modelControl('seedance-2.5-slow').enabled, true);
    assert.equal(listModelRoutes().filter(route => route.logicalModelId === 'seedance-2.5-slow').length, 0);
    assert.ok(publicModelPrices().filter(price => price.modelId === 'seedance-2.5-slow').every(price => !price.available));
    assert.equal(publicModelPrices().find(price => price.modelId === 'seedance-2.5-slow').label, 'Seedance 2.5 慢速');

    const route = createModelRoute({ logicalModelId:'seedance-2.5-slow', quality:'720p', credentialId:'diw-main', upstreamModelId:'slow-seedance-2.5-720p', priority:1, durations:[5, 10, 30], costYuan:0.1, salePriceYuan:0.2 });
    sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({ id: route.id });
    assert.equal(selectModelRoute({ logicalModelId:'seedance-2.5-slow', quality:'720p', duration:10, aspectRatio:'16:9' }).id, route.id);
    assert.notEqual(selectModelRoute({ logicalModelId:'seedance-2.5', quality:'720p', duration:30, aspectRatio:'16:9' })?.id, route.id);
    const mode = publicVideoCapabilitiesWithControls().models.find(model => model.id === 'seedance-2.5-slow').modes.find(item => item.generationType === 'TEXT');
    assert.deepEqual(mode.qualityOptions, ['720p']);
    assert.equal(publicModelPrices().find(price => price.modelId === 'seedance-2.5-slow' && price.quality === '720p').credits, 2);
    assert.equal(validateVideoRequest({ modelId:'seedance-2.5-slow', generationType:'TEXT', aspectRatio:'16:9', quality:'4k' }).duration, 30);
  } finally {
    closeDatabase({ checkpoint:false });
    resetForTests();
    if (originalKey === undefined) delete process.env.DIW_KEY; else process.env.DIW_KEY = originalKey;
  }
});

test('Seedance 2.5 慢速 tasks wait as long as value tasks', () => {
  assert.equal(isValueVideoTask({ videoModelId:'seedance-2.5-slow' }), true);
  assert.equal(routedRetryWindowFor({ videoModelId:'seedance-2.5-slow' }), valueRoutedRetryWindowMs);
  assert.equal(isValueVideoTask({ videoModelId:'seedance-2.5' }), false);
});

test('admin and client list Seedance 2.5 慢速 as a routed model', () => {
  const admin = readFileSync(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
  assert.match(admin, /'seedance-2\.5-slow': 'Seedance 2\.5 慢速'/);
  assert.match(admin, /'seedance-2\.5', 'seedance-2\.5-slow', 'seedance-2\.5-flash', 'seedance-2\.5-flash-value', 'magi-2', 'magi-2-value', 'seedance-2\.0-fast'/);
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.equal(app.match(/'seedance-2\.5-slow'/g).length, 2);
  assert.match(readFileSync(new URL('../public/drama-studio.js', import.meta.url), 'utf8'), /'seedance-2\.5-slow'/);
});
