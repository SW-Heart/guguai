import test from 'node:test';
import assert from 'node:assert/strict';

import { buildApiModelCatalog, normalizeImageFollowUpRequest, normalizeImageRequest, normalizeLyricsRequest, normalizeMusicRequest, normalizeVideoRequest, publicModelObject, videoDimensions } from '../lib/api-catalog.mjs';
import { MUSIC_EXCLUDE_MAX, musicQuote } from '../services/music-generation.mjs';
import { decodeDataUrl, fetchRemoteMedia, isPublicAddress, sniffMediaType } from '../lib/remote-media.mjs';
import { generateApiKey, hashApiKey } from '../repositories/api-platform.mjs';

const videoModel = {
  id:'seedance-2.0', label:'Seedance 2.0', description:'测试模型', availability:'available', enabled:true,
  modes:[
    { generationType:'TEXT', aspectRatios:['16:9', '9:16', '1:1'], durations:[5, 10], qualityOptions:['480p', '720p'], referenceLimits:{ image:9, video:3, audio:3, total:15 }, minImages:0, maxImages:0,
      durationsByQuality:{ '480p':{ '16:9':[5, 10], '9:16':[5, 10], '1:1':[5] }, '720p':{ '16:9':[5], '9:16':[5], '1:1':[5] } } },
    { generationType:'REFERENCE', aspectRatios:['16:9'], durations:[5], qualityOptions:['720p'], referenceLimits:{ image:9, video:3, audio:3, total:15 }, minImages:1, maxImages:9 },
  ],
};
const prices = [
  { modelId:'gpt-image-2', quality:'标准', duration:null, credits:1, yuan:0.1, unit:'request', available:true },
  { modelId:'seedance-2.0', quality:'720p', duration:5, credits:2, yuan:0.2, unit:'second', available:true },
];
const catalog = buildApiModelCatalog({
  imageModels:[{ id:'gpt-image-2.5', label:'GPT Image 2.5' }, { id:'gpt-image-2', label:'GPT-Image-2' }, { id:'midjourney', label:'Midjourney' }, { id:'midjourney-v8.2', label:'Midjourney V8.2' }],
  videoModels:[videoModel, { ...videoModel, id:'hidden', availability:'coming-soon' }],
  prices,
  imageAspectRatios:['1:1', '16:9', '9:16'],
});
const model = id => catalog.find(item => item.id === id);

test('catalog lists only available models with OpenAI model objects', () => {
  assert.deepEqual(catalog.map(item => item.id), ['gpt-image-2.5', 'gpt-image-2', 'midjourney', 'midjourney-v8.2', 'seedance-2.0']);
  assert.deepEqual(publicModelObject(model('gpt-image-2')), { id:'gpt-image-2', object:'model', created:model('gpt-image-2').created, owned_by:'gugu-ai', type:'image', name:'GPT-Image-2' });
  assert.deepEqual(model('seedance-2.0').pricing, [{ quality:'720p', seconds:5, unit:'second', credits:2, yuan:0.2 }]);
  const text = model('seedance-2.0').modes[0];
  assert.deepEqual(text.seconds_by_resolution, { '480p':[5, 10], '720p':[5] });
  assert.ok(text.sizes.some(item => item.size === '1280x720' && item.aspect_ratio === '16:9' && item.resolution === '720p'));
});

test('video sizes follow aspect ratio and resolution', () => {
  assert.equal(videoDimensions('16:9', '720p'), '1280x720');
  assert.equal(videoDimensions('9:16', '1080p'), '1080x1920');
  assert.equal(videoDimensions('16:9', '480p'), '854x480');
  assert.equal(videoDimensions('1:1', '720p'), '720x720');
  assert.equal(videoDimensions('16:9', '标准'), '');
});

test('video requests map size, seconds and mode onto generation input', () => {
  const plain = normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪', size:'854x480', seconds:'10' });
  assert.deepEqual(plain.input, { type:'video', modelId:'seedance-2.0', prompt:'海浪', duration:10, aspectRatio:'16:9', quality:'480p', generationType:'TEXT' });
  assert.equal(plain.params.size, '854x480');
  const defaults = normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪' });
  assert.deepEqual([defaults.input.aspectRatio, defaults.input.quality, defaults.input.duration], ['16:9', '720p', 5]);
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪', size:'1280x720', seconds:10 }), error => error.apiParam === 'seconds');
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪', size:'1280x720', resolution:'480p' }), error => error.apiParam === 'resolution');
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪', mode:'first_last' }), error => error.apiParam === 'mode');
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'' }), error => error.apiParam === 'prompt');
  const reference = normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪' }, { referenceCounts:{ image:2, video:1, audio:0 } });
  assert.equal(reference.input.generationType, 'REFERENCE');
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪', mode:'text' }, { referenceCounts:{ image:1, video:0, audio:0 } }), error => error.apiParam === 'mode');
  assert.throws(() => normalizeVideoRequest(model('seedance-2.0'), { prompt:'海浪' }, { referenceCounts:{ image:10, video:0, audio:0 } }), error => error.apiParam === 'input_reference');
});

