import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { refusedPromptWording } from '../lib/generation-failure-code.mjs';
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
    assert.equal(unnamed.code, 'CONTENT_REJECTED');
    assert.equal(unnamed.message, '画面描述中有词语未通过检查');
    assert.match(unnamed.suggestion, /连字符/);
    assert.equal(__test.generationFailure(task(NAMED, PROMPT)).message, '画面描述中的“blood-spattered”未通过检查');
    assert.equal(__test.generationFailure(task(UNNAMED, 'teapot --zzzfoo')).code, 'UNSUPPORTED_PARAMETER');
    const error = Object.assign(new Error(UNNAMED), { upstreamStatus:400 });
    assert.equal(generationRetryAllowed(task('', PROMPT), error, new Date().toISOString(), { hasNextRoute:true }), false);
  } finally { await rm(dir, { recursive:true, force:true }); }
});
