import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApiModelCatalog } from '../lib/api-catalog.mjs';
import { apiRobotsTxt, apiSitemapXml, renderApiSitePage } from '../server/api-site-pages.mjs';

const template = readFileSync(new URL('../api-site/index.html', import.meta.url), 'utf8');
const origin = 'https://api.example';
const catalog = buildApiModelCatalog({
  imageModels:[{ id:'gpt-image-2', label:'GPT-Image-2', description:'适合 <标题> 画面' }, { id:'midjourney', label:'Midjourney V9' }], imageAspectRatios:['1:1'],
  prices:[{ modelId:'gpt-image-2', quality:'1K', credits:1, yuan:.1, unit:'request' }],
});
const render = path => renderApiSitePage(template, path, { catalog, origin });
const title = html => html.match(/<title>([^<]*)<\/title>/)[1];

// Runs first: after a restart the sitemap may be the first address asked for.
test('the sitemap needs no page to be opened before it', () => {
  assert.ok(apiSitemapXml(origin, catalog).includes(`<loc>${origin}/docs/errors</loc>`));
});

test('every public page has its own title, description, address and readable text', () => {
  const paths = ['/', '/models', '/docs', '/docs/models', '/docs/errors', '/docs/images', '/docs/models/gpt-image-2', '/docs/models/midjourney'];
  const pages = paths.map(path => [path, render(path)]);
  assert.equal(new Set(pages.map(([, page]) => title(page.html))).size, paths.length);
  assert.equal(new Set(pages.map(([, page]) => page.html.match(/name="description" content="([^"]*)"/)[1])).size, paths.length);
  for (const [path, { status, html }] of pages) {
    assert.equal(status, 200, path);
    assert.ok(html.includes(`<link rel="canonical" href="${origin}${path}">`), path);
    assert.match(html, /<meta name="robots" content="index,follow">/);
    assert.match(html, /<body data-screen="app">/, 'readable before scripts run');
    assert.match(html, /id="bootScreen"[^>]* hidden>/);
    assert.equal(html.match(/<section class="view[^>]*data-view="[^"]*"(?![^>]* hidden)[^>]*>/g).length, 1, `${path} shows exactly one view`);
    assert.doesNotMatch(html, /undefined|\[object/, path);
  }
  const model = render('/docs/models/gpt-image-2').html;
  assert.equal(title(model), 'GPT-Image-2 API 价格与调用文档 · GuGu AI 开放平台');
  assert.ok(model.includes('适合 &lt;标题&gt; 画面') && !model.includes('<标题>'), 'text is escaped');
  assert.match(model, /https:\/\/api\.example\/v1/, 'examples show the API address');
  assert.match(render('/models').html, /href="\/docs\/models\/midjourney" data-model-open/, 'cards are links a crawler can follow');
});

test('console pages stay out of search and unknown addresses answer 404', () => {
  for (const path of ['/dashboard', '/keys', '/billing']) {
    const { status, html } = render(path);
    assert.equal(status, 200);
    assert.match(html, /content="noindex"/);
    assert.match(html, /<body data-screen="boot">/);
  }
  for (const path of ['/nope', '/docs/nope', '/docs/models/nope', '/docs/%E0%A4%A']) {
    const { status, html } = render(path);
    assert.equal(status, 404, path);
    assert.match(html, /content="noindex"/);
  }
});

test('the sitemap follows the catalog and robots.txt keeps the model list readable', () => {
  const xml = apiSitemapXml(origin, catalog);
  for (const [, path] of xml.matchAll(/<loc>https:\/\/api\.example([^<]*)<\/loc>/g)) assert.equal(render(path).status, 200, path);
  assert.ok(xml.includes('/docs/models/midjourney</loc>') && !xml.includes('/keys'));
  assert.ok(!apiSitemapXml(origin, catalog.slice(0, 1)).includes('midjourney'));
  const robots = apiRobotsTxt(origin);
  assert.ok(robots.indexOf('Allow: /api/public/') < robots.indexOf('Disallow: /api/'));
  assert.match(robots, /Sitemap: https:\/\/api\.example\/sitemap\.xml/);
});
