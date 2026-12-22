import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuomiProvider } from '../providers/duomi.mjs';

function isolatedDuomi(fetchJson) {
  return createDuomiProvider({
    baseUrl:'https://duomi.example', apiKey:'test-key', fetchJson,
    trackProviderSubmission:operation => operation, sleep:async () => {},
    videoPollRemainingMs:() => 1000, videoPollRequestSignal:() => undefined,
    videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(),
    imageMaxPollDurationMs:1000, videoMaxPollDurationMs:1000,
    buildVideoPayload:() => ({}), errorMessage:value => String(value),
    upstreamRequestErrorDetail:error => error.message,
  });
}

process.env.DUOMI_API_BASE = 'https://duomi.example';
process.env.IMAGE_POLL_INTERVAL_MS = '10';
process.env.IMAGE_MAX_POLL_DURATION_MS = '1000';

const { __test } = await import('../server.mjs');
import { sql } from '../lib/db.mjs';
import { findGeneration, generationQueueStats, saveGenerationRecord } from '../lib/store.mjs';

test('Duomi image task ID is persisted before result polling starts', async t => {
  const originalFetch = globalThis.fetch;
  const events = [];
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/v1/images/generations?async=true')) {
      events.push('submitted');
      assert.equal(options.method, 'POST');
      return new Response(JSON.stringify({ id:'upstream-image-1' }), { status:200 });
    }
    if (String(url).endsWith('/v1/tasks/upstream-image-1')) {
      events.push('polled');
      return new Response(JSON.stringify({ state:'succeeded', data:{ images:[{ url:'https://cdn.example/result.png' }] } }), { status:200 });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const result = await __test.createImage({
    id:'generation-1', model:'gpt-image-2', prompt:'test', size:'1:1', quality:'medium', createdAt:new Date().toISOString(),
  }, [], {
    onSubmitted: async ({ provider, taskId }) => {
      assert.equal(provider, 'duomi');
      assert.equal(taskId, 'upstream-image-1');
      events.push('persisted');
    },
  });

  assert.deepEqual(events, ['submitted', 'persisted', 'polled']);
  assert.deepEqual(result, { provider:'duomi', taskId:'upstream-image-1', url:'https://cdn.example/result.png' });
});

test('durable image submission stops after persisting the upstream task ID', async t => {
  const originalFetch = globalThis.fetch;
  let pollCalls = 0;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    if (String(url).endsWith('/v1/images/generations?async=true')) return new Response(JSON.stringify({ id:'upstream-image-submit-only' }), { status:200 });
    pollCalls++;
    throw new Error('submit job must not poll inline');
  };
  const result = await __test.createImage({ id:'generation-submit-only', model:'gpt-image-2', prompt:'test', size:'1:1', quality:'medium', createdAt:new Date().toISOString() }, [], { deferPolling:true });
  assert.deepEqual(result, { pending:true, provider:'duomi', taskId:'upstream-image-submit-only' });
  assert.equal(pollCalls, 0);
});

test('Duomi retries only pre-TLS image submission failures', async () => {
  let calls = 0;
  const task = { id:'duomi-pre-tls', model:'gpt-image-2', prompt:'test' };
  const provider = isolatedDuomi(async () => {
    calls++;
    if (calls < 3) throw new TypeError('fetch failed', { cause:Object.assign(
      new Error('Client network socket disconnected before secure TLS connection was established'),
      { code:'ECONNRESET' },
    ) });
    return { id:'duomi-task' };
  });
  const result = await provider.createImage(task, [], { deferPolling:true });
  assert.equal(result.taskId, 'duomi-task');
  assert.equal(calls, 3);
  assert.equal(task.submissionAttemptCount, 3);
  assert.deepEqual(task.submissionAttempts.map(value => value.safeToRetry), [true, true]);
});

test('Duomi keeps an ambiguous socket reset pending and does not submit again', async () => {
  let calls = 0;
  const task = { id:'duomi-socket-reset', model:'gpt-image-2', prompt:'test' };
  const provider = isolatedDuomi(async () => {
    calls++;
    throw new TypeError('fetch failed', { cause:Object.assign(new Error('socket hang up'), { code:'ECONNRESET' }) });
  });
  await assert.rejects(provider.createImage(task, []), error => error.submissionUncertain === true);
  assert.equal(calls, 1);
  assert.equal(task.submissionAttemptCount, 1);
  assert.equal(task.submissionAttempts[0].safeToRetry, false);
});

test('shutdown grace waits for an in-flight provider submission checkpoint', async () => {
  let release;
  const tracked = __test.trackProviderSubmission(new Promise(resolve => { release = resolve; }));
  const waiting = __test.waitForProviderSubmissions(100);
  setTimeout(() => release('upstream-image-2'), 10);

  assert.deepEqual(await waiting, { pending:0, timedOut:false });
  assert.equal(await tracked, 'upstream-image-2');
});

