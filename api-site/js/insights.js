// Task records and usage statistics.
import { $, $$, api, escapeHtml, formatNumber, formatTime, loadCatalog, modelLogoHtml, modelName, populateFilters, taskStatusText, toast, typeLabel } from './core.js?v=3';
import { icon } from './icons.js?v=1';

// ---------------------------------------------------------------- charts

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART_HEIGHT = 240;
const PAD = { top:16, right:12, bottom:30, left:40 };

function niceMax(value) {
  if (!(value > 0)) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(candidate => candidate * 4 >= value);
  return step * 4;
}

// Monotone cubic curve (no overshoot below zero between points).
function smoothPath(points) {
  if (points.length < 2) return points.length ? `M${points[0][0]},${points[0][1]}` : '';
  const n = points.length;
  const slopes = [];
  for (let i = 0; i < n - 1; i++) slopes.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === n - 1) return slopes[n - 2];
    return slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  });
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const dx = (x1 - x0) / 3;
    d += ` C${x0 + dx},${y0 + tangents[i] * dx} ${x1 - dx},${y1 - tangents[i + 1] * dx} ${x1},${y1}`;
  }
  return d;
}

/**
 * Daily trend: smooth lines with a soft area under the first series, light
 * dashed guides, and a hover guide with dots and a tooltip.
 * @param {HTMLElement} host
 * @param {{ rows:Array<object>, series:Array<{ key:string, label:string, color:string }>, format:(v:number, axis?:boolean)=>string }} spec
 */
