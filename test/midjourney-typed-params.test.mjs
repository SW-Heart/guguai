import test from 'node:test';
import assert from 'node:assert/strict';
import { midjourneyPrompt, parseMidjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { createTuziMidjourneyProvider } from '../providers/tuzi-midjourney.mjs';
import { contentRejectionSource, generationFailureCode } from '../lib/generation-failure-code.mjs';
import { generationRetryAllowed } from '../services/generation-retry.mjs';
import { imageChannelFailure } from '../services/image-route-failover.mjs';
import { buildApiModelCatalog, normalizeImageRequest } from '../lib/api-catalog.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';
import { isMidjourneyModel, midjourneyModel, profileCodesFromText } from '../public/state/midjourney.js';
import { canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';

const defaults = { aspectRatio:'1:1', resolution:'1k', stylize:100, chaos:0, weird:0, seed:'', imageWeight:1, negativePrompt:'' };
const build = (modelId, prompt, options = {}) => midjourneyPrompt({ modelId, prompt, midjourneyOptions:{ ...defaults, version:MIDJOURNEY_MODELS[modelId].version, ...options } }, [], { styleReferences:true });

test('parameters typed into the description are merged with the form instead of being sent twice', () => {
  assert.equal(build('midjourney-v8.2', 'a cat --ar 16:9 --s 400 --c 20 --no text --style raw --v 7'), 'a cat --ar 1:1 --c 20 --s 400 --w 0 --no text --v 8.2 --raw');
  assert.equal(build('midjourney-v8.2', 'a cat --s 400 --no text', { stylize:250, negativePrompt:'logo' }), 'a cat --ar 1:1 --c 0 --s 250 --w 0 --no text, logo --v 8.2', 'a changed form setting wins');
  assert.equal(build('midjourney', 'a cat --p 5eshz4d --profile 3mafzer', { profileCodes:'5eshz4d', exp:25, quality:'1' }), 'a cat --ar 1:1 --c 0 --q 1 --s 100 --w 0 --exp 25 --profile 5eshz4d 3mafzer --v 9');
  assert.doesNotMatch(build('midjourney', 'a cat --p'), /--p/, 'a bare --p would use the channel account style');
  assert.match(build('midjourney', 'a cat --sv 6 --foo 3'), /^a cat --sv 6 --foo 3 /, 'other parameters are sent as typed');
});

test('parameters no offered version accepts are taken out, and their words stay', () => {
  assert.equal(parseMidjourneyPrompt('red fox::2 snow::1 --repeat 4 --r 2 —niji 6 in a forest --oref https://a.example/x.png --ow 200 --stop 50 --video --motion high --hd at dawn').text, 'red fox snow in a forest at dawn');
  assert.equal(build('midjourney', 'a cat --preview at dawn', { raw:true }), 'a cat at dawn --ar 1:1 --c 0 --s 100 --w 0 --v 9 --raw');
  assert.deepEqual(parseMidjourneyPrompt('a cat --repeat 4 --niji 6 --cref https://a.example/x.png').other, []);
  assert.equal(parseMidjourneyPrompt('well-lit room -- cozy').text, 'well-lit room -- cozy');
});

test('Niji 8 is its own model and leaves out what it cannot use', () => {
  const prompt = build('midjourney-niji-8', 'silver hair girl --q 2 --exp 30 --sref 123', { quality:'', resolution:'2k', styleWeight:200 });
  assert.equal(prompt, 'silver hair girl --ar 1:1 --c 0 --s 100 --w 0 --sref 123 --sw 200 --niji 8 --hd');
  assert.match(build('midjourney-niji-8', 'girl', { draft:true }), /--niji 8 --draft$/);
  assert.doesNotMatch(build('midjourney', 'girl --draft', { resolution:'2k' }), /--draft/, 'drafts have no 2K size');
  assert.ok(isMidjourneyModel('midjourney-niji-8'));
  for (const [id, { quality, draft, exp, version, label, prices }] of Object.entries(MIDJOURNEY_MODELS)) {
    const client = midjourneyModel(id);
    assert.deepEqual([client.quality, client.draft, client.exp, client.version, client.label], [quality, draft, exp, version, label]);
    assert.deepEqual(Object.values(client.credits), prices.map(price => price.credits));
  }
});

test('a draft job returns all 24 of its single images', async () => {
  const urls = Array.from({ length:24 }, (_, index) => ({ url:`https://cdn.example/${index}.png` }));
  const provider = createTuziMidjourneyProvider({ baseUrl:'https://tuzi.example', apiKey:'k', fetchJson:async () => ({ status:'SUCCESS', imageUrl:urls[0].url, imageUrls:urls }),
    sleep:async () => {}, trackProviderSubmission:promise => promise, videoPollRemainingMs:() => 1000, videoPollRequestSignal:() => undefined, videoPollTimeoutError:() => new Error('timeout'),
    videoPollStartedAt:() => 0, imageMaxPollDurationMs:1000, upstreamRequestErrorDetail:error => error.message, errorMessage:value => value });
  assert.deepEqual((await provider.pollImage('j', {}, 0, { immediate:true })).urls, urls.map(item => item.url));
});

test('a refused parameter is reported as such and no other channel is tried', () => {
  for (const error of ['`--oref` is not compatible with `--version 9`', "Personalization `5eshz4d` isn't compatible with `--niji 8`.", 'Unrecognized parameter(s): `--foo`, `3`', 'Invalid value for argument `--sv`: `8`', 'The personalization code (--p) is invalid or not available for this version', 'Draft mode is not supported with `--hd`', '400 Invalid request, check the prompt parameters (request id: a)']) {
    assert.equal(generationFailureCode({ error }), 'UNSUPPORTED_PARAMETER', error);
    assert.equal(imageChannelFailure(new Error(error)), '');
  }
  assert.equal(generationFailureCode({ error:'Generation failed, please try again' }), 'UNKNOWN');
});

test('the open platform and the canvas take personal styles, exp and drafts', () => {
  const catalog = buildApiModelCatalog({ imageModels:Object.values(MIDJOURNEY_MODELS), imageAspectRatios:['1:1'] });
  const model = id => catalog.find(item => item.id === id);
  const names = id => model(id).parameters.map(item => item.name);
  assert.ok(['profile', 'exp', 'draft', 'quality'].every(name => names('midjourney').includes(name)));
  assert.ok(!names('midjourney-niji-8').includes('exp') && !names('midjourney-niji-8').includes('quality'));
  assert.match(model('midjourney-niji-8').parameters.find(item => item.name === 'version').description, /对应 --niji 8/);
  const options = body => normalizeImageRequest(model('midjourney'), { prompt:'猫', ...body }).input.midjourneyOptions;
  assert.equal(options({ profile:['5eshz4d', '3mafzer'], exp:25 }).profileCodes, '5eshz4d 3mafzer');
  assert.throws(() => options({ profile:'a/b' }), error => error.apiParam === 'profile');
  assert.throws(() => options({ draft:true, resolution:'2k' }), error => error.apiParam === 'draft');
  assert.equal(profileCodesFromText('5eshz4d，3mafzer'), '5eshz4d 3mafzer');
  const draft = { type:'image', modelId:'midjourney-niji-8', prompt:'girl', aspect:'1:1', quantity:4, attachments:[], midjourney:{ resolution:'1k', profileCodes:'5eshz4d', exp:20 } };
  const payload = canvasGenerationPayload(draft, { imageModels:[{ id:'midjourney-niji-8', label:'Niji 8 动漫' }] });
  assert.equal(payload.midjourneyOptions.profileCodes, '5eshz4d');
  assert.equal('exp' in payload.midjourneyOptions, false);
});

test('--thinking is left out only for a channel that must not get it', () => {
  const task = { modelId:'midjourney', prompt:'a teapot --thinking 2 on a table --hd --raw', midjourneyOptions:{ version:'9', resolution:'2k' } };
  assert.equal(midjourneyPrompt(task, []), 'a teapot on a table --thinking 2 --v 9 --raw --hd');
  assert.equal(midjourneyPrompt(task, [], { thinking:false }), 'a teapot on a table --v 9 --raw --hd');
});

test('a weight typed apart from its style link stays with it and no link is lost', () => {
  const parsed = parseMidjourneyPrompt('lens --raw --sref https://s.mj.run/A ::1.6 https://s.mj.run/B https://s.mj.run/C --profile x1yw5bp ::2 nmorj9b --v 9');
  assert.deepEqual(parsed.styles, ['https://s.mj.run/A::1.6', 'https://s.mj.run/B', 'https://s.mj.run/C']);
  assert.deepEqual(parsed.profiles, ['x1yw5bp::2', 'nmorj9b']);
  assert.equal(parsed.text, 'lens');
  assert.deepEqual(parseMidjourneyPrompt('fox --sref https://a.example/x.png::2 ::3 snow').styles, ['https://a.example/x.png::2']);
  const random = parseMidjourneyPrompt('fox --sref random ::2 snow');
  assert.deepEqual([random.styles, random.text], [['random'], 'fox snow']);
});

test('a link in the description that cannot be opened fails at once and is reported as such', () => {
  const page = '<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title><meta http-equiv="content-security-policy" content="default-src &#39;none&#39;; script-src';
  const error = `400 failed to fetch the input file from ***.mj.run: direct upload failed: source returned status 403: ${page}`;
  const failed = Object.assign(new Error(error), { upstreamStatus:400 });
  const linked = { type:'image', prompt:'a cat --sref https://s.mj.run/qMtHGKaC-Xc', referenceAssetIds:[] };
  assert.equal(generationFailureCode({ ...linked, error }), 'PROMPT_LINK_UNAVAILABLE');
  assert.equal(generationRetryAllowed(linked, failed), false);
  assert.equal(generationRetryAllowed(linked, failed, undefined, { hasNextRoute:true }), false);
  assert.equal(imageChannelFailure(failed), '', 'the channel is not to blame');
  // An uploaded reference that could not be downloaded is worth another try.
  for (const prompt of ['a cat', 'a cat --sref https://other.example/x.png']) {
    const uploaded = { type:'image', prompt, referenceAssetIds:['a'] };
    assert.equal(generationFailureCode({ ...uploaded, error }), 'REFERENCE_UNAVAILABLE');
    assert.equal(generationRetryAllowed(uploaded, failed), true);
  }
  assert.equal(generationFailureCode({ error:`content policy violation ${page}` }), 'CONTENT_REJECTED');
  assert.equal(contentRejectionSource(page), '');
});

test('styled clothing is dropped from what to leave out only when the job allows it', () => {
  const task = { modelId:'midjourney', prompt:'a scholar in cotton clothes --no shiny silk, modern clothes, cropped feet', midjourneyOptions:{ ...defaults, version:'9', negativePrompt:'Modern Clothing, 现代的衣服, text' } };
  assert.match(midjourneyPrompt(task, []), /--no shiny silk, modern clothes, cropped feet, Modern Clothing, 现代的衣服, text --v 9/);
  const sent = midjourneyPrompt({ ...task, dropExcludedClothing:true }, []);
  assert.match(sent, /^a scholar in cotton clothes /);
  assert.match(sent, /--no shiny silk, cropped feet, text --v 9/);
  assert.match(task.prompt, /modern clothes/, 'the saved description is untouched');
  const only = midjourneyPrompt({ modelId:'midjourney', prompt:'a scholar', dropExcludedClothing:true, midjourneyOptions:{ ...defaults, version:'9', negativePrompt:'modern clothes' } }, []);
  assert.doesNotMatch(only, /--no/);
  const plain = midjourneyPrompt({ modelId:'midjourney', prompt:'a bride', dropExcludedClothing:true, midjourneyOptions:{ ...defaults, version:'9', negativePrompt:'scar, plain clothes, plain background' } }, []);
  assert.match(plain, /--no scar, plain background --v 9/);
  // Leaving out clothing altogether is a different request and is sent as written.
  for (const text of ['clothes', 'all clothes', 'her clothes', '衣服', 'modern clothes on the floor']) {
    assert.ok(midjourneyPrompt({ modelId:'midjourney', prompt:'a scholar', dropExcludedClothing:true, midjourneyOptions:{ ...defaults, version:'9', negativePrompt:text } }, []).includes(`--no ${text} `), text);
  }
});

test('parameters typed with a single dash work like the ones with two', () => {
  const refused = 'plain dark blue background, close-up portrait, 85mm lens, negative space above -raw -s 250 -sw 200';
  assert.equal(build('midjourney', refused, { quality:'1', negativePrompt:'text' }), 'plain dark blue background, close-up portrait, 85mm lens, negative space above --ar 1:1 --c 0 --q 1 --s 250 --w 0 --no text --v 9 --raw');
  assert.match(build('midjourney', `${refused} -sref 123`), /--sref 123 --sw 200 /);
  const parsed = parseMidjourneyPrompt('a cat -ar 16:9 -v 7 -p 5eshz4d -style raw -no text, logo -c 20 --tile');
  assert.deepEqual([parsed.text, parsed.negative, parsed.numbers, parsed.profiles, [...parsed.switches]], ['a cat', ['text, logo'], { c:20 }, ['5eshz4d'], ['raw', 'tile']]);
});

test('extra dashes in front of a parameter are read as two', () => {
  assert.equal(build('midjourney', 'cream jar, negative space above ---no text, logo, label', { quality:'1' }), 'cream jar, negative space above --ar 1:1 --c 0 --q 1 --s 100 --w 0 --no text, logo, label --v 9');
  const parsed = parseMidjourneyPrompt('a cat ---raw ----s 250 —-c 20 ——no text ---ar 16:9');
  assert.deepEqual([parsed.text, parsed.negative, parsed.numbers, [...parsed.switches], parsed.other], ['a cat', ['text'], { s:250, c:20 }, ['raw'], []]);
  for (const text of ['a cat --- raw wood', 'a cat ---draft', 'part one --- part two']) assert.equal(parseMidjourneyPrompt(text).text, text);
});

test('a single dash in ordinary text stays part of the description', () => {
  for (const text of ['close-up of a blue-grey cat', 'a cat - raw wood table', 'menu: -raw fish -fast food stall', '-tile floor -soft light', 'a -s shaped river', 'a cat -p portrait', 'minus -5 degrees', 'a cat -draft', 'a cat -edit https://a.example/x.png']) {
    const parsed = parseMidjourneyPrompt(text);
    assert.equal(parsed.text, text);
    assert.deepEqual([parsed.edit, parsed.switches.size, parsed.negative.length], [false, 0, 0], text);
  }
  const list = parseMidjourneyPrompt('a beach\n-no people\n-soft light');
  assert.deepEqual([list.text, list.negative], ['a beach -no people -soft light', []]);
});
