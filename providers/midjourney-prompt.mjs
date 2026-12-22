// Midjourney 提示词组装，Duomi 与 TTAPI 线路共用，保证两条线路出图参数一致。

// 提交前从用户提示词里去掉三类参数（连同其后的值，直到下一个参数为止）：
// --sref / --sw：风格参考与强度，取出后和表单里的设置合并，由系统追加；
// --v / --version：版本由所选模型决定，由系统追加，避免与用户手写版本冲突。
// 兼容输入法把 -- 变成破折号。
const UNSUPPORTED_MIDJOURNEY_PARAMS = /(^|\s)(?:--|[—–])(?:sref|sw|v|version)(?=\s|$)(?:\s+(?!(?:--|[—–])[a-z])\S+)*/gi;
// --hd 决定价格，只能由清晰度选项开启；速度参数由线路决定。这些参数不带值，只去掉自身。
const OPTION_ONLY_MIDJOURNEY_PARAMS = /(^|\s)(?:--|[—–])(?:hd|fast|relax|turbo)(?=\s|$)/gi;
export function stripUnsupportedMidjourneyParams(prompt) {
  return String(prompt || '').replace(UNSUPPORTED_MIDJOURNEY_PARAMS, '$1').replace(OPTION_ONLY_MIDJOURNEY_PARAMS, '$1');
}

const STYLE_REFERENCE_PARAM = /(?:^|\s)(?:--|[—–])sref(?=\s|$)((?:\s+(?!(?:--|[—–])[a-z])\S+)*)/gi;
const STYLE_WEIGHT_PARAM = /(?:^|\s)(?:--|[—–])sw\s+(\d{1,4})(?=\s|$)/i;
const STYLE_VALUE = /^(?:https?:\/\/\S+|\d{1,20}(?:::\d+(?:\.\d+)?)?|random)$/i;

/** Style codes and image links written into the description with --sref. */
function promptStyleValues(prompt) {
  return [...String(prompt || '').matchAll(STYLE_REFERENCE_PARAM)].flatMap(match => match[1].split(/\s+/))
    .map(value => value.replace(/[,，。;；]+$/, '')).filter(value => STYLE_VALUE.test(value));
}

/** Whether the job asks for a style reference: an image, a code, or --sref in the description. */
export function hasStyleReference(task) {
  const options = task?.midjourneyOptions || {};
  return Number(options.styleReferenceCount) > 0 || Boolean(options.styleCodes) || promptStyleValues(task?.prompt).length > 0;
}

// Style images are the last styleReferenceCount references of the job.
function styleReferenceFlags(task, styleRefs) {
  const options = task.midjourneyOptions || {};
  const values = [...new Set([...styleRefs, ...String(options.styleCodes || '').split(/\s+/).filter(Boolean), ...promptStyleValues(task.prompt)])];
  if (!values.length) return [];
  const weight = Number(options.styleWeight ?? 100) !== 100 ? options.styleWeight : String(task.prompt || '').match(STYLE_WEIGHT_PARAM)?.[1];
  return [`--sref ${values.join(' ')}`, ...(weight !== undefined && Number(weight) <= 1000 ? [`--sw ${Number(weight)}`] : [])];
}

/** Reference links first, then the description, then the option flags.
 * Channels that cannot take a style reference draw the picture without it. */
export function midjourneyPrompt(task, allRefs, { styleReferences = false } = {}) {
  const options = task.midjourneyOptions || {};
  const styleStart = allRefs.length - Math.min(allRefs.length, Number(options.styleReferenceCount) || 0);
  const refs = allRefs.slice(0, styleStart);
  // The editor stores image mentions as Image1/Image2 tokens. MJ expects the
  // staged image URLs at the beginning of the prompt instead.
  const prompt = stripUnsupportedMidjourneyParams(String(task.prompt || '').replace(/\bImage\s*\d+\b/gi, ' ')).replace(/\s+/g, ' ').trim();
  const flags = [];
  if (options.aspectRatio) flags.push(`--ar ${options.aspectRatio}`);
  if (options.chaos !== undefined && options.chaos !== '') flags.push(`--c ${options.chaos}`);
  if (options.quality !== undefined && options.quality !== '') flags.push(`--q ${options.quality}`);
  if (options.stylize !== undefined && options.stylize !== '') flags.push(`--s ${options.stylize}`);
  if (options.weird !== undefined && options.weird !== '') flags.push(`--w ${options.weird}`);
  if (options.seed !== undefined && options.seed !== '') flags.push(`--seed ${options.seed}`);
  if (options.negativePrompt) flags.push(`--no ${String(options.negativePrompt).trim()}`);
  if (refs.length && options.imageWeight !== undefined && options.imageWeight !== '') flags.push(`--iw ${options.imageWeight}`);
  if (styleReferences) flags.push(...styleReferenceFlags(task, allRefs.slice(styleStart)));
  if (options.version) flags.push(`--v ${options.version}`);
  if (options.tile) flags.push('--tile');
  if (options.raw) flags.push('--raw');
  if (options.draft) flags.push('--draft');
  if (options.resolution === '2k') flags.push('--hd');
  return [...refs.slice(0, 7), prompt, flags.join(' ')].filter(Boolean).join(' ').trim();
}
