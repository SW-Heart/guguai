import test from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { VIDEO_MODEL_IDS, publicVideoCapabilities, validateVideoRequest } from '../lib/video-capabilities.mjs';
import { modelControl, publicVideoCapabilitiesWithControls } from '../lib/model-controls.mjs';
import { createModelRoute, ensureDefaultModelRoutes, listModelRoutes, publicModelPrices, selectModelRoute, updateRoutePolicy, updateModelRoute, modelRouteCharge } from '../lib/model-routes.mjs';
import { canvasGenerationModels, canvasGenerationOptions, canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';

const description = '与标准版画质相同，按次付费，视频越长越划算；出片稍慢，适合不赶时间时用';

for (const [version, quality] of [['wan-3.0', '480p'], ['wan-3.0', '720p'], ['wan-3.0', '1080p'], ['2.0', '1080p'], ['2.5', '1080p'], ['2.0-fast', '480p'], ['2.0-fast', '720p'], ['2.0-mini', '480p'], ['2.0-mini', '720p'], ['2.0-mini', '1080p']]) {
  test(`${version === 'wan-3.0' ? 'Wan 3.0' : `Seedance ${version}`} 特价 ${quality} has matching capabilities and independent configurable routes`, () => {
    const originalKey = process.env.DIW_KEY;
    resetForTests();
    openDatabase({ file: ':memory:' });
    process.env.DIW_KEY = 'test-value-key';
    try {
      ensureDefaultModelRoutes();
      const baseId = version === 'wan-3.0' ? version : `seedance-${version}`;
      const modelId = `${baseId}-value`;
      const catalog = publicVideoCapabilities().models;
      const value = catalog.find(model => model.id === modelId);
      assert.equal(value.label, version === 'wan-3.0' ? 'Wan 3.0 特价' : `Seedance ${version.replace('-fast', ' Fast').replace('-mini', ' Mini')} 特价`);
      assert.equal(value.iconKey, version === 'wan-3.0' ? 'wan' : 'bytedance');
      assert.equal(value.description, description);
      assert.deepEqual(value.modes, catalog.find(model => model.id === baseId).modes);
      assert.equal(modelControl(modelId).enabled, true);
      assert.equal(listModelRoutes().filter(route => route.logicalModelId === modelId).length, 0);
      assert.ok(publicModelPrices().filter(price => price.modelId === modelId).every(price => !price.available));
      const baseRoutes = listModelRoutes().filter(route => route.logicalModelId === baseId);
      const route = createModelRoute({ logicalModelId:modelId, quality, credentialId:'diw-main', upstreamModelId:`my-${version}-value`, priority:1, durations:[5,10,15,30], costYuan:0.1, salePriceYuan:0.2 });
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
      sql("UPDATE model_routes SET catalog_status='available' WHERE id=:id").run({id:route.id});
      updateRoutePolicy(modelId, quality, route.id);
      for (const generationType of ['TEXT', 'REFERENCE']) {
        const request = validateVideoRequest({modelId, generationType, quality, duration:10, aspectRatio:'1:1'}, generationType === 'REFERENCE' ? 1 : 0);
        assert.equal(request.modelId, modelId);
        assert.equal(request.provider, 'route');
        assert.equal(request.referenceLimits.image, version === '2.5' ? 30 : 9);
        assert.equal(selectModelRoute({logicalModelId:modelId, quality, duration:10, aspectRatio:'1:1', referenceCounts:{image:generationType === 'REFERENCE' ? 1 : 0}}).id, route.id);
      }
      assert.equal(modelRouteCharge(route, 10).total, 20);
      const config = {videoCapabilities:publicVideoCapabilitiesWithControls()};
      assert.ok(canvasGenerationModels('video', config).some(model => model.id === modelId));
      const draft = {type:'video', modelId, mode:'TEXT', prompt:'风吹树叶', aspect:'1:1', quality, duration:10, attachments:[]};
      assert.deepEqual(canvasGenerationOptions(draft, config).qualities, [quality]);
      assert.equal(canvasGenerationPayload(draft, config).modelId, modelId);
      assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).yuan, 0.2);
      assert.deepEqual(listModelRoutes().filter(item => item.logicalModelId === baseId), baseRoutes);
      updateModelRoute(route.id, {adminEnabled:false});
      assert.equal(selectModelRoute({logicalModelId:modelId, quality}), null);
      assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
    } finally {
      closeDatabase({checkpoint:false});
      resetForTests();
      if (originalKey === undefined) delete process.env.DIW_KEY; else process.env.DIW_KEY = originalKey;
    }
  });
}

