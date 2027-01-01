// What each Midjourney option does, in the words shown beside it. The creation
// panel and the canvas share them, so the two never explain an option differently.
export const MIDJOURNEY_REFERENCE_HINTS = Object.freeze({
  reference:'参考这张图重新画一张，人物的长相、衣服和动作都可能改变。想保留原来的人物，请选「改图」',
  edit:'保留图中的人物，按描述更换衣服、动作或场景，最多 2 张。不想改的地方请写进描述，脸部细节可能略有变化',
});
export const MIDJOURNEY_STYLE_IMAGE_HINT = '只借用图片的色彩、笔触和氛围，不会照搬里面的人物。手机截图请先裁掉边框和文字';
export const MIDJOURNEY_OPTION_HINTS = Object.freeze({
  styleCodes:'填入 Midjourney 风格编号，直接套用那种画风',
  styleWeight:'越大越接近参考的画风；颜色染到人物身上时可调低',
  resolution:'高清 2K 画面更大、更清楚，价格更高',
  quality:'越大细节越丰富，等待时间可能更长',
  seed:'描述和设置不变时，填同一个数字，出图会更接近；不填则每次随机',
  imageWeight:'越大越像参考图，但不能保证人物不变',
  profileCodes:'填入你在 Midjourney 的个人风格编号，按你的审美出图',
  exp:'越大细节和动感越强，太大可能偏离描述',
  negativePrompt:'写下不想在画面里看到的东西',
  raw:'减少自动美化，更贴近你的描述',
  tile:'生成可以无限拼接的图案，适合布料和壁纸',
  draft:'一次出 24 张小图，适合快速挑构图，仅限标准 1K',
  stylize:'越大越有艺术感，也越可能偏离描述',
  chaos:'越大，同一组图片之间的差别越大',
  weird:'越大，画面越奇特、越出人意料',
});
const PERSON = '(?:人物|人像|角色|模特|主角|人脸|脸|五官|长相|面部|神态|表情|动作|姿势)';
const KEPT = new RegExp(`(?:保持|保留|维持|不要?改变?|别改|不要?动)[^，,。；;！!\\n]{0,14}${PERSON}|${PERSON}[^，,。；;！!\\n]{0,10}(?:不变|不动|不改|不要变|不要改|不要动|别变|别改|别动|保持一致)`);
/** Whether the description asks to leave the person in the picture as they are. */
export const asksToKeepPerson = prompt => KEPT.test(String(prompt || ''));
