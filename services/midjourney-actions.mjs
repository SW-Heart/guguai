import { createHash } from 'node:crypto';
import { midjourneyModel, midjourneyPriceTier } from '../lib/midjourney-models.mjs';
import { visibleGenerationPrompt } from '../lib/drama-style.mjs';
import { MIDJOURNEY_ACTION_LABELS, PAN_DIRECTIONS } from '../public/features/generation/midjourney-actions.js';
import { isV82Backup } from '../providers/tuzi-midjourney.mjs';
import { isMidjourneyDraft } from './image-4k.mjs';

const outputCount = 4;

function httpError(statusCode, message, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

/** Whether new groups can be made from the pictures of a finished job; asked once, when it completes. Not from edits: only one of their channels could. */
export function supportsActions(task, result) {
  return Boolean(result?.upscalable && midjourneyModel(task?.modelId) && !task.midjourneyOptions?.edit && !isMidjourneyDraft(task));
}

const divisor = (a, b) => b ? divisor(b, a % b) : a;

/** Extending a picture makes that side half as long again: 3:4 downwards becomes 1:2. */
export function pannedAspectRatio(aspectRatio, direction) {
  const [width, height] = String(aspectRatio || '').split(':').map(Number);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return '';
  const sideways = direction === 'left' || direction === 'right';
  const size = [width * (sideways ? 3 : 2), height * (sideways ? 2 : 3)];
  const common = divisor(...size);
  return size.map(side => side / common).join(':');
}

export function createMidjourneyActionService({
  findGeneration, saveGeneration, enqueueGenerationJob, chargeGenerationBatchMicro, walletOf,
  currentPricing, pricingSnapshot, creditsToMicro, modelPrice, discountedSnapshot, discountEntryFields, modelDiscountBp,
  publicGeneration, safeId, available, now = () => new Date().toISOString(),
} = {}) {
  // Pictures drawn before this existed only carry the record kept for 4K, which holds the same.
  const originOf = task => task?.midjourneySource || task?.midjourney4kSource;

  /** Safe to call for every task in a list: reads only the task itself. */
  function eligible(task) {
    return Boolean(originOf(task) && !task.midjourney4kGone && midjourneyModel(task.modelId) && task.type === 'image'
      && task.status === 'completed' && !task.userDeleted && available(task.modelId));
  }

  /** Our own account can extend neither 2K pictures nor what V9 drew there. V8.2 draws some V9 jobs, and those it can. */
  function pannable(task) {
    const route = originOf(task)?.route;
    return route?.imageRouteAdapter !== 'mjapi-image' || task.midjourneyOptions?.resolution !== '2k' && (task.modelId !== 'midjourney' || isV82Backup(route));
  }

  // Costs the same as drawing a group of that version and resolution.
  function price(userId, modelId, resolution) {
    const { quality, credits } = midjourneyPriceTier(modelId, resolution);
    const pricing = currentPricing();
    return discountedSnapshot(pricingSnapshot({ ...pricing, imagePerRequestMicro:creditsToMicro(Number(modelPrice(pricing, modelId, quality, credits))) }, 'image', 1), modelDiscountBp(userId, modelId, quality));
  }

  /**
   * Makes four new pictures from one. Every request makes another group;
   * sending the same requestId again finds the first and charges nothing.
   */
  async function create({ user, scope, sourceGenerationId, kind, direction = '', requestId, maxCostMicro = Infinity, taskExtras = {} }) {
    if (!Object.hasOwn(MIDJOURNEY_ACTION_LABELS, kind)) throw httpError(400, '不支持的操作');
    if (kind === 'pan' && !Object.hasOwn(PAN_DIRECTIONS, direction)) throw httpError(400, '请选择平移方向');
    if (!/^[\w-]{8,100}$/.test(String(requestId || ''))) throw httpError(400, '请求无效，请刷新后重试');
    const source = findGeneration(user.id, safeId(sourceGenerationId), scope);
    const action = { kind, ...(kind === 'pan' ? { direction } : {}), sourceGenerationId:source?.id };
    const base = `mja-${createHash('sha256').update(`${user.id}\n${requestId}`).digest('hex').slice(0, 40)}`;
    const ids = Array.from({ length:outputCount }, (_, index) => `${base}-${index + 1}`);
    const earlier = ids.map(id => findGeneration(user.id, id)).filter(Boolean);
    if (earlier.length === outputCount) {
      const same = ['kind', 'direction', 'sourceGenerationId'].every(key => earlier[0].midjourneyAction[key] === action[key]);
      if (!same) throw httpError(409, '同一个幂等键不能用于不同请求', { code:'IDEMPOTENCY_KEY_REUSED' });
      return { tasks:earlier, existing:true, balance:walletOf(user.id).balance };
    }
    if (!source || source.userDeleted) throw httpError(404, '图片不存在，请刷新后重试');
    if (!eligible(source) || (kind === 'pan' && !pannable(source))) throw httpError(409, `这张图片不支持${MIDJOURNEY_ACTION_LABELS[kind]}`, { code:'ACTION_NOT_SUPPORTED' });
    // An extended picture always comes back in the standard size.
    const resolution = kind === 'pan' ? '1k' : source.midjourneyOptions?.resolution || '1k';
    const snapshot = price(user.id, source.modelId, resolution);
    if (snapshot.totalMicro > maxCostMicro) throw httpError(409, '费用超过本次预算', { code:'AGENT_BUDGET_EXCEEDED' });
    const origin = originOf(source);
    const ratio = source.midjourneyOptions?.aspectRatio || source.size || '';
    const aspectRatio = kind === 'pan' ? pannedAspectRatio(ratio, direction) : ratio;
    const createdAt = now();
    const tasks = ids.map((id, index) => ({
      ...taskExtras,
      id, ownerId:user.id, originDeviceId:scope.deviceId, originWorkspaceId:scope.workspaceId,
      ...(source.dramaProjectId ? { dramaProjectId:source.dramaProjectId } : {}),
      type:'image', prompt:String(visibleGenerationPrompt(source) || ''), referenceAssetIds:[],
      provider:'tuzi', model:source.modelId, modelId:source.modelId, size:aspectRatio, quality:source.quality || '', aspectRatio,
      midjourneyOptions:{ ...source.midjourneyOptions, aspectRatio, resolution, styleReferenceCount:0 },
      midjourneyOutputGroupIndex:1, midjourneyOutputIndex:index, midjourneyOutputCount:outputCount, midjourneyOutputIds:ids, midjourneyPrimaryId:ids[0],
      // Only the account that drew the picture can work on it.
      ...origin.route,
      midjourneyAction:{ ...action, sourceTaskId:origin.taskId, index:origin.index },
      batchId:base, batchIndex:index + 1, batchSize:outputCount,
      creditCost:index ? 0 : snapshot.total, creditCostMicro:index ? 0 : snapshot.totalMicro, pricingVersion:snapshot.version, pricingSnapshot:snapshot,
      creditStatus:index ? 'included' : 'charged', status:'queued', providerTaskId:'', assetId:'', error:'', createdAt, updatedAt:createdAt, finishedAt:null,
    }));
    const charged = await chargeGenerationBatchMicro(user.id, tasks.map(task => ({
      generationId:task.id, costMicro:task.creditCostMicro,
      metadata:{
        modelId:task.modelId, contentType:'image', provider:task.provider, pricingVersion:task.pricingVersion,
        ...discountEntryFields(snapshot, task.creditCostMicro), onCharged:() => saveGeneration(user.id, task),
      },
    })));
    if (charged.error) throw httpError(charged.status, charged.error, { balance:charged.balance });
    const saved = tasks.map(task => findGeneration(user.id, task.id) || task);
    if (saved[0].status === 'queued') enqueueGenerationJob({ userId:user.id, generationId:saved[0].id });
    return { tasks:saved, existing:false, balance:charged.balance };
  }

  async function createForClient({ user, scope, input }) {
    const result = await create({ user, scope, sourceGenerationId:input.sourceGenerationId, kind:input.kind, direction:input.direction, requestId:input.requestId });
    return { tasks:result.tasks.map(publicGeneration), existing:result.existing, balance:result.balance };
  }

  return Object.freeze({ eligible, pannable, create, createForClient });
}
