import test from 'node:test';
import assert from 'node:assert/strict';
import { apilioMidjourneyMode, APILIO_PROVIDER, MJAPI_PROVIDER, RELAX_SUBMIT_TRIES, createTuziMidjourneyProvider, tuziMidjourneyMaxPollMs, tuziMidjourneyMode, TUZI_V82_FAST, TUZI_V82_RELAX } from '../providers/tuzi-midjourney.mjs';
import { generationRetryAllowed, prepareGenerationRetry } from '../services/generation-retry.mjs';
import { imageChannelFailure } from '../services/image-route-failover.mjs';

const midjourneyOptions = { aspectRatio:'3:4', version:'9', resolution:'2k', imageWeight:2 };
function setup(fetchJson, extra = {}) {
  return createTuziMidjourneyProvider({
    ...extra,
    baseUrl:'https://tuzi.example/', apiKey:' key ', fetchJson, sleep:async () => {},
    trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 60_000, videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:60_000,
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
}
const task = () => ({ modelId:'midjourney', prompt:'teapot', midjourneyOptions });
const once = { immediate:true, pollOnce:true };

test('Tuzi submits one relax Midjourney job with references and options in the prompt', async () => {
  const provider = setup(async (url, options) => {
    assert.equal(url, 'https://tuzi.example/relax/mj/submit/imagine');
    assert.equal(options.headers.Authorization, 'Bearer key');
    assert.deepEqual(JSON.parse(options.body), { prompt:'https://img.example/a.png teapot --ar 3:4 --iw 2 --v 9 --hd' });
    return { code:1, description:'Submit Success', result:'17979' };
  });
  const submitted = [];
  assert.deepEqual(await provider.createImage(task(), ['https://img.example/a.png'], { deferPolling:true, onSubmitted:item => submitted.push(item) }), { pending:true, provider:'tuzi', taskId:'17979' });
  assert.deepEqual(submitted, [{ provider:'tuzi', taskId:'17979' }]);
  assert.equal((await setup(async () => ({ code:22, result:'queued' })).createImage(task(), [], { deferPolling:true })).taskId, 'queued');
});

test('Tuzi refusals are final, a full queue only moves the job, and an unknown outcome is never sent again', async () => {
  await assert.rejects(setup(async () => ({ code:24, description:'可能包含敏感词' })).createImage(task()), error => error.upstreamTerminal && imageChannelFailure(error) === '');
  await assert.rejects(setup(async () => ({ code:23, description:'队列已满' })).createImage(task()), error => imageChannelFailure(error) === 'busy');
  let calls = 0;
  await assert.rejects(setup(async () => { calls++; throw new Error('socket closed'); }).createImage(task()), error => error.submissionUncertain === true);
  assert.equal(calls, 1);
  await assert.rejects(setup(async () => ({ code:1 })).createImage(task()), error => error.submissionUncertain === true);
  calls = 0;
  const busy = setup(async () => { if (++calls < 3) throw Object.assign(new Error('429'), { upstreamStatus:429 }); return { code:1, result:'j' }; });
  assert.equal((await busy.createImage(task(), [], { deferPolling:true })).taskId, 'j');
});

test('Tuzi polling waits on an empty status and returns the grid with its four single images', async () => {
  const progress = [];
  const waiting = setup(async url => { assert.equal(url, 'https://tuzi.example/relax/mj/task/17979/fetch'); return { status:'', progress:'15%' }; });
  assert.equal((await waiting.pollImage('17979', { onProgress:item => progress.push(item.progress) }, Date.now(), once)).pending, true);
  assert.deepEqual(progress, [15]);
  const urls = [1, 2, 3, 4].map(index => `https://cdn.example/${index}.png`);
  const done = { status:'SUCCESS', imageUrl:'https://cdn.example/grid.png', imageUrls:urls.map(url => ({ url })) };
  assert.deepEqual(await setup(async () => done).pollImage('j', {}, Date.now(), once), { provider:'tuzi', taskId:'j', url:done.imageUrl, urls });
  assert.equal((await setup(async () => ({ ...done, imageUrls:null })).pollImage('j', {}, Date.now(), once)).urls, undefined);
  await assert.rejects(setup(async () => ({ status:'FAILURE', failReason:'Task timeout' })).pollImage('j', {}, Date.now(), once), error => error.upstreamTerminal && error.pollTimedOut && error.providerTaskId === 'j');
});

test('a stuck job is given up after 3 minutes, or 4 in 2K, and its last state is logged; follow-ups wait longer', async () => {
  assert.equal(tuziMidjourneyMaxPollMs({ midjourneyOptions:{ resolution:'1k' } }), 180_000);
  assert.equal(tuziMidjourneyMaxPollMs(task()), 240_000);
  assert.deepEqual(['1k', '2k'].map(resolution => tuziMidjourneyMaxPollMs({ provider:MJAPI_PROVIDER, midjourneyOptions:{ resolution } }) / 60_000), [9, 11], 'a line of 3 minutes comes first');
  for (const followUp of [{ image4k:{} }, { midjourneyAction:{ kind:'vary' } }]) assert.equal(tuziMidjourneyMaxPollMs({ ...task(), ...followUp }), undefined);
  const provider = createTuziMidjourneyProvider({
    baseUrl:'https://tuzi.example', apiKey:'key', fetchJson:async () => ({ status:'', progress:'0%', description:'waiting' }), sleep:async () => {},
    trackProviderSubmission:promise => promise, videoPollRemainingMs:(startedAt, limit) => Math.max(0, limit - (Date.now() - startedAt)), videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => Object.assign(new Error('timeout'), { pollTimedOut:true }), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:600_000,
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
  const options = { ...once, allowExpiredFinalCheck:true };
  const after = (seconds, maxPollMs) => provider.pollImage('j', {}, Date.now() - seconds * 1000, { ...options, maxPollMs });
  const original = console.warn;
  const logged = [];
  console.warn = (...args) => logged.push(args[1]);
  try {
    assert.equal((await after(170, 180_000)).pending, true);
    assert.equal((await after(300, undefined)).pending, true);
    await assert.rejects(after(181, 180_000), error => error.pollTimedOut);
  } finally { console.warn = original; }
  assert.equal(logged.length, 1);
  assert.deepEqual([logged[0].status, logged[0].progress, logged[0].description], ['', '0%', 'waiting']);
});

test('words Tuzi removes from a prompt are logged, a re-hosted reference is not', async () => {
  const original = console.warn;
  const logged = [];
  console.warn = (...args) => logged.push(args);
  try {
    const state = finalPrompt => ({ status:'SUCCESS', imageUrl:'https://cdn.example/g.png', prompt:'https://a.example/1.png thick brush strokes --v 9', properties:{ finalPrompt } });
    await setup(async () => state('https://b.example/2.png brush strokes --v 9')).pollImage('j', {}, Date.now(), once);
    await setup(async () => state('https://b.example/2.png thick brush strokes --v 9')).pollImage('k', {}, Date.now(), once);
  } finally { console.warn = original; }
  assert.deepEqual(logged.map(([, detail]) => detail), [{ taskId:'j', removed:['thick'] }]);
});

const buttons = (...labels) => labels.map((label, index) => ({ label, customId:`MJ::${label}::${index}` }));
const grid = [1, 2, 3, 4].map(index => ({ url:`https://cdn.example/${index}.png` }));

test('a finished group says whether its pictures can be picked for 4K; a draft with 24 pictures cannot', async () => {
  const poll = state => setup(async () => ({ status:'SUCCESS', imageUrl:'https://cdn.example/g.png', ...state })).pollImage('j', {}, Date.now(), once);
  assert.equal((await poll({ imageUrls:grid, buttons:buttons('U1', 'U2', 'U3', 'U4', 'V1') })).upscalable, true);
  assert.equal((await poll({ imageUrls:grid, buttons:buttons('V1') })).upscalable, undefined);
  assert.equal((await poll({ imageUrls:Array(6).fill(grid).flat(), buttons:buttons('U1', 'U2', 'U3', 'U4') })).upscalable, undefined);
});

// A small stand-in for the channel: every action makes a new finished job.
function channel({ gone = false } = {}) {
  const jobs = { group:{ status:'SUCCESS', buttons:buttons('U1', 'U2', 'U3', 'U4') } };
  const actions = [];
  const provider = setup(async (url, options) => {
    if (url.endsWith('/submit/action')) {
      const body = JSON.parse(options.body);
      actions.push(body);
      const picked = /^MJ::U\d/.test(body.customId);
      const id = picked ? 'picked' : `large${actions.length}`;
      jobs[id] = { status:'SUCCESS', imageUrl:`https://cdn.example/${id}.png`, buttons:picked ? buttons('Upscale (Subtle)', 'Upscale (Creative)') : [] };
      return { code:1, result:id };
    }
    const id = url.match(/task\/([^/]+)\/fetch/)[1];
    if (gone || !jobs[id]) return { code:4, description:'task_no_found ' };
    return jobs[id];
  });
  return { provider, jobs, actions };
}
const upscaleTask = image4k => ({ id:'t', image4k:{ sourceTaskId:'group', index:2, ...image4k } });

test('4K picks the chosen picture first, then enlarges it, and survives a restart between the two', async () => {
  const { provider, actions } = channel();
  const task = upscaleTask();
  const hooks = { deferPolling:true, onSubmitted:item => { task.providerTaskId = item.taskId; } };
  assert.deepEqual(await provider.createImage(task, [], hooks), { pending:true, provider:'tuzi', taskId:'picked' });
  assert.deepEqual(actions, [{ taskId:'group', customId:'MJ::U3::2' }]);
  assert.equal(task.image4k.pickedTaskId, 'picked');
  // The saved record is all a restarted server has.
  const saved = JSON.parse(JSON.stringify(task));
  const progress = [];
  assert.equal((await provider.pollFollowUp(saved, { onSubmitted:item => { saved.providerTaskId = item.taskId; } }, Date.now(), once)).pending, true);
  assert.equal(saved.providerTaskId, 'large2');
  assert.deepEqual(actions[1], { taskId:'picked', customId:'MJ::Upscale (Subtle)::0' });
  assert.deepEqual(await provider.pollFollowUp(saved, { onProgress:item => progress.push(item) }, Date.now(), once), { provider:'tuzi', taskId:'large2', url:'https://cdn.example/large2.png' });
  assert.equal(actions.length, 2);
});

test('a retried 4K job keeps the picture already picked', async () => {
  const { provider, jobs, actions } = channel();
  jobs.picked = { status:'SUCCESS', imageUrl:'https://cdn.example/p.png', buttons:buttons('Upscale (Subtle)') };
  assert.equal((await provider.createImage(upscaleTask({ pickedTaskId:'picked' }), [], { deferPolling:true })).taskId, 'large1');
  assert.deepEqual(actions, [{ taskId:'picked', customId:'MJ::Upscale (Subtle)::0' }]);
});

test('a change refused after the pick ends the attempt instead of being sent at every poll', async () => {
  const refusing = fail => {
    const calls = [];
    const provider = setup(async url => {
      if (!url.endsWith('/submit/action')) return { status:'SUCCESS', imageUrl:'https://cdn.example/p.png', buttons:[...buttons('Upscale (Subtle)'), { label:'Vary', customId:'MJ::JOB::high_variation::1' }] };
      calls.push(url);
      throw fail();
    });
    return { provider, calls };
  };
  const limited = () => Object.assign(new Error('400 Rate limit exceeded, please retry later'), { upstreamStatus:400 });
  for (const followUp of [{ image4k:{ sourceTaskId:'group', index:0, pickedTaskId:'picked' } }, { midjourneyAction:{ kind:'vary', sourceTaskId:'group', index:0, pickedTaskId:'picked' } }]) {
    const { provider, calls } = refusing(limited);
    const job = { id:'t', type:'image', provider:'tuzi', imageRouteId:'turbo', status:'running', createdAt:new Date().toISOString(), providerTaskId:'picked', ...followUp };
    const refused = await provider.pollFollowUp(job, {}, Date.now(), once).catch(error => error);
    assert.equal(refused.upstreamTerminal, true);
    assert.equal(imageChannelFailure(refused), 'busy');
    // Three more tries, each keeping the picked picture, then the job is over and refunded.
    let error = refused;
    while (prepareGenerationRetry(job, error)) {
      assert.equal(job.generationAttempts.at(-1).busy, true);
      error = await provider.createImage(job, [], { deferPolling:true }).catch(reason => reason);
    }
    assert.equal(calls.length, 4);
  }
  // Whether it was accepted is unknown: it must not be paid for twice.
  const { provider } = refusing(() => new Error('socket closed'));
  const lost = await provider.pollFollowUp({ id:'t', type:'image', providerTaskId:'picked', image4k:{ sourceTaskId:'group', index:0, pickedTaskId:'picked' } }, {}, Date.now(), once).catch(error => error);
  assert.equal(lost.upstreamTerminal && lost.submissionUncertain, true);
  assert.equal(generationRetryAllowed({ type:'image' }, lost), false);
});

test('4K tells a picture that is gone from a channel that is only busy', async () => {
  await assert.rejects(channel({ gone:true }).provider.createImage(upscaleTask(), [], {}), error => error.upscaleGone && error.retryable === false && /已无法超分/.test(error.message));
  const down = setup(async () => { throw Object.assign(new Error('HTTP 503'), { upstreamStatus:503 }); });
  await assert.rejects(down.createImage(upscaleTask(), [], {}), error => !error.upscaleGone && !error.submissionUncertain);
  const refused = setup(async url => url.endsWith('/fetch') ? { status:'SUCCESS', buttons:buttons('U3') } : { code:'4', description:'This action is not available for the task' });
  await assert.rejects(refused.createImage(upscaleTask(), [], {}), error => error.upscaleGone === true);
});

test('turbo mode submits and reads back through its own address, 4K included', async () => {
  const urls = [];
  const provider = setup(async url => { urls.push(url); return url.endsWith('/imagine') ? { code:1, result:'j' } : { status:'SUCCESS', imageUrl:'https://cdn.example/g.png', imageUrls:grid, buttons:buttons('U1', 'U2', 'U3', 'U4') }; }, { mode:'turbo' });
  const result = await provider.createImage(task());
  assert.deepEqual(urls, ['https://tuzi.example/turbo/mj/submit/imagine', 'https://tuzi.example/turbo/mj/task/j/fetch']);
  assert.equal(result.urls.length, 4);
  assert.equal(result.upscalable, true);
});

test('the peak-time backups of V9 are drawn by V8.2 in relax and fast mode, and a setting V8.2 lacks only moves the job', async () => {
  const backup = () => ({ ...task(), imageUpstreamModelId:TUZI_V82_FAST, midjourneyOptions:{ ...midjourneyOptions, quality:2 } });
  for (const [route, mode] of [[TUZI_V82_RELAX, 'relax'], [TUZI_V82_FAST, 'fast']]) {
    const job = { ...backup(), imageUpstreamModelId:route };
    assert.equal(tuziMidjourneyMode(job), mode);
    const provider = setup(async (url, options) => {
      assert.equal(url, `https://tuzi.example/${mode}/mj/submit/imagine`);
      assert.deepEqual(JSON.parse(options.body), { prompt:'teapot --ar 3:4 --v 8.2 --hd' });
      return { code:1, result:'j' };
    }, { mode });
    assert.equal((await provider.createImage(job, [], { deferPolling:true })).taskId, 'j');
    assert.equal(job.modelId, 'midjourney');
    assert.equal(job.midjourneyOptions.version, '9');
  }
  const refuse = setup(async () => { throw Object.assign(new Error('400 personalization code is not valid'), { upstreamStatus:400 }); });
  await assert.rejects(refuse.createImage(backup()), error => {
    assert.equal(generationRetryAllowed({ type:'image', ...backup(), imageRouteId:'r', createdAt:new Date().toISOString() }, error, undefined, { hasNextRoute:true }), true);
    return imageChannelFailure(error) === 'unknown';
  });
  await assert.rejects(refuse.createImage(task()), error => imageChannelFailure(error) === '');
});

test('Apilio is reached at its own path, signs its results, and gets twice the time', async () => {
  const urls = [];
  const provider = setup(async (url, options) => { urls.push(url); return options.method === 'POST' ? { code:1, result:'a1' } : { status:'SUCCESS', imageUrl:'https://cdn.example/grid.png' }; }, { mode:apilioMidjourneyMode({}), provider:APILIO_PROVIDER });
  const v82 = { modelId:'midjourney-v8.2', provider:'apilio', prompt:'teapot', midjourneyOptions:{ aspectRatio:'1:1', version:'8.2' } };
  assert.deepEqual(await provider.createImage(v82, [], { deferPolling:true }), { pending:true, provider:'apilio', taskId:'a1' });
  assert.equal((await provider.pollImage('a1', {}, Date.now(), once)).provider, 'apilio');
  assert.deepEqual(urls, ['https://tuzi.example/mj-relax/mj/submit/imagine', 'https://tuzi.example/mj-relax/mj/task/a1/fetch']);
  assert.equal(tuziMidjourneyMaxPollMs(v82), 360_000);
  const fast = { ...v82, imageUpstreamModelId:'fast' };
  assert.deepEqual([apilioMidjourneyMode(fast), tuziMidjourneyMaxPollMs(fast)], ['mj-fast', 180_000]);
});

test('an Apilio relax job that is nearly done is waited for until 10 minutes, not drawn again elsewhere', async () => {
  const poll = (fetchState, minutes, { provider = APILIO_PROVIDER, mode = 'mj-relax', imageMaxPollDurationMs = 600_000, usualMinutes = 6 } = {}) => createTuziMidjourneyProvider({
    baseUrl:'https://apilio.example', apiKey:'key', provider, mode, fetchJson:async () => fetchState(), sleep:async () => {},
    trackProviderSubmission:promise => promise, videoPollRemainingMs:(startedAt, limit) => Math.max(0, limit - (Date.now() - startedAt)), videoPollRequestSignal:() => AbortSignal.timeout(1_000),
    videoPollTimeoutError:() => Object.assign(new Error('timeout'), { pollTimedOut:true }), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs,
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  }).pollImage('a1', {}, Date.now() - minutes * 60_000, { ...once, allowExpiredFinalCheck:true, maxPollMs:usualMinutes * 60_000 });
  const running = (progress, startTime = 1) => () => ({ status:'IN_PROGRESS', progress, startTime });
  const timedOut = error => error.pollTimedOut === true;
  const { warn, error:logError } = console;
  console.warn = console.error = () => {};
  try {
    for (const progress of ['90%', '96%', '99%']) assert.equal((await poll(running(progress), 9.9)).pending, true);
    await assert.rejects(poll(running('99%'), 10.1), timedOut);
    // Still far from done, or never taken up: the next channel gets its turn as before.
    await assert.rejects(poll(running('89%'), 6.1), timedOut);
    await assert.rejects(poll(running('96%', 0), 6.1), timedOut);
    await assert.rejects(poll(() => ({ status:'' }), 6.1), timedOut);
    // A check that fails in between does not end the wait, but it does not go on for ever either.
    const offline = () => { throw new Error('fetch failed'); };
    assert.equal((await poll(offline, 7)).pending, true);
    await assert.rejects(poll(offline, 10.1), timedOut);
    // The last check comes before the job is given up: a finished group is used.
    assert.equal((await poll(() => ({ status:'SUCCESS', imageUrl:'https://cdn.example/g.png' }), 12)).pending, undefined);
    // Apilio's fast mode and Tuzi keep their limits, and so does a lower general one.
    await assert.rejects(poll(running('96%'), 3.1, { mode:'mj-fast', usualMinutes:3 }), timedOut);
    await assert.rejects(poll(running('96%'), 3.1, { provider:'tuzi', mode:'relax', usualMinutes:3 }), timedOut);
    await assert.rejects(poll(running('96%'), 7.1, { imageMaxPollDurationMs:7 * 60_000 }), timedOut);
  } finally { Object.assign(console, { warn, error:logError }); }
});

test('Apilio draws V9 jobs as V8.2, and a setting it names unknown only moves them on', async () => {
  const bodies = [];
  const provider = setup(async (url, options) => { if (options.body) bodies.push(JSON.parse(options.body).prompt); return options.method === 'POST' ? { code:1, result:'a1' } : { status:'FAILURE', failReason:'无法识别的参数: `--foo`' }; }, { mode:'mj-relax', provider:APILIO_PROVIDER });
  const v9 = upstream => ({ modelId:'midjourney', provider:'apilio', prompt:'teapot', imageUpstreamModelId:upstream, midjourneyOptions:{ aspectRatio:'1:1', version:'9' } });
  for (const upstream of [TUZI_V82_RELAX, TUZI_V82_FAST, undefined]) await provider.createImage(v9(upstream), [], { deferPolling:true });
  assert.ok(bodies.length === 3 && bodies.every(prompt => /--v 8\.2\b/.test(prompt)), bodies.join());
  assert.deepEqual([TUZI_V82_RELAX, TUZI_V82_FAST].map(upstream => [apilioMidjourneyMode(v9(upstream)), tuziMidjourneyMaxPollMs(v9(upstream))]), [['mj-relax', 360_000], ['mj-fast', 180_000]]);
  await assert.rejects(provider.pollImage('a1', {}, Date.now(), { ...once, modelId:'midjourney' }), error => imageChannelFailure(error) === 'unknown');
  await assert.rejects(provider.pollImage('a1', {}, Date.now(), { ...once, modelId:'midjourney-v8.2' }), error => imageChannelFailure(error) === '');
});

test('V9 relax sends a rate-limited new group again every few seconds, and nothing else', async () => {
  const limited = () => Object.assign(new Error('400 Rate limit exceeded, please retry later'), { upstreamStatus:400 });
  const run = async (job, { accept = Infinity, error = limited, extra = {}, hooks = {} } = {}) => {
    const waits = [];
    let calls = 0;
    const provider = createTuziMidjourneyProvider({
      baseUrl:'https://tuzi.example', apiKey:'key', sleep:async ms => { waits.push(ms); }, imageMaxPollDurationMs:60_000,
      fetchJson:async () => { if (++calls < accept) throw error(); return { code:1, result:'j' }; },
      trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 60_000, videoPollRequestSignal:() => AbortSignal.timeout(1_000),
      videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(),
      upstreamRequestErrorDetail:reason => reason.message, errorMessage:(value, fallback) => value || fallback, ...extra,
    });
    const result = await provider.createImage(job, [], { deferPolling:true, ...hooks }).catch(reason => reason);
    return { result, calls, waits };
  };
  const v9 = { ...task(), imageRouteId:'relax' };

  const late = await run(v9, { accept:RELAX_SUBMIT_TRIES });
  assert.equal(late.result.taskId, 'j');
  assert.equal(late.calls, RELAX_SUBMIT_TRIES);
  assert.ok(late.waits.every(ms => ms >= 3_500 && ms <= 4_500));

  const refused = await run(v9);
  assert.equal(refused.calls, RELAX_SUBMIT_TRIES);
  assert.equal(refused.result.channelTriesUsed, true);
  assert.equal(imageChannelFailure(refused.result), 'busy');

  // A shutdown stops it at once and leaves the job its usual tries.
  const stopped = await run(v9, { hooks:{ canResubmit:() => false } });
  assert.equal(stopped.calls, 1);
  assert.equal(stopped.result.channelTriesUsed, undefined);
  // So does a cancelled job.
  assert.equal((await run(v9, { hooks:{ canResubmit:() => { throw new Error('lease lost'); } } })).calls, 1);

  // Whatever is not a plain refusal for the rate limit is sent once.
  for (const error of [() => new Error('socket closed'), () => Object.assign(new Error('503 service unavailable'), { upstreamStatus:503 })]) {
    assert.equal((await run(v9, { error })).calls, 1);
  }
  for (const [name, job, extra] of [
    ['V8.2', { ...v9, modelId:'midjourney-v8.2' }],
    ['Niji 8', { ...v9, modelId:'midjourney-niji-8' }],
    ['V9 drawn by V8.2', { ...v9, imageUpstreamModelId:TUZI_V82_RELAX }],
    ['turbo', { ...v9, imageUpstreamModelId:'turbo' }, { mode:'turbo' }],
    ['Apilio', v9, { provider:APILIO_PROVIDER, mode:'mj-relax' }],
    ['edit', { ...v9, prompt:'teapot --edit https://img.example/a.png', midjourneyOptions:{ ...midjourneyOptions, edit:true } }],
    ['another channel first', { ...v9, generationAttempts:[{ imageRouteId:'other' }] }],
  ]) {
    const { calls, result } = await run(job, { extra });
    assert.equal(calls, 1, name);
    assert.equal(result.channelTriesUsed, undefined, name);
  }
});

test('our own account returns the grid alone, offers follow-ups on it, and names its 4K button differently', async () => {
  const own = { provider:MJAPI_PROVIDER };
  const group = { status:'SUCCESS', imageUrl:'https://cdn.example/grid.webp', imageUrls:['https://cdn.example/grid.webp'], prompt:'teapot --v 8.2', properties:{ finalPrompt:'teapot --relax' }, buttons:buttons('U1', 'U2', 'U3', 'U4') };
  assert.deepEqual(await setup(async () => group, own).pollImage('j', {}, Date.now(), once), { provider:'mjapi', taskId:'j', url:group.imageUrl, upscalable:true });
  assert.equal((await setup(async () => ({ ...group, buttons:[] }), own).pollImage('j', {}, Date.now(), once)).upscalable, undefined);
  const picked = { status:'SUCCESS', imageUrl:'https://cdn.example/one.png', buttons:[['Upscale (4K)', 'MJ::JOB::upsample_4k::1::a::SOLO'], ['Vary (Strong)', 'MJ::JOB::high_variation::1::a::SOLO'], ['', 'MJ::JOB::pan_down::1::a::SOLO']].map(([label, customId]) => ({ label, customId })) };
  for (const [followUp, button] of [[{ image4k:{} }, 0], [{ midjourneyAction:{ kind:'vary' } }, 1], [{ midjourneyAction:{ kind:'pan', direction:'down' } }, 2]]) {
    const pressed = [];
    const provider = setup(async (url, options) => {
      if (options.method !== 'POST') return url.includes('/group/') ? group : picked;
      pressed.push(JSON.parse(options.body).customId);
      return { code:1, result:'picked' };
    }, own);
    const key = Object.keys(followUp)[0];
    const job = { modelId:'midjourney-v8.2', ...followUp, [key]:{ ...followUp[key], sourceTaskId:'group', index:2 } };
    await provider.createImage(job, [], { deferPolling:true });
    await provider.pollFollowUp({ ...job, providerTaskId:'picked' }, {}, Date.now(), once);
    assert.deepEqual(pressed, [group.buttons[2].customId, picked.buttons[button].customId]);
  }
  const limit = imageUpstreamModelId => tuziMidjourneyMaxPollMs({ provider:'mjapi', imageUpstreamModelId, midjourneyOptions:{ resolution:'1k' } });
  assert.deepEqual([limit(undefined), limit('fast')], [540_000, 180_000]);
});