function trendChart(host, { rows, series, format }) {
  host.innerHTML = '';
  const width = Math.max(320, host.clientWidth || 640);
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = CHART_HEIGHT - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(0, ...rows.flatMap(row => series.map(item => Number(row[item.key] || 0)))));
  const step = rows.length > 1 ? plotWidth / (rows.length - 1) : 0;
  const x = index => PAD.left + step * index;
  const y = value => PAD.top + plotHeight - (value / max) * plotHeight;
  const gradient = `${host.id}-fill`;
  let markup = `<defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${series[0].color}" stop-opacity=".22"/><stop offset="1" stop-color="${series[0].color}" stop-opacity="0"/></linearGradient></defs>`;
  for (let tick = 0; tick <= 4; tick += 2) {
    const value = (max / 4) * tick;
    markup += `<line class="${tick === 0 ? 'chart-base' : 'chart-grid'}" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(value)}" y2="${y(value)}"/>`;
    markup += `<text class="chart-tick" x="${PAD.left - 10}" y="${y(value) + 4}" text-anchor="end">${escapeHtml(format(value, true))}</text>`;
  }
  const labelEvery = Math.ceil(rows.length / Math.max(2, Math.floor(plotWidth / 72)));
  rows.forEach((row, index) => {
    if (index % labelEvery === 0 || index === rows.length - 1) {
      const anchor = index === 0 ? 'start' : index === rows.length - 1 ? 'end' : 'middle';
      markup += `<text class="chart-tick" x="${x(index)}" y="${CHART_HEIGHT - 8}" text-anchor="${anchor}">${escapeHtml(row.date.slice(5).replace('-', '/'))}</text>`;
    }
  });
  series.forEach((item, position) => {
    const points = rows.map((row, index) => [x(index), y(Number(row[item.key] || 0))]);
    const line = smoothPath(points);
    if (position === 0) markup += `<path class="chart-area" d="${line} L${x(rows.length - 1)},${y(0)} L${x(0)},${y(0)} Z" fill="url(#${gradient})"/>`;
    markup += `<path class="chart-line" d="${line}" stroke="${item.color}"/>`;
  });
  markup += `<line class="chart-guide" y1="${PAD.top}" y2="${PAD.top + plotHeight}" x1="0" x2="0" visibility="hidden"/>`;
  markup += series.map(item => `<circle class="chart-dot" r="4.5" fill="#fff" stroke="${item.color}" visibility="hidden"/>`).join('');
  markup += `<rect class="chart-hit" x="${PAD.left - step / 2}" y="0" width="${plotWidth + step}" height="${CHART_HEIGHT}"/>`;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${CHART_HEIGHT}`);
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  host.append(svg);
  host.classList.toggle('is-empty', !rows.some(row => series.some(item => Number(row[item.key]) > 0)));
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.append(tip);
  const guide = svg.querySelector('.chart-guide');
  const dots = [...svg.querySelectorAll('.chart-dot')];
  const show = event => {
    const box = svg.getBoundingClientRect();
    const scale = box.width / width;
    const index = Math.max(0, Math.min(rows.length - 1, Math.round(((event.clientX - box.left) / scale - PAD.left) / (step || 1))));
    const row = rows[index];
    guide.setAttribute('x1', x(index));
    guide.setAttribute('x2', x(index));
    guide.setAttribute('visibility', 'visible');
    series.forEach((item, position) => {
      dots[position].setAttribute('cx', x(index));
      dots[position].setAttribute('cy', y(Number(row[item.key] || 0)));
      dots[position].setAttribute('visibility', 'visible');
    });
    tip.innerHTML = `<b>${escapeHtml(row.date)}</b>${series.map(item => `<span><i style="background:${item.color}"></i>${escapeHtml(item.label)}<em>${escapeHtml(format(Number(row[item.key] || 0)))}</em></span>`).join('')}`;
    tip.hidden = false;
    const center = x(index) * scale;
    tip.style.left = `${Math.min(Math.max(center + 12, 0), host.clientWidth - tip.offsetWidth)}px`;
    if (center + 12 + tip.offsetWidth > host.clientWidth) tip.style.left = `${Math.max(0, center - 12 - tip.offsetWidth)}px`;
  };
  const hide = () => {
    tip.hidden = true;
    guide.setAttribute('visibility', 'hidden');
    dots.forEach(dot => dot.setAttribute('visibility', 'hidden'));
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerleave', hide);
}

// ---------------------------------------------------------------- usage

const CHART_COLORS = { brand:'#5655da', failed:'#c2412d' };
const usageState = { days:30, data:null };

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

function drawUsageCharts() {
  const data = usageState.data;
  if (!data) return;
  const daily = data.daily.map(row => ({ ...row, succeeded:Math.max(0, row.requests - row.errors), failed:row.errors }));
  trendChart($('#creditChart'), {
    rows:daily,
    series:[{ key:'credits', label:'消耗积分', color:CHART_COLORS.brand }],
    format:(value, axis) => formatNumber(value, axis ? 1 : 2),
  });
  trendChart($('#requestChart'), {
    rows:daily,
    series:[{ key:'succeeded', label:'成功', color:CHART_COLORS.brand }, { key:'failed', label:'失败', color:CHART_COLORS.failed }],
    format:value => formatNumber(value, 0),
  });
}

export async function renderUsage() {
  $$('#usageRange [data-days]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.days) === usageState.days)));
  const stats = $('#usageStats');
  stats.setAttribute('aria-busy', 'true');
  if (!usageState.data) stats.innerHTML = '<div class="stat skeleton"></div>'.repeat(4);
  try {
    await loadCatalog().catch(() => {});
    const data = await api(`/api/console/usage?days=${usageState.days}`);
    usageState.data = data;
    const { totals } = data;
    stats.innerHTML = `
      <div class="stat"><span>消耗积分</span><b>${formatNumber(totals.credits, 2)}</b><small>约 ¥${formatNumber(totals.credits * 0.1, 2)}</small></div>
      <div class="stat"><span>调用次数</span><b>${formatNumber(totals.requests, 0)}</b><small>${escapeHtml(data.from.slice(5))} 至 ${escapeHtml(data.to.slice(5))}</small></div>
      <div class="stat"><span>成功率</span><b>${totals.requests ? `${formatNumber((totals.requests - totals.errors) / totals.requests * 100, 1)}%` : '—'}</b><small>${totals.errors ? `失败 ${formatNumber(totals.errors, 0)} 次` : '没有失败的请求'}</small></div>
      <div class="stat"><span>生成任务</span><b>${formatNumber(totals.tasks, 0)}</b><small>失败的任务不计费</small></div>`;
    $('#creditTotal').innerHTML = `<b>${formatNumber(totals.credits, 2)}</b> 积分`;
    $('#requestTotal').innerHTML = `<b>${formatNumber(totals.requests, 0)}</b> 次`;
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
  return [params.n && `${params.n} 张`, params.size, params.quality].filter(Boolean).join(' · ');
}

function taskRow(task) {
  const credits = task.refunded ? '<span class="muted">已退回</span>' : formatNumber(task.credits, 4);
  return `<tr data-task-row="${escapeHtml(task.id)}" data-task-open="${escapeHtml(task.id)}" tabindex="0" aria-label="查看任务 ${escapeHtml(task.id)}">
    <td data-label="任务"><span class="task-cell"><span class="kind-icon">${icon(task.kind === 'video' ? 'video' : 'image')}</span><span><code class="plain">${escapeHtml(task.id)}</code><small class="muted block">${escapeHtml(task.keyName)}</small></span></span></td>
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
    if (reset) body.innerHTML = rows || `<tr><td colspan="6" class="empty-cell">${filtered ? '没有符合条件的任务，换个筛选条件试试。' : '还没有任务。调用图片或视频接口后，任务会显示在这里。'}</td></tr>`;
    else body.insertAdjacentHTML('beforeend', rows);
    taskState.cursor = data.nextCursor;
    more.hidden = !data.hasMore;
    scheduleTaskPolling();
  } catch (error) {
    if (reset) body.innerHTML = `<tr><td colspan="6" class="empty-cell">任务读取失败：${escapeHtml(error.message)}</td></tr>`;
    else toast(error.message);
  } finally { more.disabled = false; }
}

function outputHtml(task, output) {
  const url = `/api/console/tasks/${encodeURIComponent(task.id)}/content?index=${output.index}`;
  const name = `${task.id}${task.kind === 'video' ? '' : `-${output.index + 1}`}`;
  if (!output.ready) return `<div class="output-tile is-empty"><span>${task.status === 'completed' || task.status === 'failed' ? '这一项没有生成成功，费用已退回' : '生成中'}</span></div>`;
  if (task.expired) return '<div class="output-tile is-empty"><span>已超过 24 小时保存期限</span></div>';
  const media = task.kind === 'video'
    ? `<video src="${url}" controls preload="metadata" playsinline></video>`
    : `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="生成结果 ${output.index + 1}" loading="lazy"></a>`;
  return `<figure class="output-tile">${media}<figcaption><span>${task.kind === 'video' ? '视频' : `第 ${output.index + 1} 张`}</span><a class="secondary-button compact" href="${url}" download="${escapeHtml(name)}">${icon('download')}下载</a></figcaption></figure>`;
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
    ['结果保存至', task.expiresAt ? formatTime(task.expiresAt) : '—'],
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