test('image requests map OpenAI sizes and tiers', () => {
  assert.deepEqual(normalizeImageRequest(model('gpt-image-2'), { prompt:'猫', size:'1536x1024', n:'2' }).input, { type:'image', modelId:'gpt-image-2', prompt:'猫', size:'3:2', quality:'medium', quantity:2 });
  assert.throws(() => normalizeImageRequest(model('gpt-image-2'), { prompt:'猫', n:11 }), error => error.apiParam === 'n');
  const tiered = normalizeImageRequest(model('gpt-image-2.5'), { prompt:'猫', size:'3536x1984' });
  assert.deepEqual([tiered.input.size, tiered.input.quality], ['3536x1984', '4k'], 'the size decides the billed tier');
  assert.deepEqual(normalizeImageRequest(model('gpt-image-2.5'), { prompt:'猫', size:'16:9', quality:'2k' }).input.size, '2048x1152');
  assert.throws(() => normalizeImageRequest(model('gpt-image-2.5'), { prompt:'猫', size:'3536x1984', quality:'1k' }), error => error.apiParam === 'quality');
  const mj = normalizeImageRequest(model('midjourney'), { prompt:'猫', size:'16:9', n:8, stylize:'250', raw:'true' });
  assert.equal(mj.input.quantity, 8);
  assert.equal(mj.input.midjourneyOptions.stylize, 250);
  assert.equal(mj.input.midjourneyOptions.raw, true);
  assert.throws(() => normalizeImageRequest(model('midjourney'), { prompt:'猫', n:5 }), error => error.apiParam === 'n');
  assert.equal(mj.input.midjourneyOptions.version, '9', 'Midjourney defaults to V9');
  assert.equal(mj.input.midjourneyOptions.resolution, '1k', 'Midjourney defaults to standard resolution');
  assert.equal(normalizeImageRequest(model('midjourney'), { prompt:'猫', resolution:'2K' }).input.midjourneyOptions.resolution, '2k');
  assert.throws(() => normalizeImageRequest(model('midjourney'), { prompt:'猫', resolution:'4k' }), /resolution/);
  assert.equal(normalizeImageRequest(model('midjourney'), { prompt:'猫', version:'8.2' }).input.midjourneyOptions.version, '9', 'legacy versions are accepted and generated as V9');
  const v82 = normalizeImageRequest(model('midjourney-v8.2'), { prompt:'猫', version:'9', resolution:'2k', n:8 });
  assert.equal(v82.input.modelId, 'midjourney-v8.2');
  assert.equal(v82.input.midjourneyOptions.version, '8.2', 'the model decides the version');
  assert.equal(v82.input.quantity, 8);
  const names = id => model(id).parameters.map(item => item.name);
  assert.ok(names('midjourney').includes('quality') && names('midjourney').includes('draft'));
  assert.ok(!names('midjourney-v8.2').includes('quality') && names('midjourney-v8.2').includes('draft'), 'V8.2 does not list options that have no effect');
  const ignored = normalizeImageRequest(model('midjourney-v8.2'), { prompt:'猫', quality:'2' });
  assert.equal(ignored.params.quality, undefined, 'quality is still accepted, but not reported as used');
  assert.match(model('midjourney').parameters.find(item => item.name === 'version').description, /V8\.2 请使用模型 midjourney-v8\.2/);
  assert.throws(() => normalizeImageRequest(model('midjourney'), { prompt:'猫', version:'99' }), error => error.apiParam === 'version');
});

test('API keys are random and stored only as hashes', () => {
  const first = generateApiKey();
  const second = generateApiKey();
  assert.match(first.key, /^sk-gugu-[A-Za-z0-9_-]{40}$/);
  assert.notEqual(first.key, second.key);
  assert.equal(first.hash, hashApiKey(first.key));
  assert.ok(!first.hint.includes(first.key.slice(12, -4)));
});

test('reference downloads refuse private networks and detect media by content', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('8.8.8.8'), true);
  await assert.rejects(fetchRemoteMedia('http://127.0.0.1:9/a.png', { maxBytes:1024 }), /公开/);
  await assert.rejects(fetchRemoteMedia('http://[::1]:9/a.png', { maxBytes:1024 }), /公开/);
  await assert.rejects(fetchRemoteMedia('ftp://example.com/a.png', { maxBytes:1024 }), /http/);
  await assert.rejects(fetchRemoteMedia('http://localhost:9/a.png', { maxBytes:1024 }), /公开/);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  assert.equal(sniffMediaType(png), 'image/png');
  assert.equal(sniffMediaType(Buffer.from('000000186674797069736f6d', 'hex')), 'video/mp4');
  assert.equal(sniffMediaType(Buffer.from('ID3\u0004\u0000')), 'audio/mpeg');
  assert.equal(sniffMediaType(Buffer.from('<svg></svg>')), '');
  assert.deepEqual(decodeDataUrl(`data:image/png;base64,${png.toString('base64')}`, { maxBytes:1024 }).buffer, png);
  assert.throws(() => decodeDataUrl('data:image/png,abc', { maxBytes:1024 }), /base64/);
  assert.throws(() => decodeDataUrl(`data:image/png;base64,${Buffer.alloc(4096).toString('base64')}`, { maxBytes:1024 }), /MB/);
});

