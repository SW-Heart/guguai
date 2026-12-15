import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoPayload, publicVideoCapabilities, validateVideoRequest, VIDEO_MODEL_IDS } from '../lib/video-capabilities.mjs';

test('Seedance image reference limits support 9 images for 2.0 and 30 for 2.5', () => {
  for (const [modelId, duration, count] of [[VIDEO_MODEL_IDS.SEEDANCE_2,15,9], [VIDEO_MODEL_IDS.SEEDANCE_25,30,30]]) {
    const model = publicVideoCapabilities().models.find(item => item.id === modelId);
    const mode = model.modes.find(item => item.generationType === 'REFERENCE');
    assert.equal(mode.referenceLimits.image, count);
    const request = validateVideoRequest({modelId,generationType:'REFERENCE',duration,quality:'720p',aspectRatio:'16:9'}, count);
    assert.equal(request.referenceLimits.image, count);
  }
});

test('video catalog exposes Minimax H3 as available in launch order', () => {
  const capabilities = publicVideoCapabilities();
  const models = capabilities.models;
  assert.deepEqual(models.map(model => model.label), [
    'Wan 3.0', 'Wan 3.0 特价', 'HappyWan', 'HappyWan 特价', 'Kling 4.0', 'Seedance 2.0', 'Seedance 2.0 Mini', 'Seedance 2.5', 'Seedance 2.5 慢速', 'Seedance 2.5 Flash', 'MAGI 2', 'Seedance 2.0 Mini 特价', 'Seedance 2.0 特价', 'Seedance 2.0 Fast', 'Seedance 2.0 Fast 特价', 'Seedance 2.5 特价', 'Seedance 2.5 Flash 特价', 'MAGI 2 特价', 'Minimax H3', 'Omni Flash', 'Veo 3.1', 'Grok 1.5', 'Veo 3.1 Fast',
  ]);
  const minimaxH315s = models.find(model => model.id === VIDEO_MODEL_IDS.MINIMAX_H3_15S);
  assert.equal(minimaxH315s?.availability, 'available');
  assert.equal(minimaxH315s?.description, '支持最多 9 张参考图片 + 3 段参考音频，1～15 秒视频生成');
  assert.equal(minimaxH315s?.modes.find(mode => mode.generationType === 'TEXT')?.pricing, null, '价格由后台调用线路决定');
  assert.deepEqual(minimaxH315s?.modes.find(mode => mode.generationType === 'REFERENCE')?.referenceLimits, { image: 9, video: 0, audio: 3, total: 12 });
  assert.ok(capabilities.routing.length > 0);
  assert.equal(Object.hasOwn(capabilities.routing[0], 'model'), false);
  assert.doesNotMatch(JSON.stringify(capabilities.routing), /grok-imagine|workflow|veo-fast|firefly-veo|autodl/i);
  const request = validateVideoRequest({ modelId: VIDEO_MODEL_IDS.MINIMAX_H3_15S, generationType: 'TEXT', aspectRatio: '16:9', duration: 5, quality: '768p' });
  assert.equal(request.modelId, VIDEO_MODEL_IDS.MINIMAX_H3_15S);
  assert.equal(request.profileKey, 'minimax-h3-15s');
  assert.equal(request.provider, 'route');
  assert.equal(request.model, '');
  assert.throws(() => validateVideoRequest({ modelId: 'motion-retargeting', generationType: 'REFERENCE', aspectRatio: '9:16', duration: 12 }, 2), /不支持的视频模型/);
  const legacyRequest = validateVideoRequest({ modelId: 'grok-15', generationType: 'TEXT', aspectRatio: '16:9', duration: 5, quality: '768p' });
  assert.equal(legacyRequest.modelId, VIDEO_MODEL_IDS.MINIMAX_H3_15S);
  assert.throws(
    () => validateVideoRequest({ modelId: VIDEO_MODEL_IDS.MINIMAX_H3_15S, generationType: 'TEXT', aspectRatio: '16:9', duration: 5, quality: '1080p' }),
    error => error.statusCode === 400 && /不支持所选清晰度/.test(error.message),
  );
});

