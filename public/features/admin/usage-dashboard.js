// 总览页的使用情况看板：核心指标、走势、消耗构成、用户与模型排行、新用户转化。
const RANGES = [['today', '今天'], ['yesterday', '昨天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部'], ['custom', '自定义']];
const COMPARED_WITH = { today:'昨天同一时段', yesterday:'前一天' };
const KIND_LABELS = { image:'图片', video:'视频', audio:'音乐与配音', text:'文字对话', other:'其他' };
const SOURCE_LABELS = { app:'客户端', api:'开放平台' };
const UNIT_LABELS = { hour:'每小时', day:'每天', month:'每月' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART = { height:264, top:16, right:16, bottom:30, left:56 };

const number = (value, digits = 0) => Number(value || 0).toLocaleString('zh-CN', { maximumFractionDigits:digits });
// 小额积分保留小数，避免有消耗却显示为 0。
const creditText = value => number(value, Math.abs(value) < 10 ? 2 : Math.abs(value) < 1000 ? 1 : 0);
const yuanText = value => value === null || value === undefined ? '—' : `¥${number(value, 2)}`;
const percent = value => value === null || value === undefined ? '—' : `${value}%`;
const seconds = value => value === null || value === undefined ? '—' : value < 60 ? `${value} 秒` : `${Math.floor(value / 60)} 分 ${value % 60} 秒`;
const dayText = value => { const [, month, day] = value.split('-').map(Number); return `${month} 月 ${day} 日`; };
const spanText = (start, end) => start === end ? dayText(start) : `${dayText(start)} – ${dayText(end)}`;
const average = (value, people) => people ? value / people : 0;

const METRICS = {
  activeUsers:{ label:'活跃用户', format:value => number(value), sub:data => `新用户 ${number(data.totals.activeNewUsers)} · 老用户 ${number(data.totals.activeUsers - data.totals.activeNewUsers)}` },
  newUsers:{ label:'新注册用户', format:value => number(value), sub:data => `累计用户 ${number(data.accounts.total)}` },
  tasks:{ label:'生成任务', format:value => number(value), sub:data => `平均每位活跃用户 ${number(average(data.totals.tasks, data.totals.activeUsers), 1)} 次` },
  successRate:{ label:'生成成功率', format:percent, points:true, max:100, sub:data => `完成 ${number(data.totals.completed)} · 失败 ${number(data.totals.failed)}` },
  credits:{ label:'积分消耗', format:creditText, sub:data => `平均每位活跃用户 ${creditText(average(data.totals.credits, data.totals.activeUsers))}` },
  rechargeYuan:{ label:'充值金额', format:yuanText, sub:data => `${number(data.totals.payingUsers)} 人付费` },
};

export function compare(metric, current, previous) {
  if (current === null || previous === null || current === undefined || previous === undefined) return null;
  const change = current - previous;
  if (Math.abs(change) < 1e-9) return { text:'持平', tone:'flat' };
  const tone = change > 0 ? 'up' : 'down';
  const sign = change > 0 ? '+' : '−';
  if (METRICS[metric].points) return { text:`${sign}${number(Math.abs(change), 1)} 个百分点`, tone };
  if (!previous) return { text:'上期为 0', tone:'flat' };
  return { text:`${sign}${number(Math.abs(change / previous) * 100, Math.abs(change / previous) < .1 ? 1 : 0)}%`, tone };
}

export function niceMax(value, whole = false) {
  if (!(value > 0)) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const steps = [.25, .5, 1, 2, 2.5, 5, 10].map(factor => factor * magnitude).filter(step => !whole || (step >= 1 && Number.isInteger(step)));
  return (steps.find(step => step * 4 >= value) || 1) * 4;
}

function bucketLabel(bucket, unit, long = false) {
  if (unit === 'hour') return long ? `${dayText(bucket.slice(0, 10))} ${bucket.slice(11)}:00–${bucket.slice(11)}:59` : `${bucket.slice(11)}:00`;
  if (unit === 'month') return long ? `${bucket.slice(0, 4)} 年 ${Number(bucket.slice(5))} 月` : bucket.replace('-', '/');
  if (!long) return bucket.slice(5).replace('-', '/');
  return `${dayText(bucket)} 周${'日一二三四五六'[new Date(`${bucket}T00:00:00Z`).getUTCDay()]}`;
}

export function createUsageDashboard({ esc, icon, pill, emptyMarkup, modelLabels }) {
  const view = { metric:'activeUsers', table:false };

  function rangeControls(selection) {
    const buttons = RANGES.map(([value, label]) => `<button type="button" data-usage-range="${value}" aria-pressed="${value === selection.range}">${label}</button>`).join('');
    return `<div class="segmented" role="group" aria-label="统计时间范围">${buttons}</div>`;
  }

  function customRange(selection, today) {
    return `<form class="usage-dates" data-usage-dates${selection.range === 'custom' ? '' : ' hidden'}>
        <input class="input" type="date" name="start" aria-label="开始日期" value="${esc(selection.start)}" max="${esc(today)}" required><span class="muted">至</span>
        <input class="input" type="date" name="end" aria-label="结束日期" value="${esc(selection.end)}" max="${esc(today)}" required>
        <button class="btn btn-primary" type="submit">查询</button></form>`;
  }

  function alerts(exceptions) {
    const items = [
      [exceptions.reconcile, '笔账目待核对', 'data-jump="logs" data-log-category="system"'],
      [exceptions.refundFailed, '笔退款失败', 'data-jump="logs" data-log-category="system"'],
      [exceptions.openIssues, '个异常未处理', 'data-jump="issues"'],
    ].filter(([count]) => Number(count) > 0);
    return items.length ? `<div class="usage-alerts">${icon('triangle')}<b>需要处理</b>${items.map(([count, label, target]) => `<button class="btn btn-sm" type="button" ${target}>${number(count)} ${label}</button>`).join('')}</div>` : '';
  }

  function metricCards(data) {
    return Object.entries(METRICS).map(([key, metric]) => {
      const delta = data.previous ? compare(key, data.totals[key], data.previous.totals[key]) : null;
      return `<button class="usage-metric" type="button" data-usage-metric="${key}" aria-pressed="${key === view.metric}">
          <span class="usage-metric-label">${metric.label}${delta ? `<span class="usage-delta is-${delta.tone}">${esc(delta.text)}</span>` : ''}</span>
          <strong>${esc(metric.format(data.totals[key]))}</strong>
          <span class="usage-metric-sub">${esc(metric.sub(data))}</span>
        </button>`;
    }).join('');
  }

  function comparisonText({ range, previous }) {
    if (!previous) return '';
    const name = COMPARED_WITH[range.key];
    return `与 ${name || `${spanText(previous.start, previous.end)}${previous.partial ? '同一时段' : ''}`}相比`;
  }

  function trendTable(data) {
    const rows = data.trend.filter(row => !row.upcoming).reverse().map(row => `<tr><td>${esc(bucketLabel(row.bucket, data.range.unit, true))}${row.ongoing ? '（未结束）' : ''}</td>${Object.entries(METRICS).map(([key, metric]) => `<td class="is-num">${esc(metric.format(row[key]))}</td>`).join('')}</tr>`).join('');
    return `<div class="table-wrap usage-trend-table"><table aria-label="使用走势明细"><thead><tr><th>时间</th>${Object.values(METRICS).map(metric => `<th class="is-num">${metric.label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function shareList(items, labels) {
    const total = items.reduce((sum, item) => sum + item.credits, 0);
    if (!total) return '<p class="usage-none">这段时间没有积分消耗</p>';
    return `<ul class="usage-shares">${items.map(item => {
      const share = item.credits / total * 100;
      return `<li><div class="usage-share-line"><span>${labels[item.key]}</span><span><b>${creditText(item.credits)}</b><em>${number(share, 1)}%</em></span></div><div class="meter is-brand"><span style="width:${share}%"></span></div></li>`;
    }).join('')}</ul>`;
  }

  function userTable(users) {
    if (!users.length) return emptyMarkup('这段时间没有用户使用');
    return `<div class="table-wrap"><table class="usage-users" aria-label="用户使用排行"><thead><tr><th>用户</th><th class="is-num">任务</th><th class="is-num">消耗积分</th><th class="is-num">充值</th><th class="is-num">当前余额</th></tr></thead><tbody>${users.map(user => `<tr>
        <td><button class="link-button" type="button" data-usage-user="${esc(user.id)}" title="查看用户详情">${esc(user.name)}</button></td>
        <td class="is-num">${number(user.tasks)}</td><td class="is-num"><b>${creditText(user.credits)}</b></td>
        <td class="is-num">${user.paidYuan ? yuanText(user.paidYuan) : '<span class="muted">—</span>'}</td><td class="is-num">${creditText(user.balance)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function modelTable(models) {
    if (!models.length) return emptyMarkup('这段时间没有模型使用记录');
    const total = models.reduce((sum, item) => sum + Math.max(0, item.credits), 0);
    return `<div class="table-wrap"><table class="usage-models" aria-label="模型使用情况"><thead><tr><th>模型</th><th class="is-num">消耗积分</th><th>占比</th><th class="is-num">使用人数</th><th class="is-num">任务</th><th>成功率</th><th class="is-num">平均耗时</th><th class="is-num">收入</th><th class="is-num">上游成本</th><th class="is-num">毛利</th></tr></thead><tbody>${models.map(item => {
      const share = total ? Math.max(0, item.credits) / total * 100 : 0;
      const label = modelLabels[item.modelId] || item.name || item.modelId;
      return `<tr>
        <td><b title="${esc(item.modelId)}">${esc(label)}</b></td>
        <td class="is-num"><b>${creditText(item.credits)}</b></td>
        <td><div class="usage-share-cell"><div class="meter is-brand"><span style="width:${share}%"></span></div><span>${number(share, 1)}%</span></div></td>
        <td class="is-num">${number(item.users)}</td>
        <td class="is-num">${number(item.total)}</td>
        <td>${item.successRate === null ? '<span class="muted">—</span>' : `${pill(percent(item.successRate), item.successRate < 80 ? 'bad' : item.successRate < 90 ? 'warn' : 'ok')}${item.failed ? ` <span class="muted">失败 ${number(item.failed)}</span>` : ''}`}</td>
        <td class="is-num">${seconds(item.avgSeconds)}</td>
        <td class="is-num">${yuanText(item.revenueYuan)}</td>
        <td class="is-num"${item.costCoverage !== null && item.costCoverage < 100 && item.costYuan !== null ? ` title="只包含 ${percent(item.costCoverage)} 的已完成任务"` : ''}>${item.costYuan === null ? '<span class="muted">未录入</span>' : `${yuanText(item.costYuan)}${item.costCoverage !== null && item.costCoverage < 100 ? ' <span class="muted">部分</span>' : ''}`}</td>
        <td class="is-num">${item.grossProfitYuan === null ? '<span class="muted">—</span>' : `${yuanText(item.grossProfitYuan)} <span class="muted">${percent(item.grossMarginRate)}</span>`}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function funnelPanel(funnel) {
    if (!funnel.registered) return emptyMarkup('这段时间没有新注册用户');
    const steps = [
      ['注册', funnel.registered, 100], ['提交过生成', funnel.generated, funnel.generatedRate], ['拿到过成品', funnel.succeeded, funnel.succeededRate], ['付过费', funnel.paid, funnel.paidRate],
      ['一周内再次使用', funnel.returned, funnel.returnedRate, funnel.returnEligible ? `注册满 7 天的 ${number(funnel.returnEligible)} 人中` : '注册还不满 7 天，暂无数据'],
    ];
    return `<div class="funnel-grid">${steps.map(([label, count, rate, hint]) => `<div class="funnel-step"><span class="muted">${label}</span><strong>${rate === null ? '—' : number(count)}${rate === null ? '' : `<em>${percent(rate)}</em>`}</strong><div class="meter is-brand"><span style="width:${rate ?? 0}%"></span></div>${hint ? `<p class="muted">${hint}</p>` : ''}</div>`).join('')}</div>`;
  }

  function markup(data) {
    const comparison = comparisonText(data);
    const { accounts } = data;
    return `<div class="usage">
      ${alerts(data.exceptions)}
      <section class="panel usage-main" aria-label="核心指标">
        <div class="usage-metrics">${metricCards(data)}</div>
        <div class="usage-trend">
          <header class="usage-trend-head"><h3 data-usage-trend-title></h3><ul class="usage-legend" data-usage-legend></ul>
            <div class="segmented" role="group" aria-label="走势显示方式"><button type="button" data-usage-view="chart" aria-pressed="${!view.table}">图表</button><button type="button" data-usage-view="table" aria-pressed="${view.table}">明细</button></div></header>
          <div class="usage-chart" data-usage-chart></div>
          <div data-usage-table hidden>${trendTable(data)}</div>
        </div>
      </section>
      <p class="usage-note">统计 ${spanText(data.range.start, data.range.end)}（北京时间），不含管理员账号${comparison ? `；涨跌是${comparison}` : ''}。活跃用户指提交过生成或使用过文字对话的用户。</p>
      <div class="usage-columns">
        <section class="panel"><header class="panel-head"><h3>积分用在哪里</h3></header><div class="panel-body"><h4>按内容类型</h4>${shareList(data.consumption.kinds, KIND_LABELS)}<h4>按使用渠道</h4>${shareList(data.consumption.sources, SOURCE_LABELS)}</div></section>
        <section class="panel"><header class="panel-head"><h3>用户使用排行</h3><button class="btn btn-sm" type="button" data-jump="users">全部用户</button></header>${userTable(data.users)}</section>
      </div>
      <section class="panel"><header class="panel-head"><div><h3>模型使用情况</h3><p>收入、成本和毛利只计算已完成的任务，10 积分按 1 元折算，含赠送积分</p></div></header>${modelTable(data.models)}</section>
      <section class="panel"><header class="panel-head"><div><h3>新用户转化</h3><p>这段时间注册的用户走到了哪一步</p></div></header>${funnelPanel(data.funnel)}</section>
      <dl class="usage-accounts"><div><dt>累计用户</dt><dd>${number(accounts.total)}</dd></div><div><dt>用户持有积分</dt><dd>${creditText(accounts.balance)}</dd></div><div><dt>其中生成占用</dt><dd>${creditText(accounts.held)}</dd></div></dl>
    </div>`;
  }

  function drawChart(host, data) {
    const metric = METRICS[view.metric];
    const { unit } = data.range;
    const rows = data.trend;
    const before = data.previous?.trend || null;
    const count = Math.max(rows.length, before?.length || 0);
    const currentValues = rows.map(row => row.upcoming ? null : row[view.metric]);
    const previousValues = before ? before.map(row => row[view.metric]) : [];
    const whole = ['activeUsers', 'newUsers', 'tasks'].includes(view.metric);
    const max = metric.max || niceMax(Math.max(0, ...currentValues, ...previousValues), whole);
    const width = Math.max(300, host.clientWidth);
    const plotWidth = width - CHART.left - CHART.right;
    const plotHeight = CHART.height - CHART.top - CHART.bottom;
    const slot = plotWidth / count;
    const x = index => CHART.left + slot * index + slot / 2;
    const y = value => CHART.top + plotHeight - Math.max(0, value) / max * plotHeight;
    const runs = values => {
      const result = [];
      values.forEach((value, index) => {
        if (value === null) return;
        if (index && values[index - 1] !== null) result.at(-1).push(index); else result.push([index]);
      });
      return result;
    };
    const path = (values, run) => run.map((index, step) => `${step ? 'L' : 'M'}${x(index).toFixed(1)},${y(values[index]).toFixed(1)}`).join('');
    let content = '';
    for (let tick = 0; tick <= 4; tick++) {
      const value = max / 4 * tick;
      content += `<line class="${tick ? 'usage-grid' : 'usage-base'}" x1="${CHART.left}" x2="${width - CHART.right}" y1="${y(value)}" y2="${y(value)}"/><text x="${CHART.left - 10}" y="${y(value) + 4}" text-anchor="end">${esc(metric.points ? `${value}%` : number(value, 2))}</text>`;
    }
    const every = Math.ceil(count / Math.max(2, Math.floor(plotWidth / 64)));
    rows.forEach((row, index) => { if (index % every === 0) content += `<text x="${x(index)}" y="${CHART.height - 6}" text-anchor="middle">${esc(bucketLabel(row.bucket, unit))}</text>`; });
    for (const run of runs(previousValues)) content += run.length > 1 ? `<path class="usage-line-before" d="${path(previousValues, run)}"/>` : `<circle class="usage-dot-before" cx="${x(run[0])}" cy="${y(previousValues[run[0]])}" r="2.5"/>`;
    for (const run of runs(currentValues)) {
      // The period still in progress is dashed: its low value is not a drop.
      const ongoing = run.length > 1 && rows[run.at(-1)].ongoing;
      const finished = ongoing ? run.slice(0, -1) : run;
      if (run.length > 1) content += `<path class="usage-area" d="${path(currentValues, run)}L${x(run.at(-1))},${y(0)}L${x(run[0])},${y(0)}Z"/>${finished.length > 1 ? `<path class="usage-line" d="${path(currentValues, finished)}"/>` : ''}${ongoing ? `<path class="usage-line is-ongoing" d="${path(currentValues, run.slice(-2))}"/>` : ''}`;
      else content += `<circle class="usage-dot" cx="${x(run[0])}" cy="${y(currentValues[run[0]])}" r="4"/>`;
    }
    content += `<g data-hover hidden><line class="usage-cross" y1="${CHART.top}" y2="${CHART.top + plotHeight}"/><circle class="usage-dot" r="4"/></g>`;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${CHART.height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${UNIT_LABELS[unit]}${metric.label}走势`);
    svg.innerHTML = content;
    const tip = document.createElement('div');
    tip.className = 'usage-tip';
    tip.hidden = true;
    host.replaceChildren(svg, tip);
    const hover = svg.querySelector('[data-hover]');
    const cross = hover.querySelector('line');
    const dot = hover.querySelector('circle');
    svg.onpointermove = event => {
      const box = svg.getBoundingClientRect();
      const index = Math.max(0, Math.min(rows.length - 1, Math.floor(((event.clientX - box.left) * width / box.width - CHART.left) / slot)));
      const value = currentValues[index];
      hover.removeAttribute('hidden');
      cross.setAttribute('x1', x(index)); cross.setAttribute('x2', x(index));
      dot.style.display = value === null ? 'none' : '';
      if (value !== null) { dot.setAttribute('cx', x(index)); dot.setAttribute('cy', y(value)); }
      const line = (row, text, className) => `<span><i class="${className}"></i>${esc(bucketLabel(row.bucket, unit, true))}${row.ongoing ? '（未结束）' : ''}<b>${esc(text)}</b></span>`;
      tip.innerHTML = `<strong>${metric.label}</strong>${line(rows[index], rows[index].upcoming ? '未到' : metric.format(value), '')}${before?.[index] ? line(before[index], metric.format(previousValues[index]), 'is-before') : ''}`;
      tip.hidden = false;
      const center = x(index) * box.width / width;
      const left = center + 14 + tip.offsetWidth > host.clientWidth ? center - 14 - tip.offsetWidth : center + 14;
      tip.style.left = `${Math.max(0, left)}px`;
    };
    svg.onpointerleave = () => { hover.setAttribute('hidden', ''); tip.hidden = true; };
  }

  let observer = null;
  function mount(root, data, { openUser }) {
    observer?.disconnect();
    const find = selector => root.querySelector(selector);
    const chart = find('[data-usage-chart]');
    const draw = () => {
      if (!chart.isConnected) return;
      root.querySelectorAll('[data-usage-metric]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.usageMetric === view.metric)));
      root.querySelectorAll('[data-usage-view]').forEach(button => button.setAttribute('aria-pressed', String((button.dataset.usageView === 'table') === view.table)));
      find('[data-usage-trend-title]').textContent = view.table ? `${UNIT_LABELS[data.range.unit]}明细` : `${UNIT_LABELS[data.range.unit]}${METRICS[view.metric].label}`;
      find('[data-usage-legend]').innerHTML = !view.table && data.previous?.trend ? `<li><i></i>${esc(spanText(data.range.start, data.range.end))}</li><li><i class="is-before"></i>${esc(spanText(data.previous.start, data.previous.end))}</li>` : '';
      chart.hidden = view.table;
      find('[data-usage-table]').hidden = !view.table;
      if (!view.table && chart.clientWidth) drawChart(chart, data);
    };
    root.querySelectorAll('[data-usage-metric]').forEach(button => { button.onclick = () => { view.metric = button.dataset.usageMetric; view.table = false; draw(); }; });
    root.querySelectorAll('[data-usage-view]').forEach(button => { button.onclick = () => { view.table = button.dataset.usageView === 'table'; draw(); }; });
    root.querySelectorAll('[data-usage-user]').forEach(button => { button.onclick = () => openUser(button.dataset.usageUser); });
    draw();
    let drawnWidth = chart.clientWidth;
    observer = new ResizeObserver(() => { if (chart.clientWidth && chart.clientWidth !== drawnWidth) { drawnWidth = chart.clientWidth; draw(); } });
    observer.observe(chart);
  }

  return Object.freeze({ rangeControls, customRange, markup, mount });
}
