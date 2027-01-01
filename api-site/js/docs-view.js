// API reference pages: grouped navigation, guide pages, the model directory,
// one page per model, and search across all of them.
import { $, $$, defaultSeconds, escapeHtml, formatNumber, loadCatalog, lowestPrice, modelFacts, modelLogoHtml, modelSpecSections, state, typeLabel, valuesText } from './core.js?v=11';
import { codeBlock, mountSampleWidget, sampleWidgetHtml } from './docs.js?v=25';
import { guidePages } from './docs-guides.js?v=15';
import { icon } from './icons.js?v=2';
import { PAGE_META, fullTitle } from './page-meta.js?v=1';

const TYPES = ['image', 'video', 'music'];
const MODELS_PATH = '/docs/models';
const modelPath = model => `${MODELS_PATH}/${model.id}`;
const link = (path, html, attrs = '') => `<a href="${escapeHtml(path)}" data-route="${escapeHtml(path)}"${attrs}>${html}</a>`;

// Section anchors of the former one-page reference, so shared links keep working.
const ANCHOR_PAGES = {
  auth:'auth', request:'auth#request', encoding:'auth#encoding', endpoints:'endpoints', 'models-api':'models-api', images:'images', videos:'videos',
  music:'music', 'music-audio':'music#music-audio', lyrics:'lyrics', references:'references', tasks:'tasks', list:'tasks#list', download:'tasks#download',
  errors:'errors', billing:'billing', limits:'billing#limits', models:'models',
};
/** Where an anchor of the former one-page reference lives now, or '' when it is not one. */
export function legacyDocsPath(hash) {
  if (hash.startsWith('doc-')) return `${MODELS_PATH}/${hash.slice(4)}`;
  return ANCHOR_PAGES[hash] ? `/docs/${ANCHOR_PAGES[hash]}` : '';
}

/** "Seedance 2.6 Flash 特价" → "Seedance", so versions of one model sit together. */
export const modelFamily = model => String(model.name || model.id).replace(/特价/g, '').replace(/[\s-]*[vh]?\d.*$/i, '').replace(/-/g, ' ').trim() || String(model.name || model.id);

export function modelFamilies(models) {
  const families = new Map();
  for (const model of models) {
    const name = modelFamily(model);
    if (!families.has(name)) families.set(name, []);
    families.get(name).push(model);
  }
  // Newest version first; within a version the catalog order stays.
  const version = model => Number(String(model.name).match(/\d+(?:\.\d+)?/)?.[0] || 0);
  return [...families].map(([name, items]) => ({ name, models:items.sort((a, b) => version(b) - version(a)) }));
}

// ---------------------------------------------------------------- directory filters

const has = (model, kind) => (model.modes || []).some(mode => Number(mode.references?.[kind] || 0) > 0);
const FEATURES = [
  { id:'image', label:'参考图', test:model => model.type === 'image' ? Number(model.limits?.reference_images) > 0 : has(model, 'image') },
  { id:'frames', label:'首尾帧', test:model => (model.modes || []).some(mode => mode.mode === 'first_last') },
  { id:'video', label:'参考视频', test:model => has(model, 'video') },
  { id:'audio', label:'参考音频', test:model => has(model, 'audio') || (model.type === 'music' && (model.modes || []).some(mode => mode.action)) },
  { id:'4k', label:'4K', test:model => Boolean(model.upscale) || (model.pricing || []).some(row => /4k/i.test(row.quality)) || (model.modes || []).some(mode => (mode.resolutions || []).some(value => /4k/i.test(value))) },
  { id:'fixed', label:'按次计费', test:model => model.type === 'video' && (model.pricing || []).some(row => row.unit !== 'second') },
];
const ALIASES = [[/^kling/, '可灵 快手'], [/^(wan|happywan)/, '万相 通义 阿里'], [/^seedance/, '即梦 豆包 字节 火山'], [/^seedream/, '即梦 豆包 字节 火山'], [/^midjourney/, 'mj'], [/^gpt-image/, 'openai'], [/^nano-banana/, 'gemini google 谷歌'], [/^minimax/, '海螺'], [/^grok/, 'xai']];
const modelText = model => `${model.name} ${model.id} ${ALIASES.find(([pattern]) => pattern.test(model.id))?.[1] || ''}`.toLowerCase();

export function filterModels(models, { type = 'all', features = [], query = '' } = {}) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(model => (type === 'all' || model.type === type)
    && features.every(id => FEATURES.find(feature => feature.id === id)?.test(model))
    && words.every(word => modelText(model).includes(word)));
}

const directory = { type:'all', features:[], query:'' };

const priceText = model => {
  const price = lowestPrice(model);
  return price ? `<b>${formatNumber(price.credits, 4)}</b> 积分 / ${escapeHtml(price.unit)}${price.from ? ' 起' : ''}` : '—';
};

