import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { refusedPromptWording } from '../lib/generation-failure-code.mjs';
import { createTuziMidjourneyProvider, withoutStrandedHyphens, withoutWordHyphens } from '../providers/tuzi-midjourney.mjs';
import { generationRetryAllowed } from '../services/generation-retry.mjs';

const UNNAMED = '400 Invalid request, check the prompt parameters (request id: a)';
const NAMED = '400 Unrecognized parameter(s): `-spattered`, `linen`, `tunic` (request id: a)';
const task = (error, prompt, midjourneyOptions = {}) => ({ type:'image', modelId:'midjourney', status:'failed', error, prompt, midjourneyOptions, referenceAssetIds:[] });
const PROMPT = 'Wearing a blood-spattered off-white linen tunic, 8k detail.';

test('a refusal over parameters nobody typed points at the wording', () => {
  assert.deepEqual(refusedPromptWording(task(UNNAMED, PROMPT)), { words:[] });
  assert.deepEqual(refusedPromptWording(task(UNNAMED, `${PROMPT} --ar 1:1 --s 100`)), { words:[] });
  assert.deepEqual(refusedPromptWording(task(NAMED, PROMPT)), { words:['blood-spattered'] });
});

test('a parameter the user typed is still reported as a parameter', () => {
  for (const prompt of ['蛇 --ar 9:16 --没有多条蛇，文字', 'teapot --zzzfoo', 'teapot --profile 5eshz4d', 'teapot -foo bar']) {
    assert.equal(refusedPromptWording(task(UNNAMED, prompt)), null, prompt);
  }
  assert.equal(refusedPromptWording(task(UNNAMED, 'teapot', { profileCodes:'5eshz4d' })), null);
  assert.equal(refusedPromptWording(task('400 Unrecognized parameter(s): `--zzzfoo`', 'teapot --zzzfoo')), null);
  assert.equal(refusedPromptWording(task('400 Unrecognized parameter(s): `-raw`, `-s`, `200`', 'teapot -raw, -s 200')), null);
  assert.equal(refusedPromptWording(task('timeout', PROMPT)), null);
});

test('the user is told to change the words, and the job is still not sent again', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gugu-wording-'));
  Object.assign(process.env, { NODE_ENV:'test', DATA_DIR:dir });
  try {
    const { __test } = await import('../server.mjs');
    const unnamed = __test.generationFailure(task(UNNAMED, PROMPT));
    assert.equal(unnamed.code, 'UNSUPPORTED_PARAMETER');
    assert.equal(unnamed.message, '画面描述中有无法识别的内容');
    assert.match(unnamed.suggestion, /连字符/);
    assert.equal(__test.generationFailure(task(NAMED, PROMPT)).message, '画面描述中的“blood-spattered”无法识别');
    assert.equal(__test.generationFailure(task(UNNAMED, 'teapot --zzzfoo')).message, '当前模型不支持所填的参数');
    const error = Object.assign(new Error(UNNAMED), { upstreamStatus:400 });
    assert.equal(generationRetryAllowed(task('', PROMPT), error, new Date().toISOString(), { hasNextRoute:true }), false);
  } finally { await rm(dir, { recursive:true, force:true }); }
});

test('a word Tuzi drops never leaves a hyphen behind that reads as a parameter', async () => {
  assert.equal(withoutStrandedHyphens('Blood-spattered tunic, (bare-chested) man, thick–rimmed glasses'), 'Blood spattered tunic, (bare chested) man, thick rimmed glasses');
  for (const same of ['close-up, off-white, semi-thick, bloodstains, cold-blooded', 'https://a.example/blood-red.png teapot --ar 1:1 --v 9', 'thick - soft light', 'blood --no text']) {
    assert.equal(withoutStrandedHyphens(same), same);
  }
  const sent = [];
  const provider = createTuziMidjourneyProvider({ baseUrl:'https://tuzi.example', apiKey:'k', fetchJson:async (url, options) => { sent.push(JSON.parse(options.body).prompt); return { code:1, result:'j' }; },
    sleep:async () => {}, trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 1000, videoPollRequestSignal:() => undefined, videoPollTimeoutError:() => new Error('timeout'),
    videoPollStartedAt:() => 0, imageMaxPollDurationMs:1000, upstreamRequestErrorDetail:error => error.message, errorMessage:value => value });
  const job = { modelId:'midjourney', prompt:PROMPT, midjourneyOptions:{ version:'9' } };
  await provider.createImage(job, [], { deferPolling:true });
  assert.match(sent[0], /^Wearing a blood spattered off-white linen tunic/);
  assert.equal(job.prompt, PROMPT, 'the description the user sees is unchanged');
});

test('a refusal over an unlisted hyphenated word is answered once with the hyphens written as spaces', async t => {
  assert.equal(withoutWordHyphens('https://a.example/a-b.png knob-operated, 8-year-old, sci–fi - soft --ar 2:1 --no close-up'), 'https://a.example/a-b.png knob operated, 8 year old, sci fi - soft --ar 2:1 --no close up');
  const errors = t.mock.method(console, 'error', () => {}), warnings = t.mock.method(console, 'warn', () => {});
  const run = async (prompt, answers) => {
    const sent = [];
    const provider = createTuziMidjourneyProvider({ baseUrl:'https://tuzi.example', apiKey:'k', fetchJson:async (url, options) => {
      sent.push(JSON.parse(options.body).prompt);
      const answer = answers[sent.length - 1];
      if (answer) throw Object.assign(new Error(answer), { upstreamStatus:400 });
      return { code:1, result:'j' };
    }, sleep:async () => {}, trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 1000, videoPollRequestSignal:() => undefined, videoPollTimeoutError:() => new Error('timeout'),
      videoPollStartedAt:() => 0, imageMaxPollDurationMs:1000, upstreamRequestErrorDetail:error => error.message, errorMessage:value => value });
    const job = { id:'g', modelId:'midjourney', prompt, midjourneyOptions:{ version:'9' } };
    const result = await provider.createImage(job, [], { deferPolling:true }).catch(error => error);
    assert.equal(job.prompt, prompt, 'the description the user sees is unchanged');
    return { sent, result };
  };
  const accepted = await run('old knob-operated instruments', [UNNAMED]);
  assert.equal(accepted.result.taskId, 'j');
  assert.equal(accepted.sent.length, 2);
  assert.match(accepted.sent[1], /^old knob operated instruments /);
  assert.equal(errors.mock.callCount(), 0, 'a refusal that is put right is no issue');
  assert.ok(warnings.mock.callCount() > 0);
  const refused = await run('old knob-operated instruments', [UNNAMED, UNNAMED]);
  assert.equal(refused.sent.length, 2);
  assert.match(refused.result.message, /check the prompt parameters/);
  assert.equal(errors.mock.callCount(), 1, 'a second refusal is reported');
  assert.equal((await run('old instruments', [UNNAMED])).sent.length, 1, 'nothing to reword');
  assert.equal((await run('old knob-operated instruments --zzzfoo', [UNNAMED])).sent.length, 1, 'a parameter the user typed stays at fault');
  assert.equal((await run('old knob-operated instruments', ['400 banned prompt words：knob'])).sent.length, 1, 'other refusals are left alone');
});
