import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { closeDatabase, openDatabase, resetForTests, sql } from '../lib/db.mjs';
import { insertUser, saveGenerationRecord } from '../lib/store.mjs';

const script = fileURLToPath(new URL('../scripts/backfill-image-4k.mjs', import.meta.url));

test('pictures drawn before 4K existed get the button when their job is still there', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gugu-4k-backfill-'));
  const file = path.join(dir, 'studio.db');
  const asked = [];
  const upstream = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const id = req.url.split('/').at(-2);
    res.setHeader('Content-Type', 'application/json');
    if (id === 'lost') { res.statusCode = 400; res.end(JSON.stringify({ description:'task_no_found' })); return; }
    res.end(JSON.stringify({ status:'SUCCESS', imageUrl:'https://img.example/grid.png', imageUrls:[1, 2, 3, 4].map(n => ({ url:`https://img.example/${n}.png` })), buttons:[1, 2, 3, 4].map(n => ({ label:`U${n}`, customId:`pick-${n}` })) }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => { upstream.close(); closeDatabase(); resetForTests(); rmSync(dir, { recursive:true, force:true }); });

  const at = '2026-12-22T01:00:00.000Z';
  const load = id => JSON.parse(sql('SELECT doc_json FROM generations WHERE id = :id').get({ id }).doc_json);
  openDatabase({ file });
  insertUser({ id:'u', username:'backfill_user', role:'user', salt:'s', passwordHash:'h', createdAt:at, updatedAt:at });
  const group = (name, extra = {}, pictures = {}) => {
    const ids = [0, 1, 2, 3].map(index => `${name}-${index}`);
    ids.forEach((id, index) => saveGenerationRecord('u', {
      id, ownerId:'u', type:'image', status:'completed', provider:'tuzi', modelId:'midjourney', prompt:'a cat', midjourneyOptions:{ version:'9' },
      imageRouteId:'route', imageRouteVersion:2, imageRouteAdapter:'tuzi-image', imageRouteBaseUrl:`http://127.0.0.1:${upstream.address().port}`, imageRouteCredentialId:'tuzi-image',
      providerTaskId:index ? '' : name, midjourneyOutputIndex:index, midjourneyOutputIds:ids, createdAt:at, updatedAt:at, ...extra, ...pictures[index],
    }));
  };
  group('kept', {}, { 2:{ userDeleted:true }, 3:{ status:'failed' } });
  group('v82', { modelId:'midjourney-v8.2' });
  group('lost');
  group('draft', { midjourneyOptions:{ version:'9', draft:true } });
  group('typed', { prompt:'a cat --draft' });
  group('niji', { modelId:'midjourney-niji-8' });
  group('backup', { provider:'ttapi', imageRouteAdapter:'ttapi-image' });
  const before = load('kept-1');
  closeDatabase();

  const run = async (...args) => (await promisify(execFile)(process.execPath, [script, ...args], {
    env:{ PATH:process.env.PATH, NODE_ENV:'test', DATA_DIR:dir, TUZI_DEFAULT_API_KEY:'test-key' },
  })).stdout;
  const marked = () => { openDatabase({ file }); const rows = sql("SELECT id FROM generations WHERE json_extract(doc_json, '$.midjourney4kSource') IS NOT NULL ORDER BY id").all().map(row => row.id); closeDatabase(); return rows; };

  assert.match(await run(), /只检查，不写入[\s\S]*可超分 2 组、6 张；不支持 2 组，原任务已失效或查不到 1 组/);
  assert.deepEqual(marked(), []);
  assert.match(await run('--execute'), /可超分 2 组、6 张，已补上/);
  assert.deepEqual(marked(), ['kept-0', 'kept-1', 'v82-0', 'v82-1', 'v82-2', 'v82-3']);
  assert.ok(asked.every(line => line.startsWith('GET ')), 'jobs are only read, never submitted');

  openDatabase({ file });
  const { midjourney4kSource, ...rest } = load('kept-1');
  assert.deepEqual(rest, before, 'nothing else on the record changes');
  assert.deepEqual([midjourney4kSource.taskId, midjourney4kSource.index, midjourney4kSource.route.imageRouteId, midjourney4kSource.route.imageRouteCredentialId], ['kept', 1, 'route', 'tuzi-image']);
  closeDatabase();
  assert.match(await run('--execute'), /待检查 3 组[\s\S]*可超分 0 组、0 张/);
});
