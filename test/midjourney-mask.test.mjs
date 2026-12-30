import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { cutOutMask } from '../services/image-mask.mjs';
import { prepareGenerationRetry } from '../services/generation-retry.mjs';
import { createTtapiImageProvider } from '../providers/ttapi-image.mjs';
import { buildApiModelCatalog, normalizeImageRequest } from '../lib/api-catalog.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';

function picture(width, height, fill, area, type = 'image/png') {
  const canvas = createCanvas(width, height), context = canvas.getContext('2d');
  if (fill) { context.fillStyle = fill; context.fillRect(0, 0, width, height); }
  if (area === 'clear') context.clearRect(0, 0, width / 2, height / 2);
  else if (area) { context.fillStyle = area; context.fillRect(0, 0, width / 2, height / 2); }
  return canvas.toBuffer(type);
}
const photo = picture(300, 400, '#3366cc');
async function alphaOf(buffer, x, y) {
  const image = await loadImage(buffer), context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return [...context.getImageData(x, y, 1, 1).data];
}

test('a mask cuts its area out, marked with transparency or in white', async () => {
  for (const [name, mask] of [
    ['transparent', picture(300, 400, '#000', 'clear')],
    ['transparent on white', picture(300, 400, '#fff', 'clear')],
    ['black and white', picture(300, 400, '#000', '#fff')],
    ['another size, as JPEG', picture(150, 200, '#000', '#fff', 'image/jpeg')],
  ]) {
    const { buffer, ratio } = await cutOutMask(photo, mask);
    assert.equal(ratio, '3:4');
    assert.equal((await alphaOf(buffer, 40, 40))[3], 0, name);
    assert.deepEqual(await alphaOf(buffer, 250, 350), [0x33, 0x66, 0xcc, 255], name);
  }
  // Only the mask decides, not transparency the picture had before; WebP headers are read too.
  const { buffer } = await cutOutMask(picture(300, 400, '#3366cc', 'clear', 'image/webp'), picture(300, 400, '#fff', '#000'));
  assert.equal((await alphaOf(buffer, 40, 40))[3], 255);
  assert.equal((await alphaOf(buffer, 250, 350))[3], 0);
});

test('a large picture is reduced and unusable input is refused before it is drawn', async () => {
  const large = await cutOutMask(picture(2912, 1632, '#123'), picture(1456, 816, '#000', '#fff'));
  assert.deepEqual([large.ratio, large.width], ['16:9', 1536]);
  const huge = Buffer.from(photo); huge.writeUInt32BE(30_000, 16); huge.writeUInt32BE(40_000, 20);
  for (const [image, mask, param, message] of [
    [photo, picture(300, 400, '#000'), 'mask', /没有要重画的区域/],
    [photo, picture(300, 400, '#fff'), 'mask', /覆盖了整张图片/],
    [photo, picture(400, 400, '#000', '#fff'), 'mask', /宽高比例/],
    [picture(400, 500, '#123'), picture(400, 500, '#000', '#fff'), 'image', /支持的画幅/],
    [huge, photo, 'image', /像素过大/],
    [Buffer.from('not a picture'), photo, 'image', /无法读取/],
  ]) await assert.rejects(cutOutMask(image, mask), error => error.statusCode === 400 && error.apiParam === param && message.test(error.message));
});

test('the open platform takes one picture with its mask, in standard size', () => {
  const imageModels = Object.values(MIDJOURNEY_MODELS).map(({ id, label }) => ({ id, label }));
  const prices = Object.values(MIDJOURNEY_MODELS).flatMap(model => [...model.prices, ...(model.editPrices || [])].map(({ quality, credits }) => ({ modelId:model.id, quality, credits, yuan:credits / 10, unit:'request' })));
  const build = rows => buildApiModelCatalog({ imageModels, prices:rows, imageAspectRatios:['1:1', '3:4'] });
  for (const model of build(prices)) {
    const made = normalizeImageRequest(model, { prompt:'red dress' }, { referenceCount:1, masked:true });
    assert.deepEqual([made.input.modelId, made.input.midjourneyOptions.edit, made.input.midjourneyOptions.masked, made.params.mask, made.params.edit], [model.id, true, true, true, undefined]);
    for (const [body, referenceCount, param] of [[{}, 0, 'image'], [{}, 2, 'image'], [{ prompt:'a --edit https://1.1.1.1/a.png' }, 1, 'image'], [{ resolution:'2k' }, 1, 'resolution'], [{ tile:true }, 1, 'tile'], [{ draft:true }, 1, 'draft']]) {
      assert.throws(() => normalizeImageRequest(model, { prompt:'red dress', ...body }, { referenceCount, masked:true }), error => error.apiParam === param, param);
    }
  }
  const [closed] = build(prices.filter(row => !/改图/.test(row.quality)));
  assert.throws(() => normalizeImageRequest(closed, { prompt:'red dress' }, { referenceCount:1, masked:true }), error => error.apiParam === 'mask');
});

