import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { buildApiModelCatalog, normalizeImageRequest } from '../lib/api-catalog.mjs';
import { MIDJOURNEY_EDIT_IMAGE_LIMIT, midjourneyEditModelId, MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';
import { ensureDefaultImageRoutes } from '../lib/image-routes.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { grantSignupBonus, walletOf } from '../lib/ledger.mjs';
import { findGeneration, insertUser } from '../lib/store.mjs';
import { midjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { createTtapiImageProvider } from '../providers/ttapi-image.mjs';
import { nextImageRoute } from '../services/image-route-failover.mjs';
import * as client from '../public/state/midjourney.js';
import { canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';

const A = 'https://img.example/a.png', B = 'https://img.example/b.png', S = 'https://img.example/style.png';
const task = (modelId, prompt, options = {}) => ({ modelId, prompt, midjourneyOptions:{ aspectRatio:'3:4', resolution:'1k', stylize:100, chaos:0, weird:0, seed:'', imageWeight:1.5, version:MIDJOURNEY_MODELS[modelId].version, edit:true, ...options } });

test('an edit sends the characters as --edit and leaves out what Midjourney refuses there', () => {
  assert.equal(midjourneyPrompt(task('midjourney-v8.2', 'Image1 the girl runs --tile --draft', { styleReferenceCount:1, tile:true, draft:true }), [A, B, S], { styleReferences:true }),
    `the girl runs --ar 3:4 --c 0 --s 100 --w 0 --edit ${A} ${B} --sref ${S} --v 8.2`);
  assert.equal(midjourneyPrompt(task('midjourney-niji-8', `a boy —edit ${A} in the rain`, { resolution:'2k' }), [A]), `a boy in the rain --ar 3:4 --c 0 --s 100 --w 0 --edit ${A} --niji 8 --hd`);
  assert.match(midjourneyPrompt(task('midjourney-v8.2', 'a girl', { edit:false }), [A]), /^https:\/\/img\.example\/a\.png a girl .*--iw 1\.5/, 'a plain reference stays an image prompt');
});

test('edits run in fast mode, never without a character, and never move to another channel', async () => {
  const sent = [], limits = [];
  const provider = createTtapiImageProvider({
    baseUrl:'https://ttapi.example', apiKey:'k', sleep:async () => {}, trackProviderSubmission:promise => promise,
    fetchJson:async (url, options) => { if (options.body) { sent.push(JSON.parse(options.body)); return { status:'SUCCESS', data:{ jobId:'job' } }; } return { status:'SUCCESS', data:{ cdnImage:A } }; },
    videoPollRemainingMs:(_start, max) => { limits.push(max); return max; }, videoPollRequestSignal:() => AbortSignal.timeout(1_000), videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(),
    imageMaxPollDurationMs:600_000, notifyVideoProgress:async () => {}, upstreamRequestErrorDetail:error => error.message, errorMessage:value => value,
  });
  await provider.createImage(task('midjourney-v8.2', 'a girl', { styleReferenceCount:1 }), [A, S]);
  assert.deepEqual([sent[0].mode, sent[0].timeout], ['fast', 540]);
  assert.match(sent[0].prompt, /--edit https:\/\/img\.example\/a\.png --sref https:\/\/img\.example\/style\.png/);
  assert.deepEqual([...new Set(limits)], [600_000], 'the long wait is for relax only');
  await provider.createImage(task('midjourney-niji-8', 'a boy'), [A], { deferPolling:true });
  assert.equal(sent[1].mode, 'fast');
  await assert.rejects(provider.createImage(task('midjourney-v8.2', 'a girl', { styleReferenceCount:1 }), [S]), error => error.upstreamTerminal === true && /角色图已不存在/.test(error.message));
  assert.equal(sent.length, 2);
  assert.equal(nextImageRoute({ type:'image', imageRouteId:'img-midjourney-edit', ...task('midjourney-v8.2', 'a girl') }, new Error('service unavailable'), { selectImageRoute:() => assert.fail('edits stay where they are'), routeUsable:() => false }), null);
});

test('the client offers, prices and checks edits like the server', () => {
  for (const [id, { prices }] of Object.entries(MIDJOURNEY_MODELS)) {
    assert.equal(client.midjourneyJobModel(id, true), midjourneyEditModelId(id));
    assert.equal(client.midjourneyJobModel(id), id);
    for (const [editing, rows] of [[false, prices], [true, MIDJOURNEY_MODELS[midjourneyEditModelId(id)].editPrices]]) for (const { resolution, quality, credits } of rows) {
      assert.equal(client.midjourneyPriceQuality(resolution, editing), quality);
      assert.equal(client.midjourneyCredits(id, resolution, editing), credits);
    }
  }
  assert.equal(client.midjourneyEditImageLimit, MIDJOURNEY_EDIT_IMAGE_LIMIT);
  assert.equal(client.midjourneyEditAvailable('midjourney-v8.2', [{ modelId:'midjourney-v8.2', quality:'标准' }]), false);
  assert.deepEqual(['a --edit https://x.y', 'a —edit', 'a --edited', 'photo-edit'].map(client.typesMidjourneyEdit), [true, true, false, false]);
  assert.equal(client.midjourneyEditAvailable('midjourney', [{ modelId:'midjourney-v8.2', quality:'改图' }]), true, 'V9 edits are sold as V8.2');
  assert.match(client.midjourneyEditProblem('a', 0), /添加角色图/);
  assert.match(client.midjourneyEditProblem(`a --edit ${A} ${B}`, 1), /最多使用 2 张/);
  assert.equal(client.midjourneyEditProblem(`a --edit ${A}`, 1), '');
  const draft = { type:'image', modelId:'midjourney-v8.2', prompt:'a girl', promptSegments:[], aspect:'1:1', quality:'', quantity:4, attachments:[{ id:'one', kind:'image' }], midjourney:{ edit:true, draft:true, tile:true, resolution:'2k' } };
  const config = { imageModels:Object.values(MIDJOURNEY_MODELS) }, payload = value => canvasGenerationPayload(structuredClone(value), config);
  const { midjourneyOptions } = payload(draft);
  assert.deepEqual([midjourneyOptions.edit, midjourneyOptions.draft, midjourneyOptions.tile], [true, false, false]);
  assert.equal(payload({ ...draft, modelId:'midjourney', midjourney:{ edit:true } }).midjourneyOptions.edit, true, 'V9 can be asked for an edit');
  assert.throws(() => payload({ ...draft, attachments:[] }), /添加角色图/);
});

test('the open platform accepts edit only where it works', () => {
  const imageModels = Object.values(MIDJOURNEY_MODELS);
  const prices = imageModels.flatMap(model => [...model.prices, ...(model.editPrices || [])].map(({ quality, credits }) => ({ modelId:model.id, quality, credits, yuan:credits / 10, unit:'request' })));
  const [v9, v82, niji] = buildApiModelCatalog({ imageModels, prices, imageAspectRatios:['1:1'] });
  assert.deepEqual([v9.edit.model, v9.edit.pricing], ['midjourney-v8.2', v82.edit.pricing]);
  const switched = normalizeImageRequest(v9, { prompt:'a girl', edit:true, quality:'4' }, { referenceCount:1 });
  assert.deepEqual([switched.input.modelId, switched.params.version, switched.params.quality], ['midjourney', '9', undefined]);
  assert.equal(normalizeImageRequest(v9, { prompt:'a girl' }, { referenceCount:1 }).input.modelId, 'midjourney');
  assert.deepEqual(v82.edit.pricing.map(row => [row.resolution, row.credits]), [['1k', 5], ['2k', 9]]);
  assert.ok(niji.parameters.some(item => item.name === 'edit'));
  const made = normalizeImageRequest(v82, { prompt:'a girl', edit:true, resolution:'2k' }, { referenceCount:1 });
  assert.equal(made.input.midjourneyOptions.edit, true);
  assert.equal(made.params.edit, true);
  assert.equal(normalizeImageRequest(v82, { prompt:'a girl' }, { referenceCount:1 }).params.edit, undefined);
  assert.equal(normalizeImageRequest(niji, { prompt:`a girl --edit ${A}` }).params.edit, true);
  for (const [model, body, referenceCount, param] of [[v9, { edit:true }, 0, 'image'], [v82, { edit:true }, 0, 'image'], [v82, { edit:true }, 3, 'image'], [v82, { edit:true, tile:true }, 1, 'tile'], [v82, { edit:true, draft:true }, 1, 'draft']]) {
    assert.throws(() => normalizeImageRequest(model, { prompt:'a girl', ...body }, { referenceCount }), error => error.apiParam === param);
  }
  const [closedV9, closed] = buildApiModelCatalog({ imageModels, prices:prices.filter(row => !/改图/.test(row.quality)), imageAspectRatios:['1:1'] });
  assert.throws(() => normalizeImageRequest(closedV9, { prompt:'a girl', edit:true }, { referenceCount:1 }), error => error.apiParam === 'edit');
  assert.equal(closed.edit, undefined, 'not offered without its channel');
});

test('an edit is charged by its own price, retried on its channel and refunded when it fails', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-edit-'));
  Object.assign(process.env, { DATA_DIR:dir, TTAPI_API_KEY:'ttapi-test', TUZI_DEFAULT_API_KEY:'tuzi-test' });
  const { __test } = await import('../server.mjs');
  openDatabase({ file:path.join(dir, 'studio.db') });
  const originalFetch = globalThis.fetch;
  try {
    ensureDefaultModelRoutes(); ensureDefaultImageRoutes();
    const at = new Date().toISOString();
    const user = { id:randomUUID(), username:'edit', passwordHash:'x', role:'user', status:'active', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt:at, updatedAt:at };
    insertUser(user);
    await grantSignupBonus(user.id, 30);
    const scope = { deviceId:'edit-device', workspaceId:'edit-workspace' };
    const submit = (modelId, prompt, options = {}, extra = {}) => __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId, prompt, quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k', ...options }, ...extra } });
    const refuses = async (promise, pattern) => {
      const result = await promise.catch(error => ({ status:error.statusCode, data:{ error:error.message } }));
      assert.equal(result.status, 400); assert.match(result.data.error, pattern);
    };
    await refuses(submit('midjourney-v8.2', 'a girl', { edit:true }), /添加角色图/);
    await refuses(submit('midjourney-v8.2', `a girl --edit ${A} ${B} ${S}`), /最多使用 2 张/);
    // Only the description counts, not its links and parameters.
    await refuses(submit('midjourney-v8.2', `${'a'.repeat(1025)} --edit ${A}`), /最多 1024 个字符/);
    assert.equal(walletOf(user.id).balance, 30);

    const urls = [];
    globalThis.fetch = async (url, options = {}) => {
      if (options.body) urls.push([String(url), JSON.parse(options.body)]);
      return new Response(JSON.stringify({ status:'FAILED', message:'Execution error, system exception.' }), { status:200, headers:{ 'Content-Type':'application/json' } });
    };
    const large = await submit('midjourney-niji-8', `a boy --edit ${A}`, { resolution:'2k' });
    assert.equal(large.status, 202);
    assert.equal(walletOf(user.id).balance, 21);
    const made = await submit('midjourney', `a girl --sref 123 --edit ${A}`);
    assert.equal(walletOf(user.id).balance, 16);
    const read = () => findGeneration(user.id, made.data.tasks[0].id, scope);
    assert.deepEqual([read().modelId, read().midjourneyOptions.version, read().midjourneyOptions.quality], ['midjourney', '9', ''], 'the job shows the version that was chosen');
    assert.deepEqual([made.data.tasks[0].modelId, made.data.tasks[0].midjourneyOptions.version], ['midjourney', '9']);
    // Times such as 58.279Z also hold "8.2".
    assert.doesNotMatch(JSON.stringify(made.data).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, ''), /8\.2/);
    assert.deepEqual([read().provider, read().imageRouteId, read().midjourneyOptions.edit], ['ttapi', 'img-midjourney-edit', true]);
    for (let index = 0; index < 8 && read().status !== 'failed'; index++) await __test.processGenerationTask(user.id, read());
    assert.equal(read().status, 'failed');
    assert.equal(read().creditStatus, 'refunded');
    assert.equal(read().styleReferenceSkipped, false);
    assert.equal(walletOf(user.id).balance, 21);
    assert.ok(urls.length > 1 && urls.every(([url, body]) => url.startsWith('https://api.ttapi.io/') && body.mode === 'fast' && body.prompt.includes(`--edit ${A} --sref 123 --v 8.2`) && !/--q /.test(body.prompt)));
    // The limit is for the description alone, so parameters and links may come on top of it.
    assert.equal((await submit('midjourney-v8.2', `${'a'.repeat(1024)} --no text, watermark --edit ${A}`)).status, 202);
  } finally {
    globalThis.fetch = originalFetch;
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});
