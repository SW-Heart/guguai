import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase, closeDatabase, resetForTests } from '../lib/db.mjs';
import { ensureDefaultModelRoutes, createModelRouteCredential, createModelRoute, checkModelRoutes, selectModelRoute, publicModelPrices, modelRouteQualities } from '../lib/model-routes.mjs';
import { modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest } from '../lib/model-controls.mjs';
import { isValueVideoTask } from '../services/generation-retry.mjs';
import { modelLogoUrl } from '../public/components/model-logo.js';
import { createRoutedProvider } from '../providers/routed.mjs';
import { createReferenceImageFitter } from '../services/reference-image-fit.mjs';
import { kling45Channel, numberedImageMentions } from '../lib/kling-45-channels.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

async function withKlingRoutes(run) {
  resetForTests();
  openDatabase({ file: ':memory:' });
  const originalSecret = process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
  process.env.MODEL_ROUTE_CREDENTIAL_SECRET = 'kling-45-test-secret';
  try {
    ensureDefaultModelRoutes();
    await run();
  } finally {
    closeDatabase({ checkpoint: false });
    resetForTests();
    if (originalSecret === undefined) delete process.env.MODEL_ROUTE_CREDENTIAL_SECRET;
    else process.env.MODEL_ROUTE_CREDENTIAL_SECRET = originalSecret;
  }
}

async function addRoutes(modelId, label, adapterType, provider, upstream = quality => `${modelId}-${provider}-${quality}`) {
  const credential = createModelRouteCredential({ channelName: provider.toUpperCase(), label, provider, adapterType, baseUrl: `https://${provider}.example.com`, apiKey: `kling-45-${provider}-key` });
  const routes = ['480p', '1080p'].map(quality => createModelRoute({ logicalModelId: modelId, quality, credentialId: credential.id, upstreamModelId: upstream(quality), durations: [5, 10, 15], priority: 1, costYuan: 0.1, salePriceYuan: 0.2 }));
  await checkModelRoutes({ routeIds: routes.map(route => route.id), fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: routes.map(route => ({ id: route.upstreamModelId })) }) }) });
  return routes;
}

test('Kling 4.5 offers text, first frame and first and last frame at 480p and 1080p', () => withKlingRoutes(async () => {
  const modelId = 'kling-4.5';
  assert.deepEqual(modelRouteQualities(modelId), ['480p', '1080p']);
  assert.ok(modelControl(modelId).enabled);
  assert.ok(!publicVideoCapabilitiesWithControls().models.some(model => model.id === modelId));
  const routes = await addRoutes(modelId, 'Kling 4.5', 'wj-video', 'wj', quality => `kling-v4.5-m9-${quality}`);
  const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
  assert.equal(model.label, 'Kling 4.5');
  assert.equal(model.iconKey, 'kling');
  assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'FIRST&LAST']);
  for (const mode of model.modes) assert.deepEqual(mode.qualityOptions, ['480p', '1080p']);
  const frames = model.modes.find(mode => mode.generationType === 'FIRST&LAST');
  assert.equal(frames.maxImages, 2);
  assert.deepEqual(frames.referenceLimits, { image: 2, video: 0, audio: 0, total: 2 });
  for (const [index, quality] of ['480p', '1080p'].entries()) {
    assert.equal(validateControlledVideoRequest({ modelId, quality, duration: 10 }).provider, 'route');
    assert.equal(validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality, duration: 10 }, 1).provider, 'route');
    assert.equal(validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality, duration: 10 }, 2).provider, 'route');
    assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 2 } }).id, routes[index].id);
    assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 3 } }), null);
    assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'REFERENCE', referenceCounts: { image: 2 } }), null);
    assert.equal(publicModelPrices().find(price => price.modelId === modelId && price.quality === quality).label, 'Kling 4.5');
  }
  assert.ok(!publicModelPrices().some(price => price.modelId === modelId && price.quality === '720p'));
  assert.throws(() => validateControlledVideoRequest({ modelId, quality: '720p', duration: 10 }));
  assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality: '1080p', duration: 10 }, 3), /1～2 张图片/);
  assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality: '1080p', duration: 10 }, 2), /不支持参考元素模式/);
}));

test('Kling 4.5 frames go only to channels that take first and last frames', () => withKlingRoutes(async () => {
  const [cntcn] = await addRoutes('kling-4.5', 'Kling 4.5', 'cntcn-video', 'cntcn');
  assert.equal(selectModelRoute({ logicalModelId: 'kling-4.5', quality: '480p', duration: 10, aspectRatio: '16:9', referenceCounts: {} }).id, cntcn.id);
  assert.equal(selectModelRoute({ logicalModelId: 'kling-4.5', quality: '480p', duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 1 } }), null);
  const [yk] = await addRoutes('kling-4.5', 'Kling 4.5', 'yk-video', 'yk');
  assert.equal(selectModelRoute({ logicalModelId: 'kling-4.5', quality: '480p', duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 1 } }).id, yk.id);
}));

