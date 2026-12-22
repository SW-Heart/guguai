// Midjourney 提示词组装，Duomi 与 TTAPI 线路共用，保证两条线路出图参数一致。

// 提交前从用户提示词里去掉两类参数（连同其后的值，直到下一个参数为止）：
// --sref：当前 Midjourney 线路收到风格参考会一直排队直到超时；
// --v / --version：模型固定为 V9，版本由系统追加，避免与用户手写版本冲突。
// 兼容输入法把 -- 变成破折号。
const UNSUPPORTED_MIDJOURNEY_PARAMS = /(^|\s)(?:--|[—–])(?:sref|v|version)(?=\s|$)(?:\s+(?!(?:--|[—–])[a-z])\S+)*/gi;
// --hd 决定价格，只能由清晰度选项开启；速度参数由线路决定。这些参数不带值，只去掉自身。
const OPTION_ONLY_MIDJOURNEY_PARAMS = /(^|\s)(?:--|[—–])(?:hd|fast|relax|turbo)(?=\s|$)/gi;
export function stripUnsupportedMidjourneyParams(prompt) {
  return String(prompt || '').replace(UNSUPPORTED_MIDJOURNEY_PARAMS, '$1').replace(OPTION_ONLY_MIDJOURNEY_PARAMS, '$1');
}

/** Reference links first, then the description, then the option flags. */
export function midjourneyPrompt(task, refs) {
  const options = task.midjourneyOptions || {};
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
  if (options.version) flags.push(`--v ${options.version}`);
  if (options.tile) flags.push('--tile');
  if (options.raw) flags.push('--raw');
  if (options.draft) flags.push('--draft');
  if (options.resolution === '2k') flags.push('--hd');
  return [...refs.slice(0, 7), prompt, flags.join(' ')].filter(Boolean).join(' ').trim();
}
