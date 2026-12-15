import assert from 'node:assert/strict';
import test from 'node:test';
import { createConcurrencyLimit, uploadBusyMessage, uploadFailedMessage, uploadToCloud, uploadWaitMs } from '../desktop/cloud-upload.mjs';

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers:{ 'Content-Type':'application/json', ...headers } });
const intent = id => ({ uploadId:id, assetId:`asset-${id}`, method:'PUT', uploadUrl:`https://storage.test/${id}`, headers:{ 'Content-Type':'image/png' } });

// A fake server: `init` answers come from a queue, everything else is recorded.
function fakeServer({ inits, complete = id => json(201, { id:`asset-${id}` }) }) {
  const calls = [];
  const request = async (pathname, init = {}) => {
    calls.push(`${init.method || 'GET'} ${pathname}`);
    if (pathname === '/api/files/uploads/init') {
      const next = inits.shift();
      if (next instanceof Error) throw next;
      return next;
    }
    const cancel = pathname.match(/uploads\/([^/]+)\/cancel$/);
    if (cancel) return json(200, { uploadId:cancel[1], status:'cancelled' });
    const done = pathname.match(/uploads\/([^/]+)\/complete$/);
    if (done) return complete(done[1]);
    throw new Error(`unexpected ${pathname}`);
  };
  return { calls, request };
}

const base = { payload:'{}', body:new Blob(['png']), sleep:async () => {} };

test('a failed transfer releases its upload and retries with a fresh link', async () => {
  const server = fakeServer({ inits:[json(201, intent('u1')), json(201, intent('u2'))] });
  const puts = [];
  const put = async url => { puts.push(url); return puts.length === 1 ? new Response(null, { status:403 }) : new Response(null, { status:200 }); };
  const result = await uploadToCloud({ ...base, request:server.request, put });
  assert.deepEqual(result, { asset:{ id:'asset-u2' }, reused:false });
  assert.deepEqual(puts, ['https://storage.test/u1', 'https://storage.test/u2']);
  assert.deepEqual(server.calls, [
    'POST /api/files/uploads/init',
    'POST /api/files/uploads/u1/cancel',
    'POST /api/files/uploads/init',
    'POST /api/files/uploads/u2/complete',
  ]);
});

test('a dropped connection is retried, then reported in plain words with every upload released', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const server = fakeServer({ inits:ids.map(id => json(201, intent(id))) });
  const put = async () => { throw new TypeError('net::ERR_CONNECTION_RESET'); };
  const waits = [];
  await assert.rejects(uploadToCloud({ ...base, request:server.request, put, sleep:async ms => { waits.push(ms); } }), error => error.message === uploadFailedMessage && !/\d{3}|ERR_/.test(error.message) && /ERR_CONNECTION_RESET/.test(error.detail));
  assert.deepEqual(server.calls.filter(call => call.endsWith('/cancel')), ids.map(id => `POST /api/files/uploads/${id}/cancel`));
  // About half a minute in total, enough to outlast a brief network drop.
  assert.deepEqual(waits, [1500, 4000, 10000, 20000]);
});

test('a network drop that clears within half a minute never reaches the user', async () => {
  const server = fakeServer({ inits:['a', 'b', 'c', 'd'].map(id => json(201, intent(id))) });
  let puts = 0;
  const put = async () => { puts += 1; if (puts < 4) throw new TypeError('fetch failed'); return new Response(null, { status:200 }); };
  const result = await uploadToCloud({ ...base, request:server.request, put });
  assert.equal(result.asset.id, 'asset-d');
});

test('a Chromium network error is retried once on the second network stack', async () => {
  const server = fakeServer({ inits:[json(201, intent('h2'))] });
  const fallbackCalls = [];
  const put = async () => { throw new TypeError('net::ERR_HTTP2_PROTOCOL_ERROR'); };
  const putFallback = async (url, init) => { fallbackCalls.push([url, init.method]); return new Response(null, { status:200 }); };
  const result = await uploadToCloud({ ...base, request:server.request, put, putFallback });
  assert.equal(result.asset.id, 'asset-h2');
  assert.deepEqual(fallbackCalls, [['https://storage.test/h2', 'PUT']]);
});

test('errors that are not from Chromium do not use the second network stack', async () => {
  const server = fakeServer({ inits:[json(201, intent('x')), json(201, intent('y'))] });
  let puts = 0;
  const put = async () => { puts += 1; if (puts === 1) throw new Error('连接超时，请稍后重试'); return new Response(null, { status:200 }); };
  const result = await uploadToCloud({ ...base, request:server.request, put, putFallback:async () => assert.fail('no fallback') });
  assert.equal(result.asset.id, 'asset-y');
});

