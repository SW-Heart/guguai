// Task records and usage statistics.
import { $, $$, api, escapeHtml, formatNumber, formatTime, loadCatalog, modelName, populateFilters, taskStatusText, toast, typeLabel } from './core.js?v=1';

// ---------------------------------------------------------------- charts

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART_HEIGHT = 220;
const PAD = { top:12, right:8, bottom:28, left:44 };

function niceMax(value) {
  if (!(value > 0)) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(candidate => candidate * 4 >= value);
  return step * 4;
}

// A bar with a 4px rounded data end and a square base on the axis.
function barPath(x, y, width, height, rounded) {
  if (height <= 0) return '';
  const radius = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x},${y + height}V${y + radius}${radius ? `Q${x},${y} ${x + radius},${y}` : ''}H${x + width - radius}${radius ? `Q${x + width},${y} ${x + width},${y + radius}` : ''}V${y + height}Z`;
}

/**
 * Daily (stacked) bar chart with a per-day hover tooltip.
 * @param {HTMLElement} host
 * @param {{ rows:Array<object>, series:Array<{ key:string, label:string, color:string }>, format:(v:number)=>string }} spec
 */
function barChart(host, { rows, series, format }) {
  host.innerHTML = '';
  const width = Math.max(320, host.clientWidth || 640);
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = CHART_HEIGHT - PAD.top - PAD.bottom;
  const total = row => series.reduce((sum, item) => sum + Number(row[item.key] || 0), 0);
  const max = niceMax(Math.max(0, ...rows.map(total)));
  const slot = plotWidth / rows.length;
  const barWidth = Math.max(2, Math.min(28, slot * .62));
  const y = value => PAD.top + plotHeight - (value / max) * plotHeight;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${CHART_HEIGHT}`);
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('aria-hidden', 'true');
  let markup = '';
  for (let tick = 0; tick <= 4; tick++) {
    const value = (max / 4) * tick;
    markup += `<line class="chart-grid${tick === 0 ? ' chart-base' : ''}" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(value)}" y2="${y(value)}"/>`;
    markup += `<text class="chart-tick" x="${PAD.left - 8}" y="${y(value) + 4}" text-anchor="end">${escapeHtml(format(value, true))}</text>`;
  }
  const labelEvery = Math.ceil(rows.length / Math.max(2, Math.floor(plotWidth / 64)));
  rows.forEach((row, index) => {
    const center = PAD.left + slot * index + slot / 2;
    const x = center - barWidth / 2;
    let base = 0;
    const visible = series.filter(item => Number(row[item.key]) > 0);
    series.forEach(item => {
      const value = Number(row[item.key] || 0);
      if (!value) return;
      const top = y(base + value);
      // 2px surface gap between stacked segments.
      const gap = base > 0 ? 2 : 0;
      const height = y(base) - top - gap;
      markup += `<path d="${barPath(x, top, barWidth, height, item === visible.at(-1))}" fill="${item.color}"/>`;
      base += value;
    });
    if (index % labelEvery === 0 || index === rows.length - 1) {
      markup += `<text class="chart-tick" x="${center}" y="${CHART_HEIGHT - 8}" text-anchor="middle">${escapeHtml(row.date.slice(5).replace('-', '/'))}</text>`;
    }
    markup += `<rect class="chart-hit" data-index="${index}" x="${PAD.left + slot * index}" y="${PAD.top}" width="${slot}" height="${plotHeight}"/>`;
  });
  svg.innerHTML = markup;
  host.append(svg);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.append(tip);
  const show = target => {
    const index = Number(target.dataset.index);
    const row = rows[index];
    $$('.chart-hit', svg).forEach(hit => hit.classList.toggle('is-active', hit === target));
    tip.innerHTML = `<b>${escapeHtml(row.date)}</b>${series.map(item => `<span><i style="background:${item.color}"></i>${escapeHtml(item.label)}<em>${escapeHtml(format(Number(row[item.key] || 0)))}</em></span>`).join('')}`;
    tip.hidden = false;
    const scale = host.clientWidth / width;
    const center = (PAD.left + slot * index + slot / 2) * scale;
    const left = Math.min(Math.max(center - tip.offsetWidth / 2, 0), host.clientWidth - tip.offsetWidth);
    tip.style.left = `${left}px`;
  };
  const hide = () => { tip.hidden = true; $$('.chart-hit', svg).forEach(hit => hit.classList.remove('is-active')); };
  svg.addEventListener('pointermove', event => { if (event.target.classList.contains('chart-hit')) show(event.target); });
  svg.addEventListener('pointerleave', hide);
}