test('Kling 4.5 reference images never reach a model that would use them as frames', () => withKlingRoutes(async () => {
  const pick = generationType => selectModelRoute({ logicalModelId: 'kling-4.5', quality: '480p', duration: 10, aspectRatio: '16:9', generationType, referenceCounts: { image: 2 } })?.upstreamModelId ?? null;
  await addRoutes('kling-4.5', 'Kling 4.5', 'diw-video', 'unmau', () => 'jd-kling-4.5按次');
  assert.deepEqual([pick('REFERENCE'), pick('FIRST&LAST')], [null, 'jd-kling-4.5按次']);
  await addRoutes('kling-4.5', 'Kling 4.5', 'yk-video', 'yk', () => 'yk-kling45-dp-sec');
  assert.equal(pick('REFERENCE'), 'yk-kling45-dp-sec');
}));

test('Kling 4.5 special offer takes text, a first frame, or a first and a last frame', () => withKlingRoutes(async () => {
  const modelId = 'kling-4.5-value';
  const routes = await addRoutes(modelId, 'Kling 4.5 特价', 'diw-video', 'unmau', () => 'jd-kling-4.5按次');
  const model = publicVideoCapabilitiesWithControls().models.find(item => item.id === modelId);
  assert.equal(model.label, 'Kling 4.5 特价');
  assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'FIRST&LAST']);
  assert.deepEqual(model.modes[1].referenceLimits, { image: 2, video: 0, audio: 0, total: 2 });
  for (const [index, quality] of ['480p', '1080p'].entries()) {
    assert.equal(validateControlledVideoRequest({ modelId, generationType: 'FIRST&LAST', quality, duration: 10 }, 2).provider, 'route');
    assert.equal(selectModelRoute({ logicalModelId: modelId, quality, duration: 10, aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceCounts: { image: 2 } }).id, routes[index].id);
  }
  assert.throws(() => validateControlledVideoRequest({ modelId, generationType: 'REFERENCE', quality: '1080p', duration: 10 }, 2), /不支持参考元素模式/);
}));

test("Kling 4.5 first and last frames go out in each channel's own fields", () => {
  const fn = () => {};
  const provider = createRoutedProvider({ fetchJson: fn, sleep: fn, routeCredential: () => 'key', videoPollRemainingMs: fn, videoPollRequestSignal: fn, videoPollTimeoutError: fn, videoPollStartedAt: fn, videoMaxPollDurationMs: 1000, notifyVideoProgress: fn, upstreamRequestErrorDetail: fn, isDefinitiveSubmitRejection: fn, errorMessage: fn });
  const [first, last] = ['https://cdn.test/first.png', 'https://cdn.test/last.png'];
  const task = { videoModelId: 'kling-4.5', model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: 10, quality: '1080p', aspectRatio: '16:9', generationType: 'FIRST&LAST', referenceLimits: { image: 2, video: 0, audio: 0 } };
  const refs = images => ({ images, videos: [], audios: [] });
  assert.deepEqual(provider.payload({ ...task, routeAdapter: 'diw-video' }, refs([first, last])), { model: 'kling-v4.5', prompt: '镜头缓慢推进', duration: 10, aspect_ratio: '16:9', resolution: '1080p', kling_mode: 'frames', images: [first, last] });
  assert.deepEqual(provider.payload({ ...task, routeAdapter: 'diw-video' }, refs([first])).images, [first]);
  assert.deepEqual(provider.payload({ ...task, routeAdapter: 'wj-video' }, refs([first, last])), { model: 'kling-v4.5', prompt: '镜头缓慢推进', seconds: 10, aspect_ratio: '16:9', first_frame: first, last_frame: last });
  assert.ok(!('last_frame' in provider.payload({ ...task, routeAdapter: 'wj-video' }, refs([first]))));
  const yk = provider.payload({ ...task, routeAdapter: 'yk-video' }, refs([first, last]));
  assert.equal(yk.generation_mode, 'first_last_frame');
  assert.deepEqual(yk.media, [{ type: 'image', label: '图片1', url: first }, { type: 'image', label: '图片2', url: last }]);
  assert.equal(provider.payload({ ...task, routeAdapter: 'yk-video' }, refs([first])).generation_mode, 'first_frame');
  assert.throws(() => provider.payload({ ...task, routeAdapter: 'cntcn-video' }, refs([first])), /不支持首帧或首尾帧/);
  assert.throws(() => provider.payload({ ...task, routeAdapter: 'diw-video' }, refs([])), /请添加首帧图片/);
  // WJ M9, and the two DIW models, as their documents describe them.
  const m9 = { ...task, model: 'kling-v4.5-m9-1080p', routeAdapter: 'wj-video' };
  const base = { model: 'kling-v4.5-m9-1080p', prompt: '镜头缓慢推进', seconds: 10, aspect_ratio: '16:9' };
  assert.deepEqual(provider.payload(m9, refs([first, last])), { ...base, image_url: first, last_image_url: last });
  assert.deepEqual(provider.payload(m9, refs([first])), { ...base, image_url: first });
  // WJ J2 takes the same frame fields as M9; J keeps first_frame / last_frame.
  const j2 = { ...m9, model: 'kling-v4.5-j2-1080p' };
  assert.deepEqual(provider.payload(j2, refs([first, last])), { ...base, model: j2.model, image_url: first, last_image_url: last });
  assert.deepEqual(provider.payload(j2, refs([first])), { ...base, model: j2.model, image_url: first });
  const j = { ...m9, model: 'kling-v4.5-j-1080p' };
  assert.deepEqual(provider.payload(j, refs([first, last])), { ...base, model: j.model, first_frame: first, last_frame: last });
  const reference = { generationType: 'REFERENCE', referenceLimits: { image: 9, video: 0, audio: 0 } };
  assert.deepEqual(provider.payload({ ...m9, ...reference, prompt: 'Image1 走向 Image2' }, refs([first, last])), { ...base, prompt: '@图片1 走向 @图片2', images: [first, last] });
  const jd = provider.payload({ ...task, model: 'jd-kling-4.5按次', routeAdapter: 'diw-video' }, refs([first, last]));
  assert.deepEqual(jd, { model: 'jd-kling-4.5按次', prompt: '镜头缓慢推进', duration: 10, aspect_ratio: '16:9', resolution: '1080p', images: [first, last] });
  const mo = { ...task, model: 'mo-kling-4.5-preview', quality: '480p', routeAdapter: 'diw-video' };
  assert.equal(provider.payload(mo, refs([first, last])).kling_mode, 'frames');
  assert.equal(provider.payload({ ...mo, ...reference }, refs([first, last])).kling_mode, 'reference');
  const text = provider.payload({ ...task, generationType: 'TEXT', routeAdapter: 'diw-video' }, refs([]));
  assert.ok(!('kling_mode' in text) && !('images' in text));
});

