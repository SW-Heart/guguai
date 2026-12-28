import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { createYkImageProvider, ykIdempotencyKey } from '../providers/yk-image.mjs';
import { GPT_IMAGE_26_DIMENSIONS, GPT_IMAGE_26_YK_DIMENSIONS, gptImage26YkSize } from '../lib/gpt-image-26.mjs';
import { createReferenceImageFitter, referenceImageByteBudget } from '../services/reference-image-fit.mjs';

function provider(fetchJson) {
  return createYkImageProvider({
    baseUrl:'https://yk.example', apiKey:'yk-test-key', fetchJson,
    trackProviderSubmission:operation => operation, sleep:async () => {},
    videoPollRemainingMs:() => 1000, videoPollRequestSignal:() => undefined,
    videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(),
    imageMaxPollDurationMs:1000, errorMessage:(value, fallback) => (typeof value === 'string' && value) || fallback,
    upstreamRequestErrorDetail:error => error.message,
  });
}
const done = (id, url) => ({ id, status:'succeeded', jobs:[{ id:'job', status:'succeeded', url }], data:[{ url }] });
const gptTask = (extra = {}) => ({ id:'gen-1', modelId:'gpt-image-2.6', model:'gpt-image-2.6', prompt:'白猫', size:'1:1', quality:'1k', ...extra });

test('Seedream 5.5 asks YK for its native 2K model, with at most ten references', async () => {
  const task = { id:'gen-5', modelId:'seedream-5.5', model:'seedream-5.5', prompt:'白猫', size:'16:9', quality:'2k' };
  const bodies = [];
  const yk = provider(async (url, options) => { bodies.push([url, JSON.parse(options.body)]); return done('req-5', 'https://yk.example/v1/files/s'); });
  await yk.createImage(task, []);
  await yk.createImage(task, Array.from({ length:12 }, (_, index) => `https://cdn.example/${index}.png`));
  assert.deepEqual(bodies[0], ['https://yk.example/v1/images/generations', { model:'yk-seedream-55-native', prompt:'白猫', size:'2048x1152', n:1, response_format:'url' }]);
  assert.equal(bodies[1][0], 'https://yk.example/v1/images/edits');
  assert.equal(bodies[1][1].image_urls.length, 10);
  const refuse = provider(() => assert.fail('unsupported requests must not be submitted'));
  for (const change of [{ size:'2:1' }, { quality:'1k' }]) await assert.rejects(refuse.createImage({ ...task, ...change }, []), error => error.upstreamTerminal === true);
});

test('the YK size table covers every aspect ratio and tier GPT Image 2.6 offers', () => {
  assert.deepEqual(Object.keys(GPT_IMAGE_26_YK_DIMENSIONS), Object.keys(GPT_IMAGE_26_DIMENSIONS));
  assert.equal(gptImage26YkSize('1:1', '4k'), '4096x4096');
  assert.equal(gptImage26YkSize('16:9', '2k'), '2048x1152');
  assert.equal(gptImage26YkSize('3:2', '2k'), '2048x1365');
  assert.equal(gptImage26YkSize('9:16', '4K'), '2304x4096');
  // A WJ pixel size is translated to the matching YK size.
  assert.equal(gptImage26YkSize('3840x2160'), '4096x2304');
  assert.equal(gptImage26YkSize('21:9', '1k'), '');
});

