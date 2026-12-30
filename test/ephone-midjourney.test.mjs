import test from 'node:test';
import assert from 'node:assert/strict';
import { createEphoneMidjourneyProvider } from '../providers/ephone-midjourney.mjs';
import { generationFailureCode } from '../lib/generation-failure-code.mjs';
import { imageChannelFailure } from '../services/image-route-failover.mjs';

const midjourneyOptions = { aspectRatio:'3:2', quality:'1', version:'9', resolution:'1k' };
const task = (extra = {}) => ({ modelId:'midjourney', prompt:'teapot', midjourneyOptions, ...extra });
const images = [1, 2, 3, 4].map(number => `https://img.example/${number}.png`);
const once = { immediate:true, pollOnce:true };
function setup(fetchJson, sleeps = []) {
  return createEphoneMidjourneyProvider({
    baseUrl:'https://ephone.example/', apiKey:'ep-key', fetchJson, sleep:async ms => { sleeps.push(ms); },
    trackProviderSubmission:promise => promise, videoPollRemainingMs:(startedAt, limit) => startedAt + limit - Date.now(), videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => Object.assign(new Error('图片任务等待超时'), { pollTimedOut:true }), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:600_000,
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
}
const httpError = (status, message) => Object.assign(new Error(`${status} ${message}`), { upstreamStatus:status });

test('ePhone gets one fast job, with references first and nothing in the prompt that raises its price', async () => {
  const provider = setup(async (url, options) => {
    assert.equal(url, 'https://ephone.example/midjourney/imagine');
    assert.equal(options.headers.Authorization, 'Bearer ep-key');
    assert.deepEqual(JSON.parse(options.body), { prompt:'https://img.example/a.png teapot --ar 3:2 --q 1 --sref https://img.example/s.png --v 9', speed:'fast' });
    return { task_id:'job-1', status:'submitted' };
  });
  const submitted = [];
  const job = task({ prompt:'teapot --thinking --hd --relax', midjourneyOptions:{ ...midjourneyOptions, styleReferenceCount:1 } });
  const result = await provider.createImage(job, ['https://img.example/a.png', 'https://img.example/s.png'], { deferPolling:true, onSubmitted:item => submitted.push(item) });
  assert.deepEqual(result, { pending:true, provider:'ephone', taskId:'job-1' });
  assert.deepEqual(submitted, [{ provider:'ephone', taskId:'job-1' }]);
});

test('a finished job hands back its four single pictures; a missing one or a failure ends the job', async () => {
  const replies = [{ status:'submitted' }, { status:'in_progress' }, { status:'success', images }, { status:'success', images:[images[0], '', images[2], images[3]] }, { status:'failure', fail_reason:'Rate limit exceeded, please retry later' }];
  const urls = [];
  const provider = setup(async url => { urls.push(url); return replies.shift(); });
  const poll = () => provider.pollImage('job 1', {}, Date.now(), once);
  const pending = { pending:true, provider:'ephone', taskId:'job 1' };
  assert.deepEqual([await poll(), await poll()], [pending, pending]);
  assert.deepEqual(await poll(), { provider:'ephone', taskId:'job 1', url:images[0], urls:images });
  assert.equal(urls[0], 'https://ephone.example/midjourney/task/job%201');
  await assert.rejects(poll(), error => error.upstreamTerminal === true && error.providerTaskId === 'job 1');
  await assert.rejects(poll(), error => error.upstreamTerminal === true && imageChannelFailure(error) === 'busy');
});

test('a full queue is waited out; a refusal is not repeated, and an answer that got lost is never sent twice', async () => {
  const sleeps = [];
  let calls = 0;
  const full = httpError(429, 'Rate limit exceeded, please retry later');
  assert.equal((await setup(async () => { calls += 1; if (calls < 3) throw full; return { task_id:'a' }; }, sleeps).createImage(task(), [], { deferPolling:true })).taskId, 'a');
  assert.deepEqual([calls, sleeps], [3, [1000, 2000]]);
  calls = 0;
  await assert.rejects(setup(async () => { calls += 1; throw full; }).createImage(task()), error => imageChannelFailure(error) === 'busy');
  assert.equal(calls, 5);
  calls = 0;
  await assert.rejects(setup(async () => { calls += 1; throw httpError(402, 'Insufficient balance'); }).createImage(task()), error => generationFailureCode({ error:error.message }) === 'UPSTREAM_BILLING');
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(setup(async () => { calls += 1; throw new Error('socket hang up'); }).createImage(task()), error => error.submissionUncertain === true && error.provider === 'ephone');
  assert.equal(calls, 1);
  await assert.rejects(setup(async () => ({})).createImage(task()), error => error.submissionUncertain === true);
});

test('a job not drawn within three minutes gives up, after one last look', async () => {
  const late = Date.now() - 200_000;
  const waiting = setup(async () => ({ status:'in_progress' }));
  await assert.rejects(waiting.pollImage('j', {}, late, { immediate:true }), error => error.pollTimedOut === true);
  await assert.rejects(waiting.pollImage('j', {}, late, { immediate:true, allowExpiredFinalCheck:true, pollOnce:true }), error => error.pollTimedOut === true);
  const drawn = setup(async () => ({ status:'success', images }));
  assert.deepEqual((await drawn.pollImage('j', {}, late, { immediate:true, allowExpiredFinalCheck:true })).urls, images);
});
