// Pages of the API platform as search engines and first-time visitors get
// them: public pages arrive with their own title, description and full text
// (models, prices, docs); the browser then takes over the same markup.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { docsNavHtml, docsPageFor, publicDocPaths } from '../api-site/js/docs-view.js';
import { homeModelsHtml, homeSampleHtml } from '../api-site/js/home.js';
import { PAGE_META, fullTitle } from '../api-site/js/page-meta.js';
import { modelCard } from '../api-site/js/plaza.js';
import { escapeHtml } from '../public/price-catalog.js?v=1';
import { sendText } from './seo.mjs';

const CONSOLE_PATHS = new Set(['/dashboard', '/keys', '/tasks', '/usage', '/logs', '/billing']);
const OG_IMAGE = 'https://guguai.xyz/images/og/gugu-ai-og.jpg';

// Every marker must exist exactly once, so a changed template fails loudly in tests.
function put(html, marker, replacement) {
  if (html.split(marker).length !== 2) throw new Error(`页面模板缺少标记：${marker}`);
  return html.replace(marker, () => replacement);
}

const DESCRIPTION = /<meta name="description" content="[^"]*">/;
function head(html, { title, description, robots, canonical }) {
  let page = put(html, '<title>GuGu AI 开放平台</title>', `<title>${escapeHtml(title)}</title>`);
  page = put(page, '<meta name="robots" content="index,follow">', `<meta name="robots" content="${robots}">${canonical ? `
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="GuGu AI 开放平台">
  <meta property="og:locale" content="zh_CN">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${OG_IMAGE}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">` : ''}`);
  return description ? page.replace(DESCRIPTION, () => `<meta name="description" content="${escapeHtml(description)}">`) : page;
}

// Shows one public view right away instead of the loading screen.
function open(html, view, shellClass = '') {
  let page = put(html, '<body data-screen="boot">', '<body data-screen="app">');
  page = put(page, 'id="bootScreen" aria-live="polite">', 'id="bootScreen" aria-live="polite" hidden>');
  page = put(page, '<div class="app-shell" id="appShell" hidden>', `<div class="app-shell is-public${shellClass}" id="appShell">`);
  return page.replace(new RegExp(`(<section class="view[^>]*data-view="${view}"[^>]*?) hidden>`), '$1>');
}

/** One page of the platform: { status, html }. */
export function renderApiSitePage(template, pathname, { catalog, origin }) {
  const baseUrl = `${origin}/v1`;
  const canonical = `${origin}${pathname}`;
  const found = (html, meta) => ({ status:200, html:head(html, { title:fullTitle(meta.title), description:meta.description, robots:'index,follow', canonical }) });
  const missing = html => ({ status:404, html:head(html, { title:fullTitle('页面不存在'), robots:'noindex' }) });
  if (CONSOLE_PATHS.has(pathname)) return { status:200, html:head(template, { title:fullTitle(''), robots:'noindex' }) };
  if (pathname === '/' || pathname === '/index.html') {
    let html = open(template, '/', ' is-home');
    html = put(html, 'id="homeModels" aria-live="polite">', `id="homeModels" aria-live="polite">${homeModelsHtml(catalog)}`);
    html = put(html, '<div id="homeSample">', `<div id="homeSample">${homeSampleHtml(catalog, baseUrl)}`);
    const page = found(html, PAGE_META['/']);
    return pathname === '/' ? page : { ...page, html:page.html.replaceAll(canonical, `${origin}/`) };
  }
  if (pathname === '/models') {
    const html = open(template, '/models');
    return found(put(html, 'id="modelGrid" aria-live="polite" aria-busy="true">', `id="modelGrid" aria-live="polite">${catalog.map(modelCard).join('')}`), PAGE_META['/models']);
  }
  if (pathname === '/docs' || pathname.startsWith('/docs/')) {
    const page = docsPageFor(pathname, { catalog, baseUrl });
    let html = open(template, '/docs', ' is-docs');
    html = put(html, 'id="docsNav" aria-label="文档目录">', `id="docsNav" aria-label="文档目录">${docsNavHtml()}`);
    html = put(html, '<article class="docs-page" id="docsPage"><p class="empty-state">正在读取最新模型参数…</p>', `<article class="${page.className}" id="docsPage">${page.html}`);
    return page.missing ? missing(html) : found(html, { title:page.metaTitle, description:page.description });
  }
  return missing(open(template, 'not-found'));
}

export function apiRobotsTxt(origin) {
  // The page scripts read the model list, so that one address stays open.
  return ['User-agent: *', 'Allow: /', 'Allow: /api/public/', 'Disallow: /api/', 'Disallow: /v1/', 'Disallow: /downloads/', '', `Sitemap: ${origin}/sitemap.xml`, ''].join('\n');
}

export function apiSitemapXml(origin, catalog) {
  const paths = ['/', '/models', ...publicDocPaths({ catalog, baseUrl:`${origin}/v1` })];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map(item => `  <url><loc>${escapeHtml(origin + item)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

/** Serves robots.txt, sitemap.xml and every page address; false for files. */
export async function serveApiSitePage(res, req, pathname, { siteDir, catalog, origin }) {
  if (pathname === '/robots.txt') { await sendText(res, req, apiRobotsTxt(origin), 'text/plain; charset=utf-8'); return true; }
  if (pathname === '/sitemap.xml') { await sendText(res, req, apiSitemapXml(origin, catalog()), 'application/xml; charset=utf-8'); return true; }
  // Model ids contain dots (/docs/models/seedance-2.5), so docs pages are never files.
  if (/\.[a-z0-9]+$/i.test(pathname) && !pathname.startsWith('/docs/') && pathname !== '/index.html') return false;
  const template = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
  let page = { status:200, html:template };
  try { page = renderApiSitePage(template, pathname, { catalog:catalog(), origin }); }
  catch (error) { console.warn('[seo] API platform page sent without its text', error?.message || error); }
  await sendText(res, req, page.html, 'text/html; charset=utf-8', page.status);
  return true;
}