function directoryRows() {
  const models = filterModels(state.catalog, directory);
  if (!models.length) return `<div class="empty-panel compact"><p>没有符合条件的模型</p><span>减少筛选条件，或换一个名称试试。</span><button class="secondary-button compact" type="button" data-docs-reset>清除筛选</button></div>`;
  const fact = (model, label) => modelFacts(model).find(item => item.label === label)?.value || '—';
  const columns = { image:['清晰度', '张数', '参考图'], video:['时长', '清晰度', '参考素材'], music:['创作方式', '数量', '声音'] };
  return TYPES.map(type => [type, models.filter(model => model.type === type)]).filter(([, items]) => items.length).map(([type, items]) => `
    <section class="directory-group" aria-labelledby="directory-${type}">
      <h2 id="directory-${type}">${typeLabel(type)}模型 <span>${items.length}</span></h2>
      <div class="table-wrap"><table class="data-table directory-table"><thead><tr><th scope="col">模型</th>${columns[type].map(name => `<th scope="col">${name}</th>`).join('')}<th scope="col" class="num">价格</th></tr></thead><tbody>${
        modelFamilies(items).flatMap(family => family.models).map(model => `<tr>
          <td><div class="directory-model">${modelLogoHtml(model)}<div>${link(modelPath(model), escapeHtml(model.name))}<button class="copy-id" type="button" data-copy="${escapeHtml(model.id)}" title="复制模型 ID" aria-label="复制模型 ID ${escapeHtml(model.id)}"><code>${escapeHtml(model.id)}</code>${icon('copy')}</button></div></div></td>
          ${columns[type].map(name => `<td>${escapeHtml(fact(model, name))}</td>`).join('')}<td class="num">${priceText(model)}</td></tr>`).join('')
      }</tbody></table></div>
    </section>`).join('');
}