test('API platform is a standalone front end with matching cache keys', async () => {
  const { readFile, access, readdir } = await import('node:fs/promises');
  const site = new URL('../api-site/', import.meta.url);
  const html = await readFile(new URL('index.html', site), 'utf8');
  assert.ok(html.includes('/js/app.js?v=44'));
  assert.ok(html.includes('/styles/base.css?v=2'));
  assert.ok(html.includes('/styles/console.css?v=23'));
  assert.doesNotMatch(html, /marketing\.css|api-console/, 'the platform does not load website files');
  for (const match of html.matchAll(/(?:src|href)="(\/[^"?]+\.(?:png|svg|js|css))(?:\?[^" ]*)?"/g)) await access(new URL(`.${match[1]}`, site));
  const works = [...html.matchAll(/(?:src|poster)="(\/[^"?]+\.(?:webp|mp4))\?v=\d+"/g)];
  assert.ok(works.length >= 7, 'the home page shows finished works');
  for (const [, file] of works) await access(new URL(`../public${file}`, import.meta.url));
  assert.doesNotMatch(html, /[↗→]/);
  assert.match(html, /id="redeemForm"/, 'the top-up page accepts redemption codes');
  assert.match(html, /id="headerBalance"[\s\S]*id="noticeButton"[\s\S]*id="accountButton"/, 'the message bell sits between the balance and the account');
  assert.match(html, /id="noticeDialog"/, 'messages open in their own dialog');
  assert.match(html, /id="clientButton"[\s\S]*id="headerBalance"/, 'the client download entry sits in the top bar');
  assert.match(html, /id="loginCreator"/, 'the sign-in page points creators to the client');
  assert.match(html, /id="creatorCard"/, 'the overview offers the client to new accounts');
  const appSource = await readFile(new URL('js/app.js', site), 'utf8');
  assert.match(appSource, /from '\.\/client-download\.js\?v=\d+'/);
  // Every module imports its siblings with one cache key, so a browser never
  // mixes a new entry with an old dependency (or loads a module twice).
  const keys = new Map();
  for (const file of await readdir(new URL('js/', site))) {
    const source = await readFile(new URL(`js/${file}`, site), 'utf8');
    for (const match of source.matchAll(/from '\.\/([\w-]+\.js)\?v=(\d+)'/g)) {
      await access(new URL(`js/${match[1]}`, site));
      if (keys.has(match[1])) assert.equal(keys.get(match[1]), match[2], `${match[1]} is imported with one cache key`);
      keys.set(match[1], match[2]);
    }
  }
  assert.equal(keys.get('core.js'), '11');
  assert.equal(keys.get('icons.js'), '2');
  assert.equal(keys.get('docs.js'), '25');
  assert.equal(keys.get('docs-view.js'), '17');
  assert.equal(keys.get('docs-guides.js'), '15');
  assert.equal(keys.get('insights.js'), '15');
  assert.equal(keys.get('select.js'), '2');
  assert.equal(keys.get('login-demo.js'), '2');
  assert.equal(keys.get('home.js'), '2');
  assert.equal(keys.get('notifications.js'), '9');
  assert.equal(keys.get('balance-alert.js'), '2');
  await access(new URL('icons/models/suno.svg', site));
  for (const page of ['home', 'features', 'pricing', 'help']) {
    const source = await readFile(new URL(`../public/${page}.html`, import.meta.url), 'utf8');
    assert.match(source, /<a class="nav-api" href="https:\/\/api\.guguai\.xyz\/">API 开放平台<\/a><a class="nav-cta"/, `${page} links to the API platform next to the download button`);
  }
  await assert.rejects(access(new URL('../public/api-console.html', import.meta.url)), 'the website no longer carries the API console');
});

test('cloud copies of API results are kept for 24 hours', async () => {
  const { cloudCopyExpiresAt } = await import('../services/media-retention.mjs');
  const { API_DEVICE_ID } = await import('../repositories/api-platform.mjs');
  const uploadedAt = '2026-10-01T00:00:00.000Z';
  const day = 24 * 3600_000;
  assert.equal(cloudCopyExpiresAt({ objectKey:'k', source:'generation', objectUploadedAt:uploadedAt, originDeviceId:API_DEVICE_ID }), Date.parse(uploadedAt) + day);
  assert.equal(cloudCopyExpiresAt({ objectKey:'k', source:'upload', objectUploadedAt:uploadedAt, originDeviceId:API_DEVICE_ID }), Date.parse(uploadedAt) + day);
  assert.equal(cloudCopyExpiresAt({ objectKey:'k', source:'upload', objectUploadedAt:uploadedAt, originDeviceId:'desktop' }), Date.parse(uploadedAt) + day);
  assert.equal(cloudCopyExpiresAt({ objectKey:'k', source:'generation', objectUploadedAt:uploadedAt, originDeviceId:'desktop' }), Date.parse(uploadedAt) + 7 * day);
});

test('Nano Banana API exposes and validates three resolution tiers', () => {
  const entry = buildApiModelCatalog({ imageModels:[{ id:'nano-banana-2.1', label:'Nano Banana 2.1' }], imageAspectRatios:['1:1','16:9'], prices:[], videoCapabilities:{ models:[] } }).find(m => m.id === 'nano-banana-2.1');
  assert.deepEqual(entry.parameters.find(p => p.name === 'quality').values, ['1k','2k','4k']);
  for (const quality of ['1K','2K','4K']) assert.deepEqual(normalizeImageRequest(entry, { prompt:'猫', size:'16:9', quality, n:2 }).input, { type:'image', modelId:'nano-banana-2.1', prompt:'猫', size:'16:9', quality:quality.toLowerCase(), quantity:2 });
  assert.throws(() => normalizeImageRequest(entry, { prompt:'猫', quality:'high' }), error => error.apiParam === 'quality');
});

