import test from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase } from '../lib/db.mjs';
import { withoutListedWords } from '../lib/prompt-filter.mjs';
import { scanPromptRisk } from '../lib/prompt-precheck.mjs';
import { createPromptFilter } from '../services/prompt-filter.mjs';

const log = { info() {}, warn() {}, error() {} };
const refusal = words => Object.assign(new Error(`400 banned prompt words：${words}`), { upstreamStatus:400 });
function setup(t) {
  openDatabase({ file:':memory:' }); t.after(closeDatabase);
  return createPromptFilter({ isImageModel:id => /^midjourney|^gpt-image/.test(id), log });
}
const cut = (text, words, options) => withoutListedWords(text, { words, ...options });
const task = (prompt, extra = {}) => ({ id:'g', provider:'ttapi', modelId:'midjourney-v8.2', prompt, midjourneyOptions:{ version:'8.2' }, ...extra });

test('listed words leave a clean description behind', () => {
  assert.equal(cut('over an opaque nude-toned lining, with lace', ['nude']), 'over an opaque toned lining, with lace');
  assert.equal(cut('tender sultry gaze. She smiles', ['sultry']), 'tender gaze. She smiles');
  assert.equal(cut('wide shoulders, big chest, narrow waist', ['big chest']), 'wide shoulders, narrow waist');
  assert.equal(cut('sultry, calm\nsecond  line', ['sultry']), 'calm\nsecond  line');
  assert.equal(cut('a bathtub and a semi-nude statue', ['bath', 'nude']), 'a bathtub and a statue');
  assert.equal(cut('a sign "BATH" https://a.example/bath.png bath', ['bath']), 'a sign "BATH" https://a.example/bath.png');
  assert.equal(cut('nothing here,  kept ', ['bath']), 'nothing here,  kept ');
});

test('in the things to leave out the whole item goes', () => {
  assert.equal(cut('extra fingers, exposed chest, text', ['exposed'], { excluded:true }), 'extra fingers, text');
  assert.equal(cut('a knight --no scar, exposed chest --ar 1:1', ['exposed']), 'a knight --no scar --ar 1:1');
  assert.equal(cut('a knight --no exposed chest --ar 1:1', ['exposed']), 'a knight --ar 1:1');
  assert.equal(cut('a knight --no exposed chest', ['exposed']), 'a knight');
});

test('a word is only taken out for the channel that refuses it, and the task keeps the original', async t => {
  const filter = setup(t);
  const seen = [];
  const send = job => filter.send(job, async sent => { seen.push(sent.prompt); sent.progress = 5; return 'ok'; });
  const job = task('owner of the steam bath, big chest');
  await send(job);
  await send({ ...job, provider:'tuzi' });
  assert.deepEqual(seen, ['owner of the steam', 'owner of the steam bath, big chest']);
  assert.equal(job.prompt, 'owner of the steam bath, big chest');
  assert.equal(job.progress, 5);
});

test('a newly named word joins the list and the job goes out again without it', async t => {
  const filter = setup(t);
  const seen = [];
  const job = task('a red knob on a door', { generationAttempts:[{ provider:'apilio', error:'消息包含敏感词汇' }] });
  await filter.send(job, async sent => { seen.push(sent.prompt); if (/knob/.test(sent.prompt)) throw refusal('knob'); });
  assert.deepEqual(seen, ['a red knob on a door', 'a red on a door']);
  assert.deepEqual(filter.list().filter(row => row.term === 'knob').map(row => row.scope).sort(), ['channel:apilio', 'channel:ttapi']);
  filter.setEnabled({ term:'knob', scope:'channel:ttapi', enabled:false });
  await assert.rejects(filter.send(job, async () => { throw refusal('knob'); }), /knob/, 'a word switched off stays off');
  assert.equal(filter.list().find(row => row.term === 'knob' && row.scope === 'channel:ttapi').enabled, false);
});

test('an accepted or uncertain job is never sent again', async t => {
  const filter = setup(t);
  for (const extra of [{ providerTaskId:'x' }, { submissionUncertain:true }]) {
    let calls = 0;
    await assert.rejects(filter.send(task('a brass lever'), async () => { calls++; throw Object.assign(refusal('lever'), extra); }));
    assert.equal(calls, 1);
  }
});

test('nothing about minors joins the list, and such a description is sent as written', async t => {
  const filter = setup(t);
  for (const word of ['schoolgirl', 'teen', '17-year-old', 'loli']) assert.equal(filter.learnRefusal(task(`a ${word} portrait`), refusal(word)), false, word);
  filter.learnChecked({ modelId:'midjourney', hits:[{ groupId:'minor-age', term:'17岁' }, { groupId:'gore', term:'Gore' }, { groupId:'gore', term:'guts', combo:'x' }] });
  assert.deepEqual(filter.list().filter(row => row.source === 'check').map(row => [row.term, row.scope]), [['gore', 'model:midjourney']]);
  for (const prompt of ['a 16-year-old girl, sultry gaze', 'a girl aged 15, sultry gaze', '高中生 sultry']) {
    let sent = '', calls = 0;
    await assert.rejects(filter.send(task(prompt), async job => { calls++; sent = job.prompt; throw refusal('sultry'); }));
    assert.equal(sent, prompt); assert.equal(calls, 1);
  }
  let sent = '';
  await filter.send(task('a woman, sultry gaze', { midjourneyOptions:{ negativePrompt:'teenager, nude' } }), async job => { sent = `${job.prompt}|${job.midjourneyOptions.negativePrompt}`; });
  assert.equal(sent, 'a woman, gaze|teenager');
});

test('words the check marked are taken out on every channel and need no more warnings', async t => {
  const filter = setup(t);
  const check = (prompt, modelId = 'midjourney') => filter.withoutFilteredHits(prompt, scanPromptRisk(prompt, { modelId }), { modelId });
  assert.ok(check('a scene of gore').hits.length);
  filter.learnChecked({ modelId:'midjourney', hits:scanPromptRisk('a scene of gore', { modelId:'midjourney' }).hits });
  assert.deepEqual(check('a scene of gore').counts, { banned:0, suspect:0 });
  assert.ok(check('a sign "gore"').hits.length, 'words that stay are still marked');
  assert.ok(check('a 16-year-old in gore').hits.length);
  let sent = '';
  await filter.send(task('a scene of gore', { provider:'tuzi' }), async job => { sent = job.prompt; });
  assert.equal(sent, 'a scene of');
});
