import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMidjourneyGridService } from '../services/midjourney-grid.mjs';
import { createMediaArchiveService } from '../services/media-archive.mjs';
import { createGenerationRouteHandler } from '../server/routes/generations.mjs';

test('Midjourney grid is split into four center quadrants', async () => {
  const calls = [];
  const service = createMidjourneyGridService({
    executable: 'ffmpeg-test',
    run: async (command, args) => calls.push({ command, args }),
  });
  const outputs = await service.splitImage('/tmp/composite.png', ['/tmp/1.png', '/tmp/2.png', '/tmp/3.png', '/tmp/4.png']);
  assert.deepEqual(outputs, ['/tmp/1.png', '/tmp/2.png', '/tmp/3.png', '/tmp/4.png']);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map(call => call.args[call.args.indexOf('-vf') + 1]), [
    'crop=iw/2:ih/2:0:0',
    'crop=iw/2:ih/2:iw/2:0',
    'crop=iw/2:ih/2:0:ih/2',
    'crop=iw/2:ih/2:iw/2:ih/2',
  ]);
});

test('Midjourney quantity creates four output tasks but charges and submits one request', async () => {
  const records = new Map();
  const queued = [];
  let id = 0;
  const input = {
    type:'image', modelId:'midjourney', prompt:'a red door', quantity:4, size:'1:1', quality:'1', referenceAssetIds:[],
    midjourneyOptions:{ aspectRatio:'1:1', version:'8.2', quality:'1', stylize:100, chaos:0, weird:0 }, // 旧客户端仍会带 8.2
  };
  const handler = createGenerationRouteHandler({
    bodyJson:async () => input,
    sendJson:(_res, status, body) => { _res.statusCode = status; _res.body = body; },
    requireUser:() => ({ id:'user-1' }),
    requireDesktopWorkspaceScope:() => ({ deviceId:'device-1', workspaceId:'workspace-1' }),
    findGeneration:(_userId, generationId) => records.get(generationId) || null,
    listGenerations:() => ({ items:[] }),
    setPageHeaders:() => {}, parseLimit:() => 100, safeId:value => String(value || ''),
    publicGeneration:task => task,
    publicDramaProject:project => project,
    loadDramaProject:async () => null,
    validateVideoRequest:() => { throw new Error('unexpected video validation'); },
    validateReferenceAssets:async () => [], referenceAssetCounts:() => ({}), normalizeQuoteReferenceCounts:() => ({}),
    assertReferenceCountsWithinLimits:() => {}, selectModelRoute:() => null, publicRoutePriceVersion:() => '',
    currentPricing:() => ({ imagePerRequestMicro:3_000_000 }), pricingSnapshot:pricing => ({ version:'price-1', total:pricing.imagePerRequestMicro / 1_000_000, totalMicro:pricing.imagePerRequestMicro }),
    staticPriceVersion:() => 'static-1', creditsToMicro:value => Number(value) * 1_000_000, charLength:value => Array.from(value).length,
    walletOf:() => ({ balance:100 }), chargeGenerationMicro:async () => { throw new Error('unexpected single charge'); },
    chargeGenerationBatchMicro:async (_userId, items) => { items.forEach(item => item.metadata.onCharged()); return { balance:96 }; },
    createGenerationRequest:() => {}, findGenerationRequest:() => null, generationRequestFingerprint:() => 'fingerprint',
    enqueueGenerationJob:job => queued.push(job), saveGeneration:(_userId, task) => { records.set(task.id, task); return task; },
    failGeneration:async () => {}, deleteGenerationRecord:async () => ({}), saveDramaProject:async () => {}, ensureUserDirs:async () => {},
    randomId:() => `generated-${++id}`, now:() => '2026-09-09T00:00:00.000Z', resolveVideoPrompt:() => '', buildShotVideoPrompt:() => '',
    isModelEnabled:() => true, fixedModels:{ image:'gpt-image-2' }, imageSizes:new Set(['1:1']), imageModelIds:new Set(['gpt-image-2', 'midjourney', 'midjourney-v8.2']),
    tuziImageModelId:'gpt-image-2.5', tuziImageSizes:new Set(), tuziImageTiers:new Set(), tuziImageCredits:{},
    videoModelIds:{}, legacyVideoModelIds:{}, storyboardEngineVersion:1, r2ReferenceConfigured:true, r2ReferencePublicBaseUrl:'https://reference.test',
    providerAvailability:{ duomi:true, tuzi:false, ttapi:false, cntcn:false, autodl:false, oai:false, oaiVeo:false },
    runtimeMetrics:{ idempotencyConflicts:0 }, activeGenerations:new Set(),
  });
  const submission = { user:{ id:'user-1' }, scope:{ deviceId:'device-1', workspaceId:'workspace-1' }, input };
  const preview = await handler.submit({ ...submission, previewOnly:true });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.costMicro, 7_000_000);
  assert.equal(records.size, 0);
  assert.equal(queued.length, 0);
  const overBudget = await handler.submit({ ...submission, maxCostMicro:3_000_000 });
  assert.equal(overBudget.status, 409);
  assert.equal(overBudget.data.code, 'AGENT_BUDGET_EXCEEDED');
  assert.equal(records.size, 0);
  assert.equal(queued.length, 0);
  const response = {};
  await handler({ method:'POST', headers:{} }, response, new URL('http://localhost/api/generations'));
  assert.equal(response.statusCode, 202);
  assert.equal(response.body.tasks.length, 4);
  assert.equal(response.body.balance, 96);
  assert.deepEqual(response.body.tasks.map(task => task.creditCost), [7, 0, 0, 0]);
  assert.deepEqual(response.body.tasks.map(task => task.creditStatus), ['charged', 'included', 'included', 'included']);
  assert.deepEqual(response.body.tasks.map(task => task.midjourneyOutputIndex), [0, 1, 2, 3]);
  assert.ok(response.body.tasks.every(task => task.midjourneyOptions.version === '9'), 'Midjourney always generates with V9');
  assert.ok(response.body.tasks.every(task => task.midjourneyOptions.resolution === '1k'), 'Midjourney defaults to standard resolution');
  assert.equal(new Set(queued.map(job => job.generationId)).size, 1);
  assert.equal(queued[0].generationId, response.body.tasks[0].id);
  input.midjourneyOptions = { ...input.midjourneyOptions, resolution:'4k' };
  await assert.rejects(handler({ method:'POST', headers:{} }, {}, new URL('http://localhost/api/generations')), error => error.statusCode === 400 && /清晰度/.test(error.message));
  input.midjourneyOptions = { ...input.midjourneyOptions, resolution:'2k' };
  const hdResponse = {};
  await handler({ method:'POST', headers:{} }, hdResponse, new URL('http://localhost/api/generations'));
  assert.equal(hdResponse.statusCode, 202);
  assert.ok(hdResponse.body.tasks.every(task => task.midjourneyOptions.resolution === '2k'));
  assert.equal(hdResponse.body.tasks[0].creditCost, 8, 'a 2K group costs eight credits');
  assert.equal(hdResponse.body.tasks[1].creditCost, 0, 'the group is charged once');
  input.modelId = 'midjourney-v8.2';
  for (const [resolution, cost] of [['1k', 3], ['2k', 4]]) {
    input.midjourneyOptions = { ...input.midjourneyOptions, version:'9', resolution, quality:'2', draft:resolution === '1k' };
    const cheaper = {};
    await handler({ method:'POST', headers:{} }, cheaper, new URL('http://localhost/api/generations'));
    assert.deepEqual(cheaper.body.tasks.map(task => task.creditCost), Array.from({ length:resolution === '1k' ? 24 : 4 }, (_, index) => index ? 0 : cost), `V8.2 ${resolution} has its own price`);
    assert.ok(cheaper.body.tasks.every(task => task.modelId === 'midjourney-v8.2' && task.midjourneyOptions.version === '8.2'), 'the chosen model decides the version');
    assert.ok(cheaper.body.tasks.every(task => task.midjourneyOptions.quality === '' && task.midjourneyOptions.draft === (resolution === '1k')), 'V8.2 ignores quality');
  }
  const style = { ...input.midjourneyOptions, styleReferenceCount:1, styleCodes:'221，333 221', styleWeight:300 };
  input.referenceAssetIds = ['content', 'style'];
  input.midjourneyOptions = style;
  const styled = {};
  await handler({ method:'POST', headers:{} }, styled, new URL('http://localhost/api/generations'));
  const { styleReferenceCount, styleCodes, styleWeight } = styled.body.tasks[0].midjourneyOptions;
  assert.deepEqual([styleReferenceCount, styleCodes, styleWeight], [1, '221 333', 300]);
  for (const change of [{ draft:true }, { exp:101 }, { profileCodes:'a/b' }, { styleReferenceCount:5 }, { styleWeight:1001 }, { styleCodes:'cartoon' }, { styleCodes:'1 2 3 4 5' }]) {
    input.midjourneyOptions = { ...style, ...change };
    await assert.rejects(handler({ method:'POST', headers:{} }, {}, new URL('http://localhost/api/generations')), error => error.statusCode === 400);
  }
  const drafts = async (quantity, options = {}) => {
    input.midjourneyOptions = { aspectRatio:'1:1', resolution:'1k', draft:true, ...options };
    input.quantity = quantity;
    const reply = {};
    await handler({ method:'POST', headers:{} }, reply, new URL('http://localhost/api/generations'));
    return reply;
  };
  for (const [quantity, groups] of [[undefined, 1], [4, 1], [24, 1], [8, 2], [48, 2]]) {
    const { tasks } = (await drafts(quantity)).body;
    assert.deepEqual([tasks.length, tasks.filter(task => task.creditCost).length, new Set(tasks.map(task => task.midjourneyPrimaryId)).size], [groups * 24, groups, groups], `${quantity}`);
    assert.ok(tasks.every(task => task.midjourneyOutputIds.length === 24));
  }
  assert.match((await drafts(12)).body.error, /24 或 48/);
  assert.equal((await drafts(24, { draft:false })).statusCode, 400);
  input.midjourneyOptions = style;
  input.quantity = 2;
  const invalidResponse = {};
  await handler({ method:'POST', headers:{} }, invalidResponse, new URL('http://localhost/api/generations'));
  assert.equal(invalidResponse.statusCode, 400);
  assert.match(invalidResponse.body.error, /4 的倍数/);
});

