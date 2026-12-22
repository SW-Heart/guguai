// One-off: offers 4K on Midjourney pictures drawn by Tuzi before 4K existed.
// Reads each job back from the channel (free) and marks only those still
// there. Dry run by default; pass --execute to write. Safe to run again.
//
//   node --env-file=.env scripts/backfill-image-4k.mjs [--execute]
import { closeDatabase, openDatabase, sql } from '../lib/db.mjs';
import { MIDJOURNEY_MODELS } from '../lib/midjourney-models.mjs';
import { routeCredential } from '../lib/model-routes.mjs';
import { createProviderTransport } from '../providers/transport.mjs';
import { createTuziMidjourneyProvider } from '../providers/tuzi-midjourney.mjs';
import { backfillImage4k } from '../services/image-4k.mjs';

const execute = process.argv.includes('--execute');
// The adapter logs words of user prompts here; only the totals are wanted.
console.warn = () => {};

openDatabase();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorMessage = (value, fallback) => typeof value === 'string' && value ? value : value?.message || fallback;
const transport = createProviderTransport({ errorMessage, videoProgress:() => 0, sleep });
const providers = new Map();
function providerFor(task) {
  const apiKey = routeCredential(task.imageRouteCredentialId);
  if (!apiKey) throw new Error('线路的 API Key 尚未配置');
  const key = `${task.imageRouteBaseUrl}\n${task.imageRouteCredentialId}`;
  if (!providers.has(key)) providers.set(key, createTuziMidjourneyProvider({
    ...transport, baseUrl:task.imageRouteBaseUrl, apiKey, sleep, errorMessage, imageMaxPollDurationMs:30_000,
    videoPollRemainingMs:(startedAt, max) => Math.max(0, max - (Date.now() - startedAt)),
    videoPollRequestSignal:() => AbortSignal.timeout(30_000),
    videoPollTimeoutError:() => new Error('查询超时'), videoPollStartedAt:() => Date.now(),
  }));
  return providers.get(key);
}

const models = Object.values(MIDJOURNEY_MODELS).filter(model => model.upscale4k).map(model => model.id);
const groups = sql(`
  SELECT doc_json FROM generations
  WHERE provider = 'tuzi' AND status = 'completed' AND model_id IN (${models.map(() => '?').join(',')})
    AND json_extract(doc_json, '$.midjourneyOutputIndex') = 0
    AND json_extract(doc_json, '$.midjourney4kSource') IS NULL
  ORDER BY created_at`).all(...models).map(row => JSON.parse(row.doc_json));
console.log(`${execute ? '模式：写入' : '模式：只检查，不写入'}；待检查 ${groups.length} 组${groups.length ? `，${groups[0].createdAt} 至 ${groups.at(-1).createdAt}` : ''}`);

const readRow = sql('SELECT doc_json FROM generations WHERE id = :id AND user_id = :userId');
// Touches this one field, so a change the running server makes meanwhile stays.
const write = sql(`
  UPDATE generations SET doc_json = json_set(doc_json, '$.midjourney4kSource', json(:source))
  WHERE id = :id AND user_id = :userId AND status = 'completed' AND json_extract(doc_json, '$.midjourney4kSource') IS NULL`);
const counts = await backfillImage4k({
  groups,
  outputs:task => (task.midjourneyOutputIds || []).map(id => readRow.get({ id, userId:task.ownerId })).filter(Boolean).map(row => JSON.parse(row.doc_json)),
  readJob:async task => providerFor(task).pollImage(task.providerTaskId, {}, Date.now(), { immediate:true, pollOnce:true }),
  mark:(picture, source) => !execute || write.run({ id:picture.id, userId:picture.ownerId, source:JSON.stringify(source) }).changes === 1,
});
console.log(`可超分 ${counts.groups} 组、${counts.pictures} 张${execute ? '，已补上' : ''}；不支持 ${counts.unsupported} 组，原任务已失效或查不到 ${counts.missing} 组`);
closeDatabase({ checkpoint:false });
