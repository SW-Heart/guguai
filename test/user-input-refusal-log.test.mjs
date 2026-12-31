import test from 'node:test';
import assert from 'node:assert/strict';
import { causedByUserInput } from '../lib/generation-failure-code.mjs';
import { createTuziMidjourneyProvider, RELAX_SUBMIT_TRIES } from '../providers/tuzi-midjourney.mjs';
import { createTtapiImageProvider } from '../providers/ttapi-image.mjs';

const refusal = (message, upstreamStatus = 400) => Object.assign(new Error(message), { upstreamStatus });
const SAFETY = '400 The prompt or image was rejected by the safety system (request id: a)';
const DNS = '400 failed to fetch the input file from ***.guguai.xyz: Upstream network error: DNS lookup failed';

test('only refusals of what the user wrote count as user input', () => {
  const task = (prompt, referenceAssetIds = []) => ({ prompt, referenceAssetIds });
  assert.equal(causedByUserInput(refusal(SAFETY), task('teapot')), true);
  assert.equal(causedByUserInput(refusal('400 failed to fetch the input file from ***.mj.run: source returned status 403'), task('https://s.mj.run/abc teapot')), true);
  assert.equal(causedByUserInput(refusal('400 Unrecognized parameter(s): `--zzzfoo`'), task('teapot --zzzfoo')), true);

  // A personal style code is always the user's own, typed or in the form.
  const personal = refusal("400 Personalization `m48jrl9` isn't compatible with `--version 9 --hd`. It can only be used with: `--niji 8`");
  assert.equal(causedByUserInput(personal, { prompt:'teapot', midjourneyOptions:{ profileCodes:'m48jrl9' } }), true);
  assert.equal(causedByUserInput(personal, task('teapot --profile m48jrl9 --no text')), true);
  assert.equal(causedByUserInput(personal, task('teapot')), false);
  // A refusal that names no parameter needs something odd in the description.
  const unnamed = refusal('400 Invalid request, check the prompt parameters (request id: a)');
  assert.equal(causedByUserInput(unnamed, task('蛇 --ar 9:16 --raw --s 150 --没有多条蛇，文字')), true);
  assert.equal(causedByUserInput(unnamed, task('teapot --zzzfoo')), true);
  assert.equal(causedByUserInput(unnamed, task('teapot --ar 9:16 --raw --thinking')), false);

  // A parameter we added, and a reference we host, are ours to look into.
  assert.equal(causedByUserInput(refusal('400 Unrecognized parameter(s): `--hd`'), task('teapot')), false);
  assert.equal(causedByUserInput(refusal('400 `--hd` is not compatible with `--zzzfoo`'), task('teapot --zzzfoo')), false);
  assert.equal(causedByUserInput(refusal(DNS), task('teapot', ['ref'])), false);
  for (const [message, status] of [['Rate limit exceeded, please retry later', 400], ['content policy service unavailable', 503], ['blocked by access policy', 403]]) {
    assert.equal(causedByUserInput(refusal(message, status), task('teapot')), false, message);
  }
  assert.equal(causedByUserInput(new Error('socket closed'), task('teapot')), false);
});

test('Midjourney channels keep user input refusals and busy replies out of the error log', async () => {
  const shared = {
    baseUrl:'https://mj.example', apiKey:'k', sleep:async () => {}, trackProviderSubmission:promise => promise,
    videoPollRemainingMs:() => 60_000, videoPollRequestSignal:() => AbortSignal.timeout(1_000), videoPollTimeoutError:() => new Error('timeout'),
    videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:60_000, notifyVideoProgress:async () => {},
    upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  };
  const original = { warn:console.warn, error:console.error };
  const logged = [];
  for (const level of ['warn', 'error']) console[level] = message => logged.push([level, message]);
  try {
    for (const create of [createTuziMidjourneyProvider, createTtapiImageProvider]) {
      for (const message of [SAFETY, '400 Rate limit exceeded, please retry later (request id: a)', DNS]) {
        const provider = create({ ...shared, fetchJson:async () => { throw refusal(message); } });
        const task = { modelId:'midjourney', prompt:'teapot', midjourneyOptions:{ version:'9' }, referenceAssetIds:['ref'] };
        await assert.rejects(provider.createImage(task), error => error.message === message);
      }
    }
  } finally { Object.assign(console, original); }
  assert.deepEqual(logged, [
    // V9 relax sends a rate-limited job several times, each refusal only a warning.
    ...Array(1 + RELAX_SUBMIT_TRIES).fill(['warn', '[image] Tuzi Midjourney submission failure']), ['error', '[image] Tuzi Midjourney submission failure'],
    ['warn', '[image] TTAPI submission failure'], ['warn', '[image] TTAPI submission failure'], ['error', '[image] TTAPI submission failure'],
  ]);
});
