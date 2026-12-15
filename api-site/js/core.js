// Shared helpers for the GuGu AI API platform: requests, formatting, toast,
// clipboard and the live model catalog.
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
export const formatNumber = (value, digits = 2) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('zh-CN', { minimumFractionDigits:0, maximumFractionDigits:digits });
};
export const formatTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false });
};
export const formatDate = value => value ? new Date(value).toLocaleDateString('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit' }) : '永久有效';

export const state = { user:null, wallet:null, catalog:null, baseUrl:'', keys:[], sample:'python' };
// The app registers what happens when the session ends mid-request.
export const hooks = { onSignedOut:() => {} };

export async function api(path, { method = 'GET', body, quiet = false } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials:'same-origin',
      headers:body === undefined ? {} : { 'Content-Type':'application/json' },
      body:body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('网络连接失败，请检查网络后重试');
  }
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const error = new Error(data?.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.data = data;
    if (response.status === 401 && !quiet && state.user) hooks.onSignedOut();
    throw error;
  }
  return data;
}

let toastTimer = null;
export function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 2600);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('已复制'); }
  catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    try { document.execCommand('copy'); toast('已复制'); } catch { toast('复制失败，请手动选择复制'); }
    area.remove();
  }
}

// Keys feed several filters; read them once and refresh after changes.
export async function loadKeyList({ force = false } = {}) {
  if (state.keys.length && !force) return state.keys;
  state.keys = (await api('/api/console/keys')).keys;
  return state.keys;
}

// ---------------------------------------------------------------- catalog

export async function loadCatalog({ force = false } = {}) {
  if (state.catalog && !force) return state.catalog;
  const data = await api('/api/public/api-models');
  state.catalog = data.models || [];
  state.baseUrl = state.baseUrl || data.baseUrl;
  return state.catalog;
}

export const modelName = id => state.catalog?.find(model => model.id === id)?.name || id;
export const typeLabel = type => ({ image:'图片', video:'视频', music:'音乐' })[type] || '视频';
export const taskStatusText = { queued:'排队中', in_progress:'生成中', completed:'已完成', failed:'失败' };

export function priceUnit(model, row) {
  if (row.unit === 'second') return '秒';
  if (row.unit === 'song' || model.type === 'music') return '首';
  if (model.type === 'video') return '次';
  return model.id === 'midjourney' ? '组（4 张）' : '张';
}

/** Default length of a video when seconds is not passed. */
export function defaultSeconds(model) {
  const mode = model.modes?.find(item => item.mode === 'text') || model.modes?.[0];
  return Number(mode?.default_seconds || mode?.seconds?.[0] || 0);
}

export function priceSummary(model) {
  const rows = model.pricing || [];
  if (!rows.length) return '暂无价格';
  const lowest = rows.reduce((min, row) => row.credits < min.credits ? row : min, rows[0]);
  return `${rows.length > 1 ? '低至 ' : ''}${formatNumber(lowest.credits, 4)} 积分 / ${priceUnit(model, lowest)}`;
}

function valuesText(param) {
  if (param.values?.length) {
    const values = param.values.map(value => `<code>${escapeHtml(value)}</code>`);
    return values.length > 12 ? `${values.slice(0, 12).join(' ')} <span class="muted">等 ${values.length} 项</span>` : values.join(' ');
  }
  if (param.min !== undefined || param.max !== undefined) return `${escapeHtml(param.min ?? '')} – ${escapeHtml(param.max ?? '')}`;
  return '—';
}