test('Minimax API publishes the exact frame sizes and the client default duration', () => {
  const durations = Array.from({ length:15 }, (_, index) => index + 1);
  const minimaxMode = generationType => ({ generationType, aspectRatios:['16:9', '9:16'], durations, qualityOptions:['768p', '480p', '1088p', '1440p'], referenceLimits:{ image:9, video:0, audio:3, total:12 }, minImages:generationType === 'TEXT' ? 0 : 1, maxImages:generationType === 'TEXT' ? 0 : 9 });
  const [minimax] = buildApiModelCatalog({ videoModels:[{ id:'minimax-h3-15s', label:'Minimax H3', availability:'available', enabled:true, modes:[minimaxMode('TEXT'), minimaxMode('REFERENCE')] }] });
  assert.deepEqual(minimax.modes[0].sizes.map(item => item.size), ['1376x768', '768x1376', '864x480', '480x864', '1920x1088', '1088x1920', '2560x1440', '1440x2560']);
  assert.equal(minimax.parameters.find(item => item.name === 'seconds').default, '5');
  assert.equal(minimax.parameters.find(item => item.name === 'size').default, '1376x768');
  const defaults = normalizeVideoRequest(minimax, { prompt:'海浪' });
  assert.deepEqual([defaults.input.duration, defaults.input.quality, defaults.params.size], [5, '768p', '1376x768']);
  const sharp = normalizeVideoRequest(minimax, { prompt:'海浪', size:'1440x2560', seconds:'15' });
  assert.deepEqual([sharp.input.aspectRatio, sharp.input.quality, sharp.input.duration], ['9:16', '1440p', 15]);
  assert.equal(normalizeVideoRequest(minimax, { prompt:'海浪', aspect_ratio:'16:9', resolution:'1088p' }).params.size, '1920x1088');
  assert.throws(() => normalizeVideoRequest(minimax, { prompt:'海浪', size:'1366x768' }), error => error.apiParam === 'size');
});

test('Nano Banana 3 API exposes 1k through 8k', () => {
  const entry = buildApiModelCatalog({ imageModels:[{ id:'nano-banana-3', label:'Nano Banana 3' }], imageAspectRatios:['1:1','16:9'], prices:[], videoCapabilities:{ models:[] } }).find(m => m.id === 'nano-banana-3');
  assert.deepEqual(entry.parameters.find(p => p.name === 'quality').values, ['1k','2k','4k','8k']);
  assert.equal(normalizeImageRequest(entry, { prompt:'猫', size:'16:9', quality:'8K' }).input.quality, '8k');
  assert.throws(() => normalizeImageRequest(entry, { prompt:'猫', quality:'16k' }), error => error.apiParam === 'quality');
});