// ---------------------------------------------------------------- usage

const CHART_COLORS = { brand:'#5655da', failed:'#c2412d' };
const usageState = { days:30, data:null };

function rankingTable(rows, nameLabel) {
  if (!rows.length) return '<p class="empty-state">这段时间没有调用记录。</p>';
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">${nameLabel}</th><th scope="col" class="num">调用次数</th><th scope="col" class="num">失败</th><th scope="col" class="num">生成任务</th><th scope="col" class="num">消耗积分</th></tr></thead><tbody>${
    rows.map(row => `<tr><td>${escapeHtml(row.name)}</td><td class="num">${formatNumber(row.requests, 0)}</td><td class="num">${row.errors ? formatNumber(row.errors, 0) : '—'}</td><td class="num">${formatNumber(row.tasks, 0)}</td><td class="num">${formatNumber(row.credits, 2)}</td></tr>`).join('')
  }</tbody></table></div>`;
}

function drawUsageCharts() {
  const data = usageState.data;
  if (!data) return;
  const daily = data.daily.map(row => ({ ...row, succeeded:Math.max(0, row.requests - row.errors), failed:row.errors }));
  barChart($('#creditChart'), {
    rows:daily,
    series:[{ key:'credits', label:'消耗积分', color:CHART_COLORS.brand }],
    format:(value, axis) => formatNumber(value, axis ? 1 : 2),
  });
  barChart($('#requestChart'), {
    rows:daily,
    series:[{ key:'succeeded', label:'成功', color:CHART_COLORS.brand }, { key:'failed', label:'失败', color:CHART_COLORS.failed }],
    format:value => formatNumber(value, 0),
  });
}

export async function renderUsage() {
  $$('#usageRange [data-days]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.days) === usageState.days)));
  const stats = $('#usageStats');
  stats.setAttribute('aria-busy', 'true');
  try {
    await loadCatalog().catch(() => {});
    const data = await api(`/api/console/usage?days=${usageState.days}`);
    usageState.data = data;
    stats.innerHTML = `
      <div class="stat"><span>消耗积分</span><b>${formatNumber(data.totals.credits, 2)}</b><small>约 ¥${formatNumber(data.totals.credits * 0.1, 2)}</small></div>
      <div class="stat"><span>调用次数</span><b>${formatNumber(data.totals.requests, 0)}</b><small>${escapeHtml(data.from)} 至 ${escapeHtml(data.to)}</small></div>
      <div class="stat"><span>失败次数</span><b>${formatNumber(data.totals.errors, 0)}</b><small>${data.totals.requests ? `占 ${formatNumber(data.totals.errors / data.totals.requests * 100, 1)}%` : '—'}</small></div>
      <div class="stat"><span>生成任务</span><b>${formatNumber(data.totals.tasks, 0)}</b><small>失败的任务不计费</small></div>`;
    drawUsageCharts();
    $('#usageModels').innerHTML = rankingTable(data.models.map(row => ({ ...row, name:modelName(row.id) })), '模型');
    $('#usageKeys').innerHTML = rankingTable(data.keys, '密钥');
    $('#usageDaily tbody').innerHTML = [...data.daily].reverse().map(row => `<tr><td>${escapeHtml(row.date)}</td><td class="num">${formatNumber(row.requests, 0)}</td><td class="num">${row.errors ? formatNumber(row.errors, 0) : '—'}</td><td class="num">${formatNumber(row.tasks, 0)}</td><td class="num">${formatNumber(row.credits, 2)}</td></tr>`).join('');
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

function statusBadge(task) {
  const tone = task.status === 'completed' ? 'ok' : task.status === 'failed' ? 'error' : 'progress';
  const text = taskStatusText[task.status] || task.status;
  const progress = pending(task) && task.progress ? ` ${task.progress}%` : '';
  return `<span class="status status-${tone}">${escapeHtml(text)}${progress}</span>`;
}

function paramSummary(task) {
  const params = task.params || {};
  if (task.kind === 'video') return [params.seconds && `${params.seconds} 秒`, params.size, params.mode && ({ text:'文生视频', reference:'参考素材', first_last:'首尾帧' }[params.mode] || params.mode)].filter(Boolean).join(' · ');
  return [params.n && `${params.n} 张`, params.size, params.quality].filter(Boolean).join(' · ');
}

function taskRow(task) {
  const credits = task.refunded ? '已退回' : formatNumber(task.credits, 4);
  return `<tr data-task-row="${escapeHtml(task.id)}">
    <td data-label="时间">${formatTime(task.createdAt)}</td>
    <td data-label="任务"><code>${escapeHtml(task.id)}</code><small class="muted block">${typeLabel(task.kind)} · ${escapeHtml(task.keyName)}</small></td>
    <td data-label="模型">${escapeHtml(modelName(task.model))}</td>
    <td data-label="参数">${escapeHtml(paramSummary(task) || '—')}</td>
    <td data-label="状态">${statusBadge(task)}</td>
    <td data-label="扣费" class="num">${credits}</td>
    <td class="row-actions"><button class="ghost-button compact" type="button" data-task-open="${escapeHtml(task.id)}">查看</button></td>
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
        if ($('#taskDialog').open && $('#taskDialog').dataset.task === fresh.id) renderTaskDialog(fresh);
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
    body.innerHTML = '<tr><td colspan="7" class="empty-cell">正在读取…</td></tr>';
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
    if (reset) body.innerHTML = rows || '<tr><td colspan="7" class="empty-cell">还没有通过 API 创建的任务。</td></tr>';
    else body.insertAdjacentHTML('beforeend', rows);
    taskState.cursor = data.nextCursor;
    more.hidden = !data.hasMore;
    scheduleTaskPolling();
  } catch (error) {
    if (reset) body.innerHTML = `<tr><td colspan="7" class="empty-cell">任务读取失败：${escapeHtml(error.message)}</td></tr>`;
    else toast(error.message);
  } finally { more.disabled = false; }
}