test('stored 特价 descriptions drop the lower-quality and low success-rate wording, retire Wan 3.0 特价 wait wording and keep each model note', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'value-description-'));
  const file = path.join(dir, 'studio.db');
  resetForTests();
  try {
    openDatabase({ file });
    const set = sql('UPDATE model_controls SET description = :description WHERE model_id = :modelId');
    set.run({ modelId: 'kling-4.5-value', description: '价格低，稳定性和质量略低于满血版，生成时间稍长，适合对实效性和质量要求不高的任务；支持文生视频、首帧生视频和首尾帧生视频' });
    set.run({ modelId: 'seedance-2.5-value', description: '价格更低，稳定性和质量略低于满血版，生成时间稍长，成功率低' });
    set.run({ modelId: 'seedance-2.0-value', description: `${description}，成功率低` });
    set.run({ modelId: 'wan-3.0-value', description: '价格极低，生成时间大于1个小时，适合批量提交，过段时间再来查看' });
    closeDatabase();
    openDatabase({ file });
    const stored = modelId => sql('SELECT description FROM model_controls WHERE model_id = :modelId').get({ modelId }).description;
    assert.equal(stored('kling-4.5-value'), `${description}；支持文生视频、首帧生视频和首尾帧生视频`);
    assert.equal(stored('seedance-2.5-value'), description);
    assert.equal(stored('seedance-2.0-value'), description);
    assert.equal(stored('wan-3.0-value'), description);
    sql('UPDATE model_controls SET description = :description WHERE model_id = :modelId').run({ modelId: 'wan-3.0-value', description: '后台自定义说明' });
    closeDatabase();
    openDatabase({ file });
    assert.equal(stored('wan-3.0-value'), '后台自定义说明');
  } finally {
    closeDatabase();
    resetForTests();
    await rm(dir, { recursive: true, force: true });
  }
});

test('stored descriptions are replaced once with the strength-based text and later edits are kept', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'model-descriptions-'));
  const file = path.join(dir, 'studio.db');
  const reopen = () => { closeDatabase(); openDatabase({ file }); };
  const stored = modelId => sql('SELECT description FROM model_controls WHERE model_id = :modelId').get({ modelId }).description;
  const write = (modelId, text) => sql('UPDATE model_controls SET description = :text WHERE model_id = :modelId').run({ modelId, text });
  try {
    resetForTests();
    openDatabase({ file });
    for (const { model_id: modelId, description: text } of sql('SELECT model_id, description FROM model_controls').all()) {
      if ([VIDEO_MODEL_IDS.VEO, VIDEO_MODEL_IDS.VEO_31, VIDEO_MODEL_IDS.OAI].includes(modelId)) continue;
      assert.doesNotMatch(text, /\d+ ?(?:秒|张|段)|\d+p|\dK/, `${modelId} describes strengths, not options`);
    }
    sql("DELETE FROM schema_meta WHERE key = 'model_descriptions_by_strength'").run();
    write('seedance-2.6', '最长 45 秒，支持 720p、1080p、4K');
    write('midjourney', '后台旧说明');
    write(VIDEO_MODEL_IDS.VEO_31, '未在售说明');
    reopen();
    assert.match(stored('seedance-2.6'), /快节奏动作/);
    assert.match(stored('midjourney'), /艺术感/);
    assert.equal(stored(VIDEO_MODEL_IDS.VEO_31), '未在售说明');
    write('midjourney', '后台新说明');
    reopen();
    assert.equal(stored('midjourney'), '后台新说明');
  } finally {
    closeDatabase();
    resetForTests();
    await rm(dir, { recursive: true, force: true });
  }
});