test('Minimax H3 requests use route pricing for every configurable resolution', () => {
  const capabilities = publicVideoCapabilities();
  const model = capabilities.models.find(item => item.id === VIDEO_MODEL_IDS.MINIMAX_H3_15S);
  const routing = capabilities.routing.find(item => item.modelId === model.id);
  assert.deepEqual(routing.qualities, ['768p', '480p', '1088p', '1440p']);
  assert.equal(Object.hasOwn(routing, 'pricingByQuality'), false);
  for (const quality of ['480p', '768p', '1088p', '1440p']) {
    for (const mode of model.modes) {
      for (const modelId of [model.id, 'grok-15']) {
        const request = validateVideoRequest({ modelId, generationType:mode.generationType, quality, duration:5 }, mode.generationType === 'REFERENCE' ? 1 : 0);
        assert.equal(request.provider, 'route');
        assert.equal(request.quality, quality);
        assert.equal(request.pricing, null);
      }
    }
  }
  assert.equal(validateVideoRequest({ modelId:model.id }).quality, '768p');
  assert.equal(validateVideoRequest({ modelId:model.id }).duration, 5);
});

test('first and last frame mode selects continuity profile and enforces eight seconds', () => {
  const request = validateVideoRequest({ generationType:'FIRST&LAST', aspectRatio:'9:16', duration:8, quality:'1080p' }, 2);
  assert.equal(request.profileKey, 'continuity');
  assert.equal(request.provider, 'duomi');
  assert.equal(request.model, 'veo-fast');
  assert.equal(request.generationType, 'FIRST&LAST');
  assert.equal(request.duration, 8);
  assert.throws(() => validateVideoRequest({ generationType:'FIRST&LAST', aspectRatio:'9:16', duration:10 }, 2), /固定为 8 秒/);
});

test('eight-second text and reference modes select the Veo routing', () => {
  const reference = validateVideoRequest({ generationType:'REFERENCE', aspectRatio:'9:16', duration:8 }, 4);
  const text = validateVideoRequest({ generationType:'TEXT', aspectRatio:'16:9', duration:8 }, 0);
  assert.equal(reference.profileKey, 'veo');
  assert.equal(reference.provider, 'duomi');
  assert.equal(reference.model, 'veo-fast');
  assert.equal(text.profileKey, 'veo');
  assert.equal(text.provider, 'duomi');
  assert.equal(text.model, 'veo-fast');
  assert.throws(() => validateVideoRequest({ generationType:'REFERENCE', aspectRatio:'16:9', duration:8 }, 8), /1～7 个参考素材/);
});

test('standard Grok requests support the TTAPI Fast model durations', () => {
  for (const duration of [10, 15, 20, 30]) {
    const request = validateVideoRequest({ generationType:'REFERENCE', aspectRatio:'9:16', duration }, 1);
    assert.equal(request.profileKey, 'standard');
    assert.equal(request.provider, 'ttapi');
    assert.equal(request.model, 'grok-imagine-video-1.5-fast');
  }
  for (const duration of [4, 6, 25]) {
    assert.throws(() => validateVideoRequest({ generationType:'TEXT', aspectRatio:'16:9', duration }, 0), new RegExp(`不支持 ${duration} 秒`));
  }
});

test('reference image order is preserved in the provider payload', () => {
  const request = validateVideoRequest({ generationType:'REFERENCE', aspectRatio:'16:9', duration:20 }, 3);
  const ordered = ['prop-url', 'character-url', 'location-url'];
  const payload = buildVideoPayload({ model:request.model, prompt:'test', aspectRatio:request.aspectRatio, duration:request.duration, quality:request.quality, generationType:request.generationType, videoProfile:request.profileKey, maxReferenceImages:request.maxImages }, ordered);
  assert.deepEqual(payload.image_urls, ordered);
});

