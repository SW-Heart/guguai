import { parseMidjourneyPrompt } from '../providers/midjourney-prompt.mjs';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { visibleGenerationPrompt } from '../lib/drama-style.mjs';
import { IMAGE_4K_CREDITS, IMAGE_4K_MODEL_ID, IMAGE_4K_PRICE_QUALITY } from '../public/features/generation/image-4k.js';

const maxAttempts = 50;

function httpError(statusCode, message, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

/** Draft pictures can only be looked at; the mode may also be typed into the description. */
export const isMidjourneyDraft = task => Boolean(task?.midjourneyOptions?.draft || parseMidjourneyPrompt(task?.prompt).switches.has('draft'));

/**
 * Whether the pictures of a finished job can be upscaled to 4K. Only the job
 * itself is asked here, once, when it completes. The channel lists the same
 * buttons for every job, so its answer alone is not enough: drafts and Niji 8
 * have them too but never reach 4K. Apilio only doubles a picture, once, which
 * makes 2.7K of the standard ones it draws.
 */
export function supports4k(task, result) {
  return Boolean(task?.imageRouteAdapter !== 'apilio-image' && result?.upscalable && midjourneyModel(task?.modelId)?.upscale4k && !isMidjourneyDraft(task)
    // Only the redrawn area of it was kept.
    && !task.midjourneyOptions?.masked);
}

/** What a later upscale needs to reach the job that drew the picture. */
export function image4kJob(task) {
  return {
    taskId:task.providerTaskId,
    route:Object.fromEntries(['provider', 'imageRouteId', 'imageRouteVersion', 'imageRouteAdapter', 'imageRouteBaseUrl', 'imageRouteCredentialId', 'imageUpstreamModelId'].filter(key => task[key] !== undefined).map(key => [key, task[key]])),
  };
}

/** How often the first channel of a 4K copy is tried before the one that drew the picture takes over. */
export const IMAGE_4K_FIRST_ROUTE_ATTEMPTS = 2;

/**
 * Hands a failed 4K copy back to the channel that drew its picture; false when
 * it stays where it is. Called before the failed attempt is recorded.
 */
export function image4kNeedsDrawingRoute(task, error) {
  const drawn = task?.image4k?.drawnRoute;
  if (!drawn || task.imageRouteId === drawn.imageRouteId || error.submissionUncertain) return false;
  const attempts = (task.generationAttempts || []).filter(attempt => attempt.imageRouteId === task.imageRouteId).length + 1;
  return attempts >= IMAGE_4K_FIRST_ROUTE_ATTEMPTS || Boolean(error.upscaleGone || error.pollTimedOut) || [401, 402, 403].includes(Number(error.upstreamStatus));
}

export function useDrawingRoute(task) {
  // The picture is picked again: a pick made in the other mode may not be known here.
  const { drawnRoute, pickedTaskId, ...image4k } = task.image4k;
  delete task.imageUpstreamModelId;
  Object.assign(task, drawnRoute, { image4k });
}

/**
 * Offers 4K on pictures drawn before it existed. Every job is read back from
 * its channel first, so no button appears on one that is no longer there.
 * `groups` holds the lead record of each group; `outputs` lists its pictures.
 */
export async function backfillImage4k({ groups, outputs, readJob, mark }) {
  const counts = { groups:0, unsupported:0, missing:0, pictures:0 };
  for (const task of groups) {
    if (task.imageRouteAdapter !== 'tuzi-image' || !task.imageRouteId || !task.providerTaskId || !supports4k(task, { upscalable:true })) { counts.unsupported += 1; continue; }
    const result = await readJob(task).catch(() => null);
    if (!result || result.pending) { counts.missing += 1; continue; }
    if (!supports4k(task, result)) { counts.unsupported += 1; continue; }
    counts.groups += 1;
    for (const picture of outputs(task)) {
      if (picture.status !== 'completed' || picture.userDeleted || picture.midjourney4kSource) continue;
      if (mark(picture, { ...image4kJob(task), index:Number(picture.midjourneyOutputIndex) || 0 })) counts.pictures += 1;
    }
  }
  return counts;
}

export function createImage4kService({
  findGeneration, saveGeneration, findAsset, enqueueGenerationJob, chargeGenerationMicro, walletOf,
  currentPricing, pricingSnapshot, creditsToMicro, modelPrice, discountedSnapshot, discountEntryFields, modelDiscountBp,
  publicGeneration, safeId, available, firstRoute = () => null, now = () => new Date().toISOString(),
} = {}) {
  /** Safe to call for every task in a list: reads only the task itself. */
  function eligible(task) {
    return Boolean(task?.midjourney4kSource && !task.midjourney4kGone && task.type === 'image' && task.status === 'completed'
      && !task.userDeleted && available());
  }

  function price(userId) {
    const pricing = currentPricing();
    const credits = Number(modelPrice(pricing, IMAGE_4K_MODEL_ID, IMAGE_4K_PRICE_QUALITY, IMAGE_4K_CREDITS));
    return discountedSnapshot(pricingSnapshot({ ...pricing, imagePerRequestMicro:creditsToMicro(credits) }, 'image', 1), modelDiscountBp(userId, IMAGE_4K_MODEL_ID, IMAGE_4K_PRICE_QUALITY));
  }

  // A finished result whose file was never saved and has since expired is gone.
  function stillUsable(userId, task) {
    if (task.userDeleted || task.status === 'failed') return false;
    if (task.status !== 'completed') return true;
    const asset = task.assetId && findAsset(userId, task.assetId);
    return Boolean(asset && asset.remoteStatus !== 'expired');
  }

  /**
   * Starts the 4K upscale of one picture, or returns the one it already has.
   * IDs follow from the source picture, so a double click or a repeated
   * request finds the same record and can never charge twice.
   */
  async function create({ user, scope, sourceGenerationId, maxCostMicro = Infinity, taskExtras = {} }) {
    const source = findGeneration(user.id, safeId(sourceGenerationId), scope);
    if (!source || source.userDeleted) throw httpError(404, '图片不存在，请刷新后重试');
    let id = '';
    for (let attempt = 1; attempt <= maxAttempts && !id; attempt++) {
      const candidate = `${source.id}-4k${attempt === 1 ? '' : `-${attempt}`}`;
      const existing = findGeneration(user.id, candidate);
      if (!existing) id = candidate;
      else if (stillUsable(user.id, existing)) return { task:existing, existing:true, balance:walletOf(user.id).balance };
    }
    if (!available()) throw httpError(503, '4K 超分暂时不可用，请稍后重试');
    if (!id || !eligible(source)) throw httpError(409, '这张图片不支持 4K 超分', { code:'UPSCALE_NOT_SUPPORTED' });
    const snapshot = price(user.id);
    if (snapshot.totalMicro > maxCostMicro) throw httpError(409, '费用超过本次预算', { code:'AGENT_BUDGET_EXCEEDED' });
    const origin = source.midjourney4kSource;
    // Another mode of the same account may be tried first; its fields replace the drawing channel's.
    const first = firstRoute(source.modelId, origin.route);
    const createdAt = now();
    const task = {
      ...taskExtras,
      id, ownerId:user.id, originDeviceId:scope.deviceId, originWorkspaceId:scope.workspaceId,
      ...(source.dramaProjectId ? { dramaProjectId:source.dramaProjectId } : {}),
      type:'image', prompt:String(visibleGenerationPrompt(source) || ''), referenceAssetIds:[],
      provider:'tuzi', model:'', modelId:IMAGE_4K_MODEL_ID, size:source.size || '', quality:'4k', aspectRatio:source.aspectRatio || '',
      // Only the account that drew the picture can enlarge it.
      ...(first || origin.route),
      image4k:{ sourceGenerationId:source.id, sourceTaskId:origin.taskId, index:origin.index, ...(first ? { drawnRoute:origin.route } : {}) },
      creditCost:snapshot.total, creditCostMicro:snapshot.totalMicro, pricingVersion:snapshot.version, pricingSnapshot:snapshot,
      creditStatus:'charged', status:'queued', providerTaskId:'', assetId:'', error:'', createdAt, updatedAt:createdAt, finishedAt:null,
    };
    const charged = await chargeGenerationMicro(user.id, id, task.creditCostMicro, {
      modelId:IMAGE_4K_MODEL_ID, contentType:'image', provider:task.provider, pricingVersion:task.pricingVersion,
      ...discountEntryFields(snapshot, task.creditCostMicro),
      onCharged:() => saveGeneration(user.id, task),
    });
    if (charged.error) throw httpError(charged.status, charged.error, { balance:charged.balance });
    const saved = findGeneration(user.id, id) || task;
    if (saved.status === 'queued') enqueueGenerationJob({ userId:user.id, generationId:id });
    return { task:saved, existing:false, balance:charged.balance };
  }

  /** The channel no longer has the original: stop offering anything that needs it. */
  function markSourceGone(userId, task) {
    const sourceId = (task.image4k || task.midjourneyAction)?.sourceGenerationId;
    const source = sourceId && findGeneration(userId, sourceId);
    if (!source || source.midjourney4kGone) return;
    source.midjourney4kGone = true;
    saveGeneration(userId, source);
  }

  async function createForClient({ user, scope, input }) {
    const result = await create({ user, scope, sourceGenerationId:input.sourceGenerationId });
    return { tasks:[publicGeneration(result.task)], existing:result.existing, balance:result.balance };
  }

  return Object.freeze({ eligible, create, createForClient, markSourceGone });
}