test('GPT Image 2.6 asks YK asynchronously with the YK model, its size and a stable UUID key', async () => {
  for (const [aspect, quality, size] of [['1:1', '1k', '1024x1024'], ['16:9', '2k', '2048x1152'], ['9:16', '4k', '2304x4096']]) {
    const task = gptTask({ size:aspect, quality });
    const yk = provider(async (url, options) => {
      assert.equal(url, 'https://yk.example/v1/images/generations');
      assert.equal(options.headers.Authorization, 'Bearer yk-test-key');
      assert.equal(options.headers.Prefer, 'respond-async');
      assert.match(options.headers['Idempotency-Key'], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(options.headers['Idempotency-Key'], ykIdempotencyKey(task));
      assert.deepEqual(JSON.parse(options.body), { model:'yk-image-26', prompt:'白猫', size, n:1, response_format:'url' });
      return done('req-1', 'https://yk.example/v1/files/a');
    });
    assert.deepEqual(await yk.createImage(task, []), { provider:'yk', taskId:'req-1', url:'https://yk.example/v1/files/a' });
  }
  assert.notEqual(ykIdempotencyKey({ id:'gen-1' }), ykIdempotencyKey({ id:'gen-1', generationRetryCount:1 }));
  const custom = provider(async (_url, options) => {
    assert.equal(JSON.parse(options.body).model, 'yk-image-26-alt');
    return done('req-2', 'https://yk.example/v1/files/b');
  });
  await custom.createImage(gptTask({ imageUpstreamModelId:'yk-image-26-alt' }), []);
  const refuse = provider(() => assert.fail('unsupported requests must not be submitted'));
  await assert.rejects(refuse.createImage(gptTask({ size:'2:1' }), []), error => error.upstreamTerminal === true);
  await assert.rejects(refuse.createImage(gptTask({ modelId:'seedream-5.0', model:'seedream-5.0' }), []), error => error.upstreamTerminal === true);
});

test('reference images go to the edits endpoint, capped at sixteen', async () => {
  const refs = Array.from({ length:18 }, (_, index) => `https://cdn.example/${index}.png`);
  const yk = provider(async (url, options) => {
    assert.equal(url, 'https://yk.example/v1/images/edits');
    assert.deepEqual(JSON.parse(options.body).image_urls, refs.slice(0, 16));
    return done('req-3', 'https://yk.example/v1/files/c');
  });
  assert.equal((await yk.createImage(gptTask({ quality:'2k' }), refs)).url, 'https://yk.example/v1/files/c');
});

test('an accepted job is saved, then polled at /v1/jobs until it succeeds', async () => {
  const calls = [];
  const states = [
    { id:'req-4', status:'processing', jobs:[{ status:'running', url:null }], data:[] },
    done('req-4', 'https://yk.example/v1/files/d'),
  ];
  const yk = provider(async (url, options = {}) => {
    calls.push(`${options.method || 'GET'} ${url}`);
    if (options.method === 'POST') return { id:'req-4', status:'processing', jobs:[{ status:'running', url:null }], data:[] };
    return states.shift();
  });
  const submitted = [];
  const result = await yk.createImage(gptTask(), [], { onSubmitted:async value => submitted.push(value) });
  assert.deepEqual(submitted, [{ provider:'yk', taskId:'req-4' }]);
  assert.deepEqual(result, { provider:'yk', taskId:'req-4', url:'https://yk.example/v1/files/d' });
  assert.deepEqual(calls, ['POST https://yk.example/v1/images/generations', 'GET https://yk.example/v1/jobs/req-4', 'GET https://yk.example/v1/jobs/req-4']);

  const deferred = await provider(async () => ({ id:'req-5', status:'processing', jobs:[], data:[] }))
    .createImage(gptTask(), [], { deferPolling:true });
  assert.deepEqual(deferred, { pending:true, provider:'yk', taskId:'req-5' });
});

test('failed and empty partial jobs are terminal; a partial job with an image succeeds', async () => {
  const failed = provider(async (_url, options = {}) => options.method === 'POST'
    ? { id:'req-6', status:'processing', jobs:[], data:[] }
    : { id:'req-6', status:'failed', jobs:[{ status:'failed', error:{ message:'内容未通过审核' } }], data:[] });
  await assert.rejects(failed.createImage(gptTask(), []), error => error.upstreamTerminal === true && /审核/.test(error.message));

  const emptyPartial = provider(async () => ({ id:'req-7', status:'partial_failed', jobs:[{ status:'failed', error:'超时' }], data:[] }));
  await assert.rejects(emptyPartial.pollImage('req-7', {}, Date.now(), { immediate:true }), error => error.upstreamTerminal === true);
  const partial = provider(async () => ({ id:'req-8', status:'partial_failed', jobs:[{ status:'succeeded', url:'https://yk.example/v1/files/e' }], data:[{ url:'https://yk.example/v1/files/e' }] }));
  assert.equal((await partial.pollImage('req-8', {}, Date.now(), { immediate:true })).url, 'https://yk.example/v1/files/e');
});

test('a lost submit response is retried with the same key; a rejection is final', async () => {
  const keys = [];
  let attempts = 0;
  const flaky = provider(async (_url, options) => {
    keys.push(options.headers['Idempotency-Key']);
    if (++attempts === 1) throw Object.assign(new Error('socket hang up'), { code:'ECONNRESET' });
    return done('req-9', 'https://yk.example/v1/files/f');
  });
  assert.equal((await flaky.createImage(gptTask(), [])).url, 'https://yk.example/v1/files/f');
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);

  const rejected = provider(async () => { throw Object.assign(new Error('参数不支持'), { upstreamStatus:400 }); });
  await assert.rejects(rejected.createImage(gptTask(), []), error => error.upstreamStatus === 400 && !error.submissionUncertain);
  const conflict = provider(async () => { throw Object.assign(new Error('参数不一致'), { upstreamStatus:409 }); });
  await assert.rejects(conflict.createImage(gptTask(), []), error => error.submissionUncertain === true);
});

