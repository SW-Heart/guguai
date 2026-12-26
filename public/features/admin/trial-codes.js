// 新用户免费体验：每个渠道一个活动码，新用户领取后可免费生成 2 组 Midjourney 图片。
const toLocalInput = value => {
  if (!value) return '';
  const time = new Date(value);
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const STATUS_LABELS = { active:'进行中', disabled:'已停用', expired:'已截止', exhausted:'名额已满' };
const statusKind = value => value === 'active' ? 'ok' : 'muted';
const validateLimits = values => /^\d+$/.test(values.maxClaims) && Number(values.maxClaims) >= 1 && Number(values.maxClaims) <= 100_000 ? null : '名额须为 1–100000 的整数。';

export async function loadTrialCodes({ root, api, esc, toast, pageHead, showAdminDialog, icon, date, idText, copyText }) {
  root.innerHTML = `${pageHead('trialCodesTitle', '新用户体验', '新用户输入活动码后可免费生成 2 组 Midjourney 图片，每个账号、每台电脑限领一次', `<button class="btn" data-trial-refresh type="button">${icon('rotate')}刷新</button><button class="btn btn-primary" data-trial-create type="button">${icon('plus')}新建活动码</button>`)}<div class="panel" data-trial-table><p class="muted" style="padding:20px">正在加载…</p></div>`;
  const table = root.querySelector('[data-trial-table]');
  let items = [];
  const request = (path, method, body) => api(`/api/admin/trial-codes${path}`, { method, body:JSON.stringify(body) });

  function render() {
    table.innerHTML = items.length ? `<div class="table-wrap"><table aria-label="活动码列表"><thead><tr><th>活动码</th><th>渠道</th><th>状态</th><th>领取人数 / 名额</th><th class="is-num">使用人数</th><th class="is-num">已用次数</th><th class="is-num">领取后充值人数</th><th>截止时间</th><th class="is-actions">操作</th></tr></thead><tbody>${items.map(item => `<tr>
      <td>${idText(item.code, '活动码', true)}</td>
      <td>${esc(item.note || '—')}</td>
      <td><span class="badge ${statusKind(item.status)}">${esc(STATUS_LABELS[item.status] || item.status)}</span></td>
      <td>${item.claimCount} / ${item.maxClaims}</td>
      <td class="is-num">${item.activeUsers}</td><td class="is-num">${item.uses}</td><td class="is-num">${item.paidUsers}</td>
      <td>${item.expiresAt ? date(item.expiresAt) : '<span class="muted">不限</span>'}</td>
      <td class="is-actions"><div class="actions"><button class="btn btn-sm" data-trial-claims="${esc(item.code)}" type="button">领取记录</button><button class="btn btn-sm" data-trial-edit="${esc(item.code)}" type="button">编辑</button><button class="btn btn-sm${item.enabled ? ' btn-danger-ghost' : ''}" data-trial-toggle="${esc(item.code)}" type="button">${item.enabled ? '停用' : '启用'}</button></div></td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="padding:28px 20px;text-align:center">还没有活动码。为每个推广渠道新建一个，就能分别查看效果。</p>';
    const bind = (name, run) => table.querySelectorAll(`[data-trial-${name}]`).forEach(button => { button.onclick = () => run(items.find(item => item.code === button.getAttribute(`data-trial-${name}`))); });
    bind('claims', showClaims);
    bind('edit', edit);
    bind('toggle', toggle);
  }
  async function refresh() {
    try { items = (await api('/api/admin/trial-codes')).items; render(); }
    catch (error) { table.innerHTML = `<p class="muted" style="padding:28px 20px;text-align:center">${esc(error.message || '加载失败，请刷新重试')}</p>`; }
  }

  const limitFields = item => [
    { name:'note', label:'渠道', type:'text', value:item?.note || '', placeholder:'例如：小红书', help:'仅后台可见。' },
    { name:'maxClaims', label:'名额', type:'number', value:String(item?.maxClaims ?? 200), min:Math.max(1, item?.claimCount || 0), max:100_000, step:1, inputmode:'numeric', required:true },
    { name:'expiresAt', label:'截止时间', type:'datetime-local', value:toLocalInput(item?.expiresAt), help:'留空表示不限。截止后不能再领取，已领取的次数仍可使用。' },
  ];
  const limits = values => ({ note:values.note.trim(), maxClaims:Number(values.maxClaims), expiresAt:values.expiresAt ? new Date(values.expiresAt).toISOString() : '' });

  async function create() {
    const created = await showAdminDialog({
      title:'新建活动码', submit:'创建', busyLabel:'创建中…',
      fields:[{ name:'code', label:'活动码', type:'text', value:'', placeholder:'例如：XHS2026', required:true, help:'4–24 位字母、数字或短横线，不区分大小写，创建后不能修改。' }, ...limitFields()],
      validate:values => /^[A-Za-z0-9-]{4,24}$/.test(values.code.trim()) ? validateLimits(values) : '活动码须为 4–24 位字母、数字或短横线。',
      onSubmit:values => request('', 'POST', { code:values.code.trim(), ...limits(values) }),
    });
    if (!created?.trialCode) return;
    await refresh();
    toast(`活动码 ${created.trialCode.code} 已创建`);
    void copyText(created.trialCode.code, '活动码');
  }
  async function edit(item) {
    const saved = await showAdminDialog({ title:`编辑 ${item.code}`, submit:'保存', fields:limitFields(item), validate:validateLimits,
      onSubmit:values => request(`/${encodeURIComponent(item.code)}`, 'PATCH', limits(values)) });
    if (saved) { toast('活动码已保存'); await refresh(); }
  }
  async function toggle(item) {
    await showAdminDialog({
      title:item.enabled ? '停用活动码？' : '启用活动码？', size:'narrow', danger:item.enabled, tone:item.enabled ? '' : 'info',
      submit:item.enabled ? '确认停用' : '确认启用', busyLabel:'处理中…',
      html:`<p class="admin-dialog-confirmation${item.enabled ? ' is-danger' : ''}"><code>${esc(item.code)}</code><br>${item.enabled ? '停用后不能再领取，已领取的次数仍可使用。' : '启用后新用户可以继续领取。'}</p>`,
      onSubmit:async () => { await request(`/${encodeURIComponent(item.code)}`, 'PATCH', { enabled:!item.enabled }); toast(item.enabled ? '活动码已停用' : '活动码已启用'); await refresh(); },
    });
  }
  async function showClaims(item) {
    try {
      const { items:claims } = await api(`/api/admin/trial-codes/${encodeURIComponent(item.code)}/claims`);
      await showAdminDialog({ title:`${item.code} 的领取记录`, size:'wide', submit:'关闭', hideCancel:true,
        html:claims.length ? `<div class="table-wrap"><table style="min-width:620px"><thead><tr><th>用户</th><th class="is-num">已用次数</th><th>是否充值</th><th>领取时间</th><th>有效期至</th></tr></thead><tbody>${claims.map(claim => `<tr><td><div class="cell-stack"><b>${esc(claim.username || '—')}</b>${idText(claim.userId, '用户 ID')}</div></td><td class="is-num">${claim.used} / ${claim.total}</td><td>${claim.paid ? '已充值' : '—'}</td><td>${date(claim.claimedAt)}</td><td>${date(claim.expiresAt)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">还没有用户领取。</p>' });
    } catch (error) { toast(error.message, 'error'); }
  }

  root.querySelector('[data-trial-refresh]').onclick = () => void refresh();
  root.querySelector('[data-trial-create]').onclick = () => void create();
  await refresh();
}
