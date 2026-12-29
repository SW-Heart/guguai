import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../api-site/${path}`, import.meta.url), 'utf8');

test('home, models and docs are open; console pages ask for sign-in', async () => {
  const app = await read('js/app.js');
  const views = app.slice(app.indexOf('const VIEWS'), app.indexOf('Object.assign(state'));
  const open = [...views.matchAll(/'(\/[a-z]*)':\{ title:'[^']*',( public:true,)?/g)].filter(match => match[2]).map(match => match[1]);
  const closed = [...views.matchAll(/'(\/[a-z]*)':\{ title:'[^']*',( public:true,)?/g)].filter(match => !match[2]).map(match => match[1]);
  assert.deepEqual(open, ['/', '/models', '/docs']);
  assert.deepEqual(closed, ['/dashboard', '/keys', '/tasks', '/usage', '/logs', '/billing']);
});

test('every public entry point leads to the console', async () => {
  const html = await read('index.html');
  const home = html.slice(html.indexOf('class="view home-view"'), html.indexOf('data-view="/dashboard"'));
  assert.equal(home.match(/home-cta" href="\/dashboard"/g).length, 2, 'first screen and page end');
  assert.match(html, /console-entry" href="\/dashboard"/);
  assert.match(home, /data-action="create-key"/);
  assert.match(await read('js/docs.js'), /data-action="create-key"/, 'code samples offer a key');
});
