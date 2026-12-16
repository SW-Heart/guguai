import { creditsToMicro, microToCredits } from '../lib/billing.mjs';
import { musicSongPrice } from '../lib/pricing.mjs';
import { generationRequestFingerprint } from '../lib/generation-service.mjs';
import { musicModels, musicPayload, musicSettings } from '../public/features/music/catalog.js';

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
    for (const key of ['quantity','musicMode','instrumental','title','style','exclude','vocalGender','styleWeight','weirdness']) {
      if (input[key] !== undefined && input[key] !== settings[key]) throw new Error('请检查音乐创作选项');
    }
    if (input.referenceAssetIds?.length || Object.values(input.referenceCounts || {}).some(Number)) throw new Error('音乐生成只能连接文字');
    request = musicPayload({ ...settings, modelId:model.id, prompt:typeof input.prompt === 'string' ? input.prompt : '' });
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

// One provider submission per pair. Keep the controlling job open until both outcomes are known.
export async function advanceMusicJob(task, { provider, second, save, deliver, now = Date.now }) {
  if (!task.providerTaskId) {
    if (task.musicStartedAt) throw new Error('音乐生成已中断，请重新生成');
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
      if (expired) task.musicFailures.push(id);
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
