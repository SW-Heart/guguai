import { sql } from './db.mjs';
import { modelPerformance } from './admin-insights.mjs';
import { IMAGE_ROUTE_MODELS } from './image-routes.mjs';
import { publicVideoCapabilities } from './video-capabilities.mjs';

const DAY_MS = 86_400_000;
const BEIJING_OFFSET_MS = 8 * 3_600_000;
const CREDITS_PER_YUAN = 10;
const TOP_LIMIT = 10;

const credits = micro => Number(micro || 0) / 1_000_000;

// What customers used: charges less the refunds booked in the same period.
const CONSUMPTION_TYPES = "('generation_charge', 'generation_refund', 'llm_capture')";
const GIFT_TYPES = "('code_redemption', 'promotion_bonus', 'signup_bonus', 'admin_credit_adjustment')";

const TEXT_MODEL_ID = 'text-chat';
const MODEL_NAMES = new Map([
  ...publicVideoCapabilities().routing.map(item => [item.modelId, item.label]),
  ...IMAGE_ROUTE_MODELS.map(item => [item.id, item.label]),
  ['midjourney-4k', 'Midjourney 4K 超分'],
  ['video-upscale', '视频高清放大'],
  ['suno-v6.1', 'Suno v6.1'],
  ['suno-v6.1-wild', 'Suno v6.1 Wild'],
  ['suno-lyrics', '歌词创作'],
  [TEXT_MODEL_ID, '文字对话'],
]);