test('repeated reference images keep their positions in the provider payload', () => {
  const payload = buildVideoPayload({ videoModelId:VIDEO_MODEL_IDS.SEEDANCE_2, model:'seedance', prompt:'test', aspectRatio:'16:9', duration:15, quality:'720p', referenceLimits:{ image:9 } }, { images:Array(8).fill('https://example.test/same.png'), videos:[], audios:[] });
  assert.deepEqual(payload.reference_image_urls, Array(8).fill('https://example.test/same.png'));
});

test('legacy image to video requests retain standard model compatibility', () => {
  const request = validateVideoRequest({ aspectRatio:'9:16', duration:20 }, 4);
  assert.equal(request.profileKey, 'standard');
  assert.equal(request.provider, 'ttapi');
  assert.equal(request.model, 'grok-imagine-video-1.5-fast');
  const payload = buildVideoPayload({ model:request.model, prompt:'test', aspectRatio:request.aspectRatio, duration:request.duration, quality:request.quality, generationType:request.generationType, videoProfile:request.profileKey, maxReferenceImages:request.maxImages }, ['a','b','c','d']);
  assert.equal(payload.generation_type, undefined);
  assert.equal(payload.image_urls.length, 4);
});

test('continuity payload follows provider field contract', () => {
  const payload = buildVideoPayload({ model:'configured-in-env', prompt:'广告', aspectRatio:'16:9', duration:8, quality:'4k', generationType:'FIRST&LAST', videoProfile:'continuity', maxReferenceImages:3 }, ['first','last']);
  assert.deepEqual(payload, { model:'configured-in-env', prompt:'广告', aspect_ratio:'16:9', duration:8, quality:'4k', generation_type:'FIRST&LAST', image_urls:['first','last'] });
});

test('removed models reject new generation requests', () => {
  for (const modelId of ['minimax-h3']) {
    assert.equal(publicVideoCapabilities().models.some(model => model.id === modelId), false);
    assert.throws(() => validateVideoRequest({ modelId, generationType: 'TEXT', duration: 15 }), /不支持的视频模型/);
  }
});

test('MiniMax H3 payload follows its ratio and reference field contract', () => {
  const payload = buildVideoPayload({
    model: 'minimax-h3-2k', videoModelId: 'minimax-h3', videoProfile: 'minimax-h3-reference',
    prompt: '角色转身', aspectRatio: '9:16', duration: 6, generationType: 'REFERENCE', maxReferenceImages: 5,
  }, ['ref-1', 'ref-2']);
  assert.deepEqual(payload, { model: 'minimax-h3-2k', prompt: '角色转身', duration: 6, ratio: '9:16', referenceImages: ['ref-1', 'ref-2'] });

  const frames = buildVideoPayload({
    model: 'minimax-h3-768p', videoModelId: 'minimax-h3', videoProfile: 'minimax-h3-first-last',
    prompt: '镜头推进', aspectRatio: '16:9', duration: 8, generationType: 'FIRST&LAST', maxReferenceImages: 2,
  }, ['first', 'last']);
  assert.deepEqual(frames, { model: 'minimax-h3-768p', prompt: '镜头推进', duration: 8, ratio: '16:9', first_image: 'first', last_image: 'last' });
});

test('Seedance 2.0 exposes the dynamic route capabilities', () => {
  const model = publicVideoCapabilities().models.find(item => item.id === VIDEO_MODEL_IDS.SEEDANCE_2);
  assert.ok(model);
  assert.equal(model.availability, 'available');
  assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'REFERENCE']);
  assert.deepEqual(model.modes[0].aspectRatios, ['16:9', '9:16', '1:1']);
  assert.deepEqual(model.modes[0].durations, [15]);
  assert.deepEqual(model.modes[0].qualityOptions, ['480p', '720p', '1080p']);
  assert.equal(model.modes[0].pricing, null);
  assert.deepEqual(model.modes[1].referenceLimits, { image: 9, video: 3, audio: 3, total: 15 });

  const request = validateVideoRequest({ modelId: VIDEO_MODEL_IDS.SEEDANCE_2, generationType: 'REFERENCE', aspectRatio: '1:1', duration: 15, quality: '720p' }, 2);
  assert.equal(request.provider, 'route');
  assert.equal(request.model, '');
  assert.equal(validateVideoRequest({ modelId: VIDEO_MODEL_IDS.SEEDANCE_2, generationType: 'TEXT', aspectRatio: '16:9', duration: 10, quality: '720p' }).duration, 10);
  assert.deepEqual(buildVideoPayload({
    videoModelId: VIDEO_MODEL_IDS.SEEDANCE_2, model: request.model, prompt: '混合参考', aspectRatio: '16:9', duration: 15, quality: '720p', referenceLimits: request.referenceLimits,
  }, { images: ['image-url'], videos: ['video-url'], audios: ['audio-url'] }), {
    model: request.model, prompt: '混合参考', aspect_ratio: '16:9', seconds: 15, resolution: '720p',
    reference_image_urls: ['image-url'], reference_videos: ['video-url'], reference_audios: ['audio-url'],
  });
});

