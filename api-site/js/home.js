// Public home page: popular models with live prices, a ready-to-copy call and
// the muted film loops.
import { $, $$, escapeHtml, formatNumber, loadCatalog, lowestPrice, modelLogoHtml, state, typeLabel } from './core.js?v=11';
import { mountSampleWidget, sampleWidgetHtml } from './docs.js?v=25';
import { icon } from './icons.js?v=2';
import { startLoginDemo } from './login-demo.js?v=2';

const POPULAR = {
  image:['midjourney', 'gpt-image-2.6', 'nano-banana-3'],
  video:['seedance-2.6', 'kling-4.5', 'minimax-h3-15s'],
  music:['suno-v6.1', 'suno-v6.1-wild'],
};
const SHOWN = 3;

/** The picked models of one type; retired ones are replaced by the next in the catalog. */
export function popularModels(catalog, type) {
  const items = catalog.filter(model => model.type === type);
  const picked = POPULAR[type].map(id => items.find(model => model.id === id)).filter(Boolean);
  return [...picked, ...items.filter(model => !picked.includes(model))].slice(0, SHOWN);
}

function modelRow(model) {
  const price = lowestPrice(model);
  return `<li><a href="/docs/models/${escapeHtml(model.id)}" data-model-open="${escapeHtml(model.id)}">
    ${modelLogoHtml(model)}
    <span class="home-model-main"><b>${escapeHtml(model.name)}</b><small>${escapeHtml(model.description || '')}</small></span>
    <span class="home-model-price">${price ? `<b>${formatNumber(price.credits, 4)}</b> 积分 / ${escapeHtml(price.unit)}${price.from ? ' 起' : ''}` : ''}</span>
  </a></li>`;
}

// Writing lyrics is a call of its own rather than a model, so it links to its guide.
const lyricsRow = `<li><a href="/docs/lyrics" data-route="/docs/lyrics"><span class="model-logo is-icon">${icon('mic')}</span>
  <span class="home-model-main"><b>AI 写词</b><small>说出主题就能写出歌词，满意后再拿去生成歌曲</small></span></a></li>`;

export function homeModelsHtml(catalog) {
  return Object.keys(POPULAR).map(type => [type, popularModels(catalog, type)]).filter(([, items]) => items.length)
    .map(([type, items]) => `<section class="home-model-group"><h3>${icon(type)}${typeLabel(type)}</h3><ul>${items.map(modelRow).join('')}${type === 'music' && items.length < SHOWN ? lyricsRow : ''}</ul></section>`).join('');
}

const sampleModel = catalog => catalog.find(model => model.id === 'gpt-image-2') || catalog.find(model => model.type === 'image') || catalog[0];
export function homeSampleHtml(catalog, baseUrl) {
  state.baseUrl = baseUrl;
  const sample = sampleModel(catalog);
  return sample ? sampleWidgetHtml('home', sample) : '';
}

let builtFor = null;
async function renderCatalog() {
  const box = $('#homeModels');
  if (!state.catalog && !box.childElementCount) box.innerHTML = '<div class="home-model-group skeleton"></div>'.repeat(3);
  try { await loadCatalog(); }
  catch (error) {
    box.innerHTML = `<div class="empty-panel compact"><p>模型读取失败</p><span>${escapeHtml(error.message)}</span></div>`;
    return;
  }
  if (builtFor === state.catalog) return;
  builtFor = state.catalog;
  $('#homeAllModels').textContent = `查看全部 ${state.catalog.length} 个模型`;
  if (state.baseUrl) $('#homeBaseUrl').textContent = state.baseUrl;
  box.innerHTML = homeModelsHtml(state.catalog);
  const sample = sampleModel(state.catalog);
  if (!sample) return;
  $('#homeSample').innerHTML = sampleWidgetHtml('home', sample);
  mountSampleWidget('home', sample);
}

// Films load and play only while they are on screen.
let watcher = null;
function watchFilms() {
  if (watcher || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  watcher = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
    if (isIntersecting) target.play().catch(() => {});
    else target.pause();
  }), { threshold:.25 });
  $$('[data-home-video]').forEach(video => watcher.observe(video));
}

let active = false;
export function renderHome() {
  void renderCatalog();
  // Signing in redraws the open page; the running demo keeps going.
  if (active) return;
  active = true;
  startLoginDemo('#homeDemo');
  watchFilms();
}

export function pauseHome() { active = false; }