test('a full upload queue on the server is waited out quietly', async () => {
  const busy = () => json(429, { error:'未完成上传数量过多，请先完成或稍后重试' });
  const server = fakeServer({ inits:[busy(), busy(), json(201, intent('ok'))] });
  const waits = [];
  const result = await uploadToCloud({ ...base, request:server.request, put:async () => new Response(null, { status:200 }), sleep:async ms => { waits.push(ms); } });
  assert.equal(result.asset.id, 'asset-ok');
  assert.deepEqual(waits, [2000, 5000]);
});

test('the server Retry-After decides how long to wait, so a used-up minute allowance still succeeds', async () => {
  const limited = () => json(429, { error:'上传请求过于频繁，请稍后再试' }, { 'Retry-After':'48' });
  const server = fakeServer({ inits:[limited(), json(201, intent('later'))] });
  const waits = [];
  const result = await uploadToCloud({ ...base, request:server.request, put:async () => new Response(null, { status:200 }), sleep:async ms => { waits.push(ms); } });
  assert.equal(result.asset.id, 'asset-later');
  assert.deepEqual(waits, [48000]);
});

test('waiting stops after the budget with a short message instead of a status code', async () => {
  const server = fakeServer({ inits:Array.from({ length:20 }, () => json(429, { error:'正在上传的素材较多，请稍后重试' }, { 'Retry-After':'3' })) });
  const waits = [];
  await assert.rejects(uploadToCloud({ ...base, request:server.request, put:async () => assert.fail('no transfer'), sleep:async ms => { waits.push(ms); }, waitBudgetMs:10_000 }), { message:uploadBusyMessage });
  assert.deepEqual(waits, [3000, 3000, 3000]);
});

test('wait time honours Retry-After, caps it, and falls back to a growing pause', () => {
  assert.equal(uploadWaitMs(json(429, {}, { 'Retry-After':'7' }), 0), 7000);
  assert.equal(uploadWaitMs(json(429, {}, { 'Retry-After':'600' }), 0), 60000);
  assert.equal(uploadWaitMs(json(429, {}), 0), 2000);
  assert.equal(uploadWaitMs(json(429, {}), 9), 20000);
});

test('a file the server refuses is not retried and keeps the server wording', async () => {
  const server = fakeServer({ inits:[json(413, { error:'单张图片不能超过 20 MB' })] });
  await assert.rejects(uploadToCloud({ ...base, request:server.request, put:async () => assert.fail('no transfer') }), { message:'单张图片不能超过 20 MB' });
  assert.deepEqual(server.calls, ['POST /api/files/uploads/init']);
});

test('an already uploaded file is reused without sending it again', async () => {
  const server = fakeServer({ inits:[json(200, { mode:'reuse', asset:{ id:'existing' } })] });
  const result = await uploadToCloud({ ...base, request:server.request, put:async () => assert.fail('no transfer') });
  assert.deepEqual(result, { asset:{ id:'existing' }, reused:true });
});

test('switching workspace mid-upload releases the upload and keeps the original error', async () => {
  const server = fakeServer({ inits:[json(201, intent('w'))] });
  let active = true;
  const put = async () => { active = false; return new Response(null, { status:200 }); };
  const checkActive = () => { if (!active) throw new Error('本地工作区已切换，请重试'); };
  await assert.rejects(uploadToCloud({ ...base, request:server.request, put, checkActive }), { message:'本地工作区已切换，请重试' });
  assert.ok(server.calls.includes('POST /api/files/uploads/w/cancel'));
  assert.ok(!server.calls.some(call => call.endsWith('/complete')));
});

test('a file that fails verification is not retried', async () => {
  const server = fakeServer({
    inits:[json(201, intent('bad'))],
    complete:() => json(422, { error:'这个文件不是可识别的图片、视频或音频，请转存为常见格式后重新上传' }),
  });
  await assert.rejects(uploadToCloud({ ...base, request:server.request, put:async () => new Response(null, { status:200 }) }), /不是可识别/);
  assert.equal(server.calls.filter(call => call.endsWith('/init')).length, 1);
});

test('the concurrency limit runs at most two uploads at a time', async () => {
  const run = createConcurrencyLimit(2);
  let active = 0, peak = 0;
  const task = () => run(async () => { active += 1; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 5)); active -= 1; });
  await Promise.all(Array.from({ length:6 }, task));
  assert.equal(peak, 2);
  await assert.rejects(run(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await run(async () => 'next'), 'next');
});