function outputHtml(task, output) {
  const url = `/api/console/tasks/${encodeURIComponent(task.id)}/content?index=${output.index}`;
  const name = `${task.id}${task.kind === 'video' ? '' : `-${output.index + 1}`}`;
  if (!output.ready) return `<div class="output-tile is-empty"><span>${task.status === 'completed' || task.status === 'failed' ? '这一项没有生成成功，费用已退回' : '生成中'}</span></div>`;
  if (task.expired) return '<div class="output-tile is-empty"><span>已超过 6 天保存期限</span></div>';
  const media = task.kind === 'video'
    ? `<video src="${url}" controls preload="metadata" playsinline></video>`
    : `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="生成结果 ${output.index + 1}" loading="lazy"></a>`;
  return `<figure class="output-tile">${media}<figcaption><a class="secondary-button compact" href="${url}" download="${escapeHtml(name)}">下载</a></figcaption></figure>`;
}

function renderTaskDialog(task) {
  const dialog = $('#taskDialog');
  dialog.dataset.task = task.id;
  const rows = [
    ['任务 ID', `<code>${escapeHtml(task.id)}</code> <button class="ghost-button compact" type="button" data-copy="${escapeHtml(task.id)}">复制</button>`],
    ['类型', typeLabel(task.kind)],
    ['模型', `${escapeHtml(modelName(task.model))} <code>${escapeHtml(task.model)}</code>`],
    ['密钥', escapeHtml(task.keyName)],
    ['状态', statusBadge(task)],
    ['扣费', task.refunded ? '生成失败，积分已退回' : `${formatNumber(task.credits, 4)} 积分`],
    ['创建时间', formatTime(task.createdAt)],
    ['完成时间', formatTime(task.completedAt)],
    ['结果保存至', task.expiresAt ? formatTime(task.expiresAt) : '—'],
  ];
  $('#taskDialogBody').innerHTML = `
    <dl class="detail-list">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${task.error ? `<p class="form-error">${escapeHtml(task.error.message)}</p>` : ''}
    <h3>请求参数</h3>
    <pre class="code-block">${escapeHtml(JSON.stringify(task.params || {}, null, 2))}</pre>
    <h3>生成结果</h3>
    <div class="output-grid">${task.outputs.map(output => outputHtml(task, output)).join('')}</div>`;
}

export async function openTask(taskId) {
  const known = taskState.tasks.get(taskId);
  const dialog = $('#taskDialog');
  if (known) renderTaskDialog(known);
  else $('#taskDialogBody').innerHTML = '<p class="empty-state">正在读取…</p>';
  dialog.showModal();
  try {
    const { task } = await api(`/api/console/tasks/${encodeURIComponent(taskId)}`);
    taskState.tasks.set(task.id, task);
    if (dialog.open) renderTaskDialog(task);
  } catch (error) {
    if (!known) $('#taskDialogBody').innerHTML = `<p class="empty-state">任务读取失败：${escapeHtml(error.message)}</p>`;
  }
}

export { stopTaskPolling };
