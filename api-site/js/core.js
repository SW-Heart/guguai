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

// AI lyrics is billed as its own item but is not a model in the catalog.
export const modelName = id => state.catalog?.find(model => model.id === id)?.name || (id === 'suno-lyrics' ? 'AI 写词' : id);
export const typeLabel = type => ({ image:'图片', video:'视频', music:'音乐', lyrics:'写词' })[type] || '视频';
export const taskStatusText = { queued:'排队中', in_progress:'生成中', completed:'已完成', failed:'失败' };

/** Every Midjourney version draws and bills in groups of four images. */
export const isMidjourney = model => /^midjourney(-|$)/.test(model.id);

export function priceUnit(model, row) {
  if (row.unit === 'second') return '秒';
  if (row.unit === 'song' || model.type === 'music') return '首';
  if (model.type === 'video') return '次';
  return isMidjourney(model) ? '组（4 张）' : '张';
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

/** Whole numbers as short ranges: 4…30 → "4–30", [10, 15, 20, 30] → "10、15、20、30". */
export function numberRangesText(values) {
  const sorted = [...new Set(values.map(Number))].filter(Number.isFinite).sort((a, b) => a - b);
  const parts = [];
  for (let index = 0; index < sorted.length;) {
    let last = index;
    while (last + 1 < sorted.length && sorted[last + 1] === sorted[last] + 1) last++;
    parts.push(last - index >= 2 ? `${sorted[index]}–${sorted[last]}` : sorted.slice(index, last + 1).join('、'));
    index = last + 1;
  }
  return parts.join('、');
}

const codes = values => values.map(value => `<code>${escapeHtml(value)}</code>`).join(' ');
const isInteger = value => /^\d+$/.test(String(value));

function valuesText(param, model) {
  if (param.name === 'size' && model.type === 'video') return '见下方 size 对照表';
  if (param.name === 'size' && model.size_table?.length) {
    const words = param.values.filter(value => !/^\d+x\d+$/.test(value) && !model.size_table.some(row => row.aspect_ratio === value));
    return `${codes([...words, ...model.size_table.map(row => row.aspect_ratio)])}<br><span class="muted">或下方尺寸表中的任一尺寸</span>`;
  }
  if (param.values?.length) {
    if (param.values.length > 3 && param.values.every(isInteger)) return `${escapeHtml(numberRangesText(param.values))} 的整数`;
    return codes(param.values);
  }
  if (param.min !== undefined || param.max !== undefined) return `${escapeHtml(param.min ?? '')} – ${escapeHtml(param.max ?? '')}`;
  return '—';
}

const tierLabel = value => /^\d+(\.\d+)?k$/i.test(value) ? value.toUpperCase() : value;

function imageSizeTableHtml(model) {
  const rows = model.size_table || [];
  if (!rows.length) return '';
  const tiers = [...new Set(rows.flatMap(row => Object.keys(row.sizes)))];
  return `<h4>画幅与尺寸</h4><p class="muted">size 传画幅比例时，按 quality 取下表对应列的尺寸；也可以直接传表中的尺寸，此时 quality 可以不传，传了须与尺寸所在列一致。${escapeHtml(model.size_note || '')}</p><div class="table-wrap"><table class="data-table spec-table size-table"><thead><tr><th scope="col">画幅</th>${
    tiers.map(tier => `<th scope="col">quality: <code>${escapeHtml(tier)}</code></th>`).join('')
  }</tr></thead><tbody>${
    rows.map(row => `<tr><td><code>${escapeHtml(row.aspect_ratio)}</code></td>${tiers.map(tier => `<td>${row.sizes[tier] ? `<code>${escapeHtml(row.sizes[tier])}</code>` : '—'}</td>`).join('')}</tr>`).join('')
  }</tbody></table></div>`;
}

function videoSecondsHtml(mode) {
  const byResolution = Object.entries(mode.seconds_by_resolution || {});
  const texts = byResolution.map(([resolution, values]) => [resolution, numberRangesText(values) || '—']);
  const body = texts.length && new Set(texts.map(([, text]) => text)).size > 1
    ? texts.map(([resolution, text]) => `${escapeHtml(resolution)}：${escapeHtml(text)}`).join('<br>')
    : escapeHtml(numberRangesText(mode.seconds));
  return `${body}${mode.default_seconds ? `<br><span class="muted">不传时为 ${escapeHtml(mode.default_seconds)} 秒</span>` : ''}`;
}

function videoSizeTableHtml(model) {
  const sizes = [...new Map(model.modes.flatMap(mode => mode.sizes).map(item => [`${item.aspect_ratio}|${item.resolution}`, item])).values()];
  const ratios = [...new Set(sizes.map(item => item.aspect_ratio))];
  const resolutions = [...new Set(sizes.map(item => item.resolution))];
  const find = (ratio, resolution) => sizes.find(item => item.aspect_ratio === ratio && item.resolution === resolution)?.size;
  return `<h4>size 对照表</h4><p class="muted">size 是画幅和清晰度的组合写法（兼容 OpenAI 格式），模型按对应的画幅和清晰度生成，输出视频的实际像素以生成结果为准。也可以不传 size，改传 aspect_ratio 和 resolution；都不传时优先 16:9、720p。</p><div class="table-wrap"><table class="data-table spec-table size-table"><thead><tr><th scope="col">画幅</th>${
    resolutions.map(resolution => `<th scope="col">${escapeHtml(resolution)}</th>`).join('')
  }</tr></thead><tbody>${
    ratios.map(ratio => `<tr><td><code>${escapeHtml(ratio)}</code></td>${resolutions.map(resolution => { const size = find(ratio, resolution); return `<td>${size ? `<code>${escapeHtml(size)}</code>` : '—'}</td>`; }).join('')}</tr>`).join('')
  }</tbody></table></div>`;
}

function billingText(model, row) {
  if (model.type === 'video') {
    if (row.unit === 'second') {
      const seconds = defaultSeconds(model);
      return `按秒：单价 × seconds${seconds ? `，如 ${seconds} 秒为 ${formatNumber(row.credits * seconds, 4)} 积分` : ''}`;
    }
    return '按次：每个视频固定价格，与时长无关';
  }
  if (model.type === 'music') return '每首歌单独计费，n 首即 n 倍';
  if (isMidjourney(model)) return '每 4 张为一组，n 为 8 时按 2 组计费';
  return '每张单独计费，n 张即 n 倍';
}

export function modelSpecHtml(model) {
  const params = `<div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">参数</th><th scope="col">类型</th><th scope="col">必填</th><th scope="col">默认值</th><th scope="col">可选值</th><th scope="col">说明</th></tr></thead><tbody>${
    model.parameters.map(param => `<tr><td><code>${escapeHtml(param.name)}</code></td><td>${escapeHtml(param.type)}</td><td>${param.required ? '是' : '否'}</td><td>${param.default === undefined ? '—' : `<code>${escapeHtml(param.default)}</code>`}</td><td class="values-cell">${valuesText(param, model)}</td><td>${escapeHtml(param.description)}${param.endpoints ? `<br><span class="muted">仅用于 ${param.endpoints.map(escapeHtml).join('、')}</span>` : ''}</td></tr>`).join('')
  }</tbody></table></div>`;
  const musicModes = model.type === 'music' && model.modes?.length ? `<h4>创作方式</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">写法</th><th scope="col">说明</th></tr></thead><tbody>${
    model.modes.map(mode => `<tr><td><code>${escapeHtml(mode.action ? `action: ${mode.action}` : `mode: ${mode.mode}`)}</code> ${escapeHtml(mode.label)}</td><td>${escapeHtml(mode.description || '')}</td></tr>`).join('')
  }</tbody></table></div>` : '';
  const modes = model.type === 'video' ? `<h4>生成方式</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">mode</th><th scope="col">时长（秒，整数）</th><th scope="col">画幅</th><th scope="col">清晰度</th><th scope="col">参考素材上限</th></tr></thead><tbody>${
    model.modes.map(mode => {
      const refs = mode.mode === 'text' ? '不需要' : [
        ['图片', mode.references.image], ['视频', mode.references.video], ['音频', mode.references.audio],
      ].filter(([, count]) => count > 0).map(([label, count]) => `${label} ${count}`).join(' · ') + `<br><span class="muted">合计最多 ${mode.references.total}，至少 ${mode.references.min}</span>`;
      return `<tr><td><code>${escapeHtml(mode.mode)}</code> ${escapeHtml(mode.label)}</td><td>${videoSecondsHtml(mode)}</td><td>${mode.aspect_ratios.map(escapeHtml).join('、')}</td><td>${mode.resolutions.map(escapeHtml).join('、')}</td><td>${refs}</td></tr>`;
    }).join('')
  }</tbody></table></div>${videoSizeTableHtml(model)}` : '';
  const pricing = model.pricing?.length ? `<h4>价格</h4><div class="table-wrap"><table class="data-table spec-table"><thead><tr><th scope="col">规格</th><th scope="col" class="num">积分</th><th scope="col" class="num">人民币</th><th scope="col">计费方式</th></tr></thead><tbody>${
    model.pricing.map(row => `<tr><td>${escapeHtml(tierLabel(row.quality))}</td><td class="num">${formatNumber(row.credits, 4)} / ${priceUnit(model, row)}</td><td class="num">¥${formatNumber(row.yuan, 4)} / ${priceUnit(model, row)}</td><td>${escapeHtml(billingText(model, row))}</td></tr>`).join('')
  }</tbody></table></div>` : '';
  return `${model.description ? `<p>${escapeHtml(model.description)}</p>` : ''}<p class="muted">接口：${model.endpoints.map(path => `<code>POST ${escapeHtml(path)}</code>`).join(' ')}</p><h4>参数</h4>${params}${imageSizeTableHtml(model)}${modes}${musicModes}${pricing}`;
}

// ---------------------------------------------------------------- model cards

const LOGOS = [[/^(wan|happywan)/, 'qwen-color'], [/^kling/, 'kling-color'], [/^muse/, 'meta-color'], [/^magi/, 'sandai'], [/^(seedream|seedance)/, 'bytedance-color'],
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
