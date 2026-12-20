// Checked 2026-10-10 against Volcengine's published 16:9 examples,
// without video input. These are reference estimates, not fixed API tariffs.
// https://docs.volcengine.com/docs/ark/model-pricing?lang=zh
const seedancePrices = Object.freeze({
  'seedance-2.0': { '480p':0.46, '720p':0.99, '1080p':2.48 },
  'seedance-2.0-mini': { '480p':0.23, '720p':0.50 },
  'seedance-2.0-fast': { '480p':0.37, '720p':0.80 },
  'seedance-2.5': { '480p':0.67, '720p':1.51, '1080p':3.74, '4k':6.03 },
  // Checked 2026-12-08 on the same page. Volcengine sells Flash only at
  // 480p and 720p, so 1080p has no official reference and shows no badge.
  'seedance-2.5-flash': { '480p':0.44, '720p':0.99 },
  // Supplied by the user on 2026-12-18. Seedance 2.6 starts at 720p and
  // Flash has no 4K tier.
  'seedance-2.6': { '720p':1.51, '1080p':3.74, '4k':6.03 },
  'seedance-2.6-flash': { '720p':0.60, '1080p':1.22 },
});
// Seedance 2.5 4K official price (¥6.03/s) supplied by the user on 2026-12-03.
const seedanceCheckedAt = (model, quality) => ['seedance-2.6', 'seedance-2.6-flash'].includes(model) ? '2026-12-18' : model === 'seedance-2.5-flash' ? '2026-12-08' : model === 'seedance-2.5' && quality === '4k' ? '2026-12-03' : '2026-10-10';
const source = 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh';
// Alibaba Cloud's Beijing list prices in CNY, excluding limited-time offers.
// Checked 2026-10-27: https://help.aliyun.com/zh/model-studio/wan3-0-video
const wanReference = Object.freeze({
  unit:'second', prices:{ '480p':0.30, '720p':0.60, '1080p':1.20 },
  label:'Wan 3.0（北京）', source:'https://help.aliyun.com/zh/model-studio/wan3-0-video', checkedAt:'2026-10-27',
});
// Kling has no CNY API tariff for 4.0 yet; its USD list price ($0.157/s 720p,
// $0.235/s 1080p) is converted at 7.1 CNY/USD as agreed with the user on 2026-10-27.
const klingReference = Object.freeze({
  unit:'second', prices:{ '720p':1.11, '1080p':1.67 },
  label:'Kling 4.0 官方美元价（按 1 美元 ≈ 7.1 元折算）', source:'https://fal.ai/models/kling/v4/image-to-video', checkedAt:'2026-10-27',
});
// Sand AI lists MAGI 2 at $0.08/s and renders it only at 1080p; converted at
// 7.1 CNY/USD like Kling. 480p and 720p have no official reference. Checked 2026-12-08.
const magiReference = Object.freeze({
  unit:'second', prices:{ '1080p':0.57 },
  label:'MAGI 2 官方美元价（按 1 美元 ≈ 7.1 元折算）', source:'https://sand.ai/', checkedAt:'2026-12-08',
});
// Meta lists Muse Video 2 at $0.08/s and renders it only at 720p; converted at
// 7.1 CNY/USD like Kling. Checked 2026-12-17.
const museReference = Object.freeze({
  unit:'second', prices:{ '720p':0.57 },
  label:'Muse Video 2 官方美元价（按 1 美元 ≈ 7.1 元折算）', source:'https://dev.meta.ai/docs/pricing-rate-limits', checkedAt:'2026-12-17',
});
// Official reference prices supplied by the user on 2026-10-10 (Kling 4.5 on
// 2026-12-19). H3 cards use the supplied MiniMax-H3-Max reference for matching resolutions.
const suppliedPrices = Object.freeze({
  'kling-4.5': { unit:'second', prices:{ '480p':0.40, '1080p':1.50 }, label:'Kling 4.5' },
  'minimax-h3-15s': { unit:'second', prices:{ '480p':0.33, '768p':0.50 }, label:'MiniMax-H3-Max' },
  'gpt-image-2': { unit:'request', prices:{ '标准':0.35 }, label:'GPT-Image-2' },
  'gpt-image-2.5': { unit:'request', prices:{ '1k':0.29, '2k':0.29, '4k':0.29 }, label:'GPT-Image-2.5' },
  'midjourney': { unit:'request', prices:{ '标准':0.32 }, label:'Midjourney V9' },
});