test('Midjourney grid archive creates four independent image assets', async () => {
  const assets = new Map();
  const tasks = Array.from({ length:4 }, (_, index) => ({
    id:`task-${index + 1}`, type:'image', modelId:'midjourney', midjourneyOutputIndex:index,
    originDeviceId:'device-1', originWorkspaceId:'workspace-1', createdAt:'2026-09-09T00:00:00.000Z', assetId:'',
  }));
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const uploads = [];
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'gugu-mj-archive-'));
  const service = createMediaArchiveService({
    assertGenerationJobLease:() => {}, findAsset:(_userId, assetId) => assets.get(assetId) || null,
    findGeneration:(_userId, taskId) => taskById.get(taskId) || null,
    saveAsset:async (_userId, asset) => { assets.set(asset.id, asset); return asset; },
    saveGenerationAsset:(_userId, asset) => { assets.set(asset.id, asset); return asset; },
    withMediaTempDir:async (_label, callback) => { const dir = await mkdtemp(path.join(tempRoot, 'job-')); try { return await callback(dir); } finally { await rm(dir, { recursive:true, force:true }); } },
    generationAssetExtension:() => '.png', generationAssetName:task => `image-${task.id}.png`, generationSourceHeaders:() => {},
    assetObjectKey:(_userId, storageName) => `assets/${storageName}`,
    download:async (_url, target) => { await writeFile(target, 'composite'); return { contentType:'image/png', size:9 }; },
    put:async (objectKey, sourceFile, mimeType) => { uploads.push({ objectKey, sourceFile, mimeType }); },
    remove:async () => {}, splitImage:async (_source, outputFiles) => { await Promise.all(outputFiles.map((file, index) => writeFile(file, `quadrant-${index}`))); },
    statFile:target => stat(target), now:() => '2026-09-09T00:00:01.000Z',
  });
  try {
    const result = await service.archiveMidjourneyGridResult('user-1', tasks, 'https://example.test/grid.png');
    assert.equal(result.length, 4);
    assert.equal(uploads.length, 4);
    assert.deepEqual(result.map(asset => asset.sourceGenerationId), tasks.map(task => task.id));
    assert.ok(result.every(asset => asset.mimeType === 'image/png' && asset.objectKey && !asset.sourceUrl));
  } finally {
    await rm(tempRoot, { recursive:true, force:true });
  }
});

