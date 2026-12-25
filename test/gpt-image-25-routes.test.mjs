import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, imageRouteHealth, imageRouteTaskFields, imageRouteUsable, listImageRoutes, selectImageRoute } from '../lib/image-routes.mjs';
import { GPT_IMAGE_25_WJ_MODELS, gptImage25WjSize } from '../lib/gpt-image-25.mjs';
import { nextImageRoute } from '../services/image-route-failover.mjs';
import { generationRetryAllowed, prepareGenerationRetry } from '../services/generation-retry.mjs';
import { createWjImageProvider } from '../providers/wj-image.mjs';

const names = ['WJ_IMAGE_KEY', 'TUZI_DEFAULT_API_KEY'];
const saved = names.map(name => [name, process.env[name]]);
after(() => { for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value; closeDatabase({ checkpoint:false }); });
beforeEach(() => {
  resetForTests();
  openDatabase({ file:':memory:' });
  for (const name of names) process.env[name] = 'test';
  ensureDefaultModelRoutes();
  ensureDefaultImageRoutes();
  for (const route of listImageRoutes()) imageRouteHealth.succeeded(route.id);
});
const model = 'gpt-image-2.5';
const job = (size = '2048x1152') => ({ id:'t', type:'image', modelId:model, size, prompt:'山', createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute(model, { size })) });

test('each WJ model is tried once in order, then the job fails', () => {
  for (const [message, upstreamStatus] of [['upstream HTTP 503', 503], ['rate limit', 429], ['图片请求未通过，请检查提示词、参考图片和尺寸参数', 400], ['请检查参考图片、编辑提示词和尺寸', 400], ['something odd', 500]]) {
    const task = job();
    const error = Object.assign(new Error(message), { upstreamStatus });
    const used = [task.imageUpstreamModelId];
    for (;;) {
      const next = nextImageRoute(task, error, { selectImageRoute, routeUsable:imageRouteUsable });
      if (!generationRetryAllowed(task, error, undefined, { hasNextRoute:Boolean(next) })) break;
      assert.ok(next, message);
      assert.equal(prepareGenerationRetry(task, error, undefined, { hasNextRoute:true }), true);
      delete task.imageUpstreamModelId;
      Object.assign(task, imageRouteTaskFields(next));
      used.push(task.imageUpstreamModelId);
    }
    assert.deepEqual(used, [...GPT_IMAGE_25_WJ_MODELS], message);
  }
});

test('an unconfirmed submission or a refused description does not move to another model', () => {
  for (const error of [Object.assign(new Error('fetch failed'), { submissionUncertain:true }), Object.assign(new Error('content policy violation'), { upstreamStatus:400 })]) {
    assert.equal(nextImageRoute(job(), error, { selectImageRoute, routeUsable:imageRouteUsable }), null);
  }
});

test('only sizes WJ lacks go to Tuzi, unless every WJ route is off', () => {
  for (const size of ['auto', '1024x2048', '3840x1920']) assert.equal(selectImageRoute(model, { size }).provider, 'tuzi');
  for (const route of listImageRoutes().filter(item => item.modelId === model && item.provider === 'wj')) for (let i = 0; i < 3; i++) imageRouteHealth.failed(route.id);
  assert.equal(selectImageRoute(model, { size:'2048x1152' }).provider, 'wj', 'paused WJ routes are still used before Tuzi');
  sql("UPDATE image_model_routes SET admin_enabled = 0 WHERE model_id = 'gpt-image-2.5' AND credential_id = 'wj-image'").run();
  assert.equal(selectImageRoute(model, { size:'2048x1152' }).provider, 'tuzi');
});

test('an existing database gets the WJ routes in front of Tuzi', () => {
  sql("DELETE FROM image_model_routes WHERE model_id = 'gpt-image-2.5' AND credential_id = 'wj-image'").run();
  sql("UPDATE image_model_routes SET priority = 1 WHERE id = 'img-gpt-image-2-5-default'").run();
  ensureDefaultImageRoutes();
  assert.deepEqual(listImageRoutes().filter(route => route.modelId === model).map(route => [route.priority, route.upstreamModelId || route.provider]), [...GPT_IMAGE_25_WJ_MODELS, 'tuzi'].map((name, index) => [index + 1, name]));
});

test('every GPT Image 2.5 size goes out as a size the WJ model accepts', async () => {
  const sizes = {
    '1024x1024':'1024x1024', '2048x2048':'2048x2048', '2880x2880':'3840x3840', '816x1232':'1024x1536', '1360x2048':'1360x2048', '2352x3520':'2560x3840',
    '1232x816':'1536x1024', '2048x1360':'2048x1360', '3520x2352':'3840x2560', '880x1184':'896x1152', '1552x2080':'1536x2048', '2336x3120':'2880x3840',
    '1184x880':'1152x896', '2080x1552':'2048x1536', '3120x2336':'3840x2880', '1360x768':'1536x864', '2048x1152':'2048x1152', '3536x1984':'3840x2160',
    '768x1360':'864x1536', '1152x2048':'1152x2048', '1984x3536':'2160x3840', '1120x896':'1280x1024', '1920x1536':'2560x2048', '3200x2560':'3840x3072',
    '896x1120':'1024x1280', '1536x1920':'2048x2560', '2560x3200':'3072x3840',
  };
  for (const [size, expected] of Object.entries(sizes)) assert.equal(gptImage25WjSize(size), expected, size);
  for (const size of ['auto', '720x1440', '1024x2048', '1920x3840', '1440x720', '2048x1024', '3840x1920']) assert.equal(gptImage25WjSize(size), '', size);
  const sent = [];
  const provider = createWjImageProvider({ baseUrl:'https://wj.example', apiKey:'k', sleep:async () => {}, upstreamRequestErrorDetail:String, trackProviderSubmission:promise => promise,
    fetchJson:async (url, options) => { const body = JSON.parse(options.body); sent.push([body.model, body.size]); return { data:[{ url:'https://cdn.example/a.png' }] }; } });
  for (const imageUpstreamModelId of GPT_IMAGE_25_WJ_MODELS) await provider.createImage({ modelId:model, prompt:'山', size:'1360x768', quality:'1k', imageUpstreamModelId }, []);
  assert.deepEqual(sent, [['gpt-image-2.5-flare新', '1536x864'], ['gpt-image-2.5-flare-A', '2048x1152'], ['gpt-image-2.5-sunburst-A', '2048x1152'], ['gpt-image-2新', '1536x864']]);
});