// HappyWan 特价 (agreed 2026-12-15) and Kling 4.5 特价 (agreed 2026-12-19) are
// sold per request and compared over 45 seconds, whatever lengths their routes list.
const requestComparisonSeconds = Object.freeze({ 'happywan-value':45, 'kling-4.5-value':45 });
export function priceComparisonRow(modelId, row) {
  const seconds = requestComparisonSeconds[modelId];
  return seconds && row?.unit === 'request' ? { ...row, maxDuration:seconds } : row;
}

// A video sold per request is compared per second over the longest length the
// model currently offers, which is the best value a buyer can get from one request.
export function requestPricePerSecond(row) {
  const seconds = Number(row?.maxDuration);
  const yuan = row?.yuan;
  if (row?.unit !== 'request' || !Number.isFinite(seconds) || seconds <= 0 || typeof yuan !== 'number' || !Number.isFinite(yuan) || yuan < 0) return null;
  return yuan / seconds;
}

export function officialPriceDiscount(modelId, sourceRow) {
  const row = priceComparisonRow(modelId, sourceRow);
  const baseModel = { 'wan-3.0-value':'wan-3.0', 'happywan-value':'happywan', 'kling-4.5-value':'kling-4.5', 'muse-2.0-value':'muse-2.0', 'seedance-2.0-mini-value':'seedance-2.0-mini', 'seedance-2.0-fast-value':'seedance-2.0-fast', 'seedance-2.0-value':'seedance-2.0', 'seedance-2.5-value':'seedance-2.5', 'seedance-2.5-slow':'seedance-2.5', 'seedance-2.5-flash-value':'seedance-2.5-flash', 'magi-2-value':'magi-2', 'seedance-2.6-value':'seedance-2.6', 'seedance-2.6-flash-value':'seedance-2.6-flash' }[modelId] || modelId;
  const quality = String(row?.quality || '').toLowerCase();
  // HappyWan has no tariff of its own; it is compared with Wan 3.0's list price.
  const reference = baseModel === 'wan-3.0' || baseModel === 'happywan' ? wanReference : baseModel === 'kling-4.0' ? klingReference : baseModel === 'magi-2' ? magiReference : baseModel === 'muse-2.0' ? museReference : suppliedPrices[baseModel];
  const officialYuan = reference ? reference.prices[quality] : seedancePrices[baseModel]?.[quality];
  const unit = reference?.unit || 'second';
  const perSecond = unit === 'second' ? requestPricePerSecond(row) : null;
  const yuan = perSecond ?? row?.yuan;
  if ((perSecond === null && row?.unit !== unit) || typeof yuan !== 'number' || !Number.isFinite(yuan) || yuan < 0 || !officialYuan || yuan >= officialYuan) return null;
  // Round down so the badge never overstates savings, including near parity.
  const percent = Math.floor((1 - yuan / officialYuan) * 100 + 1e-9);
  if (percent < 1) return null;
  const perRequest = perSecond === null ? '' : `每次 ¥${row.yuan.toFixed(2)}，按最长 ${Number(row.maxDuration)} 秒折算约 ¥${perSecond.toFixed(2)}/秒。`;
  return {
    label:`${(100 - percent) / 10}折`,
    detail:(reference
      ? `比官方价格低${percent}%。按 ${reference.label} 官方参考价 ¥${officialYuan.toFixed(2)}/${unit === 'second' ? '秒' : '次'}计算。${reference.checkedAt ? `核对日期：${reference.checkedAt}。` : ''}`
      : `比官方价格低${percent}%。按官方 16:9、无参考视频的参考价 ¥${officialYuan.toFixed(2)}/秒计算；实际费用随画幅和参考视频变化。核对日期：${seedanceCheckedAt(baseModel, quality)}。`) + perRequest,
    source:reference ? reference.source || null : source,
  };
}
