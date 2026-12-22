import test from 'node:test';
import assert from 'node:assert/strict';
import { hasStyleReference, midjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { buildApiModelCatalog, normalizeImageRequest } from '../lib/api-catalog.mjs';
import { orderStyleReferences } from '../public/features/drama/canvas-links.js';
import { canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';
import { styleCodesFromText } from '../public/state/midjourney.js';

const refs = ['https://a.example/person.png', 'https://a.example/style.png'];
const tuzi = { styleReferences:true };

test('the last references become one --sref with codes from the form and the description', () => {
  const task = { prompt:'a cat --sref 111 https://b.example/x.png --sw 400', midjourneyOptions:{ version:'8.2', imageWeight:1, styleReferenceCount:1, styleCodes:'222 111' } };
  assert.equal(midjourneyPrompt(task, refs, tuzi), 'https://a.example/person.png a cat --iw 1 --sref https://a.example/style.png 222 111 https://b.example/x.png --sw 400 --v 8.2');
  assert.match(midjourneyPrompt({ ...task, midjourneyOptions:{ ...task.midjourneyOptions, styleWeight:50 } }, refs, tuzi), /--sw 50 /);
  assert.equal(midjourneyPrompt({ prompt:'a cat', midjourneyOptions:{ styleReferenceCount:2 } }, refs, tuzi), `a cat --sref ${refs.join(' ')}`);
});

test('a channel without style references never treats the style image as content', () => {
  const task = { prompt:'a cat --sref 111 --sw 400', midjourneyOptions:{ version:'9', styleReferenceCount:1, styleWeight:300 } };
  assert.equal(midjourneyPrompt(task, refs), 'https://a.example/person.png a cat --v 9');
  assert.equal(midjourneyPrompt({ prompt:'a cat --sw 300', midjourneyOptions:{ styleWeight:300 } }, [], tuzi), 'a cat', 'a strength without a style is left out');
});

test('style references are recognised wherever they were set', () => {
  assert.equal(hasStyleReference({ prompt:'a cat' }), false);
  assert.equal(hasStyleReference({ prompt:'a cat —sref 123' }), true);
  assert.equal(hasStyleReference({ prompt:'a', midjourneyOptions:{ styleCodes:'1' } }), true);
  assert.equal(hasStyleReference({ prompt:'a', midjourneyOptions:{ styleReferenceCount:1 } }), true);
  assert.equal(styleCodesFromText(' 12，34、12 '), '12 34');
  assert.equal(styleCodesFromText('abc'), null);
});

test('the open platform validates style references apart from the content images', () => {
  const model = buildApiModelCatalog({ imageModels:[{ id:'midjourney', label:'Midjourney' }], imageAspectRatios:['1:1'] }).find(item => item.id === 'midjourney');
  assert.ok(['style_reference', 'style_weight'].every(name => model.parameters.some(item => item.name === name)));
  const request = (body, counts) => normalizeImageRequest(model, { prompt:'猫', ...body }, counts);
  const { midjourneyOptions } = request({ style_weight:250 }, { referenceCount:7, styleReferenceCount:4, styleCodes:[2213253170] }).input;
  assert.deepEqual([midjourneyOptions.styleReferenceCount, midjourneyOptions.styleCodes, midjourneyOptions.styleWeight], [4, '2213253170', 250]);
  assert.throws(() => request({}, { styleReferenceCount:5 }), error => error.apiParam === 'style_reference');
  assert.throws(() => request({}, { styleCodes:['1 2 3 4 5'] }), error => error.apiParam === 'style_reference');
  assert.throws(() => request({ style_weight:1001 }), error => error.apiParam === 'style_weight');
});

test('canvas pictures marked as style go last and are counted', () => {
  const image = id => ({ id, kind:'image', name:id });
  const draft = { type:'image', modelId:'midjourney', prompt:'cat', promptSegments:[], aspect:'1:1', quality:'1', quantity:4, midjourney:{ resolution:'1k', styleIds:['node-1', 'gone'], styleCodes:'12, 34', styleWeight:200 } };
  const request = orderStyleReferences({ ...draft, attachments:[image('file-1'), image('file-2')] }, draft.midjourney.styleIds, new Map([['node-1', 'file-1']]));
  const config = { imageModels:[{ id:'midjourney', label:'Midjourney V9', enabled:true }] };
  const payload = canvasGenerationPayload(request, config);
  assert.deepEqual(payload.referenceAssetIds, ['file-2', 'file-1']);
  assert.equal(payload.midjourneyOptions.styleReferenceCount, 1);
  assert.equal(payload.midjourneyOptions.styleCodes, '12 34');
  assert.equal('styleIds' in payload.midjourneyOptions, false);
  assert.throws(() => canvasGenerationPayload({ ...request, midjourney:{ ...request.midjourney, styleCodes:'漫画' } }, config), /风格编号/);
});