test('restart performs one final upstream lookup even after the local polling deadline', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    assert.match(String(url), /\/v1\/tasks\/upstream-image-expired$/);
    return new Response(JSON.stringify({ state:'succeeded', data:{ images:[{ url:'https://cdn.example/recovered.png' }] } }), { status:200 });
  };

  const result = await __test.pollDuomiImage('upstream-image-expired', {}, Date.now() - 2_000, {
    immediate:true,
    allowExpiredFinalCheck:true,
  });
  assert.equal(result.url, 'https://cdn.example/recovered.png');
});

test('poll scheduling performs one upstream lookup per durable job', async t => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    calls++;
    assert.match(String(url), /\/v1\/tasks\/upstream-image-pending$/);
    return new Response(JSON.stringify({ state:'running' }), { status:200 });
  };

  const result = await __test.pollDuomiImage('upstream-image-pending', {}, Date.now(), { immediate:true, pollOnce:true });
  assert.deepEqual(result, { pending:true, provider:'duomi', taskId:'upstream-image-pending' });
  assert.equal(calls, 1);
});

test('recovery leaves deferred reference uploads waiting for the client', async () => {
  const userId = 'recovery-deferred-user';
  const generationId = 'recovery-deferred-generation';
  sql(`INSERT INTO users(id, username, password_hash, role, credit_balance_micro, credit_held_micro, created_at, doc_json)
       VALUES(:id, :username, 'scrypt:x:y', 'user', 0, 0, :createdAt, :docJson)`)
    .run({ id:userId, username:userId, createdAt:new Date().toISOString(), docJson:JSON.stringify({ id:userId }) });
  try {
    saveGenerationRecord(userId, {
      id:generationId, type:'video', status:'queued', creditStatus:'charged', awaitingReferences:true,
      createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(),
    });
    await __test.recoverPendingGenerations();
    const task = findGeneration(userId, generationId);
    assert.equal(task.status, 'queued');
    assert.equal(task.awaitingReferences, true);
    assert.equal(generationQueueStats().pendingJobs, 0);
  } finally {
    sql('DELETE FROM users WHERE id = :id').run({ id:userId });
  }
});

test('Nano Banana submits each resolution to the documented text/edit endpoints', async () => {
  for (const quality of ['1k','2k','4k']) for (const refs of [[], ['https://cdn.example/reference.png']]) {
    let submitted = false;
    const provider = isolatedDuomi(async (url, options) => {
      assert.equal(url, `https://duomi.example/api/gemini/${refs.length ? 'nano-banana-edit' : 'nano-banana'}`);
      assert.equal(options.headers.Authorization, 'test-key');
      assert.deepEqual(JSON.parse(options.body), { model:'gemini-nano-banana-2.1', prompt:'一只猫', aspect_ratio:'16:9', image_size:quality.toUpperCase(), ...(refs.length ? { image_urls:refs } : { oversea:false }) });
      return { code:200, data:{ task_id:'banana-task' } };
    });
    const result = await provider.createImage({ modelId:'nano-banana-2.1', prompt:'一只猫', size:'16:9', quality }, refs, { deferPolling:true, onSubmitted:async () => { submitted = true; } });
    assert.equal(submitted, true);
    assert.deepEqual(result, { pending:true, provider:'duomi', taskId:'banana-task' });
  }
});

test('Nano Banana recovery unwraps results and preserves pending and failed states', async () => {
  for (const state of ['running','succeeded','failed']) {
    const provider = isolatedDuomi(async url => {
      assert.equal(url, 'https://duomi.example/api/gemini/nano-banana/banana-task');
      return { code:200, data:{ state, data:{ images:[{ url:'https://cdn.example/banana.png' }] }, msg:'生成失败' } };
    });
    const operation = provider.pollImage('banana-task', {}, Date.now(), { modelId:'nano-banana-2.1', immediate:true, pollOnce:true });
    if (state === 'failed') await assert.rejects(operation, error => error.upstreamTerminal === true);
    else { const result = await operation; assert.equal(state === 'running' ? result.pending : result.url, state === 'running' ? true : 'https://cdn.example/banana.png'); }
  }
});

test('Nano Banana rejects provider errors without losing the failure', async () => {
  const provider = isolatedDuomi(async () => ({ code:400, msg:'参数错误' }));
  await assert.rejects(provider.createImage({ modelId:'nano-banana-2.1' }, []), error => error.upstreamTerminal === true);
});