test('music models join the API catalog with per-song pricing and validated requests', () => {
  const musicCatalog = buildApiModelCatalog({
    musicModels:[{ id:'suno-v6.1', label:'Suno v6.1', description:'更贴合描述' }],
    prices:[{ modelId:'suno-v6.1', quality:'单曲', duration:null, credits:2.5, yuan:0.25, unit:'song', available:true }],
  });
  const suno = musicCatalog.find(item => item.id === 'suno-v6.1');
  assert.equal(suno.type, 'music');
  assert.deepEqual(suno.endpoints, ['/v1/music']);
  assert.deepEqual(suno.pricing, [{ quality:'单曲', seconds:null, unit:'song', credits:2.5, yuan:0.25 }]);
  assert.deepEqual(suno.modes.map(mode => mode.action || mode.mode), ['simple', 'custom', 'cover', 'extend']);
  for (const name of ['audio_url', 'action', 'continue_at', 'audio_weight']) assert.ok(suno.parameters.some(param => param.name === name), `${name} is documented`);
  assert.deepEqual(publicModelObject(suno), { id:'suno-v6.1', object:'model', created:suno.created, owned_by:'gugu-ai', type:'music', name:'Suno v6.1' });

  const pricing = { version:'test', models:{} };
  const simple = normalizeMusicRequest(suno, { prompt:'雨夜钢琴' });
  assert.deepEqual(simple.params, { mode:'simple', instrumental:false, n:2 });
  assert.equal(musicQuote(simple.input, pricing, true).request.quantity, 2, 'the music service accepts what the API sends');
  const custom = normalizeMusicRequest(suno, { mode:'custom', prompt:'歌词', style:'流行', title:'歌名', exclude_style:'鼓', vocal_gender:'female', style_weight:60, n:4 });
  assert.equal(custom.input.vocalGender, 'f');
  assert.deepEqual(musicQuote(custom.input, pricing, true).request, { type:'audio', quantity:4, modelId:'suno-v6.1', musicMode:'custom', instrumental:false,
    prompt:'歌词', title:'歌名', style:'流行', exclude:'鼓', vocalGender:'f', styleWeight:60, weirdness:null });
  const instrumental = normalizeMusicRequest(suno, { mode:'custom', instrumental:true, style:'钢琴' });
  assert.equal(musicQuote(instrumental.input, pricing, true).request.style, '钢琴');

  const rejects = (body, param) => assert.throws(() => normalizeMusicRequest(suno, body), error => error.apiParam === param, JSON.stringify(body));
  rejects({ prompt:'x', n:3 }, 'n');
  rejects({ prompt:'x', n:12 }, 'n');
  rejects({ prompt:'x', style:'流行' }, 'style');
  rejects({}, 'prompt');
  rejects({ prompt:'x'.repeat(501) }, 'prompt');
  rejects({ mode:'custom', style:'流行' }, 'prompt');
  rejects({ mode:'custom', instrumental:true, style:'钢琴', prompt:'歌词' }, 'prompt');
  rejects({ mode:'custom', instrumental:true, style:'钢琴', vocal_gender:'male' }, 'vocal_gender');
  rejects({ mode:'custom', prompt:'歌词', style:'流行', vocal_gender:'other' }, 'vocal_gender');
  rejects({ mode:'custom', prompt:'歌词', style:'流行', weirdness:101 }, 'weirdness');
  rejects({ mode:'remix', prompt:'x' }, 'mode');
  // Longer excluded styles are silently dropped by the music service.
  rejects({ mode:'custom', prompt:'歌词', exclude_style:'x'.repeat(MUSIC_EXCLUDE_MAX + 1) }, 'exclude_style');
  const longest = normalizeMusicRequest(suno, { mode:'custom', prompt:'歌词', exclude_style:'鼓'.repeat(MUSIC_EXCLUDE_MAX) });
  assert.equal(musicQuote(longest.input, pricing, true).request.exclude.length, MUSIC_EXCLUDE_MAX);

  // Lyrics with no style are left to the model, as in the app.
  const noStyle = normalizeMusicRequest(suno, { mode:'custom', prompt:'歌词' });
  assert.equal(musicQuote(noStyle.input, pricing, true).request.style, '');
  assert.equal(noStyle.params.style, undefined);

  // Cover and continuation name their source audio; the service gets it as one reference.
  const cover = normalizeMusicRequest(suno, { audio_url:'https://example.com/a.mp3', action:'cover', prompt:'新歌词', audio_weight:70 });
  assert.equal(cover.audioUrl, 'https://example.com/a.mp3');
  assert.deepEqual(cover.params, { mode:'custom', instrumental:false, n:2, action:'cover', audio_weight:70 });
  const coverQuote = musicQuote({ ...cover.input, referenceAssetIds:['apiref-1'] }, pricing, true).request;
  assert.equal(coverQuote.musicAction, 'cover');
  assert.equal(coverQuote.audioWeight, 70);
  assert.deepEqual(coverQuote.referenceAssetIds, ['apiref-1']);
  const extend = normalizeMusicRequest(suno, { audio_url:'https://example.com/a.mp3', action:'EXTEND', continue_at:'61.234', prompt:'接着唱' });
  assert.deepEqual(extend.params, { mode:'custom', instrumental:false, n:2, action:'extend', continue_at:61.23 });
  assert.equal(musicQuote({ ...extend.input, referenceAssetIds:['apiref-1'] }, pricing, true).request.continueAt, 61.23);
  assert.throws(() => musicQuote(extend.input, pricing, true), /参考音频/, 'a continuation never starts without its audio');
  const instrumentalCover = normalizeMusicRequest(suno, { audio_url:'https://example.com/a.mp3', action:'cover', instrumental:true, style:'钢琴' });
  assert.equal(instrumentalCover.input.prompt, '钢琴');

  const audio = { audio_url:'https://example.com/a.mp3', prompt:'歌词' };
  rejects({ ...audio }, 'action');
  rejects({ ...audio, action:'remix' }, 'action');
  rejects({ ...audio, action:'extend' }, 'continue_at');
  rejects({ ...audio, action:'extend', continue_at:0 }, 'continue_at');
  rejects({ ...audio, action:'cover', continue_at:10 }, 'continue_at');
  rejects({ ...audio, action:'cover', audio_weight:101 }, 'audio_weight');
  rejects({ ...audio, action:'cover', mode:'simple' }, 'mode');
  rejects({ ...audio, audio_url:'http://example.com/a.mp3', action:'cover' }, 'audio_url');
  rejects({ ...audio, audio_url:'data:audio/mpeg;base64,AAAA', action:'cover' }, 'audio_url');
  rejects({ audio_url:'https://example.com/a.mp3', action:'extend', continue_at:30 }, 'prompt');
  rejects({ prompt:'x', action:'cover' }, 'action');
  rejects({ mode:'custom', prompt:'歌词', continue_at:30 }, 'continue_at');

  assert.deepEqual(normalizeLyricsRequest({ prompt:'  写一首雨夜的歌 ' }), { prompt:'写一首雨夜的歌' });
  assert.throws(() => normalizeLyricsRequest({}), error => error.apiParam === 'prompt');
  assert.throws(() => normalizeLyricsRequest({ prompt:'x'.repeat(501) }), error => error.apiParam === 'prompt');
});

test('API task table accepts music and lyrics tasks after upgrading an older database', async () => {
  for (const oldKinds of ["'image', 'video'", "'image', 'video', 'music'"]) {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  const { closeDatabase, openDatabase, resetForTests, sql } = await import('../lib/db.mjs');
  const dir = mkdtempSync(path.join(tmpdir(), 'api-music-'));
  const file = path.join(dir, 'studio.db');
  try {
    const { insertUser } = await import('../lib/store.mjs');
    resetForTests();
    openDatabase({ file });
    insertUser({ id:'u1', username:'u1', role:'user', status:'active', passwordHash:'x', credits:0, creditBalanceMicro:0, creditHeldMicro:0, createdAt:'2026-01-01T00:00:00.000Z', updatedAt:'2026-01-01T00:00:00.000Z' });
    closeDatabase({ checkpoint:true });
    // Recreate the table as older releases defined it, with one existing task.
    const raw = new DatabaseSync(file);
    const definition = raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'api_tasks'").get().sql;
    raw.exec('DROP TABLE api_tasks');
    raw.exec(definition.replace("CHECK (kind IN ('image', 'video', 'music', 'lyrics'))", `CHECK (kind IN (${oldKinds}))`));
    raw.exec(`INSERT INTO api_tasks(id, user_id, key_id, kind, model_id, request_id, request_hash, generation_ids, params_json, created_at)
      VALUES('img_1', 'u1', 'k1', 'image', 'gpt-image-2', 'api1', 'h', '[]', '{}', '2026-01-01')`);
    assert.throws(() => raw.exec(`INSERT INTO api_tasks(id, user_id, key_id, kind, model_id, request_id, request_hash, generation_ids, params_json, created_at)
      VALUES('lyrics_0', 'u1', 'k1', 'lyrics', 'suno-lyrics', 'api0', 'h', '[]', '{}', '2026-01-01')`), /CHECK/);
    raw.close();

    resetForTests();
    openDatabase({ file });
    sql(`INSERT INTO api_tasks(id, user_id, key_id, kind, model_id, request_id, request_hash, generation_ids, params_json, created_at)
      VALUES('music_1', 'u1', 'k1', 'music', 'suno-v6.1', 'api2', 'h', '[]', '{}', '2026-01-02')`).run();
    sql(`INSERT INTO api_tasks(id, user_id, key_id, kind, model_id, request_id, request_hash, generation_ids, params_json, created_at)
      VALUES('lyrics_1', 'u1', 'k1', 'lyrics', 'suno-lyrics', 'api3', 'h', '[]', '{}', '2026-01-03')`).run();
    assert.deepEqual(sql('SELECT id FROM api_tasks ORDER BY id').all().map(row => row.id), ['img_1', 'lyrics_1', 'music_1'], 'existing tasks survive the upgrade');
    const indexes = sql("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'api_tasks' AND name LIKE 'idx_%' ORDER BY name").all().map(row => row.name);
    assert.deepEqual(indexes, ['idx_api_tasks_idempotency', 'idx_api_tasks_key', 'idx_api_tasks_user_kind']);
    closeDatabase();
  } finally {
    resetForTests();
    rmSync(dir, { recursive:true, force:true });
  }
  }
});

