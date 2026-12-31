import test from 'node:test';
import assert from 'node:assert/strict';
import { createTtapiImageProvider } from '../providers/ttapi-image.mjs';
import { generationFailureCode } from '../lib/generation-failure-code.mjs';

const midjourneyOptions = { aspectRatio:'16:9', quality:'1', version:'9', resolution:'2k' };
function setup(fetchJson) {
  return createTtapiImageProvider({
    baseUrl:'https://ttapi.example/', apiKey:'tt-key', fetchJson, sleep:async () => {},
    trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 60_000, videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:60_000,
    notifyVideoProgress:async (hooks, state) => hooks.onProgress?.({ progress:Number(state.data?.progress) }),
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
}
const httpError = status => Object.assign(new Error(`HTTP ${status}`), { upstreamStatus:status });

test('TTAPI submits one fast Midjourney job with references and options in the prompt', async () => {
  const provider = setup(async (url, options) => {
    assert.equal(url, 'https://ttapi.example/midjourney/v1/imagine');
    assert.equal(options.headers['TT-API-KEY'], 'tt-key');
    assert.deepEqual(JSON.parse(options.body), { prompt:'https://img.example/a.png teapot --ar 16:9 --q 1 --v 9 --hd', mode:'fast', timeout:540 });
    return { status:'SUCCESS', data:{ jobId:'job-1' } };
  });
  const submitted = [];
  const result = await provider.createImage({ modelId:'midjourney', prompt:'teapot --v 7', midjourneyOptions }, ['https://img.example/a.png'], { deferPolling:true, onSubmitted:item => submitted.push(item) });
  assert.deepEqual(result, { pending:true, provider:'ttapi', taskId:'job-1' });
  assert.deepEqual(submitted, [{ provider:'ttapi', taskId:'job-1' }]);
});

test('TTAPI draws V8.2 in relax mode with a longer limit, and an upstream timeout is retried only once', async () => {
  const provider = setup(async (url, options) => {
    assert.deepEqual(JSON.parse(options.body), { prompt:'teapot --v 8.2 --hd', mode:'relax', timeout:1200 });
    return { status:'SUCCESS', data:{ jobId:'job-r' } };
  });
  assert.equal((await provider.createImage({ modelId:'midjourney-v8.2', prompt:'teapot', midjourneyOptions:{ version:'8.2', resolution:'2k' } }, [], { deferPolling:true })).taskId, 'job-r');
  const limits = [];
  const late = createTtapiImageProvider({
    baseUrl:'https://ttapi.example', apiKey:'k', fetchJson:async () => ({ status:'FAILED', message:'Task timeout' }), sleep:async () => {},
    trackProviderSubmission:promise => promise, videoPollRemainingMs:(_start, max) => { limits.push(max); return max; }, videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:600_000,
    notifyVideoProgress:async () => {}, upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
  await assert.rejects(late.pollImage('job-r', {}, Date.now(), { immediate:true, modelId:'midjourney-v8.2' }), error => error.pollTimedOut === true);
  await assert.rejects(late.pollImage('job-f', {}, Date.now(), { immediate:true, modelId:'midjourney' }));
  assert.deepEqual([...new Set(limits)], [21 * 60_000, 600_000]);
});

test('TTAPI retries a full queue, but never resubmits when the outcome is unknown', async () => {
  let calls = 0;
  const busy = setup(async () => { if (++calls < 3) throw httpError(499); return { status:'SUCCESS', data:{ jobId:'job-2' } }; });
  assert.equal((await busy.createImage({ modelId:'midjourney', prompt:'a' }, [], { deferPolling:true })).taskId, 'job-2');
  assert.equal(calls, 3);
  calls = 0;
  const lost = setup(async () => { calls++; throw new Error('socket closed'); });
  await assert.rejects(lost.createImage({ modelId:'midjourney', prompt:'a' }), error => error.submissionUncertain === true);
  assert.equal(calls, 1);
  const refused = setup(async () => ({ status:'FAILED', message:'Banned prompt detected' }));
  await assert.rejects(refused.createImage({ modelId:'midjourney', prompt:'a' }), error => error.upstreamTerminal === true && /Banned prompt/.test(error.message));
});

test('TTAPI polling returns the grid with its four single images, progress and failures', async () => {
  const images = ['tl', 'tr', 'bl', 'br'].map(name => `https://cdn.example/${name}.png`);
  const options = { immediate:true, pollOnce:true };
  const done = setup(async url => {
    assert.equal(url, 'https://ttapi.example/midjourney/v1/fetch?jobId=job-1');
    return { status:'SUCCESS', data:{ cdnImage:'https://cdn.example/grid.png', images } };
  });
  assert.deepEqual(await done.pollImage('job-1', {}, Date.now(), options), { provider:'ttapi', taskId:'job-1', url:'https://cdn.example/grid.png', urls:images });
  const partial = setup(async () => ({ status:'SUCCESS', data:{ cdnImage:'https://cdn.example/grid.png', images:images.slice(0, 2) } }));
  assert.equal((await partial.pollImage('job-1', {}, Date.now(), options)).urls, undefined);
  const progress = [];
  // The documented status carries a trailing space.
  const running = setup(async () => ({ status:'PENDING_QUEUE ', data:{ progress:'35' } }));
  assert.equal((await running.pollImage('job-1', { onProgress:item => progress.push(item.progress) }, Date.now(), options)).pending, true);
  assert.deepEqual(progress, [35]);
  const failed = setup(async () => ({ status:'FAILED', message:'Image denied', data:null }));
  await assert.rejects(failed.pollImage('job-1', {}, Date.now(), options), error => error.upstreamTerminal && error.providerTaskId === 'job-1');
  assert.equal(generationFailureCode({ error:'Image denied' }), 'CONTENT_REJECTED');
});

test('--thinking never reaches TTAPI however it is typed, and --hd only for a 2K job', async () => {
  const sent = [];
  const provider = setup(async (url, options) => { sent.push(JSON.parse(options.body).prompt); return { status:'SUCCESS', data:{ jobId:'j' } }; });
  const draw = (prompt, extra = {}) => provider.createImage({ modelId:'midjourney', prompt, midjourneyOptions:{ version:'9', resolution:'1k', ...extra } }, ['https://img.example/--thinking.png'], { deferPolling:true });
  for (const typed of ['--thinking', '--Thinking high', '—thinking', '--thinking=high', '--thinking:2', '--thinking,', '--think', '--hd', '--HD,', '--thinking --hd --thinking']) await draw(`a cat ${typed}`);
  await draw('a cat,--thinking');
  await draw('a cat', { negativePrompt:'text --thinking high' });
  assert.ok(sent.length === 12 && sent.every(prompt => prompt.startsWith('https://img.example/--thinking.png a cat')));
  assert.deepEqual(sent.filter(prompt => /think|hd/i.test(prompt.replace(/https?:\S+/g, ''))), []);
  for (const typed of ['--thinking', '--thinking=high --hd', ',--thinking']) {
    await draw(`a cat ${typed}`, { resolution:'2k' });
    assert.match(sent.at(-1), / --v 9 --hd$/);
    assert.equal(sent.at(-1).match(/--hd/g).length, 1);
    assert.doesNotMatch(sent.at(-1).replace(/https?:\S+/g, ''), /think/i);
  }
  await draw('a forward-thinking man, thinking hard about hd screens');
  assert.match(sent.at(-1), /a forward-thinking man, thinking hard about hd screens/);
});

test('as a V9 backup TTAPI draws V8.2 in relax, and in fast when relax has nobody to draw', async () => {
  const sent = [];
  const provider = setup(async (_url, options) => {
    sent.push(JSON.parse(options.body));
    if (sent.length === 1) throw Object.assign(new Error('400 Midjourney V8.2 relax resources are currently unavailable, please try again later.'), { upstreamStatus:400 });
    return { status:'SUCCESS', data:{ jobId:'job-b' } };
  });
  const task = { modelId:'midjourney', imageUpstreamModelId:'v8.2-relax', prompt:'teapot --v 9', midjourneyOptions:{ version:'9', resolution:'1k' } };
  assert.equal((await provider.createImage(task, [], { deferPolling:true })).taskId, 'job-b');
  assert.deepEqual(sent, ['relax', 'fast'].map(mode => ({ prompt:'teapot --v 8.2', mode, timeout:540 })));
  assert.equal(task.midjourneyOptions.version, '9', 'the job still says V9');
});