test('Kling 4.5 and its special offer are routed in the clients, listed in admin and share the Kling logo', () => {
  assert.ok(isValueVideoTask({ videoModelId: 'kling-4.5-value' }));
  assert.ok(!isValueVideoTask({ videoModelId: 'kling-4.5' }));
  const read = path => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const admin = read('guguadmin.js');
  assert.match(admin, /'kling-4\.5': 'Kling 4\.5'/);
  assert.match(admin, /'kling-4\.5-value': 'Kling 4\.5 特价'/);
  assert.match(admin, /const families = \[[^\]]*'kling-4\.0', 'kling-4\.5', 'kling-4\.5-value'/);
  assert.match(admin, /'kling-4\.5': \['480p', '1080p'\], 'kling-4\.5-value': \['480p', '1080p'\]/);
  for (const path of ['app.js', 'drama-studio.js']) assert.match(read(path), /'kling-4\.5','kling-4\.5-value'/);
  assert.match(admin, /\['kling-4\.5', 'kling-4\.5-value'\]\.includes\(selectedModelId\) \? \(kind === 'image' \? 2 : 0\)/);
  assert.match(read('state/official-model-prices.js'), /'kling-4\.5-value':'kling-4\.5'/);
  assert.equal(modelLogoUrl('kling-4.5'), modelLogoUrl('kling-4.0'));
  assert.equal(modelLogoUrl('kling-4.5-value'), modelLogoUrl('kling-4.0'));
});

test('image mentions are numbered only for images that are sent', () => {
  assert.equal(numberedImageMentions('Image1看向@Image2，图片2 旁是 @图片1，Image10 和 MyImage1 不变', 2), '@图片1看向@图片2，@图片2 旁是 @图片1，Image10 和 MyImage1 不变');
});

test('pictures WJ M9 would refuse are converted, padded and enlarged; good ones are left alone', { skip: !ffmpegPath }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kling-m9-'));
  try {
    const rules = kling45Channel('wj-video', 'kling-v4.5-m9-480p').referenceImage;
    const fitter = createReferenceImageFitter();
    const fit = async (name, size, mimeType) => {
      const file = path.join(dir, name);
      execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=red:s=${size}`, '-frames:v', '1', '-y', file]);
      const fitted = await fitter.fitToRules(file, mimeType, rules, dir);
      if (!fitted.resized) return 'same';
      assert.equal(fitted.mimeType, 'image/jpeg');
      const again = await fitter.fitToRules(fitted.file, fitted.mimeType, rules, dir);
      assert.equal(again.resized, false, `${name} still breaks the rules`);
      return 'changed';
    };
    assert.equal(await fit('good.png', '640x360', 'image/png'), 'same');
    assert.equal(await fit('photo.webp', '640x360', 'image/webp'), 'changed');
    assert.equal(await fit('tiny.png', '120x90', 'image/png'), 'changed');
    assert.equal(await fit('wide.png', '1500x200', 'image/png'), 'changed');
    assert.equal(await fit('tall.png', '101x997', 'image/png'), 'changed');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
