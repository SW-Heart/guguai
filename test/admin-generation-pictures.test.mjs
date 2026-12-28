import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
const slice = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const helpers = slice('  function generationPictures(', '  function logDetailCells(') + slice('  function logModelName(', '  function generationElapsedSeconds(');
const render = (call, item) => runInNewContext(`${helpers}\n${call}`, { item, esc:String, routeModelLabels:{}, idText:id => `<code>${id}</code>` });

test('a Midjourney task shows how many pictures it made and lists their ids', () => {
  const item = { modelId:'midjourney', details:{ quality:'1', midjourneyOptions:{ resolution:'2k' }, midjourneyOutputIds:['a', 'b', 'c', 'd'] } };
  assert.match(render('logModelName(item)', item), /Midjourney V9（2K，4 张）/);
  const markup = render('generationPicturesMarkup(item)', item);
  assert.equal((markup.match(/<li>/g) || []).length, 4);
  assert.match(markup, /第 4 张<\/span><code>d<\/code>/);
});

test('other tasks keep their specs and show no picture list', () => {
  const item = { modelId:'gpt-image-2.6', details:{ quality:'4K' } };
  assert.match(render('logModelName(item)', item), /GPT Image 2.6（4K）/);
  assert.equal(render('generationPicturesMarkup(item)', item), '');
});

test('edits and masked edits, which have their own price, are marked', () => {
  const item = options => ({ modelId:'midjourney-v8.2', details:{ midjourneyOptions:{ resolution:'1k', ...options }, midjourneyOutputIds:['a', 'b', 'c', 'd'] } });
  assert.match(render('logModelName(item)', item({ edit:true })), /Midjourney V8.2（改图，1K，4 张）/);
  assert.match(render('logModelName(item)', item({ edit:true, masked:true })), /Midjourney V8.2（局部重画，1K，4 张）/);
  assert.match(render('logModelName(item)', item({ edit:false })), /Midjourney V8.2（1K，4 张）/);
});
