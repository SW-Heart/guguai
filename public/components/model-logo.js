const files = Object.freeze({
  'suno-v6.1': 'suno', 'suno-v6.1-wild': 'suno',
  'wan-3.0': 'qwen-color', 'wan-3.0-value': 'qwen-color', 'happywan': 'qwen-color', 'happywan-value': 'qwen-color',
  'kling-4.0': 'kling-color', 'kling-4.5': 'kling-color', 'kling-4.5-value': 'kling-color',
  'muse-2.0': 'meta-color', 'muse-2.0-value': 'meta-color',
  'seedance-2.6': 'bytedance-color', 'seedance-2.6-value': 'bytedance-color', 'seedance-2.6-flash': 'bytedance-color', 'seedance-2.6-flash-value': 'bytedance-color',
  'magi-2': 'sandai', 'magi-2-value': 'sandai',
  'seedream-5.0': 'bytedance-color', 'seedream-5.5': 'bytedance-color',
  'nano-banana-2.1': 'gemini-color', 'nano-banana-3': 'gemini-color',
  'gpt-image-2': 'openai', 'gpt-image-2.5': 'openai', 'gpt-image-2.6': 'openai', midjourney: 'midjourney', 'midjourney-v8.2': 'midjourney', 'midjourney-niji-8': 'midjourney', 'midjourney-4k': 'midjourney', grok: 'grok',
  'minimax-h3-15s': 'minimax-color', 'minimax-h3': 'minimax-color',
  veo: 'gemini-color', oai: 'gemini-color', 'veo-31': 'gemini-color',
  'seedance-2.0-value': 'bytedance-color', 'seedance-2.5-value': 'bytedance-color',
  'seedance-2.0-fast-value': 'bytedance-color',
  'seedance-2.0-mini-value': 'bytedance-color',
  'seedance-2.0-mini': 'bytedance-color',
  'seedance-2.0': 'bytedance-color', 'seedance-2.5': 'bytedance-color', 'seedance-2.5-slow': 'bytedance-color', 'seedance-2.5-flash': 'bytedance-color', 'seedance-2.5-flash-value': 'bytedance-color', 'seedance-2.0-fast': 'bytedance-color',
});
const iconKeys = Object.freeze({ suno: 'suno', wan: 'qwen-color', kling: 'kling-color', meta: 'meta-color', openai: 'openai', midjourney: 'midjourney', grok: 'grok', minimax: 'minimax-color', google: 'gemini-color', gemini: 'gemini-color', bytedance: 'bytedance-color', sandai: 'sandai' });
const url = file => `/icons/models/${file}.svg?v=1`;
export const modelLogoUrls = Object.freeze(Object.fromEntries(Object.entries(files).map(([id, file]) => [id, url(file)])));
export function modelLogoUrl(modelId, iconKey = '') {
  const file = files[modelId] || iconKeys[String(iconKey).toLowerCase()];
  return file ? url(file) : '';
}
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function modelLogoMarkup(src, { className = '', lazy = false, generation = false } = {}) {
  if (!Object.values(modelLogoUrls).includes(src)) return '';
  const dark = src.replace('.svg?', '-dark.svg?');
  const attributes = `${lazy ? ' loading="lazy"' : ''}${generation ? ' data-gen-model-icon' : ''}`;
  // CSS selects the variant, including logos mounted after a theme change.
  return `<span class="model-logo ${escape(className)}" aria-hidden="true"><img class="model-logo-day" src="${src}" alt="" decoding="async"${attributes}><img class="model-logo-night" src="${dark}" alt="" decoding="async"${attributes}></span>`;
}