test('reference budget keeps each image and the whole request under the channel caps', () => {
  const caps = { maxImageBytes:8 * 1024 * 1024, maxTotalBytes:16 * 1024 * 1024 };
  assert.equal(referenceImageByteBudget({ count:1, ...caps }), Math.floor(8 * 1024 * 1024 * 0.95));
  assert.equal(referenceImageByteBudget({ count:2, ...caps }), Math.floor(8 * 1024 * 1024 * 0.95));
  assert.equal(referenceImageByteBudget({ count:4, ...caps }), Math.floor(4 * 1024 * 1024 * 0.95));
  assert.equal(referenceImageByteBudget({ count:3 }), 0);
});

test('an oversized reference image is re-encoded until it fits; a small one is left alone', { skip:!ffmpegPath }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yk-ref-'));
  try {
    const source = path.join(dir, 'noise.png');
    // Random noise barely compresses, so this PNG is several MB.
    execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=2400x1600,geq=random(1)*255:128:128', '-frames:v', '1', '-y', source]);
    const { size } = await fs.stat(source);
    const fitter = createReferenceImageFitter();
    const untouched = await fitter.fitToBytes(source, size + 1, dir);
    assert.deepEqual(untouched, { file:source, mimeType:null, size, resized:false });
    const limit = 400 * 1024;
    assert.ok(size > limit);
    const fitted = await fitter.fitToBytes(source, limit, dir);
    assert.equal(fitted.resized, true);
    assert.equal(fitted.mimeType, 'image/jpeg');
    assert.ok(fitted.size <= limit);
    assert.equal((await fs.stat(fitted.file)).size, fitted.size);
  } finally {
    await fs.rm(dir, { recursive:true, force:true });
  }
});

test('a cut-out picture keeps a white background when it is made smaller', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fit-alpha-'));
  try {
    const source = path.join(dir, 'cutout.png');
    execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=1600x1200,format=rgba,geq=r=random(1)*255:g=0:b=0:a=0', '-frames:v', '1', '-y', source]);
    const fitted = await createReferenceImageFitter().fitToBytes(source, 400 * 1024, dir);
    assert.equal(fitted.resized, true);
    const pixel = execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', fitted.file, '-vf', 'crop=1:1:9:9', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok([...pixel].every(value => value > 250));
  } finally {
    await fs.rm(dir, { recursive:true, force:true });
  }
});