test('Nano Banana 3 submits the gemini-nano-banana-3 model at every resolution up to 8K', async () => {
  for (const quality of ['1k','2k','4k','8k']) for (const refs of [[], ['https://cdn.example/reference.png']]) {
    const provider = isolatedDuomi(async (url, options) => {
      assert.equal(url, `https://duomi.example/api/gemini/${refs.length ? 'nano-banana-edit' : 'nano-banana'}`);
      assert.deepEqual(JSON.parse(options.body), { model:'gemini-nano-banana-3', prompt:'一只猫', aspect_ratio:'1:1', image_size:quality.toUpperCase(), ...(refs.length ? { image_urls:refs } : { oversea:false }) });
      return { code:200, data:{ task_id:'banana3-task' } };
    });
    assert.deepEqual(await provider.createImage({ modelId:'nano-banana-3', prompt:'一只猫', size:'1:1', quality }, refs, { deferPolling:true }), { pending:true, provider:'duomi', taskId:'banana3-task' });
  }
  const provider = isolatedDuomi(async url => {
    assert.equal(url, 'https://duomi.example/api/gemini/nano-banana/banana3-task');
    return { code:200, data:{ state:'succeeded', data:{ images:[{ url:'https://cdn.example/banana3.png' }] } } };
  });
  assert.equal((await provider.pollImage('banana3-task', {}, Date.now(), { modelId:'nano-banana-3', immediate:true, pollOnce:true })).url, 'https://cdn.example/banana3.png');
});

test('Midjourney drops user style references and hand-written versions, then submits V9', async () => {
  const provider = isolatedDuomi(async (url, options) => {
    assert.equal(url, 'https://duomi.example/api/midjourney/imagine/fast');
    assert.equal(JSON.parse(options.body).prompt, 'neon rooftop --profile sdn4668 --s 200 --ar 16:9 --v 9');
    return { code:200, data:{ task_id:'mj-task' } };
  });
  const task = {
    modelId:'midjourney',
    prompt:'neon rooftop --sref https://s.mj.run/A https://s.mj.run/B --profile sdn4668 —sref 123 --v 7 --s 200',
    midjourneyOptions:{ aspectRatio:'16:9', version:'9' },
  };
  assert.deepEqual(await provider.createImage(task, [], { deferPolling:true }), { pending:true, provider:'duomi', taskId:'mj-task' });
});

test('Midjourney 2k resolution appends --hd once, and 1k leaves it off', async () => {
  const prompts = [];
  const provider = isolatedDuomi(async (_url, options) => { prompts.push(JSON.parse(options.body).prompt); return { code:200, data:{ task_id:'mj-task' } }; });
  await provider.createImage({ modelId:'midjourney', prompt:'teapot', midjourneyOptions:{ aspectRatio:'16:9', quality:'1', version:'9', resolution:'2k' } }, [], { deferPolling:true });
  await provider.createImage({ modelId:'midjourney', prompt:'teapot --hd', midjourneyOptions:{ aspectRatio:'16:9', version:'9', resolution:'2k' } }, [], { deferPolling:true });
  await provider.createImage({ modelId:'midjourney', prompt:'teapot', midjourneyOptions:{ aspectRatio:'16:9', version:'9', resolution:'1k' } }, [], { deferPolling:true });
  assert.equal(prompts[0], 'teapot --ar 16:9 --q 1 --v 9 --hd');
  assert.equal(prompts[1].match(/--hd/g).length, 1);
  assert.doesNotMatch(prompts[2], /--hd/);
  await provider.createImage({ modelId:'midjourney', prompt:'teapot --hd --turbo on a table —hd', midjourneyOptions:{ aspectRatio:'16:9', version:'9', resolution:'1k' } }, [], { deferPolling:true });
  assert.equal(prompts[3], 'teapot on a table --ar 16:9 --v 9', 'HD typed into the description cannot bypass the 2K price');
});

test('Midjourney poll returns the four original single images alongside the grid', async () => {
  const singles = [0, 1, 2, 3].map(index => `https://storage.example/job/0_${index}.png`);
  const provider = isolatedDuomi(async () => ({ code:200, data:{ state:'succeeded', status:'3', image_url:'https://cdn.example/grid.png', image_urls:JSON.stringify(singles.map(url => ({ url }))) } }));
  const result = await provider.pollImage('mj-task', {}, Date.now(), { modelId:'midjourney', immediate:true, pollOnce:true });
  assert.equal(result.url, 'https://cdn.example/grid.png');
  assert.deepEqual(result.urls, singles);
  const partial = isolatedDuomi(async () => ({ code:200, data:{ state:'succeeded', image_url:'https://cdn.example/grid.png', image_urls:'[{"url":"https://storage.example/0_0.png"}]' } }));
  assert.equal((await partial.pollImage('mj-task', {}, Date.now(), { modelId:'midjourney', immediate:true, pollOnce:true })).urls, undefined, 'incomplete single image lists fall back to the grid');
});
