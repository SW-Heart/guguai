import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { ensureDefaultModelRoutes } from '../lib/model-routes.mjs';
import { ensureDefaultImageRoutes, imageRouteHealth, imageRouteTaskFields, imageRouteUsable, listImageRoutes, selectImageRoute } from '../lib/image-routes.mjs';
import { generationFailureCode } from '../lib/generation-failure-code.mjs';
import { imageChannelFailure, nextImageRoute } from '../services/image-route-failover.mjs';
import { generationRetryAllowed, prepareGenerationRetry } from '../services/generation-retry.mjs';
import { createWjImageProvider } from '../providers/wj-image.mjs';

const names = ['WJ_IMAGE_KEY', 'YK_API_KEY'];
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
const model = 'gpt-image-2.6';
const steps = ['gpt-image-2.6-flare新', 'yk', 'gpt-image-2.6-sunburst-A', 'gpt-image-2新'];
const job = (prompt = '山') => ({ id:'t', type:'image', modelId:model, size:'16:9', quality:'1k', prompt, createdAt:new Date().toISOString(), ...imageRouteTaskFields(selectImageRoute(model)) });
const stepOf = task => task.imageUpstreamModelId || task.provider;

function routesUsed(task, error) {
  const used = [stepOf(task)];
  for (;;) {
    const next = nextImageRoute(task, error, { selectImageRoute, routeUsable:imageRouteUsable });
    if (!next) return used;
    assert.equal(prepareGenerationRetry(task, error, undefined, { hasNextRoute:true }), true);
    delete task.imageUpstreamModelId;
    Object.assign(task, imageRouteTaskFields(next));
    used.push(stepOf(task));
  }
}

test('WJ flare, YK, WJ sunburst and WJ GPT Image 2 are tried once each, then the job fails', () => {
  for (const [message, upstreamStatus] of [['502 Bad Gateway', 502], ['524', 524], ['rate limit', 429], ['请检查参考图片、编辑提示词和尺寸', 400], ['请核对张数和提示词长度', 400]]) {
    const task = job();
    const error = Object.assign(new Error(message), { upstreamStatus });
    assert.deepEqual(routesUsed(task, error), steps, message);
    assert.equal(generationRetryAllowed(task, error), false, message);
  }
});

test('a channel without access is left at once and counts as broken, unlike an unreadable reference image', () => {
  const error = Object.assign(new Error('403 图片服务授权暂不可用，请联系客服 (request id: 1)'), { upstreamStatus:403 });
  assert.equal(imageChannelFailure(error), 'fault');
  assert.deepEqual(routesUsed(job(), error), steps);
  for (const message of ['403 参考图无法访问', '参考图链接已过期', '404 图片无法下载']) {
    assert.equal(generationFailureCode({ error:message }), 'REFERENCE_UNAVAILABLE', message);
    assert.equal(imageChannelFailure(new Error(message)), '', message);
  }
});

test('a description too long for YK skips it on the way', () => {
  assert.deepEqual(routesUsed(job('山'.repeat(3001)), Object.assign(new Error('502'), { upstreamStatus:502 })), steps.filter(step => step !== 'yk'));
});

test('an unconfirmed submission or a refused description stays where it is', () => {
  for (const error of [Object.assign(new Error('fetch failed'), { submissionUncertain:true }), Object.assign(new Error('content policy violation'), { upstreamStatus:400 })]) {
    assert.deepEqual(routesUsed(job(), error), steps.slice(0, 1));
  }
});

test('the two routes production had end up in the chosen order', () => {
  sql("DELETE FROM image_model_routes WHERE id IN ('img-gpt-image-2-6-wj-flare', 'img-gpt-image-2-6-wj-last')").run();
  sql("UPDATE image_model_routes SET priority = CASE id WHEN 'img-gpt-image-2-6-yk' THEN 1 ELSE 2 END WHERE model_id = 'gpt-image-2.6'").run();
  ensureDefaultImageRoutes();
  assert.deepEqual(listImageRoutes().filter(route => route.modelId === model).map(route => [route.priority, route.upstreamModelId || route.provider]), steps.map((step, index) => [index + 1, step]));
});

test('only the "-A" models need converted sizes, with or without reference images', async () => {
  const sent = [];
  const provider = createWjImageProvider({ baseUrl:'https://wj.example', apiKey:'k', sleep:async () => {}, upstreamRequestErrorDetail:String, trackProviderSubmission:promise => promise,
    fetchJson:async (url, options) => { const body = JSON.parse(options.body); sent.push(body.size); return { data:[{ url:'https://cdn.example/a.png' }] }; } });
  for (const imageUpstreamModelId of steps.filter(step => step !== 'yk')) for (const refs of [[], ['https://cdn.example/r.png']]) for (const [size, quality] of [['16:9', '1k'], ['1:1', '4k']]) {
    await provider.createImage({ modelId:model, prompt:'山', size, quality, imageUpstreamModelId }, refs);
  }
  const listed = ['1536x864', '3840x3840'], converted = ['2048x1152', '4096x4096'];
  assert.deepEqual(sent, [listed, listed, converted, converted, listed, listed].flat());
});
