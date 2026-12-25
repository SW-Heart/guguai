// Task records and usage statistics.
import { $, $$, api, escapeHtml, formatNumber, formatTime, loadCatalog, modelLogoHtml, modelName, populateFilters, taskStatusText, toast, typeLabel } from './core.js?v=10';
import { icon } from './icons.js?v=2';

// ---------------------------------------------------------------- charts

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART_HEIGHT = 280;
const PAD = { top:20, right:8, bottom:32, left:48 };

function niceMax(value) {
  if (!(value > 0)) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(candidate => candidate * 4 >= value);
  return step * 4;
}

// A column with a rounded top and a square foot on the axis.
function columnPath(x, y, width, height, radius) {
  if (height <= 0) return '';
  const r = Math.min(radius, width / 2, height);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/**
 * Daily columns (stacked when there are several series). Days without
 * activity keep a short grey stub so the timeline reads as continuous.
 * @param {HTMLElement} host
 * @param {{ rows:Array<object>, series:Array<{ key:string, label:string, color:string }>, format:(v:number, axis?:boolean)=>string }} spec
 */
function columnChart(host, { rows, series, format }) {
  host.innerHTML = '';
  const width = Math.max(320, host.clientWidth || 900);
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = CHART_HEIGHT - PAD.top - PAD.bottom;
  const total = row => series.reduce((sum, item) => sum + Number(row[item.key] || 0), 0);
  const max = niceMax(Math.max(0, ...rows.map(total)));
  const slot = plotWidth / rows.length;
  const columnWidth = Math.max(4, Math.min(22, slot * .58));
  const y = value => PAD.top + plotHeight - (value / max) * plotHeight;
  let markup = '';
  for (let tick = 1; tick <= 4; tick++) {
    const value = (max / 4) * tick;
    markup += `<line class="chart-grid" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(value)}" y2="${y(value)}"/>`;
    markup += `<text class="chart-tick" x="${PAD.left - 12}" y="${y(value) + 4}" text-anchor="end">${escapeHtml(format(value, true))}</text>`;
  }
  markup += `<text class="chart-tick" x="${PAD.left - 12}" y="${y(0) + 4}" text-anchor="end">0</text>`;
  const labelEvery = Math.ceil(rows.length / Math.max(2, Math.floor(plotWidth / 80)));
  rows.forEach((row, index) => {
    const center = PAD.left + slot * index + slot / 2;
    markup += `<rect class="chart-hover" data-index="${index}" x="${PAD.left + slot * index + 1}" y="${PAD.top}" width="${slot - 2}" height="${plotHeight}" rx="6"/>`;
    const x = center - columnWidth / 2;
    if (total(row) <= 0) {
      markup += `<rect class="chart-stub" x="${x}" y="${y(0) - 3}" width="${columnWidth}" height="3" rx="1.5"/>`;
    } else {
      let base = 0;
      const visible = series.filter(item => Number(row[item.key]) > 0);
      visible.forEach((item, position) => {
        const value = Number(row[item.key]);
        const top = y(base + value);
        const gap = position > 0 ? 2 : 0;
        const height = Math.max(2, y(base) - top - gap);
        markup += `<path class="chart-column" d="${columnPath(x, y(base) - gap - height, columnWidth, height, position === visible.length - 1 ? 5 : 0)}" fill="${item.color}"/>`;
        base += value;
      });
    }
    if (index % labelEvery === 0 || index === rows.length - 1) {
      const label = index === rows.length - 1 ? '今天' : row.date.slice(5).replace('-', '/');
      markup += `<text class="chart-tick" x="${center}" y="${CHART_HEIGHT - 8}" text-anchor="middle">${escapeHtml(label)}</text>`;
    }
  });
  markup += `<line class="chart-base" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(0)}" y2="${y(0)}"/>`;
  rows.forEach((_, index) => { markup += `<rect class="chart-hit" data-index="${index}" x="${PAD.left + slot * index}" y="0" width="${slot}" height="${CHART_HEIGHT}"/>`; });
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${CHART_HEIGHT}`);
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  host.append(svg);
  host.classList.toggle('is-empty', !rows.some(row => total(row) > 0));
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.append(tip);
  const hovers = [...svg.querySelectorAll('.chart-hover')];
  const show = target => {
    const index = Number(target.dataset.index);
    const row = rows[index];
    hovers.forEach(item => item.classList.toggle('is-active', Number(item.dataset.index) === index));
    const lines = series.map(item => `<span><i style="background:${item.color}"></i>${escapeHtml(item.label)}<em>${escapeHtml(format(Number(row[item.key] || 0)))}</em></span>`).join('');
    tip.innerHTML = `<b>${escapeHtml(row.date)}</b>${lines}`;
    tip.hidden = false;
    const scale = host.clientWidth / width;
    const center = (PAD.left + slot * index + slot / 2) * scale;
    const left = center + 14 + tip.offsetWidth > host.clientWidth ? center - 14 - tip.offsetWidth : center + 14;
    tip.style.left = `${Math.max(0, left)}px`;
  };
  const hide = () => { tip.hidden = true; hovers.forEach(item => item.classList.remove('is-active')); };
  svg.addEventListener('pointermove', event => { if (event.target.classList.contains('chart-hit')) show(event.target); });
  svg.addEventListener('pointerleave', hide);
}

// ---------------------------------------------------------------- usage

const CHART_COLORS = { brand:'#5655da', failed:'#c2412d' };
const usageState = { days:30, data:null, metric:'credits' };

// Top consumers as a ranked list with a share bar, instead of a dense table.
function rankList(rows, { leading }) {
  if (!rows.length) return '<li class="rank-empty">这段时间没有调用记录</li>';
  const sorted = [...rows].sort((a, b) => b.credits - a.credits || b.requests - a.requests).slice(0, 8);
  const byCredits = sorted.some(row => row.credits > 0);
  const max = Math.max(...sorted.map(row => (byCredits ? row.credits : row.requests))) || 1;
  return sorted.map((row, index) => {
    const value = byCredits ? row.credits : row.requests;
    const meta = [`${formatNumber(row.requests, 0)} 次调用`, row.tasks ? `${formatNumber(row.tasks, 0)} 个任务` : '', row.errors ? `失败 ${formatNumber(row.errors, 0)} 次` : ''].filter(Boolean).join(' · ');
    return `<li class="rank-item">
      <span class="rank-no">${index + 1}</span>
      ${leading(row)}
      <div class="rank-main">
        <div class="rank-line"><b>${escapeHtml(row.name)}</b><span class="rank-value">${formatNumber(row.credits, 2)}<small> 积分</small></span></div>
        <span class="rank-bar"><span style="width:${Math.max(2, value / max * 100)}%"></span></span>
        <small class="rank-meta">${meta}</small>
      </div>
    </li>`;
  }).join('');
}

const METRICS = {
  credits:{ label:'消耗积分', series:[{ key:'credits', label:'消耗积分', color:CHART_COLORS.brand }], format:(value, axis) => formatNumber(value, axis ? 1 : 2) },
  requests:{ label:'调用次数', series:[{ key:'succeeded', label:'成功', color:CHART_COLORS.brand }, { key:'failed', label:'失败', color:CHART_COLORS.failed }], format:value => formatNumber(value, 0) },
  tasks:{ label:'生成任务', series:[{ key:'tasks', label:'生成任务', color:CHART_COLORS.brand }], format:value => formatNumber(value, 0) },
};

function drawUsageCharts() {
  const data = usageState.data;
  if (!data) return;
  const metric = METRICS[usageState.metric] || METRICS.credits;
  $$('#usageStats [data-metric]').forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.metric === usageState.metric)));
  const activeDays = data.daily.filter(row => row.requests || row.tasks || row.credits).length;
  $('#trendCaption').textContent = `每日${metric.label} · ${data.daily.length} 天中有 ${activeDays} 天有调用`;
  $('#trendLegend').innerHTML = metric.series.length > 1 ? metric.series.map(item => `<li><i style="background:${item.color}"></i>${escapeHtml(item.label)}</li>`).join('') : '';
  const daily = data.daily.map(row => ({ ...row, succeeded:Math.max(0, row.requests - row.errors), failed:row.errors }));
  columnChart($('#trendChart'), { rows:daily, series:metric.series, format:metric.format });
}

export function setUsageMetric(metric) {
  if (!METRICS[metric]) return;
  usageState.metric = metric;
  drawUsageCharts();
}

export async function renderUsage() {
  $$('#usageRange [data-days]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.days) === usageState.days)));
  const stats = $('#usageStats');
  stats.setAttribute('aria-busy', 'true');
  if (!usageState.data) stats.innerHTML = '<div class="trend-tab-skeleton skeleton"></div>'.repeat(3);
  try {
    await loadCatalog().catch(() => {});
    const data = await api(`/api/console/usage?days=${usageState.days}`);
    usageState.data = data;
    const { totals } = data;
    const rate = totals.requests ? `成功率 ${formatNumber((totals.requests - totals.errors) / totals.requests * 100, 1)}%` : '暂无调用';
    const tab = (metric, value, unit, note) => `<button type="button" role="tab" data-metric="${metric}" aria-selected="${usageState.metric === metric}">
      <span class="trend-label">${METRICS[metric].label}</span><span class="trend-value"><b>${value}</b>${unit}</span><small>${note}</small></button>`;
    stats.innerHTML = tab('credits', formatNumber(totals.credits, 2), '积分', `约 ¥${formatNumber(totals.credits * 0.1, 2)}`)
      + tab('requests', formatNumber(totals.requests, 0), '次', totals.errors ? `${rate} · 失败 ${formatNumber(totals.errors, 0)} 次` : rate)
      + tab('tasks', formatNumber(totals.tasks, 0), '个', '失败的任务不计费');
    drawUsageCharts();
    const catalog = new Map((await loadCatalog().catch(() => [])).map(model => [model.id, model]));
    $('#usageModels').innerHTML = rankList(data.models.map(row => ({ ...row, name:modelName(row.id) })), {
      leading:row => modelLogoHtml(catalog.get(row.id) || { id:row.id, name:row.name }),
    });
    $('#usageKeys').innerHTML = rankList(data.keys, { leading:() => `<span class="model-logo is-icon">${icon('key')}</span>` });
    const active = [...data.daily].reverse().filter(row => row.requests || row.tasks || row.credits);
    const maxCredits = Math.max(0, ...active.map(row => row.credits)) || 1;
    $('#dailyHint').textContent = active.length ? `${active.length} 天有调用` : '';
    $('#usageDaily tbody').innerHTML = active.length ? active.map(row => `<tr>
      <td data-label="日期" class="nowrap">${escapeHtml(row.date)}</td>
      <td data-label="调用次数" class="num">${formatNumber(row.requests, 0)}</td>
      <td data-label="成功率" class="num">${row.requests ? `<span class="${row.errors ? 'text-error' : ''}">${formatNumber((row.requests - row.errors) / row.requests * 100, 1)}%</span>` : '—'}</td>
      <td data-label="生成任务" class="num">${formatNumber(row.tasks, 0)}</td>
      <td data-label="消耗积分"><span class="inline-bar"><span class="inline-bar-track"><span style="width:${row.credits ? Math.max(3, row.credits / maxCredits * 100) : 0}%"></span></span><b>${formatNumber(row.credits, 2)}</b></span></td>
    </tr>`).join('') : '<tr><td colspan="5" class="empty-cell">这段时间没有调用记录。</td></tr>';
  } catch (error) {
    stats.innerHTML = `<p class="empty-state">用量读取失败：${escapeHtml(error.message)}</p>`;
  } finally { stats.setAttribute('aria-busy', 'false'); }
}

export function setUsageRange(days) {
  usageState.days = days;
  renderUsage();
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (!$('[data-view="/usage"]').hidden) drawUsageCharts(); }, 150);
});

// ---------------------------------------------------------------- tasks

const taskState = { cursor:null, tasks:new Map(), pollTimer:null };
const pending = task => ['queued', 'in_progress'].includes(task.status);

export function statusBadge(task) {
  const tone = task.status === 'completed' ? 'ok' : task.status === 'failed' ? 'error' : 'progress';
  const text = taskStatusText[task.status] || task.status;
  const progress = pending(task) && task.progress ? ` ${task.progress}%` : '';
  return `<span class="status status-${tone}">${escapeHtml(text)}${progress}</span>`;
}

export function paramSummary(task) {
  const params = task.params || {};
  if (task.kind === 'video') return [params.seconds && `${params.seconds} 秒`, params.size, params.mode && ({ text:'文生视频', reference:'参考素材', first_last:'首尾帧' }[params.mode] || params.mode)].filter(Boolean).join(' · ');
  if (task.kind === 'lyrics') {
    const prompt = String(params.prompt || '');
    return prompt.length > 24 ? `${prompt.slice(0, 24)}…` : prompt;
  }
  if (task.kind === 'music') return [params.n && `${params.n} 首`,
    params.action === 'cover' ? '翻唱' : params.action === 'extend' ? `续写（从第 ${params.continue_at} 秒）` : params.mode && ({ simple:'描述生成', custom:'自定义创作' }[params.mode] || params.mode), params.instrumental ? '纯音乐' : '', params.title].filter(Boolean).join(' · ');
  if (params.action && params.image_id) return [params.n && `${params.n} 张`, params.size, params.action === 'pan' ? '平移' : '变体'].filter(Boolean).join(' · ');
  if (params.image_id) return [params.size, '4K 超分'].filter(Boolean).join(' · ');
  return [params.n && `${params.n} 张`, params.size, params.quality, params.edit && '改图'].filter(Boolean).join(' · ');
}

function taskRow(task) {
  const credits = task.refunded ? '<span class="muted">已退回</span>' : formatNumber(task.credits, 4);
  return `<tr data-task-row="${escapeHtml(task.id)}" data-task-open="${escapeHtml(task.id)}" tabindex="0" aria-label="查看任务 ${escapeHtml(task.id)}">
    <td data-label="任务"><span class="task-cell"><span class="kind-icon">${icon({ video:'video', music:'music', lyrics:'mic' }[task.kind] || 'image')}</span><span><code class="plain">${escapeHtml(task.id)}</code><small class="muted block">${escapeHtml(task.keyName)}</small></span></span></td>
    <td data-label="模型">${escapeHtml(modelName(task.model))}</td>
    <td data-label="参数" class="muted">${escapeHtml(paramSummary(task) || '—')}</td>
    <td data-label="状态">${statusBadge(task)}</td>
    <td data-label="扣费" class="num">${credits}</td>
    <td data-label="创建时间" class="muted nowrap">${formatTime(task.createdAt)}</td>
  </tr>`;
}

function stopTaskPolling() { clearTimeout(taskState.pollTimer); taskState.pollTimer = null; }

// Unfinished tasks on screen refresh on their own until they settle.
function scheduleTaskPolling() {
  stopTaskPolling();
  if (![...taskState.tasks.values()].some(pending)) return;
  taskState.pollTimer = setTimeout(async () => {
    if ($('[data-view="/tasks"]').hidden) return;
    for (const task of [...taskState.tasks.values()].filter(pending)) {
      try {
        const { task:fresh } = await api(`/api/console/tasks/${task.id}`);
        taskState.tasks.set(fresh.id, fresh);
        const row = $(`[data-task-row="${fresh.id}"]`);
        if (row) row.outerHTML = taskRow(fresh);
        if ($('#taskDrawer').open && $('#taskDrawer').dataset.task === fresh.id) renderTaskDrawer(fresh);
      } catch { /* try again on the next round */ }
    }
    scheduleTaskPolling();
  }, 8000);
}

export async function loadTasks({ reset = false } = {}) {
  const body = $('#taskTable tbody');
  const more = $('#moreTasks');
  const form = $('#taskFilters');
  if (reset) {
    taskState.cursor = null;
    taskState.tasks.clear();
    body.innerHTML = '<tr><td colspan="6" class="empty-cell">正在读取…</td></tr>';
    await loadCatalog().catch(() => {});
    populateFilters(form);
  }
  const params = new URLSearchParams({ limit:'20' });
  for (const name of ['kind', 'key', 'model']) if (form.elements[name].value) params.set(name, form.elements[name].value);
  if (!reset && taskState.cursor) params.set('before', taskState.cursor);
  more.disabled = true;
  try {
    const data = await api(`/api/console/tasks?${params}`);
    data.tasks.forEach(task => taskState.tasks.set(task.id, task));
    const rows = data.tasks.map(taskRow).join('');
    const filtered = ['kind', 'key', 'model'].some(name => form.elements[name].value);
    if (reset) body.innerHTML = rows || `<tr><td colspan="6" class="empty-cell">${filtered ? '没有符合条件的任务，换个筛选条件试试。' : '还没有任务。调用图片、视频或音乐接口后，任务会显示在这里。'}</td></tr>`;
    else body.insertAdjacentHTML('beforeend', rows);
    taskState.cursor = data.nextCursor;
    more.hidden = !data.hasMore;
    scheduleTaskPolling();
  } catch (error) {
    if (reset) body.innerHTML = `<tr><td colspan="6" class="empty-cell">任务读取失败：${escapeHtml(error.message)}</td></tr>`;
    else toast(error.message);
  } finally { more.disabled = false; }
}

function lyricsOutputHtml(task, output) {
  if (!output.ready) return `<div class="output-tile is-empty is-audio"><span>${task.status === 'failed' ? '写词失败，费用已退回' : '生成中'}</span></div>`;
  return `<figure class="output-tile is-audio"><div class="output-lyrics"><span class="output-audio-icon">${icon('mic')}</span><b>${escapeHtml(output.title || `第 ${output.index + 1} 份`)}</b><p>${escapeHtml(output.text)}</p></div><figcaption><span>第 ${output.index + 1} 份</span><button class="secondary-button compact" type="button" data-copy="${escapeHtml(output.text)}">${icon('copy')}复制歌词</button></figcaption></figure>`;
}

function outputHtml(task, output) {
  if (task.kind === 'lyrics') return lyricsOutputHtml(task, output);
  const url = `/api/console/tasks/${encodeURIComponent(task.id)}/content?index=${output.index}`;
  const name = `${task.id}${task.kind === 'video' ? '' : `-${output.index + 1}`}`;
  const music = task.kind === 'music';
  if (!output.ready) return `<div class="output-tile is-empty${music ? ' is-audio' : ''}"><span>${task.status === 'completed' || task.status === 'failed' ? '这一项没有生成成功，费用已退回' : '生成中'}</span></div>`;
  if (task.expired) return `<div class="output-tile is-empty${music ? ' is-audio' : ''}"><span>已超过 24 小时保存期限</span></div>`;
  const media = task.kind === 'video'
    ? `<video src="${url}" controls preload="metadata" playsinline></video>`
    : music ? `<div class="output-audio"><span class="output-audio-icon">${icon('music')}</span><b>${escapeHtml(output.title || `第 ${output.index + 1} 首`)}</b><audio src="${url}" controls preload="none"></audio></div>`
      : `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="生成结果 ${output.index + 1}" loading="lazy"></a>`;
  const caption = task.kind === 'video' ? '视频' : music ? `第 ${output.index + 1} 首` : `第 ${output.index + 1} 张`;
  return `<figure class="output-tile${music ? ' is-audio' : ''}">${media}<figcaption><span>${caption}</span><a class="secondary-button compact" href="${url}" download="${escapeHtml(name)}">${icon('download')}下载</a></figcaption></figure>`;
}

function renderTaskDrawer(task) {
  const drawer = $('#taskDrawer');
  drawer.dataset.task = task.id;
  const rows = [
    ['模型', escapeHtml(modelName(task.model))],
    ['类型', typeLabel(task.kind)],
    ['密钥', escapeHtml(task.keyName)],
    ['扣费', task.refunded ? '生成失败，积分已退回' : `${formatNumber(task.credits, 4)} 积分`],
    ['创建时间', formatTime(task.createdAt)],
    ['完成时间', formatTime(task.completedAt)],
    ...(task.kind === 'lyrics' ? [] : [['结果保存至', task.expiresAt ? formatTime(task.expiresAt) : '—']]),
  ];
  const model = { id:task.model, name:modelName(task.model) };
  $('#taskDrawerBody').innerHTML = `
    <div class="drawer-summary">
      ${modelLogoHtml(model)}
      <div><b>${escapeHtml(paramSummary(task) || modelName(task.model))}</b>
        <span class="id-line"><code class="plain">${escapeHtml(task.id)}</code><button class="icon-button small" type="button" data-copy="${escapeHtml(task.id)}" aria-label="复制任务 ID">${icon('copy')}</button></span></div>
      ${statusBadge(task)}
    </div>
    ${['queued', 'in_progress'].includes(task.status) ? `<div class="progress" role="progressbar" aria-label="生成进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${task.progress}"><span style="width:${Math.max(4, task.progress)}%"></span></div>` : ''}
    ${task.error ? `<p class="form-error">${icon('alert')}${escapeHtml(task.error.message)}</p>` : ''}
    <h3>生成结果</h3>
    <div class="output-grid">${task.outputs.map(output => outputHtml(task, output)).join('')}</div>
    <h3>任务信息</h3>
    <dl class="detail-list">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <h3>请求参数</h3>
    <pre class="code-block">${escapeHtml(JSON.stringify(task.params || {}, null, 2))}</pre>`;
}

export async function openTask(taskId) {
  const known = taskState.tasks.get(taskId);
  const drawer = $('#taskDrawer');
  if (known) renderTaskDrawer(known);
  else $('#taskDrawerBody').innerHTML = '<p class="empty-state">正在读取…</p>';
  if (!drawer.open) drawer.showModal();
  try {
    const { task } = await api(`/api/console/tasks/${encodeURIComponent(taskId)}`);
    taskState.tasks.set(task.id, task);
    if (drawer.open && drawer.dataset.task !== task.id && known) return;
    if (drawer.open) renderTaskDrawer(task);
  } catch (error) {
    if (!known) $('#taskDrawerBody').innerHTML = `<p class="empty-state">任务读取失败：${escapeHtml(error.message)}</p>`;
  }
}

export { stopTaskPolling };