export function modelSpecHtml(model) {
  const params = `<div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">参数</th><th scope="col">类型</th><th scope="col">必填</th><th scope="col">默认值</th><th scope="col">可选值</th><th scope="col">说明</th></tr></thead><tbody>${
    model.parameters.map(param => `<tr><td><code>${escapeHtml(param.name)}</code></td><td>${escapeHtml(param.type)}</td><td>${param.required ? '是' : '否'}</td><td>${param.default === undefined ? '—' : `<code>${escapeHtml(param.default)}</code>`}</td><td class="values-cell">${valuesText(param)}</td><td>${escapeHtml(param.description)}${param.endpoints ? `<br><span class="muted">仅用于 ${param.endpoints.map(escapeHtml).join('、')}</span>` : ''}</td></tr>`).join('')
  }</tbody></table></div>`;
  const musicModes = model.type === 'music' && model.modes?.length ? `<h4>创作方式</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">mode</th><th scope="col">说明</th></tr></thead><tbody>${
    model.modes.map(mode => `<tr><td><code>${escapeHtml(mode.mode)}</code> ${escapeHtml(mode.label)}</td><td>${escapeHtml(mode.description || '')}</td></tr>`).join('')
  }</tbody></table></div>` : '';
  const modes = model.type === 'video' ? `<h4>生成方式</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">mode</th><th scope="col">时长（秒）</th><th scope="col">画幅</th><th scope="col">清晰度</th><th scope="col">参考素材上限</th></tr></thead><tbody>${
    model.modes.map(mode => {
      const refs = mode.mode === 'text' ? '不需要' : `图片 ${mode.references.image} · 视频 ${mode.references.video} · 音频 ${mode.references.audio}（合计 ${mode.references.total}，至少 ${mode.references.min}）`;
      const seconds = mode.seconds_by_resolution
        ? Object.entries(mode.seconds_by_resolution).map(([resolution, values]) => `${escapeHtml(resolution)}：${values.join('、') || '—'}`).join('<br>')
        : mode.seconds.join('、');
      const fallback = mode.default_seconds ? `<br><span class="muted">不传时为 ${escapeHtml(mode.default_seconds)} 秒</span>` : '';
      return `<tr><td><code>${escapeHtml(mode.mode)}</code> ${escapeHtml(mode.label)}</td><td>${seconds}${fallback}</td><td>${mode.aspect_ratios.map(escapeHtml).join('、')}</td><td>${mode.resolutions.map(escapeHtml).join('、')}</td><td>${refs}</td></tr>`;
    }).join('')
  }</tbody></table></div><h4>size 与画幅、清晰度的对应</h4><div class="size-list">${
    [...new Map(model.modes.flatMap(mode => mode.sizes).map(item => [item.size, item])).values()].map(item => `<span><code>${escapeHtml(item.size)}</code> ${escapeHtml(item.aspect_ratio)} · ${escapeHtml(item.resolution)}</span>`).join('')
  }</div>` : '';
  const pricing = model.pricing?.length ? `<h4>价格</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">规格</th><th scope="col" class="num">积分</th><th scope="col" class="num">人民币</th></tr></thead><tbody>${
    model.pricing.map(row => `<tr><td>${escapeHtml(row.quality)}</td><td class="num">${formatNumber(row.credits, 4)} / ${priceUnit(model, row)}</td><td class="num">¥${formatNumber(row.yuan, 4)} / ${priceUnit(model, row)}</td></tr>`).join('')
  }</tbody></table></div>` : '';
  return `${model.description ? `<p>${escapeHtml(model.description)}</p>` : ''}<p class="muted">接口：${model.endpoints.map(path => `<code>POST ${escapeHtml(path)}</code>`).join(' ')}</p><h4>参数</h4>${params}${modes}${musicModes}${pricing}`;
}

// ---------------------------------------------------------------- model cards

const LOGOS = [[/^(wan|happywan)/, 'qwen-color'], [/^kling/, 'kling-color'], [/^magi/, 'sandai'], [/^(seedream|seedance)/, 'bytedance-color'],
  [/^(nano-banana|veo|oai)/, 'gemini-color'], [/^gpt-image/, 'openai'], [/^midjourney/, 'midjourney'], [/^grok/, 'grok'], [/^minimax/, 'minimax-color'], [/^suno/, 'suno']];

export function modelLogoHtml(model) {
  const file = LOGOS.find(([pattern]) => pattern.test(model.id))?.[1];
  if (file) return `<span class="model-logo"><img src="/icons/models/${file}.svg?v=1" alt="" width="24" height="24" decoding="async"></span>`;
  return `<span class="model-logo is-text" aria-hidden="true">${escapeHtml(String(model.name || model.id).slice(0, 1).toUpperCase())}</span>`;
}