function renderDirectoryRows() {
  $('#directoryRows').innerHTML = directoryRows();
  $$('[data-docs-type]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.docsType === directory.type)));
  $$('[data-docs-feature]').forEach(button => button.setAttribute('aria-pressed', String(directory.features.includes(button.dataset.docsFeature))));
}

function directoryPage() {
  const count = type => state.catalog.filter(model => type === 'all' || model.type === type).length;
  return { title:'全部模型', html:`
    <header class="docs-head"><h1>全部模型</h1><p>按类型和能力筛选，点模型名称查看参数、价格和调用示例。</p></header>
    <div class="directory-tools">
      <label class="search-field">${icon('search')}<span class="visually-hidden">按名称筛选模型</span><input type="search" id="directoryQuery" placeholder="模型名称或 ID" autocomplete="off" value="${escapeHtml(directory.query)}"></label>
      <div class="segmented" role="group" aria-label="模型类型">${['all', ...TYPES].filter(type => count(type)).map(type => `<button type="button" data-docs-type="${type}">${type === 'all' ? '全部' : typeLabel(type)} ${count(type)}</button>`).join('')}</div>
      <div class="feature-filters" role="group" aria-label="模型能力">${FEATURES.filter(feature => state.catalog.some(feature.test)).map(feature => `<button type="button" data-docs-feature="${feature.id}">${feature.label}</button>`).join('')}</div>
    </div>
    <div id="directoryRows" aria-live="polite"></div>` };
}

// ---------------------------------------------------------------- model page

function paramHtml(param, model) {
  const values = valuesText(param, model);
  return `<div class="param" id="param-${escapeHtml(param.name)}">
    <div class="param-head"><code>${escapeHtml(param.name)}</code><span class="param-type">${escapeHtml(param.type)}</span>${param.required ? '<span class="param-required">必填</span>' : ''}${param.default === undefined ? '' : `<span class="param-default">默认 <code>${escapeHtml(param.default)}</code></span>`}</div>
    <p>${escapeHtml(param.description)}${param.endpoints ? `<span class="muted">仅用于 ${param.endpoints.map(escapeHtml).join('、')}</span>` : ''}</p>
    ${values === '—' ? '' : `<div class="param-values"><span>${param.values?.length ? '可选值' : '范围'}</span><div>${values}</div></div>`}
  </div>`;
}

/** 4K upscaling belongs to the Midjourney versions that offer it, so it is documented on their own pages. */
function upscaleSection(model) {
  if (!model.upscale) return [];
  const params = [
    { name:'image_id', type:'string', required:true, description:'本模型已完成的图片任务 ID，以 img_ 开头。' },
    { name:'index', type:'integer', default:0, description:'要超分第几张，对应查询结果 data 中的 index，从 0 开始。' },
  ];
  return [{ id:'upscale', title:'4K 超分', html:`
    <p>图片生成后，可以选一张放大到 4K 并补充细节，每张 <b>${formatNumber(model.upscale.credits, 4)}</b> 积分（¥${formatNumber(model.upscale.yuan, 4)}）。结果是一张新图片，原图保留。</p>
    <ul class="endpoint-list"><li>${endpointHtml(`POST ${model.upscale.endpoint}`)}</li></ul>
    <h3>哪些图片可以超分</h3>
    <p>查询本模型的图片任务时，<code>data</code> 里每张图片都带有 <code>upscalable</code>，为 <code>true</code> 就可以超分。草稿模式${model.edit ? '和改图得到' : ''}的图片不支持，超分得到的图片也不能再次超分。</p>
    ${codeBlock(`"data": [\n  { "index": 0, "upscalable": true, "url": "https://..." },\n  { "index": 1, "upscalable": true, "url": "https://..." }\n]`)}
    <h3>请求参数</h3>
    <div class="param-list">${params.map(param => paramHtml(param, model)).join('')}</div>
    <p>不需要传 <code>model</code> 和 <code>prompt</code>，画幅与原图一致。完整代码见调用示例中的“4K 超分”。</p>
    <h3>返回与计费</h3>
    <ul>
      <li>提交后立即返回一个新的图片任务，用它的 <code>id</code> 调用 <code>GET /v1/images/{id}</code> 查询，通常 1–2 分钟完成。<code>source</code> 是被超分的那张图片。</li>
      <li>输出尺寸：1:1 为 4096×4096，3:4 为 3712×4928，16:9 为 5824×3264，21:9 为 6720×2880。文件通常为 20–40 MB 的 PNG。</li>
      <li>每次超分一张。要超分多张，用不同的 <code>index</code> 分别提交，可以同时进行。</li>
      <li>同一张图片再次提交会返回已有的任务，不会重复扣费；上次失败或结果已删除时，会重新超分并计费。</li>
      <li>请在图片生成后尽快超分，放置太久可能无法处理。超分失败会自动退回积分。</li>
    </ul>
    <h3>常见错误</h3>
    <div class="table-wrap"><table class="data-table code-table"><thead><tr><th scope="col">错误码</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>upscale_not_supported</code></td><td>400，这张图片不能超分，请选择 <code>upscalable</code> 为 <code>true</code> 的图片</td></tr>
      <tr><td><code>task_not_completed</code></td><td>409，图片还在生成中，完成后再提交</td></tr>
      <tr><td><code>UPSCALE_SOURCE_EXPIRED</code></td><td>任务失败，图片已无法超分，请重新生成图片</td></tr>
      <tr><td><code>UPSCALE_FAILED</code></td><td>任务失败，可以直接重新提交</td></tr>
    </tbody></table></div>` }];
}

/** Variations and panning start from a finished picture, so they are documented with the versions that offer them. */
function editSection(model) {
  if (!model.edit) return [];
  const [standard, large] = model.edit.pricing;
  const maskSection = !model.edit.mask ? [] : [{ id:'mask', title:'局部重画', html:`
    <p>只重画图片中标出的区域，例如只换衣服、手或鞋，其余部分基本保持不变，对应 Midjourney 官网的 Select。</p>
    <ul class="endpoint-list"><li>${endpointHtml(`POST ${model.edit.endpoint}`)}</li></ul>
    <h3>怎么传</h3>
    <ul>
      <li><code>image</code>：1 张原图，可以是任意图片，不限于本平台生成的。</li>
      <li><code>mask</code>：遮罩图，宽高比例需与原图一致。要重画的区域设为<b>透明</b>；也可以用没有透明区域的黑白图，把要重画的区域涂成<b>白色</b>。</li>
      <li><code>prompt</code>：描述该区域要画的内容，例如“红色长裙”。遮罩要盖住原来的内容，并留出一点余量，边缘会更自然。动漫图片建议使用 <code>midjourney-niji-8</code>。</li>
      <li>不需要传 <code>edit</code> 和 <code>size</code>，画幅与原图一致。支持的画幅：${model.edit.mask.sizes.map(size => `<code>${escapeHtml(size)}</code>`).join('、')}，其他画幅请先裁剪。</li>
      <li>可以同时使用 <code>style_reference</code>、<code>stylize</code>、<code>seed</code>、<code>negative_prompt</code>、<code>raw</code> 等参数；不能使用 <code>tile</code>、<code>draft</code> 和 <code>resolution: "2k"</code>。</li>
      <li>图片和遮罩每张需小于 20 MB、不超过 2000 万像素。</li>${model.edit.model !== model.id ? `
      <li>和改图一样，局部重画由 <code>${escapeHtml(model.edit.model)}</code> 完成，返回的 <code>model</code> 仍是 <code>${escapeHtml(model.id)}</code>。</li>` : ''}
    </ul>
    <h3>返回与计费</h3>
    <ul>
      <li>每组返回 4 张标准清晰度的新图片，${formatNumber(standard.credits, 4)} 积分，与标准清晰度的改图同价。失败会自动退回积分。原图清晰度更高时，结果也是标准清晰度。</li>
      <li>通常需要 1–5 分钟。得到的图片暂不支持${model.upscale ? ' 4K 超分、' : ''}变体和平移，可以作为 <code>image</code> 继续局部重画。</li>
      <li>遮罩无效时（没有标出区域、覆盖整张图、比例不一致），请求会直接返回 400，不扣积分。</li>
    </ul>` }];
  return [{ id:'edit', title:'改图', html:`
    <p>用 1–${model.edit.images} 张角色图固定人物，按描述更换衣服、动作和场景，对应 Midjourney 的 <code>--edit</code>。</p>
    <ul class="endpoint-list"><li>${endpointHtml(`POST ${model.edit.endpoint}`)}</li></ul>
    <ul>
      <li>把角色图放在 <code>image</code>，并设置 <code>edit</code> 为 <code>true</code>。不设置时，<code>image</code> 只作为普通参考图，不保证人物一致。</li>
      ${model.edit.model !== model.id ? `<li>Midjourney 的改图不支持 ${escapeHtml(model.name.replace('Midjourney ', ''))}，此模型的改图请求会自动使用 <code>${escapeHtml(model.edit.model)}</code> 生成并按它的改图价格计费，返回的 <code>model</code> 仍是您传入的 <code>${escapeHtml(model.id)}</code>。</li>` : ''}
      <li><code>prompt</code> 写新画面的内容，例如“图中的女孩穿着黄色雨衣，在雨中奔跑”。两张角色图可以让两个人物出现在同一画面。</li>
      <li>也可以在描述里写 <code>--edit 图片链接</code>，效果和计费相同。</li>
      <li>可以同时使用 <code>style_reference</code>、<code>resolution</code>、<code>stylize</code>、<code>seed</code>、<code>negative_prompt</code> 等参数；不能使用 <code>tile</code> 和 <code>draft</code>，<code>image_weight</code> 不生效。</li>
    </ul>
    <h3>返回与计费</h3>
    <ul>
      <li>改图会重新绘制整张画面，每组返回 4 张新图片，原图保留。</li>
      <li>每组 4 张：标准清晰度 ${formatNumber(standard.credits, 4)} 积分${large ? `，2K 高清 ${formatNumber(large.credits, 4)} 积分` : ''}。失败会自动退回积分。</li>
      <li>得到的图片暂不支持${model.upscale ? ' 4K 超分、' : ''}变体和平移，需要更大的尺寸时请直接使用 <code>resolution: "2k"</code>。</li>
      <li>描述最多 1024 个字符，不含图片链接和参数。</li>
    </ul>` }, ...maskSection];
}

function followUpSection(model) {
  if (!model.vary || !model.pan) return [];
  const picture = [
    { name:'image_id', type:'string', required:true, description:'本模型已完成的图片任务 ID，以 img_ 开头。' },
    { name:'index', type:'integer', default:0, description:'选第几张，对应查询结果 data 中的 index，从 0 开始。' },
  ];
  const direction = { name:'direction', type:'string', required:true, values:model.pan.directions, description:'向哪一边补出画面：left 向左、right 向右、up 向上、down 向下。', endpoints:[model.pan.endpoint] };
  return [{ id:'vary-pan', title:'变体与平移', html:`
    <p>图片生成后，可以选一张继续制作。每次得到 4 张新图片，原图保留。</p>
    <ul class="endpoint-list"><li>${endpointHtml(`POST ${model.vary.endpoint}`)}</li><li>${endpointHtml(`POST ${model.pan.endpoint}`)}</li></ul>
    <ul>
      <li><b>变体</b>：人物和整体构图基本不变，细节有较明显的变化，对应 Midjourney 的 Vary (Strong)。清晰度与原图相同。</li>
      <li><b>平移</b>：朝一个方向补出更多画面，例如把半身像往下补，对应 Midjourney 的 Pan。所选方向的边长变为原来的 1.5 倍，例如 3:4 向下平移得到 1:2。结果是标准清晰度，原图为 2k 时也是如此。</li>
    </ul>
    <h3>哪些图片可以使用</h3>
    <p>查询图片任务时，<code>data</code> 里 <code>variable</code> 为 <code>true</code> 的图片都可以。草稿模式、4K 超分${model.edit ? '和改图' : ''}得到的图片不支持。变体和平移得到的图片可以继续做变体、平移${model.upscale ? '或 4K 超分' : ''}。${model.pan ? '个别图片只能做变体，平移时会返回 <code>action_not_supported</code>，不扣积分。' : ''}</p>
    <h3>请求参数</h3>
    <div class="param-list">${[...picture, direction].map(param => paramHtml(param, model)).join('')}</div>
    <p>不需要传 <code>model</code> 和 <code>prompt</code>。这两个接口不能修改描述，也不能指定换衣服或换动作${model.edit ? '，这类需求请使用<a href="#edit">改图</a>' : ''}。完整代码见调用示例中的“变体”和“平移”。</p>
    <h3>返回与计费</h3>
    <ul>
      <li>提交后立即返回一个新的图片任务，用它的 <code>id</code> 调用 <code>GET /v1/images/{id}</code> 查询，通常 1–2 分钟完成。<code>action</code> 是所做的操作，<code>source</code> 是所选的图片。</li>
      <li>变体与用相同清晰度生成一组图片同价；平移按标准清晰度的价格计费。</li>
      <li>同一张图片可以多次提交，每次都会得到新的一组并计费。需要安全重试时，请使用 <code>Idempotency-Key</code>。</li>
      <li>请在图片生成后尽快使用，放置太久可能无法处理。失败会自动退回积分。</li>
    </ul>
    <h3>常见错误</h3>
    <div class="table-wrap"><table class="data-table code-table"><thead><tr><th scope="col">错误码</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>action_not_supported</code></td><td>400，这张图片不能使用，请选择 <code>variable</code> 为 <code>true</code> 的图片</td></tr>
      <tr><td><code>task_not_completed</code></td><td>409，图片还在生成中，完成后再提交</td></tr>
      <tr><td><code>ACTION_SOURCE_EXPIRED</code></td><td>任务失败，图片已无法继续修改，请重新生成图片</td></tr>
      <tr><td><code>ACTION_FAILED</code></td><td>任务失败，可以直接重新提交</td></tr>
    </tbody></table></div>` }];
}

function modelPage(model) {
  const params = [{ name:'model', type:'string', required:true, description:`固定填写 ${model.id}。` }, ...model.parameters];
  const sections = [{ id:'params', title:'参数', html:`<div class="param-list">${params.map(param => paramHtml(param, model)).join('')}</div>` }, ...modelSpecSections(model), ...editSection(model), ...upscaleSection(model), ...followUpSection(model)];
  const siblings = modelFamilies(state.catalog.filter(item => item.type === model.type)).find(family => family.models.includes(model));
  const guide = { image:['/docs/images', '图片生成接口'], video:['/docs/videos', '视频生成接口'], music:['/docs/music', '音乐生成接口'] }[model.type];
  const seconds = model.type === 'video' && model.pricing?.some(row => row.unit === 'second') ? defaultSeconds(model) : 0;
  const price = lowestPrice(model);
  return { title:model.name, wide:true, samples:[['doc-model', model]], html:`
    <nav class="crumbs" aria-label="当前位置">${link(MODELS_PATH, '全部模型')}<span aria-hidden="true">/</span>${link(`${MODELS_PATH}#${model.type}`, `${typeLabel(model.type)}模型`)}</nav>
    <header class="model-head">
      ${modelLogoHtml(model)}
      <div class="model-head-text"><h1>${escapeHtml(model.name)}</h1><button class="copy-id" type="button" data-copy="${escapeHtml(model.id)}" title="复制模型 ID" aria-label="复制模型 ID ${escapeHtml(model.id)}"><code>${escapeHtml(model.id)}</code>${icon('copy')}</button></div>
      <div class="model-head-price"><span>${priceText(model)}</span>${seconds && price ? `<small>${seconds} 秒约 ${formatNumber(price.credits * seconds, 2)} 积分起</small>` : `<small>${price ? `约 ¥${formatNumber(price.yuan, 4)} / ${escapeHtml(price.unit)}` : ''}</small>`}</div>
    </header>
    ${model.description ? `<p class="model-lead">${escapeHtml(model.description)}</p>` : ''}
    ${siblings?.models.length > 1 ? `<nav class="version-switch" aria-label="${escapeHtml(siblings.name)} 的其他版本">${siblings.models.map(item => link(modelPath(item), escapeHtml(item.name.replace(new RegExp(`^${siblings.name.replace(/ /g, '[ -]')}[ -]*`, 'i'), '') || '标准'), item === model ? ' aria-current="page"' : '')).join('')}</nav>` : ''}
    <div class="model-layout">
      <div class="model-spec">
        <ul class="endpoint-list">${model.endpoints.map(path => `<li>${endpointHtml(`POST ${path}`)}</li>`).join('')}<li>${link(guide[0], guide[1])}</li></ul>
        <nav class="section-tabs" aria-label="本页内容" data-docs-outline>${sections.map(section => `<a href="#${section.id}">${section.title}</a>`).join('')}</nav>
        ${sections.map(section => `<section class="spec-section" id="${section.id}"><h2>${section.title}</h2>${section.html}</section>`).join('')}
      </div>
      <aside class="model-code" aria-label="调用示例"><h2>调用示例</h2>${sampleWidgetHtml('doc-model', model, { response:true })}</aside>
    </div>` };
}

// ---------------------------------------------------------------- guides

const endpointHtml = text => {
  const [method, path] = text.split(' ');
  return `<code class="endpoint"><b class="verb verb-${method.toLowerCase()}">${method}</b>${escapeHtml(path)}</code>`;
};

/** Points the in-text links at the new pages and marks up "GET /v1/…" as an endpoint. */
export function guideHtml(html) {
  return html
    .replace(/href="#([\w-]+)"/g, (match, hash) => { const path = legacyDocsPath(hash); return path ? `href="${path}" data-route="${path}"` : match; })
    .replace(/<code>(GET|POST|DELETE) ([^<]+)<\/code>/g, (_, method, path) => `<code class="endpoint"><b class="verb verb-${method.toLowerCase()}">${method}</b>${path}</code>`);
}

function guidePage(page, pages) {
  const index = pages.indexOf(page);
  const near = [[pages[index - 1], '上一篇'], [pages[index + 1], '下一篇']];
  return { title:page.title, samples:page.samples, outline:true, html:`
    <div class="guide-body">
      <header class="docs-head"><h1>${page.title}</h1><p>${page.summary}</p></header>
      ${page.endpoints.length ? `<ul class="endpoint-list">${page.endpoints.map(text => `<li>${endpointHtml(text)}</li>`).join('')}</ul>` : ''}
      ${guideHtml(page.html)}
      <nav class="docs-pager" aria-label="继续阅读">${near.map(([item, label]) => item ? link(`/docs/${item.id}`, `<small>${label}</small><b>${item.title}</b>`) : '<span></span>').join('')}</nav>
    </div>` };
}

function homePage(pages) {
  const image = state.catalog.find(model => model.id === 'gpt-image-2') || state.catalog.find(model => model.type === 'image') || state.catalog[0];
  const card = (path, name, title, text) => link(path, `${icon(name)}<b>${title}</b><span>${text}</span>`);
  const page = id => pages.some(item => item.id === id);
  return { title:'接口文档', samples:image ? [['doc-home', image]] : [], html:`
    <header class="docs-head"><h1>接口文档</h1><p>兼容 OpenAI 的接口，用官方 SDK 换一个接口地址就能调用图片、视频和音乐模型。</p></header>
    <div class="docs-start">
      <ol class="start-steps">
        <li><b>创建密钥</b><p>在 ${link('/keys', 'API 密钥')} 页面创建，只在服务端使用。</p></li>
        <li><b>设置接口地址</b><div class="endpoint-row"><code>${escapeHtml(state.baseUrl)}</code><button class="icon-button" type="button" data-copy="${escapeHtml(state.baseUrl)}" aria-label="复制接口地址">${icon('copy')}</button></div></li>
        <li><b>创建任务，再查询结果</b><p>创建请求会立即返回任务 ID，用它查询，完成后拿到下载链接。</p></li>
      </ol>
      ${image ? sampleWidgetHtml('doc-home', image) : ''}
    </div>
    <h2>按模型查</h2>
    <div class="type-cards">${TYPES.map(type => [type, state.catalog.filter(model => model.type === type)]).filter(([, items]) => items.length).map(([type, items]) => `<section><h3>${link(`${MODELS_PATH}#${type}`, `${icon(type)}${typeLabel(type)}模型 <span>${items.length}</span>`)}</h3><ul>${modelFamilies(items).map(family => `<li>${link(modelPath(family.models[0]), `${modelLogoHtml(family.models[0])}${escapeHtml(family.name)}${family.models.length > 1 ? `<small>${family.models.length} 个版本</small>` : ''}`)}</li>`).join('')}</ul></section>`).join('')}</div>
    <h2>按任务查</h2>
    <div class="topic-cards">
      ${card('/docs/images', 'image', '生成图片', '文字出图、参考图编辑')}
      ${card('/docs/videos', 'video', '生成视频', '文生视频、参考素材、首尾帧')}
      ${page('music') ? card('/docs/music', 'music', '生成音乐', '写歌、翻唱、续写') : ''}
      ${card('/docs/references', 'layers', '使用参考素材', '链接、本地文件和大小限制')}
      ${card('/docs/tasks', 'tasks', '查询和下载', '任务状态、字段、结果保存')}
      ${card('/docs/errors', 'alert', '处理错误', '状态码、错误码和重试')}
    </div>` };
}

// ---------------------------------------------------------------- navigation

let builtFor = null;
/** The docs menu for the current catalog. */
export function docsNavHtml(pages = guidePages(state.catalog)) {
    const guideGroup = group => `<div class="docs-nav-group"><b>${group}</b>${group === '入门' ? link('/docs', '快速开始') : ''}${pages.filter(page => page.group === group).map(page => link(`/docs/${page.id}`, page.title)).join('')}</div>`;
    const [start, ...others] = [...new Set(pages.map(page => page.group))];
    return `${guideGroup(start)}
      <div class="docs-nav-group is-directory"><b>模型</b>${link(MODELS_PATH, `全部模型<span>${state.catalog.length}</span>`)}</div>
      ${TYPES.map(type => [type, state.catalog.filter(model => model.type === type)]).filter(([, items]) => items.length).map(([type, items]) => `<div class="docs-nav-group is-models"><b>${typeLabel(type)}</b>${modelFamilies(items).map(family => family.models.length === 1
        ? link(modelPath(family.models[0]), `${modelLogoHtml(family.models[0])}${escapeHtml(family.models[0].name)}`)
        : `<details><summary>${modelLogoHtml(family.models[0])}${escapeHtml(family.name)}<span>${family.models.length}</span>${icon('chevronDown')}</summary>${family.models.map(model => link(modelPath(model), escapeHtml(model.name))).join('')}</details>`).join('')}</div>`).join('')}
      ${others.map(guideGroup).join('')}`;
}

function renderNav(pages) {
  const nav = $('#docsNav');
  if (builtFor !== state.catalog) {
    builtFor = state.catalog;
    searchIndex = null;
    nav.innerHTML = docsNavHtml(pages);
  }
  const path = location.pathname.replace(/(.)\/+$/, '$1');
  $$('a', nav).forEach(item => {
    const active = item.dataset.route === path;
    item.classList.toggle('is-active', active);
    if (!active) { item.removeAttribute('aria-current'); return; }
    item.setAttribute('aria-current', 'page');
    const group = item.closest('details');
    if (group) group.open = true;
    const side = item.closest('.docs-side'), box = item.getBoundingClientRect(), frame = side.getBoundingClientRect();
    if (box.top < frame.top + 60 || box.bottom > frame.bottom) side.scrollTop += box.top - frame.top - frame.height / 2;
  });
}

function markOutline() {
  const links = $$('[data-docs-outline] a');
  if (!links.length || !$('#docsPage')?.offsetParent) return;
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  let current = links[0];
  for (const item of links) if ((document.getElementById(item.hash.slice(1))?.getBoundingClientRect().top ?? Infinity) < 180) current = item;
  if (atEnd && window.scrollY > 0) current = links.at(-1);
  links.forEach(item => { if (item === current) item.setAttribute('aria-current', 'location'); else item.removeAttribute('aria-current'); });
}

// ---------------------------------------------------------------- render

const MODEL_ALIASES = [[/^kling/, '可灵'], [/^wan/, '万相']];
function modelMeta(model) {
  const price = lowestPrice(model);
  const alias = MODEL_ALIASES.find(([pattern]) => pattern.test(model.id))?.[1];
  return {
    metaTitle:`${model.name} API 价格与调用文档`,
    description:`${model.name}${alias ? `（${alias}）` : ' '}${typeLabel(model.type)}生成 API${model.description ? `：${model.description}` : ''}。${price ? `${formatNumber(price.credits, 4)} 积分 / ${price.unit}${price.from ? '起' : ''}，约 ¥${formatNumber(price.yuan, 4)}。` : ''}兼容 OpenAI 的接口，附参数说明和 Python、Node.js、cURL 示例。`,
  };
}

/** The page at a docs address: its HTML plus the title and description search engines show. */
function buildPage(path) {
  const pages = guidePages(state.catalog);
  let id = '';
  try { id = decodeURIComponent(path.slice('/docs/'.length)); } catch { /* a broken address has no page */ }
  if (path === '/docs') return { ...homePage(pages), metaTitle:PAGE_META[path].title, description:PAGE_META[path].description };
  if (path === MODELS_PATH) return { ...directoryPage(), metaTitle:PAGE_META[path].title, description:PAGE_META[path].description };
  const model = id.startsWith('models/') && state.catalog.find(item => item.id === id.slice('models/'.length));
  if (model) return { ...modelPage(model), ...modelMeta(model) };
  const guide = pages.find(page => page.id === id);
  if (guide) return { ...guidePage(guide, pages), metaTitle:`${guide.title} · 接口文档`, description:`GuGu AI 开放平台接口文档：${guide.summary}` };
  return { missing:true, title:'页面不存在', metaTitle:'页面不存在', html:`<div class="empty-panel"><p>没有找到这篇文档</p><span>模型可能已更新，可以在全部模型里查找。</span>${link(MODELS_PATH, '查看全部模型', ' class="secondary-button compact"')}</div>` };
}
const pageClass = page => `docs-page${page.outline ? ' has-outline' : ''}${page.wide ? ' is-wide' : ''}`;

/** A docs page for the server, drawn from the given catalog. */
export function docsPageFor(path, { catalog, baseUrl }) {
  Object.assign(state, { catalog, baseUrl });
  const page = buildPage(path);
  const html = path === MODELS_PATH ? page.html.replace('aria-live="polite"></div>', () => `aria-live="polite">${directoryRows()}</div>`) : page.html;
  return { ...page, html, className:pageClass(page) };
}

/** Every docs address that can be found through search. */
export function publicDocPaths({ catalog, baseUrl }) {
  Object.assign(state, { catalog, baseUrl });
  return ['/docs', MODELS_PATH, ...guidePages(catalog).map(page => `/docs/${page.id}`), ...catalog.map(modelPath)];
}

let latest = 0;
let shown = null;
export async function renderDocs(path, { redirect = () => {} } = {}) {
  const turn = ++latest;
  const body = $('#docsPage');
  const hash = decodeURIComponent(location.hash.slice(1));
  if (path === '/docs' && hash && legacyDocsPath(hash)) { redirect(legacyDocsPath(hash)); return; }
  try { await loadCatalog(); }
  catch (error) { if (turn > 1 || body.querySelector('.empty-state')) body.innerHTML = `<div class="empty-panel"><p>文档读取失败</p><span>${escapeHtml(error.message)}</span></div>`; return; }
  if (turn !== latest) return;
  // Moving between sections of the open page only scrolls; the chosen code samples stay.
  if (shown?.path === path && shown.catalog === state.catalog && path !== MODELS_PATH) {
    document.title = shown.title;
    if (hash) document.getElementById(hash)?.scrollIntoView();
    markOutline();
    return;
  }
  shown = { path, catalog:state.catalog };
  const pages = guidePages(state.catalog);
  if (path === MODELS_PATH && TYPES.includes(hash)) Object.assign(directory, { type:hash, features:[], query:'' });
  const page = buildPage(path);
  body.className = pageClass(page);
  body.innerHTML = page.html;
  document.title = shown.title = fullTitle(page.metaTitle);
  for (const [name, item] of page.samples || []) if (item) mountSampleWidget(name, item);
  if (path === MODELS_PATH) renderDirectoryRows();
  if (page.outline) {
    const heads = $$('h2[id], h3[id]', body);
    if (heads.length > 1) body.insertAdjacentHTML('beforeend', `<aside class="docs-outline" data-docs-outline><b>本页内容</b>${heads.map(head => `<a href="#${head.id}"${head.tagName === 'H3' ? ' class="is-sub"' : ''}>${escapeHtml(head.textContent)}</a>`).join('')}</aside>`);
  }
  renderNav(pages);
  const target = hash && path !== MODELS_PATH ? document.getElementById(hash) : null;
  if (target) target.scrollIntoView();
  markOutline();
}

// ---------------------------------------------------------------- search

let searchIndex = null;
/** Models first, then guide pages, their headings, and every parameter, endpoint or code listed in a table. */
export function buildSearchIndex(catalog, pages, parse = html => new DOMParser().parseFromString(html, 'text/html')) {
  const index = catalog.map(model => ({ group:'模型', title:model.name, note:model.id, path:modelPath(model), text:modelText(model), logo:model }));
  for (const model of catalog) if (model.upscale) index.push({ group:'文档', title:'4K 超分', note:model.name, path:`${modelPath(model)}#upscale`, text:`4k 超分 放大 高清 upscale upscalable ${model.upscale.endpoint} image_id upscale_not_supported upscale_source_expired upscale_failed ${modelText(model)}` });
  for (const model of catalog) if (model.vary) index.push({ group:'文档', title:'变体与平移', note:model.name, path:`${modelPath(model)}#vary-pan`, text:`变体 平移 扩展 补全 vary pan variable direction ${model.vary.endpoint} ${model.pan.endpoint} image_id action_not_supported action_source_expired action_failed ${modelText(model)}` });
  for (const page of pages) {
    const path = `/docs/${page.id}`;
    let entry = { group:'文档', title:page.title, note:page.summary, path, text:`${page.title} ${page.summary}`.toLowerCase() };
    index.push(entry);
    let heading = null;
    for (const node of parse(guideHtml(page.html)).querySelectorAll('h2[id], h3[id], p, li, tbody tr')) {
      // Body text counts toward the section it belongs to.
      if (node.tagName === 'P' || node.tagName === 'LI') { entry.text += ` ${node.textContent.toLowerCase()}`; continue; }
      if (node.tagName !== 'TR') {
        heading = node;
        if (node.textContent !== page.title) index.push(entry = { group:'文档', title:node.textContent, note:page.title, path:`${path}#${node.id}`, text:`${node.textContent} ${page.title}`.toLowerCase() });
        continue;
      }
      const cells = [...node.children];
      const at = cells.findIndex(cell => cell.querySelector('code'));
      if (at < 0 || at > 1) continue;
      const name = [...cells[at].querySelectorAll('code')].map(code => code.textContent.replace(/^(GET|POST|DELETE)(?=\/)/, '$1 ')).join(' · ');
      const note = cells.at(-1).textContent.trim();
      index.push({ group:'参数与代码', title:name, note:`${page.title} · ${note}`, path:heading ? `${path}#${heading.id}` : path, text:`${name} ${note}`.toLowerCase(), code:true });
    }
  }
  return index;
}

export function searchDocs(index, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return index.filter(item => item.group === '文档' && !item.path.includes('#'));
  const score = item => {
    const title = `${item.title} ${item.group === '模型' ? item.note : ''}`.toLowerCase();
    return (title.startsWith(words[0]) ? 0 : words.every(word => title.includes(word)) ? 1 : 2);
  };
  const found = index.filter(item => words.every(word => item.text.includes(word))).map((item, order) => ({ item, order, rank:score(item) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order).map(entry => entry.item);
  return ['模型', '文档', '参数与代码'].flatMap(group => found.filter(item => item.group === group).slice(0, group === '模型' ? 8 : 6));
}

let results = [], selected = 0;
function renderResults() {
  const box = $('#docsResults');
  if (!results.length) { box.innerHTML = '<p class="palette-empty">没有找到相关内容，换个关键词试试。</p>'; return; }
  let group = '';
  box.innerHTML = results.map((item, index) => {
    const head = item.group === group ? '' : `<b class="palette-group">${group = item.group}</b>`;
    return `${head}<a class="palette-item" id="palette-${index}" role="option" aria-selected="${index === selected}" href="${escapeHtml(item.path)}" data-palette="${index}">${item.logo ? modelLogoHtml(item.logo) : ''}<span class="${item.code ? 'is-code' : ''}">${escapeHtml(item.title)}</span><small>${escapeHtml(item.note)}</small></a>`;
  }).join('');
  $('#docsQuery').setAttribute('aria-activedescendant', `palette-${selected}`);
  $(`#palette-${selected}`)?.scrollIntoView({ block:'nearest' });
}

function runSearch() {
  searchIndex ||= buildSearchIndex(state.catalog, guidePages(state.catalog));
  results = searchDocs(searchIndex, $('#docsQuery').value);
  selected = 0;
  renderResults();
}

export async function openDocsSearch() {
  const palette = $('#docsPalette');
  if (palette.open) return;
  try { await loadCatalog(); } catch { return; }
  $('#docsQuery').value = '';
  palette.showModal();
  runSearch();
}

export function initDocs({ navigate }) {
  if (/mac|iphone|ipad/i.test(navigator.platform || '')) $('#docsSearchKey').textContent = '⌘ K';
  const open = index => { const item = results[index]; if (item) { $('#docsPalette').close(); navigate(item.path); } };
  $('#docsQuery').addEventListener('input', runSearch);
  $('#docsQuery').addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!results.length) return;
      selected = (selected + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length;
      renderResults();
    }
    if (event.key === 'Enter') { event.preventDefault(); open(selected); }
  });
  $('#docsResults').addEventListener('click', event => {
    const item = event.target.closest('[data-palette]');
    if (!item || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    open(Number(item.dataset.palette));
  });
  document.addEventListener('keydown', event => {
    if (!$('#appShell').classList.contains('is-docs') || $('#appShell').hidden) return;
    const typing = event.target.closest?.('input, textarea, select, [contenteditable]');
    if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') || (event.key === '/' && !typing)) {
      event.preventDefault();
      openDocsSearch();
    }
  });
  $('#docsPage').addEventListener('click', event => {
    const type = event.target.closest('[data-docs-type]'), feature = event.target.closest('[data-docs-feature]');
    if (type) directory.type = type.dataset.docsType;
    else if (feature) {
      const id = feature.dataset.docsFeature;
      directory.features = directory.features.includes(id) ? directory.features.filter(item => item !== id) : [...directory.features, id];
    } else if (event.target.closest('[data-docs-reset]')) {
      Object.assign(directory, { type:'all', features:[], query:'' });
      $('#directoryQuery').value = '';
    } else return;
    renderDirectoryRows();
  });
  $('#docsPage').addEventListener('input', event => {
    if (event.target.id !== 'directoryQuery') return;
    directory.query = event.target.value;
    renderDirectoryRows();
  });
  let queued = false;
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; markOutline(); });
  }, { passive:true });
}
