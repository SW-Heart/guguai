// What each channel's Kling 4.5 model takes, from the channel's own document.
// Channels sell the same model under different names and with different fields,
// so the upstream model ID decides how a request is written.
const CHANNELS = Object.freeze([
  // 0–9 reference images in `images`, named @图片1… in the description; or a
  // first and a last frame in their own fields, never both. References are off:
  // on 2026-12-31 every such video opened with a collage of the pictures. To
  // offer them again, allow them here and add the REFERENCE mode to Kling 4.5.
  { adapterType: 'wj-video', upstreamModel: /^kling-v4\.5-m9-/, frames: true, references: false,
    frameFields: ['image_url', 'last_image_url'], numberedMentions: true, promptMaxLength: 22000,
    referenceImage: Object.freeze({ mimeTypes: ['image/jpeg', 'image/png'], minEdge: 300, maxAspect: 2.5 }) },
  // J2 names its frames as M9 does and refuses J's first_frame / last_frame.
  { adapterType: 'wj-video', upstreamModel: /^kling-v4\.5-j2-/, frames: true, references: false,
    frameFields: ['image_url', 'last_image_url'], promptMaxLength: 10000 },
  { adapterType: 'wj-video', upstreamModel: /^kling-v4\.5-j-/, frames: true, references: false },
  // `images` are the first and last frame; there is no kling_mode to set.
  { adapterType: 'diw-video', upstreamModel: /^jd-kling-4\.5/, frames: true, references: false, klingMode: false },
  // `images` are frames unless kling_mode says "reference".
  { adapterType: 'diw-video', upstreamModel: /^mo-kling-4\.5/, frames: true, references: true, klingMode: true },
  // Refuses frames although the channel's API can take them.
  { adapterType: 'yk-video', upstreamModel: /^yk-kling45-dp(?:-|$)/, frames: false, references: true },
]);

export function kling45Channel(adapterType, upstreamModel) {
  return CHANNELS.find(item => item.adapterType === adapterType && item.upstreamModel.test(String(upstreamModel || ''))) || null;
}

/** Writes "Image1" or "图片1" as "@图片1" for the images that are really sent. */
export function numberedImageMentions(prompt, imageCount) {
  return String(prompt || '').replace(/(?<![A-Za-z0-9])@?(?:Image|图片)(\d+)(?!\d)/g,
    (token, number) => Number(number) >= 1 && Number(number) <= imageCount ? `@图片${Number(number)}` : token);
}
