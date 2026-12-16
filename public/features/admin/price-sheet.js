// 把客户端当前展示的价格整理成可直接发给用户的纯文本。
// 只写人民币，不出现积分；不含配音模型；微信不渲染表格，所以每个模型一行标题、一行价格。

// HappyWan 特价按次计费，客户端价格卡片固定按 45 秒折算每秒价，这里保持一致。
const requestComparisonSeconds = Object.freeze({ 'happywan-value': 45 });

const yuan = value => `¥${Number(Number(value).toFixed(4))}`;

function sectionOf(item) {
  if (item.kind === 'audio') return item.unit === 'song' ? 'audio' : null;
  if (item.unit === 'request' && !item.maxDuration) return 'image';
  return 'video';
}

function unitText(item, section) {
  if (item.unit === 'second') return '/秒';
  if (item.unit === 'song') return '/首';
  if (item.unit === 'ten_thousand_characters') return '/万字符';
  if (item.unit === 'voice') return '/个音色';
  return section === 'image' ? '/张' : '/次';
}

// 相邻档位价格相同就合并成“1K / 2K / 4K ¥0.1/张”，减少重复。
function priceLine(entries, section) {
  const merged = [];
  for (const item of entries) {
    const last = merged.at(-1);
    if (last && last.yuan === item.yuan && last.unit === item.unit) last.qualities.push(item.quality);
    else merged.push({ ...item, qualities: [item.quality] });
  }
  return merged.map(item => {
    const seconds = item.unit === 'request' ? requestComparisonSeconds[item.modelId] : 0;
    const perSecond = seconds ? `（约 ${yuan(Number((item.yuan / seconds).toFixed(2)))}/秒）` : '';
    return `${item.qualities.join(' / ')} ${yuan(item.yuan)}${unitText(item, section)}${perSecond}`;
  }).join(' · ');
}

const qualityText = quality => /^\d+(\.\d+)?k$/.test(quality) ? quality.toUpperCase() : quality;

// 特价紧跟在同名原版后面，方便用户比价；没有原版的特价保持原位置。
const baseLabel = label => String(label || '').replace(/\s*特价$/, '');
function groupSpecials(models) {
  const order = [];
  for (const entries of models.values()) {
    const base = baseLabel(entries[0].label);
    const index = order.findLastIndex(group => baseLabel(group[0].label) === base);
    if (index >= 0) order.splice(index + 1, 0, entries);
    else order.push(entries);
  }
  return order;
}

const singleQuality = entries => entries.length === 1 && ['标准', '单曲'].includes(entries[0].quality);

function modelTitle(entries, section) {
  const first = entries[0];
  if (section === 'video' && first.unit === 'request' && first.maxDuration) return `${first.label}（按次，最长 ${first.maxDuration} 秒）`;
  return first.label;
}

const timeText = value => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};

export function formatPriceSheet(data, { now = Date.now() } = {}) {
  const sections = { video: new Map(), image: new Map(), audio: new Map() };
  for (const item of data?.items || []) {
    if (item.available === false || item.enabled === false || !Number.isFinite(Number(item.yuan))) continue;
    const section = sections[sectionOf(item)];
    if (!section) continue;
    // Midjourney 一次出四张、按次收费，对外按每张报价。
    const perImage = Number(item.imagesPerRequest) > 1 ? Number(item.imagesPerRequest) : 1;
    section.set(item.modelId, [...(section.get(item.modelId) || []), { ...item, quality: qualityText(item.quality), yuan: Number((Number(item.yuan) / perImage).toFixed(4)) }]);
  }
  const titles = { video: '视频', image: '图片', audio: '音乐' };
  const blocks = Object.entries(sections).filter(([, models]) => models.size).map(([key, models]) => [
    `—— ${titles[key]} ——`,
    ...groupSpecials(models).flatMap(entries => singleQuality(entries)
      ? [`${modelTitle(entries, key)} ${priceLine(entries, key).replace(/^\S+ /, '')}`]
      : [modelTitle(entries, key), priceLine(entries, key)]),
  ].join('\n'));
  const modelCount = Object.values(sections).reduce((sum, models) => sum + models.size, 0);
  const text = [`GuGu AI 模型价格（${timeText(now)} 更新）`, ...blocks].join('\n\n');
  return { text, modelCount };
}