const task = modelId => ({ modelId, prompt:'red dress', midjourneyOptions:{ aspectRatio:'3:4', version:MIDJOURNEY_MODELS[modelId].version, quality:'', resolution:'1k', stylize:200, edit:true, masked:true, styleReferenceCount:1 } });
const cut = 'https://r2.example/cut.png', style = 'https://r2.example/style.png';
function setup(fetchJson) {
  return createTtapiImageProvider({
    baseUrl:'https://ttapi.example', apiKey:'key', fetchJson, sleep:async () => {}, trackProviderSubmission:promise => promise,
    videoPollRemainingMs:() => 60_000, videoPollRequestSignal:() => AbortSignal.timeout(1_000), videoPollTimeoutError:() => new Error('timeout'), videoPollStartedAt:() => Date.now(), imageMaxPollDurationMs:60_000,
    notifyVideoProgress:async () => {}, upstreamRequestErrorDetail:error => error.message, errorMessage:(value, fallback) => value || fallback,
  });
}
const copies = [1, 2, 3, 4].map(n => `https://cdn1.ttapi.io/${n}.png`), originals = [0, 1, 2, 3].map(n => `https://cdn.midjourney.com/x/0_${n}.png`);

test('the cut-out picture goes to the redrawing API and its copies are waited for', async () => {
  for (const [modelId, version] of [['midjourney', '--v 8.2'], ['midjourney-v8.2', '--v 8.2'], ['midjourney-niji-8', '--niji 8']]) {
    let polls = 0;
    const provider = setup(async (url, options) => {
      if (options.method === 'POST') {
        assert.equal(url, 'https://ttapi.example/midjourney/image-edits/submit');
        const { prompt, ...rest } = JSON.parse(options.body);
        assert.deepEqual(rest, { mode:'fast', image:cut, type:'edit' });
        assert.equal(prompt, `red dress --s 200 --sref ${style} ${version}`);
        return { status:'SUCCESS', data:{ jobId:'job-1' } };
      }
      assert.equal(url, 'https://ttapi.example/midjourney/image-edits/fetch?jobId=job-1');
      return { status:'SUCCESS', data:{ images:originals, cdnImages:++polls < 3 ? originals : copies, finishTime:new Date().toISOString() } };
    });
    const result = await provider.createImage(task(modelId), [cut, style]);
    assert.deepEqual([result.urls, result.url, polls], [copies, copies[0], 3]);
  }
});

test('each retry of a masked edit uses the next speed mode, turbo last, and other edits stay in fast', async () => {
  const sent = [];
  let relaxOpen = true;
  const provider = setup(async (url, options) => { sent.push([url.split('/').at(-2), JSON.parse(options.body).mode]); if (!relaxOpen && sent.at(-1)[1] === 'relax') throw Object.assign(new Error('400 No available accounts.'), { upstreamStatus:400 }); return { status:'SUCCESS', data:{ jobId:'job-1' } }; });
  const job = task('midjourney-v8.2');
  Object.assign(job, { type:'image', provider:'ttapi', imageRouteId:'img-midjourney-edit', createdAt:new Date().toISOString() });
  let retried = true;
  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal(retried, true);
    await provider.createImage(job, [cut, style], { deferPolling:true });
    retried = prepareGenerationRetry(job, Object.assign(new Error('Execution error, system exception.'), { upstreamTerminal:true }));
  }
  assert.equal(retried, false);
  assert.deepEqual(sent, ['fast', 'relax', 'fast', 'turbo'].map(mode => ['image-edits', mode]));
  relaxOpen = false;
  job.generationRetryCount = 1;
  await provider.createImage(job, [cut, style], { deferPolling:true });
  assert.deepEqual(sent.slice(-2).map(([, mode]) => mode), ['relax', 'fast'], 'without relax accounts the same attempt goes on in fast');
  const plain = task('midjourney-v8.2');
  plain.midjourneyOptions.masked = false; plain.generationRetryCount = 1;
  await provider.createImage(plain, [cut, style], { deferPolling:true });
  assert.deepEqual(sent.at(-1), ['v1', 'fast']);
});

test('pictures that never become downloadable fail the job instead of being handed over', async () => {
  const provider = setup(async () => ({ status:'SUCCESS', data:{ images:originals, cdnImages:originals, finishTime:new Date(Date.now() - 120_000).toISOString() } }));
  await assert.rejects(provider.pollImage('job-1', {}, Date.now(), { masked:true }), error => error.upstreamTerminal && /可下载/.test(error.message));
  const early = setup(async () => ({ status:'SUCCESS', data:{ images:originals, cdnImages:originals, finishTime:new Date().toISOString() } }));
  assert.equal((await early.pollImage('job-1', {}, Date.now(), { masked:true, pollOnce:true })).pending, true);
});