test('Seedance 2.0 validates 1080p for text and reference generation', () => {
  for (const generationType of ['TEXT', 'REFERENCE']) {
    const request = validateVideoRequest({ modelId:VIDEO_MODEL_IDS.SEEDANCE_2, generationType, quality:'1080p', duration:15, aspectRatio:'9:16' }, generationType === 'TEXT' ? 0 : 1);
    assert.equal(request.quality, '1080p');
    assert.equal(request.provider, 'route');
    assert.equal(buildVideoPayload({ videoModelId:VIDEO_MODEL_IDS.SEEDANCE_2, ...request, prompt:'镜头推进' }, { images:[], videos:[], audios:[] }).resolution, '1080p');
  }
});

test('Seedance 2.0 Fast supports text and multimodal reference generation', () => {
  const model = publicVideoCapabilities().models.find(model => model.id === 'seedance-2.0-fast');
  assert.deepEqual(model.modes.map(mode => mode.generationType), ['TEXT', 'REFERENCE']);
  assert.deepEqual(model.modes[1].qualityOptions, ['480p', '720p']);
  assert.deepEqual(model.modes[1].referenceLimits, { image:9, video:3, audio:3, total:15 });
  for (const generationType of ['TEXT', 'REFERENCE']) for (const quality of ['480p', '720p']) {
    const request = validateVideoRequest({ modelId:model.id, generationType, duration:15, quality }, generationType === 'REFERENCE' ? 1 : 0);
    assert.equal(request.provider, 'route');
  }
});


test('Seedance Mini validates text and reference requests through the shared router', () => {
  for (const generationType of ['TEXT', 'REFERENCE']) {
    const request = validateVideoRequest({ modelId:VIDEO_MODEL_IDS.SEEDANCE_2_MINI, generationType, quality:'720p' }, generationType === 'REFERENCE' ? 15 : 0);
    assert.equal(request.modelId, 'seedance-2.0-mini');
    assert.equal(request.provider, 'route');
    assert.equal(request.duration, 15);
    assert.deepEqual(request.referenceLimits, { image:9, video:3, audio:3, total:15 });
    assert.equal(validateVideoRequest({ modelId:request.modelId, duration:5 }).duration, 5);
  }
  assert.throws(() => validateVideoRequest({ modelId:VIDEO_MODEL_IDS.SEEDANCE_2_MINI, generationType:'FIRST&LAST' }, 2), /不支持首尾帧/);
});

test('Seedance 2.5 accepts 4k while its value edition does not', () => {
  const accepted = validateVideoRequest({ modelId:'seedance-2.5', generationType:'TEXT', aspectRatio:'16:9', duration:10, quality:'4k' });
  assert.equal(accepted.quality, '4k');
  assert.throws(() => validateVideoRequest({ modelId:'seedance-2.5-value', generationType:'TEXT', aspectRatio:'16:9', duration:10, quality:'4k' }), /不支持所选清晰度/);
  assert.throws(() => validateVideoRequest({ modelId:'seedance-2.0', generationType:'TEXT', aspectRatio:'16:9', duration:10, quality:'4k' }), /不支持所选清晰度/);
});
