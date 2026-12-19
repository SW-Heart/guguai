import { creditsToMicro, microToCredits } from '../lib/billing.mjs';
import { musicSongPrice } from '../lib/pricing.mjs';
import { generationRequestFingerprint } from '../lib/generation-service.mjs';
import { musicModels, musicPayload, musicSettings } from '../public/features/music/catalog.js';

// One AI lyrics request costs a fixed price, in the app and through the API.
export const LYRICS_CREDITS = 1;

// The music service silently drops a song whose excluded styles run past 255
// characters (counted as characters, not bytes), so refuse it before charging.
export const MUSIC_EXCLUDE_MAX = 255;

// Songs of one request get stable IDs from the request's idempotency key, so a
// retried request finds the same records. The API reads its tasks back by them.
export function musicGenerationIds(userId, generationRequestId, quantity, fingerprint = generationRequestFingerprint) {
  const id = fingerprint({ userId, generationRequestId, type:'music' });
  return Array.from({ length:quantity }, (_, index) => index === 0 ? id : fingerprint({ type:'music-output', id, index }));
}

export function musicQuote(input, pricing, enabled) {
  if (!enabled) throw Object.assign(new Error('音乐服务暂不可用，请稍后重试'), { statusCode:503 });
  const model = musicModels.find(item => item.id === input.modelId);
  let request;
  try {
    if (!model) throw new Error('请选择可用的音乐模型');
    const settings = musicSettings(input);
    for (const key of ['quantity','musicMode','instrumental','title','style','exclude','vocalGender','styleWeight','weirdness','musicAction','audioWeight','continueAt']) {
      if (input[key] !== undefined && input[key] !== settings[key]) throw new Error('请检查音乐创作选项');
    }
    const ids = input.referenceAssetIds ?? [];
    if (!Array.isArray(ids) || ids.length > 1 || ids.some(id => typeof id !== 'string' || !id.trim())) throw new Error('请选择一段参考音频');
    const counts = input.referenceCounts || {};
    if (Number(counts.image) || Number(counts.video) || (counts.audio != null && counts.audio !== ids.length)) throw new Error('只能使用一段参考音频');
    if (ids.length && settings.musicMode !== 'custom') throw new Error('请切换到自定义创作后使用参考音频');
    if (!ids.length && (settings.musicAction || settings.audioWeight != null || settings.continueAt != null)) throw new Error('请先选择参考音频');
    const attachments = ids.map(id => ({id, kind:'audio'}));
    request = musicPayload({ ...settings, attachments, modelId:model.id, prompt:typeof input.prompt === 'string' ? input.prompt : '' });
    if ((request.exclude?.length || 0) > MUSIC_EXCLUDE_MAX) throw new Error(`排除风格最多 ${MUSIC_EXCLUDE_MAX} 字，请精简后重试`);
  } catch (error) {
    throw Object.assign(error, { statusCode:400 });
  }
  const unitPriceMicro = creditsToMicro(musicSongPrice(pricing, model.id));
  const costMicro = unitPriceMicro * request.quantity;
  const credits = microToCredits(costMicro);
  return { request, credits, costMicro, priceVersion:`music-${pricing.version}-${model.id}-${request.quantity}-${unitPriceMicro}`,
    snapshot:{ version:pricing.version, contentType:'audio', billingUnit:'song', quantity:1,
      unitPriceMicro, unitPrice:microToCredits(unitPriceMicro), totalMicro:unitPriceMicro, total:microToCredits(unitPriceMicro) } };
}

// The same poll error this many times in a row means the song will not come
// back usable, so the request fails and is refunded instead of waiting out
// the full 20 minutes.
export const MUSIC_POLL_ERROR_LIMIT = 6;

// One provider submission per pair. Keep the controlling job open until both outcomes are known.
export async function advanceMusicJob(task, { provider, second, save, deliver, now = Date.now }) {
  if (!task.providerTaskId) {
    if (task.musicStartedAt) throw new Error('音乐生成已中断，请重新生成');
    if (task.musicUploadId && !task.musicReferenceClipId) {
      if (now() - Date.parse(task.musicUploadAt) > 10 * 60_000) throw new Error('参考音频处理超时');
      let uploaded;
      try {
        uploaded = await provider.pollUpload(task.musicUploadId);
        task.pollFailureCount = 0;
      } catch (error) {
        if ((task.pollFailureCount || 0) >= 3) throw error;
        task.pollFailureCount = (task.pollFailureCount || 0) + 1;
        return;
      }
      if (uploaded.pending) return;
      if (!uploaded.clipId) throw new Error('这段音频可能包含已发行的歌曲或歌词，请换一段原创音乐');
      task.musicReferenceClipId = uploaded.clipId;
    }
    task.musicStartedAt = new Date(now()).toISOString();
    await save(task);
    task.musicIds = await provider.submit(task);
    task.providerTaskId = task.musicIds[0];
    task.submittedAt = new Date(now()).toISOString();
    await save(task);
    second.status = 'running';
    await save(second);
    return;
  }
  const expired = now() - Date.parse(task.submittedAt) > 20 * 60_000;
  task.musicFailures ||= [];
  for (const id of task.musicIds) {
    if (second.providerTaskId === id || task.musicFailures.includes(id)) continue;
    try {
      const result = await provider.poll(id);
      if (task.musicPollErrors) delete task.musicPollErrors[id];
      if (result.pending && !expired) continue;
      if (result.failed || result.pending) {
        task.musicFailures.push(id);
        continue;
      }
      const output = (task.musicIds.length === 2 || task.pricingSnapshot?.billingUnit === 'song') && !second.assetId ? second : task;
      await deliver(output, result);
      output.providerTaskId = id;
      output.musicClipId = result.clipId;
      if (result.coverUrl) output.musicCoverUrl = result.coverUrl;
      // Kept on the record for admin troubleshooting only; publicGeneration is allow-listed.
      if (result.audioUrl) output.musicSourceUrl = result.audioUrl;
      output.title = result.title || task.title || '原创音乐';
      output.status = 'completed';
      output.finishedAt = new Date(now()).toISOString();
      if (output === second) await save(output);
    } catch (error) {
      if (error.code === 'GENERATION_JOB_LEASE_LOST') throw error;
      const message = String(error?.message || error).slice(0, 300);
      const previous = task.musicPollErrors?.[id];
      const count = previous?.message === message ? previous.count + 1 : 1;
      task.musicPollErrors = { ...task.musicPollErrors, [id]:{ message, count } };
      task.lastPollError = message;
      task.lastPollErrorAt = new Date(now()).toISOString();
      console.warn('[music] poll failed', { generationId:task.id, providerTaskId:id, count, message });
      if (expired || count >= MUSIC_POLL_ERROR_LIMIT) task.musicFailures.push(id);
      else task.pollFailureCount = (task.pollFailureCount || 0) + 1;
    }
  }
  if (task.assetId) {
    if (!second.assetId) {
      second.status = 'failed';
      second.finishedAt = new Date(now()).toISOString();
      await save(second);
    }
    return;
  }
  if (task.musicFailures.length + Number(Boolean(second.assetId)) === task.musicIds.length) {
    throw Object.assign(new Error('音乐未能完整生成'), { upstreamTerminal:true });
  }
}