function gridArchiveHarness({ download, count = 4 }) {
  const assets = new Map();
  const tasks = Array.from({ length:count }, (_, index) => ({ id:`task-${index + 1}`, type:'image', modelId:'midjourney', midjourneyOutputIndex:index, createdAt:'2026-09-09T00:00:00.000Z', assetId:'' }));
  const splits = [];
  return { tasks, splits, assets, makeService:tempRoot => createMediaArchiveService({
    assertGenerationJobLease:() => {}, findAsset:(_userId, assetId) => assets.get(assetId) || null, findGeneration:() => null,
    saveAsset:async (_userId, asset) => asset, saveGenerationAsset:(_userId, asset) => { assets.set(asset.id, asset); return asset; },
    withMediaTempDir:async (_label, callback) => { const dir = await mkdtemp(path.join(tempRoot, 'job-')); try { return await callback(dir); } finally { await rm(dir, { recursive:true, force:true }); } },
    generationAssetExtension:() => '.png', generationAssetName:task => `image-${task.id}.png`, generationSourceHeaders:() => ({}),
    assetObjectKey:(_userId, storageName) => `assets/${storageName}`, download, put:async () => {}, remove:async () => {},
    splitImage:async (source, outputFiles) => { splits.push(source); await Promise.all(outputFiles.map((file, index) => writeFile(file, `quadrant-${index}`))); },
    statFile:target => stat(target), now:() => '2026-09-09T00:00:01.000Z',
  }) };
}

