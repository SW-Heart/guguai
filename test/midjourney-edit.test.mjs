import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { buildApiModelCatalog, normalizeImageRequest } from '../lib/api-catalog.mjs';
import { MIDJOURNEY_EDIT_IMAGE_LIMIT, midjourneyEditModelId, MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';
import { APILIO_EDIT_ROUTE_ID, ensureDefaultImageRoutes, imageRouteHealth, midjourneyEditRoute } from '../lib/image-routes.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { grantSignupBonus, walletOf } from '../lib/ledger.mjs';
import { findGeneration, insertUser } from '../lib/store.mjs';
import { midjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { createTtapiImageProvider } from '../providers/ttapi-image.mjs';
import { supportsActions } from '../services/midjourney-actions.mjs';
import { nextImageRoute } from '../services/image-route-failover.mjs';
import * as client from '../public/state/midjourney.js';
import * as hints from '../public/state/midjourney-hints.js';
import { canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';

const A = 'https://img.example/a.png', B = 'https://img.example/b.png', S = 'https://img.example/style.png';
const task = (modelId, prompt, options = {}) => ({ modelId, prompt, midjourneyOptions:{ aspectRatio:'3:4', resolution:'1k', stylize:100, chaos:0, weird:0, seed:'', imageWeight:1.5, version:MIDJOURNEY_MODELS[modelId].version, edit:true, ...options } });

test('an edit sends the characters as --edit and leaves out what Midjourney refuses there', () => {
  assert.equal(midjourneyPrompt(task('midjourney-v8.2', 'Image1 the girl runs --tile --draft', { styleReferenceCount:1, tile:true, draft:true }), [A, B, S], { styleReferences:true }),
    `image 1 the girl runs --ar 3:4 --c 0 --s 100 --w 0 --edit ${A} ${B} --sref ${S} --v 8.2`);
  const mentions = 'the man of image 1 wears the badge (image 2)';
  assert.ok(midjourneyPrompt(task('midjourney-v8.2', mentions), [A, B]).startsWith(`${mentions} --ar`), 'an edit keeps which picture is which');
  assert.ok(midjourneyPrompt(task('midjourney-v8.2', 'Image1 a girl', { edit:false }), [A]).startsWith(`${A} a girl --ar`), 'elsewhere the links take their place');
  assert.equal(midjourneyPrompt(task('midjourney-niji-8', `a boy —edit ${A} in the rain`, { resolution:'2k' }), [A]), `a boy in the rain --ar 3:4 --c 0 --s 100 --w 0 --edit ${A} --niji 8 --hd`);
  assert.match(midjourneyPrompt(task('midjourney-v8.2', 'a girl', { edit:false }), [A]), /^https:\/\/img\.example\/a\.png a girl .*--iw 1\.5/, 'a plain reference stays an image prompt');
});

test('edits on TTAPI run in fast mode, never without a character, and never move to a drawing channel', async () => {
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

test('an edit goes to Apilio relax first and to TTAPI when Apilio refuses, breaks or is too slow; a masked one only to TTAPI', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-edit-apilio-'));
  Object.assign(process.env, { DATA_DIR:dir, TTAPI_API_KEY:'ttapi-test', TUZI_DEFAULT_API_KEY:'tuzi-test', APILIO_API_KEY:'apilio-test' });
  const { __test } = await import('../server.mjs');
  openDatabase({ file:path.join(dir, 'studio.db') });
  const originalFetch = globalThis.fetch;
  try {
    ensureDefaultModelRoutes(); ensureDefaultImageRoutes();
    imageRouteHealth.succeeded(APILIO_EDIT_ROUTE_ID);
    assert.deepEqual([midjourneyEditRoute().provider, midjourneyEditRoute({ masked:true }).provider, midjourneyEditRoute({ env:{ TTAPI_API_KEY:'x' } }).provider], ['apilio', 'ttapi', 'ttapi']);
    assert.equal(midjourneyEditRoute({ masked:true, env:{ APILIO_API_KEY:'x' } }), null);
    assert.equal(supportsActions(task('midjourney-v8.2', 'a girl'), { upscalable:true }), false);
    assert.equal(supportsActions(task('midjourney-v8.2', 'a girl', { edit:false }), { upscalable:true }), true);
    const at = new Date().toISOString();
    const user = { id:randomUUID(), username:'edit2', passwordHash:'x', role:'user', status:'active', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt:at, updatedAt:at };
    insertUser(user);
    await grantSignupBonus(user.id, 100);
    const scope = { deviceId:'edit-device', workspaceId:'edit-workspace' };
    let sent = [], refusal;
    globalThis.fetch = async (url, options = {}) => {
      if (options.body) sent.push([String(url), JSON.parse(options.body)]);
      const reply = String(url).includes('ttapi') ? { status:'SUCCESS', data:{ jobId:'tt-job' } } : options.method === 'POST' && refusal ? { code:4, description:refusal } : options.method === 'POST' ? { code:1, result:'ap-job' } : { status:'IN_PROGRESS', startTime:1, progress:'10%' };
      return new Response(JSON.stringify(reply), { status:200, headers:{ 'Content-Type':'application/json' } });
    };
    const start = async modelId => {
      sent = [];
      const made = await __test.generationRoute.submit({ user, scope, input:{ type:'image', modelId, prompt:`a girl --thinking high --edit ${A} ${B}`, quantity:4, referenceAssetIds:[], midjourneyOptions:{ aspectRatio:'1:1', resolution:'1k' } } });
      assert.equal(made.status, 202);
      const read = () => findGeneration(user.id, made.data.tasks[0].id, scope);
      return { read, run:() => __test.processGenerationTask(user.id, read()) };
    };
    const hosts = () => sent.map(([url]) => url.includes('ttapi') ? 'ttapi' : 'apilio');

    for (const [modelId, version] of [['midjourney', '--v 8.2'], ['midjourney-v8.2', '--v 8.2'], ['midjourney-niji-8', '--niji 8']]) {
      refusal = '';
      const job = await start(modelId);
      await job.run();
      assert.deepEqual([job.read().provider, job.read().providerTaskId], ['apilio', 'ap-job']);
      assert.match(sent[0][0], /\/mj-relax\/mj\/submit\/imagine$/, 'its fast mode ignores the pictures');
      assert.ok(sent[0][1].prompt.includes(`--edit ${A} ${B}`) && sent[0][1].prompt.includes(version) && !sent[0][1].prompt.includes('--thinking'));
    }

    refusal = '消息包含敏感词汇';
    const refused = await start('midjourney-v8.2'), balance = walletOf(user.id).balance;
    await refused.run(); await refused.run();
    assert.deepEqual(hosts(), ['apilio', 'ttapi']);
    assert.deepEqual([refused.read().provider, refused.read().imageRouteId, refused.read().providerTaskId], ['ttapi', 'img-midjourney-edit', 'tt-job']);
    assert.equal(walletOf(user.id).balance, balance, 'moving on is not charged again');

    refusal = '';
    const slow = await start('midjourney-v8.2');
    await slow.run();
    const waiting = slow.read();
    for (const key of ['submittedAt', 'attemptStartedAt']) waiting[key] = new Date(Date.parse(waiting[key] || waiting.createdAt) - 6.1 * 60_000).toISOString();
    await __test.processGenerationTask(user.id, waiting);
    await slow.run();
    assert.deepEqual(hosts(), ['apilio', 'ttapi']);

    // Three broken jobs pause it: the next edits start on TTAPI at once.
    imageRouteHealth.succeeded(APILIO_EDIT_ROUTE_ID);
    refusal = 'service unavailable';
    for (let count = 0; count < 3; count++) { const job = await start('midjourney-v8.2'); await job.run(); await job.run(); await job.run(); assert.equal(hosts().at(-1), 'ttapi'); }
    assert.equal(imageRouteHealth.paused(APILIO_EDIT_ROUTE_ID), true);
    assert.equal((await start('midjourney-v8.2')).read().provider, 'ttapi');
  } finally {
    imageRouteHealth.succeeded(APILIO_EDIT_ROUTE_ID);
    delete process.env.APILIO_API_KEY;
    globalThis.fetch = originalFetch;
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});

test('an edit goes to our own account first, 2K in relax and standard in fast mode, and leaves it when refused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-edit-own-'));
  openDatabase({ file:path.join(dir, 'studio.db') });
  try {
    ensureDefaultModelRoutes(); ensureDefaultImageRoutes();
    const env = { MJAPI_API_KEY:'x', APILIO_API_KEY:'x', TTAPI_API_KEY:'x' };
    const order = [], ids = [];
    for (let route; (route = midjourneyEditRoute({ env, resolution:'2k', excludeRouteIds:ids, failoverOnly:true }));) { ids.push(route.id); order.push(`${route.provider} ${route.upstreamModelId}`.trim()); }
    assert.deepEqual(order, ['mjapi', 'mjapi fast', 'apilio', 'ttapi']);
    assert.equal(midjourneyEditRoute({ env, resolution:'1k' }).id, ids[1]);
    const masked = [];
    for (let route; (route = midjourneyEditRoute({ env, masked:true, resolution:'2k', excludeRouteIds:masked, failoverOnly:true }));) masked.push(route.id);
    assert.deepEqual(masked, [ids[0], ids[1], ids[3]], 'Apilio cannot redraw an area');
    const job = { type:'image', provider:'mjapi', modelId:'midjourney-v8.2', imageRouteId:ids[0], midjourneyOptions:{ edit:true, resolution:'2k' } };
    const next = (message, extra = {}) => nextImageRoute(job, Object.assign(new Error(message), extra), { selectImageRoute:() => null, selectEditRoute:options => midjourneyEditRoute({ env, ...options }) });
    assert.equal(next('消息包含敏感词汇').provider, 'apilio', 'both modes review alike');
    assert.equal(next('timed out', { pollTimedOut:true }).id, ids[1]);
  } finally {
    closeDatabase({ checkpoint:false });
    rmSync(dir, { recursive:true, force:true });
  }
});

test('every Midjourney option says what it does, and keeping the person points to an edit', () => {
  const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const canvas = read('features/drama/director-workspace.js'), html = read('index.html');
  const named = { profileCodes:'Profile', negativePrompt:'Negative' };
  for (const name of Object.keys(hints.MIDJOURNEY_OPTION_HINTS)) assert.ok(html.includes(`id="imageMj${named[name] || name[0].toUpperCase() + name.slice(1)}"`), name);
  for (const [, name] of canvas.matchAll(/data-gen-mj="(\w+)"/g)) assert.ok(hints.MIDJOURNEY_OPTION_HINTS[name] && canvas.includes(`mjHint('${name}')`), name);
  for (const id of ['imageMjReferenceHint', 'imageMjSwitchToEdit', 'imageMjStyleHint']) assert.ok(html.includes(`id="${id}"`), id);
  for (const file of ['app.js', 'features/drama/director-workspace.js']) assert.ok(read(file).includes('state/midjourney-hints.js?v=1'), file);
  for (const text of ['保持参考图片中的人物不动 改变光影和色彩', '保持人物脸型不变，改变背景', '人物神态动作保持不动', '不要改变人物，只换背景', '衣服换成红色，脸不要变']) assert.equal(hints.asksToKeepPerson(text), true, text);
  for (const text of ['', '一个女孩在雨中奔跑', '保持画面干净，人物站在海边', '人物穿着红色长裙，背景是雪山']) assert.equal(hints.asksToKeepPerson(text), false, text);
});

test('an area painted over is described without what was removed from it', () => {
  const ask = (prompt, painted = 'magenta') => midjourneyPrompt(task('midjourney', prompt, { masked:true }), [A], { thinking:false, painted });
  const wanted = prompt => ask(prompt).match(/^Fill the solid magenta area with: (.*)\. Keep the rest of the picture exactly the same\. --ar 3:4 /)[1];
  assert.equal(ask('a red hat --no feather', 'green'), `Fill the solid green area with: a red hat. Keep the rest of the picture exactly the same. --ar 3:4 --c 0 --s 100 --w 0 --no feather --edit ${A} --v 8.2`);
  assert.equal(midjourneyPrompt(task('midjourney', 'a red hat', { masked:true }), [A], { thinking:false }), 'a red hat --c 0 --s 100 --w 0 --v 8.2', 'a cut-out picture is sent apart');
  for (const text of ['把帽子去掉', '请删除文字。', 'remove the hat and scarf', 'Erase the logo.']) assert.match(wanted(text), /^the scene around it/, text);
  for (const [text, left] of [['去掉这把剑，只留后面的树林', '只留后面的树林'], ['去掉帽子换成金色皇冠', '换成金色皇冠'], ['Remove the hat and add a crown', 'add a crown'], ['不要去掉眼镜，改成红色', '不要去掉眼镜，改成红色'], ['一束向日葵，没有叶子', '一束向日葵，没有叶子']]) assert.equal(wanted(text), left);
});
