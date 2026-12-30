import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiwImageProvider } from '../providers/diw-image.mjs';
import { generationRequestLog } from '../services/generation-retry.mjs';

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
const task = (extra = {}) => ({ id:'gen-1', modelId:'seedream-5.5', model:'seedream-5.5', prompt:'白猫', size:'16:9', quality:'2k', ...extra });
const provider = (fetchJson, extra = {}) => createDiwImageProvider({
  baseUrl:'https://diw.example', apiKey:'diw-test-key', fetchJson, trackProviderSubmission:operation => operation,
  sleep:async () => {}, upstreamRequestErrorDetail:error => error.message, fetchReference:async () => ({ buffer:png }), ...extra,
});
const answer = url => ({ created:1, data:[{ url }] });

test('Seedream 5.5 asks DIW for 1K, which it draws in 2K, at the chosen ratio', async () => {
  const calls = [];
  const diw = provider(async (url, options) => { calls.push([url, options]); return answer('/v1/materials/mat_1/content'); });
  assert.deepEqual(await diw.createImage(task()), { provider:'diw', taskId:'', url:'https://diw.example/v1/materials/mat_1/content' });
  assert.equal(calls[0][0], 'https://diw.example/v1/images/generations');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer diw-test-key');
  assert.deepEqual(JSON.parse(calls[0][1].body), { model:'hj-seedream_5.5', prompt:'白猫', n:1, aspect_ratio:'16:9', resolution:'1K', response_format:'url' });
  const absolute = provider(async () => answer('https://cdn.example/a.png'));
  assert.equal((await absolute.createImage(task({ size:'2048x2048', quality:undefined }))).url, 'https://cdn.example/a.png');
  const refuse = provider(() => assert.fail('unsupported requests must not be submitted'));
  for (const change of [{ size:'3:2' }, { quality:'1k' }, { quality:'1.5k' }, { modelId:'gpt-image-2.6' }]) await assert.rejects(refuse.createImage(task(change)), error => error.upstreamTerminal === true);
});

test('references are uploaded to DIW as files, nine at most, and never written to the log', async () => {
  let sent;
  const diw = provider(async (url, options) => { sent = [url, options]; return answer('https://cdn.example/b.png'); });
  await diw.createImage(task(), Array.from({ length:12 }, (_, index) => `https://ref.example/${index}`));
  assert.equal(sent[0], 'https://diw.example/v1/images/edits');
  assert.equal(sent[1].headers['Content-Type'], undefined);
  const files = sent[1].body.getAll('image');
  assert.equal(files.length, 9);
  assert.deepEqual([files[0].name, files[0].type, files[0].size], ['reference-1.png', 'image/png', png.length]);
  assert.equal(sent[1].body.get('aspect_ratio'), '16:9');
  const log = await generationRequestLog(sent[0], { method:'POST', ...sent[1] }, { id:'gen-1' });
  assert.deepEqual(log.body.at(-1), ['image', { name:'reference-9.png', type:'image/png', size:png.length }]);
});

test('DIW failures say whether the job may go to another channel', async () => {
  const unreadable = provider(() => assert.fail('must not submit'), { fetchReference:async () => { throw new Error('素材链接无法访问'); } });
  await assert.rejects(unreadable.createImage(task(), ['https://ref.example/a']), error => error.referenceFetchFailed && error.upstreamTerminal);
  let tries = 0;
  const offline = provider(async () => { tries += 1; throw Object.assign(new Error('fetch failed [ENOTFOUND]'), { cause:Object.assign(new Error('dns'), { code:'ENOTFOUND' }) }); });
  await assert.rejects(offline.createImage(task()), error => error.upstreamTerminal && !error.submissionUncertain);
  assert.equal(tries, 5);
  tries = 0;
  const lost = provider(async () => { tries += 1; throw Object.assign(new Error('socket hang up'), { requestPhase:'request' }); });
  await assert.rejects(lost.createImage(task()), error => error.submissionUncertain && !error.upstreamTerminal);
  assert.equal(tries, 1, 'a billed request is never replayed');
  await assert.rejects(provider(async () => { throw Object.assign(new Error('502 bad gateway'), { upstreamStatus:502 }); }).createImage(task()), error => error.upstreamStatus === 502 && !error.submissionUncertain);
});