test('image models publish every accepted size so the docs never truncate the list', () => {
  const full = buildApiModelCatalog({
    imageModels:[{ id:'gpt-image-2.6', label:'GPT Image 2.6' }, { id:'gpt-image-2.5', label:'GPT Image 2.5' }, { id:'seedream-5.5', label:'Seedream 5.5' }, { id:'gpt-image-2', label:'GPT-Image-2' }],
    imageAspectRatios:['1:1', '16:9'],
  });
  for (const id of ['gpt-image-2.6', 'gpt-image-2.5', 'seedream-5.5']) {
    const entry = full.find(item => item.id === id);
    const sizes = entry.parameters.find(item => item.name === 'size').values.filter(value => /^\d+x\d+$/.test(value));
    const tableSizes = entry.size_table.flatMap(row => Object.values(row.sizes));
    assert.deepEqual([...new Set(tableSizes)].sort(), [...new Set(sizes)].sort(), `${id} lists every exact size in its size table`);
    for (const row of entry.size_table) for (const [quality, size] of Object.entries(row.sizes)) {
      assert.doesNotThrow(() => normalizeImageRequest(entry, { prompt:'猫', size, quality }), `${id} accepts ${size} at ${quality}`);
      assert.doesNotThrow(() => normalizeImageRequest(entry, { prompt:'猫', size:row.aspect_ratio, quality }), `${id} accepts ${row.aspect_ratio} at ${quality}`);
    }
  }
  assert.deepEqual(full.find(item => item.id === 'seedream-5.5').size_table[0].sizes, { '2k':'2048x2048' });
  assert.equal(full.find(item => item.id === 'gpt-image-2').size_table, undefined, 'ratio-only models need no size table');
});

test('API docs show complete option lists instead of a count', async () => {
  const { readFile } = await import('node:fs/promises');
  const core = await readFile(new URL('../api-site/js/core.js', import.meta.url), 'utf8');
  assert.doesNotMatch(core, /等 \$\{values\.length\} 项/, 'option lists are never cut off');
  const { numberRangesText } = await import('../api-site/js/core.js');
  assert.equal(numberRangesText(Array.from({ length:27 }, (_, index) => index + 4)), '4–30');
  assert.equal(numberRangesText([10, 15, 20, 30]), '10、15、20、30');
  assert.equal(numberRangesText([2, 3, 5, 6, 7, 9]), '2、3、5–7、9');
});

test('API covers accept an empty prompt but extend and plain custom songs still need lyrics', () => {
  const suno = buildApiModelCatalog({
    musicModels:[{ id:'suno-v6.1', label:'Suno v6.1', description:'更贴合描述' }],
    prices:[{ modelId:'suno-v6.1', quality:'单曲', duration:null, credits:2.5, yuan:0.25, unit:'song', available:true }],
  }).find(model => model.id === 'suno-v6.1');
  const cover = normalizeMusicRequest(suno, { audio_url:'https://example.org/song.mp3', action:'cover', style:'爵士', vocal_gender:'male' });
  assert.equal(cover.input.prompt, '');
  assert.equal(cover.input.musicAction, 'cover');
  assert.throws(() => normalizeMusicRequest(suno, { audio_url:'https://example.org/song.mp3', action:'extend', continue_at:10 }), /prompt/);
  assert.throws(() => normalizeMusicRequest(suno, { mode:'custom', style:'流行' }), /prompt/);
});