/** The Beijing calendar day `YYYY-MM-DD` as a half-open range of ISO instants. */
export function beijingDay(date) {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00.000Z`) : NaN;
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== date) throw new Error('日期格式应为 YYYY-MM-DD');
  return { date, from: new Date(start - BEIJING_OFFSET_MS).toISOString(), to: new Date(start - BEIJING_OFFSET_MS + DAY_MS).toISOString() };
}

const beijingDate = at => new Date(at.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
export const previousBeijingDate = (now = new Date()) => beijingDate(new Date(now.getTime() - DAY_MS));
const shiftDate = (date, days) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

// Money actually received, from the orders themselves: the credits booked for
// an order can include a bonus, so they do not tell how much was paid.
const PAYMENTS_SQL = `
  SELECT o.user_id, o.total_amount_fen AS fen, o.paid_at AS at
    FROM alipay_payment_orders o WHERE o.paid_at IS NOT NULL
  UNION ALL
  SELECT o.user_id, json_extract(o.doc_json, '$.totalAmountFen'), json_extract(o.doc_json, '$.paidAt')
    FROM wechat_payment_orders o WHERE json_extract(o.doc_json, '$.paidAt') IS NOT NULL`;
const PAYMENT_REFUNDS_SQL = `
  SELECT o.user_id, r.amount_fen AS fen, r.updated_at AS at
    FROM alipay_refunds r JOIN alipay_payment_orders o ON o.out_trade_no = r.out_trade_no WHERE r.status = 'SUCCESS'
  UNION ALL
  SELECT o.user_id, json_extract(o.doc_json, '$.totalAmountFen'), json_extract(o.doc_json, '$.updatedAt')
    FROM wechat_payment_orders o WHERE json_extract(o.doc_json, '$.status') = 'REFUNDED'`;

function moneyTotals(source, { from, to }) {
  const row = sql(`SELECT COALESCE(SUM(p.fen), 0) AS fen, COUNT(*) AS orders, COUNT(DISTINCT p.user_id) AS users
    FROM (${source}) p JOIN users u ON u.id = p.user_id
    WHERE u.role = 'user' AND p.at >= :from AND p.at < :to`).get({ from, to });
  return { yuan: Number(row.fen) / 100, orders: Number(row.orders), users: Number(row.users) };
}

function consumptionTotals({ from, to }) {
  const row = sql(`SELECT COALESCE(-SUM(e.amount_micro), 0) AS micro,
      COUNT(DISTINCT CASE WHEN e.amount_micro < 0 THEN e.user_id END) AS users
    FROM credit_entries e JOIN users u ON u.id = e.user_id
    WHERE u.role = 'user' AND e.type IN ${CONSUMPTION_TYPES} AND e.created_at >= :from AND e.created_at < :to`).get({ from, to });
  return { credits: credits(row.micro), users: Number(row.users) };
}

function userRows({ from, to }) {
  return sql(`
    WITH used AS (
      SELECT user_id, -SUM(amount_micro) AS micro FROM credit_entries
       WHERE type IN ${CONSUMPTION_TYPES} AND created_at >= :from AND created_at < :to GROUP BY user_id
    ), paid AS (
      SELECT user_id, SUM(fen) AS fen FROM (${PAYMENTS_SQL}) WHERE at >= :from AND at < :to GROUP BY user_id
    ), later AS (
      SELECT user_id, SUM(amount_micro) AS micro FROM credit_entries WHERE created_at >= :to GROUP BY user_id
    )
    SELECT COALESCE(NULLIF(TRIM(u.admin_alias), ''), u.username) AS name,
           COALESCE(used.micro, 0) AS usedMicro, COALESCE(paid.fen, 0) AS paidFen,
           u.credit_balance_micro - COALESCE(later.micro, 0) AS balanceMicro
      FROM users u LEFT JOIN used ON used.user_id = u.id LEFT JOIN paid ON paid.user_id = u.id LEFT JOIN later ON later.user_id = u.id
     WHERE u.role = 'user' AND (COALESCE(used.micro, 0) <> 0 OR COALESCE(paid.fen, 0) <> 0)
     ORDER BY usedMicro DESC, paidFen DESC, u.id`).all({ from, to })
    .map(row => ({ name: row.name, credits: credits(row.usedMicro), paidYuan: Number(row.paidFen) / 100, balance: credits(row.balanceMicro) }));
}

function modelRows({ from, to }) {
  return sql(`
    SELECT CASE WHEN e.type = 'llm_capture' THEN '${TEXT_MODEL_ID}'
                ELSE COALESCE(json_extract(e.doc_json, '$.modelId'), g.model_id, '') END AS modelId,
           -SUM(e.amount_micro) AS micro, SUM(e.amount_micro < 0) AS charges,
           COUNT(DISTINCT CASE WHEN e.amount_micro < 0 THEN e.user_id END) AS users
      FROM credit_entries e JOIN users u ON u.id = e.user_id LEFT JOIN generations g ON g.id = e.generation_id
     WHERE u.role = 'user' AND e.type IN ${CONSUMPTION_TYPES} AND e.created_at >= :from AND e.created_at < :to
     GROUP BY modelId HAVING SUM(e.amount_micro <> 0) > 0
     ORDER BY micro DESC, modelId`).all({ from, to })
    .map(row => ({ name: MODEL_NAMES.get(row.modelId) || row.modelId || '未知模型', credits: credits(row.micro), charges: Number(row.charges), users: Number(row.users) }));
}

function videoMargin(range) {
  const videos = modelPerformance(range).filter(item => item.type === 'video');
  const costed = videos.filter(item => item.costYuan !== null);
  if (!costed.length) return null;
  const costYuan = costed.reduce((sum, item) => sum + item.costYuan, 0);
  const profitYuan = costed.reduce((sum, item) => sum + item.grossProfitYuan, 0);
  const saleYuan = costYuan + profitYuan;
  return { saleYuan, costYuan, profitYuan, rate: saleYuan ? profitYuan / saleYuan * 100 : null, complete: videos.every(item => !item.completed || item.costCoverage === 100) };
}

/** Everything the daily report shows for one Beijing day. Administrators are left out. */
export function businessReport(date) {
  const day = beijingDay(date);
  const previous = beijingDay(shiftDate(date, -1));
  const week = { from: beijingDay(shiftDate(date, -6)).from, to: day.to };
  const gifts = sql(`SELECT COALESCE(SUM(e.amount_micro), 0) AS micro FROM credit_entries e JOIN users u ON u.id = e.user_id
    WHERE u.role = 'user' AND e.type IN ${GIFT_TYPES} AND e.amount_micro > 0 AND e.created_at >= :from AND e.created_at < :to`).get({ from: day.from, to: day.to });
  const newUsers = sql("SELECT COUNT(*) AS count FROM users WHERE role = 'user' AND created_at >= :from AND created_at < :to").get({ from: day.from, to: day.to });
  return {
    date,
    recharge: { ...moneyTotals(PAYMENTS_SQL, day), previousYuan: moneyTotals(PAYMENTS_SQL, previous).yuan, weekAverageYuan: moneyTotals(PAYMENTS_SQL, week).yuan / 7 },
    refundYuan: moneyTotals(PAYMENT_REFUNDS_SQL, day).yuan,
    consumption: { ...consumptionTotals(day), previousCredits: consumptionTotals(previous).credits, weekAverageCredits: consumptionTotals(week).credits / 7 },
    newUsers: Number(newUsers.count),
    giftCredits: credits(gifts.micro),
    users: userRows(day),
    models: modelRows(day),
    video: videoMargin(day),
  };
}

const number = (value, digits = 0) => {
  const text = Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits });
  return text === '-0' ? '0' : text;
};
// Small amounts keep one decimal so a used credit never reads as zero.
const creditText = value => number(value, Math.abs(value) < 10 ? 1 : 0);
const yuanText = value => `¥${number(value, 2)}`;
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

function table(columns, rows) {
  return {
    tag: 'table', page_size: TOP_LIMIT, row_height: 'low',
    header_style: { background_style: 'grey', bold: true },
    columns: columns.map(([name, display_name, width], index) => ({ name, display_name, width, data_type: 'text', horizontal_align: index ? 'right' : 'left' })),
    rows,
  };
}

const markdown = (content, size) => ({ tag: 'markdown', content, ...(size ? { text_size: size } : {}) });
const heading = title => markdown(`**${title}**`, 'heading');

// One figure per tile: a grey label, the number in large type, then small notes.
function tile(label, value, notes, size) {
  return {
    tag: 'column', width: 'weighted', weight: 1, vertical_align: 'top', padding: '12px', vertical_spacing: '4px', background_style: 'grey',
    elements: [markdown(`<font color='grey'>${label}</font>`), markdown(`**${value}**`, size), ...notes.map(note => markdown(note, 'notation'))],
  };
}
const tileRow = columns => ({ tag: 'column_set', flex_mode: 'none', horizontal_spacing: 'default', columns });

function dayChange(current, previous, format) {
  const difference = current - previous;
  // Compare what is shown: a gap too small to print is no change.
  if (format(Math.abs(difference)) === format(0)) return '和前一天持平';
  return difference > 0 ? `比前一天<font color='green'>多 ${format(difference)}</font>` : `比前一天<font color='red'>少 ${format(-difference)}</font>`;
}

/** The report as a Feishu card. */
export function businessReportCard(report) {
  const { recharge, consumption, users, models, video } = report;
  const [, month, dayOfMonth] = report.date.split('-').map(Number);
  const elements = [
    tileRow([
      tile('充值', yuanText(recharge.yuan), [
        `${recharge.orders} 笔，${recharge.users} 人`,
        dayChange(recharge.yuan, recharge.previousYuan, yuanText),
        `近 7 天日均 ${yuanText(Math.round(recharge.weekAverageYuan))}`,
        ...(report.refundYuan ? [`<font color='red'>另有退款 ${yuanText(report.refundYuan)}</font>`] : []),
      ], 'xxx-large'),
      tile('积分消耗', creditText(consumption.credits), [
        `约合 ${yuanText(consumption.credits / CREDITS_PER_YUAN)}，${consumption.users} 人`,
        dayChange(consumption.credits, consumption.previousCredits, creditText),
        `近 7 天日均 ${creditText(consumption.weekAverageCredits)}`,
      ], 'xxx-large'),
    ]),
    tileRow([
      tile('新用户', `${report.newUsers} 人`, [], 'x-large'),
      tile('赠送和兑换', `${creditText(report.giftCredits)} 积分`, [], 'x-large'),
      ...(video ? [tile('视频毛利', yuanText(video.profitYuan), [
        ...(video.rate === null ? [] : [`毛利率 ${number(video.rate, 1)}%`]),
        ...(video.complete ? [] : ['部分视频没有成本记录，未计入']),
      ], 'x-large')] : []),
    ]),
  ];

  if (users.length) {
    elements.push({ tag: 'hr' }, heading('用户消耗排行'), table(
      [['name', '用户', '34%'], ['used', '消耗', '20%'], ['paid', '当天充值', '23%'], ['balance', '余额', '23%']],
      users.slice(0, TOP_LIMIT).map(row => ({ name: row.name, used: creditText(row.credits), paid: row.paidYuan ? yuanText(row.paidYuan) : '–', balance: creditText(row.balance) }))));
    const rest = users.slice(TOP_LIMIT);
    if (rest.length) elements.push(markdown(`其他 ${rest.length} 人：消耗 ${creditText(sum(rest, 'credits'))}，充值 ${yuanText(sum(rest, 'paidYuan'))}`));
  }
  if (models.length) {
    const share = value => consumption.credits > 0 ? `${number(value / consumption.credits * 100, 1)}%` : '–';
    elements.push({ tag: 'hr' }, heading('模型消耗排行'), table(
      [['name', '模型', '34%'], ['used', '消耗', '16%'], ['share', '占比', '18%'], ['charges', '次数', '16%'], ['users', '人数', '16%']],
      models.slice(0, TOP_LIMIT).map(row => ({ name: row.name, used: creditText(row.credits), share: share(row.credits), charges: number(row.charges), users: number(row.users) }))));
    const rest = models.slice(TOP_LIMIT);
    if (rest.length) elements.push(markdown(`其他 ${rest.length} 个模型：消耗 ${creditText(sum(rest, 'credits'))}，占比 ${share(sum(rest, 'credits'))}`));
  }
  elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: '统计北京时间当天 0～24 点，不含管理员。消耗已减去退回的积分，按 10 积分 = 1 元折算，其中含赠送积分，不等于收入。' }] });
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: 'blue', title: { tag: 'plain_text', content: `经营日报 · ${month} 月 ${dayOfMonth} 日` } },
      elements,
    },
  };
}