const unique = values => [...new Set(values)];
function secondsText(values) {
  const sorted = unique(values.map(Number)).sort((a, b) => a - b);
  if (!sorted.length) return '';
  if (sorted.length === 1) return `${sorted[0]} 秒`;
  const contiguous = sorted.every((value, index) => index === 0 || value - sorted[index - 1] === 1);
  return contiguous || sorted.length > 4 ? `${sorted[0]}–${sorted.at(-1)} 秒` : `${sorted.join('、')} 秒`;
}

/** Short capability lines for a model card: what it can make, not how to call it. */
export function modelFacts(model) {
  if (model.type === 'video') {
    const modes = model.modes || [];
    const refs = ['image', 'video', 'audio'].map(kind => [kind, Math.max(0, ...modes.map(mode => Number(mode.references?.[kind] || 0)))]).filter(([, count]) => count > 0);
    return [
      { icon:'clock', label:'时长', value:secondsText(modes.flatMap(mode => mode.seconds || [])) },
      { icon:'layers', label:'清晰度', value:unique(modes.flatMap(mode => mode.resolutions || [])).join(' · ') },
      { icon:'ratio', label:'画幅', value:unique(modes.flatMap(mode => mode.aspect_ratios || [])).join(' · ') },
      { icon:'image', label:'参考素材', value:refs.length ? refs.map(([kind, count]) => `${{ image:'图片', video:'视频', audio:'音频' }[kind]} ${count}`).join(' · ') : '仅文字描述' },
    ].filter(item => item.value);
  }
  if (model.type === 'music') {
    const max = Number(model.limits?.songs_per_request || 0);
    return [
      { icon:'music', label:'创作方式', value:(model.modes || []).map(mode => mode.label).join(' · ') },
      { icon:'mic', label:'声音', value:'人声演唱 · 纯音乐' },
      { icon:'grid', label:'数量', value:max ? `每次 2–${max} 首` : '' },
      { icon:'sparkle', label:'可设置', value:'歌名 · 曲风 · 人声性别' },
    ].filter(item => item.value);
  }
  const param = name => model.parameters?.find(item => item.name === name);
  const ratios = (param('size')?.values || []).filter(value => /^\d+:\d+$/.test(value));
  const qualities = param('quality')?.values || [];
  const count = param('n');
  return [
    { icon:'ratio', label:'画幅', value:ratios.length ? `${ratios.length} 种画幅` : '' },
    { icon:'layers', label:'清晰度', value:qualities.length ? qualities.map(value => String(value).toUpperCase()).join(' · ') : '' },
    { icon:'grid', label:'张数', value:count ? (count.values?.length ? `每次 ${count.values.join(' 或 ')} 张` : `每次 1–${count.max} 张`) : '' },
    { icon:'image', label:'参考图', value:model.limits?.reference_images ? `最多 ${model.limits.reference_images} 张` : '' },
  ].filter(item => item.value);
}

export function modelModeText(model) {
  if (model.type === 'music') return (model.modes || []).map(mode => mode.label).join(' · ') || '音乐生成';
  if (model.type !== 'video') return '图片生成';
  return (model.modes || []).map(mode => mode.label).join(' · ') || '视频生成';
}

export function lowestPrice(model) {
  const rows = model.pricing || [];
  if (!rows.length) return null;
  const lowest = rows.reduce((min, row) => row.credits < min.credits ? row : min, rows[0]);
  return { credits:lowest.credits, yuan:lowest.yuan, unit:priceUnit(model, lowest), from:rows.some(row => row.credits !== lowest.credits) };
}

// Fills a <select> with options while keeping the current choice.
export function fillSelect(select, allLabel, items) {
  const value = select.value;
  select.innerHTML = `<option value="">${escapeHtml(allLabel)}</option>${items.map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join('')}`;
  select.value = items.some(([id]) => id === value) ? value : '';
}

export async function populateFilters(form) {
  try { fillSelect(form.elements.key, '全部密钥', (await loadKeyList()).map(key => [key.id, key.name])); } catch { /* filters stay usable */ }
  try { fillSelect(form.elements.model, '全部模型', (await loadCatalog()).map(model => [model.id, model.name])); } catch { /* filters stay usable */ }
}
