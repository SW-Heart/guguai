// Titles and descriptions of the public pages, shared by the browser and the
// server so search engines and visitors see the same words.
export const SITE_NAME = 'GuGu AI 开放平台';
export const fullTitle = title => title ? `${title} · ${SITE_NAME}` : SITE_NAME;

export const PAGE_META = Object.freeze({
  '/':{ title:'图片、视频与音乐模型 API', description:'一个兼容 OpenAI 的接口，调用 Seedance、可灵 Kling、Midjourney、GPT Image、Nano Banana、Suno 等图片、视频与音乐模型。按量计费，1 元起充，生成失败自动退回积分。' },
  '/models':{ title:'模型广场：图片、视频、音乐模型 API 价格', description:'查看全部图片、视频与音乐模型的 API 价格、清晰度、时长和参考素材数量，统一接口调用，附 Python、Node.js、cURL 示例。' },
  '/docs':{ title:'API 接口文档', description:'GuGu AI 开放平台接口文档：用 OpenAI SDK 换一个接口地址，就能生成图片、视频和音乐。包含快速开始、各模型参数、价格、错误码和代码示例。' },
  '/docs/models':{ title:'全部模型 API 文档与价格', description:'按类型和能力查找图片、视频与音乐模型，查看每个模型的参数、价格和调用示例。' },
});