test('Midjourney archive keeps the original single images instead of cutting the grid', async () => {
  const downloaded = [];
  const harness = gridArchiveHarness({ download:async (url, target) => { downloaded.push(url); await writeFile(target, `file:${url}`); return { contentType:'image/png' }; } });
  harness.tasks[0].midjourneyImageUrls = [0, 1, 2, 3].map(index => `https://storage.example/0_${index}.png`);
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'gugu-mj-singles-'));
  try {
    const result = await harness.makeService(tempRoot).archiveMidjourneyGridResult('user-1', harness.tasks, 'https://example.test/grid.png');
    assert.equal(result.length, 4);
    assert.deepEqual(downloaded, harness.tasks[0].midjourneyImageUrls);
    assert.equal(harness.splits.length, 0, 'the grid is not downloaded or cut');
  } finally { await rm(tempRoot, { recursive:true, force:true }); }
});

test('24 drafts are saved in order, a few at a time, and are never cut from a picture', async () => {
  let running = 0, most = 0, broken = false;
  const harness = gridArchiveHarness({ count:24, download:async (url, target) => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, 24 - Number(url.match(/_(\d+)/)[1])));
    running--;
    if (broken && url.endsWith('_9.png')) throw new Error('HTTP 404');
    await writeFile(target, url);
    return { contentType:'image/png' };
  } });
  harness.tasks[0].midjourneyImageUrls = Array.from({ length:24 }, (_, index) => `https://storage.example/0_${index}.png`);
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'gugu-mj-drafts-'));
  try {
    const archive = () => harness.makeService(tempRoot).archiveMidjourneyGridResult('user-1', harness.tasks, 'https://storage.example/0_0.png');
    broken = true;
    await assert.rejects(archive(), /404/);
    assert.equal(running, 0, 'nothing is still being written when the folder goes away');
    broken = false;
    assert.deepEqual((await archive()).map(asset => asset.sourceGenerationId), harness.tasks.map(task => task.id));
    assert.equal(most, 4);
    assert.equal(harness.splits.length, 0);
  } finally { await rm(tempRoot, { recursive:true, force:true }); }
});

test('Midjourney archive falls back to cutting the grid when a single image cannot be downloaded', async () => {
  const downloaded = [];
  const harness = gridArchiveHarness({ download:async (url, target) => {
    downloaded.push(url);
    if (url.endsWith('0_2.png')) throw new Error('HTTP 404');
    await writeFile(target, 'data');
    return { contentType:'image/png' };
  } });
  harness.tasks[0].midjourneyImageUrls = [0, 1, 2, 3].map(index => `https://storage.example/0_${index}.png`);
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'gugu-mj-fallback-'));
  try {
    const result = await harness.makeService(tempRoot).archiveMidjourneyGridResult('user-1', harness.tasks, 'https://example.test/grid.png');
    assert.equal(result.length, 4);
    assert.equal(downloaded.at(-1), 'https://example.test/grid.png');
    assert.equal(harness.splits.length, 1);
  } finally { await rm(tempRoot, { recursive:true, force:true }); }
});
