import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const frontend = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const backend = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const submission = frontend.slice(frontend.indexOf('async function submitGeneration('), frontend.indexOf("$('#imageModel').addEventListener", frontend.indexOf('async function submitGeneration(')));

function submissionContext({ resolve, requests }) {
  const state = { credits:0, videoPromptMentions:[], imagePromptMentions:[], files:[], refs:{ image:[], video:['local-1','local-2','local-3'] }, tasks:[], generationPreparations:[], modelQuote:{ signature:'old', priceVersion:'old' }, uploadJobs:[], videoFrames:{} };
  const messages = [];
  const context = vm.createContext({
    state, generationSubmissionForms:new Set(), accountScope:{ snapshot:() => ({}), isCurrent:() => true },
    $:() => null, currentVideoQuoteInput:() => null, removeUploadJob() {}, videoPromptMentions:[], imagePromptMentions:[],
    videoPromptText:() => '视频', imagePromptText:() => '', pendingReferenceJob:() => null, needsReferenceUpload:() => false,
    resolveReferenceAssetIds:resolve, referenceCountsForIds:ids => ({ image:ids.length, video:0, audio:0 }),
    renderTasks:() => {}, renderReferences:() => {}, mergeTasksIntoLoadedHistory:() => {}, setCreditBalance:() => {},
    setVideoPromptText:() => {}, setImagePromptText:() => {}, videoPromptEditor:() => ({ dispatchEvent:() => {} }),
    imagePromptEditor:() => ({ dispatchEvent:() => {} }), toast:message => messages.push(message), loadTasks:async () => {}, loadCredits:async () => {},
    syncVideoPromptState:() => {}, updateVideoCost:() => {}, syncImagePromptState:() => {}, updateImageCost:() => {},
    creditText:value => String(value), crypto:{ randomUUID:() => 'request-1' }, Event:class {},
    window:{}, console, api:async (path, options) => {
      const body = JSON.parse(options.body);
      requests.push({ path, body });
      if (path === '/api/model-quote') return { priceVersion:'price-for-two', credits:36 };
      if (path === '/api/generations') return { id:'task-1', creditCost:36, balance:64 };
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  vm.runInContext(submission, context);
  return { context, state, messages };
}

test('reference upload finishes before quote and charge', async () => {
  const requests = [];
  const { context } = submissionContext({
    resolve:async () => { requests.push({ path:'upload' }); return ['cloud-1','cloud-2','cloud-3']; }, requests,
  });
  await context.submitGeneration('video', {}, { modelId:'seedance-2.0', prompt:'视频', referenceAssetIds:['local-1','local-2','local-3'], quality:'720p', duration:15, aspectRatio:'16:9', generationType:'REFERENCE' });
  assert.deepEqual(requests.map(item => item.path), ['upload','/api/model-quote','/api/generations']);
  assert.equal(requests[1].body.referenceCounts.image, 3);
  assert.deepEqual(Array.from(requests[2].body.referenceAssetIds), ['cloud-1','cloud-2','cloud-3']);
  assert.equal(requests[2].body.expectedPriceVersion, 'price-for-two');
  assert.equal(requests[2].body.deferReferenceUpload, undefined);
});

test('duplicate reference slots are quoted and submitted as separate positions', async () => {
  const requests = [];
  const { context, state } = submissionContext({
    resolve:async () => { requests.push({ path:'upload' }); return ['cloud-1','cloud-1','cloud-2']; }, requests,
  });
  await context.submitGeneration('video', {}, { modelId:'seedance-2.0', prompt:'视频', referenceAssetIds:['local-1','local-2','local-3'], quality:'720p', duration:15, aspectRatio:'16:9', generationType:'REFERENCE' });
  assert.deepEqual(requests.map(item => item.path), ['upload','/api/model-quote','/api/generations']);
  assert.equal(requests[1].body.referenceCounts.image, 3);
  assert.deepEqual(Array.from(requests[2].body.referenceAssetIds), ['cloud-1','cloud-1','cloud-2']);
  assert.equal(state.tasks.length, 1);
});

test('eight local reference slots can resolve to the same cloud image without collapsing', async () => {
  const source = frontend.slice(frontend.indexOf('async function resolveReferenceAssetIds('), frontend.indexOf('function referenceCountsForIds(', frontend.indexOf('async function resolveReferenceAssetIds(')));
  const ids = Array.from({ length:8 }, (_, index) => `local-${index}`);
  const context = vm.createContext({
    state:{ files:[] }, pendingReferenceJob:id => ({ id }), uploadPendingReferenceJob:async () => ({ id:'cloud-1' }),
    replacePendingReferenceId:() => {}, isRemoteReferenceReady:() => false, needsReferenceUpload:() => false,
    renderReferences:() => {},
  });
  vm.runInContext(source, context);
  assert.deepEqual(Array.from(await context.resolveReferenceAssetIds(ids)), Array(8).fill('cloud-1'));
});

test('video reference list retains eight positions for one image', () => {
  const source = frontend.slice(frontend.indexOf('function normalizeVideoReferenceIds('), frontend.indexOf('function desktopMediaKind(', frontend.indexOf('function normalizeVideoReferenceIds(')));
  const context = vm.createContext({
    referenceLimits:() => ({ image:9, video:0, audio:0, total:9 }),
    referenceFileKinds:() => new Set(['image']), referenceFileById:() => ({ kind:'image' }),
  });
  vm.runInContext(source, context);
  assert.deepEqual(Array.from(context.normalizeVideoReferenceIds(Array(8).fill('cloud-1'), 'seedance-2.0')), Array(8).fill('cloud-1'));
});

test('server validates reference limits by positions and retains repeated asset IDs', async () => {
  const source = backend.slice(backend.indexOf('async function validateReferenceAssets('), backend.indexOf('function referenceAssetCounts(', backend.indexOf('async function validateReferenceAssets(')));
  let readinessChecks = 0;
  const context = vm.createContext({
    safeId:value => value, findAsset:(_userId, id) => ({ id, kind:'image', size:100, name:'same.png' }),
    maxReferenceImageBytes:20_000_000, maxUploadBytes:25_000_000,
    referenceAssetHasReadableSource:async () => { readinessChecks++; return true; },
  });
  vm.runInContext(source, context);
  const limits = { image:9, video:0, audio:0, total:9 };
  assert.deepEqual(Array.from(await context.validateReferenceAssets('user', Array(8).fill('cloud-1'), limits)), Array(8).fill('cloud-1'));
  assert.equal(readinessChecks, 1);
  await assert.rejects(context.validateReferenceAssets('user', Array(10).fill('cloud-1'), limits), /最多支持 9 个/);
});

test('server stages one file but forwards all eight reference positions', async () => {
  const source = backend.slice(backend.indexOf('async function resolveRefs('), backend.indexOf('async function validateReferenceAssets(', backend.indexOf('async function resolveRefs(')));
  let staged = 0;
  const context = vm.createContext({
    kling45Channel:() => null,
    withMediaTempDir:async (_name, callback) => callback('/tmp'),
    findAsset:(_userId, id) => ({ id, kind:'image' }),
    stageImageReference:async () => { staged++; return 'https://example.test/same.png'; },
  });
  vm.runInContext(source, context);
  const refs = await context.resolveRefs('user', Array(8).fill('cloud-1'), { id:'task', routeId:'route', referenceLimits:{ total:9 } });
  assert.deepEqual(Array.from(refs.images), Array(8).fill('https://example.test/same.png'));
  assert.equal(staged, 1);
});

test('failed reference upload does not create a charged task', async () => {
  const requests = [];
  const { context, state } = submissionContext({ resolve:async () => { throw new Error('上传失败'); }, requests });
  await context.submitGeneration('video', {}, { modelId:'seedance-2.0', prompt:'视频', referenceAssetIds:['local-1'], quality:'720p', duration:15, aspectRatio:'16:9', generationType:'REFERENCE' });
  assert.deepEqual(requests, []);
  assert.deepEqual(state.tasks, []);
});

test('every reference image of 10 MB or more is made smaller before it is sent, for images and videos', async () => {
  const start = backend.indexOf('async function stageImageReference(');
  const source = backend.slice(start, backend.indexOf('async function resolveImageRefs(', start));
  const limit = 10 * 1024 * 1024 - 1;
  assert.match(backend, /const maxSentReferenceImageBytes = 10 \* 1024 \* 1024 - 1;/);
  const caps = [], sent = [];
  const context = vm.createContext({
    r2Reference:{}, maxSentReferenceImageBytes:limit, console:{ info() {}, warn() {}, error() {} },
    ensureLocalAsset:async () => '/tmp/big.png',
    referenceImageFitter:{ fitToBytes:async (_file, maxBytes) => { caps.push(maxBytes); return { file:'/tmp/big-fit.jpg', mimeType:'image/jpeg', size:1, resized:true }; } },
    r2ReferenceImageKey:(_user, _task, asset) => asset.mimeType,
    putR2ReferenceObject:async (key, file, mimeType) => { sent.push([key, file, mimeType]); return { attempts:1 }; },
    publicR2ReferenceUrl:() => 'https://example.test/ref.jpg', scheduleR2ReferenceImageCleanup() {},
  });
  vm.runInContext(source, context);
  const asset = { id:'a', kind:'image', mimeType:'image/png', size:15 * 1024 * 1024 };
  await context.stageImageReference('u', { id:'t', type:'video' }, asset, '/tmp');
  await context.stageImageReference('u', { id:'t', type:'image' }, asset, '/tmp', { maxBytes:5000 });
  assert.deepEqual(caps, [limit, 5000]);
  assert.deepEqual(sent, Array(2).fill(['image/jpeg', '/tmp/big-fit.jpg', 'image/jpeg']));
  // Links sent through the API stay untouched.
  assert.equal(await context.stageImageReference('u', { id:'t', type:'video' }, { externalUrl:'https://example.test/x.png' }, '/tmp'), 'https://example.test/x.png');
  assert.equal(caps.length, 2);
  assert.doesNotMatch(frontend, /请选择小于 10 MB/);
});

test('ten references upload two at a time, keep their order, and stop starting new uploads after a failure', async () => {
  const source = frontend.slice(frontend.indexOf('async function resolveReferenceAssetIds('), frontend.indexOf('function referenceCountsForIds(', frontend.indexOf('async function resolveReferenceAssetIds(')));
  let active = 0, peak = 0;
  const started = [];
  const context = vm.createContext({
    state:{ files:[] }, pendingReferenceJob:id => ({ id }),
    uploadPendingReferenceJob:async job => {
      started.push(job.id);
      active += 1; peak = Math.max(peak, active);
      // Later references finish first, so order must come from the slot, not completion.
      await new Promise(resolve => setTimeout(resolve, 20 - Number(job.id.split('-')[1])));
      active -= 1;
      if (job.id === 'local-bad') throw new Error('参考素材上传失败，请重新上传后再试');
      return { id:job.id.replace('local', 'cloud') };
    },
    replacePendingReferenceId:() => {}, isRemoteReferenceReady:() => false, needsReferenceUpload:() => false,
    renderReferences:() => {}, setTimeout,
  });
  vm.runInContext(source, context);
  const ids = Array.from({ length:10 }, (_, index) => `local-${index}`);
  assert.deepEqual(Array.from(await context.resolveReferenceAssetIds(ids)), ids.map(id => id.replace('local', 'cloud')));
  assert.equal(peak, 2);

  started.length = 0;
  await assert.rejects(context.resolveReferenceAssetIds(['local-bad', 'local-1', 'local-2', 'local-3', 'local-4']), /上传失败/);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.ok(started.length < 5, `started ${started.join(',')}`);
});