test('every model documents a response that matches its own sample request', async t => {
  const { copyFile, mkdtemp, readdir, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  // The site modules are plain .js files, so load them from a module folder.
  const dir = await mkdtemp(path.join(tmpdir(), 'gugu-api-docs-'));
  const names = ['location', 'document', 'window', 'localStorage'];
  const saved = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(async () => {
    names.forEach((name, index) => { if (saved[index]) Object.defineProperty(globalThis, name, saved[index]); else delete globalThis[name]; });
    await rm(dir, { recursive:true, force:true });
  });
  const source = new URL('../api-site/js/', import.meta.url);
  for (const file of await readdir(source)) if (file.endsWith('.js')) await copyFile(new URL(file, source), path.join(dir, file));
  await writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
  const stubs = [{ origin:'https://api.example.test', pathname:'/' }, { querySelector:() => null, querySelectorAll:() => [], addEventListener() {} }, globalThis, { getItem:() => null, setItem() {} }];
  names.forEach((name, index) => Object.defineProperty(globalThis, name, { value:stubs[index], configurable:true, writable:true }));
  const docs = await import(pathToFileURL(path.join(dir, 'docs.js')).href);

  const models = process.env.API_CATALOG_FILE ? JSON.parse(await (await import('node:fs/promises')).readFile(process.env.API_CATALOG_FILE, 'utf8')).models
    : [...catalog, ...buildApiModelCatalog({ musicModels:[{ id:'suno-v6.1', label:'Suno' }], prices:[{ modelId:'suno-v6.1', quality:'单曲', credits:2.5, yuan:0.25, unit:'song' }] })];
  for (const item of models) for (const { id:scenario } of docs.sampleScenarios(item)) {
    const label = `${item.id} ${scenario}`;
    const body = docs.sampleRequest(item, scenario);
    const count = name => (body[name] || []).length;
    if (['vary', 'pan'].includes(scenario)) {
      const response = docs.sampleResponse(item, scenario);
      const input = normalizeImageFollowUpRequest(body.image_id === 'img_xxx' ? { ...body, image_id:'img_0123456789abcdef' } : body, scenario);
      assert.deepEqual([response.source, response.action, response.direction, response.data.length], [{ image_id:body.image_id, index:input.index }, scenario, input.direction, 4], label);
      continue;
    }
    const { params } = item.type === 'image' ? normalizeImageRequest(item, body, { referenceCount:count('image') })
      : item.type === 'music' ? normalizeMusicRequest(item, body)
        : normalizeVideoRequest(item, scenario === 'file' ? { ...body, mode:'reference' } : body, { referenceCounts:{ image:scenario === 'file' ? 1 : count('input_reference'), video:count('reference_videos'), audio:count('reference_audios') } });
    const response = docs.sampleResponse(item, scenario);
    const shown = item.type === 'image' ? ['n', 'size', 'quality', 'resolution', 'edit'] : item.type === 'music' ? ['n', 'mode', 'instrumental', 'action', 'continue_at'] : ['seconds', 'size', 'aspect_ratio', 'resolution', 'mode'];
    for (const name of shown) assert.equal(response[name], params[name], `${label} ${name}`);
    assert.equal(response.model, item.id);
    if (item.type === 'video') assert.match(response.url, /\/content\?token=/);
    else assert.deepEqual(response.data.map(entry => entry.index), Array.from({ length:params.n }, (_, index) => index), label);
    assert.deepEqual(JSON.parse(docs.responseText(response)), response, `${label} is valid JSON`);
    assert.deepEqual(Object.keys(JSON.parse(docs.responseText(response))), Object.keys(response), `${label} keeps the field order`);
  }
  const mj = docs.sampleResponse(models.find(item => item.id === 'midjourney'));
  assert.equal(mj.data.length, 4);
  assert.equal(docs.highlightCode('x = "<b>" # <i>'), 'x = <span class="tok-string">&quot;&lt;b&gt;&quot;</span> <span class="tok-comment"># &lt;i&gt;</span>', 'colored code stays escaped');

  // The reference is split into pages: links of the old single page still lead somewhere.
  const view = await import(pathToFileURL(path.join(dir, 'docs-view.js')).href);
  const { guidePages } = await import(pathToFileURL(path.join(dir, 'docs-guides.js')).href);
  const pages = guidePages(models);
  assert.equal(view.legacyDocsPath('doc-seedance-2.5'), '/docs/models/seedance-2.5');
  assert.equal(view.legacyDocsPath('unknown'), '');
  for (const anchor of ['auth', 'request', 'encoding', 'endpoints', 'models-api', 'images', 'videos', 'music', 'music-audio', 'lyrics', 'references', 'tasks', 'list', 'download', 'errors', 'billing', 'limits']) {
    const [id, section] = view.legacyDocsPath(anchor).replace('/docs/', '').split('#');
    const page = pages.find(item => item.id === id);
    assert.ok(page, anchor);
    if (section) assert.match(page.html, new RegExp(`id="${section}"`), anchor);
  }
  for (const page of pages) {
    assert.doesNotMatch(page.html, /undefined|\$\{|`/, page.id);
    for (const [, hash] of view.guideHtml(page.html).matchAll(/href="#([\w-]+)"/g)) assert.ok(page.html.includes(`id="${hash}"`), `${page.id} #${hash}`);
  }
  assert.deepEqual(guidePages(models.filter(item => item.type !== 'music')).filter(page => ['music', 'lyrics'].includes(page.id)), []);

  const named = [['Seedance 2.0', 'seedance-2.0'], ['GPT Image 2.6', 'gpt-image-2.6'], ['Seedance 2.6 Flash 特价', 'seedance-2.6-flash-value'], ['GPT-Image-2', 'gpt-image-2'], ['Suno v6.1 Wild', 'suno-v6.1-wild'], ['Minimax H3', 'minimax-h3-15s'], ['HappyWan', 'happywan']].map(([name, id]) => ({ name, id }));
  assert.deepEqual(view.modelFamilies(named).map(family => [family.name, family.models.map(item => item.id)]), [
    ['Seedance', ['seedance-2.6-flash-value', 'seedance-2.0']], ['GPT Image', ['gpt-image-2.6', 'gpt-image-2']], ['Suno', ['suno-v6.1-wild']], ['Minimax', ['minimax-h3-15s']], ['HappyWan', ['happywan']],
  ]);
  const clips = [{ id:'kling-9', name:'Kling 9', type:'video', modes:[{ mode:'first_last', references:{ image:2 } }], pricing:[{ quality:'4K', unit:'second' }] }, { id:'wan-9', name:'Wan 9', type:'video', modes:[{ mode:'text', references:{} }], pricing:[{ quality:'720p', unit:'request' }] }];
  const ids = options => view.filterModels(clips, options).map(item => item.id);
  assert.deepEqual([ids({ query:'可灵' }), ids({ features:['frames', '4k'] }), ids({ features:['fixed'] }), ids({ type:'image' })], [['kling-9'], ['kling-9'], ['wan-9'], []]);
  const index = [{ group:'参数与代码', title:'seconds', note:'', path:'/a', text:'seconds' }, { group:'文档', title:'视频生成', note:'', path:'/b', text:'视频生成 seconds' }];
  assert.deepEqual(view.searchDocs(index, 'SECONDS').map(item => item.path), ['/b', '/a']);
});

test('4K upscaling is documented on the Midjourney versions that offer it, not as a general image page', async () => {
  // The page modules share one versioned copy of core.js.
  const { readFile } = await import('node:fs/promises');
  const key = (await readFile(new URL('../api-site/js/docs.js', import.meta.url), 'utf8')).match(/core\.js\?v=\d+/)[0];
  const { state } = await import(`../api-site/js/${key}`);
  const { guidePages } = await import('../api-site/js/docs-guides.js');
  const { buildSearchIndex } = await import('../api-site/js/docs-view.js');
  const { sampleScenarios, sampleRequest, sampleResponse, modelSamples } = await import('../api-site/js/docs.js');
  const catalog = buildApiModelCatalog({
    imageModels:[{ id:'midjourney', label:'Midjourney V9' }, { id:'midjourney-niji-8', label:'Niji 8 动漫' }, { id:'gpt-image-2', label:'GPT-Image-2' }],
    prices:[{ modelId:'midjourney-4k', quality:'4K', credits:2, yuan:0.2, unit:'request' }], imageAspectRatios:['1:1'],
  });
  Object.assign(state, { catalog, baseUrl:'https://api.example/v1' });
  assert.deepEqual(catalog.filter(model => model.upscale).map(model => model.id), ['midjourney']);
  assert.doesNotMatch(guidePages(catalog).map(page => page.html).join(''), /改图/, 'nothing about edits while they are not sold');
  const editPrices = [['改图', 5], ['2K 改图', 9]].map(([quality, credits]) => ({ modelId:'midjourney-v8.2', quality, credits, yuan:credits / 10, unit:'request' }));
  const editing = buildApiModelCatalog({ imageModels:[{ id:'midjourney', label:'Midjourney V9' }, { id:'midjourney-v8.2', label:'Midjourney V8.2' }], prices:editPrices, imageAspectRatios:['1:1'] });
  for (const item of editing) {
    const { params, input } = normalizeImageRequest(item, sampleRequest(item, 'edit'), { referenceCount:1 });
    const response = sampleResponse(item, 'edit');
    assert.deepEqual([response.model, response.credits, response.edit, response.quality, response.resolution], [input.modelId, 5, true, params.quality, params.resolution]);
    for (const code of Object.values(modelSamples(item, 'edit'))) assert.match(code, /\/images\/edits[\s\S]*edit"?: (?:true|True)/);
  }
  for (const item of editing) {
    const { params, input } = normalizeImageRequest(item, sampleRequest(item, 'mask'), { referenceCount:1, masked:true });
    const response = sampleResponse(item, 'mask');
    assert.deepEqual([response.model, response.credits, response.edit, response.mask, response.quality, response.resolution], [input.modelId, 5, undefined, true, params.quality, params.resolution]);
    assert.ok(response.data.every(picture => !picture.variable && !picture.upscalable));
    for (const code of Object.values(modelSamples(item, 'mask'))) assert.match(code, /\/images\/edits[\s\S]*mask/);
  }
  const guides = Object.fromEntries(guidePages(editing).map(page => [page.id, page.html]));
  for (const id of ['endpoints', 'images', 'references', 'tasks', 'billing']) assert.match(guides[id], /改图/, id);
  assert.deepEqual(catalog.map(model => sampleScenarios(model).some(item => item.id === 'upscale')), [true, false, false]);
  for (const code of Object.values(modelSamples(catalog[0], 'upscale'))) assert.match(code, /\/images\/upscale/);
  const pages = guidePages(catalog);
  assert.ok(!pages.some(page => /超分/.test(page.title)));
  assert.doesNotMatch(pages.find(page => page.id === 'images').html, /超分/);
  assert.match(pages.find(page => page.id === 'endpoints').html, /\/docs\/models\/midjourney#upscale/);
  const index = buildSearchIndex(catalog, [], () => null);
  assert.deepEqual(index.filter(item => item.title === '变体与平移').map(item => item.path), ['/docs/models/midjourney#vary-pan', '/docs/models/midjourney-niji-8#vary-pan']);
  assert.deepEqual(catalog.map(model => sampleScenarios(model).filter(item => ['vary', 'pan'].includes(item.id)).length), [2, 2, 0]);
  for (const kind of ['vary', 'pan']) for (const code of Object.values(modelSamples(catalog[1], kind))) assert.match(code, new RegExp(`/images/${kind}`));
  const found = index.filter(item => item.title === '4K 超分');
  assert.deepEqual(found.map(item => item.path), ['/docs/models/midjourney#upscale']);
});
