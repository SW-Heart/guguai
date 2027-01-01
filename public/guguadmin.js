import { createApiClient } from './api-client.js?v=4';
import { logSummary, createLogDrawer, bindLogStickyHeader } from './features/admin/log-details.js?v=1';
import { formatPriceSheet } from './features/admin/price-sheet.js?v=1';

(() => {
  const logDrawer = createLogDrawer({ copy:(...args) => copyText(...args), formatDate:value => date(value), statusText:value => statusLabels[value] || value || '' });
  let disposeLogHeader = () => {};
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = {
    csrf: '',
    admin: null,
    view: '',
    usersCursors: [''],
    ordersCursors: [''],
    invitesCursors: [''],
    logCursors: [''],
    issuesCursors: [''],
    issuesServerTime: '',
    logCategory: 'generations',
    logUnread: {},
    modelItems: [],
    routeData: null,
    modelsTab: 'routes',
    overviewRange: 'all',
    requestSeq: {},
    filters: {
      users: { query: '', status: '', role: '', sort: '' },
      orders: { query: '', from: '', to: '' },
      invites: { query: '', enabled: '' },
      announcements: { status: '', audience: '' },
      feedback: { status: 'new', category: '', query: '' },
      logs: { taskId: '', userId: '', modelId: '', status: '', from: '', to: '' },
      issues: { status: 'open', source: '', level: '', query: '' },
    },
  };
  const { request: requestApi } = createApiClient({ scopeHeaders: () => state.csrf ? { 'X-CSRF-Token': state.csrf } : {}, responseShapeFor: () => 'object' });

  const viewTitles = { overview: '总览', users: '用户管理', orders: '付费订单', invites: '兑换码', trialCodes: '新用户体验', announcements: '消息通知', feedback: '建议与需求', textModels:'文本模型', models: '模型与价格', credentials: '渠道与 Key', issues: '异常中心', logs: '日志中心' };
  const routeModelLabels = {
    'wan-3.0': 'Wan 3.0',
    'wan-3.0-value': 'Wan 3.0 特价',
    'happywan': 'HappyWan',
    'happywan-value': 'HappyWan 特价',
    'kling-4.0': 'Kling 4.0',
    'kling-4.5': 'Kling 4.5',
    'kling-4.5-value': 'Kling 4.5 特价',
    'muse-2.0': 'Muse 2.0',
    'muse-2.0-value': 'Muse 2.0 特价',
    'seedance-2.0': 'Seedance 2.0',
    'seedance-2.0-mini': 'Seedance 2.0 Mini',
    'seedance-2.0-mini-value': 'Seedance 2.0 Mini 特价',
    'seedance-2.0-fast': 'Seedance 2.0 Fast',
    'seedance-2.0-fast-value': 'Seedance 2.0 Fast 特价',
    'seedance-2.0-value': 'Seedance 2.0 特价',
    'seedance-2.5-value': 'Seedance 2.5 特价',
    'seedance-2.5': 'Seedance 2.5',
    'seedance-2.5-slow': 'Seedance 2.5 慢速',
    'seedance-2.5-flash': 'Seedance 2.5 Flash',
    'magi-2': 'MAGI 2',
    'seedance-2.5-flash-value': 'Seedance 2.5 Flash 特价',
    'magi-2-value': 'MAGI 2 特价',
    'seedance-2.6': 'Seedance 2.6',
    'seedance-2.6-value': 'Seedance 2.6 特价',
    'seedance-2.6-flash': 'Seedance 2.6 Flash',
    'seedance-2.6-flash-value': 'Seedance 2.6 Flash 特价',
    'minimax-h3-15s': 'Minimax H3',
  };
  const routeModelQualities = { 'seedance-2.5': ['480p', '720p', '1080p', '4k'], 'seedance-2.5-slow': ['480p', '720p', '1080p', '4k'], 'seedance-2.5-value': ['480p', '720p', '1080p', '4k'], 'seedance-2.0-fast': ['480p', '720p'], 'seedance-2.0-fast-value': ['480p', '720p'], 'kling-4.5': ['480p', '1080p'], 'kling-4.5-value': ['480p', '1080p'], 'muse-2.0': ['720p'], 'muse-2.0-value': ['720p'], 'seedance-2.6': ['720p', '1080p', '4k'], 'seedance-2.6-value': ['720p', '1080p', '4k'], 'seedance-2.6-flash': ['720p', '1080p'], 'seedance-2.6-flash-value': ['720p', '1080p'], 'minimax-h3-15s': ['480p', '768p', '1088p', '1440p'] };
  const logLabels = { generations: '生成任务', credits: '积分流水', llm: 'LLM 用量', audit: '管理员审计', system: '系统异常', client: '客户端日志' };
  // 每类日志后端实际支持的筛选项；不支持的字段不展示，避免“填了却不生效”。
  const logFilterSpec = {
    generations: { taskId: true, modelId: true, userLabel: '用户 ID', status: { param: 'status', label: '任务状态', options: [['', '全部状态'], ['completed', '完成'], ['failed', '失败'], ['running', '运行中'], ['queued', '排队'], ['pending', '等待中']] } },
    credits: { taskId: true, modelId: true, userLabel: '用户 ID', status: { param: 'type', label: '流水类型', placeholder: '例如 admin_credit_adjustment' } },
    llm: { modelId: true, userLabel: '用户 ID' },
    audit: { userLabel: '管理员或目标 ID', status: { param: 'action', label: '操作', placeholder: '例如 user.disable' } },
    system: { taskId: true, modelId: true, userLabel: '用户 ID', status: { param: 'level', label: '级别', options: [['', '全部级别'], ['critical', '严重'], ['error', '错误'], ['warning', '警告'], ['info', '信息']] } },
    client: { userLabel: '用户 ID' },
  };
  const taskFilterCategories = new Set(Object.entries(logFilterSpec).filter(([, spec]) => spec.taskId).map(([key]) => key));
  const adapterLabels = { 'yk-video': 'YK 视频', 'wj-video': 'WJ 视频协议', 'diw-video': 'DIW 视频协议', 'cntcn-video': 'CNTCN 视频协议', 'autodl-comfyui': 'AutoDL 工作流协议', 'tuzi-image': 'Tuzi 图像协议', 'wj-image': 'WJ 图像协议', 'duomi-image': 'Duomi 图像协议', 'yk-image': 'YK 图像协议', 'ttapi-image': 'TTAPI 图像协议', 'apilio-image': 'Apilio 图像协议', 'ephone-image': 'ePhone 图像协议', 'diw-image': 'DIW 图像协议' };
  const kindLabels = { image: '图片', video: '视频', text: '文本', llm: '文本', audio: '音频' };

  const ICONS = {
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    calendar: '<path d="M8 2v4M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
    triangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    checkMark: '<path d="M20 6 9 17l-5-5"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
    megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
    italic: '<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
    underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
    list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
    listOrdered: '<path d="M10 12h11"/><path d="M10 18h11"/><path d="M10 6h11"/><path d="M4 10h2"/><path d="M4 6h1v4"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
    quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
    clearFormat: '<path d="M4 7V4h16v3"/><path d="M5 20h6"/><path d="M13 4 8 20"/><path d="m15 15 5 5"/><path d="m20 15-5 5"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  };
  const icon = (name, className = '') => `<svg class="icon ${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

  const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const money = value => Number(value || 0).toLocaleString('zh-CN', { maximumFractionDigits: 6 });
  const yuan = value => Number(value || 0).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const date = value => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return esc(value);
    return parsed.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  };
  const pad = value => String(value).padStart(2, '0');
  const localInputValue = value => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
  const inputToIso = value => value ? new Date(value).toISOString() : '';
  // 快捷时间范围：返回 datetime-local 可直接使用的开始时间，结束时间留空表示“至今”。
  function rangeStart(range) {
    const now = new Date();
    if (range === 'today') { now.setHours(0, 0, 0, 0); return localInputValue(now); }
    if (range === '7d') return localInputValue(new Date(Date.now() - 7 * 86400000));
    if (range === '30d') return localInputValue(new Date(Date.now() - 30 * 86400000));
    return '';
  }
  const quickRanges = [['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天']];
  const activeQuickRange = filters => filters.to ? '' : (quickRanges.find(([key]) => filters.from && Math.abs(new Date(filters.from) - new Date(rangeStart(key))) < 120000)?.[0] || '');

  const statusLabels = { active: '正常', disabled: '已停用', auto_disabled: '已自动停用', completed: '完成', failed: '失败', queued: '排队', running: '运行中', pending: '等待中', exhausted: '已用尽', expired: '已过期', enabled: '启用', available: '可用', missing: '目录缺失', unknown: '待检查', unsupported: '协议不匹配', probe_error: '检查异常', credential_error: '密钥异常', configured: '已配置', draft: '草稿', published: '已发布', archived: '已归档', critical: '严重', error: '错误', warning: '警告', info: '信息', success: '成功', PAID: '已支付', PARTIALLY_REFUNDED: '部分退款', REFUNDING: '退款中', REFUNDED: '已退款' };
  const status = value => statusLabels[value] || value || '—';
  const toneFor = value => ['active', 'completed', 'enabled', 'available', 'success', 'configured', 'published', 'PAID'].includes(value) ? 'ok'
    : ['failed', 'error', 'critical', 'credential_error', 'missing', 'auto_disabled'].includes(value) ? 'bad'
      : ['disabled', 'archived', 'expired', 'exhausted', 'draft'].includes(value) ? 'muted'
        : ['running', 'queued', 'pending', 'info'].includes(value) ? 'info' : 'warn';
  const badge = (value, kind = '') => `<span class="badge ${kind || toneFor(value)}">${esc(status(value))}</span>`;
  const pill = (label, kind = 'muted') => `<span class="badge ${kind}">${esc(label)}</span>`;
  // 用户自己的资料（用户名、昵称、手机号），设置备注名后仍保留并在详情中展示。
  const originalIdentity = user => {
    const nickname = String(user?.nickname || '').trim();
    const phoneNumber = String(user?.phoneNumber || '').trim();
    return nickname && phoneNumber ? `${esc(nickname)}（${esc(phoneNumber)}）` : esc(user?.username || nickname || phoneNumber || '—');
  };
  // 管理后台默认展示备注名，没有备注名时展示用户原始资料。
  const userIdentity = user => {
    const alias = String(user?.adminAlias || '').trim();
    return alias ? esc(alias) : originalIdentity(user);
  };
  const adminName = user => String(user?.adminAlias || '').trim() || user?.nickname || user?.username || user?.phoneNumber || '';
  const initial = value => esc((String(value || '').trim().slice(0, 1) || 'U').toUpperCase());
  const copyButton = (value, label = '内容') => `<button class="icon-button is-xs" type="button" data-copy="${esc(value)}" data-copy-label="${esc(label)}" aria-label="复制${esc(label)}" title="复制${esc(label)}">${icon('copy')}</button>`;
  const idText = (value, label = 'ID', strong = false) => value ? `<span class="id-text${strong ? ' is-strong' : ''}"><code title="${esc(value)}">${esc(value)}</code>${copyButton(value, label)}</span>` : '<span class="muted">—</span>';
  const plain = value => value === null || value === undefined || value === '' ? '<span class="muted">—</span>' : esc(value);

  const loadingMarkup = text => `<div class="state-block" role="status"><span class="spinner" aria-hidden="true"></span><span>${esc(text)}</span></div>`;
  const skeletonMarkup = (rows = 6) => `<div class="skeleton" role="status" aria-label="正在加载">${'<span></span>'.repeat(rows)}</div>`;
  const emptyMarkup = (title, detail = '', action = '') => `<div class="empty">${icon('inbox', 'empty-icon')}<strong>${esc(title)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}${action}</div>`;
  const errorMarkup = (message, retry = '') => `<div class="error-state" role="alert">${icon('alert')}<div><strong>加载失败</strong><span>${esc(message || '请求失败，请稍后重试。')}</span></div>${retry ? `<button class="btn btn-sm" data-retry="${esc(retry)}" type="button">${icon('refresh')}重新加载</button>` : ''}</div>`;
  const pageHead = (id, title, subtitle = '', actions = '') => `<header class="page-head"><div><h2 id="${id}">${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;
  const refreshButton = key => `<button class="btn" data-refresh="${key}" type="button">${icon('refresh')}刷新</button>`;
  const segmented = (name, options, current, label) => `<div class="segmented" role="group" aria-label="${esc(label)}">${options.map(([value, text]) => `<button type="button" data-seg="${esc(name)}" data-value="${esc(value)}" aria-pressed="${String(value === current)}">${esc(text)}</button>`).join('')}</div>`;

  function toast(message, kind = 'success') {
    const el = $('#toast');
    clearTimeout(el.timer);
    clearTimeout(el.closeTimer);
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = `${icon(kind === 'error' ? 'alert' : kind === 'info' ? 'info' : 'check')}<span>${esc(message)}</span>`;
    el.className = `toast show ${kind}`;
    if (typeof el.showPopover === 'function') {
      if (el.matches(':popover-open')) el.hidePopover();
      el.showPopover();
    }
    el.timer = setTimeout(() => {
      el.classList.remove('show');
      el.closeTimer = setTimeout(() => { if (el.matches(':popover-open')) el.hidePopover(); }, 180);
    }, kind === 'error' ? 5200 : 2800);
  }
  const toastError = error => toast(error?.message || '操作失败，请稍后重试', 'error');

  function setButtonBusy(button, busy, label = '处理中…') {
    if (!button) return;
    if (busy) {
      if (button.dataset.busy) return;
      button.dataset.busy = '1';
      button._idleHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${esc(label)}</span>`;
    } else if (button.dataset.busy) {
      delete button.dataset.busy;
      button.disabled = false;
      button.innerHTML = button._idleHtml ?? button.innerHTML;
    }
  }

  // 手动刷新时按钮进入加载状态，结束后给出明确结果；数据没有变化时也要让管理员知道已刷新。
  function bindRefresh(button, load) {
    if (!button) return;
    button.onclick = async () => {
      if (button.dataset.busy) return;
      const view = button.closest('.view');
      setButtonBusy(button, true, '刷新中…');
      try {
        await load();
        if (!button.isConnected) return;
        if (view?.querySelector('.error-state')) toast('刷新失败，请稍后重试', 'error');
        else toast('已刷新');
      } catch (error) {
        toastError(error);
      } finally {
        setButtonBusy(button, false);
      }
    };
  }

  async function copyText(value, label = '内容') {
    try { await navigator.clipboard.writeText(value); toast(`${label}已复制`); }
    catch { toast(`复制失败，请手动复制${label}`, 'error'); }
  }

  // 每个列表只接受最后一次请求的结果，避免快速切换筛选时旧数据覆盖新数据。
  const nextRequest = key => { state.requestSeq[key] = (state.requestSeq[key] || 0) + 1; return state.requestSeq[key]; };
  const isStale = (key, token) => state.requestSeq[key] !== token;
  function markLoading(container, text) {
    if (container.querySelector('.table-wrap, .cards')) { container.classList.add('is-refreshing'); container.setAttribute('aria-busy', 'true'); return; }
    container.innerHTML = text ? loadingMarkup(text) : skeletonMarkup();
  }
  function doneLoading(container) { container.classList.remove('is-refreshing'); container.removeAttribute('aria-busy'); }
  const debounce = (fn, wait = 350) => { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), wait); }; };

  function resetPager(key) { state[`${key}Cursors`] = ['']; }
  function currentCursor(key) { return state[`${key}Cursors`].at(-1) || ''; }
  function pageControls(key, total, nextCursor, count) {
    const cursors = state[`${key}Cursors`];
    const page = cursors.length;
    const summary = `${page > 1 || nextCursor ? `第 ${page} 页 · 本页 ${money(count)} 条` : `共 ${money(count)} 条`}${total !== undefined && total !== null && (page > 1 || nextCursor) ? ` · 总计 ${money(total)} 条` : ''}`;
    const nav = page > 1 || nextCursor ? `<div class="pagination-actions"><button class="btn btn-sm" data-page-prev="${key}" type="button" ${page > 1 ? '' : 'disabled'}>上一页</button><button class="btn btn-sm" data-page-next="${key}" type="button" ${nextCursor ? '' : 'disabled'}>下一页</button></div>` : '';
    return `<div class="pagination"><span>${summary}</span>${nav}</div>`;
  }
  function bindPageControls(root, key, fetcher, nextCursor) {
    const scrollToPanel = () => { const panel = root.closest('.panel'); if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' }); };
    $(`[data-page-prev="${key}"]`, root)?.addEventListener('click', () => { if (state[`${key}Cursors`].length > 1) state[`${key}Cursors`].pop(); scrollToPanel(); fetcher(); });
    $(`[data-page-next="${key}"]`, root)?.addEventListener('click', () => { if (nextCursor) state[`${key}Cursors`].push(nextCursor); scrollToPanel(); fetcher(); });
  }
  function bindRetry(root, key, fn) { $(`[data-retry="${key}"]`, root)?.addEventListener('click', fn); }

  /* ---------- 通用弹窗 ---------- */
  let adminDialogResolver = null;
  let adminDialogRestoreFocus = null;
  let adminDialogValidate = null;
  let adminDialogSubmitHandler = null;
  let adminDialogSubmitLabel = '保存';
  let adminDialogBusyLabel = '保存中…';

  function adminDialogFieldMarkup(field) {
    const id = `adminDialogField-${field.name}`;
    const help = field.help ? `<small id="${esc(id)}-help">${esc(field.help)}</small>` : '';
    if (field.type === 'multiselect') {
      const selected = field.options.filter(option => (field.value || []).includes(option));
      return `<div class="admin-dialog-field${field.span === 'full' ? ' span-full' : ''}"><span id="${esc(id)}-label">${esc(field.label)}</span><details class="admin-multiselect" data-admin-dialog-field="${esc(field.name)}" data-admin-multiselect><summary aria-labelledby="${esc(id)}-label ${esc(id)}-value"${field.help ? ` aria-describedby="${esc(id)}-help"` : ''}><span id="${esc(id)}-value" data-multiselect-value>${esc(selected.join('、') || '请选择画面比例')}</span></summary><div class="admin-multiselect-menu" role="group" aria-labelledby="${esc(id)}-label">${field.options.map((option, index) => `<label class="admin-multiselect-option" for="${esc(id)}-${index}"><input id="${esc(id)}-${index}" type="checkbox" value="${esc(option)}" ${(field.value || []).includes(option) ? 'checked' : ''}><span>${esc(option)}</span></label>`).join('')}</div></details>${help}</div>`;
    }
    if (field.type === 'checkbox') return `<label class="admin-dialog-check" for="${esc(id)}"><input id="${esc(id)}" data-admin-dialog-field="${esc(field.name)}" type="checkbox" ${field.checked ? 'checked' : ''}><span><b>${esc(field.label)}</b>${field.help ? `<small>${esc(field.help)}</small>` : ''}</span></label>`;
    const attrs = [
      `id="${esc(id)}"`, `data-admin-dialog-field="${esc(field.name)}"`, `name="${esc(field.name)}"`,
      field.required ? 'required' : '', field.placeholder ? `placeholder="${esc(field.placeholder)}"` : '',
      field.maxLength !== undefined ? `maxlength="${esc(field.maxLength)}"` : '', field.min !== undefined ? `min="${esc(field.min)}"` : '',
      field.max !== undefined ? `max="${esc(field.max)}"` : '', field.step !== undefined ? `step="${esc(field.step)}"` : '',
      field.inputmode ? `inputmode="${esc(field.inputmode)}"` : '', field.autocapitalize ? `autocapitalize="${esc(field.autocapitalize)}"` : '',
      field.help ? `aria-describedby="${esc(id)}-help"` : '',
    ].filter(Boolean).join(' ');
    const control = field.type === 'select'
      ? `<select ${attrs}>${field.options.map(option => `<option value="${esc(option.value)}"${option.hint ? ` data-hint="${esc(option.hint)}"` : ''}${option.disabled ? ' disabled' : ''} ${String(option.value) === String(field.value) ? 'selected' : ''}>${esc(option.label)}</option>`).join('')}</select>`
      : field.type === 'textarea' ? `<textarea ${attrs}>${esc(field.value || '')}</textarea>`
        : `<input ${attrs} type="${esc(field.type || 'text')}" value="${esc(field.value ?? '')}" autocomplete="off" spellcheck="false">`;
    const presets = field.presets?.length ? `<span class="admin-dialog-presets" role="group" aria-label="${esc(field.label)}快捷填写">${field.presets.map(preset => `<button class="chip" type="button" data-admin-dialog-preset="${esc(field.name)}" data-value="${esc(preset.value)}" aria-pressed="${String(String(preset.value) === String(field.value ?? ''))}">${esc(preset.label)}</button>`).join('')}</span>` : '';
    return `<label class="admin-dialog-field${field.span === 'full' ? ' span-full' : ''}" for="${esc(id)}"><span>${esc(field.label)}${field.required ? '<span class="required" aria-hidden="true">*</span>' : ''}</span>${control}${presets}${help}</label>`;
  }

  function adminDialogFieldsMarkup(fields) {
    const renderedGroups = new Set();
    return fields.map(field => {
      if (!field.group) return adminDialogFieldMarkup(field);
      if (renderedGroups.has(field.group)) return '';
      renderedGroups.add(field.group);
      const children = fields.filter(item => item.group === field.group);
      return `<fieldset class="admin-dialog-number-group span-full"><legend>${esc(field.groupLabel)}</legend><div class="admin-dialog-number-row">${children.map(adminDialogFieldMarkup).join('')}</div><small>${esc(field.groupHelp)}</small></fieldset>`;
    }).join('');
  }

  function bindAdminMultiselects(body) {
    $$('[data-admin-multiselect]', body).forEach(dropdown => {
      const summary = $('summary', dropdown);
      const value = $('[data-multiselect-value]', dropdown);
      dropdown.onchange = () => { value.textContent = $$('input:checked', dropdown).map(input => input.value).join('、') || '请选择画面比例'; };
      summary.onclick = event => { if (summary.getAttribute('aria-disabled') === 'true') event.preventDefault(); };
      dropdown.onkeydown = event => {
        if (event.key === 'Escape' && dropdown.open) {
          event.preventDefault(); event.stopPropagation(); dropdown.open = false; summary.focus();
        }
      };
      dropdown.onfocusout = event => { if (event.relatedTarget && !dropdown.contains(event.relatedTarget)) dropdown.open = false; };
    });
  }

  function setAdminDialogBusy(busy) {
    const dialog = $('#adminDialog');
    dialog.setAttribute('aria-busy', busy ? 'true' : 'false');
    $$('[data-admin-multiselect]', dialog).forEach(dropdown => {
      if (busy) dropdown.open = false;
      const summary = $('summary', dropdown);
      summary.setAttribute('aria-disabled', String(busy));
      summary.tabIndex = busy ? -1 : 0;
    });
    $$('input,select,textarea,button[data-rich-command],button[data-rich-image],button[data-quick-amount],#adminDialogClose,#adminDialogCancel', dialog).forEach(control => { control.disabled = busy; });
    $$('[contenteditable]', dialog).forEach(editor => { editor.contentEditable = busy ? 'false' : 'true'; });
    const submit = $('#adminDialogSubmit');
    submit.disabled = busy;
    submit.innerHTML = busy ? `<span class="spinner" aria-hidden="true"></span><span>${esc(adminDialogBusyLabel)}</span>` : esc(adminDialogSubmitLabel);
  }

  function finishAdminDialog(result = null) {
    const dialog = $('#adminDialog');
    const resolver = adminDialogResolver;
    const restore = adminDialogRestoreFocus;
    adminDialogResolver = null;
    adminDialogRestoreFocus = null;
    adminDialogValidate = null;
    adminDialogSubmitHandler = null;
    setAdminDialogBusy(false);
    if (dialog.open) dialog.close();
    resolver?.(result);
    requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus({ preventScroll: true }); });
  }

  function showAdminDialog({ kicker = '', title, description = '', fields = [], html = '', submit = '保存', busyLabel = '保存中…', cancel = '取消', hideCancel = false, danger = false, tone = '', size = '', validate = null, onSubmit = null, onRender = null }) {
    if (adminDialogResolver) finishAdminDialog(null);
    const dialog = $('#adminDialog');
    dialog.classList.toggle('is-wide', size === 'wide');
    dialog.classList.toggle('is-narrow', size === 'narrow');
    const iconName = danger ? 'triangle' : tone === 'success' ? 'check' : tone === 'info' ? 'info' : '';
    const iconEl = $('#adminDialogIcon');
    iconEl.hidden = !iconName;
    iconEl.className = `admin-dialog-icon${danger ? ' is-danger' : ''}`;
    iconEl.innerHTML = iconName ? icon(iconName) : '';
    $('#adminDialogKicker').textContent = kicker;
    $('#adminDialogTitle').textContent = title;
    $('#adminDialogDescription').textContent = description;
    $('#adminDialogBody').innerHTML = html || adminDialogFieldsMarkup(fields);
    $('#adminDialogError').textContent = '';
    const submitButton = $('#adminDialogSubmit');
    submitButton.classList.toggle('btn-danger', danger);
    submitButton.classList.toggle('btn-primary', !danger);
    adminDialogSubmitLabel = submit;
    adminDialogBusyLabel = busyLabel;
    submitButton.textContent = submit;
    const cancelButton = $('#adminDialogCancel');
    cancelButton.textContent = cancel;
    cancelButton.hidden = hideCancel;
    adminDialogValidate = validate;
    adminDialogSubmitHandler = onSubmit;
    adminDialogRestoreFocus = document.activeElement;
    return new Promise(resolve => {
      adminDialogResolver = resolve;
      dialog.showModal();
      bindAdminMultiselects($('#adminDialogBody'));
      bindAdminDialogPresets($('#adminDialogBody'));
      onRender?.($('#adminDialogBody'));
      requestAnimationFrame(() => {
        const firstField = $('#adminDialogBody input:not([type="checkbox"]):not([hidden]),#adminDialogBody select,#adminDialogBody textarea,#adminDialogBody [contenteditable="true"]', dialog);
        (firstField || (danger ? cancelButton : submitButton)).focus();
      });
    });
  }

  // 快捷填写只是把模板值写进输入框，之后仍可继续手动修改；输入内容与模板一致时高亮对应按钮。
  function bindAdminDialogPresets(body) {
    const buttons = $$('[data-admin-dialog-preset]', body);
    for (const name of new Set(buttons.map(button => button.dataset.adminDialogPreset))) {
      const input = body.querySelector(`[name="${name}"]`);
      if (!input) continue;
      const group = buttons.filter(button => button.dataset.adminDialogPreset === name);
      const sync = () => group.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value === input.value.trim())));
      input.addEventListener('input', sync);
      group.forEach(button => button.addEventListener('click', event => {
        event.preventDefault();
        input.value = button.dataset.value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      }));
    }
  }

  function adminDialogValues() {
    return Object.fromEntries($$('[data-admin-dialog-field]', $('#adminDialogForm')).map(field => [field.dataset.adminDialogField, field.hasAttribute('data-admin-multiselect') ? $$('input:checked', field).map(input => input.value) : field.type === 'checkbox' ? field.checked : field.isContentEditable || field.hasAttribute('contenteditable') ? field.innerHTML : field.value]));
  }

  $('#adminDialog').addEventListener('pointerdown', event => {
    $$('[data-admin-multiselect][open]', $('#adminDialog')).forEach(dropdown => {
      if (!dropdown.contains(event.target)) dropdown.open = false;
    });
  });

  $('#adminDialogForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const values = adminDialogValues();
    const error = adminDialogValidate?.(values);
    if (error) { $('#adminDialogError').textContent = error; return; }
    if (!adminDialogSubmitHandler) { finishAdminDialog(values); return; }
    $('#adminDialogError').textContent = '';
    setAdminDialogBusy(true);
    try { const result = await adminDialogSubmitHandler(values); finishAdminDialog(result === undefined ? values : result); }
    catch (requestError) { setAdminDialogBusy(false); $('#adminDialogError').textContent = requestError.message || '保存失败，请重试。'; }
  });
  const dialogIsBusy = () => $('#adminDialog').getAttribute('aria-busy') === 'true';
  $('#adminDialogClose').onclick = $('#adminDialogCancel').onclick = () => { if (!dialogIsBusy()) finishAdminDialog(null); };
  $('#adminDialog').addEventListener('cancel', event => {
    event.preventDefault();
    // Esc 先关闭展开的下拉列表，再次按 Esc 才关闭弹窗。
    if (closeSelectPopup(true) || performance.now() < selectEscapeGuardUntil) return;
    if (!dialogIsBusy()) finishAdminDialog(null);
  });
  $('#adminDialog').addEventListener('close', () => { if (adminDialogResolver) finishAdminDialog(null); });
  $('#adminDialog').addEventListener('input', () => { if ($('#adminDialogError').textContent) $('#adminDialogError').textContent = ''; });

  /* ---------- 下拉选择 ---------- */
  // 原生 <select> 继续作为数据源（value、change 事件、表单取值都不变），只替换展示层和弹出列表。
  const nativeSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const nativeSelectIndex = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
  let selectSeq = 0;
  let openSelect = null;
  let selectEscapeGuardUntil = 0;

  function selectLabelText(select) {
    const label = select.closest('label') || (select.id ? document.querySelector(`label[for="${CSS.escape(select.id)}"]`) : null);
    if (!label) return select.getAttribute('aria-label') || '';
    const span = label.querySelector('.field-label') || [...label.children].find(child => child.tagName === 'SPAN' && !child.classList.contains('select-value'));
    const text = span ? span.textContent : [...label.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join('');
    return text.replace(/\*/g, '').trim();
  }

  function syncSelect(select) {
    const ui = select._ui; if (!ui) return;
    const option = select.options[nativeSelectIndex.get.call(select)];
    const text = option?.textContent.trim() || '请选择';
    ui.value.textContent = text;
    ui.value.title = text;
    ui.trigger.disabled = select.disabled;
    ui.trigger.setAttribute('aria-label', ui.label ? `${ui.label}：${text}` : text);
    if (openSelect?.select === select && select.disabled) closeSelectPopup();
  }

  function enhanceSelect(select) {
    if (select._ui || select.multiple || 'native' in select.dataset) return;
    const id = `adminSelect${++selectSeq}`;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', `${id}-list`);
    trigger.innerHTML = `<span class="select-value"></span>${icon('chevronDown', 'select-chevron')}`;
    select.classList.add('select-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.after(trigger);
    select._ui = { id, trigger, value: trigger.firstElementChild, label: selectLabelText(select) };
    // 代码里直接改 select.value（重置筛选、回滚失败操作等）时，同步更新展示文字。
    Object.defineProperty(select, 'value', { configurable: true, get() { return nativeSelectValue.get.call(this); }, set(value) { nativeSelectValue.set.call(this, value); syncSelect(this); } });
    Object.defineProperty(select, 'selectedIndex', { configurable: true, get() { return nativeSelectIndex.get.call(this); }, set(value) { nativeSelectIndex.set.call(this, value); syncSelect(this); } });
    new MutationObserver(() => syncSelect(select)).observe(select, { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true });
    select.addEventListener('change', () => syncSelect(select));
    select.addEventListener('focus', () => trigger.focus());
    trigger.addEventListener('click', () => { if (openSelect?.select === select) closeSelectPopup(true); else openSelectPopup(select); });
    trigger.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); openSelectPopup(select); }
    });
    syncSelect(select);
  }

  function selectItems(select) {
    const items = [];
    [...select.children].forEach(node => {
      if (node.tagName === 'OPTGROUP') { items.push({ group: node.label }); [...node.children].forEach(option => items.push({ option })); }
      else if (node.tagName === 'OPTION') items.push({ option: node });
    });
    return items;
  }

  function renderSelectOptions(query = '') {
    const current = openSelect; if (!current) return;
    const needle = query.trim().toLowerCase();
    let html = '';
    let pendingGroup = '';
    current.visible = [];
    current.items.forEach(item => {
      if (item.group !== undefined) { pendingGroup = item.group; return; }
      const option = item.option;
      const text = option.textContent.trim();
      const hint = option.dataset.hint || '';
      if (needle && !`${text} ${hint} ${option.value}`.toLowerCase().includes(needle)) return;
      if (pendingGroup) { html += `<div class="select-group" role="presentation">${esc(pendingGroup)}</div>`; pendingGroup = ''; }
      const index = current.visible.push(option) - 1;
      const selected = option.selected;
      html += `<div class="select-option${selected ? ' is-selected' : ''}${option.disabled ? ' is-disabled' : ''}" role="option" id="${current.id}-opt-${index}" data-index="${index}" aria-selected="${String(selected)}"${option.disabled ? ' aria-disabled="true"' : ''}><span class="select-option-text"><span>${esc(text)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</span>${selected ? icon('checkMark') : ''}</div>`;
    });
    current.list.innerHTML = html || '<div class="select-empty">没有匹配的选项</div>';
    const selectedIndex = current.visible.findIndex(option => option.selected);
    setSelectActive(needle || selectedIndex < 0 ? nextEnabledIndex(-1, 1) : selectedIndex);
  }

  function nextEnabledIndex(from, step) {
    const options = openSelect?.visible || [];
    for (let index = from + step; index >= 0 && index < options.length; index += step) if (!options[index].disabled) return index;
    return from;
  }

  function setSelectActive(index) {
    const current = openSelect; if (!current) return;
    current.active = index;
    $$('.select-option', current.list).forEach(node => node.classList.toggle('is-active', Number(node.dataset.index) === index));
    const activeNode = $(`#${current.id}-opt-${index}`, current.list);
    const owner = current.search || current.list;
    if (activeNode) { owner.setAttribute('aria-activedescendant', activeNode.id); activeNode.scrollIntoView({ block: 'nearest' }); }
    else owner.removeAttribute('aria-activedescendant');
  }

  function commitSelectOption(index) {
    const current = openSelect; if (!current) return;
    const option = current.visible[index];
    if (!option || option.disabled) return;
    const { select } = current;
    const changed = nativeSelectValue.get.call(select) !== option.value;
    closeSelectPopup(true);
    if (!changed) return;
    nativeSelectValue.set.call(select, option.value);
    syncSelect(select);
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function positionSelectPopup() {
    const current = openSelect; if (!current) return;
    const { select, popup } = current;
    if (!select.isConnected) { closeSelectPopup(); return; }
    const rect = select._ui.trigger.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight) { closeSelectPopup(); return; }
    const gap = 6;
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft || 0) + 8;
    const top = (viewport?.offsetTop || 0) + 8;
    const right = left + (viewport?.width || innerWidth) - 16;
    const bottom = top + (viewport?.height || innerHeight) - 16;
    const width = Math.min(Math.max(rect.width, 200), right - left);
    popup.style.minWidth = `${width}px`;
    popup.style.maxWidth = `${Math.min(right - left, Math.max(width, 420))}px`;
    const below = bottom - rect.bottom - gap;
    const above = rect.top - gap - top;
    const openUp = below < 240 && above > below;
    popup.style.maxHeight = `${Math.max(0, Math.min(340, bottom - top, Math.max(140, openUp ? above : below)))}px`;
    popup.classList.toggle('is-up', openUp);
    popup.style.left = `${Math.max(left, Math.min(rect.left, right - popup.offsetWidth))}px`;
    popup.style.top = `${Math.max(top, Math.min(openUp ? rect.top - gap - popup.offsetHeight : rect.bottom + gap, bottom - popup.offsetHeight))}px`;
  }

  function openSelectPopup(select) {
    if (select.disabled || !select._ui) return;
    closeSelectPopup();
    const ui = select._ui;
    const items = selectItems(select);
    const searchable = items.filter(item => item.option).length > 8;
    const popup = document.createElement('div');
    popup.className = 'select-popup';
    popup.setAttribute('popover', 'manual');
    popup.innerHTML = `${searchable ? `<div class="select-search">${icon('search')}<input type="text" placeholder="搜索选项" aria-label="搜索选项" aria-controls="${ui.id}-list" autocomplete="off" spellcheck="false"></div>` : ''}<div class="select-list" role="listbox" id="${ui.id}-list" tabindex="-1" aria-label="${esc(ui.label || '选项')}"></div>`;
    // 在弹窗内时挂到 dialog 里，避免被模态层遮挡；popover 进入顶层后不会被表格或面板裁切。
    (select.closest('dialog') || document.body).append(popup);
    openSelect = { select, popup, items, id: ui.id, list: $('.select-list', popup), search: $('.select-search input', popup), visible: [], active: -1, typed: '', typedAt: 0 };
    renderSelectOptions();
    popup.classList.add('is-open');
    try { popup.showPopover?.(); } catch {}
    positionSelectPopup();
    ui.trigger.setAttribute('aria-expanded', 'true');
    ui.trigger.classList.add('is-open');
    // 触屏先浏览选项，点击搜索框后再弹出键盘。
    (openSelect.search && !window.matchMedia('(pointer: coarse)').matches ? openSelect.search : openSelect.list).focus({ preventScroll: true });
    if (openSelect.active >= 0) $(`#${ui.id}-opt-${openSelect.active}`, openSelect.list)?.scrollIntoView({ block: 'nearest' });

    popup.addEventListener('mousedown', event => { if (event.target !== openSelect?.search) event.preventDefault(); });
    popup.addEventListener('mousemove', event => { const node = event.target.closest('.select-option:not(.is-disabled)'); if (node && Number(node.dataset.index) !== openSelect?.active) setSelectActive(Number(node.dataset.index)); });
    popup.addEventListener('click', event => { const node = event.target.closest('.select-option'); if (node) commitSelectOption(Number(node.dataset.index)); });
    openSelect.search?.addEventListener('input', event => renderSelectOptions(event.target.value));
    popup.addEventListener('keydown', event => {
      const current = openSelect; if (!current) return;
      const last = current.visible.length - 1;
      if (event.key === 'ArrowDown') { event.preventDefault(); setSelectActive(nextEnabledIndex(current.active, 1)); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); setSelectActive(nextEnabledIndex(current.active, -1)); }
      else if (event.key === 'Home' && !current.search) { event.preventDefault(); setSelectActive(nextEnabledIndex(-1, 1)); }
      else if (event.key === 'End' && !current.search) { event.preventDefault(); setSelectActive(nextEnabledIndex(last + 1, -1)); }
      else if (event.key === 'PageDown') { event.preventDefault(); setSelectActive(Math.min(last, current.active + 6)); }
      else if (event.key === 'PageUp') { event.preventDefault(); setSelectActive(Math.max(0, current.active - 6)); }
      else if (event.key === 'Enter' || (event.key === ' ' && !current.search)) { event.preventDefault(); commitSelectOption(current.active); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); selectEscapeGuardUntil = performance.now() + 150; closeSelectPopup(true); }
      else if (event.key === 'Tab') { event.preventDefault(); closeSelectPopup(true); }
      else if (!current.search && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // 未显示搜索框时支持键入首字母快速定位。
        const now = performance.now();
        current.typed = (now - current.typedAt < 600 ? current.typed : '') + event.key.toLowerCase();
        current.typedAt = now;
        const match = current.visible.findIndex(option => !option.disabled && option.textContent.trim().toLowerCase().startsWith(current.typed));
        if (match >= 0) setSelectActive(match);
      }
    });
  }

  function closeSelectPopup(focusTrigger = false) {
    const current = openSelect;
    if (!current) return false;
    openSelect = null;
    try { if (current.popup.matches(':popover-open')) current.popup.hidePopover(); } catch {}
    current.popup.remove();
    const trigger = current.select._ui?.trigger;
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.classList.remove('is-open');
    if (focusTrigger && trigger?.isConnected) trigger.focus({ preventScroll: true });
    return true;
  }

  function enhanceSelects(root = document) { root.querySelectorAll?.('select:not(.select-native)').forEach(enhanceSelect); }
  new MutationObserver(records => {
    if (openSelect && !openSelect.select.isConnected) closeSelectPopup();
    records.forEach(record => record.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.tagName === 'SELECT') enhanceSelect(node); else enhanceSelects(node);
    }));
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', event => {
    if (!openSelect) return;
    if (openSelect.popup.contains(event.target) || openSelect.select._ui.trigger.contains(event.target)) return;
    closeSelectPopup();
  }, true);
  document.addEventListener('scroll', event => { if (openSelect && !openSelect.popup.contains(event.target)) positionSelectPopup(); }, true);
  window.addEventListener('resize', () => positionSelectPopup());
  window.visualViewport?.addEventListener('resize', positionSelectPopup);
  window.visualViewport?.addEventListener('scroll', positionSelectPopup);
  window.addEventListener('blur', () => closeSelectPopup());
  enhanceSelects();

  /* ---------- 会话、导航 ---------- */
  function showLogin(message = '') {
    logDrawer.close();
    disposeLogHeader();
    clearTimeout(logRefreshTimer);
    if (adminDialogResolver) finishAdminDialog(null);
    state.csrf = '';
    state.admin = null;
    state.view = '';
    $('#adminApp').classList.add('hidden');
    $('#adminLogin').classList.remove('hidden');
    $('#loginError').textContent = message;
    $('#loginPassword').value = '';
    document.title = 'GuGu 管理后台';
    requestAnimationFrame(() => ($('#loginUsername').value ? $('#loginPassword') : $('#loginUsername')).focus());
  }

  async function api(path, options = {}) {
    const { timeout = 20000, skipAuthRedirect = false, ...requestOptions } = options;
    try {
      return await requestApi(path, { ...requestOptions, timeoutMs: timeout });
    } catch (error) {
      if (error.status === 401 && !skipAuthRedirect && path !== '/api/admin/auth/login') showLogin('登录已过期，请重新登录。');
      throw error;
    }
  }

  const loaders = { textModels:async()=>{const {loadTextModels}=await import('./features/admin/text-models.js?v=5');return loadTextModels({root:$('#view-textModels'),api,esc,toast,pageHead,showAdminDialog});}, overview: loadOverview, users: loadUsers, orders: loadOrders, invites: loadInvites, trialCodes:async()=>{const {loadTrialCodes}=await import('./features/admin/trial-codes.js?v=1');return loadTrialCodes({root:$('#view-trialCodes'),api,esc,toast,pageHead,showAdminDialog,icon,date,idText,copyText});}, announcements: loadAnnouncements, feedback: loadFeedback, precheck: loadPrecheck, models: loadModels, credentials: loadCredentials, issues: loadIssues, logs: loadLogs };
  const viewFromHash = () => { const name = location.hash.replace(/^#\/?/, ''); return loaders[name] ? name : 'overview'; };
  function scrollAdminToTop() {
    const scroller = document.scrollingElement || document.documentElement;
    scroller.scrollTop = 0;
    scroller.scrollLeft = 0;
  }
  function navigate(name) {
    if (!loaders[name]) return;
    if (location.hash !== `#/${name}`) history.pushState(null, '', `#/${name}`);
    showView(name);
  }
  function showView(name, { force = false } = {}) {
    if (!loaders[name]) return;
    if (state.view === name && !force) return;
    disposeLogHeader();
    logDrawer.close();
    if (name === 'models') {
      for (const panel of $$('#view-models [role="tabpanel"]')) delete panel.dataset.nextIssue;
    }
    if (name === 'users') resetPager('users');
    if (name === 'orders') resetPager('orders');
    if (name === 'invites') resetPager('invites');
    if (name === 'logs') resetPager('log');
    if (name === 'issues') resetPager('issues');
    clearTimeout(logRefreshTimer);
    state.view = name;
    scrollAdminToTop();
    document.title = `${viewTitles[name]} · GuGu 管理后台`;
    $$('.nav').forEach(button => {
      const active = button.dataset.view === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    $$('.view').forEach(view => view.classList.toggle('hidden', view.id !== `view-${name}`));
    loaders[name]();
  }
  function enterApp(result) {
    state.csrf = result.csrfToken;
    state.admin = result.admin;
    const name = result.admin?.username || '管理员';
    $('#adminName').textContent = name;
    $('#adminAvatar').textContent = String(name).trim().slice(0, 1).toUpperCase() || 'A';
    $('#adminLogin').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    state.logUnread = {};
    showView(viewFromHash(), { force: true });
    refreshLogUnread();
  }

  // 全局委托：复制、页面跳转。
  document.addEventListener('click', event => {
    const copy = event.target.closest('[data-copy]');
    if (copy) { event.preventDefault(); copyText(copy.dataset.copy, copy.dataset.copyLabel || '内容'); return; }
    const jump = event.target.closest('[data-jump]');
    if (jump) {
      if (jump.dataset.logCategory) { state.logCategory = jump.dataset.logCategory; state.filters.logs.status = jump.dataset.logStatus || ''; }
      if (jump.dataset.modelsTab) state.modelsTab = jump.dataset.modelsTab;
      state.view = '';
      navigate(jump.dataset.jump);
    }
  });
  // 按 “/” 快速聚焦当前页面的搜索框。
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || $('#adminDialog').open) return;
    const target = event.target;
    if (target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
    const search = $(`#view-${state.view} [data-search]`);
    if (search) { event.preventDefault(); search.focus(); search.select?.(); }
  });
  window.addEventListener('popstate', () => { if (state.admin) showView(viewFromHash()); });

  /* ---------- 总览 ---------- */
  const overviewRanges = [['all', '全部'], ['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天']];
  async function loadOverview() {
    const root = $('#view-overview');
    root.innerHTML = pageHead('overviewTitle', '总览', '平台用户、积分、生成任务与待处理事项', `${segmented('overviewRange', overviewRanges, state.overviewRange, '统计时间范围')}${refreshButton('overview')}`) + `<div id="overviewBody">${skeletonMarkup(8)}</div>`;
    bindRefresh($('[data-refresh="overview"]', root), fetchOverview);
    $$('[data-seg="overviewRange"]', root).forEach(button => button.onclick = () => {
      state.overviewRange = button.dataset.value;
      $$('[data-seg="overviewRange"]', root).forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      fetchOverview();
    });
    await fetchOverview();
  }

  async function fetchOverview() {
    const body = $('#overviewBody'); if (!body) return;
    const token = nextRequest('overview');
    const refresh = $('[data-refresh="overview"]');
    setButtonBusy(refresh, true, '刷新中…');
    markLoading(body);
    const params = new URLSearchParams();
    const from = rangeStart(state.overviewRange);
    if (from) { params.set('from', inputToIso(from)); params.set('to', new Date().toISOString()); }
    const rangeLabel = overviewRanges.find(([key]) => key === state.overviewRange)?.[1] || '全部';
    try {
      const query = params.toString() ? `?${params}` : '';
      const [data, insights] = await Promise.all([api(`/api/admin/overview${query}`), api(`/api/admin/insights${query}`)]);
      if (isStale('overview', token)) return;
      const exceptions = Number(data.exceptions.reconcile || 0) + Number(data.exceptions.refundFailed || 0);
      const finished = Number(data.generations.completed || 0) + Number(data.generations.failed || 0);
      const successRate = finished ? Math.round((Number(data.generations.completed || 0) / finished) * 1000) / 10 : null;
      const availableRate = Number(data.credits.balance) > 0 ? Math.max(0, Math.min(100, (1 - Number(data.credits.held || 0) / Number(data.credits.balance)) * 100)) : 100;
      body.innerHTML = `
        <div class="cards">
          <button class="stat" type="button" data-jump="users"><span class="stat-head">用户总数<span class="stat-icon">${icon('users')}</span></span><strong>${money(data.users.total)}</strong><span class="stat-sub">正常 ${money(data.users.active)} · 已停用 ${money(data.users.disabled)}</span></button>
          <button class="stat tone-info" type="button" data-jump="logs" data-log-category="credits"><span class="stat-head">积分余额<span class="stat-icon">${icon('wallet')}</span></span><strong>${money(data.credits.balance)}</strong><span class="stat-sub">冻结 ${money(data.credits.held)} · 消耗（${esc(rangeLabel)}）${money(data.credits.spent)}</span></button>
          <button class="stat tone-success" type="button" data-jump="logs" data-log-category="generations"><span class="stat-head">生成任务（${esc(rangeLabel)}）<span class="stat-icon">${icon('activity')}</span></span><strong>${money(data.generations.total)}</strong><span class="stat-sub">完成 ${money(data.generations.completed)} · 失败 ${money(data.generations.failed)} · 进行中 ${money(data.generations.pending)}</span></button>
          <button class="stat ${exceptions ? 'tone-danger' : 'tone-warn'}" type="button" data-jump="logs" data-log-category="system"><span class="stat-head">待处理异常<span class="stat-icon">${icon('triangle')}</span></span><strong>${money(exceptions)}</strong><span class="stat-sub">待核账 ${money(data.exceptions.reconcile)} · 退款失败 ${money(data.exceptions.refundFailed)}</span></button>
        </div>
        <div class="overview-grid">
          <section class="overview-card"><h3>任务质量</h3><p>${esc(rangeLabel)}内已结束任务的成功率</p>
            <div class="meter-caption"><span>成功率</span><b>${successRate === null ? '暂无数据' : `${successRate}%`}</b></div>
            <div class="meter${successRate !== null && successRate < 90 ? ' is-warn' : ''}"><span style="width:${successRate ?? 0}%"></span></div>
            <div class="kv-list" style="margin-top:10px"><div class="kv-row"><span>已完成</span><strong>${money(data.generations.completed)}</strong></div><div class="kv-row"><span>失败</span><strong>${money(data.generations.failed)}</strong></div><div class="kv-row"><span>排队 / 运行中</span><strong>${money(data.generations.pending)}</strong></div></div>
          </section>
          <section class="overview-card"><h3>账务与系统</h3><p>需要人工关注的事项</p>
            <div class="meter-caption"><span>可用积分占比</span><b>${Math.round(availableRate)}%</b></div>
            <div class="meter is-brand"><span style="width:${availableRate}%"></span></div>
            <div class="kv-list" style="margin-top:10px"><div class="kv-row"><span>待核账</span>${Number(data.exceptions.reconcile) ? pill(`${money(data.exceptions.reconcile)} 项`, 'warn') : pill('无', 'ok')}</div><div class="kv-row"><span>退款失败</span>${Number(data.exceptions.refundFailed) ? pill(`${money(data.exceptions.refundFailed)} 项`, 'bad') : pill('无', 'ok')}</div><div class="kv-row"><span>未处理异常</span>${Number(data.exceptions.openIssues) ? `<button class="btn btn-sm" type="button" data-jump="issues">查看 ${money(data.exceptions.openIssues)} 个</button>` : pill('无', 'ok')}</div></div>
          </section>
          <section class="overview-card"><h3>常用操作</h3><p>快速进入高频管理页面</p>
            <div class="shortcut-list">
              <button class="shortcut" type="button" data-jump="users">${icon('users')}查找用户或调整积分</button>
              <button class="shortcut" type="button" data-jump="orders">${icon('card')}查看付费订单</button>
              <button class="shortcut" type="button" data-jump="models" data-models-tab="routes">${icon('box')}检查模型线路</button>
              <button class="shortcut" type="button" data-jump="invites">${icon('ticket')}创建兑换码</button>
              <button class="shortcut" type="button" data-jump="announcements">${icon('megaphone')}发布消息通知</button>
            </div>
          </section>
        </div>
        ${insightsMarkup(insights, rangeLabel)}
        <p class="muted" style="margin:14px 2px 0">数据更新于 ${esc(new Date().toLocaleTimeString('zh-CN', { hour12: false }))}；用户数与积分余额为当前值，任务与消耗按所选时间范围统计。</p>`;
      doneLoading(body);
    } catch (error) {
      if (isStale('overview', token)) return;
      doneLoading(body);
      body.innerHTML = errorMarkup(error.message, 'overview');
      bindRetry(body, 'overview', fetchOverview);
    } finally {
      if (!isStale('overview', token)) setButtonBusy(refresh, false);
    }
  }

  const seconds = value => value === null || value === undefined ? '—' : value < 60 ? `${value} 秒` : `${Math.floor(value / 60)} 分 ${value % 60} 秒`;
  const yuanText = value => value === null || value === undefined ? '—' : `¥${money(value)}`;
  function funnelStep(label, count, rate, hint) {
    return `<div class="funnel-step"><div class="meter-caption"><span>${esc(label)}</span><b>${money(count)}${rate === null || rate === undefined ? '' : ` · ${percent(rate)}`}</b></div>
      <div class="meter is-brand"><span style="width:${rate ?? 0}%"></span></div>${hint ? `<p class="muted">${esc(hint)}</p>` : ''}</div>`;
  }
  function insightsMarkup({ funnel, models }, rangeLabel) {
    const funnelBody = funnel.registered ? `<div class="funnel-grid">
        ${funnelStep('注册', funnel.registered, 100)}
        ${funnelStep('提交过生成', funnel.generated, funnel.generatedRate)}
        ${funnelStep('拿到过成品', funnel.succeeded, funnel.succeededRate)}
        ${funnelStep('付过费', funnel.paid, funnel.paidRate)}
        ${funnelStep('7 日内回来再用', funnel.returned, funnel.returnedRate, `只统计注册满 7 天的 ${money(funnel.returnEligible)} 人`)}
      </div>` : emptyMarkup('所选时间内没有新注册用户');
    const modelRows = models.map(item => `<tr>
        <td><div class="cell-stack"><b>${esc(routeModelLabels[item.modelId] || item.modelId)}</b>${routeModelLabels[item.modelId] ? idText(item.modelId, '模型 ID') : ''}</div></td>
        <td class="num">${money(item.total)}</td>
        <td>${item.successRate === null ? '—' : pill(percent(item.successRate), item.successRate < 80 ? 'bad' : item.successRate < 90 ? 'warn' : 'ok')}<span class="detail">失败 ${money(item.failed)}${item.pending ? ` · 进行中 ${money(item.pending)}` : ''}</span></td>
        <td class="num">${seconds(item.avgSeconds)}</td>
        <td class="num">${yuanText(item.revenueYuan)}</td>
        <td class="num">${item.costYuan === null ? '<span class="muted">未录入</span>' : `${yuanText(item.costYuan)}${item.costCoverage !== null && item.costCoverage < 100 ? `<span class="detail">覆盖 ${percent(item.costCoverage)} 的成品</span>` : ''}`}</td>
        <td class="num">${item.grossProfitYuan === null ? '—' : `${yuanText(item.grossProfitYuan)}<span class="detail">${percent(item.grossMarginRate)}</span>`}</td>
      </tr>`).join('');
    return `
      <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>新用户转化（${esc(rangeLabel)}注册）</h3><p>按注册时间圈定用户，看各自走到了哪一步；比例都以注册人数为基数</p></div></header>${funnelBody}</section>
      <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>模型表现（${esc(rangeLabel)}）</h3><p>收入按成品实际扣除的积分折算（10 积分 = 1 元，含赠送积分）；成本取提交时线路登记的上游价格，未走线路的模型没有成本数据</p></div></header>
        ${models.length ? `<div class="table-wrap"><table aria-label="模型表现"><thead><tr><th>模型</th><th class="num">任务</th><th>成功率</th><th class="num">平均耗时</th><th class="num">收入</th><th class="num">上游成本</th><th class="num">毛利</th></tr></thead><tbody>${modelRows}</tbody></table></div>` : emptyMarkup('所选时间内没有生成任务')}</section>`;
  }

  /* ---------- 用户 ---------- */
  async function loadUsers() {
    const root = $('#view-users');
    const filters = state.filters.users;
    root.innerHTML = pageHead('usersTitle', '用户管理', '查询账号、余额与消耗，处理积分调账和账号状态', `${refreshButton('users')}<button class="btn btn-primary" id="addUser" type="button">${icon('plus')}新建账号</button>`) + `
      <div class="panel">
        <form id="userFilters" class="toolbar" role="search">
          <label class="field is-wide"><span class="field-label">搜索</span><span class="search-input">${icon('search')}<input id="userQuery" data-search value="${esc(filters.query)}" placeholder="备注名、用户名、昵称、手机号或完整用户 ID（按 / 快速聚焦）" autocomplete="off" spellcheck="false"></span></label>
          <label class="field"><span class="field-label">账号状态</span><select id="userStatus"><option value="">全部状态</option><option value="active">正常</option><option value="disabled">已停用</option></select></label>
          <label class="field"><span class="field-label">角色</span><select id="userRole"><option value="">全部角色</option><option value="user">普通用户</option><option value="admin">管理员</option></select></label>
          <label class="field"><span class="field-label">排序</span><select id="userSort"><option value="">注册时间</option><option value="balance">当前余额</option><option value="spent">累计消耗</option><option value="active">最近活跃</option></select></label>
          <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
        </form>
        <div id="userTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    $('#userStatus').value = filters.status;
    $('#userRole').value = filters.role;
    $('#userSort').value = filters.sort;
    const apply = () => { filters.query = $('#userQuery').value.trim(); filters.status = $('#userStatus').value; filters.role = $('#userRole').value; filters.sort = $('#userSort').value; resetPager('users'); fetchUsers(); };
    $('#userFilters').onsubmit = event => { event.preventDefault(); apply(); };
    $('#userQuery').addEventListener('input', debounce(apply, 400));
    $('#userStatus').onchange = $('#userRole').onchange = $('#userSort').onchange = apply;
    $('[data-reset]', root).onclick = () => { $('#userQuery').value = ''; $('#userStatus').value = ''; $('#userRole').value = ''; $('#userSort').value = ''; apply(); };
    bindRefresh($('[data-refresh="users"]', root), fetchUsers);
    $('#addUser').onclick = showCreateUser;
    await fetchUsers();
  }

  async function showCreateUser() {
    const created = await showAdminDialog({
      title: '新建账号',
      description: '用手机号作为登录账号，无需短信验证。之后用这个手机号收验证码登录，进入的也是同一个账号。',
      submit: '创建账号',
      busyLabel: '创建中…',
      fields: [
        { name: 'phone', label: '手机号', type: 'text', value: '', placeholder: '11 位手机号', inputmode: 'numeric', required: true },
        { name: 'password', label: '登录密码', type: 'text', value: '', placeholder: '留空自动生成', help: '8–128 位。留空会自动生成 12 位密码。' },
        { name: 'adminNote', label: '备注', type: 'textarea', value: '', placeholder: '例如这个账号给谁使用，仅管理员可见。' },
      ],
      validate: values => {
        const phone = String(values.phone).trim().replace(/[\s-]/g, '').replace(/^\+?86(?=1\d{10}$)/, '');
        if (!/^1[3-9]\d{9}$/.test(phone)) return '请输入正确的 11 位手机号。';
        const password = String(values.password);
        if (password && (password.length < 8 || password.length > 128)) return '密码长度需为 8–128 位。';
        return null;
      },
      onSubmit: async values => {
        const password = String(values.password);
        const result = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ phone: String(values.phone).trim(), password, adminNote: values.adminNote }) });
        return { ...result, password: result.password || password };
      },
    });
    if (!created?.user) return;
    resetPager('users');
    void fetchUsers();
    const account = created.user.username;
    const login = `账号：${account}\n密码：${created.password}`;
    await showAdminDialog({
      title: '账号已创建',
      description: '请把账号和密码发给使用者。关闭后不会再显示这个密码。',
      tone: 'success', submit: '完成', hideCancel: true,
      html: `<label class="field span-full"><span class="field-label">登录信息</span><textarea id="createdUserLogin" rows="2" readonly spellcheck="false">${esc(login)}</textarea></label><div class="span-full"><button id="copyCreatedUserLogin" class="btn btn-primary" type="button">复制账号和密码</button></div>`,
      onRender: () => { $('#copyCreatedUserLogin').onclick = () => { void copyText(login, '账号和密码'); }; },
    });
  }

  async function fetchUsers() {
    const table = $('#userTable'); if (!table) return;
    const filters = state.filters.users;
    const token = nextRequest('users');
    const params = new URLSearchParams({ limit: '50' });
    if (filters.query) params.set('query', filters.query);
    if (filters.status) params.set('status', filters.status);
    if (filters.role) params.set('role', filters.role);
    if (filters.sort) params.set('sort', filters.sort);
    if (currentCursor('users')) params.set('cursor', currentCursor('users'));
    markLoading(table);
    try {
      const data = await api(`/api/admin/users?${params}`);
      if (isStale('users', token)) return;
      const items = data.items || [];
      const filtered = filters.query || filters.status || filters.role;
      table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="用户列表"><thead><tr><th>用户</th><th>状态</th><th class="is-num">当前余额</th><th class="is-num">可用</th><th class="is-num">冻结</th><th class="is-num">累计消耗</th><th>最近活跃</th><th>注册时间</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(user => `<tr>
          <td><div class="cell-user"><span class="avatar" aria-hidden="true">${initial(adminName(user))}</span><div class="cell-stack"><span><button class="link-button" type="button" data-user-detail="${esc(user.id)}" title="查看用户详情">${userIdentity(user)}</button>${user.role === 'admin' ? ' <span class="tag is-brand">管理员</span>' : ''}${user.modelDiscountCount ? ` <span class="tag is-brand" title="已为 ${user.modelDiscountCount} 个模型分辨率设置折扣">折扣</span>` : ''}</span>${user.adminAlias ? `<span class="user-original-name" title="用户资料">${originalIdentity(user)}</span>` : ''}${idText(user.id, '用户 ID')}</div></div></td>
          <td>${badge(user.status)}</td>
          <td class="is-num"><b>${money(user.credits)}</b></td>
          <td class="is-num">${money(user.available)}</td>
          <td class="is-num">${Number(user.held) ? `<span class="warn-text">${money(user.held)}</span>` : money(user.held)}</td>
          <td class="is-num">${money(user.totalSpent)}</td>
          <td>${date(user.lastActiveAt)}</td>
          <td>${date(user.createdAt)}</td>
          <td class="is-actions"><div class="actions"><button class="btn btn-sm" data-user-detail="${esc(user.id)}" type="button">详情</button><button class="btn btn-sm" data-user-adjust="${esc(user.id)}" type="button">调账</button><button class="btn btn-sm" data-user-discount="${esc(user.id)}" type="button">折扣</button>${user.status === 'active' ? `<button class="btn btn-sm btn-danger-ghost" data-user-disable="${esc(user.id)}" type="button">停用</button>` : `<button class="btn btn-sm" data-user-enable="${esc(user.id)}" type="button">启用</button>`}</div></td>
        </tr>`).join('')}</tbody></table></div>${pageControls('users', data.total, data.nextCursor, items.length)}`
        : emptyMarkup(filtered ? '没有符合条件的用户' : '还没有用户', filtered ? '换个关键词，或清除状态和角色筛选后再试。' : '用户注册后会显示在这里。', filtered ? '<button class="btn btn-sm" type="button" data-empty-reset>清除筛选</button>' : '');
      doneLoading(table);
      const findUser = id => items.find(item => item.id === id);
      $$('[data-user-detail]', table).forEach(button => button.onclick = () => showUser(button.dataset.userDetail));
      $$('[data-user-adjust]', table).forEach(button => button.onclick = () => showCreditAdjustment(button.dataset.userAdjust, findUser(button.dataset.userAdjust)));
      $$('[data-user-discount]', table).forEach(button => button.onclick = () => showModelDiscounts(findUser(button.dataset.userDiscount)));
      $$('[data-user-disable]', table).forEach(button => button.onclick = () => changeUser(findUser(button.dataset.userDisable), 'disable'));
      $$('[data-user-enable]', table).forEach(button => button.onclick = () => changeUser(findUser(button.dataset.userEnable), 'enable'));
      $('[data-empty-reset]', table)?.addEventListener('click', () => $('#view-users [data-reset]')?.click());
      bindPageControls(table, 'users', fetchUsers, data.nextCursor);
    } catch (error) {
      if (isStale('users', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'users');
      bindRetry(table, 'users', fetchUsers);
    }
  }

  function userDetailHtml(user) {
    const credits = (user.recentCredits || []).slice(0, 6).map(entry => {
      const amount = entry.amount !== undefined ? Number(entry.amount) : null;
      const discount = Number(entry.discountBp) > 0 ? ` <span class="tag is-brand" title="原价 ${money(Number(entry.originalAmountMicro || 0) / 1e6)}">${discountLabel(Number(entry.discountBp) / 10000)}</span>` : '';
      return `<div class="user-recent-item"><span>${esc(entry.note || entry.reasonCode || entry.type || '积分流水')}${discount}</span><span>${amount !== null ? `<b class="${amount < 0 ? 'danger-text' : 'success-text'}">${amount >= 0 ? '+' : ''}${money(amount)}</b> · ` : ''}${date(entry.createdAt || entry.created_at)}</span></div>`;
    }).join('');
    const generations = (user.recentGenerations || []).slice(0, 6).map(item => `<div class="user-recent-item"><span>${badge(item.status)}<span>${esc(item.modelId || item.type || item.id)}</span></span><span>${date(item.createdAt)}</span></div>`).join('');
    const name = adminName(user) || 'U';
    const profile = [['用户名', user.username], ['昵称', user.nickname], ['手机号', user.phoneNumber]].map(([label, value]) => `<div class="user-profile-item"><small>${label}</small><span>${value ? esc(value) : '<span class="muted">—</span>'}</span>${value ? copyButton(value, label) : ''}</div>`).join('');
    return `<div class="user-detail-identity"><span class="avatar is-lg" aria-hidden="true">${initial(name)}</span><div class="user-detail-identity-main"><strong>${userIdentity(user)}</strong><span class="user-detail-status">${badge(user.status)}${user.role === 'admin' ? '<span class="tag is-brand">管理员</span>' : ''}<span>注册于 ${date(user.createdAt)}</span>${user.lastActiveAt ? `<span>最近活跃 ${date(user.lastActiveAt)}</span>` : ''}</span>${idText(user.id, '用户 ID')}</div></div>
      <div class="user-detail-grid">
        <div class="user-detail-metric"><small>当前余额</small><strong>${money(user.credits)}</strong></div>
        <div class="user-detail-metric"><small>可用余额</small><strong>${money(user.available)}</strong></div>
        <div class="user-detail-metric"><small>冻结积分</small><strong>${money(user.held)}</strong></div>
        <div class="user-detail-metric"><small>累计消耗</small><strong>${money(user.totalSpent)}</strong></div>
        <div class="user-detail-metric"><small>生成任务</small><strong>${money(user.generations)}</strong></div>
        <div class="user-detail-metric"><small>积分流水</small><strong>${money(user.creditEntries)}</strong></div>
        <div class="user-detail-metric"><small>LLM 调用</small><strong>${money(user.llmUsage)}</strong></div>
        <div class="user-detail-metric"><small>历史注册来源</small><strong title="${esc(user.inviteCode || '')}">${esc(user.inviteCode || '—')}</strong></div>
      </div>
      <div class="user-alias"><h3><label for="adminUserAlias">备注名</label></h3><div class="user-alias-row"><input id="adminUserAlias" class="input" type="text" maxlength="40" placeholder="仅管理员可见，留空则显示用户自己的昵称或用户名" autocomplete="off" value="${esc(user.adminAlias || '')}" data-user-alias><button class="btn btn-sm" type="button" data-user-alias-save>保存</button></div><span class="muted user-alias-status" data-user-alias-status aria-live="polite"></span></div>
      <div class="user-profile"><h3>用户资料</h3><div class="user-profile-grid">${profile}</div></div>
      <div class="user-recent"><h3>最近生成记录</h3><div class="user-recent-list">${generations || emptyMarkup('暂无生成记录')}</div></div>
      <div class="user-recent"><h3>最近积分流水</h3><div class="user-recent-list">${credits || emptyMarkup('暂无积分流水')}</div></div>`;
  }

  async function showUser(id) {
    try {
      const data = await api(`/api/admin/users/${encodeURIComponent(id)}`);
      const user = data.user;
      let sendMessage = false;
      let editDiscounts = false;
      const result = await showAdminDialog({ kicker: '用户详情', title: adminName(user), description: '', size: 'wide', html: `${userDetailHtml(user)}<div class="user-detail-actions"><button class="btn" type="button" data-user-discounts>模型折扣${user.modelDiscountCount ? `（${user.modelDiscountCount}）` : ''}</button><button class="btn" type="button" data-user-message>${icon('megaphone')}发送消息</button></div>`, submit: '积分调账', cancel: '关闭',
        onRender: body => {
          $('[data-user-message]', body).onclick = () => { sendMessage = true; finishAdminDialog(null); };
          $('[data-user-discounts]', body).onclick = () => { editDiscounts = true; finishAdminDialog(null); };
          bindUserAlias(body, user);
        } });
      if (sendMessage) await editAnnouncement(null, { recipients: [user] });
      else if (editDiscounts) await showModelDiscounts(user);
      else if (result) showCreditAdjustment(id, user);
    } catch (error) { toastError(error); }
  }

  // 备注名只在管理后台展示，在详情里直接保存，不关闭弹窗。
  function bindUserAlias(body, user) {
    const field = $('[data-user-alias]', body);
    const button = $('[data-user-alias-save]', body);
    const status = $('[data-user-alias-status]', body);
    let saved = user.adminAlias || '';
    const sync = () => { button.disabled = field.value.trim() === saved; if (field.value.trim() !== saved) status.textContent = '有未保存的修改'; };
    const save = async () => {
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = '保存中…';
      try {
        const result = await api(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'PATCH', body: JSON.stringify({ adminAlias: field.value }) });
        saved = result.user?.adminAlias || '';
        user.adminAlias = saved;
        field.value = saved;
        $('#adminDialogTitle').textContent = adminName(user);
        status.textContent = saved ? '备注名已保存' : '已清除备注名';
        fetchUsers();
      } catch (error) {
        status.textContent = '';
        toastError(error);
      } finally { sync(); }
    };
    field.addEventListener('input', sync);
    field.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); save(); } });
    button.onclick = save;
    sync();
  }

  // 折扣按“模型 + 分辨率”逐项设置：0.8 表示 8 折，留空表示不打折。
  const discountLabel = rate => `${Number((rate * 10).toFixed(2))} 折`;
  const discountPattern = /^0?\.\d{1,4}$/;
  const validDiscount = text => discountPattern.test(text) && Number(text) >= 0.01 && Number(text) < 1;

  async function showModelDiscounts(user) {
    if (!user) return;
    let data;
    try { data = await api(`/api/admin/users/${encodeURIComponent(user.id)}/model-discounts`); } catch (error) { toastError(error); return; }
    const prices = data.prices || [];
    const discounts = data.discounts || {};
    const group = (type, title) => {
      const rows = prices.filter(item => item.contentType === type);
      if (!rows.length) return '';
      return `<tbody data-discount-group="${type}"><tr class="discount-group-row"><th colspan="5">${title}</th></tr>${rows.map(item => {
        const value = discounts[item.key] ?? '';
        const search = `${item.label} ${item.modelId} ${item.quality}`.toLowerCase();
        return `<tr data-discount-row data-search="${esc(search)}">
          <td><div class="cell-stack"><span>${esc(item.label)}</span><small class="muted">${esc(item.modelId)}</small></div></td>
          <td>${esc(item.quality)}</td>
          <td class="is-num">${item.credits === null || item.credits === undefined ? '—' : `${money(item.credits)} / ${esc(item.unit)}`}</td>
          <td><input class="input discount-input" type="text" inputmode="decimal" maxlength="6" placeholder="不打折" aria-label="${esc(`${item.label} ${item.quality} 折扣`)}" data-discount-key="${esc(item.key)}" data-base="${item.credits ?? ''}" data-unit="${esc(item.unit)}" value="${esc(value)}"></td>
          <td class="is-num" data-discount-preview></td>
        </tr>`;
      }).join('')}</tbody>`;
    };
    const html = `<div class="discount-toolbar">
        <input class="input" type="search" placeholder="搜索模型或分辨率" aria-label="搜索模型或分辨率" data-discount-search>
        <input class="input discount-input" type="text" inputmode="decimal" maxlength="6" placeholder="如 0.8" aria-label="统一折扣" data-discount-bulk>
        <button class="btn btn-sm" type="button" data-discount-apply>填入当前列表</button>
        <button class="btn btn-sm btn-ghost" type="button" data-discount-clear>清空当前列表</button>
      </div>
      <div class="table-wrap discount-table"><table aria-label="模型折扣"><thead><tr><th>模型</th><th>分辨率</th><th class="is-num">原价</th><th>折扣</th><th class="is-num">折后价</th></tr></thead>${group('image', '图片')}${group('video', '视频')}</table></div>`;
    const inputs = () => $$('[data-discount-key]', $('#adminDialogBody'));
    await showAdminDialog({
      kicker: '模型折扣',
      title: `${adminName(user)} 的模型折扣`,
      description: '按模型和分辨率分别设置，填 0.8 表示 8 折，留空表示不打折。新折扣只影响之后提交的图片和视频任务。',
      size: 'wide',
      html,
      submit: '保存折扣',
      busyLabel: '保存中…',
      onRender: body => {
        const preview = input => {
          const cell = $('[data-discount-preview]', input.closest('tr'));
          const text = input.value.trim();
          const base = Number(input.dataset.base);
          input.classList.toggle('is-invalid', Boolean(text) && !validDiscount(text));
          if (!text || !validDiscount(text)) { cell.textContent = text ? '格式有误' : '—'; return; }
          cell.innerHTML = Number.isFinite(base) && input.dataset.base !== '' ? `<b>${money(Math.round(base * Number(text) * 1e6) / 1e6)}</b> <span class="tag is-brand">${discountLabel(Number(text))}</span>` : `<span class="tag is-brand">${discountLabel(Number(text))}</span>`;
        };
        inputs().forEach(input => { preview(input); input.addEventListener('input', () => preview(input)); });
        const visible = () => inputs().filter(input => !input.closest('tr').hidden);
        $('[data-discount-search]', body).addEventListener('input', event => {
          const query = event.target.value.trim().toLowerCase();
          $$('[data-discount-row]', body).forEach(row => { row.hidden = Boolean(query) && !row.dataset.search.includes(query); });
          $$('[data-discount-group]', body).forEach(group => { $('.discount-group-row', group).hidden = !$$('[data-discount-row]', group).some(row => !row.hidden); });
        });
        $('[data-discount-apply]', body).onclick = () => {
          const value = $('[data-discount-bulk]', body).value.trim();
          if (!validDiscount(value)) { $('#adminDialogError').textContent = '统一折扣请填写 0.01 到 0.99 之间的数字，例如 0.8。'; return; }
          $('#adminDialogError').textContent = '';
          visible().forEach(input => { input.value = value; preview(input); });
        };
        $('[data-discount-clear]', body).onclick = () => visible().forEach(input => { input.value = ''; preview(input); });
      },
      validate: () => inputs().some(input => input.value.trim() && !validDiscount(input.value.trim())) ? '折扣请填写 0.01 到 0.99 之间的数字，例如 0.8 表示 8 折；留空表示不打折。' : null,
      onSubmit: async () => {
        const payload = Object.fromEntries(inputs().filter(input => input.value.trim()).map(input => [input.dataset.discountKey, input.value.trim()]));
        const result = await api(`/api/admin/users/${encodeURIComponent(user.id)}/model-discounts`, { method: 'PUT', body: JSON.stringify({ discounts: payload }) });
        const count = Object.keys(result.discounts || {}).length;
        toast(count ? `已保存 ${count} 项模型折扣` : '已取消该用户的全部模型折扣');
        await fetchUsers();
      },
    });
  }

  async function showCreditAdjustment(id, existingUser = null) {
    let user = existingUser;
    if (!user) {
      try { user = (await api(`/api/admin/users/${encodeURIComponent(id)}`)).user; } catch (error) { toastError(error); return; }
    }
    const balance = Number(user.credits || 0);
    await showAdminDialog({
      kicker: '积分调账',
      title: `调整 ${adminName(user)} 的积分`,
      description: '增加请输入正数，扣减请输入负数。调账会记入积分流水和审计日志。',
      submit: '确认调账',
      busyLabel: '提交中…',
      fields: [
        { name: 'amount', label: '调整数量', type: 'text', value: '', placeholder: '例如 100 或 -50', inputmode: 'decimal', required: true, help: '不能为 0，最多 6 位小数。' },
        { name: 'reasonCode', label: '调整原因', type: 'select', value: 'customer_service', options: [{ value: 'customer_service', label: '客服补偿', hint: '处理用户反馈、服务异常后的补偿' }, { value: 'promotion', label: '运营赠送', hint: '活动奖励、渠道合作赠送' }, { value: 'correction', label: '账务修正', hint: '纠正错误扣费或重复到账' }, { value: 'refund', label: '退款补发', hint: '退款后需要补回的积分' }, { value: 'other', label: '其他', hint: '请在备注中说明原因' }] },
        { name: 'note', label: '备注', type: 'textarea', value: '', placeholder: '说明本次调账的原因，便于日后核对。', help: '备注会显示在积分流水和审计记录中。' },
      ],
      onRender: body => {
        const amountField = $('[data-admin-dialog-field="amount"]', body);
        amountField.closest('.admin-dialog-field').insertAdjacentHTML('beforeend', `<div class="adjust-quick">${['+100', '+500', '+1000', '-100'].map(value => `<button class="chip" type="button" data-quick-amount="${value}">${value}</button>`).join('')}</div>`);
        body.insertAdjacentHTML('beforeend', '<div class="adjust-preview" data-adjust-preview aria-live="polite"></div>');
        const preview = $('[data-adjust-preview]', body);
        const update = () => {
          const raw = String(amountField.value).trim();
          const valid = /^-?\d+(?:\.\d{1,6})?$/.test(raw) && Number(raw) !== 0;
          const next = valid ? Math.round((balance + Number(raw)) * 1e6) / 1e6 : balance;
          preview.className = `adjust-preview${valid ? (Number(raw) > 0 ? ' is-up' : ' is-down') : ''}`;
          preview.innerHTML = `<span>当前余额 ${money(balance)}</span><span>调整后 <b>${money(next)}</b></span>`;
        };
        amountField.addEventListener('input', update);
        $$('[data-quick-amount]', body).forEach(button => button.onclick = () => { amountField.value = button.dataset.quickAmount.replace('+', ''); update(); amountField.focus(); });
        update();
      },
      validate: values => /^-?\d+(?:\.\d{1,6})?$/.test(String(values.amount).trim()) && Number(values.amount) !== 0 ? null : '调整数量必须是非零数字，最多 6 位小数。',
      onSubmit: async values => {
        const result = await api(`/api/admin/users/${encodeURIComponent(id)}/credit-adjustments`, { method: 'POST', body: JSON.stringify({ amount: String(values.amount).trim(), note: values.note, reasonCode: values.reasonCode, idempotencyKey: crypto.randomUUID() }) });
        toast(`调账完成，当前余额 ${money(result.balance)}`);
        await fetchUsers();
      },
    });
  }

  async function changeUser(user, action) {
    if (!user) return;
    const disabling = action === 'disable';
    await showAdminDialog({
      kicker: '账号状态',
      title: disabling ? '停用该用户？' : '恢复该用户？',
      description: '',
      html: `<p class="admin-dialog-confirmation${disabling ? ' is-danger' : ''}"><b>${userIdentity(user)}</b><br>${disabling ? '停用后该用户会立即退出登录，无法继续使用客户端，账户余额会保留。' : '恢复后该用户可以重新登录并正常使用。'}</p>`,
      submit: disabling ? '确认停用' : '确认恢复',
      busyLabel: '处理中…',
      danger: disabling,
      tone: disabling ? '' : 'info',
      size: 'narrow',
      onSubmit: async () => { await api(`/api/admin/users/${encodeURIComponent(user.id)}/${action}`, { method: 'POST', body: '{}' }); toast(disabling ? '用户已停用' : '用户已恢复'); await fetchUsers(); },
    });
  }

  /* ---------- 付费订单 ---------- */
  function quickRangeChips(name, filters) {
    const active = activeQuickRange(filters);
    return `<div class="toolbar-row"><span class="toolbar-label">快速选择</span><div class="chips">${quickRanges.map(([key, label]) => `<button class="chip" type="button" data-quick-range="${name}" data-value="${key}" aria-pressed="${String(active === key)}">${label}</button>`).join('')}<button class="chip" type="button" data-quick-range="${name}" data-value="" aria-pressed="${String(!filters.from && !filters.to)}">全部时间</button></div></div>`;
  }

  async function loadOrders() {
    const root = $('#view-orders');
    const filters = state.filters.orders;
    root.innerHTML = pageHead('ordersTitle', '付费订单', '查看支付成功的订单、金额与退款情况', refreshButton('orders')) + `
      <div class="panel">
        <form id="orderFilters" class="toolbar" role="search">
          <label class="field is-wide"><span class="field-label">搜索</span><span class="search-input">${icon('search')}<input id="orderQuery" data-search value="${esc(filters.query)}" placeholder="用户名、用户 ID 或订单号" autocomplete="off" spellcheck="false"></span></label>
          <label class="field is-date"><span class="field-label">支付时间起</span><input id="orderFrom" type="datetime-local" value="${esc(filters.from)}"></label>
          <label class="field is-date"><span class="field-label">支付时间止</span><input id="orderTo" type="datetime-local" value="${esc(filters.to)}"></label>
          <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
          <div id="orderQuickRange" style="width:100%">${quickRangeChips('orders', filters)}</div>
        </form>
        <div id="orderTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    const apply = () => {
      filters.query = $('#orderQuery').value.trim(); filters.from = $('#orderFrom').value; filters.to = $('#orderTo').value;
      $('#orderQuickRange').innerHTML = quickRangeChips('orders', filters);
      bindQuick();
      resetPager('orders'); fetchOrders();
    };
    const bindQuick = () => $$('[data-quick-range="orders"]', root).forEach(button => button.onclick = () => { $('#orderFrom').value = rangeStart(button.dataset.value); $('#orderTo').value = ''; apply(); });
    bindQuick();
    $('#orderFilters').onsubmit = event => { event.preventDefault(); apply(); };
    $('#orderQuery').addEventListener('input', debounce(apply, 400));
    $('#orderFrom').onchange = $('#orderTo').onchange = apply;
    $('[data-reset]', root).onclick = () => { $('#orderQuery').value = ''; $('#orderFrom').value = ''; $('#orderTo').value = ''; apply(); };
    bindRefresh($('[data-refresh="orders"]', root), fetchOrders);
    await fetchOrders();
  }

  async function fetchOrders() {
    const table = $('#orderTable'); if (!table) return;
    const filters = state.filters.orders;
    const token = nextRequest('orders');
    const params = new URLSearchParams({ limit: '50' });
    if (filters.query) params.set('query', filters.query);
    if (filters.from) params.set('from', inputToIso(filters.from));
    if (filters.to) params.set('to', inputToIso(filters.to));
    if (currentCursor('orders')) params.set('cursor', currentCursor('orders'));
    markLoading(table);
    try {
      const data = await api(`/api/admin/payment-orders?${params}`);
      if (isStale('orders', token)) return;
      const items = data.items || [];
      const summary = data.summary || {};
      const summaryMarkup = `<div class="cards" style="padding:16px 18px 0;margin-bottom:16px"><div class="stat is-compact"><span class="stat-head">成功订单</span><strong>${money(data.total)}</strong><span class="stat-sub">付费用户 ${money(summary.payingUsers)} 人</span></div><div class="stat is-compact"><span class="stat-head">支付总额</span><strong>${yuan(summary.totalAmount)}</strong><span class="stat-sub">订单原始支付金额</span></div><div class="stat is-compact"><span class="stat-head">退款金额</span><strong>${yuan(summary.refundedAmount)}</strong><span class="stat-sub">含部分与全额退款</span></div><div class="stat is-compact tone-success"><span class="stat-head">净收款</span><strong>${yuan(summary.netAmount)}</strong><span class="stat-sub">支付总额扣除退款</span></div></div>`;
      const filtered = filters.query || filters.from || filters.to;
      table.innerHTML = summaryMarkup + (items.length ? `<div class="table-wrap" style="border-width:1px 0 0;border-radius:0"><table class="payment-table" aria-label="付费订单列表" style="min-width:1100px"><thead><tr><th>用户</th><th class="is-num">支付金额</th><th class="is-num">购买积分</th><th>状态</th><th>支付时间</th><th>商户订单号</th><th>支付方式</th><th>交易号</th></tr></thead><tbody>${items.map(order => `<tr>
          <td><div class="cell-stack"><b>${esc(order.username || '—')}</b>${idText(order.userId, '用户 ID')}</div></td>
          <td class="is-num"><b>${yuan(order.amount)}</b>${order.refundedAmount ? `<div class="detail">已退 ${yuan(order.refundedAmount)} · 净额 ${yuan(order.netAmount)}</div>` : ''}</td>
          <td class="is-num">${money(order.credits)}</td>
          <td>${badge(order.status, order.status === 'PAID' ? 'ok' : 'warn')}</td>
          <td>${date(order.paidAt)}</td>
          <td>${idText(order.orderNo, '订单号', true)}</td>
          <td>${order.provider === 'wechat' ? '微信支付' : '支付宝'}</td>
          <td>${idText(order.tradeNo, '交易号')}</td>
        </tr>`).join('')}</tbody></table></div>${pageControls('orders', data.total, data.nextCursor, items.length)}`
        : emptyMarkup(filtered ? '没有符合条件的订单' : '暂无支付成功的订单', filtered ? '调整关键词或支付时间范围后再试。' : '用户完成支付后会显示在这里。'));
      doneLoading(table);
      bindPageControls(table, 'orders', fetchOrders, data.nextCursor);
    } catch (error) {
      if (isStale('orders', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'orders');
      bindRetry(table, 'orders', fetchOrders);
    }
  }

  /* ---------- 提示词检查 ---------- */
  const precheckRanges = [['7', '近 7 天'], ['30', '近 30 天']];
  const precheckLevel = level => level === 'banned' ? pill('标红', 'bad') : level === 'suspect' ? pill('标黄', 'warn') : pill('仅参考', 'muted');
  const percent = value => value === null || value === undefined ? '—' : `${value}%`;

  async function loadPrecheck() {
    const root = $('#view-precheck');
    state.precheckDays ||= '7';
    root.innerHTML = pageHead('precheckTitle', '提示词检查', '提交前检查的弹窗、用户选择和识别准确度', `${segmented('precheckRange', precheckRanges, state.precheckDays, '统计时间范围')}${refreshButton('precheck')}`) + `<div id="precheckBody">${skeletonMarkup(8)}</div>`;
    bindRefresh($('[data-refresh="precheck"]', root), fetchPrecheck);
    $$('[data-seg="precheckRange"]', root).forEach(button => button.onclick = () => {
      state.precheckDays = button.dataset.value;
      $$('[data-seg="precheckRange"]', root).forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      fetchPrecheck();
    });
    await fetchPrecheck();
  }

  function precheckTermTable(rows, label) {
    return `<div class="table-wrap"><table aria-label="${esc(label)}"><thead><tr><th>词</th><th>级别</th><th class="is-num">触发</th><th class="is-num">修改后提交</th><th class="is-num">仍然提交</th><th class="is-num">其中生成成功</th><th class="is-num">其中被拒</th><th class="is-num">取消</th></tr></thead><tbody>${rows.map(row => `<tr>
      <td><div class="cell-stack"><b>${esc(row.term)}</b><span class="muted">${esc(row.groupId)}</span></div></td>
      <td>${precheckLevel(row.level)}</td>
      <td class="is-num">${money(row.triggers)}</td><td class="is-num">${money(row.edited)}</td><td class="is-num">${money(row.kept)}</td>
      <td class="is-num">${money(row.keptSuccess)}</td><td class="is-num">${money(row.keptRejected)}</td><td class="is-num">${money(row.cancelled)}</td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  const filterScope = scope => scope.startsWith('channel:') ? `${scope.slice(8)} 线路` : scope === 'model:midjourney' ? 'Midjourney 全部线路' : `${scope.slice(6)} 全部线路`;
  function filterWordTable(rows) {
    return `<div class="table-wrap"><table aria-label="自动过滤名单"><thead><tr><th>词</th><th>适用范围</th><th>来源</th><th class="is-num">遇到次数</th><th>最近遇到</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows.map((row, index) => `<tr>
      <td><b>${esc(row.term)}</b></td><td>${esc(filterScope(row.scope))}</td><td>${row.source === 'channel' ? '线路拒绝' : '提交前检查'}</td>
      <td class="is-num">${money(row.seenCount)}</td><td>${date(row.lastSeenAt)}</td><td>${row.enabled ? pill('过滤中', 'ok') : pill('已停用', 'muted')}</td>
      <td><button class="btn btn-sm" type="button" data-filter-word="${index}">${row.enabled ? '停用' : '启用'}</button></td></tr>`).join('')}</tbody></table></div>`;
  }
  function renderFilterWords(rows) {
    const host = $('#promptFilterWords'); if (!host) return;
    host.innerHTML = rows.length ? filterWordTable(rows) : emptyMarkup('名单为空', '遇到被拒或标出的词后会自动加入。');
    $$('[data-filter-word]', host).forEach(button => button.onclick = async () => {
      const row = rows[Number(button.dataset.filterWord)];
      setButtonBusy(button, true, '保存中…');
      try {
        const data = await api('/api/admin/prompt-filter', { method:'PATCH', body:JSON.stringify({ term:row.term, scope:row.scope, enabled:!row.enabled }) });
        toast(`“${row.term}”已${row.enabled ? '停用' : '启用'}`);
        renderFilterWords(data.filterWords);
      } catch (error) { toast(error.message, 'error'); setButtonBusy(button, false); }
    });
  }

  async function fetchPrecheck() {
    const body = $('#precheckBody'); if (!body) return;
    const token = nextRequest('precheck');
    const refresh = $('[data-refresh="precheck"]');
    setButtonBusy(refresh, true, '刷新中…');
    markLoading(body);
    try {
      const data = await api(`/api/admin/prompt-precheck?days=${encodeURIComponent(state.precheckDays)}`);
      if (isStale('precheck', token)) return;
      const { summary, accuracy } = data;
      const openMisses = data.misses.filter(item => !item.coveredBy?.length);
      const coveredMisses = data.misses.length - openMisses.length;
      body.innerHTML = `
        <div class="cards">
          <div class="stat"><span class="stat-head">弹窗次数</span><strong>${money(summary.shown)}</strong><span class="stat-sub">占同期生成任务 ${percent(summary.shownRate)} · 共 ${money(summary.generationTotal)} 个任务</span></div>
          <div class="stat tone-success"><span class="stat-head">修改后提交</span><strong>${money(summary.edited)}</strong><span class="stat-sub">取消 ${money(summary.cancelled)} 次</span></div>
          <div class="stat tone-warn"><span class="stat-head">照原样提交</span><strong>${money(summary.kept)}</strong><span class="stat-sub">其中标红后确认 ${money(summary.confirmedRed)} 次</span></div>
          <div class="stat ${openMisses.length ? 'tone-danger' : ''}"><span class="stat-head">漏报</span><strong>${money(openMisses.length)}</strong><span class="stat-sub">${coveredMisses ? `另有 ${money(coveredMisses)} 条现已能标出` : '因描述被拒但没有标出'}</span></div>
        </div>
        <div class="overview-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <section class="overview-card"><h3>标红的准确度</h3><p>标红后仍提交的任务中，真的因描述被拒的比例；越高说明标红越准</p>
            <div class="meter-caption"><span>被拒比例</span><b>${percent(accuracy.redRejectedRate)}</b></div>
            <div class="meter${accuracy.redRejectedRate !== null && accuracy.redRejectedRate < 80 ? ' is-warn' : ''}"><span style="width:${accuracy.redRejectedRate ?? 0}%"></span></div>
            <div class="kv-list" style="margin-top:10px"><div class="kv-row"><span>标红后仍提交并已出结果</span><strong>${money(accuracy.redKept)}</strong></div><div class="kv-row"><span>其中被拒</span><strong>${money(accuracy.redRejected)}</strong></div></div>
          </section>
          <section class="overview-card"><h3>误报程度</h3><p>照原样提交后仍然生成成功的比例；越高说明弹窗越多余</p>
            <div class="meter-caption"><span>成功比例</span><b>${percent(accuracy.keptSuccessRate)}</b></div>
            <div class="meter${accuracy.keptSuccessRate !== null && accuracy.keptSuccessRate > 50 ? ' is-warn' : ''}"><span style="width:${accuracy.keptSuccessRate ?? 0}%"></span></div>
            <div class="kv-list" style="margin-top:10px"><div class="kv-row"><span>照原样提交并已出结果</span><strong>${money(accuracy.keptFinished)}</strong></div><div class="kv-row"><span>服务端拦下（前端未弹窗）</span><strong>${money(summary.blocked)}</strong></div></div>
          </section>
        </div>
        <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>自动过滤名单</h3><p>生成图片前自动去掉这些词。线路拒绝时点名的词和提交前检查标出的词会自动加入；涉及未成年人的词和描述不会过滤</p></div></header>
          <div id="promptFilterWords"></div></section>
        <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>误报候选</h3><p>至少 3 次照原样提交、且八成以上生成成功的词，建议降级或加放行短语</p></div></header>
          ${data.falsePositives.length ? precheckTermTable(data.falsePositives, '误报候选') : emptyMarkup('暂无误报候选', '照原样提交的次数还不够多。')}</section>
        <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>漏报</h3><p>因描述被拒、提交时没有任何标记的任务；“当前词表”按现在的词表重新检查，显示已能标出的规则，“待补充”的才需要处理</p></div></header>
          ${data.misses.length ? `<div class="table-wrap"><table aria-label="漏报任务"><thead><tr><th>任务</th><th>模型</th><th>描述</th><th>失败原因</th><th>当前词表</th><th>时间</th></tr></thead><tbody>${data.misses.map(item => `<tr>
            <td>${idText(item.id, '任务 ID')}</td><td>${esc(item.modelId || '—')}</td><td style="max-width:420px;white-space:normal">${esc(item.prompt)}</td><td style="max-width:220px;white-space:normal">${esc(item.error)}</td><td style="max-width:180px;white-space:normal">${item.coveredBy?.length ? `已能标出：${esc(item.coveredBy.join('、'))}` : '<b>待补充</b>'}</td><td>${date(item.createdAt)}</td>
          </tr>`).join('')}</tbody></table></div>` : emptyMarkup('暂无漏报', '因描述被拒的任务都已被标出。')}</section>
        <section class="panel" style="margin-top:16px"><header class="panel-head"><div><h3>词条触发排行</h3><p>按触发次数排序，最多 50 条</p></div></header>
          ${data.terms.length ? precheckTermTable(data.terms, '词条触发排行') : emptyMarkup('所选时间内没有触发记录')}</section>
        <p class="muted" style="margin:14px 2px 0">统计自 ${date(data.since)}；生成结果以任务当前状态为准，排队中的任务不计入比例。</p>`;
      renderFilterWords(data.filterWords);
      doneLoading(body);
    } catch (error) {
      if (isStale('precheck', token)) return;
      doneLoading(body);
      body.innerHTML = errorMarkup(error.message, 'precheck');
      bindRetry(body, 'precheck', fetchPrecheck);
    } finally {
      if (!isStale('precheck', token)) setButtonBusy(refresh, false);
    }
  }

  /* ---------- 兑换码 ---------- */
  async function loadInvites() {
    const root = $('#view-invites');
    const filters = state.filters.invites;
    root.innerHTML = pageHead('invitesTitle', '兑换码', '管理兑换次数、有效期和兑换积分', `${refreshButton('invites')}<button class="btn btn-primary" id="addInvite" type="button">${icon('plus')}新建兑换码</button>`) + `
      <div class="panel">
        <form id="inviteFilters" class="toolbar" role="search">
          <label class="field is-wide"><span class="field-label">搜索</span><span class="search-input">${icon('search')}<input id="inviteQuery" data-search value="${esc(filters.query)}" placeholder="输入兑换码" autocomplete="off" spellcheck="false" autocapitalize="characters"></span></label>
          <label class="field"><span class="field-label">启用状态</span><select id="inviteEnabled"><option value="">全部</option><option value="1">已启用</option><option value="0">已停用</option></select></label>
          <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
        </form>
        <div id="inviteTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    $('#inviteEnabled').value = filters.enabled;
    const apply = () => { filters.query = $('#inviteQuery').value.trim(); filters.enabled = $('#inviteEnabled').value; resetPager('invites'); fetchInvites(); };
    $('#inviteFilters').onsubmit = event => { event.preventDefault(); apply(); };
    $('#inviteQuery').addEventListener('input', debounce(apply, 400));
    $('#inviteEnabled').onchange = apply;
    $('[data-reset]', root).onclick = () => { $('#inviteQuery').value = ''; $('#inviteEnabled').value = ''; apply(); };
    bindRefresh($('[data-refresh="invites"]', root), fetchInvites);
    $('#addInvite').onclick = createInvite;
    await fetchInvites();
  }

  async function createInvite() {
    const created = await showAdminDialog({
      title: '新建兑换码',
      description: '自动生成兑换码，每个码只能兑换一次，长期有效。',
      submit: '创建兑换码',
      busyLabel: '创建中…',
      fields: [
        { name: 'credits', label: '兑换积分', type: 'text', value: '50', inputmode: 'decimal', required: true },
        { name: 'quantity', label: '数量', type: 'number', value: '1', min: 1, max: 1000, step: 1, inputmode: 'numeric', required: true, help: '一次最多创建 1000 个。' },
      ],
      validate: values => {
        if (!/^\d+(?:\.\d{1,6})?$/.test(values.credits.trim()) || Number(values.credits) <= 0 || Number(values.credits) > 1000000) return '兑换积分须大于 0、最多 1,000,000，支持最多 6 位小数。';
        const quantity = Number(values.quantity);
        if (!/^\d+$/.test(values.quantity) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) return '数量须为 1–1000 的整数。';
        return null;
      },
      onSubmit: values => api('/api/admin/redemption-codes', { method: 'POST', body: JSON.stringify({ credits: values.credits.trim(), quantity: Number(values.quantity) }) }),
    });
    if (!created?.redemptionCodes?.length) return;
    resetPager('invites');
    void fetchInvites();
    const codes = created.redemptionCodes.map(item => item.code).join('\n');
    await showAdminDialog({
      title: '兑换码已创建',
      description: `共 ${money(created.quantity)} 个，每个可兑换 ${money(created.credits)} 积分。`,
      tone: 'success', submit: '完成', hideCancel: true,
      html: `<label class="field span-full"><span class="field-label">兑换码</span><textarea id="createdRedemptionCodes" rows="8" readonly spellcheck="false">${esc(codes)}</textarea></label><div class="span-full"><button id="copyRedemptionCodes" class="btn btn-primary" type="button">复制全部兑换码</button></div>`,
      onRender: () => { $('#copyRedemptionCodes').onclick = () => { void copyText(codes, '兑换码'); }; },
    });
  }

  async function fetchInvites() {
    const table = $('#inviteTable'); if (!table) return;
    const filters = state.filters.invites;
    const token = nextRequest('invites');
    const params = new URLSearchParams({ limit: '50' });
    if (filters.query) params.set('query', filters.query);
    if (filters.enabled) params.set('enabled', filters.enabled);
    if (currentCursor('invites')) params.set('cursor', currentCursor('invites'));
    markLoading(table);
    try {
      const data = await api(`/api/admin/redemption-codes?${params}`);
      if (isStale('invites', token)) return;
      const items = data.items || [];
      const filtered = filters.query || filters.enabled;
      table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="兑换码列表"><thead><tr><th>兑换码</th><th>状态</th><th>使用情况</th><th class="is-num">兑换积分</th><th>有效期至</th><th>备注</th><th>创建时间</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(invite => {
        const percent = invite.maxUses ? Math.min(100, (invite.usedCount / invite.maxUses) * 100) : 0;
        return `<tr>
          <td>${idText(invite.code, '兑换码', true)}</td>
          <td>${badge(invite.status)}</td>
          <td><div class="usage"><span>${money(invite.usedCount)} / ${money(invite.maxUses)}</span><div class="meter${percent >= 100 ? ' is-warn' : ' is-brand'}"><span style="width:${percent}%"></span></div></div></td>
          <td class="is-num">${money(invite.credits)}</td>
          <td>${invite.expiresAt ? date(invite.expiresAt) : '<span class="muted">长期有效</span>'}</td>
          <td><span class="cell-clip" title="${esc(invite.note || '')}">${plain(invite.note)}</span></td>
          <td>${date(invite.createdAt)}</td>
          <td class="is-actions"><div class="actions"><button class="btn btn-sm" data-invite-uses="${esc(invite.code)}" type="button">使用记录</button>${invite.enabled ? `<button class="btn btn-sm btn-danger-ghost" data-invite-code="${esc(invite.code)}" data-invite-enabled="true" type="button">停用</button>` : `<button class="btn btn-sm" data-invite-code="${esc(invite.code)}" data-invite-enabled="false" type="button">启用</button>`}</div></td>
        </tr>`;
      }).join('')}</tbody></table></div>${pageControls('invites', data.total, data.nextCursor, items.length)}`
        : emptyMarkup(filtered ? '没有符合条件的兑换码' : '还没有兑换码', filtered ? '换个关键词或状态后再试。' : '创建兑换码后，用户即可在客户端兑换积分。', filtered ? '' : `<button class="btn btn-primary btn-sm" type="button" data-empty-create>${icon('plus')}新建兑换码</button>`);
      doneLoading(table);
      $('[data-empty-create]', table)?.addEventListener('click', createInvite);
      $$('[data-invite-uses]', table).forEach(button => button.onclick = () => showInviteUses(button.dataset.inviteUses));
      $$('[data-invite-code]', table).forEach(button => button.onclick = () => toggleInvite(button.dataset.inviteCode, button.dataset.inviteEnabled === 'true'));
      bindPageControls(table, 'invites', fetchInvites, data.nextCursor);
    } catch (error) {
      if (isStale('invites', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'invites');
      bindRetry(table, 'invites', fetchInvites);
    }
  }

  async function toggleInvite(code, enabled) {
    const nextEnabled = !enabled;
    await showAdminDialog({
      title: nextEnabled ? '启用兑换码？' : '停用兑换码？',
      html: `<p class="admin-dialog-confirmation${nextEnabled ? '' : ' is-danger'}"><code>${esc(code)}</code><br>${nextEnabled ? '启用后可以继续兑换积分。' : '停用后将无法继续兑换，已到账的积分不受影响。'}</p>`,
      submit: nextEnabled ? '确认启用' : '确认停用',
      busyLabel: '处理中…',
      danger: !nextEnabled,
      tone: nextEnabled ? 'info' : '',
      size: 'narrow',
      onSubmit: async () => { await api(`/api/admin/redemption-codes/${encodeURIComponent(code)}`, { method: 'PATCH', body: JSON.stringify({ enabled: nextEnabled }) }); toast(`兑换码已${nextEnabled ? '启用' : '停用'}`); await fetchInvites(); },
    });
  }

  async function showInviteUses(code) {
    try {
      const data = await api(`/api/admin/redemption-codes/${encodeURIComponent(code)}/uses`);
      const items = data.items || [];
      await showAdminDialog({ title: `${code} 的使用记录`, description: items.length ? `共 ${items.length} 次使用` : '', size: 'wide', submit: '关闭', hideCancel: true, html: items.length ? `<div class="table-wrap"><table style="min-width:520px"><thead><tr><th>用户</th><th class="is-num">兑换积分</th><th>使用时间</th></tr></thead><tbody>${items.map(item => `<tr><td><div class="cell-stack"><b>${esc(item.username || '—')}</b>${idText(item.userId, '用户 ID')}</div></td><td class="is-num">${money(item.credits)}</td><td>${date(item.usedAt)}</td></tr>`).join('')}</tbody></table></div>` : emptyMarkup('暂无使用记录', '还没有用户使用这个兑换码兑换积分。') });
    } catch (error) { toastError(error); }
  }

  /* ---------- 消息通知 ---------- */
  function announcementStatusKind(value) { return value === 'published' ? 'ok' : value === 'archived' ? 'muted' : 'warn'; }
  function richTextPlainText(html) {
    const node = document.createElement('div');
    node.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n');
    return String(node.textContent || '').replace(/\u00a0/g, ' ').trim();
  }
  const announcementAudienceTabs = [['all', '全部用户'], ['users', '指定用户']];
  const recipientLabel = user => {
    const nickname = String(user?.nickname || '').trim();
    const phone = String(user?.phoneNumber || '').trim();
    const name = String(user?.adminAlias || '').trim() || nickname || user?.username || phone || user?.id || '';
    return phone && phone !== name ? `${name}（${phone}）` : name;
  };
  function announcementAudienceMarkup({ lockAudience = false } = {}) {
    return `<div class="admin-dialog-field announcement-audience"><span id="adminAnnouncementAudienceLabel">发送对象</span>
      ${lockAudience ? '' : `<div class="announcement-audience-tabs">${segmented('announcementAudience', announcementAudienceTabs, 'all', '选择发送对象')}</div>`}
      <div class="recipient-picker" data-recipient-picker hidden>
        ${lockAudience ? '' : `<div class="recipient-search">${icon('search')}<input type="search" data-recipient-search placeholder="搜索手机号、用户名或昵称" autocomplete="off" aria-label="搜索接收用户" aria-controls="adminRecipientResults"><div id="adminRecipientResults" class="recipient-results" data-recipient-results role="listbox" aria-label="搜索结果" hidden></div></div>`}
        <div class="recipient-chips" data-recipient-chips aria-live="polite"></div>
        <small data-recipient-summary></small>
      </div>
    </div>`;
  }
  // Selected recipients live in a Map so the dialog keeps them while searching.
  function bindRecipientPicker(body, { audience = 'all', recipients = [], lockAudience = false } = {}) {
    const selected = new Map(recipients.map(user => [user.id, { id: user.id, label: recipientLabel(user) }]));
    const picker = $('[data-recipient-picker]', body);
    const chips = $('[data-recipient-chips]', body);
    const summary = $('[data-recipient-summary]', body);
    const search = $('[data-recipient-search]', body);
    const results = $('[data-recipient-results]', body);
    const statusHint = $('#adminAnnouncementStatus option[value="published"]', body);
    let current = audience;
    let searchTimer;
    let searchToken = 0;
    const renderChips = () => {
      chips.innerHTML = [...selected.values()].map(user => `<span class="recipient-chip"><span>${esc(user.label)}</span>${lockAudience ? '' : `<button type="button" data-remove-recipient="${esc(user.id)}" aria-label="移除 ${esc(user.label)}">${icon('x')}</button>`}</span>`).join('');
      summary.textContent = lockAudience ? '仅这位用户能看到这条消息' : selected.size ? `已选 ${selected.size} 人，只有他们能看到这条消息` : '还没有选择用户';
      $$('[data-remove-recipient]', chips).forEach(button => button.onclick = () => { selected.delete(button.dataset.removeRecipient); renderChips(); search?.focus(); });
    };
    const setAudience = value => {
      current = value;
      picker.hidden = value !== 'users';
      $$('[data-seg="announcementAudience"]', body).forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value === value)));
      if (statusHint) statusHint.dataset.hint = value === 'users' ? '选中的用户能在消息通知中看到' : '所有用户都能在消息通知中看到';
    };
    const closeResults = () => { if (results) { results.hidden = true; results.innerHTML = ''; } };
    const runSearch = async () => {
      const query = search.value.trim();
      const token = ++searchToken;
      if (!query) { closeResults(); return; }
      results.hidden = false;
      results.innerHTML = '<div class="recipient-result-state">搜索中…</div>';
      try {
        const data = await api(`/api/admin/users?${new URLSearchParams({ query, limit: '8' })}`);
        if (token !== searchToken) return;
        const items = data.items || [];
        results.innerHTML = items.length ? items.map(user => `<button type="button" role="option" data-pick-recipient="${esc(user.id)}" aria-selected="${String(selected.has(user.id))}"><span>${esc(recipientLabel(user))}</span><small>${selected.has(user.id) ? '已选择' : esc(user.username || user.id)}</small></button>`).join('') : '<div class="recipient-result-state">没有找到这位用户</div>';
        $$('[data-pick-recipient]', results).forEach(button => button.onclick = () => {
          const user = items.find(item => item.id === button.dataset.pickRecipient);
          if (user) selected.set(user.id, { id: user.id, label: recipientLabel(user) });
          renderChips();
          search.value = '';
          closeResults();
          search.focus();
        });
      } catch (error) {
        if (token === searchToken) results.innerHTML = `<div class="recipient-result-state">${esc(error.message || '搜索失败')}</div>`;
      }
    };
    $$('[data-seg="announcementAudience"]', body).forEach(button => button.onclick = () => { setAudience(button.dataset.value); if (button.dataset.value === 'users') search?.focus(); });
    search?.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); });
    search?.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); clearTimeout(searchTimer); runSearch(); }
      if (event.key === 'Escape' && results && !results.hidden) { event.preventDefault(); event.stopPropagation(); closeResults(); }
    });
    setAudience(lockAudience ? 'users' : audience);
    renderChips();
    return { audience: () => current, recipientIds: () => [...selected.keys()] };
  }
  function announcementEditorMarkup({ lockAudience = false } = {}) {
    const tool = (command, iconName, title, value = '') => `<button type="button" data-rich-command="${command}"${value ? ` data-rich-value="${value}"` : ''} title="${title}" aria-label="${title}">${icon(iconName)}</button>`;
    return `<div class="announcement-editor-field">
      <label class="admin-dialog-field" for="adminAnnouncementTitle"><span>标题<span class="required" aria-hidden="true">*</span></span><input id="adminAnnouncementTitle" data-admin-dialog-field="title" maxlength="120" placeholder="例如：视频模型维护通知" required autocomplete="off"><small>标题会显示在用户的通知列表和详情顶部。</small></label>
      <div class="admin-dialog-field"><span id="adminAnnouncementEditorLabel">正文<span class="required" aria-hidden="true">*</span></span>
        <div class="announcement-editor" data-announcement-editor>
          <div class="announcement-editor-toolbar" role="toolbar" aria-label="正文格式">
            ${tool('bold', 'bold', '加粗')}${tool('italic', 'italic', '斜体')}${tool('underline', 'underline', '下划线')}
            <span class="announcement-editor-divider" aria-hidden="true"></span>
            ${tool('insertUnorderedList', 'list', '无序列表')}${tool('insertOrderedList', 'listOrdered', '有序列表')}${tool('formatBlock', 'quote', '引用', 'blockquote')}${tool('removeFormat', 'clearFormat', '清除格式')}
            <span class="announcement-editor-divider" aria-hidden="true"></span>
            <button type="button" data-rich-image title="插入图片">${icon('image')}<span>图片</span></button>
            <input data-rich-image-input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
          </div>
          <div id="adminAnnouncementEditor" class="announcement-editor-input" data-admin-dialog-field="content" contenteditable="true" role="textbox" aria-multiline="true" aria-required="true" aria-labelledby="adminAnnouncementEditorLabel" data-placeholder="输入通知内容，支持格式和图片。"></div>
          <div class="announcement-editor-meta"><small>图片会自动压缩后插入正文。</small><small><b data-rich-count>0</b> / 500,000 字</small></div>
        </div>
      </div>
      ${announcementAudienceMarkup({ lockAudience })}
      ${lockAudience ? '' : `<label class="admin-dialog-field" for="adminAnnouncementStatus" style="max-width:320px"><span>发布状态</span><select id="adminAnnouncementStatus" data-admin-dialog-field="status"><option value="draft" data-hint="仅管理员可见，可继续编辑">草稿</option><option value="published" data-hint="所有用户都能在消息通知中看到">发布</option><option value="archived" data-hint="从用户端撤下，保留历史记录">归档</option></select></label>`}
    </div>`;
  }
  function announcementPlainToHtml(value) { return esc(String(value || '')).replace(/\n/g, '<br>'); }
  function rememberAnnouncementSelection(editor) {
    const selection = editor?.ownerDocument?.getSelection?.();
    if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return;
    editor._announcementRange = selection.getRangeAt(0).cloneRange();
  }
  function restoreAnnouncementSelection(editor) {
    editor.focus({ preventScroll: true });
    const selection = editor.ownerDocument.getSelection();
    selection.removeAllRanges();
    if (editor._announcementRange && editor.contains(editor._announcementRange.commonAncestorContainer)) selection.addRange(editor._announcementRange);
    else { const range = editor.ownerDocument.createRange(); range.selectNodeContents(editor); range.collapse(false); selection.addRange(range); }
  }
  function insertAnnouncementHtml(editor, html) {
    restoreAnnouncementSelection(editor);
    editor.ownerDocument.execCommand('insertHTML', false, html);
    rememberAnnouncementSelection(editor);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const ANNOUNCEMENT_IMAGE_MAX_LENGTH = 420_000;
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('图片读取失败，请重试'));
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }
  function loadAnnouncementImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onerror = () => reject(new Error('图片格式暂不支持'));
      image.onload = () => resolve(image);
      image.src = src;
    });
  }
  function canvasToDataUrl(canvas, quality) {
    return new Promise(resolve => canvas.toBlob(blob => {
      if (!blob) { resolve(''); return; }
      readFileAsDataUrl(blob).then(resolve, () => resolve(''));
    }, 'image/webp', quality));
  }
  async function compressAnnouncementImage(src) {
    const image = await loadAnnouncementImage(src);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    for (const [maxEdge, quality] of [[1600, .82], [1600, .7], [1280, .7], [1024, .6]]) {
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const result = await canvasToDataUrl(canvas, quality);
      if (result && result.length <= ANNOUNCEMENT_IMAGE_MAX_LENGTH) return result;
    }
    throw new Error('图片压缩后仍然过大，请选择尺寸更小的图片');
  }
  async function readAnnouncementImage(file) {
    return compressAnnouncementImage(await readFileAsDataUrl(file));
  }
  function isSavableAnnouncementImage(src) {
    const value = String(src || '').trim();
    if (/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)) return value.length <= ANNOUNCEMENT_IMAGE_MAX_LENGTH;
    return /^(?:https?:\/\/|\/)/i.test(value);
  }
  // Pasted or dropped pictures arrive as raw screenshots, blob: links or oversized data URLs; shrink them so they survive saving.
  async function normalizeAnnouncementImages(editor) {
    for (const image of $$('img', editor)) {
      const src = image.getAttribute('src') || '';
      if (isSavableAnnouncementImage(src)) continue;
      try { image.setAttribute('src', await compressAnnouncementImage(src)); }
      catch { throw new Error('有图片无法保存，请删除后通过“图片”按钮重新插入'); }
    }
  }
  function clipboardImageFiles(transfer) {
    const files = Array.from(transfer?.files || []).filter(file => file.type.startsWith('image/'));
    if (files.length) return files;
    return Array.from(transfer?.items || []).filter(item => item.kind === 'file' && item.type.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
  }
  function bindAnnouncementEditor(initialContent = '') {
    const editor = $('#adminAnnouncementEditor');
    if (!editor) return;
    const container = editor.closest('[data-announcement-editor]');
    // An empty paragraph needs a <br> to be clickable while editing.
    editor.innerHTML = /<\/?[a-z][^>]*>/i.test(String(initialContent || '')) ? String(initialContent).replace(/<p><\/p>/g, '<p><br></p>') : announcementPlainToHtml(initialContent);
    const updateCount = () => { const counter = $('[data-rich-count]', container); if (counter) counter.textContent = richTextPlainText(editor.innerHTML).length.toLocaleString('zh-CN'); };
    editor.addEventListener('keyup', () => rememberAnnouncementSelection(editor));
    editor.addEventListener('mouseup', () => rememberAnnouncementSelection(editor));
    editor.addEventListener('input', updateCount);
    $$('[data-rich-command]', container).forEach(button => {
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => { restoreAnnouncementSelection(editor); editor.ownerDocument.execCommand(button.dataset.richCommand, false, button.dataset.richValue || null); rememberAnnouncementSelection(editor); updateCount(); });
    });
    const imageInput = $('[data-rich-image-input]', container);
    const imageButton = $('[data-rich-image]', container);
    imageButton?.addEventListener('mousedown', event => event.preventDefault());
    imageButton?.addEventListener('click', () => { rememberAnnouncementSelection(editor); imageInput?.click(); });
    const insertImageFiles = async files => {
      setButtonBusy(imageButton, true, '处理中');
      try {
        for (const file of files) {
          const src = await readAnnouncementImage(file);
          insertAnnouncementHtml(editor, `<img src="${src}" alt="${esc(String(file.name || '').replace(/\.[^.]+$/, ''))}"><br>`);
        }
        toast('图片已插入');
      } catch (error) { toast(error.message || '图片插入失败', 'error'); }
      finally { setButtonBusy(imageButton, false); }
    };
    imageInput?.addEventListener('change', async () => {
      const file = imageInput.files?.[0];
      imageInput.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) { toast('请选择图片文件', 'error'); return; }
      await insertImageFiles([file]);
    });
    editor.addEventListener('paste', event => {
      const pastedHtml = event.clipboardData?.getData('text/html') || '';
      const files = richTextPlainText(pastedHtml) ? [] : clipboardImageFiles(event.clipboardData);
      if (!files.length) { setTimeout(() => normalizeAnnouncementImages(editor).catch(error => toast(error.message, 'error')), 0); return; }
      event.preventDefault();
      rememberAnnouncementSelection(editor);
      void insertImageFiles(files);
    });
    editor.addEventListener('drop', event => {
      const files = clipboardImageFiles(event.dataTransfer);
      if (!files.length) return;
      event.preventDefault();
      const range = editor.ownerDocument.caretRangeFromPoint?.(event.clientX, event.clientY);
      if (range && editor.contains(range.startContainer)) editor._announcementRange = range;
      void insertImageFiles(files);
    });
    updateCount();
  }
  // reply: { title, recipients, send(body) } sends a message to fixed people right away (used for feedback replies).
  async function editAnnouncement(announcement = null, { recipients = [], reply = null } = {}) {
    const editing = Boolean(announcement);
    const lockAudience = Boolean(reply);
    let picker = null;
    const dialog = showAdminDialog({
      kicker: '消息通知',
      title: reply ? '回复用户' : editing ? '编辑消息' : '新增消息',
      description: reply ? '发送后只有这位用户能在消息通知中看到。' : editing ? '保存后用户端会立即显示最新内容，用户的已读状态会保留。' : '可以发给所有用户，也可以只发给指定用户。',
      submit: reply ? '发送' : editing ? '保存' : '创建',
      busyLabel: reply ? '发送中…' : '保存中…',
      size: 'wide',
      html: announcementEditorMarkup({ lockAudience }),
      onRender: body => {
        const initialRecipients = editing ? (announcement.recipients || []) : recipients;
        picker = bindRecipientPicker(body, { audience: editing ? (announcement.audience || 'all') : recipients.length ? 'users' : 'all', recipients: initialRecipients, lockAudience });
      },
      validate: values => {
        if (!values.title.trim()) return '请填写消息标题。';
        if (!richTextPlainText(values.content) && !/<img\b/i.test(values.content)) return '请填写消息正文。';
        if (picker?.audience() === 'users' && !picker.recipientIds().length) return '请至少选择一位接收用户。';
        return null;
      },
      onSubmit: async values => {
        const editor = $('#adminAnnouncementEditor');
        if (editor) { await normalizeAnnouncementImages(editor); values.content = editor.innerHTML; }
        if (reply) { await reply.send({ title: values.title, content: values.content }); toast('回复已发送'); return; }
        const audience = picker?.audience() || 'all';
        const body = { title: values.title, content: values.content, status: values.status, audience, ...(audience === 'users' ? { recipientIds: picker.recipientIds() } : {}) };
        if (editing) await api(`/api/admin/announcements/${encodeURIComponent(announcement.id)}`, { method: 'PATCH', body: JSON.stringify({ ...body, expectedVersion: announcement.version }) });
        else await api('/api/admin/announcements', { method: 'POST', body: JSON.stringify(body) });
        toast(editing ? '消息已保存' : `消息已创建${values.status === 'published' ? '并发布' : ''}`);
        if (state.view === 'announcements') await fetchAnnouncements();
      },
    });
    $('#adminAnnouncementTitle').value = announcement?.title || reply?.title || '';
    if ($('#adminAnnouncementStatus')) $('#adminAnnouncementStatus').value = announcement?.status || (recipients.length ? 'published' : 'draft');
    bindAnnouncementEditor(announcement?.contentHtml || announcement?.content || '');
    return dialog;
  }

  const announcementStatusTabs = [['', '全部'], ['published', '已发布'], ['draft', '草稿'], ['archived', '已归档']];
  const announcementAudienceFilterTabs = [['', '全部对象'], ['all', '全部用户'], ['users', '指定用户']];
  const audienceText = item => item.audience === 'users' ? `指定 ${money(item.recipientCount || 0)} 人` : '全部用户';
  async function loadAnnouncements() {
    const root = $('#view-announcements');
    const filters = state.filters.announcements;
    root.innerHTML = pageHead('announcementsTitle', '消息通知', '发给所有用户或指定用户，已发布内容会显示在用户的消息通知中', `${refreshButton('announcements')}<button class="btn btn-primary" id="addAnnouncement" type="button">${icon('plus')}新增消息</button>`) + `
      <div class="panel">
        <div class="toolbar">${segmented('announcementStatus', announcementStatusTabs, filters.status, '按发布状态筛选')}${segmented('announcementAudienceFilter', announcementAudienceFilterTabs, filters.audience || '', '按发送对象筛选')}</div>
        <div id="announcementTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    $('#addAnnouncement').onclick = () => editAnnouncement();
    bindRefresh($('[data-refresh="announcements"]', root), fetchAnnouncements);
    $$('[data-seg="announcementStatus"]', root).forEach(button => button.onclick = () => {
      filters.status = button.dataset.value;
      $$('[data-seg="announcementStatus"]', root).forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      fetchAnnouncements();
    });
    $$('[data-seg="announcementAudienceFilter"]', root).forEach(button => button.onclick = () => {
      filters.audience = button.dataset.value;
      $$('[data-seg="announcementAudienceFilter"]', root).forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      fetchAnnouncements();
    });
    await fetchAnnouncements();
  }

  async function fetchAnnouncements() {
    const table = $('#announcementTable'); if (!table) return;
    const filters = state.filters.announcements;
    const token = nextRequest('announcements');
    markLoading(table);
    try {
      const query = new URLSearchParams();
      if (filters.status) query.set('status', filters.status);
      if (filters.audience) query.set('audience', filters.audience);
      const data = await api(`/api/admin/announcements${query.size ? `?${query}` : ''}`);
      if (isStale('announcements', token)) return;
      const items = data.items || [];
      table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="公告列表"><thead><tr><th>消息</th><th>发送对象</th><th>状态</th><th>发布时间</th><th>最近更新</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(item => `<tr><td style="white-space:normal;min-width:320px"><button class="link-button" type="button" data-edit-announcement="${esc(item.id)}">${esc(item.title)}</button><div class="announcement-preview">${esc(item.contentText || richTextPlainText(item.content))}</div></td><td>${item.audience === 'users' ? `<span class="tag is-brand">${audienceText(item)}</span>` : `<span class="tag">${audienceText(item)}</span>`}</td><td>${badge(item.status, announcementStatusKind(item.status))}</td><td>${date(item.publishedAt)}</td><td>${date(item.updatedAt)}</td><td class="is-actions"><div class="actions"><button class="btn btn-sm" data-edit-announcement="${esc(item.id)}" type="button">${icon('pencil')}编辑</button></div></td></tr>`).join('')}</tbody></table></div><div class="pagination"><span>共 ${money(items.length)} 条消息</span></div>`
        : emptyMarkup(filters.status || filters.audience ? '没有符合条件的消息' : '还没有消息', filters.status || filters.audience ? '切换筛选条件查看其他消息。' : '新增一条消息，通知所有用户或指定用户。', filters.status || filters.audience ? '' : `<button class="btn btn-primary btn-sm" type="button" data-empty-create>${icon('plus')}新增消息</button>`);
      doneLoading(table);
      $('[data-empty-create]', table)?.addEventListener('click', () => editAnnouncement());
      $$('[data-edit-announcement]', table).forEach(button => button.onclick = () => openAnnouncement(button.dataset.editAnnouncement, button.closest('tr')?.querySelector('.btn[data-edit-announcement]')));
    } catch (error) {
      if (isStale('announcements', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'announcements');
      bindRetry(table, 'announcements', fetchAnnouncements);
    }
  }

  // The list only carries previews; load the full announcement (with pictures) when opening it.
  async function openAnnouncement(id, button) {
    if (!id || button?.dataset.busy) return;
    setButtonBusy(button, true, '打开中…');
    let announcement;
    try {
      announcement = (await api(`/api/admin/announcements/${encodeURIComponent(id)}`, { timeout: 60000 })).announcement;
    } catch (error) {
      toastError(error);
      return;
    } finally {
      setButtonBusy(button, false);
    }
    await editAnnouncement(announcement);
  }

  /* ---------- 建议与需求 ---------- */
  const feedbackCategoryLabels = { suggestion: '功能建议', feature: '新功能需求', model: '模型需求', bug: '问题反馈' };
  const feedbackStatusLabels = { new: '待处理', reviewing: '评估中', planned: '已采纳', done: '已上线', declined: '暂不考虑' };
  const feedbackStatusKinds = { new: 'warn', reviewing: 'info', planned: 'ok', done: 'ok', declined: 'muted' };
  const feedbackStatusBadge = value => pill(feedbackStatusLabels[value] || value, feedbackStatusKinds[value] || 'muted');
  const feedbackCategoryTag = value => `<span class="tag${value === 'model' ? ' is-brand' : ''}">${esc(feedbackCategoryLabels[value] || value)}</span>`;
  const feedbackUser = item => userIdentity({ adminAlias: item.adminAlias, nickname: item.nickname, phoneNumber: item.phoneNumber, username: item.username || item.userId });

  function renderFeedbackBadge(count) {
    const navBadge = $('[data-feedback-new]');
    if (!navBadge) return;
    navBadge.hidden = !count;
    navBadge.textContent = count > 99 ? '99+' : String(count);
    if (count) navBadge.setAttribute('aria-label', `${count} 条待处理`); else navBadge.removeAttribute('aria-label');
  }
  async function refreshFeedbackBadge() {
    if (!state.admin) return;
    try { renderFeedbackBadge(Number((await api('/api/admin/feedback/unread')).newCount) || 0); } catch {}
  }

  async function loadFeedback() {
    const root = $('#view-feedback');
    const filters = state.filters.feedback;
    root.innerHTML = pageHead('feedbackTitle', '建议与需求', '用户提交的功能建议、新功能需求、模型需求和问题反馈', refreshButton('feedback')) + `
      <div class="panel">
        <form id="feedbackFilters" class="toolbar" role="search">
          <label class="field is-wide"><span class="field-label">搜索</span><span class="search-input">${icon('search')}<input id="feedbackQuery" data-search value="${esc(filters.query)}" placeholder="内容、联系方式、用户名或手机号" autocomplete="off" spellcheck="false"></span></label>
          <label class="field"><span class="field-label">处理状态</span><select id="feedbackStatus"><option value="">全部状态</option>${Object.entries(feedbackStatusLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label class="field"><span class="field-label">类型</span><select id="feedbackCategory"><option value="">全部类型</option>${Object.entries(feedbackCategoryLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
        </form>
        <div id="feedbackTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    $('#feedbackStatus').value = filters.status;
    $('#feedbackCategory').value = filters.category;
    const apply = () => { filters.query = $('#feedbackQuery').value.trim(); filters.status = $('#feedbackStatus').value; filters.category = $('#feedbackCategory').value; fetchFeedback(); };
    $('#feedbackFilters').onsubmit = event => { event.preventDefault(); apply(); };
    $('#feedbackQuery').addEventListener('input', debounce(apply, 400));
    $('#feedbackStatus').onchange = $('#feedbackCategory').onchange = apply;
    $('[data-reset]', root).onclick = () => { $('#feedbackQuery').value = ''; $('#feedbackStatus').value = ''; $('#feedbackCategory').value = ''; apply(); };
    bindRefresh($('[data-refresh="feedback"]', root), fetchFeedback);
    await fetchFeedback();
  }

  async function fetchFeedback() {
    const table = $('#feedbackTable'); if (!table) return;
    const filters = state.filters.feedback;
    const token = nextRequest('feedback');
    markLoading(table);
    try {
      const query = new URLSearchParams();
      for (const key of ['status', 'category', 'query']) if (filters[key]) query.set(key, filters[key]);
      const data = await api(`/api/admin/feedback${query.size ? `?${query}` : ''}`);
      if (isStale('feedback', token)) return;
      renderFeedbackBadge(Number(data.newCount) || 0);
      const items = data.items || [];
      const filtered = Boolean(filters.category || filters.query || (filters.status && filters.status !== 'new'));
      table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="建议与需求列表"><thead><tr><th>内容</th><th>用户</th><th>状态</th><th>提交时间</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(item => `<tr>
          <td style="white-space:normal;min-width:360px"><div class="feedback-row-head">${feedbackCategoryTag(item.category)}${item.replied ? '<span class="tag">已回复</span>' : ''}</div><button class="link-button feedback-row-content" type="button" data-open-feedback="${esc(item.id)}">${esc(item.content)}</button></td>
          <td>${feedbackUser(item)}</td>
          <td>${feedbackStatusBadge(item.status)}</td>
          <td>${date(item.createdAt)}</td>
          <td class="is-actions"><div class="actions"><button class="btn btn-sm" type="button" data-open-feedback="${esc(item.id)}">${icon('pencil')}处理</button></div></td>
        </tr>`).join('')}</tbody></table></div><div class="pagination"><span>${items.length < data.total ? `显示最近 ${money(items.length)} 条，共 ${money(data.total)} 条` : `共 ${money(data.total)} 条`}</span></div>`
        : emptyMarkup(filtered ? '没有符合条件的反馈' : filters.status === 'new' ? '没有待处理的反馈' : '还没有反馈', filtered ? '换个关键词或类型再试。' : '用户提交的建议与需求会显示在这里。');
      doneLoading(table);
      $$('[data-open-feedback]', table).forEach(button => button.onclick = () => openFeedback(button.dataset.openFeedback));
    } catch (error) {
      if (isStale('feedback', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'feedback');
      bindRetry(table, 'feedback', fetchFeedback);
    }
  }

  function feedbackDetailMarkup(item) {
    const client = [item.client?.platform, item.client?.appVersion && `v${item.client.appVersion}`].filter(Boolean).join(' · ');
    return `<div class="feedback-detail">
      <div class="feedback-detail-meta">${feedbackCategoryTag(item.category)}<span>${date(item.createdAt)}</span>${client ? `<span>${esc(client)}</span>` : ''}</div>
      <p class="feedback-detail-content">${esc(item.content)}</p>
      <dl class="feedback-detail-facts">
        <div><dt>用户</dt><dd><button class="link-button" type="button" data-feedback-user="${esc(item.userId)}">${feedbackUser(item)}</button></dd></div>
        <div><dt>联系方式</dt><dd>${plain(item.contact)}</dd></div>
        <div><dt>回复</dt><dd>${item.replyAnnouncementId ? '已通过消息通知回复' : '<span class="muted">尚未回复</span>'}</dd></div>
      </dl>
      <div class="feedback-detail-form">
        <label class="admin-dialog-field" for="adminFeedbackStatus"><span>处理状态</span><select id="adminFeedbackStatus" data-admin-dialog-field="status">${Object.entries(feedbackStatusLabels).map(([value, label]) => `<option value="${value}"${item.status === value ? ' selected' : ''}>${label}</option>`).join('')}</select><small>用户能在“我的反馈”里看到处理状态。</small></label>
        <label class="admin-dialog-field" for="adminFeedbackNote"><span>内部备注</span><textarea id="adminFeedbackNote" data-admin-dialog-field="adminNote" rows="3" maxlength="2000" placeholder="仅管理员可见，例如排期、负责人">${esc(item.adminNote)}</textarea></label>
      </div>
      <div class="user-detail-actions"><button class="btn" type="button" data-feedback-reply>${icon('megaphone')}${item.replyAnnouncementId ? '再次回复' : '回复用户'}</button></div>
    </div>`;
  }

  async function openFeedback(id) {
    let item;
    try { item = (await api(`/api/admin/feedback/${encodeURIComponent(id)}`)).feedback; } catch (error) { toastError(error); return; }
    let next = '';
    await showAdminDialog({
      kicker: '建议与需求',
      title: `${feedbackCategoryLabels[item.category] || '反馈'}`,
      size: 'wide',
      html: feedbackDetailMarkup(item),
      submit: '保存',
      cancel: '关闭',
      onRender: body => {
        $('[data-feedback-reply]', body).onclick = () => { next = 'reply'; finishAdminDialog(null); };
        $('[data-feedback-user]', body).onclick = () => { next = 'user'; finishAdminDialog(null); };
      },
      onSubmit: async values => {
        const data = await api(`/api/admin/feedback/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status: values.status, adminNote: values.adminNote, expectedVersion: item.version }) });
        item = data.feedback;
        toast('已保存');
      },
    });
    if (next === 'user') { await showUser(item.userId); return; }
    if (next === 'reply') {
      await editAnnouncement(null, { recipients: [{ id: item.userId, username: item.username, nickname: item.nickname, phoneNumber: item.phoneNumber, adminAlias: item.adminAlias }], reply: {
        title: '关于你的建议',
        send: async body => { item = (await api(`/api/admin/feedback/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify(body) })).feedback; },
      } });
    }
    if (state.view === 'feedback') await fetchFeedback(); else refreshFeedbackBadge();
  }

  /* ---------- 渠道与 Key ---------- */
  function credentialDialogFields(credential = null) {
    return [
      { name: 'channelName', label: '渠道名称', type: 'text', value: credential?.channelName || '', placeholder: '例如 WJ', required: true, maxLength: 100, help: '同一渠道可以添加多个不同权限的 Key。' },
      { name: 'label', label: 'Key 名称', type: 'text', value: credential?.label || '', placeholder: '例如 Seedance 2.5 专用 Key', required: true, maxLength: 100 },
      { name: 'provider', label: 'Provider 标识', type: 'text', value: credential?.provider || 'wj', placeholder: '例如 wj', required: true, maxLength: 80 },
      { name: 'adapterType', label: '接口协议', type: 'select', value: credential?.adapterType || 'wj-video', options: Object.entries(adapterLabels).map(([value, label]) => ({ value, label })), required: true },
      { name: 'baseUrl', label: 'API Base URL', type: 'url', value: credential?.baseUrl || '', placeholder: 'https://example.com', required: true, maxLength: 500, span: 'full' },
      { name: 'apiKey', label: credential ? '更换 API Key' : 'API Key', type: 'password', value: '', placeholder: credential ? '留空则保持当前 Key 不变' : '请输入 API Key', required: !credential, maxLength: 2000, span: 'full', help: 'Key 加密保存在服务端，页面不会显示明文。' },
      { name: 'enabled', type: 'checkbox', label: '启用该 Key', checked: credential ? credential.enabled : true, help: '停用后，使用该 Key 的线路不会再被选用。' },
    ];
  }

  function validateCredentialDialog(input, editing = false) {
    const required = ['channelName', 'label', 'provider', 'adapterType', 'baseUrl'].every(name => String(input[name] || '').trim());
    if (!required) return '请完整填写渠道名称、Key 名称、Provider 标识、接口协议和 API Base URL。';
    let validUrl = false;
    try { validUrl = ['http:', 'https:'].includes(new URL(input.baseUrl).protocol); } catch {}
    if (!validUrl) return 'API Base URL 需要以 http:// 或 https:// 开头。';
    if (!editing && !String(input.apiKey || '').trim()) return '请填写 API Key。';
    return null;
  }

  async function editCredential(credential) {
    if (!credential) return;
    await showAdminDialog({ kicker: '渠道与 Key', title: `编辑 ${credential.channelName} · ${credential.label}`, submit: '保存', fields: credentialDialogFields(credential), validate: values => validateCredentialDialog(values, true), onSubmit: async values => { await api(`/api/admin/model-route-credentials/${encodeURIComponent(credential.id)}`, { method: 'PATCH', body: JSON.stringify({ ...values, expectedVersion: credential.version }) }); toast('渠道 Key 已更新'); await loadCredentials(); if (state.routeData) state.routeData = null; } });
  }

  async function addCredential() {
    await showAdminDialog({ kicker: '渠道与 Key', title: '新增渠道 Key', description: '保存后即可在模型线路中选择这个 Key。', submit: '添加', busyLabel: '添加中…', fields: credentialDialogFields(), validate: values => validateCredentialDialog(values, false), onSubmit: async values => { await api('/api/admin/model-route-credentials', { method: 'POST', body: JSON.stringify(values) }); toast('渠道 Key 已添加'); await loadCredentials(); } });
  }

  async function checkCredential(id, button) {
    setButtonBusy(button, true, '检查中…');
    try {
      const result = await api('/api/admin/model-route-credentials/check', { method: 'POST', body: JSON.stringify({ credentialId: id }) });
      if (result.image) { toast(result.image.message, result.image.ok ? 'success' : 'error'); return; }
      mergeCheckedRoutes(result.items, result.prices);
      const bad = (result.items || []).filter(item => routeNeedsAttention(item)).length;
      toast(bad ? `已检查 ${result.items?.length || 0} 条线路，其中 ${bad} 条异常` : `检查完成，已更新 ${result.items?.length || 0} 条线路`, bad ? 'error' : 'success');
    } catch (error) { toastError(error); }
    finally { setButtonBusy(button, false); }
  }

  async function loadCredentials() {
    const root = $('#view-credentials');
    const head = pageHead('credentialsTitle', '渠道与 Key', '管理上游渠道和不同权限的 API Key，并检查每个 Key 可调用的模型', `${refreshButton('credentials')}<button class="btn btn-primary" id="addCredential" type="button">${icon('plus')}新增渠道 Key</button>`);
    if (!$('#credentialTable', root)) root.innerHTML = `${head}<div class="panel"><p class="panel-note">${icon('info')}Key 仅显示掩码。停用 Key 后，关联线路会被自动跳过。</p><div id="credentialTable" data-table>${skeletonMarkup()}</div></div>`;
    $('#addCredential').onclick = addCredential;
    bindRefresh($('[data-refresh="credentials"]', root), loadCredentials);
    const table = $('#credentialTable');
    const token = nextRequest('credentials');
    markLoading(table);
    try {
      const data = await api('/api/admin/model-route-credentials');
      if (isStale('credentials', token)) return;
      const items = data.items || [];
      table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="渠道 Key 列表" style="min-width:980px"><thead><tr><th>渠道</th><th>Key</th><th>接口协议</th><th>API Base URL</th><th>状态</th><th class="is-num">关联线路</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(item => `<tr>
          <td><div class="cell-stack"><b>${esc(item.channelName)}</b><span class="detail">${esc(item.provider)}</span></div></td>
          <td><div class="cell-stack"><b>${esc(item.label)}</b><code class="muted">${esc(item.keyHint || (item.configured ? '已配置' : '未配置'))}</code></div></td>
          <td>${esc(adapterLabels[item.adapterType] || item.adapterType)}</td>
          <td>${idText(item.baseUrl, 'URL')}</td>
          <td>${item.enabled ? badge(item.configured ? 'configured' : 'credential_error') : badge('disabled')}</td>
          <td class="is-num">${money(item.routeCount)}</td>
          <td class="is-actions"><div class="actions"><button class="btn btn-sm" data-check-credential="${esc(item.id)}" type="button">检查模型</button><button class="btn btn-sm" data-edit-credential="${esc(item.id)}" type="button">编辑</button></div></td>
        </tr>`).join('')}</tbody></table></div>`
        : emptyMarkup('还没有渠道 Key', '添加渠道 Key 后，就可以在模型线路中选择它。', `<button class="btn btn-primary btn-sm" type="button" data-empty-create>${icon('plus')}新增渠道 Key</button>`);
      doneLoading(table);
      $('[data-empty-create]', table)?.addEventListener('click', addCredential);
      $$('[data-edit-credential]', table).forEach(button => button.onclick = () => editCredential(items.find(item => item.id === button.dataset.editCredential)));
      $$('[data-check-credential]', table).forEach(button => button.onclick = () => checkCredential(button.dataset.checkCredential, button));
    } catch (error) {
      if (isStale('credentials', token)) return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'credentials');
      bindRetry(table, 'credentials', loadCredentials);
    }
  }

  /* ---------- 模型与价格 ---------- */
  function routeIdsForModel(modelId, routeData = state.routeData) {
    const legacySeedanceIds = new Set(['seedance-2.0', 'seedance-2.0-text', 'seedance-2.0-img']);
    return (routeData?.items || [])
      .filter(route => route.logicalModelId === modelId || (modelId === 'seedance-2.0' && legacySeedanceIds.has(route.logicalModelId)))
      .map(route => route.id);
  }

  function routeIsEnabled(route, routeData = state.routeData) {
    const channel = (routeData?.channels || []).find(item => item.id === route.credentialId);
    return Boolean(route.adminEnabled) && channel?.enabled !== false;
  }

  function routeNeedsAttention(route, routeData = state.routeData) {
    return routeIsEnabled(route, routeData) && ['missing', 'credential_error', 'probe_error'].includes(route.catalogStatus);
  }

  function modelCheckStatus(modelId, routeData = state.routeData) {
    const ids = routeIdsForModel(modelId, routeData);
    const routes = (routeData?.items || []).filter(route => ids.includes(route.id));
    if (!routes.length) return { value: 'unknown', label: '无需线路', kind: 'none' };
    const enabled = routes.filter(route => routeIsEnabled(route, routeData));
    if (!enabled.length) return { value: 'disabled', label: '已停用', kind: 'muted' };
    const available = enabled.filter(route => route.catalogStatus === 'available');
    if (available.length === enabled.length) return { value: 'available', label: '全部可用', kind: 'ok' };
    if (available.length) return { value: 'available', label: '部分可用', kind: 'warn' };
    if (enabled.every(route => route.catalogStatus === 'missing')) return { value: 'missing', label: status('missing'), kind: 'bad' };
    if (enabled.some(route => route.catalogStatus === 'unknown')) return { value: 'unknown', label: '待检查', kind: 'warn' };
    return { value: 'unavailable', label: '暂无可用线路', kind: 'bad' };
  }

  function modelCheckMarkup(model, routeData = state.routeData) {
    const imageRoutes = (state.imageRouteData?.items || []).filter(route => route.modelId === model.modelId);
    if ((state.imageRouteData?.models || []).some(item => item.id === model.modelId)) {
      const usable = imageRoutes.filter(route => route.usable).length;
      return !imageRoutes.length ? pill('暂无线路', 'bad') : usable === imageRoutes.length ? pill('全部可用', 'ok') : usable ? pill('部分可用', 'warn') : pill('暂无可用线路', 'bad');
    }
    const result = modelCheckStatus(model.modelId, routeData);
    return result.kind === 'none' ? '<span class="muted">—</span>' : pill(result.label, result.kind);
  }

  function renderModelPanel(modelItems = state.modelItems, routeData = state.routeData) {
    const root = $('#modelPanel');
    if (!root) return;
    const kindOrder = kind => ({ image: 0, video: 1 }[kind] ?? 2);
    const sorted = [...modelItems].sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || Number(a.sortOrder) - Number(b.sortOrder));
    let lastKind = null;
    root.innerHTML = `<div class="panel-head"><div><h3>模型控制</h3><p>“用户端展示”决定客户端是否显示该模型；“接收新任务”决定服务端是否接受新的生成请求。</p></div></div>${sorted.length ? `<div class="table-wrap" style="border:0;border-radius:0"><table aria-label="模型控制列表"><thead><tr><th>模型</th><th>用户端展示</th><th>接收新任务</th><th>线路状态</th><th class="is-num">排序</th><th class="is-actions">操作</th></tr></thead><tbody>${sorted.map(model => {
      const routeIds = routeIdsForModel(model.modelId, routeData);
      const groupRow = model.kind !== lastKind ? `<tr class="table-group-row"><td colspan="6">${esc(kindLabels[model.kind] || model.kind || '其他')}模型</td></tr>` : '';
      lastKind = model.kind;
      const description = model.description || '';
      return `${groupRow}<tr><td><b>${esc(model.modelId)}</b>${model.isNew ? ` ${pill('New', 'ok')}` : ''}${description ? `<small class="muted model-control-description">${esc(description)}</small>` : ''}</td><td>${model.userVisible ? pill('显示', 'ok') : pill('隐藏', 'muted')}</td><td>${model.enabled ? pill('接收中', 'ok') : pill('已暂停', 'warn')}</td><td>${modelCheckMarkup(model, routeData)}</td><td class="is-num">${money(model.sortOrder)}</td><td class="is-actions"><div class="actions">${routeIds.length ? `<button class="btn btn-sm" data-check-model="${esc(model.modelId)}" type="button">检查线路</button>` : ''}<button class="btn btn-sm" data-model="${esc(model.modelId)}" type="button">编辑</button></div></td></tr>`;
    }).join('')}</tbody></table></div>` : emptyMarkup('暂无模型配置')}`;
    $$('[data-model]', root).forEach(button => button.onclick = () => editModel(modelItems.find(item => item.modelId === button.dataset.model)));
    $$('[data-check-model]', root).forEach(button => button.onclick = () => checkRoutes(routeIdsForModel(button.dataset.checkModel, routeData), button));
  }

  function mergeCheckedRoutes(items = [], prices = null) {
    if (!state.routeData || !Array.isArray(items)) return;
    const updates = new Map(items.map(item => [item.id, item]));
    state.routeData = {
      ...state.routeData,
      items: state.routeData.items.map(item => updates.get(item.id) || item),
      prices: prices || state.routeData.prices,
    };
    renderRoutePanel(state.routeData);
    renderModelPanel(state.modelItems, state.routeData);
  }

  const modelTabs = [['routes', '视频线路'], ['imageRoutes', '图像线路'], ['models', '模型控制'], ['pricing', '价格设置']];
  const modelPanelIds = { routes: 'routePanel', imageRoutes: 'imageRoutePanel', models: 'modelPanel', pricing: 'pricingPanel' };
  function selectModelsTab(tab) {
    state.modelsTab = modelTabs.some(([key]) => key === tab) ? tab : 'routes';
    $$('#view-models [role="tab"]').forEach(button => {
      const active = button.dataset.tab === state.modelsTab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    Object.entries(modelPanelIds).forEach(([key, id]) => {
      const panel = $(`#${id}`);
      if (!panel) return;
      panel.hidden = key !== state.modelsTab;
      if (panel.hidden) {
        delete panel.dataset.nextIssue;
        $('.is-issue-target', panel)?.classList.remove('is-issue-target');
      }
    });
  }

  function updateModelsContent(render) {
    const root = $('#view-models');
    const scroller = document.scrollingElement || document.documentElement;
    const position = { top: scroller.scrollTop, left: scroller.scrollLeft };
    const tableKey = (wrap, index) => $('table', wrap)?.getAttribute('aria-label') || `table-${index}`;
    const tablePositions = new Map($$('.table-wrap', root).map((wrap, index) => [tableKey(wrap, index), { top: wrap.scrollTop, left: wrap.scrollLeft }]));
    render();
    $$('.table-wrap', root).forEach((wrap, index) => {
      const saved = tablePositions.get(tableKey(wrap, index));
      if (saved) { wrap.scrollTop = saved.top; wrap.scrollLeft = saved.left; }
    });
    scroller.scrollTop = position.top;
    scroller.scrollLeft = position.left;
  }

  async function loadModels({ refreshPricing = true } = {}) {
    const root = $('#view-models');
    const initialLoad = !$('#routePanel', root);
    if (initialLoad) {
      root.innerHTML = pageHead('modelsTitle', '模型与价格', '管理调用线路、用户端模型展示和平台价格', `<button class="btn" data-copy-prices type="button">${icon('copy')}复制价格</button>${refreshButton('models')}`) + `
      <div class="tabs" role="tablist" aria-label="模型与价格">${modelTabs.map(([key, label]) => `<button class="tab" role="tab" type="button" id="modelsTab-${key}" data-tab="${key}" aria-controls="${modelPanelIds[key]}">${label}</button>`).join('')}</div>
      <div id="routePanel" class="panel" role="tabpanel" aria-labelledby="modelsTab-routes">${skeletonMarkup(8)}</div>
      <div id="imageRoutePanel" class="panel" role="tabpanel" aria-labelledby="modelsTab-imageRoutes">${skeletonMarkup(6)}</div>
      <div id="modelPanel" class="panel" role="tabpanel" aria-labelledby="modelsTab-models">${skeletonMarkup(8)}</div>
      <div id="pricingPanel" class="panel" role="tabpanel" aria-labelledby="modelsTab-pricing">${skeletonMarkup(6)}</div>`;
      const tabs = $$('[role="tab"]', root);
      tabs.forEach((button, index) => {
        button.onclick = () => selectModelsTab(button.dataset.tab);
        button.onkeydown = event => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
          selectModelsTab(next.dataset.tab); next.focus();
        };
      });
      selectModelsTab(state.modelsTab);
    }
    const refresh = $('[data-refresh="models"]', root);
    refresh.onclick = loadModels;
    const copyPrices = $('[data-copy-prices]', root);
    if (copyPrices) copyPrices.onclick = () => copyPriceSheet(copyPrices);
    setButtonBusy(refresh, true, '刷新中…');
    const token = nextRequest('models');
    try {
      const [models, pricing, routes, imageRoutes] = await Promise.all([api('/api/admin/models'), initialLoad || refreshPricing ? api('/api/admin/pricing') : null, api('/api/admin/model-routes'), api('/api/admin/image-routes')]);
      if (isStale('models', token)) return;
      state.modelItems = models.items || [];
      state.routeData = routes;
      state.imageRouteData = imageRoutes;
      updateModelsContent(() => {
        renderRoutePanel(routes);
        renderImageRoutePanel(imageRoutes);
        renderModelPanel(state.modelItems, routes);
        if (pricing) renderPricingPanel(pricing);
        selectModelsTab(state.modelsTab);
      });
    } catch (error) {
      if (isStale('models', token)) return;
      if (!initialLoad && state.routeData) { toastError(error); return; }
      ['#routePanel', '#imageRoutePanel', '#modelPanel', '#pricingPanel'].forEach(selector => { const panel = $(selector); if (panel) { panel.innerHTML = errorMarkup(error.message, 'models'); bindRetry(panel, 'models', loadModels); } });
    } finally {
      if (!isStale('models', token)) setButtonBusy(refresh, false);
    }
  }

  // 每次点击都重新读取用户当前看到的价格，避免页面停留太久后复制到旧价格。
  async function copyPriceSheet(button) {
    if (button.dataset.busy) return;
    setButtonBusy(button, true, '复制中…');
    try {
      const { text, modelCount } = formatPriceSheet(await api('/api/public/model-prices'));
      if (!modelCount) { toast('暂无可复制的价格', 'error'); return; }
      await navigator.clipboard.writeText(text);
      const unpublished = $$('#pricingForm input, #pricingForm select').some(input => input.value.trim() !== input.dataset.original);
      toast(unpublished ? `已复制 ${modelCount} 个模型的价格，未发布的修改不包含在内` : `已复制 ${modelCount} 个模型的价格`, unpublished ? 'info' : 'success');
    } catch (error) {
      toast(error?.name === 'NotAllowedError' ? '复制失败，请允许浏览器访问剪贴板后重试' : error?.message || '复制失败，请稍后重试', 'error');
    } finally {
      setButtonBusy(button, false);
    }
  }

  function renderPricingPanel(pricing) {
    const root = $('#pricingPanel'); if (!root) return;
    const current = pricing.current || {};
    const history = (pricing.history || []).slice(0, 6);
    const fields = pricing.fields || [];
    const groups = [...fields.reduce((map, field) => map.set(field.label, [...(map.get(field.label) || []), field]), new Map())];
    const priceLabel = field => field.modelId === 'llm' ? ({ input: '普通输入', output: '输出', 'cache-read': '缓存读取', 'cache-creation': '缓存创建' }[field.quality] || field.quality) : field.quality;
    const billingSelect = field => field.billingUnit ? `<label class="field price-field" data-price-field><span class="field-label">计费类型</span><select name="videoBillingMode:${esc(field.modelId)}" data-original="${esc(field.billingUnit)}"><option value="second" ${field.billingUnit === 'second' ? 'selected' : ''}>按秒生成</option><option value="request" ${field.billingUnit === 'request' ? 'selected' : ''}>按次生成</option></select></label>` : '';
    const priceInput = (name, label, value, unit = '') => `<label class="field price-field" data-price-field><span class="field-label">${esc(label)}${unit ? `<small>${esc(unit)}</small>` : ''}</span><input name="${esc(name)}" value="${esc(value)}" data-original="${esc(value)}" inputmode="decimal" required autocomplete="off"></label>`;
    root.innerHTML = `<div class="panel-head"><div><h3>价格设置</h3><p>当前版本 v${esc(current.version)} · 新价格仅对之后提交的任务生效，历史版本保留只读。</p></div></div>
      <form id="pricingForm" novalidate>
        <div class="panel-body">
          <section class="price-section"><h4>通用价格</h4><p>未单独设置价格的图片、视频任务按此计费，单位为积分。</p><div class="price-grid">${priceInput('imagePerRequest', '图片', current.imagePerRequest, '积分 / 次')}${priceInput('videoPerSecond', '视频', current.videoPerSecond, '积分 / 秒')}</div></section>
          ${groups.length ? `<section class="price-section"><h4>按模型设置</h4><p>图片、视频、音乐和语音单位为积分，文本模型单位为人民币。音乐按首计费。语音和音色设计试听按万字符计费；新音色首次用于配音时收取音色费用。视频按次生成时，每个视频收费相同；按秒生成时，按所选秒数计费。缓存读取、缓存创建按各自单价计费，普通输入不含这两类用量。Seedance 各线路的价格在“调用线路”中设置。</p><div class="price-grid is-models">${groups.map(([label, items]) => `<div class="price-model"><h5>${esc(label)}</h5>${billingSelect(items[0])}<div class="price-grid">${items.map(field => priceInput(`modelPrice:${field.key}`, priceLabel(field), field.amount, `/ ${field.unit}`)).join('')}</div></div>`).join('')}</div></section>` : ''}
        </div>
        <div class="sticky-bar"><span class="muted" data-price-dirty>价格未修改</span><div class="actions"><button class="btn" type="button" data-price-reset disabled>还原</button><button class="btn btn-primary" type="submit" disabled>发布新价格</button></div></div>
      </form>
      ${history.length ? `<div class="panel-head" style="border-top:1px solid var(--line-soft)"><div><h3>最近价格版本</h3></div></div><div class="table-wrap" style="border:0;border-radius:0 0 12px 12px"><table style="min-width:560px"><thead><tr><th>版本</th><th class="is-num">图片 / 次</th><th class="is-num">视频 / 秒</th><th>发布时间</th></tr></thead><tbody>${history.map(item => `<tr><td><b>v${esc(item.version)}</b>${String(item.version) === String(current.version) ? ' <span class="tag is-brand">当前</span>' : ''}</td><td class="is-num">${money(item.imagePerRequest)}</td><td class="is-num">${money(item.videoPerSecond)}</td><td>${date(item.createdAt)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    const form = $('#pricingForm');
    const submit = $('button[type="submit"]', form);
    const reset = $('[data-price-reset]', form);
    const labelFor = input => {
      const [kind] = input.name.split(':');
      const key = input.name.slice(kind.length + 1);
      if (kind === 'videoBillingMode') return `${fields.find(item => item.modelId === key)?.label || key} · 计费类型`;
      if (kind === 'imagePerRequest') return '图片 · 积分 / 次';
      if (kind === 'videoPerSecond') return '视频 · 积分 / 秒';
      const field = fields.find(item => item.key === key);
      const unit = field?.billingUnit ? (form.elements.namedItem(`videoBillingMode:${field.modelId}`)?.value === 'request' ? '次' : '秒') : field?.unit;
      return field ? `${field.label} · ${priceLabel(field)} / ${unit}` : input.name;
    };
    const changedInputs = () => $$('input, select', form).filter(input => input.value.trim() !== input.dataset.original);
    const updateDirty = () => {
      const changed = changedInputs();
      $$('[data-price-field]', form).forEach(field => field.classList.toggle('is-changed', changed.includes($('input, select', field))));
      $('[data-price-dirty]', form).innerHTML = changed.length ? `已修改 <b>${changed.length}</b> 项，发布后生效` : '价格未修改';
      submit.disabled = !changed.length;
      reset.disabled = !changed.length;
    };
    const updateUnits = () => {
      $$('select', form).forEach(select => {
        const modelId = select.name.slice('videoBillingMode:'.length);
        fields.filter(field => field.modelId === modelId).forEach(field => {
          const input = form.elements.namedItem(`modelPrice:${field.key}`);
          const label = input?.closest('label')?.querySelector('small');
          if (label) label.textContent = select.value === 'request' ? '/ 次' : '/ 秒';
        });
      });
    };
    form.addEventListener('input', () => { updateUnits(); updateDirty(); });
    form.addEventListener('change', () => { updateUnits(); updateDirty(); });
    reset.onclick = () => { $$('input, select', form).forEach(input => { input.value = input.dataset.original; }); updateUnits(); updateDirty(); };
    form.onsubmit = async event => {
      event.preventDefault();
      const changed = changedInputs();
      if (!changed.length) return;
      const invalid = $$('input', form).find(input => !input.value.trim() || !Number.isFinite(Number(input.value)) || Number(input.value) < 0);
      if (invalid) { toast(`“${labelFor(invalid)}”需要填写不小于 0 的数字`, 'error'); invalid.focus(); return; }
      const values = new FormData(form);
      await showAdminDialog({
        kicker: '价格设置',
        title: `发布价格版本 v${Number(current.version) + 1}？`,
        description: '发布后，新提交的任务会按新价格计费，已提交的任务不受影响。',
        size: 'wide',
        submit: '确认发布',
        busyLabel: '发布中…',
        html: `<div class="table-wrap"><table class="diff-table" style="min-width:480px"><thead><tr><th>项目</th><th class="is-num">当前</th><th class="is-num">修改为</th></tr></thead><tbody>${changed.map(input => `<tr><td>${esc(labelFor(input))}</td><td class="is-num">${esc(input.tagName === 'SELECT' ? (input.dataset.original === 'request' ? '按次生成' : '按秒生成') : input.dataset.original)}</td><td class="is-num">${esc(input.tagName === 'SELECT' ? (input.value === 'request' ? '按次生成' : '按秒生成') : input.value.trim())}</td></tr>`).join('')}</tbody></table></div>`,
        onSubmit: async () => {
          await api('/api/admin/pricing', { method: 'POST', body: JSON.stringify({ imagePerRequest: values.get('imagePerRequest'), videoPerSecond: values.get('videoPerSecond'), videoBillingModes: Object.fromEntries([...new Set(fields.filter(field => field.billingUnit).map(field => field.modelId))].map(id => [id, values.get(`videoBillingMode:${id}`)])), modelPrices: Object.fromEntries(fields.map(field => [field.key, values.get(`modelPrice:${field.key}`)])), expectedVersion: current.version }) });
          toast('新价格已发布');
          state.modelsTab = 'pricing';
          await loadModels();
        },
      });
    };
  }

  async function deleteRoute(route) {
    if (!route) return;
    await showAdminDialog({
      kicker: '调用线路', title: `删除线路“${route.displayName}”？`,
      html: `<p class="admin-dialog-confirmation is-danger">上游模型 <code>${esc(route.upstreamModelId)}</code>（${esc(route.quality)}）将不再用于新任务。若当前固定使用此线路，会恢复为自动选择。渠道 Key 和历史记录会保留。</p>`,
      submit: '确认删除', busyLabel: '删除中…', danger: true, size: 'narrow',
      onSubmit: async () => {
        await api(`/api/admin/model-routes/${encodeURIComponent(route.id)}`, { method: 'DELETE', body: JSON.stringify({ expectedVersion: route.version }) });
        toast('线路已删除');
        await loadModels({ refreshPricing: false });
      },
    });
  }

  function routeStatusBadge(route) {
    if (!route.adminEnabled && route.autoDisabled) return badge('auto_disabled', 'bad');
    if (!route.adminEnabled) return badge('disabled');
    const kind = route.catalogStatus === 'available' ? 'ok' : ['missing', 'credential_error'].includes(route.catalogStatus) ? 'bad' : 'warn';
    return badge(route.catalogStatus, kind);
  }

  function routeStatusCell(route) {
    const autoInfo = route.autoDisabled
      ? `<div class="route-message is-auto-disabled">${esc(route.autoDisabledReason || '连续多次生成失败，已自动停用')}</div><div class="detail">停用于 ${date(route.autoDisabledAt)}</div>`
      : '';
    const catalogInfo = route.catalogMessage ? `<div class="route-message" title="${esc(route.catalogMessage)}">${esc(route.catalogMessage)}</div>` : '';
    return `${routeStatusBadge(route)}${autoInfo}${catalogInfo}`;
  }

  async function enableRoute(route) {
    if (!route) return;
    await showAdminDialog({
      kicker: '调用线路', title: `恢复启用“${route.displayName}”？`,
      description: '该线路因连续生成失败被自动停用。恢复后会按优先级重新参与选路，失败计数从零开始。',
      submit: '确认启用', busyLabel: '启用中…', tone: 'info', size: 'narrow',
      onSubmit: async () => {
        await api(`/api/admin/model-routes/${encodeURIComponent(route.id)}`, { method: 'PATCH', body: JSON.stringify({ adminEnabled: true, expectedVersion: route.version }) });
        toast('线路已恢复启用');
        await loadModels({ refreshPricing: false });
      },
    });
  }

  // 连续秒数合并成区间（1–15 秒），档位仍多时只显示前几段，完整列表放在悬浮提示里，避免撑宽表格。
  function routeDurationText(durations) {
    const values = [...new Set((durations || []).map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
    const segments = [];
    for (const value of values) {
      const last = segments[segments.length - 1];
      if (last && value === last[1] + 1) last[1] = value; else segments.push([value, value]);
    }
    const labels = segments.map(([start, end]) => end - start >= 2 ? `${start}–${end}` : start === end ? `${start}` : `${start}、${end}`);
    const short = labels.length > 4 ? `${labels.slice(0, 3).join('、')} 等 ${values.length} 档` : labels.join('、');
    return { short: `${short} 秒`, full: `${values.join('、')} 秒` };
  }

  // 线路表列多，最近检查时间只显示月日时分，完整时间放在悬浮提示里。
  function routeCheckedText(value) {
    const parsed = value ? new Date(value) : null;
    if (!parsed || Number.isNaN(parsed.getTime())) return value ? esc(value) : '—';
    return parsed.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function routeRowMarkup(route, selected, needsAttention) {
    const durationText = routeDurationText(route.durations);
    return `<tr class="${selected ? 'is-selected' : ''}"${routeIssueAttributes(route, needsAttention)}>
      <td><span class="route-priority">${esc(route.priority)}</span></td>
      <td><div class="cell-stack"><span><b>${esc(route.displayName)}</b>${selected ? ' <span class="tag is-brand">当前使用</span>' : ''}</span>${idText(route.upstreamModelId, '上游模型 ID')}<span class="detail route-durations" title="可选时长 ${esc(durationText.full)}">可选时长 ${esc(durationText.short)}${route.textPlaceholderImage ? ' · 文生视频自动补图' : ''}</span></div></td>
      <td>${routeStatusCell(route)}</td>
      <td class="is-num"><b>¥${Number(Number(route.costYuan).toFixed(8))}</b><div class="detail">${route.billingUnit === 'request' ? '每次' : '每秒'}</div></td>
      <td class="is-num"><b>¥${Number(Number(route.salePriceYuan).toFixed(8))}</b><div class="detail">${route.billingUnit === 'request' ? '每次' : '每秒'}${route.salePriceConfigured ? '' : ' · 自动定价'}</div></td>
      <td title="${route.catalogCheckedAt ? date(route.catalogCheckedAt) : ''}">${routeCheckedText(route.catalogCheckedAt)}</td>
      <td class="is-actions"><div class="actions">${route.autoDisabled ? `<button class="btn btn-sm btn-primary" data-enable-route="${esc(route.id)}" type="button">恢复启用</button>` : ''}<button class="btn btn-sm" data-check-route="${esc(route.id)}" type="button">检查</button><button class="btn btn-sm" data-edit-route="${esc(route.id)}" type="button">编辑</button><button class="btn btn-sm btn-danger-ghost" data-delete-route="${esc(route.id)}" type="button">删除</button></div></td>
    </tr>`;
  }

  // 分组级别的标记只依赖 esc / routeModelLabels，线路行再交给 routeRowMarkup，
  // 这样空分组（例如尚未配置的 1080p 线路池）也能稳定渲染“新增线路”和选路策略。
  function renderRoutePanel(data) {
    const root = $('#routePanel'); if (!root) return;
    const families = ['wan-3.0', 'wan-3.0-value', 'happywan', 'happywan-value', 'kling-4.0', 'kling-4.5', 'kling-4.5-value', 'muse-2.0', 'muse-2.0-value', 'seedance-2.0', 'seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-flash', 'seedance-2.5-flash-value', 'magi-2', 'magi-2-value', 'seedance-2.0-fast', 'seedance-2.0-fast-value', 'seedance-2.0-mini', 'seedance-2.0-mini-value', 'seedance-2.0-value', 'seedance-2.5-value', 'seedance-2.6', 'seedance-2.6-value', 'seedance-2.6-flash', 'seedance-2.6-flash-value', 'minimax-h3-15s'];
    const normalizeModelId = id => /^seedance-?2\.0(?:[-_](?:text|img))$/.test(id) ? 'seedance-2.0' : id;
    const uniqueRoutes = new Map();
    const replacements = new Map();
    for (const route of [...(data.items || [])].sort((a, b) => Number(Boolean(b.updatedBy)) - Number(Boolean(a.updatedBy)) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || Number(b.version || 0) - Number(a.version || 0))) {
      const logicalModelId = normalizeModelId(route.logicalModelId);
      if (!families.includes(logicalModelId)) continue;
      const key = JSON.stringify([logicalModelId, route.quality, route.credentialId, route.upstreamModelId]);
      if (uniqueRoutes.has(key)) replacements.set(route.id, uniqueRoutes.get(key).id);
      else uniqueRoutes.set(key, { ...route, logicalModelId });
    }
    const items = [...uniqueRoutes.values()];
    const groups = families.flatMap(modelId => (routeModelQualities[modelId] || ['480p', '720p', '1080p']).map(quality => `${modelId}:${quality}`));
    const requestedFamily = normalizeModelId(root.dataset?.routeFilter || '');
    const activeFamily = families.includes(requestedFamily) ? requestedFamily : '';
    if (root.dataset) root.dataset.routeFilter = activeFamily;
    const visibleItems = items.filter(item => (!activeFamily || activeFamily === item.logicalModelId) && groups.includes(`${item.logicalModelId}:${item.quality}`));
    const availableTotal = visibleItems.filter(item => routeIsEnabled(item, data) && item.catalogStatus === 'available').length;
    const issues = new Set(visibleItems.filter(item => routeNeedsAttention(item, data)));
    const chips = [['', `全部 ${families.length}`], ...families.map(modelId => [modelId, routeModelLabels[modelId] || modelId])];
    root.innerHTML = `<div class="panel-head"><div><h3>视频模型调用线路</h3><p>共 ${visibleItems.length} 条线路 · ${availableTotal} 条可用${issues.size ? ` · <span class="danger-text">${issues.size} 条需要处理</span>` : ''} · 每 10 分钟自动检查一次；自动模式按优先级选择可用线路，负载均衡模式把任务交给较空闲的线路。</p></div><button class="btn" id="checkAllRoutes" type="button">检查全部线路</button></div>
      <div class="route-toolbar"><div class="chips" role="group" aria-label="按模型筛选线路">${chips.map(([value, label]) => `<button class="chip" type="button" data-route-filter="${esc(value)}" aria-pressed="${String(value === activeFamily)}">${esc(label)}</button>`).join('')}</div></div>
      <div class="route-groups">${groups.map(key => {
      const [modelId, quality] = key.split(':');
      const routes = items.filter(item => item.logicalModelId === modelId && item.quality === quality).sort((a, b) => Number(a.priority) - Number(b.priority));
      const policies = (data.policies || []).filter(item => normalizeModelId(item.logicalModelId) === modelId && item.quality === quality);
      const policy = policies.find(item => item.logicalModelId === modelId && item.forcedRouteId) || policies.find(item => item.forcedRouteId) || policies.find(item => item.strategy === 'balanced') || policies[0];
      const forcedRouteId = replacements.get(policy?.forcedRouteId) || policy?.forcedRouteId;
      const publicPriceModelId = modelId;
      const price = (data.prices || []).find(item => item.modelId === publicPriceModelId && item.quality === quality);
      const label = routeModelLabels[modelId] || modelId;
      const usable = routes.filter(route => routeIsEnabled(route, data) && route.catalogStatus === 'available').length;
      const hint = ['seedance-2.0-fast', 'seedance-2.0-fast-value'].includes(modelId) ? '支持 9 图 / 3 视频 / 3 音频' : modelId === 'minimax-h3-15s' ? '支持 9 图 / 3 音频，仅横屏和竖屏' : '';
      const priceText = price?.available ? `<span class="is-price">用户价 ¥${Number(price.yuan).toFixed(2)} / ${price.unit === 'request' ? '次' : '秒'} · ${money(price.credits)} 积分 / ${price.unit === 'request' ? '次' : '秒'}</span>` : '<span class="is-unavailable">暂无可用线路</span>';
      const isSelected = route => forcedRouteId === route.id || price?.selectedRouteId === route.id;
      return `<section class="route-group${activeFamily && activeFamily !== modelId ? ' route-group-hidden' : ''}" data-route-group="${esc(modelId)}">
        <header>
          <div class="route-group-title"><h4>${esc(label)}<span class="tag">${esc(quality)}</span></h4><div class="route-group-meta">${priceText}<span>${routes.length} 条线路 · ${usable} 条可用</span>${hint ? `<span>${esc(hint)}</span>` : ''}</div></div>
          <div class="route-header-actions"><label class="route-policy">选路方式<select data-route-policy="${esc(key)}" data-version="${policy?.version || 1}"><option value="" data-hint="按优先级依次选择可用线路" ${policy?.strategy !== 'balanced' && !forcedRouteId ? 'selected' : ''}>自动（按优先级）</option><option value="__balanced__" data-hint="新任务交给正在处理任务最少的线路，按第一条可用线路的价格收费，失败时换其他线路" ${policy?.strategy === 'balanced' && !forcedRouteId ? 'selected' : ''}>负载均衡（按空闲程度分配）</option>${routes.length ? `<optgroup label="固定使用某条线路">${routes.map(route => `<option value="${esc(route.id)}" data-hint="优先级 ${esc(route.priority)} · ${esc(route.adminEnabled ? status(route.catalogStatus) : route.autoDisabled ? '已自动停用' : '已停用')}" ${forcedRouteId === route.id ? 'selected' : ''}>固定使用 · ${esc(route.displayName)}</option>`).join('')}</optgroup>` : ''}</select></label><button class="btn btn-sm" data-add-route="${esc(key)}" type="button">新增线路</button></div>
        </header>
        ${routes.length ? `<div class="table-wrap"><table class="route-table" aria-label="${esc(label)} ${esc(quality)} 调用线路"><thead><tr><th>优先级</th><th>线路 / 上游模型</th><th>状态</th><th class="is-num">成本</th><th class="is-num">用户价</th><th>最近检查</th><th class="is-actions">操作</th></tr></thead><tbody>${routes.map(route => routeRowMarkup(route, isSelected(route), issues.has(route))).join('')}</tbody></table></div>` : '<div class="route-empty"><span>该分组还没有线路，新增后用户才能使用这一清晰度。</span></div>'}
      </section>`;
    }).join('')}</div>
      ${routeIssueJumpMarkup(issues.size)}`;
    bindRouteIssueJump(root);
    $('#checkAllRoutes')?.addEventListener('click', event => checkRoutes(null, event.currentTarget));
    root.querySelectorAll('[data-route-filter]').forEach(button => button.onclick = () => {
      delete root.dataset.nextIssue;
      root.dataset.routeFilter = button.dataset.routeFilter;
      renderRoutePanel(state.routeData || data);
    });
    root.querySelectorAll('[data-add-route]').forEach(button => button.onclick = () => { const [modelId, quality] = button.dataset.addRoute.split(':'); addModelRoute(modelId, quality, data); });
    root.querySelectorAll('[data-check-route]').forEach(button => button.onclick = () => checkRoutes([button.dataset.checkRoute], button));
    root.querySelectorAll('[data-delete-route]').forEach(button => button.onclick = () => deleteRoute(items.find(item => item.id === button.dataset.deleteRoute)));
    root.querySelectorAll('[data-enable-route]').forEach(button => button.onclick = () => enableRoute(items.find(item => item.id === button.dataset.enableRoute)));
    root.querySelectorAll('[data-edit-route]').forEach(button => button.onclick = () => editRoute(items.find(item => item.id === button.dataset.editRoute), data.channels));
    root.querySelectorAll('[data-route-policy]').forEach(select => select.onchange = () => changeRoutePolicy(select));
  }

  function routeIssueAttributes(route, needsAttention) {
    return needsAttention ? ` data-route-issue="${esc(route.id)}" tabindex="-1"` : '';
  }

  function routeIssueJumpMarkup(count) {
    if (!count) return '';
    const label = `定位异常线路，还有 ${count} 条需要处理`;
    return `<button class="route-issue-jump" type="button" title="${label}" aria-label="${label}"><span>${count}</span></button>`;
  }

  function bindRouteIssueJump(root) {
    const button = $('.route-issue-jump', root);
    if (!button) {
      if (root.dataset) delete root.dataset.nextIssue;
      return;
    }
    button.onclick = () => {
      const rows = $$('[data-route-issue]', root);
      if (!rows.length) return;
      // 记住下一条线路的 ID，当前行处理后即使被删除也不会跳过下一条。
      const index = Math.max(0, rows.findIndex(row => row.dataset.routeIssue === root.dataset.nextIssue));
      const target = rows[index];
      root.dataset.nextIssue = rows[(index + 1) % rows.length].dataset.routeIssue;
      $('.is-issue-target', root)?.classList.remove('is-issue-target');
      target.classList.add('is-issue-target');
      target.focus({ preventScroll: true });
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'center', inline: 'nearest' });
    };
  }

  async function checkRoutes(routeIds = null, sourceButton = null) {
    const button = sourceButton || $('#checkAllRoutes');
    setButtonBusy(button, true, '检查中…');
    try {
      const result = await api('/api/admin/model-routes/check', { method: 'POST', body: JSON.stringify(routeIds ? { routeIds } : {}) });
      mergeCheckedRoutes(result.items, result.prices);
      const bad = (result.items || []).filter(item => routeNeedsAttention(item)).length;
      toast(bad ? `检查完成，${bad} 条线路异常` : `检查完成，已更新 ${result.items?.length || 0} 条线路`, bad ? 'error' : 'success');
    } catch (error) { toastError(error); }
    finally { if (button?.isConnected) setButtonBusy(button, false); }
  }

  async function changeRoutePolicy(select) {
    const [logicalModelId, quality] = select.dataset.routePolicy.split(':');
    const previous = [...select.options].find(option => option.defaultSelected)?.value || '';
    select.disabled = true;
    try {
      const result = await api('/api/admin/model-route-policy', { method: 'PATCH', body: JSON.stringify({ logicalModelId, quality, ...(select.value === '__balanced__' ? { strategy: 'balanced', forcedRouteId: '' } : { strategy: 'priority', forcedRouteId: select.value }), expectedVersion: Number(select.dataset.version) }) });
      if (state.routeData) {
        const policies = state.routeData.policies || [];
        const exists = policies.some(policy => policy.logicalModelId === logicalModelId && policy.quality === quality);
        state.routeData = { ...state.routeData, policies: exists ? policies.map(policy => policy.logicalModelId === logicalModelId && policy.quality === quality ? result.policy : policy) : [...policies, result.policy].filter(Boolean), prices: result.prices || state.routeData.prices };
        renderRoutePanel(state.routeData);
        renderModelPanel(state.modelItems, state.routeData);
      }
      toast(select.value === '__balanced__' ? '已改为负载均衡' : select.value ? '已改为固定使用所选线路' : '已恢复自动选路');
    } catch (error) { toastError(error); select.value = previous; select.disabled = false; }
  }

  function channelDialogOptions(channels) {
    return (channels || []).filter(channel => channel.id).map(channel => ({ value: channel.id, label: `${channel.label}${channel.configured ? '' : '（未配置 Key）'}${channel.enabled === false ? '（已停用）' : ''}`, hint: [channel.envKey, channel.baseUrl].filter(Boolean).join(' · ') }));
  }
  function routeDialogFields({ route = null, channels: allChannels = [], nextPriority = 1, logicalModelId = '', preferredChannelId = '' }) {
    // 图像协议的渠道 Key 只用于图像线路。
    const channels = allChannels.filter(channel => !['tuzi-image', 'wj-image', 'duomi-image', 'yk-image', 'ttapi-image', 'apilio-image', 'ephone-image', 'diw-image'].includes(channel.adapterType));
    const preferredChannel = channels.some(channel => channel.id === preferredChannelId) ? preferredChannelId : '';
    const selectedChannel = route?.credentialId || preferredChannel || channels.find(channel => channel.configured)?.id || channels[0]?.id || '';
    const selectedModelId = route?.logicalModelId || logicalModelId;
    return [
      { name: 'credentialId', label: '渠道 / API Key', type: 'select', value: selectedChannel, options: channelDialogOptions(channels), required: true, help: '未配置 Key 的渠道保存后会显示“密钥异常”。', span: 'full' },
      { name: 'upstreamModelId', label: selectedModelId === 'minimax-h3-15s' ? '上游模型 ID（AutoDL 工作流 ID）' : '上游模型 ID', type: 'text', value: route?.upstreamModelId || '', placeholder: selectedModelId === 'minimax-h3-15s' ? '例如 minimax_h3_zm_u24' : ['wan-3.0', 'wan-3.0-value'].includes(selectedModelId) ? '例如 wd-wan-3.0-720p' : selectedModelId === 'kling-4.0' ? '例如 kling-4.0-720p' : ['kling-4.5', 'kling-4.5-value'].includes(selectedModelId) ? '例如 kling-4.5-1080p' : ['muse-2.0', 'muse-2.0-value'].includes(selectedModelId) ? '例如 muse-video-2.0' : ['seedance-2.6', 'seedance-2.6-value', 'seedance-2.6-flash', 'seedance-2.6-flash-value'].includes(selectedModelId) ? '例如 seedance-2.6-720p' : '例如 seedance2.0-select-full-720p', required: true, help: selectedModelId === 'minimax-h3-15s' ? '填写 AutoDL 工作流 ID，需支持当前分辨率。' : '需与该渠道模型列表中的 ID 完全一致。', span: 'full' },
      { name: 'priority', label: '优先级', type: 'number', value: String(route?.priority || nextPriority), min: 1, max: 1000, step: 1, inputmode: 'numeric', required: true, help: '数字越小越优先；与已有线路相同时，原线路依次后移，保存后序号自动整理为 1、2、3…' },
      { name: 'durations', label: '可选时长（秒）', type: 'text', value: (route?.durations || (selectedModelId === 'minimax-h3-15s' ? Array.from({ length: 15 }, (_, index) => index + 1) : ['muse-2.0', 'muse-2.0-value'].includes(selectedModelId) ? Array.from({ length: 27 }, (_, index) => index + 4) : ['seedance-2.6', 'seedance-2.6-value', 'seedance-2.6-flash', 'seedance-2.6-flash-value'].includes(selectedModelId) ? Array.from({ length: 42 }, (_, index) => index + 4) : [['seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-flash', 'seedance-2.5-flash-value', 'seedance-2.5-value', 'magi-2', 'magi-2-value'].includes(selectedModelId) ? 30 : 15])).join(', '), placeholder: '例如 5, 10, 15', required: true, presets: [[4, 45], [4, 30], [4, 15]].map(([start, end]) => ({ label: `${start}–${end} 秒`, value: Array.from({ length: end - start + 1 }, (_, index) => start + index).join(', ') })), help: '填写整数秒，多个用逗号分隔，也可以点击快捷按钮填入。' },
      { name: 'aspectRatios', type: 'multiselect', label: '可选画面比例', value: route?.capabilities?.ratios || (selectedModelId === 'minimax-h3-15s' ? ['16:9', '9:16'] : ['muse-2.0', 'muse-2.0-value'].includes(selectedModelId) ? ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] : ['16:9', '9:16', '1:1']), options: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], span: 'full', help: '可选择多个画面比例。' },
      ...[['image', '图像'], ['video', '视频'], ['audio', '音频']].map(([kind, label]) => ({ name: `${kind}ReferenceCount`, label, group: 'referenceCounts', groupLabel: '参考素材数量', groupHelp: '0 表示不支持该类参考素材。', type: 'number', value: route?.capabilities?.[kind] ?? (['seedance-2.5', 'seedance-2.5-slow', 'seedance-2.5-value', 'seedance-2.5-flash', 'seedance-2.5-flash-value'].includes(selectedModelId) ? (kind === 'image' ? 30 : 10) : ['happywan', 'happywan-value'].includes(selectedModelId) ? (kind === 'image' ? 50 : 10) : selectedModelId === 'kling-4.5' ? (kind === 'image' ? 2 : 0) : selectedModelId === 'kling-4.5-value' ? (kind === 'image' ? 6 : 0) : ['muse-2.0', 'muse-2.0-value'].includes(selectedModelId) ? (kind === 'image' ? 20 : 5) : ['seedance-2.6', 'seedance-2.6-value', 'seedance-2.6-flash', 'seedance-2.6-flash-value'].includes(selectedModelId) ? (kind === 'image' ? 50 : 10) : selectedModelId === 'minimax-h3-15s' && kind === 'video' ? 0 : kind === 'image' ? 9 : 3), min: 0, step: 1, inputmode: 'numeric', required: true })),
      { name: 'textPlaceholderImage', type: 'checkbox', label: '文生视频自动补图', checked: Boolean(route?.textPlaceholderImage), help: '用于只支持图生视频的模型。开启后，没有参考图的请求会自动附带一张纯黑图片，让该线路也能处理文生视频。', span: 'full' },
      { name: 'billingUnit', label: '计费类型', type: 'select', value: route?.billingUnit || 'second', options: [{ value:'second', label:'按秒生成' }, { value:'request', label:'按次生成' }], help:'按次生成：每个视频收费相同；按秒生成：单价乘以所选秒数。', span:'full' },
      { name: 'costYuan', label: `成本（元 / ${route?.billingUnit === 'request' ? '次' : '秒'}）`, type: 'number', value: route ? Number(Number(route.costYuan).toFixed(8)) : '', placeholder: '例如 2.50', min: 0, max: 100000, step: 'any', inputmode: 'decimal', required: true },
      { name: 'salePriceYuan', label: `用户价格（元 / ${route?.billingUnit === 'request' ? '次' : '秒'}）`, type: 'number', value: route ? Number(Number(route.salePriceYuan).toFixed(8)) : '', placeholder: '例如 3.00', min: 0, max: 100000, step: 'any', inputmode: 'decimal', required: true, help: '1 元 = 10 积分。' },
      { name: 'adminEnabled', type: 'checkbox', label: '启用线路', checked: route ? route.adminEnabled : true, help: '关闭后，自动和固定选路都会跳过该线路。' },
    ];
  }
  function bindRouteBillingUnit(body) {
    const select = body.querySelector('[name="billingUnit"]');
    if (select) select.onchange = () => {
      const unit = select.value === 'request' ? '次' : '秒';
      for (const [name, label] of [['costYuan', '成本'], ['salePriceYuan', '用户价格']]) {
        const input = body.querySelector(`[name="${name}"]`);
        if (input) input.closest('label').querySelector('span').firstChild.textContent = `${label}（元 / ${unit}）`;
      }
    };
  }
  function validateRouteDialog(input) {
    if (!String(input.credentialId || '').trim()) return '请选择渠道 / API Key。';
    if (!String(input.upstreamModelId || '').trim()) return '请填写上游模型 ID。';
    if (/[,，、;；\r\n]/.test(String(input.upstreamModelId))) return '上游模型 ID 只能填写一个，不能包含逗号或换行。';
    const priority = Number(input.priority);
    if (!Number.isSafeInteger(priority) || priority < 1 || priority > 1000) return '优先级需要是 1～1000 的整数。';
    const durations = String(input.durations || '').trim().split(/[，,、\s]+/).map(Number);
    if (!durations.length || durations.some(value => !Number.isSafeInteger(value) || value < 1 || value > 3600)) return '请填写有效的整数秒数，多个秒数用逗号分隔。';
    if (!Array.isArray(input.aspectRatios) || !input.aspectRatios.length) return '请至少选择一种画面比例。';
    for (const [kind, label] of [['image', '图像'], ['video', '视频'], ['audio', '音频']]) {
      const value = input[`${kind}ReferenceCount`];
      if (String(value ?? '').trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0) return `参考${label}数量必须是不小于 0 的整数。`;
    }
    if (input.textPlaceholderImage && Number(input.imageReferenceCount) < 1) return '开启文生视频自动补图后，参考图像数量至少为 1。';
    const cost = Number(input.costYuan); const sale = Number(input.salePriceYuan);
    if (!Number.isFinite(cost) || cost < 0 || input.costYuan === '') return '请填写有效的成本价格。';
    if (!Number.isFinite(sale) || sale < 0 || input.salePriceYuan === '') return '请填写有效的用户价格。';
    return null;
  }
  async function addModelRoute(logicalModelId, quality, data) {
    const routes = (data.items || []).filter(item => item.logicalModelId === logicalModelId && item.quality === quality);
    const nextPriority = Math.min(1000, Math.max(0, ...routes.map(item => Number(item.priority) || 0)) + 1);
    // 新线路默认沿用同模型已在用的渠道（同分辨率优先），避免默认落到与模型无关的渠道。
    const byPriority = list => [...list].sort((a, b) => Number(a.priority) - Number(b.priority));
    const sameModel = (data.items || []).filter(item => item.logicalModelId === logicalModelId);
    const preferredChannelId = byPriority(routes)[0]?.credentialId || byPriority(sameModel)[0]?.credentialId || '';
    await showAdminDialog({ kicker: '调用线路', title: `新增线路 · ${routeModelLabels[logicalModelId] || logicalModelId} ${quality}`, description: '选择已有渠道，填写该渠道可调用的上游模型 ID 和价格。新线路会先标记为待检查。', submit: '新增线路', busyLabel: '保存中…', fields: routeDialogFields({ channels: data.channels, nextPriority, logicalModelId, preferredChannelId }), validate: validateRouteDialog, onRender: bindRouteBillingUnit, onSubmit: async values => { const result = await api('/api/admin/model-routes', { method: 'POST', body: JSON.stringify({ logicalModelId: values.logicalModelId || logicalModelId, quality, credentialId: values.credentialId, upstreamModelId: values.upstreamModelId.trim(), priority: Number(values.priority), durations: values.durations, aspectRatios: values.aspectRatios, referenceLimits: Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, Number(values[`${kind}ReferenceCount`])])), textPlaceholderImage: values.textPlaceholderImage, billingUnit: values.billingUnit, costYuan: Number(values.costYuan), salePriceYuan: Number(values.salePriceYuan), adminEnabled: values.adminEnabled }) }); toast(`线路已新增：${result.route.displayName}`); await loadModels({ refreshPricing: false }); } });
  }
  async function editRoute(route, channels = []) {
    if (!route) return;
    await showAdminDialog({ kicker: '调用线路', title: `编辑线路 · ${route.displayName}`, description: '修改渠道或上游模型 ID 后，需要重新检查线路状态。', submit: '保存', fields: routeDialogFields({ route, channels }), validate: validateRouteDialog, onRender: bindRouteBillingUnit, onSubmit: async values => { await api(`/api/admin/model-routes/${encodeURIComponent(route.id)}`, { method: 'PATCH', body: JSON.stringify({ ...(values.logicalModelId ? { logicalModelId: values.logicalModelId } : {}), credentialId: values.credentialId, upstreamModelId: values.upstreamModelId.trim(), adminEnabled: values.adminEnabled, priority: Number(values.priority), durations: values.durations, aspectRatios: values.aspectRatios, referenceLimits: Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, Number(values[`${kind}ReferenceCount`])])), textPlaceholderImage: values.textPlaceholderImage, billingUnit: values.billingUnit, costYuan: Number(values.costYuan), salePriceYuan: Number(values.salePriceYuan), expectedVersion: route.version }) }); toast('线路已更新'); await loadModels({ refreshPricing: false }); } });
  }
  /* ---------- 图像模型调用线路 ---------- */
  // 图像模型每个模型一组线路，不区分清晰度；价格仍在“价格设置”中按清晰度设置。
  function imageRouteStatusCell(route) {
    if (route.usable && route.pausedUntil) return `${badge('auto_disabled', 'warn')}<div class="route-message">连续生成失败，${esc(new Date(route.pausedUntil).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))} 后自动重试，期间优先使用其他线路</div>`;
    const kind = route.status === 'available' ? 'ok' : route.status === 'disabled' ? 'muted' : 'bad';
    return `${badge(route.status, kind)}${route.statusMessage ? `<div class="route-message" title="${esc(route.statusMessage)}">${esc(route.statusMessage)}</div>` : ''}`;
  }

  function imageRouteUpstreamCell(route, model) {
    if (route.upstreamModelId) return idText(route.upstreamModelId, '上游模型 ID');
    if (model?.fixedUpstream) return '<span class="detail">无需上游模型 ID</span>';
    return `<span class="detail" title="${esc(route.defaultUpstreamModelId)}">默认：${esc(route.defaultUpstreamModelId || '—')}</span>`;
  }

  function imageRouteRuleMarkup(model, routes, forced) {
    if (!model.failover || forced || routes.filter(route => route.usable).length < 2) return '';
    return '<span>线路故障时自动换到其他线路</span>';
  }

  function renderImageRoutePanel(data) {
    const root = $('#imageRoutePanel'); if (!root) return;
    const models = data.models || [];
    const items = (data.items || []).filter(item => models.some(model => model.id === item.modelId));
    const usableTotal = items.filter(item => item.usable).length;
    const issues = new Set(items.filter(item => item.adminEnabled && !item.usable));
    root.innerHTML = `<div class="panel-head"><div><h3>图像模型调用线路</h3><p>共 ${items.length} 条线路 · ${usableTotal} 条可用${issues.size ? ` · <span class="danger-text">${issues.size} 条需要处理</span>` : ''} · 自动模式按优先级选择第一条可用线路；切换只影响之后提交的任务。图片价格在“价格设置”中调整。</p></div></div>
      <div class="route-groups">${models.map(model => {
      const routes = items.filter(item => item.modelId === model.id).sort((a, b) => Number(a.priority) - Number(b.priority));
      const policy = (data.policies || []).find(item => item.modelId === model.id);
      const forcedRouteId = policy?.forcedRouteId || '';
      const forced = routes.find(route => route.id === forcedRouteId && route.usable);
      const current = forced || routes.find(route => route.usable && !route.pausedUntil) || routes.find(route => route.usable);
      const usable = routes.filter(route => route.usable).length;
      return `<section class="route-group" data-image-route-group="${esc(model.id)}">
        <header>
          <div class="route-group-title"><h4>${esc(model.label)}</h4><div class="route-group-meta">${current ? `<span>当前使用 ${esc(current.displayName)}</span>` : '<span class="is-unavailable">暂无可用线路，用户端不会显示该模型</span>'}<span>${routes.length} 条线路 · ${usable} 条可用</span>${imageRouteRuleMarkup(model, routes, forced)}</div></div>
          <div class="route-header-actions"><label class="route-policy">选路方式<select data-image-route-policy="${esc(model.id)}" data-version="${policy?.version || 1}"><option value="" ${!forcedRouteId ? 'selected' : ''}>自动（按优先级）</option>${routes.length ? `<optgroup label="固定使用某条线路">${routes.map(route => `<option value="${esc(route.id)}" ${forcedRouteId === route.id ? 'selected' : ''}>固定使用 · ${esc(route.displayName)}</option>`).join('')}</optgroup>` : ''}</select></label><button class="btn btn-sm" data-add-image-route="${esc(model.id)}" type="button">新增线路</button></div>
        </header>
        ${routes.length ? `<div class="table-wrap"><table class="route-table" aria-label="${esc(model.label)} 调用线路"><thead><tr><th>优先级</th><th>线路 / 上游模型</th><th>状态</th><th class="is-actions">操作</th></tr></thead><tbody>${routes.map(route => `<tr class="${current?.id === route.id ? 'is-selected' : ''}"${routeIssueAttributes(route, issues.has(route))}>
          <td><span class="route-priority">${esc(route.priority)}</span></td>
          <td><div class="cell-stack"><span><b>${esc(route.channelLabel || route.credentialId)}</b>${current?.id === route.id ? ' <span class="tag is-brand">当前使用</span>' : ''}</span>${imageRouteUpstreamCell(route, model)}</div></td>
          <td>${imageRouteStatusCell(route)}</td>
          <td class="is-actions"><div class="actions"><button class="btn btn-sm" data-edit-image-route="${esc(route.id)}" type="button">编辑</button><button class="btn btn-sm btn-danger-ghost" data-delete-image-route="${esc(route.id)}" type="button">删除</button></div></td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="route-empty"><span>该模型还没有线路，新增后用户才能使用。</span></div>'}
      </section>`;
    }).join('')}</div>
      ${routeIssueJumpMarkup(issues.size)}`;
    bindRouteIssueJump(root);
    const routeById = id => items.find(item => item.id === id);
    root.querySelectorAll('[data-add-image-route]').forEach(button => button.onclick = () => addImageRoute(models.find(model => model.id === button.dataset.addImageRoute), data));
    root.querySelectorAll('[data-edit-image-route]').forEach(button => button.onclick = () => editImageRoute(routeById(button.dataset.editImageRoute), data));
    root.querySelectorAll('[data-delete-image-route]').forEach(button => button.onclick = () => deleteImageRoute(routeById(button.dataset.deleteImageRoute)));
    root.querySelectorAll('[data-image-route-policy]').forEach(select => select.onchange = () => changeImageRoutePolicy(select));
  }

  function imageRouteDialogFields({ route = null, model, channels = [], nextPriority = 1 }) {
    const fitting = channels.filter(channel => (model?.adapters || []).includes(channel.adapterType));
    const selected = route?.credentialId || fitting.find(channel => channel.configured && channel.enabled !== false)?.id || fitting[0]?.id || '';
    return [
      { name: 'credentialId', label: '渠道 / API Key', type: 'select', value: selected, options: channelDialogOptions(fitting), required: true, help: `只列出能调用 ${model?.label || '该模型'} 的渠道 Key（${(model?.adapters || []).map(type => adapterLabels[type] || type).join('、')}）。新渠道请先在“渠道与 Key”中添加。`, span: 'full' },
      ...(model?.fixedUpstream ? [] : [{ name: 'upstreamModelId', label: '上游模型 ID', type: 'text', value: route?.upstreamModelId || '', placeholder: model?.defaultUpstream ? `留空使用默认：${model.defaultUpstream}` : '留空使用默认', maxLength: 300, help: '留空时使用该接口协议的默认模型；填写后，该线路的所有请求都改用这个模型 ID。', span: 'full' }]),
      { name: 'priority', label: '优先级', type: 'number', value: String(route?.priority || nextPriority), min: 1, max: 1000, step: 1, inputmode: 'numeric', required: true, help: '数字越小越优先；与已有线路相同时，原线路依次后移。' },
      { name: 'adminEnabled', type: 'checkbox', label: '启用线路', checked: route ? route.adminEnabled : true, help: '关闭后，自动和固定选路都会跳过该线路。' },
    ];
  }

  function validateImageRouteDialog(input) {
    if (!String(input.credentialId || '').trim()) return '请选择渠道 / API Key。';
    if (/[,，、;；\r\n]/.test(String(input.upstreamModelId || ''))) return '上游模型 ID 只能填写一个，不能包含逗号或换行。';
    const priority = Number(input.priority);
    if (!Number.isSafeInteger(priority) || priority < 1 || priority > 1000) return '优先级需要是 1～1000 的整数。';
    return null;
  }

  async function addImageRoute(model, data) {
    if (!model) return;
    const routes = (data.items || []).filter(item => item.modelId === model.id);
    const nextPriority = Math.min(1000, Math.max(0, ...routes.map(item => Number(item.priority) || 0)) + 1);
    await showAdminDialog({ kicker: '图像线路', title: `新增线路 · ${model.label}`, description: '选择渠道 Key；需要换用其他上游模型时再填写上游模型 ID。', submit: '新增线路', busyLabel: '保存中…', fields: imageRouteDialogFields({ model, channels: data.channels, nextPriority }), validate: validateImageRouteDialog, onSubmit: async values => { const result = await api('/api/admin/image-routes', { method: 'POST', body: JSON.stringify({ modelId: model.id, credentialId: values.credentialId, upstreamModelId: String(values.upstreamModelId || '').trim(), priority: Number(values.priority), adminEnabled: values.adminEnabled }) }); toast(`线路已新增：${result.route.displayName}`); state.modelsTab = 'imageRoutes'; await loadModels({ refreshPricing: false }); } });
  }

  async function editImageRoute(route, data) {
    if (!route) return;
    const model = (data.models || []).find(item => item.id === route.modelId);
    await showAdminDialog({ kicker: '图像线路', title: `编辑线路 · ${route.displayName}`, description: '保存后，之后提交的任务按新设置调用；已提交的任务不受影响。', submit: '保存', fields: imageRouteDialogFields({ route, model, channels: data.channels }), validate: validateImageRouteDialog, onSubmit: async values => { await api(`/api/admin/image-routes/${encodeURIComponent(route.id)}`, { method: 'PATCH', body: JSON.stringify({ credentialId: values.credentialId, ...(model?.fixedUpstream ? {} : { upstreamModelId: String(values.upstreamModelId || '').trim() }), priority: Number(values.priority), adminEnabled: values.adminEnabled, expectedVersion: route.version }) }); toast('线路已更新'); state.modelsTab = 'imageRoutes'; await loadModels({ refreshPricing: false }); } });
  }

  async function deleteImageRoute(route) {
    if (!route) return;
    await showAdminDialog({
      kicker: '图像线路', title: `删除线路“${route.displayName}”？`,
      html: '<p class="admin-dialog-confirmation is-danger">该线路将不再用于新任务。若当前固定使用此线路，会恢复为自动选择。渠道 Key 和历史记录会保留。</p>',
      submit: '确认删除', busyLabel: '删除中…', danger: true, size: 'narrow',
      onSubmit: async () => {
        await api(`/api/admin/image-routes/${encodeURIComponent(route.id)}`, { method: 'DELETE', body: JSON.stringify({ expectedVersion: route.version }) });
        toast('线路已删除');
        state.modelsTab = 'imageRoutes';
        await loadModels({ refreshPricing: false });
      },
    });
  }

  async function changeImageRoutePolicy(select) {
    const modelId = select.dataset.imageRoutePolicy;
    const previous = [...select.options].find(option => option.defaultSelected)?.value || '';
    select.disabled = true;
    try {
      const result = await api('/api/admin/image-route-policy', { method: 'PATCH', body: JSON.stringify({ modelId, forcedRouteId: select.value, expectedVersion: Number(select.dataset.version) }) });
      if (state.imageRouteData) {
        const policies = (state.imageRouteData.policies || []).filter(policy => policy.modelId !== modelId);
        state.imageRouteData = { ...state.imageRouteData, policies: [...policies, result.policy] };
        renderImageRoutePanel(state.imageRouteData);
        renderModelPanel(state.modelItems, state.routeData);
      }
      toast(select.value ? '已改为固定使用所选线路' : '已恢复自动选路');
    } catch (error) { toastError(error); select.value = previous; select.disabled = false; }
  }

  async function editModel(model) {
    if (!model) return;
    await showAdminDialog({
      kicker: '模型控制', title: `编辑 ${model.modelId}`, submit: '保存',
      fields: [
        { name: 'userVisible', type: 'checkbox', label: '在用户端展示', checked: model.userVisible, help: '关闭后，用户在客户端的模型列表中看不到它。' },
        { name: 'enabled', type: 'checkbox', label: '接收新任务', checked: model.enabled, help: '关闭后，服务端会拒绝该模型的新生成请求。' },
        { name: 'isNew', type: 'checkbox', label: '显示 New 标签', checked: Boolean(model.isNew), help: '开启后，用户端模型列表会在模型名称后显示 New 标签。' },
        { name: 'sortOrder', label: '排序值', type: 'number', value: String(model.sortOrder), min: 0, max: 100000, step: 1, inputmode: 'numeric', required: true, help: '0～100000 的整数，越小越靠前；与同类模型相同时，原模型依次后移。' },
        { name: 'description', label: '模型描述', type: 'textarea', value: model.description || '', placeholder: '例如：支持 15 秒视频和多张参考图', maxLength: 120, span: 'full', help: '显示在用户端模型选择列表的模型名称下方，保存后立即生效。清空则不显示描述。' },
      ],
      validate: values => {
        const order = Number(values.sortOrder);
        if (!Number.isSafeInteger(order) || order < 0 || order > 100000) return '排序值必须是 0～100000 的整数。';
        if (String(values.description || '').trim().length > 120) return '模型描述最多 120 个字。';
        return null;
      },
      onSubmit: async values => { await api(`/api/admin/models/${encodeURIComponent(model.modelId)}`, { method: 'PATCH', body: JSON.stringify({ userVisible: values.userVisible, enabled: values.enabled, isNew: Boolean(values.isNew), sortOrder: Number(values.sortOrder), description: String(values.description || '').trim(), expectedVersion: model.version }) }); toast('模型设置已保存'); state.modelsTab = 'models'; await loadModels({ refreshPricing: false }); },
    });
  }

  /* ---------- 异常中心 ---------- */
  const issueStatusLabels = { open: '未处理', resolved: '已解决', ignored: '已忽略', all: '全部' };
  const issueSourceLabels = { server: '服务端', web: '网页端', desktop: '客户端' };
  const issueLevelTone = level => level === 'critical' || level === 'error' ? 'bad' : 'warn';
  function issueFilterParams() {
    const filters = state.filters.issues;
    const params = new URLSearchParams();
    if (filters.source) params.set('source', filters.source);
    if (filters.level) params.set('level', filters.level);
    if (filters.query) params.set('query', filters.query);
    return params;
  }
  function issueActions(item) {
    if (item.status === 'open') return `<button class="btn btn-sm" type="button" data-issue-status="resolved" data-issue="${esc(item.fingerprint)}">解决</button><button class="btn btn-sm btn-ghost" type="button" data-issue-status="ignored" data-issue="${esc(item.fingerprint)}">忽略</button>`;
    return `<button class="btn btn-sm btn-ghost" type="button" data-issue-status="open" data-issue="${esc(item.fingerprint)}">重新打开</button>`;
  }
  function renderIssueRows(items) {
    const widths = [15, 8, 9, 36, 8, 9, 15];
    const rows = items.map((item, index) => {
      const detailId = `issue-detail-${index}`;
      const reopened = item.reopenedCount ? ` · 复发 ${money(item.reopenedCount)} 次` : '';
      return `<tr class="log-row" data-issue-expand data-issue-id="${esc(item.fingerprint)}" tabindex="0" aria-expanded="false" aria-controls="${detailId}">
        <td>${date(item.lastSeenAt)}</td>
        <td>${badge(item.level, issueLevelTone(item.level))}</td>
        <td>${esc(issueSourceLabels[item.source] || item.source)}</td>
        <td><div class="issue-title"><span class="cell-clip" title="${esc(item.message)}">${esc(item.message)}</span><small class="muted"><code>${esc(item.category)}</code> · 首次 ${date(item.firstSeenAt)}${esc(reopened)}</small></div></td>
        <td class="is-num"><b>${money(item.count)}</b></td>
        <td class="is-num">${item.userCount ? money(item.userCount) : '<span class="muted">—</span>'}</td>
        <td class="is-actions"><div class="actions">${issueActions(item)}</div></td>
      </tr><tr id="${detailId}" class="log-detail-row" hidden><td colspan="7"><div class="log-detail-panel" data-issue-detail="${esc(item.fingerprint)}">${loadingMarkup('正在读取最近记录…')}</div></td></tr>`;
    }).join('');
    return `<table class="log-table issue-table" aria-label="异常问题"><colgroup>${widths.map(width => `<col style="width:${width}%">`).join('')}</colgroup><thead><tr><th>最近出现</th><th>级别</th><th>来源</th><th>问题</th><th class="is-num">次数</th><th class="is-num">涉及用户</th><th class="is-actions">操作</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function issueDetailMarkup(issue, events) {
    const latest = events[0];
    const kv = [
      ['出错位置', issue.location ? `<code>${esc(issue.location)}</code>` : '<span class="muted">—</span>'],
      ['最近用户', userCell(issue.lastUserId, issue.lastUserNickname)],
      ['处理状态', `${esc(issueStatusLabels[issue.status] || issue.status)}${issue.resolvedAt ? ` · ${date(issue.resolvedAt)}` : ''}`],
      ['备注', issue.note ? `<span class="issue-note">${esc(issue.note)}</span>` : '<span class="muted">—</span>'],
    ].map(([label, value]) => `<div class="kv-row"><span>${label}</span><span>${value}</span></div>`).join('');
    const list = events.length ? `<ol class="issue-events">${events.map(event => `<li><span>${date(event.createdAt)}</span><span class="cell-clip" title="${esc(event.message)}">${esc(event.message)}</span><span>${userCell(event.userId, event.userNickname)}</span></li>`).join('')}</ol>` : '<p class="muted issue-empty">近 30 天的详细记录已清理，次数统计仍然保留。</p>';
    const full = latest ? stringifyLogDetails(compactLogDetailData({ requestId: latest.requestId, userId: latest.userId, modelId: latest.modelId, generationId: latest.generationId, message: latest.message, details: latest.details, createdAt: latest.createdAt }), true) : '';
    return `<div class="log-detail-head"><strong>最近 ${money(events.length)} 次记录</strong><div><button class="btn btn-sm btn-ghost" type="button" data-issue-note="${esc(issue.fingerprint)}">${icon('pencil')}备注</button>${full ? `<button class="btn btn-sm btn-ghost" type="button" data-copy-log>${icon('copy')}复制</button>` : ''}</div></div>
      <div class="issue-detail-body"><div class="kv-list">${kv}</div>${list}</div>${full ? `<pre>${esc(full)}</pre>` : ''}`;
  }
  async function loadIssueDetail(panel, fingerprint) {
    try {
      const data = await api(`/api/admin/error-issues/${encodeURIComponent(fingerprint)}`);
      panel.innerHTML = issueDetailMarkup(data.issue, data.events || []);
      panel.dataset.loaded = '1';
      $('[data-copy-log]', panel)?.addEventListener('click', () => copyText($('pre', panel)?.textContent || '', '错误详情'));
      $('[data-issue-note]', panel)?.addEventListener('click', () => editIssueNote(data.issue));
    } catch (error) {
      panel.innerHTML = errorMarkup(error.message);
    }
  }
  function bindIssueRows(root) {
    const toggle = row => {
      const expanded = row.getAttribute('aria-expanded') === 'true';
      row.setAttribute('aria-expanded', String(!expanded));
      row.classList.toggle('is-expanded', !expanded);
      const detail = document.getElementById(row.getAttribute('aria-controls'));
      detail.hidden = expanded;
      const panel = $('[data-issue-detail]', detail);
      if (!expanded && panel && !panel.dataset.loaded) loadIssueDetail(panel, row.dataset.issueId);
    };
    $$('[data-issue-expand]', root).forEach(row => {
      row.addEventListener('click', event => {
        if (event.target.closest('a, button, input, select, textarea')) return;
        if (String(window.getSelection?.() || '')) return;
        toggle(row);
      });
      row.addEventListener('keydown', event => {
        if (event.target !== row || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        toggle(row);
      });
    });
    $$('[data-issue-status]', root).forEach(button => button.addEventListener('click', async () => {
      const next = button.dataset.issueStatus;
      setButtonBusy(button, true, '处理中…');
      try {
        await api(`/api/admin/error-issues/${encodeURIComponent(button.dataset.issue)}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
        toast(next === 'resolved' ? '已标记为已解决' : next === 'ignored' ? '已忽略，之后出现只累计次数' : '已重新打开');
        await fetchIssues();
      } catch (error) { setButtonBusy(button, false); toastError(error); }
    }));
  }
  async function editIssueNote(issue) {
    await showAdminDialog({
      kicker: '异常中心', title: '处理备注', description: issue.message.slice(0, 120),
      fields: [{ name: 'note', label: '备注', type: 'textarea', value: issue.note, span: 'full', maxLength: 2000, placeholder: '例如原因、修复版本或负责人' }],
      submit: '保存', busyLabel: '保存中…', size: 'narrow',
      onSubmit: async values => {
        await api(`/api/admin/error-issues/${encodeURIComponent(issue.fingerprint)}`, { method: 'PATCH', body: JSON.stringify({ note: values.note }) });
        toast('备注已保存');
        await fetchIssues();
      },
    });
  }
  async function resolveAllIssues() {
    const open = Number(state.issueCounts?.open || 0);
    if (!open) { toast('当前没有未处理的问题', 'info'); return; }
    const filtered = issueFilterParams().toString() !== '';
    await showAdminDialog({
      kicker: '异常中心', title: `一键解决 ${money(open)} 个问题？`,
      description: `${filtered ? '当前筛选条件下' : '所有'}未处理的问题都会标记为已解决。之后再次出现的问题会自动重新打开，打开页面后新出现的问题不受影响。`,
      submit: '全部解决', busyLabel: '处理中…', size: 'narrow', tone: 'info',
      onSubmit: async () => {
        const filters = state.filters.issues;
        const result = await api('/api/admin/error-issues/resolve-all', { method: 'POST', body: JSON.stringify({ before: state.issuesServerTime, source: filters.source, level: filters.level, query: filters.query }) });
        toast(result.resolved ? `已解决 ${money(result.resolved)} 个问题` : '没有需要处理的问题', result.resolved ? 'success' : 'info');
        resetPager('issues');
        await fetchIssues();
      },
    });
  }
  function issueTabsMarkup(counts = {}) {
    return Object.keys(issueStatusLabels).map(key => {
      const count = key === 'all' ? null : counts[key];
      const active = key === state.filters.issues.status;
      return `<button class="tab" role="tab" type="button" data-issue-tab="${key}" aria-selected="${String(active)}" tabindex="${active ? 0 : -1}" aria-controls="issuePanel">${esc(issueStatusLabels[key])}${count === null || count === undefined ? '' : ` <span class="count">${money(count)}</span>`}</button>`;
    }).join('');
  }
  async function loadIssues() {
    const root = $('#view-issues');
    const filters = state.filters.issues;
    root.innerHTML = pageHead('issuesTitle', '异常中心', '同类错误自动合并；已解决的问题再次出现会重新打开', `${refreshButton('issues')}<button class="btn btn-primary" type="button" data-resolve-all>${icon('checkMark')}一键解决</button>`) + `
      <div class="tabs" role="tablist" aria-label="处理状态" id="issueTabs">${issueTabsMarkup(state.issueCounts)}</div>
      <div class="panel" id="issuePanel" role="tabpanel">
        <form id="issueFilters" class="toolbar" role="search">
          <label class="field is-wide"><span class="field-label">关键词</span><span class="search-input">${icon('search')}<input id="issueQuery" data-search value="${esc(filters.query)}" placeholder="错误内容或分类" autocomplete="off" spellcheck="false"></span></label>
          <label class="field"><span class="field-label">来源</span><select id="issueSource">${[['', '全部来源'], ...Object.entries(issueSourceLabels)].map(([value, label]) => `<option value="${value}" ${value === filters.source ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <label class="field"><span class="field-label">级别</span><select id="issueLevel">${[['', '全部级别'], ['critical', '严重'], ['error', '错误'], ['warning', '警告']].map(([value, label]) => `<option value="${value}" ${value === filters.level ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
        </form>
        <div id="issueTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    const form = $('#issueFilters', root);
    const apply = () => {
      filters.query = $('#issueQuery', form).value.trim();
      filters.source = $('#issueSource', form).value;
      filters.level = $('#issueLevel', form).value;
      resetPager('issues');
      fetchIssues();
    };
    form.onsubmit = event => { event.preventDefault(); apply(); };
    $('#issueSource', form).onchange = $('#issueLevel', form).onchange = apply;
    $('[data-reset]', form).onclick = () => { Object.assign(filters, { source: '', level: '', query: '' }); loadIssues(); };
    bindRefresh($('[data-refresh="issues"]', root), () => fetchIssues());
    $('[data-resolve-all]', root).onclick = resolveAllIssues;
    bindIssueTabs();
    await fetchIssues();
  }
  function bindIssueTabs() {
    const tabs = $$('[data-issue-tab]');
    tabs.forEach((tab, index) => {
      tab.onclick = () => {
        if (state.filters.issues.status === tab.dataset.issueTab) return;
        state.filters.issues.status = tab.dataset.issueTab;
        tabs.forEach(item => { const active = item === tab; item.setAttribute('aria-selected', String(active)); item.tabIndex = active ? 0 : -1; });
        resetPager('issues');
        fetchIssues();
      };
      tab.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        next.click(); next.focus();
      };
    });
  }
  function renderIssueBadge(count) {
    const navBadge = $('[data-issue-open]');
    if (!navBadge) return;
    navBadge.hidden = !count;
    navBadge.textContent = count > 99 ? '99+' : String(count);
    if (count) navBadge.setAttribute('aria-label', `${count} 个未处理问题`); else navBadge.removeAttribute('aria-label');
  }
  async function refreshIssueBadge() {
    if (!state.admin) return;
    try { renderIssueBadge(Number((await api('/api/admin/error-issues/open-count')).openCount) || 0); } catch {}
  }
  async function fetchIssues() {
    const table = $('#issueTable'); if (!table) return;
    const token = nextRequest('issues');
    const params = issueFilterParams();
    params.set('status', state.filters.issues.status);
    params.set('limit', '20');
    if (currentCursor('issues')) params.set('cursor', currentCursor('issues'));
    markLoading(table);
    try {
      const data = await api(`/api/admin/error-issues?${params}`);
      if (isStale('issues', token) || state.view !== 'issues') return;
      state.issuesServerTime = data.serverTime || new Date().toISOString();
      state.issueCounts = data.counts || {};
      const tabs = $('#issueTabs');
      if (tabs) { tabs.innerHTML = issueTabsMarkup(state.issueCounts); bindIssueTabs(); }
      const resolveAll = $('[data-resolve-all]');
      if (resolveAll) resolveAll.disabled = !Number(state.issueCounts.open || 0);
      if (issueFilterParams().toString() === '') renderIssueBadge(Number(state.issueCounts.open) || 0); else refreshIssueBadge();
      const items = data.items || [];
      const filtered = issueFilterParams().toString() !== '';
      const emptyTitle = state.filters.issues.status === 'open' ? '没有未处理的问题' : `暂无${issueStatusLabels[state.filters.issues.status] || ''}的问题`;
      table.innerHTML = items.length ? `<div class="table-wrap" style="border:0;border-radius:0">${renderIssueRows(items)}</div>${pageControls('issues', data.total, data.nextCursor, items.length)}`
        : emptyMarkup(emptyTitle, filtered ? '尝试放宽筛选条件。' : '新出现的错误会自动汇总到这里。');
      doneLoading(table);
      bindIssueRows(table);
      bindPageControls(table, 'issues', fetchIssues, data.nextCursor);
    } catch (error) {
      if (isStale('issues', token) || state.view !== 'issues') return;
      doneLoading(table);
      table.innerHTML = errorMarkup(error.message, 'issues');
      bindRetry(table, 'issues', fetchIssues);
    }
  }

  /* ---------- 日志中心 ---------- */
  function logDetailData(item, category) {
    const common = { id: item.id, createdAt: item.createdAt };
    if (category === 'generations') return { ...common, userId: item.userId, userNickname: item.userNickname, type: item.type, status: item.status, creditCost: item.creditCost, creditStatus: item.creditStatus, pricingVersion: item.pricingVersion, modelId: item.modelId, provider: item.provider, assetId: item.assetId, updatedAt: item.updatedAt, details: item.details };
    if (category === 'credits') return { ...common, userId: item.userId, userNickname: item.userNickname, actorUserId: item.actorUserId, type: item.type, reasonCode: item.reasonCode, note: item.note, amount: item.amount, balanceAfter: item.balanceAfter, generationId: item.generationId, requestId: item.requestId, details: item.details };
    if (category === 'llm') return { ...common, userId: item.userId, userNickname: item.userNickname, status: item.status, modelId: item.modelId, inputTokens: item.inputTokens, outputTokens: item.outputTokens, uncachedInputTokens: item.uncachedInputTokens, cacheReadTokens: item.cacheReadTokens, cacheCreationTokens: item.cacheCreationTokens, inputRateYuanPerMillion: item.inputRateYuanPerMillion, outputRateYuanPerMillion: item.outputRateYuanPerMillion, cacheReadRateYuanPerMillion: item.cacheReadRateYuanPerMillion, cacheCreationRateYuanPerMillion: item.cacheCreationRateYuanPerMillion, charged: item.charged, details: item.details };
    if (category === 'audit') return { ...common, actorUserId: item.actorUserId, actorNickname: item.actorNickname, action: item.action, targetType: item.targetType, targetId: item.targetId, requestId: item.requestId, status: item.status, before: item.before, after: item.after, metadata: item.metadata };
    if (category === 'client') return { ...common, userId: item.userId, userNickname: item.userNickname, username: item.username, reference: item.reference, note: item.note, contact: item.contact, message: item.message, size: item.size, appVersion: item.appVersion, platform: item.platform, deviceId: item.deviceId, details: item.details };
    return { ...common, level: item.level, category: item.category, requestId: item.requestId, userId: item.userId, userNickname: item.userNickname, modelId: item.modelId, generationId: item.generationId, message: item.message, details: item.details };
  }
  function compactLogDetailData(data) { return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined && value !== null && value !== '')); }
  function stringifyLogDetails(value, pretty = false) {
    try { return JSON.stringify(value, null, pretty ? 2 : 0) || '暂无详情'; } catch { return String(value); }
  }
  // Midjourney 一次任务会得到一组图片，日志只列一条，每张图的编号放在展开区。
  function generationPictures(item) {
    const ids = item.details?.midjourneyOutputIds;
    return Array.isArray(ids) && ids.length > 1 ? ids : [];
  }
  function generationPicturesMarkup(item) {
    const ids = generationPictures(item);
    return ids.length ? `<ol class="log-pictures" aria-label="图片编号">${ids.map((id, index) => `<li><span>第 ${index + 1} 张</span>${idText(id, '图片编号')}</li>`).join('')}</ol>` : '';
  }
  function logDetailCells(item, category, detailId, colspan, trailing = '') {
    const summary = logSummary(item, category).replace(/\s+/g, ' ').trim();
    const short = summary.length > 240 ? `${summary.slice(0, 240)}…` : summary;
    return `${trailing}</tr><tr id="${detailId}" class="log-detail-row" hidden><td colspan="${colspan}"><div class="log-detail-panel"><div class="log-detail-head"><strong>记录摘要</strong><button class="btn btn-sm" type="button" data-log-full="${esc(item.id)}" aria-haspopup="dialog">查看详情</button></div><p class="log-summary-text">${esc(short)}</p>${category === 'generations' ? generationPicturesMarkup(item) : ''}</div></td></tr>`;
  }
  // 整行可点击展开；行内的复制、下载等控件自己处理点击，不触发展开。
  const logRow = (item, category, index, cells, colspan, trailing = '') => {
    const detailId = `log-detail-${category}-${index}`;
    return `<tr class="log-row" data-log-expand data-log-id="${esc(item.id)}" tabindex="0" aria-expanded="false" aria-controls="${detailId}">${cells}${logDetailCells(item, category, detailId, colspan, trailing)}`;
  };
  // 与服务端规则一致：排队或生成中、尚未拿到结果的图片和视频任务可以停止；
  // 走调用线路的视频任务还可以切换线路。服务端会再次校验。
  function generationControls(item) {
    const doc = item.details || {};
    const active = ['queued', 'running'].includes(item.status) && ['image', 'video'].includes(item.type)
      && !doc.archivePending && !doc.sourceUrl && !(Number(doc.midjourneyOutputIndex) > 0);
    return { stop: active, switchRoute: active && item.type === 'video' && Boolean(doc.routeId) };
  }
  function generationActionsOverlay(item) {
    const controls = generationControls(item);
    if (!controls.stop) return '';
    return `<div class="log-actions-overlay"><div class="actions">${controls.switchRoute ? `<button class="btn btn-sm" data-generation-switch="${esc(item.id)}" type="button">切换线路</button>` : ''}<button class="btn btn-sm btn-danger-ghost" data-generation-stop="${esc(item.id)}" type="button">停止</button></div></div>`;
  }
  const userCell = (_userId, nickname, extra = '') => nickname || extra ? `<span class="cell-clip log-user" title="${esc(nickname || extra)}">${esc(nickname || extra)}</span>` : '<span class="muted">—</span>';
  const signedAmount = value => `<b class="${Number(value) < 0 ? 'danger-text' : 'success-text'}">${Number(value) >= 0 ? '+' : ''}${money(value)}</b>`;
  function logModelName(item) {
    const names = { ...routeModelLabels, 'gpt-image-2': 'GPT Image 2', 'gpt-image-2.5': 'GPT Image 2.5', 'gpt-image-2.6': 'GPT Image 2.6', midjourney: 'Midjourney V9', 'midjourney-v8.2': 'Midjourney V8.2', 'midjourney-niji-8': 'Niji 8 动漫', 'midjourney-4k': 'Midjourney 4K 超分', grok: 'Grok 1.5', oai: 'Omni Flash', 'veo-31': 'Veo 3.1', veo: 'Veo 3.1 Fast', 'minimax-h3': 'Minimax H3', 'video-upscale': '视频高清放大', 'seedance-2.0-text': 'Seedance 2.0', 'seedance-2.0-img': 'Seedance 2.0' };
    const name = item.modelName || names[item.modelId] || item.modelId || '—';
    const doc = item.details || {};
    const pictures = generationPictures(item).length;
    const quality = pictures ? String(doc.midjourneyOptions?.resolution || '').toUpperCase() : item.quality || item.resolution || doc.quality || doc.resolution || '';
    const seconds = Number(item.duration ?? item.seconds ?? doc.duration ?? doc.seconds);
    // 改图、局部重画的价格与普通出图不同，标出来便于核对积分。
    const usage = doc.midjourneyOptions?.masked ? '局部重画' : doc.midjourneyOptions?.edit ? '改图' : '';
    const specs = [usage, quality, Number.isFinite(seconds) && seconds > 0 ? `${seconds}秒` : '', pictures ? `${pictures} 张` : ''].filter(Boolean);
    const suffix = specs.length ? `（${specs.join('，')}）` : '';
    return `<span class="log-model" title="${esc(name + suffix)}"><span class="log-model-name">${esc(name)}</span>${suffix ? `<span class="log-model-specs">${esc(suffix)}</span>` : ''}</span>`;
  }
  function generationElapsedSeconds(item, at = Date.now()) {
    const active = ['queued', 'running'].includes(item.status);
    if (!active && !['completed', 'failed'].includes(item.status)) return null;
    const startedAt = Date.parse(item.createdAt);
    const finishedAt = active ? at : Date.parse(item.details?.finishedAt || item.updatedAt);
    if (!Number.isFinite(startedAt) || !Number.isFinite(finishedAt) || finishedAt < startedAt) return null;
    return (finishedAt - startedAt) / 1000;
  }
  function generationElapsedText(item, at = Date.now()) {
    const seconds = generationElapsedSeconds(item, at);
    if (seconds === null) return '—';
    const tone = seconds < 200 ? 'deep-green' : seconds < 500 ? 'green' : seconds <= 1000 ? 'yellow' : 'red';
    return `<span class="log-elapsed is-${tone}">${Math.floor(seconds)} 秒</span>`;
  }
  function renderLogRows(category, items) {
    const columnWidths = {
      generations: [18, 11, 14, 33, 12, 12],
      credits: [18, 15, 15, 22, 14, 16],
      llm: [15, 10, 8, 10, 17, 8, 8, 8, 8, 8],
      audit: [19, 25, 23, 19, 14],
      client: [18, 16, 14, 16, 24, 12],
      system: [18, 10, 16, 25, 13, 18],
    };
    const widths = columnWidths[category] || columnWidths.system;
    const table = (label, heads, rows, trailingHead = '') => `<table class="log-table" aria-label="${esc(label)}"><colgroup>${widths.map(width => `<col style="width:${width}%">`).join('')}</colgroup><thead><tr>${heads.map(head => typeof head === 'string' ? `<th>${head}</th>` : `<th class="${head[1]}">${head[0]}</th>`).join('')}${trailingHead ? `<th>${trailingHead}</th>` : ''}</tr></thead><tbody>${rows}</tbody></table>`;
    const tokenCell = (tokens, rate) => `<td class="is-num"${rate === null || rate === undefined ? '' : ` title="${esc(money(rate))} 元 / 百万 Token"`}>${tokens === null || tokens === undefined ? '—' : money(tokens)}</td>`;
    if (category === 'generations') return table('生成任务日志', ['时间', '状态', '用户', '模型', ['耗时', 'is-num'], ['消耗积分', 'is-num']], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td data-log-status>${badge(item.status)}</td><td>${userCell(item.userId, item.userNickname)}</td><td>${logModelName(item)}</td><td class="is-num" data-log-elapsed>${generationElapsedText(item)}</td><td class="is-num log-actions-anchor"><span data-log-credit>${item.creditCost === null || item.creditCost === undefined ? '—' : money(item.creditCost)}</span>${generationActionsOverlay(item)}</td>`, 6)).join(''));
    if (category === 'credits') return table('积分流水日志', ['时间', '流水 ID', '用户', '类型', ['变动', 'is-num'], ['变动后余额', 'is-num']], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td>${idText(item.id, '流水 ID')}</td><td>${userCell(item.userId, item.userNickname)}</td><td><code>${esc(item.type || item.reasonCode || '—')}</code></td><td class="is-num">${signedAmount(item.amount)}</td><td class="is-num">${money(item.balanceAfter)}</td>`, 6)).join(''));
    if (category === 'llm') return table('LLM 用量日志', ['时间', '请求 ID', '状态', '用户', '模型', ['普通输入', 'is-num'], ['缓存读取', 'is-num'], ['缓存创建', 'is-num'], ['输出', 'is-num'], ['消耗积分', 'is-num']], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td>${idText(item.id, '请求 ID')}</td><td>${badge(item.status)}</td><td>${userCell(item.userId, item.userNickname)}</td><td>${logModelName(item)}</td>${tokenCell(item.uncachedInputTokens, item.inputRateYuanPerMillion)}${tokenCell(item.cacheReadTokens, item.cacheReadRateYuanPerMillion)}${tokenCell(item.cacheCreationTokens, item.cacheCreationRateYuanPerMillion)}${tokenCell(item.outputTokens, item.outputRateYuanPerMillion)}<td class="is-num">${item.charged === null || item.charged === undefined ? '—' : money(item.charged)}</td>`, 10)).join(''));
    if (category === 'audit') return table('管理员审计日志', ['时间', '操作', '目标', '管理员', '结果'], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td><code>${esc(item.action)}</code></td><td><div class="cell-stack"><span>${plain(item.targetType)}</span>${idText(item.targetId, '目标 ID')}</div></td><td>${userCell(item.actorUserId, item.actorNickname)}</td><td>${badge(item.status)}</td>`, 5)).join(''));
    // 客户端日志包存在对象存储里，这一列给的是后端签名跳转，点开即下载 .log.gz。
    if (category === 'client') return table('客户端诊断日志', ['时间', '编号', '用户', '联系方式', '版本 / 平台', '问题描述', '日志包'], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td><code>${esc(item.reference)}</code></td><td>${userCell(item.userId, item.userNickname, item.username)}</td><td>${item.contact ? `<span class="cell-clip" title="${esc(item.contact)}">${esc(item.contact)}</span>` : '<span class="muted">—</span>'}</td><td><div class="cell-stack"><span>${plain(item.appVersion)}</span><span class="detail">${esc(item.platform || '—')}</span></div></td><td><div class="cell-stack"><span class="cell-clip" title="${esc(item.note || '')}">${plain(item.note)}</span><span class="detail">${money(Math.max(1, Math.round((item.size || 0) / 1024)))} KB</span></div></td><td>${item.downloadable ? `<a class="btn btn-sm" href="/api/admin/logs/client/${encodeURIComponent(item.id)}/download">${icon('download')}下载</a>` : '<span class="muted">—</span>'}</td>`, 7)).join(''));
    return table('系统异常日志', ['时间', '级别', '分类', '消息', '用户', '模型'], items.map((item, index) => logRow(item, category, index, `<td>${date(item.createdAt)}</td><td>${badge(item.level, item.level === 'error' || item.level === 'critical' ? 'bad' : item.level === 'info' ? 'info' : 'warn')}</td><td><code>${esc(item.category || '—')}</code></td><td><span class="cell-clip" title="${esc(item.message || '')}">${plain(item.message)}</span></td><td>${userCell(item.userId, item.userNickname)}</td><td>${logModelName(item)}</td>`, 6)).join(''));
  }
  function bindLogDetails(root, items, category) {
    const byId = new Map(items.map(item => [String(item.id), item]));
    const toggle = row => {
      const expanded = row.getAttribute('aria-expanded') === 'true';
      row.setAttribute('aria-expanded', String(!expanded));
      row.classList.toggle('is-expanded', !expanded);
      const detail = document.getElementById(row.getAttribute('aria-controls'));
      detail.hidden = expanded;
      if (!expanded) {
        const current = row._generationLogItem || byId.get(row.dataset.logId);
        const summary = $('.log-summary-text', detail);
        if (current && summary) {
          const text = logSummary(current, category).replace(/\s+/g, ' ').trim();
          summary.textContent = text.length > 240 ? `${text.slice(0, 240)}…` : text;
        }
      }
    };
    $$('[data-log-expand]', root).forEach(row => {
      row.addEventListener('click', event => {
        if (event.target.closest('a, button, input, select, textarea')) return;
        if (String(window.getSelection?.() || '')) return;
        toggle(row);
      });
      row.addEventListener('keydown', event => {
        if (event.target !== row || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        toggle(row);
      });
    });
    $$('[data-log-full]', root).forEach(button => button.addEventListener('click', () => {
      const item = byId.get(button.dataset.logFull);
      const row = $$('[data-log-expand]', root).find(row => row.dataset.logId === button.dataset.logFull);
      const current = row?._generationLogItem || item;
      if (current) logDrawer.open({ item:current, category, data:compactLogDetailData(logDetailData(current, category)), label:logLabels[category], trigger:button });
    }));
  }

  function syncTaskFilter(category = state.logCategory) {
    const input = $('#logTaskId');
    if (input) input.disabled = !taskFilterCategories.has(category);
  }

  function logTimeRangeLabel(filters) {
    if (!filters.from && !filters.to) return '全部时间';
    const quick = activeQuickRange(filters);
    if (quick) return quickRanges.find(([key]) => key === quick)[1];
    const format = value => value.replace('T', ' ').replaceAll('-', '/');
    return `${filters.from ? format(filters.from) : '不限'} 至 ${filters.to ? format(filters.to) : '今'}`;
  }

  function selectLogTimeRange(filters) {
    const fields = [
      { name:'from', label:'开始时间', type:'datetime-local', value:filters.from, help:'留空表示不限开始时间。' },
      { name:'to', label:'结束时间', type:'datetime-local', value:filters.to, help:'留空表示至今。' },
    ];
    return showAdminDialog({
      title:'选择时间范围', submit:'应用', cancel:'取消', fields,
      html:`<div class="span-full">${quickRangeChips('log-time', filters)}</div>${adminDialogFieldsMarkup(fields)}`,
      validate: values => {
        if ([values.from, values.to].some(value => value && Number.isNaN(new Date(value).getTime()))) return '请选择有效的日期和时间。';
        if (values.from && values.to && new Date(values.from) >= new Date(values.to)) return '结束时间需晚于开始时间。';
        return null;
      },
      onRender: body => {
        const from = $('[data-admin-dialog-field="from"]', body);
        const to = $('[data-admin-dialog-field="to"]', body);
        const buttons = $$('[data-quick-range="log-time"]', body);
        const sync = () => {
          const values = { from:from.value, to:to.value };
          const active = activeQuickRange(values);
          buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value ? button.dataset.value === active : !values.from && !values.to)));
          $('#adminDialogError').textContent = '';
        };
        buttons.forEach(button => button.onclick = () => { from.value = rangeStart(button.dataset.value); to.value = ''; sync(); });
        from.oninput = to.oninput = sync;
      },
    });
  }

  function logFiltersMarkup() {
    const category = state.logCategory;
    const spec = logFilterSpec[category] || {};
    const filters = state.filters.logs;
    const statusSpec = spec.status;
    const statusField = !statusSpec ? '' : statusSpec.options
      ? `<label class="field"><span class="field-label">${esc(statusSpec.label)}</span><select id="logStatus">${statusSpec.options.map(([value, label]) => `<option value="${esc(value)}" ${value === filters.status ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`
      : `<label class="field"><span class="field-label">${esc(statusSpec.label)}</span><input id="logStatus" value="${esc(filters.status)}" placeholder="${esc(statusSpec.placeholder || '')}" autocomplete="off" spellcheck="false"></label>`;
    return `<div class="log-filter-row" role="group" aria-label="日志筛选条件" tabindex="0">${spec.taskId ? `<label class="field is-wide"><span class="field-label">任务 ID</span><span class="search-input">${icon('search')}<input id="logTaskId" data-search value="${esc(filters.taskId)}" placeholder="精确匹配任务 ID" autocomplete="off" spellcheck="false"></span></label>` : ''}
      <label class="field${spec.taskId ? '' : ' is-wide'}"><span class="field-label">${esc(spec.userLabel || '用户 ID')}</span><input id="logUserId" ${spec.taskId ? '' : 'data-search'} value="${esc(filters.userId)}" placeholder="完整 ID" autocomplete="off" spellcheck="false"></label>
      ${spec.modelId ? `<label class="field"><span class="field-label">模型 ID</span><input id="logModelId" value="${esc(filters.modelId)}" placeholder="例如 seedance-2.0" autocomplete="off" spellcheck="false"></label>` : ''}
      ${statusField}
      <div class="field is-range"><span id="logTimeRangeLabel" class="field-label">时间范围</span><button id="logTimeRange" class="log-time-trigger" type="button" aria-haspopup="dialog" aria-labelledby="logTimeRangeLabel logTimeRangeValue" title="${esc(logTimeRangeLabel(filters))}">${icon('calendar')}<span id="logTimeRangeValue">${esc(logTimeRangeLabel(filters))}</span></button></div>
      <div class="toolbar-actions"><button class="btn btn-ghost" type="button" data-reset>${icon('rotate')}重置</button><button class="btn btn-primary" type="submit">${icon('search')}查询</button></div>
      </div>`;
  }

  async function loadLogs() {
    disposeLogHeader();
    const root = $('#view-logs');
    const categories = Object.keys(logLabels);
    if (!categories.includes(state.logCategory)) state.logCategory = 'generations';
    root.innerHTML = pageHead('logsTitle', '日志中心', '按类型、用户、模型和时间范围查找记录，点击日志行展开摘要', refreshButton('logs')) + `
      <div class="tabs" role="tablist" aria-label="日志类型">${categories.map(key => `<button class="tab" role="tab" type="button" data-log-tab="${key}" aria-selected="${String(key === state.logCategory)}" tabindex="${key === state.logCategory ? 0 : -1}" aria-controls="logPanel">${esc(logLabels[key])}${unreadLogCategories.includes(key) ? `<span class="tab-badge" data-log-unread="${key}" hidden></span>` : ''}</button>`).join('')}</div>
      <div class="panel" id="logPanel" role="tabpanel">
        <form id="logFilters" class="toolbar" role="search"></form>
        <div id="logTable" data-table>${skeletonMarkup()}</div>
      </div>`;
    const renderFilters = () => {
      const form = $('#logFilters');
      form.innerHTML = logFiltersMarkup();
      syncTaskFilter();
      const readFilters = () => {
        const filters = state.filters.logs;
        const value = selector => $(selector, form)?.value.trim() ?? '';
        if ($('#logTaskId', form)) filters.taskId = value('#logTaskId');
        filters.userId = value('#logUserId');
        if ($('#logModelId', form)) filters.modelId = value('#logModelId');
        filters.status = value('#logStatus');
      };
      const apply = () => { readFilters(); resetPager('log'); fetchLogs(); };
      form.onsubmit = event => { event.preventDefault(); apply(); };
      $('#logTimeRange', form).onclick = async () => {
        const selected = await selectLogTimeRange(state.filters.logs);
        if (!selected) return;
        Object.assign(state.filters.logs, { from:selected.from, to:selected.to });
        const label = logTimeRangeLabel(state.filters.logs);
        $('#logTimeRangeValue', form).textContent = label;
        $('#logTimeRange', form).title = label;
        apply();
      };
      const statusControl = $('#logStatus', form);
      if (statusControl?.tagName === 'SELECT') statusControl.onchange = apply;
      $('[data-reset]', form).onclick = () => { Object.assign(state.filters.logs, { taskId: '', userId: '', modelId: '', status: '', from: '', to: '' }); renderFilters(); resetPager('log'); fetchLogs(); };
    };
    const tabs = $$('[data-log-tab]', root);
    const selectCategory = key => {
      if (key === state.logCategory) {
        if (state.logUnread[key]) { resetPager('log'); fetchLogs(); }
        return;
      }
      state.logCategory = key;
      state.filters.logs.status = '';
      tabs.forEach(tab => { const active = tab.dataset.logTab === key; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; });
      renderFilters();
      disposeLogHeader();
      $('#logTable').innerHTML = skeletonMarkup();
      resetPager('log');
      fetchLogs();
    };
    tabs.forEach((tab, index) => {
      tab.onclick = () => selectCategory(tab.dataset.logTab);
      tab.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        selectCategory(next.dataset.logTab); next.focus();
      };
    });
    renderFilters();
    bindRefresh($('[data-refresh="logs"]', root), fetchLogs);
    renderLogUnread();
    await fetchLogs();
    refreshLogUnread();
  }

  // 生成任务和客户端日志的未读角标（日志 tab 与左侧导航合计）：记住每位管理员看过的最新一条，之后新增的计为未读。
  const unreadLogCategories = ['generations', 'client'];
  const logSeenKey = () => `guguadmin.logSeen.${state.admin?.id || 'admin'}`;
  function readLogSeen() {
    try { return JSON.parse(localStorage.getItem(logSeenKey()) || '{}') || {}; } catch { return {}; }
  }
  function writeLogSeen(seen) {
    try { localStorage.setItem(logSeenKey(), JSON.stringify(seen)); } catch {}
  }
  function renderLogUnread() {
    $$('[data-log-unread]').forEach(badge => {
      const count = Number(state.logUnread[badge.dataset.logUnread]) || 0;
      badge.hidden = !count;
      badge.textContent = count > 99 ? '99+' : String(count);
      if (count) badge.setAttribute('aria-label', `${count} 条未读`); else badge.removeAttribute('aria-label');
    });
    const total = unreadLogCategories.reduce((sum, key) => sum + (Number(state.logUnread[key]) || 0), 0);
    const navBadge = $('[data-log-unread-total]');
    if (navBadge) {
      navBadge.hidden = !total;
      navBadge.textContent = total > 99 ? '99+' : String(total);
      if (total) navBadge.setAttribute('aria-label', `${total} 条未读`); else navBadge.removeAttribute('aria-label');
    }
  }
  let logUnreadTimer;
  async function refreshLogUnread() {
    clearTimeout(logUnreadTimer);
    if (!state.admin) return;
    void refreshFeedbackBadge();
    void refreshIssueBadge();
    const seen = readLogSeen();
    const params = new URLSearchParams();
    unreadLogCategories.forEach(key => { if (seen[key]) params.set(key, seen[key]); });
    try {
      const data = await api(`/api/admin/logs/unread?${params}`);
      // 首次使用时从现在开始计数，不把历史记录都算成未读。
      const latest = readLogSeen();
      let changed = false;
      unreadLogCategories.forEach(key => {
        if (!latest[key]) { latest[key] = data.serverTime; changed = true; return; }
        // 统计期间刚标记过已读的类别，以本地结果为准。
        if (latest[key] === seen[key]) state.logUnread[key] = Number(data.counts?.[key]) || 0;
      });
      if (changed) writeLogSeen(latest);
      renderLogUnread();
    } catch {}
    if (state.admin) logUnreadTimer = setTimeout(refreshLogUnread, 30000);
  }
  // 只有看到未筛选的第一页时，才算看过了最新记录。
  function markLogSeen(category, items, filtered) {
    if (!unreadLogCategories.includes(category) || filtered || currentCursor('log')) return;
    const newest = items[0]?.createdAt;
    const seen = readLogSeen();
    if (newest && (!seen[category] || newest > seen[category])) { seen[category] = newest; writeLogSeen(seen); }
    state.logUnread[category] = 0;
    renderLogUnread();
  }

  let logRefreshTimer;
  function scheduleLogRefresh() {
    clearTimeout(logRefreshTimer);
    if (state.view !== 'logs' || state.logCategory !== 'generations') return;
    logRefreshTimer = setTimeout(() => {
      if (state.view === 'logs' && state.logCategory === 'generations') fetchLogs({ background: true });
    }, 5000);
  }
  async function fetchLogs({ background = false } = {}) {
    clearTimeout(logRefreshTimer);
    const table = $('#logTable'); if (!table) return;
    const category = state.logCategory;
    const spec = logFilterSpec[category] || {};
    const filters = state.filters.logs;
    const token = nextRequest('logs');
    const params = new URLSearchParams({ limit: '20' });
    if (currentCursor('log')) params.set('cursor', currentCursor('log'));
    if (spec.taskId && filters.taskId) params.set('taskId', filters.taskId);
    if (filters.userId) params.set('userId', filters.userId);
    if (spec.modelId && filters.modelId) params.set('modelId', filters.modelId);
    if (spec.status && filters.status) params.set(spec.status.param, filters.status);
    if (filters.from) params.set('from', inputToIso(filters.from));
    if (filters.to) params.set('to', inputToIso(filters.to));
    if (!background) markLoading(table);
    try {
      const data = await api(`/api/admin/logs/${category}?${params}`);
      if (isStale('logs', token) || category !== state.logCategory || state.view !== 'logs') return;
      const items = data.items || [];
      if (background) {
        const receivedIds = new Set(items.map(item => item.id));
        const missing = $$('[data-log-expand]', table).filter(row =>
          ['queued', 'running'].includes(row._generationLogItem?.status) && !receivedIds.has(row.dataset.logId));
        // A finished job can disappear from a status-filtered page, or a new job
        // can push it onto another page. Refresh those visible records by ID.
        const extra = await Promise.all(missing.map(row => api(`/api/admin/logs/generations?${new URLSearchParams({ taskId: row.dataset.logId, limit: '1' })}`)));
        if (isStale('logs', token) || category !== state.logCategory || state.view !== 'logs') return;
        const active = updateGenerationLogRows(table, [...items, ...extra.flatMap(data => data.items || [])]);
        if (active) scheduleLogRefresh();
        return;
      }
      const filtered = [...params.keys()].some(key => !['limit', 'cursor'].includes(key));
      const scrollLeft = $('.table-wrap', table)?.scrollLeft || 0;
      disposeLogHeader();
      table.innerHTML = items.length ? `<div class="log-table-region"><div class="table-wrap" style="border:0;border-radius:0">${renderLogRows(category, items)}</div></div>${pageControls('log', data.total, data.nextCursor, items.length)}`
        : emptyMarkup(`暂无${logLabels[category]}`, filtered ? '尝试放宽筛选条件或调整时间范围。' : '有新的记录时会显示在这里。');
      doneLoading(table);
      const wrap = $('.table-wrap', table);
      if (wrap) wrap.scrollLeft = scrollLeft;
      bindLogDetails(table, items, category);
      disposeLogHeader = bindLogStickyHeader(table);
      if (category === 'generations') bindGenerationControls(table, items);
      bindPageControls(table, 'log', fetchLogs, data.nextCursor);
      markLogSeen(category, items, filtered);
      if (category === 'generations' && items.some(item => ['queued', 'running'].includes(item.status))) scheduleLogRefresh();
    } catch (error) {
      if (isStale('logs', token) || category !== state.logCategory || state.view !== 'logs') return;
      if (background) { scheduleLogRefresh(); return; }
      doneLoading(table);
      disposeLogHeader();
      table.innerHTML = errorMarkup(error.message, 'logs');
      bindRetry(table, 'logs', fetchLogs);
    }
  }

  const switchRouteStates = { available: '可用', paused: '自动暂停中', disabled: '已停用', unhealthy: '检查异常' };
  function updateGenerationLogRows(root, items) {
    const byId = new Map(items.map(item => [item.id, item]));
    let active = false;
    $$('[data-log-expand]', root).forEach(row => {
      const previous = row._generationLogItem;
      const item = byId.get(row.dataset.logId) || previous;
      if (!item) return;
      active ||= ['queued', 'running'].includes(item.status);
      const elapsed = $('[data-log-elapsed]', row);
      const markup = generationElapsedText(item);
      if (elapsed && elapsed.innerHTML !== markup) elapsed.innerHTML = markup;
      if (previous?.status !== item.status) $('[data-log-status]', row).innerHTML = badge(item.status);
      const credit = $('[data-log-credit]', row);
      const cost = item.creditCost === null || item.creditCost === undefined ? '—' : money(item.creditCost);
      if (credit && credit.textContent !== cost) credit.textContent = cost;
      const before = generationControls(previous || item);
      const after = generationControls(item);
      row._generationLogItem = item;
      if (before.stop !== after.stop || before.switchRoute !== after.switchRoute) {
        $('.log-actions-overlay', row)?.remove();
        $('.log-actions-anchor', row).insertAdjacentHTML('beforeend', generationActionsOverlay(item));
        bindGenerationControls(row, [item]);
      }
    });
    return active;
  }
  function bindGenerationControls(root, items) {
    const byId = new Map(items.map(item => [item.id, item]));
    $$('[data-log-expand]', root).forEach(row => { row._generationLogItem = byId.get(row.dataset.logId); });
    $$('[data-generation-switch]', root).forEach(button => button.onclick = () => switchGenerationRoute(button.closest('[data-log-expand]')._generationLogItem, button));
    $$('[data-generation-stop]', root).forEach(button => button.onclick = () => stopGeneration(button.closest('[data-log-expand]')._generationLogItem));
  }

  async function switchGenerationRoute(item, button) {
    if (!item) return;
    let data;
    setButtonBusy(button, true, '读取中…');
    try { data = await api(`/api/admin/generations/${encodeURIComponent(item.id)}/routes`); }
    catch (error) { toastError(error); return; }
    finally { setButtonBusy(button, false); }
    const current = data.task?.routeDisplayName || '未知线路';
    if (!data.routes?.length) {
      await showAdminDialog({ kicker: '切换线路', title: '没有可切换的线路', description: `当前线路：${current}。同模型、同清晰度下没有其他能处理这个任务的线路。`, submit: '知道了', hideCancel: true, tone: 'info', size: 'narrow' });
      return;
    }
    await showAdminDialog({
      kicker: '切换线路', title: '把任务切换到新线路',
      description: `当前线路：${current}。切换后会放弃当前线路上的请求，立即在新线路重新提交，之后的进度查询也都走新线路；用户已扣积分不变。`,
      fields: [{ name: 'routeId', label: '新线路', type: 'select', value: data.routes.find(route => route.state === 'available')?.id || data.routes[0].id, span: 'full', required: true,
        options: data.routes.map(route => ({ value: route.id, label: `${route.displayName} · 优先级 ${route.priority} · ${switchRouteStates[route.state] || route.state}` })),
        help: '暂停或停用的线路也可以手动指定，只用于这一次提交。' }],
      submit: '切换线路', busyLabel: '切换中…', size: 'narrow',
      onSubmit: async values => {
        await api(`/api/admin/generations/${encodeURIComponent(item.id)}/switch-route`, { method: 'POST', body: JSON.stringify({ routeId: values.routeId }) });
        toast('已切换线路，任务正在重新提交', 'success');
        await fetchLogs();
      },
    });
  }

  async function stopGeneration(item) {
    if (!item) return;
    const credits = item.creditCost === null || item.creditCost === undefined ? '' : `，并退回 ${money(item.creditCost)} 积分`;
    await showAdminDialog({
      kicker: '停止任务', title: '立即停止这个任务？',
      html: `<p class="admin-dialog-confirmation is-danger">任务 <code>${esc(item.id)}</code> 会立即标记为失败${credits}。上游已经开始的生成不会再被查询，产出的结果也不会交付给用户。</p>`,
      submit: '停止并退款', busyLabel: '停止中…', danger: true, size: 'narrow',
      onSubmit: async () => {
        const result = await api(`/api/admin/generations/${encodeURIComponent(item.id)}/stop`, { method: 'POST', body: '{}' });
        toast(result.task?.creditStatus === 'refund_failed' ? '任务已停止，退款稍后自动重试' : '任务已停止，积分已退回', result.task?.creditStatus === 'refund_failed' ? 'error' : 'success');
        await fetchLogs();
      },
    });
  }

  /* ---------- 登录 ---------- */
  async function login(event) {
    event.preventDefault();
    const errorEl = $('#loginError');
    const button = $('button[type="submit"]', event.currentTarget);
    const username = $('#loginUsername').value.trim();
    const password = $('#loginPassword').value;
    errorEl.textContent = '';
    if (!username || !password) { errorEl.textContent = !username ? '请输入管理员账号。' : '请输入密码。'; (!username ? $('#loginUsername') : $('#loginPassword')).focus(); return; }
    setButtonBusy(button, true, '登录中…');
    try {
      const result = await api('/api/admin/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setButtonBusy(button, false);
      enterApp(result);
    } catch (error) {
      errorEl.textContent = error.status === 401 ? (error.message || '账号或密码不正确。') : (error.message || '登录失败，请稍后重试。');
      setButtonBusy(button, false);
      $('#loginPassword').select();
    }
  }

  $('#loginForm').addEventListener('submit', login);
  $('#loginPasswordToggle').addEventListener('click', event => {
    const input = $('#loginPassword');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    event.currentTarget.setAttribute('aria-pressed', String(show));
    event.currentTarget.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    event.currentTarget.innerHTML = icon(show ? 'eyeOff' : 'eye');
    input.focus();
  });
  ['keydown', 'keyup'].forEach(type => $('#loginPassword').addEventListener(type, event => { if (typeof event.getModifierState === 'function') $('#loginCaps').hidden = !event.getModifierState('CapsLock'); }));
  $('#loginPassword').addEventListener('blur', () => { $('#loginCaps').hidden = true; });
  $('#logoutButton').addEventListener('click', async event => {
    const button = event.currentTarget;
    const confirmed = await showAdminDialog({ kicker: '账号', title: '退出登录？', description: '退出后需要重新登录才能继续使用管理后台。', submit: '退出登录', danger: true, size: 'narrow' });
    if (confirmed === null) return;
    setButtonBusy(button, true, '退出中…');
    try { await api('/api/admin/auth/logout', { method: 'POST', body: '{}' }); } catch {} finally { location.reload(); }
  });
  $$('.nav').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
  // 会话检查完成前不显示登录页，避免已登录的管理员看到登录界面闪一下。
  api('/api/admin/auth/session', { skipAuthRedirect: true }).then(enterApp).catch(error => showLogin(error?.status === 401 ? '' : !error?.status ? '暂时无法连接服务，请检查网络后重试。' : (error.message || '')));
})();
