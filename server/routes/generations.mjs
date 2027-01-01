import { MASKED_EDIT_BODY_LIMIT } from '../../services/masked-edit.mjs';
import { MIDJOURNEY_DRAFT_SIZE, MIDJOURNEY_EDIT_IMAGE_LIMIT, MIDJOURNEY_GROUP_SIZE, midjourneyEditModelId, midjourneyModel, midjourneyQuantity, midjourneyPriceTier, MIDJOURNEY_PROFILE_CODE_LIMIT, MIDJOURNEY_STYLE_CODE_LIMIT, MIDJOURNEY_STYLE_IMAGE_LIMIT, normalizeProfileCodes, normalizeStyleCodes } from '../../lib/midjourney-models.mjs';
import { MIDJOURNEY_EDIT_PROMPT_MAX_LENGTH, MIDJOURNEY_MASK_PROMPT_MAX_LENGTH, midjourneyEditRoute } from '../../lib/image-routes.mjs';
import { midjourneyQuality, parseMidjourneyPrompt } from '../../providers/midjourney-prompt.mjs';
import { musicGenerationIds, musicQuote } from '../../services/music-generation.mjs';
import { GPT_IMAGE_26_MODEL_ID, GPT_IMAGE_26_CREDITS, GPT_IMAGE_26_QUALITIES, gptImage26Size } from '../../lib/gpt-image-26.mjs';
import { currentSeedreamRequest, seedreamModel, seedreamQualityError, seedreamSize } from '../../lib/seedream.mjs';
import { minimaxH3RecordedModel } from '../../providers/minimax-h3.mjs';
import { modelRouteCharge } from '../../lib/model-routes.mjs';
import { imageRouteTaskFields } from '../../lib/image-routes.mjs';
import { modelPrice, videoBillingUnit } from '../../lib/pricing.mjs';
import { nanoBananaModel } from '../../lib/nano-banana.mjs';
import { discountedSnapshot, discountEntryFields, discountRate } from '../../lib/user-discounts.mjs';
import { publicPrecheckHits } from './prompt-precheck.mjs';
import { applyDramaStyle, projectDramaStyleSnapshot } from '../../lib/drama-style.mjs';

export function createGenerationRouteHandler({
  videoUpscale,
  image4k = null,
  midjourneyActions = null,
  speech,
  bodyJson,
  sendJson,
  requireUser,
  requireDesktopWorkspaceScope,
  findGeneration,
  listGenerations,
  setPageHeaders,
  parseLimit,
  safeId,
  publicGeneration,
  publicDramaProject,
  loadDramaProject,
  validateVideoRequest,
  validateReferenceAssets,
  validateMusicReference,
  referenceAssetCounts,
  stagedReferenceImageCount = (userId, ids, scope) => referenceAssetCounts(userId, ids, scope).image,
  billedReferenceVideoSeconds = async () => 0,
  billsReferenceVideoSeconds = () => false,
  normalizeQuoteReferenceCounts,
  assertReferenceCountsWithinLimits,
  selectModelRoute,
  selectAndClaimModelRoute = selectModelRoute,
  modelRoutePromptLimit = () => Infinity,
  modelRouteReferenceProblem = () => '',
  // Picks the channel for a new image; without it each image model keeps its
  // fixed provider, as before image routes existed.
  selectImageRoute = null,
  publicRoutePriceVersion,
  currentPricing,
  pricingSnapshot,
  staticPriceVersion,
  modelDiscountBp = () => null,
  trialUsesLeft = () => 0,
  takeTrialUse,
  trialStatus,
  creditsToMicro,
  charLength,
  walletOf,
  chargeGenerationMicro,
  chargeGenerationBatchMicro,
  createGenerationRequest,
  findGenerationRequest,
  generationRequestFingerprint,
  enqueueGenerationJob,
  saveGeneration,
  failGeneration,
  hideGenerationForUser,
  saveDramaProject,
  ensureUserDirs,
  randomId,
  now,
  resolveVideoPrompt,
  buildShotVideoPrompt,
  isModelEnabled,
  fixedModels,
  imageSizes,
  imageModelIds,
  tuziImageModelId,
  tuziImageSizes,
  tuziImageTiers,
  tuziImageCredits,
  videoModelIds,
  storyboardEngineVersion,
  r2ReferenceConfigured,
  r2ReferencePublicBaseUrl,
  providerAvailability,
  runtimeMetrics,
  activeGenerations,
  promptPrecheck,
  // Makes the redraw-an-area service from this route's own submission.
  createMaskedEdit = null,
}) {
  function providerReady(provider, type, videoRequest) {
    if (provider === 'duomi') return providerAvailability.duomi;
    if (provider === 'tuzi') return providerAvailability.tuzi;
    if (provider === 'wj' && type === 'image') return providerAvailability.wjImage;
    if (provider === 'ttapi') return providerAvailability.ttapi;
    if (provider === 'cntcn') return providerAvailability.cntcn;
    if (provider === 'autodl') return providerAvailability.autodl;
    if (provider === 'oai') {
      if (videoRequest?.modelId === videoModelIds.VEO_31) return providerAvailability.oaiVeo;
      return providerAvailability.oai;
    }
    return type === 'image' ? providerAvailability.duomi : true;
  }

  const supportedImageModelSet = new Set([
    fixedModels?.image,
    ...(imageModelIds ? [...imageModelIds] : []),
  ].filter(Boolean));
  const imageQualities = new Set(['low', 'medium', 'high']);
  // 版本由所选模型决定；旧客户端或缓存页面仍可能带其他版本号，忽略即可，不报错。
  const midjourneyQualities = new Set(['0.25', '0.5', '1', '2', '4']);
  // 1k 为标准生成，2k 追加 --hd 原生生成高清单图。
  const midjourneyResolutions = new Set(['1k', '2k']);
  function normalizeMidjourneyOptions(value, { version, quality:qualityOption, draft:draftOption, exp:expOption }, referenceCount = 0, prompt = '') {
    const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const aspectRatio = String(input.aspectRatio || '1:1').trim();
    if (!imageSizes.has(aspectRatio)) throw Object.assign(new Error('不支持的 Midjourney 画幅'), { statusCode:400 });
    const quality = String(input.quality || '1').trim();
    if (!midjourneyQualities.has(quality)) throw Object.assign(new Error('不支持的 Midjourney 质量参数'), { statusCode:400 });
    const resolution = String(input.resolution || '1k').trim().toLowerCase();
    if (!midjourneyResolutions.has(resolution)) throw Object.assign(new Error('不支持的 Midjourney 清晰度'), { statusCode:400 });
    const integerOption = (name, fallback, min, max) => {
      const raw = input[name] === undefined || input[name] === '' ? fallback : Number(input[name]);
      if (!Number.isInteger(raw) || raw < min || raw > max) throw Object.assign(new Error(`Midjourney ${name} 参数无效`), { statusCode:400 });
      return raw;
    };
    const stylize = integerOption('stylize', 100, 0, 1000);
    const chaos = integerOption('chaos', 0, 0, 100);
    const weird = integerOption('weird', 0, 0, 3000);
    const seedValue = input.seed === undefined || input.seed === '' ? '' : Number(input.seed);
    if (seedValue !== '' && (!Number.isSafeInteger(seedValue) || seedValue < 0 || seedValue > 4_294_967_295)) throw Object.assign(new Error('Midjourney seed 参数无效'), { statusCode:400 });
    const imageWeight = input.imageWeight === undefined || input.imageWeight === '' ? 1 : Number(input.imageWeight);
    if (!Number.isFinite(imageWeight) || imageWeight < 0 || imageWeight > 3) throw Object.assign(new Error('Midjourney 图片权重参数无效'), { statusCode:400 });
    const negativePrompt = String(input.negativePrompt || '').trim().slice(0, 500);
    // The last styleReferenceCount references of the job set its style only.
    const styleReferenceCount = Math.min(referenceCount, integerOption('styleReferenceCount', 0, 0, MIDJOURNEY_STYLE_IMAGE_LIMIT));
    // An edit redraws the characters in the remaining references. Typing --edit asks for one too.
    const typed = parseMidjourneyPrompt(prompt);
    // Only the transparent part of the picture is redrawn.
    const masked = Boolean(input.masked);
    const edit = masked || typed.edit || Boolean(input.edit);
    if (edit) {
      const invalid = message => Object.assign(new Error(message), { statusCode:400 });
      const count = referenceCount - styleReferenceCount + new Set(typed.edits).size;
      if (masked && (count !== 1 || typed.edits.length)) throw invalid('局部重画只能使用 1 张原图');
      if (masked && resolution === '2k') throw invalid('局部重画只能生成标准清晰度的图片');
      if (!count) throw invalid('改图需要先添加角色图');
      if (count > MIDJOURNEY_EDIT_IMAGE_LIMIT) throw invalid(`改图最多使用 ${MIDJOURNEY_EDIT_IMAGE_LIMIT} 张角色图`);
    }
    const styleCodes = normalizeStyleCodes(input.styleCodes);
    if (styleCodes === null) throw Object.assign(new Error(`风格编号只能填写数字，最多 ${MIDJOURNEY_STYLE_CODE_LIMIT} 个，用空格分开`), { statusCode:400 });
    const styleWeight = integerOption('styleWeight', 100, 0, 1000);
    const exp = expOption ? integerOption('exp', 0, 0, 100) : 0;
    const profileCodes = normalizeProfileCodes(input.profileCodes);
    if (profileCodes === null) throw Object.assign(new Error(`个人风格编号只能包含字母和数字，最多 ${MIDJOURNEY_PROFILE_CODE_LIMIT} 个，用空格分开`), { statusCode:400 });
    const draft = draftOption && !edit && (Boolean(input.draft) || typed.switches.has('draft') && resolution !== '2k');
    if (draft && resolution === '2k') throw Object.assign(new Error('草稿模式只能生成标准 1K 图片，请改用标准 1K 或关闭草稿模式'), { statusCode:400 });
    return {
      // 该版本不支持的选项仍可传入，但不会生效。
      aspectRatio, version, quality:qualityOption ? quality : '', resolution, stylize, chaos, weird,
      seed: seedValue === '' ? '' : Math.trunc(seedValue), negativePrompt,
      imageWeight: Number(imageWeight.toFixed(2)),
      tile: !edit && Boolean(input.tile), raw: Boolean(input.raw), draft, ...(edit ? { edit } : {}), ...(masked ? { masked } : {}), ...(exp ? { exp } : {}), ...(profileCodes ? { profileCodes } : {}),
      ...(styleReferenceCount ? { styleReferenceCount } : {}), ...(styleCodes ? { styleCodes } : {}), ...(styleWeight !== 100 ? { styleWeight } : {}),
    };
  }
  // A quote may come before the reference videos are uploaded; the client then
  // passes the length it read locally. Submissions always measure the files.
  function quotedReferenceVideoSeconds(value) {
    if (value === undefined || value === null || value === '') return 0;
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 36_000) throw Object.assign(new Error('参考视频时长无效'), { statusCode:400 });
    return Math.ceil(Math.round(seconds * 1000) / 1000);
  }
  function isMidjourneyOutputChild(task) {
    return Boolean(midjourneyModel(task?.modelId)) && Number(task.midjourneyOutputIndex) > 0;
  }

  // Shown next to a discounted quote so the original price stays visible.
  function quoteDiscountFields(snapshot) {
    return snapshot?.discountBp ? { discount:discountRate(snapshot.discountBp), originalCredits:snapshot.originalTotal } : {};
  }

  async function quoteAudio(userId, input) {
    if (input.musicMode !== undefined || String(input.modelId).startsWith('suno-')) {
      return musicQuote(input, currentPricing(), providerAvailability.duomi);
    }
    await speech.refreshVoices();
    return speech.quote(userId, input);
  }

  async function handleModelQuote(req, res, url) {
    if (url.pathname !== '/api/model-quote' || req.method !== 'POST') return false;
    const user = await requireUser(req, res); if (!user) return true;
    const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
    const input = await bodyJson(req);
    if(input.type==='audio') {
      const quote=await quoteAudio(user.id,input);
      return sendJson(res,200,{credits:quote.credits,priceVersion:quote.priceVersion,characters:quote.characters,textCredits:quote.textCredits,voiceCredits:quote.voiceCredits,...(quote.request.musicMode?{unit:'song',quantity:quote.request.quantity,unitCredits:quote.snapshot.unitPrice}:{unit:'character'})}),true;
    }
    const requestedReferenceCount = Array.isArray(input.referenceAssetIds)
      ? input.referenceAssetIds.map(safeId).filter(Boolean).length
      : 0;
    const suppliedReferenceCounts = normalizeQuoteReferenceCounts(input.referenceCounts);
    const suppliedReferenceCount = Object.values(suppliedReferenceCounts).reduce((sum, count) => sum + count, 0);
    const generationType = String(input.generationType || '').toUpperCase();
    const quoteReferenceCount = requestedReferenceCount || suppliedReferenceCount || (['REFERENCE', 'FIRST&LAST'].includes(generationType) ? 1 : 0);
    const request = validateVideoRequest(input, quoteReferenceCount);
    const referenceAssetIds = await validateReferenceAssets(user.id, input.referenceAssetIds, request.referenceLimits, { requireReadable:false, scope });
    const quotedReferenceCounts = referenceAssetIds.length ? referenceAssetCounts(user.id, referenceAssetIds, scope) : suppliedReferenceCounts;
    assertReferenceCountsWithinLimits(quotedReferenceCounts, request.referenceLimits);
    const routeRequest = { logicalModelId:request.modelId, quality:request.quality, duration:request.duration, aspectRatio:request.aspectRatio, generationType:request.generationType, referenceCounts:quotedReferenceCounts };
    const route = request.provider === 'route' ? selectModelRoute({ ...routeRequest, availableOnly:true }) : null;
    if (request.provider === 'route' && !route) {
      const referenceProblem = modelRouteReferenceProblem(routeRequest);
      if (referenceProblem) return sendJson(res, 400, { error:referenceProblem }), true;
      return sendJson(res, 503, { error:'当前模型暂不可用，请稍后重试' }), true;
    }
    if (route) {
      const referenceVideoSeconds = !billsReferenceVideoSeconds(request.modelId) || !quotedReferenceCounts.video ? 0
        : referenceAssetIds.length ? await billedReferenceVideoSeconds(user.id, request.modelId, referenceAssetIds, scope)
        : quotedReferenceVideoSeconds(input.referenceVideoSeconds);
      const visiblePrice = discountedSnapshot({ ...modelRouteCharge(route, request.duration, { referenceVideoSeconds }), priceVersion:publicRoutePriceVersion(route) }, modelDiscountBp(user.id, request.modelId, request.quality));
      return sendJson(res, 200, { modelId:request.modelId, quality:request.quality, duration:request.duration, aspectRatio:request.aspectRatio, available:true, credits:visiblePrice.total, yuan:visiblePrice.salePriceYuan, ...(visiblePrice.referenceVideoSeconds ? { referenceVideoSeconds:visiblePrice.referenceVideoSeconds, referenceVideoCredits:visiblePrice.referenceVideoCredits } : {}), ...quoteDiscountFields(visiblePrice), priceVersion:visiblePrice.priceVersion }), true;
    }
    const selectedPricing = request.pricingByQuality?.[request.quality] || request.pricing;
    const pricing = currentPricing();
    const creditsPerSecond = modelPrice(pricing, request.modelId, request.quality, selectedPricing?.unit === 'second' ? Number(selectedPricing.amount) : pricing.videoPerSecond);
    const baseCredits = creditsPerSecond * (videoBillingUnit(pricing, request.modelId) === 'request' ? 1 : request.duration);
    const staticPrice = discountedSnapshot({ totalMicro:creditsToMicro(baseCredits), total:baseCredits, priceVersion:staticPriceVersion(request) }, modelDiscountBp(user.id, request.modelId, request.quality));
    const credits = staticPrice.discountBp ? staticPrice.total : baseCredits;
    return sendJson(res, 200, { modelId:request.modelId, quality:request.quality, duration:request.duration, aspectRatio:request.aspectRatio, available:true, credits, yuan:credits * 0.1, ...quoteDiscountFields(staticPrice), priceVersion:staticPrice.priceVersion }), true;
  }

  async function handleGenerations(req, res, url) {
    if (url.pathname === '/api/generations' && req.method === 'GET') {
      const user = requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      if (url.searchParams.has('ids')) {
        const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').map(safeId).filter(Boolean))].slice(0, 200);
        return sendJson(res, 200, ids.map(id => findGeneration(user.id, id, scope)).filter(task => task && !task.userDeleted).map(publicGeneration)), true;
      }
      const view = String(url.searchParams.get('view') || 'all').trim().toLowerCase();
      if (!['all', 'works', 'history'].includes(view)) return sendJson(res, 400, { error:'生成记录视图无效' }), true;
      const cursor = url.searchParams.get('cursor');
      const page = listGenerations(user.id, { type:url.searchParams.get('type'), view, deviceId:scope.deviceId, workspaceId:scope.workspaceId, limit:parseLimit(url.searchParams.get('limit')), cursor, includeTotal:!cursor || url.searchParams.get('includeTotal') === '1' });
      setPageHeaders(res, page);
      return sendJson(res, 200, page.items.map(publicGeneration)), true;
    }
    if (url.pathname === '/api/generations/references/cancel' && req.method === 'POST') {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const input = await bodyJson(req);
      const taskIds = [...new Set((Array.isArray(input.taskIds) ? input.taskIds : []).map(safeId).filter(Boolean))];
      if (!taskIds.length || taskIds.length > 10) return sendJson(res, 400, { error:'待取消生成任务无效' }), true;
      const tasks = taskIds.map(id => findGeneration(user.id, id, scope)).filter(task => task?.awaitingReferences && task.status === 'queued');
      // Claim every task before the first await so a concurrent upload
      // completion can no longer start what is being refunded.
      for (const task of tasks) {
        task.awaitingReferences = false;
        saveGeneration(user.id, task);
      }
      for (const task of tasks) {
        await failGeneration(user.id, task, new Error(String(input.error || '素材准备失败').slice(0, 300)));
        task.finishedAt = now();
        saveGeneration(user.id, task);
      }
      return sendJson(res, 200, { tasks:tasks.map(publicGeneration), balance:walletOf(user.id).balance }), true;
    }
    if (url.pathname === '/api/generations/image-4k' && req.method === 'POST') {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const input = await bodyJson(req);
      try { return sendJson(res, 202, await image4k.createForClient({ user, scope, input })), true; }
      catch (error) {
        if (error.statusCode) return sendJson(res, error.statusCode, { error:error.message, ...(error.code ? { code:error.code } : {}), ...(error.balance !== undefined ? { balance:error.balance } : {}) }), true;
        console.error('[image-4k] request failed', { message:error.message });
        return sendJson(res, 502, { error:'4K 超分暂时不可用，请稍后重试' }), true;
      }
    }
    if (url.pathname === '/api/generations/midjourney-action' && req.method === 'POST') {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const input = await bodyJson(req);
      try { return sendJson(res, 202, await midjourneyActions.createForClient({ user, scope, input })), true; }
      catch (error) {
        if (error.statusCode) return sendJson(res, error.statusCode, { error:error.message, ...(error.code ? { code:error.code } : {}), ...(error.balance !== undefined ? { balance:error.balance } : {}) }), true;
        console.error('[midjourney-action] request failed', { message:error.message });
        return sendJson(res, 502, { error:'暂时无法处理这张图片，请稍后重试' }), true;
      }
    }
    if (url.pathname === '/api/generations/masked-edit' && req.method === 'POST' && maskedEdit) {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const input = await bodyJson(req, MASKED_EDIT_BODY_LIMIT);
      const result = await maskedEdit({ user, scope, input });
      return sendJson(res, result.status, result.data), true;
    }
    const upscaleAction = { '/api/generations/upscale/quote':'quote', '/api/generations/upscale':'create', '/api/generations/upscale/complete':'complete' }[url.pathname];
    if (upscaleAction && req.method === 'POST') {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const input = await bodyJson(req);
      try {
        const result = await videoUpscale[upscaleAction]({ user, scope, input });
        return sendJson(res, upscaleAction === 'quote' ? 200 : 202, result), true;
      } catch (error) {
        if (!error.statusCode) {
          console.error('[upscale] request failed', { action:upscaleAction, message:error.message });
          return sendJson(res, 502, { error:'高清放大服务暂时不可用，请稍后重试' }), true;
        }
        const extra = Object.fromEntries(['code', 'quote', 'balance'].filter(key => error[key] !== undefined).map(key => [key, error[key]]));
        return sendJson(res, error.statusCode, { error:error.message, ...extra }), true;
      }
    }
    const generationMatch = url.pathname.match(/^\/api\/generations\/([\w-]+)$/);
    if (generationMatch && req.method === 'DELETE') {
      const user = await requireUser(req, res); if (!user) return true;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
      const id = safeId(generationMatch[1]);
      const task = findGeneration(user.id, id, scope); if (!task || task.userDeleted) return sendJson(res, 404, { error:'生成记录不存在' }), true;
      if (activeGenerations.has(id) || ['queued','running'].includes(task.status)) return sendJson(res, 409, { error:'任务正在生成中，完成后才能删除' }), true;
      const deleted = await hideGenerationForUser(user.id, task);
      return sendJson(res, 200, { ok:true, ...deleted }), true;
    }
    return false;
  }

  const precheckOutcomes = new Set(['edited', 'submitted_as_is', 'confirmed_banned']);
  const precheckSources = new Set(['image', 'video', 'drama', 'agent']);
  function recordPrecheck(event) {
    // Recording is evidence for the lexicon, never a reason to fail a paid submission.
    try { promptPrecheck.record(event); } catch (error) { console.error('[prompt-precheck] record failed', error.message); }
  }

  // precheck is set only by the HTTP submit route; Agent and API callers reach
  // submitGeneration directly and are never checked here. trial lets the client
  // and the Agent spend free Midjourney uses; the API never does.
  async function submitGeneration({ user, scope, input, headerRequestId = '', previewOnly = false, maxCostMicro = Infinity, taskExtras = {}, precheck = false, trial = false, referenceScope = scope }) {
    const res = {};
    const sendJson = (_res, status, data) => { res.result = { status, data }; };
    input = structuredClone(input);
    async function execute() {
    const type = input.type;
    const bodyRequestId = String(input.requestId || '').trim();
    if (headerRequestId && bodyRequestId && headerRequestId !== bodyRequestId) return sendJson(res, 400, { error:'请求幂等键不一致' }), true;
    const generationRequestId = headerRequestId || bodyRequestId;
    if (generationRequestId && !/^[a-zA-Z0-9_-]{8,80}$/.test(generationRequestId)) return sendJson(res, 400, { error:'生成请求 ID 无效' }), true;
    const requestInput = { ...input };
    delete requestInput.requestId;
    delete requestInput.expectedPriceVersion;
    delete requestInput.expectedTrialUses;
    delete requestInput.precheckConfirmed;
    delete requestInput.precheckOutcome;
    delete requestInput.precheckSource;
    const requestFingerprint = generationRequestId ? generationRequestFingerprint({ version:2, input:requestInput, scope:{ deviceId:scope.deviceId, workspaceId:scope.workspaceId } }) : '';
    const storedRequest = generationRequestId ? findGenerationRequest(user.id, generationRequestId) : null;
    if (storedRequest) {
      if (storedRequest.requestHash !== requestFingerprint) {
        runtimeMetrics.idempotencyConflicts++;
        return sendJson(res, 409, { error:'同一个幂等键不能用于不同请求', code:'IDEMPOTENCY_KEY_REUSED' }), true;
      }
      const replayTasks = storedRequest.generationIds.map(id => findGeneration(user.id, id, scope));
      if (replayTasks.some(task => !task)) return sendJson(res, 409, { error:'重复生成请求的任务记录不完整，请联系支持' }), true;
      const replayProjectId = replayTasks[0]?.dramaProjectId;
      const replayProject = replayProjectId ? await loadDramaProject(user.id, replayProjectId, scope) : null;
      const replayProjectData = replayProject ? { project:publicDramaProject(replayProject) } : {};
      const wallet = walletOf(user.id);
      if (replayTasks.length === 1) return sendJson(res, 202, { ...publicGeneration(replayTasks[0]), balance:wallet.balance, ...replayProjectData }), true;
      return sendJson(res, 202, { tasks:replayTasks.map(publicGeneration), quantity:replayTasks.length, balance:wallet.balance, ...replayProjectData }), true;
    }
    if(type==='audio') {
      const quote=await quoteAudio(user.id,input),request=quote.request;
      if (request.musicAction) await validateMusicReference(user.id, request, scope);
      if(input.expectedPriceVersion&&input.expectedPriceVersion!==quote.priceVersion)return sendJson(res,409,{error:'当前价格已变化，请重新确认后生成',code:'PRICE_CHANGED'}),true;
      if(previewOnly)return sendJson(res,200,{type,modelId:request.modelId,credits:quote.credits,costMicro:quote.costMicro,priceVersion:quote.priceVersion,characters:quote.characters}),true;
      if(quote.costMicro>maxCostMicro)return sendJson(res,409,{error:'费用超过本次预算',code:'AGENT_BUDGET_EXCEEDED'}),true;
      if(input.dramaProjectId&&!await loadDramaProject(user.id,safeId(input.dramaProjectId),scope))return sendJson(res,404,{error:'项目不存在'}),true;
      const musicIds = request.musicMode && generationRequestId
        ? musicGenerationIds(user.id, generationRequestId, request.quantity, generationRequestFingerprint) : null;
      const id = musicIds ? musicIds[0] : generationRequestId || randomId();
      const task = {
        ...taskExtras, ...request, ...(request.musicMode ? {} : { activateVoice:quote.activateVoice, characters:quote.characters }),
        id, ownerId:user.id, originDeviceId:scope.deviceId, originWorkspaceId:scope.workspaceId,
        type:'audio', provider:request.musicMode ? 'duomi' : 'minimax-speech', model:request.modelId, referenceAssetIds:request.referenceAssetIds || [],
        creditCost:quote.credits, creditCostMicro:quote.costMicro, pricingVersion:quote.snapshot.version, pricingSnapshot:quote.snapshot,
        creditStatus:'charged', status:'queued', assetId:'', providerTaskId:'', createdAt:now(), updatedAt:now(), finishedAt:null,
        requestFingerprint, ...(input.dramaProjectId ? { dramaProjectId:safeId(input.dramaProjectId) } : {}),
      };
      const existing=findGeneration(user.id,task.id,scope);
      if(existing)return sendJson(res,409,{error:'生成请求已存在，请刷新后查看结果'}),true;
      if (request.musicMode) {
        const quantity = request.quantity;
        const ids = musicIds || Array.from({length:quantity}, (_,index) => index === 0 ? id
          : generationRequestFingerprint({type:'music-output',id,index}));
        const items = ids.map((outputId,index) => {
          const output = { ...task, id:outputId, batchSize:quantity, musicVersion:index+1,
            creditCost:quote.snapshot.unitPrice, creditCostMicro:quote.snapshot.unitPriceMicro,
            ...(index % 2 ? { musicParentId:ids[index-1] } : { musicSecondId:ids[index+1] }) };
          return { generationId:outputId, costMicro:output.creditCostMicro, metadata:{
            modelId:output.modelId, contentType:'audio', provider:output.provider, pricingVersion:output.pricingVersion,
            onCharged:() => {
              if (generationRequestId && index === 0) createGenerationRequest({userId:user.id,
                idempotencyKey:generationRequestId, requestHash:requestFingerprint, generationIds:ids});
              if (index && generationRequestId && findGenerationRequest(user.id,generationRequestId)?.requestHash !== requestFingerprint) {
                throw Object.assign(new Error('生成数量已变化，请重新提交'),{statusCode:409});
              }
              saveGeneration(user.id,output);
              if (!output.musicParentId) enqueueGenerationJob({userId:user.id,generationId:outputId});
            },
          }};
        });
        const charged = await chargeGenerationBatchMicro(user.id,items);
        if(charged.error)return sendJson(res,charged.status,{error:charged.error,balance:charged.balance}),true;
        const saved = ids.map(outputId => findGeneration(user.id,outputId,scope));
        if(saved.some(row=>!row || row.requestFingerprint!==requestFingerprint))return sendJson(res,409,{error:'请刷新后查看生成记录'}),true;
        return sendJson(res,202,{tasks:saved.map(publicGeneration),quantity,balance:charged.balance}),true;
      }
      const charged = await chargeGenerationMicro(user.id, task.id, task.creditCostMicro, {
        modelId:task.modelId, contentType:'audio', provider:task.provider, pricingVersion:task.pricingVersion,
        onCharged:() => {
          speech.reserveVoice(user.id, task);
          saveGeneration(user.id,task);
          if (generationRequestId) createGenerationRequest({ userId:user.id, idempotencyKey:generationRequestId,
            requestHash:requestFingerprint, generationIds:[task.id] });
          enqueueGenerationJob({ userId:user.id, generationId:task.id });
        },
      });
      if(charged.error)return sendJson(res,charged.status,{error:charged.error,balance:charged.balance}),true;
      return sendJson(res,202,{...publicGeneration(task),balance:charged.balance}),true;
    }
    if (!['image','video'].includes(type)) return sendJson(res, 400, { error:'只支持图片或视频生成' }), true;
    let prompt = String(input.prompt ?? '');
    await ensureUserDirs(user.id);
    let dramaProjectId = ''; let dramaShotId = ''; let dramaProject = null; let dramaShot = null;
    if (input.dramaProjectId) {
      dramaProjectId = safeId(input.dramaProjectId);
      dramaProject = await loadDramaProject(user.id, dramaProjectId, scope);
      if (!dramaProject) return sendJson(res,404,{error:'短剧项目不存在'}),true;
      if (input.dramaStyleRevision !== undefined && Number(input.dramaStyleRevision)!==Number(dramaProject.style?.revision || 0)) return sendJson(res,409,{error:'项目风格已更换，请刷新后重新生成',code:'DRAMA_STYLE_CHANGED'}),true;
    }
    if (type === 'video' && dramaProject && input.dramaShotId) {
      dramaShotId = safeId(input.dramaShotId);
      dramaShot = dramaProject?.shots.find(shot => shot.id === dramaShotId);
      if (!dramaProject || !dramaShot) return sendJson(res, 404, { error:'短剧项目或分镜不存在' }), true;
      if (dramaProject.workflowVersion >= storyboardEngineVersion && !dramaProject.productionQuality?.passed) {
        const first = dramaProject.productionQuality?.gates?.find(gate => !gate.ok)?.problems?.[0] || '分镜方案未通过质量检查';
        return sendJson(res, 409, { error:`不能生成视频：${first}` }), true;
      }
      if (!prompt.trim()) {
        const scene = dramaProject.scenes.find(item => item.id === dramaShot.sceneId);
        const resources = (dramaShot.resourceIds || []).map(id => dramaProject.resources.find(item => item.id === id)).filter(Boolean);
        prompt = resolveVideoPrompt(prompt, buildShotVideoPrompt({ project:dramaProject, shot:dramaShot, scene, resources }));
      }
    }
    if (!prompt.trim()) return sendJson(res, 400, { error:'请输入提示词' }), true;
    const requestedVideoModelId = String(input.modelId ?? input.videoModel ?? '').trim().toLowerCase();
    const requestedImageModelId = type === 'image' ? String(input.modelId ?? fixedModels.image).trim().toLowerCase() : '';
    if (type === 'image' && !supportedImageModelSet.has(requestedImageModelId)) return sendJson(res, 400, { error:'不支持的图片模型' }), true;
    const isMidjourney = Boolean(midjourneyModel(requestedImageModelId));
    // The version that draws and prices the job; the job keeps, and shows, the one that was chosen.
    const drawnModelId = isMidjourney && (input.midjourneyOptions?.edit || input.midjourneyOptions?.masked || parseMidjourneyPrompt(prompt).edit) ? midjourneyEditModelId(requestedImageModelId) : requestedImageModelId;
    const seedream = seedreamModel(requestedImageModelId);
    const isSeedream = Boolean(seedream);
    const nanoBanana = type === 'image' ? nanoBananaModel(requestedImageModelId) : null;
    const isNanoBanana = Boolean(nanoBanana);
    const isGptImage26 = requestedImageModelId === GPT_IMAGE_26_MODEL_ID;
    const isTuziImage = requestedImageModelId === tuziImageModelId;
    const requestedReferenceCount = Array.isArray(input.referenceAssetIds) ? input.referenceAssetIds.map(safeId).filter(Boolean).length : 0;
    const midjourneyOptions = isMidjourney ? normalizeMidjourneyOptions(input.midjourneyOptions, { ...midjourneyModel(drawnModelId), version:midjourneyModel(requestedImageModelId).version }, requestedReferenceCount, prompt) : null;
    const editing = Boolean(midjourneyOptions?.edit);
    const masked = Boolean(midjourneyOptions?.masked);
    if (masked && charLength(prompt) > MIDJOURNEY_MASK_PROMPT_MAX_LENGTH) return sendJson(res, 400, { error:`局部重画的描述最多 ${MIDJOURNEY_MASK_PROMPT_MAX_LENGTH} 个字符，请精简后重试` }), true;
    const editTextTooLong = () => editing && !masked && charLength(parseMidjourneyPrompt(prompt).text) > MIDJOURNEY_EDIT_PROMPT_MAX_LENGTH;
    if (editTextTooLong()) return sendJson(res, 400, { error:`改图的描述最多 ${MIDJOURNEY_EDIT_PROMPT_MAX_LENGTH} 个字符，请精简后重试` }), true;
    const promptMaxLength = type === 'image' ? 5000 : 10000;
    if (charLength(prompt) > promptMaxLength) return sendJson(res, 400, { error:`${type === 'image' ? '图片' : '视频'}提示词不能超过 ${promptMaxLength} 个字符` }), true;
    const userPrompt = prompt;
    const styleSnapshot = projectDramaStyleSnapshot(dramaProject);
    prompt = applyDramaStyle(prompt,styleSnapshot,{type,generationType:input.generationType || dramaShot?.generation?.type,maxLength:promptMaxLength});
    if (editTextTooLong()) return sendJson(res, 400, { error:`改图的描述加上项目画风后超过 ${MIDJOURNEY_EDIT_PROMPT_MAX_LENGTH} 个字符，请精简描述后重试` }), true;
    if (type === 'video' && !dramaProjectId && !String(input.modelId ?? input.videoModel ?? '').trim()) return sendJson(res, 400, { error:'请选择视频模型' }), true;
    if (type === 'video' && dramaShot) {
      const requestedDuration = Number(input.duration ?? dramaShot.duration);
      if (!Number.isFinite(requestedDuration) || requestedDuration !== Number(dramaShot.duration)) return sendJson(res, 409, { error:`分镜时长已保存为 ${dramaShot.duration} 秒，请刷新页面后再生成` }), true;
      input.duration = Number(dramaShot.duration);
    }
    const seedreamRequest = isSeedream ? currentSeedreamRequest(seedream.id, String(input.size || '1:1'), input.quality) : null;
    const size = type === 'image' ? (isSeedream ? seedreamRequest.size : isMidjourney ? midjourneyOptions.aspectRatio : String(input.size || (isGptImage26 ? '1:1' : isTuziImage ? 'auto' : '16:9'))) : null;
    if (type === 'image' && isTuziImage && !tuziImageSizes.has(size)) return sendJson(res, 400, { error:'不支持的 GPT Image 2.5 图片尺寸' }), true;
    if (type === 'image' && !isSeedream && !isTuziImage && !imageSizes.has(size)) return sendJson(res, 400, { error:'不支持的图片比例' }), true;
    const imageQuality = String(seedreamRequest?.quality || input.quality || (isTuziImage || isNanoBanana || isGptImage26 ? '1k' : 'medium')).toLowerCase();
    if (type === 'image' && isTuziImage && !tuziImageTiers.has(imageQuality)) return sendJson(res, 400, { error:'不支持的 GPT Image 2.5 清晰度' }), true;
    if (type === 'image' && isNanoBanana && !nanoBanana.qualities.includes(imageQuality)) return sendJson(res, 400, { error:`${nanoBanana.label} 清晰度可选 ${nanoBanana.qualities.map(item => item.toUpperCase()).join('、')}` }), true;
    if (type === 'image' && isGptImage26 && !GPT_IMAGE_26_QUALITIES.includes(imageQuality)) return sendJson(res, 400, { error:'GPT Image 2.6 清晰度可选 1K、2K、4K' }), true;
    if (type === 'image' && isGptImage26 && !gptImage26Size(size, imageQuality)) return sendJson(res, 400, { error:'GPT Image 2.6 暂不支持该画面比例，请重新选择' }), true;
    if (type === 'image' && isSeedream && !seedream.qualities.includes(imageQuality)) return sendJson(res, 400, { error:seedreamQualityError(seedream.id) }), true;
    if (type === 'image' && isSeedream && !seedreamSize(size, imageQuality, seedream.id)) return sendJson(res, 400, { error:`${seedream.label} 图片尺寸与清晰度不匹配，请重新选择` }), true;
    if (type === 'image' && !isSeedream && !isNanoBanana && !isGptImage26 && !isMidjourney && !isTuziImage && !imageQualities.has(imageQuality)) return sendJson(res, 400, { error:'不支持的图片质量' }), true;
    const styleReferenceCount = midjourneyOptions?.styleReferenceCount || 0;
    let aspectRatio = null; let duration = null; let videoRequest = null;
    if (type === 'video') { videoRequest = validateVideoRequest(input, requestedReferenceCount); aspectRatio = videoRequest.aspectRatio; duration = videoRequest.duration; }
    const referenceLimits = styleReferenceCount ? { image:7 + styleReferenceCount, video:0, audio:0, total:7 + styleReferenceCount } : videoRequest?.referenceLimits;
    const referenceAssetIds = await validateReferenceAssets(user.id, input.referenceAssetIds, referenceLimits, { scope:referenceScope });
    const referenceCounts = referenceAssetCounts(user.id, referenceAssetIds, referenceScope);
    assertReferenceCountsWithinLimits(referenceCounts, referenceLimits);
    const referenceVideoBilled = type === 'video' && billsReferenceVideoSeconds(videoRequest.modelId) && referenceCounts.video > 0;
    const referenceVideoSeconds = referenceVideoBilled ? await billedReferenceVideoSeconds(user.id, videoRequest.modelId, referenceAssetIds, scope) : 0;
    // Stored files need the reference bucket; public links do not.
    const stagedImages = stagedReferenceImageCount(user.id, referenceAssetIds, referenceScope);
    if (stagedImages && !r2ReferenceConfigured) return sendJson(res, 503, { error:`${type === 'image' ? '图生图' : '图生视频'}参考图片暂时不可用，请稍后重试或联系支持` }), true;
    const modelId = type === 'image' ? requestedImageModelId : videoRequest.modelId;
    const pricedModelId = type === 'image' ? drawnModelId : modelId;
    if (!isModelEnabled(modelId) || !isModelEnabled(pricedModelId)) return sendJson(res, 503, { error:'当前模型暂不可用' }), true;
    const precheckSource = precheckSources.has(input.precheckSource) ? input.precheckSource : dramaProjectId ? 'drama' : type;
    const precheckMode = precheck && !previewOnly && promptPrecheck && precheckSource !== 'agent' ? promptPrecheck.mode() : 'off';
    const autoFix = Boolean(promptPrecheck?.autoFix?.(user.id));
    const precheckResult = precheckMode === 'off' ? null : promptPrecheck.scan(userPrompt, { modelId, autoFix });
    const excludedResult = precheckResult && midjourneyOptions?.negativePrompt ? promptPrecheck.scan(midjourneyOptions.negativePrompt, { modelId, excluded:true, autoFix }) : null;
    const precheckHits = [...(precheckResult?.hits || []), ...(excludedResult?.hits || [])];
    const precheckCounts = { banned:(precheckResult?.counts.banned || 0) + (excludedResult?.counts.banned || 0), suspect:(precheckResult?.counts.suspect || 0) + (excludedResult?.counts.suspect || 0) };
    const precheckEvent = precheckHits.length ? { userId:user.id, source:precheckSource, modelId, lexiconVersion:precheckResult.lexiconVersion, mode:precheckMode, hits:precheckHits } : null;
    if (precheckMode === 'enforce' && precheckCounts.banned && input.precheckConfirmed !== true) {
      recordPrecheck({ ...precheckEvent, outcome:'blocked' });
      return sendJson(res, 409, { error:'描述中有内容很可能导致生成失败，请确认后再提交', code:'PROMPT_PRECHECK_REQUIRED',
        precheck:{ counts:precheckCounts, hits:publicPrecheckHits(precheckResult.hits) } }), true;
    }
    // A real submission may take a paused channel's single trial; a price
    // preview only looks.
    const routeRequest = { logicalModelId:modelId, quality:videoRequest?.quality, duration, aspectRatio, generationType:videoRequest?.generationType, referenceCounts };
    const routeSelection = type === 'video' && videoRequest.provider === 'route' ? (previewOnly ? selectModelRoute : selectAndClaimModelRoute)({ ...routeRequest, availableOnly:true, promptLength:charLength(prompt) }) : null;
    if (type === 'video' && videoRequest.provider === 'route' && !routeSelection) {
      const promptLimit = modelRoutePromptLimit(routeRequest);
      if (charLength(prompt) > promptLimit) return sendJson(res, 400, { error:`当前模型的描述最多 ${promptLimit} 个字符，请精简后重试，或换用其他模型` }), true;
      const referenceProblem = modelRouteReferenceProblem(routeRequest);
      if (referenceProblem) return sendJson(res, 400, { error:referenceProblem }), true;
      return sendJson(res, 503, { error:'当前模型暂不可用，请稍后重试' }), true;
    }
    const imageRoute = type === 'image' && selectImageRoute ? editing ? midjourneyEditRoute({ masked, claim:!previewOnly }) : selectImageRoute(modelId, { promptLength:charLength(prompt), ...(isMidjourney ? { textLength:charLength(parseMidjourneyPrompt(prompt).text), midjourneyQuality:midjourneyQuality(midjourneyOptions, prompt) } : {}), resolution:isMidjourney ? midjourneyOptions.resolution : '', size, quality:imageQuality, draft:Boolean(midjourneyOptions?.draft), claim:!previewOnly }) : null;
    if (type === 'image' && selectImageRoute && !imageRoute) return sendJson(res, 503, { error:'当前模型暂不可用，请稍后重试' }), true;
    const imageRouteFields = imageRoute ? imageRouteTaskFields(imageRoute) : null;
    const provider = type === 'image' ? (imageRouteFields?.provider || (isTuziImage || isSeedream ? 'tuzi' : isGptImage26 ? 'wj' : 'duomi')) : routeSelection?.provider || videoRequest.provider;
    if (type === 'video' && stagedImages && !r2ReferencePublicBaseUrl) return sendJson(res, 503, { error:'图生视频参考图片暂时不可用，请稍后重试或联系支持' }), true;
    if (!routeSelection && !imageRoute && !providerReady(provider, type, videoRequest)) return sendJson(res, 503, { error:type === 'image' ? '图片生成服务尚未配置' : '视频生成服务尚未配置' }), true;
    const pricing = currentPricing();
    let pricingForTask = type === 'video' && videoRequest.pricing?.unit === 'second'
      ? { ...pricing, videoPerSecondMicro:creditsToMicro(videoRequest.pricing.amount) }
      : isMidjourney
        ? { ...pricing, imagePerRequestMicro:creditsToMicro(midjourneyPriceTier(pricedModelId, midjourneyOptions.resolution, { edit:editing }).credits) }
      : isSeedream
        ? { ...pricing, imagePerRequestMicro:creditsToMicro(seedream.credits) }
      : isNanoBanana
        ? { ...pricing, imagePerRequestMicro:creditsToMicro(nanoBanana.credits[imageQuality]) }
      : isGptImage26
        ? { ...pricing, imagePerRequestMicro:creditsToMicro(GPT_IMAGE_26_CREDITS) }
      : isTuziImage
        ? { ...pricing, imagePerRequestMicro:creditsToMicro(tuziImageCredits[imageQuality]) }
        : pricing;
    const imagePriceQuality = isMidjourney ? midjourneyPriceTier(pricedModelId, midjourneyOptions.resolution, { edit:editing }).quality : (isSeedream || isTuziImage || isNanoBanana || isGptImage26) ? imageQuality : '标准';
    const midjourneyOutputCount = midjourneyOptions?.draft ? MIDJOURNEY_DRAFT_SIZE : MIDJOURNEY_GROUP_SIZE;
    const quantity = isMidjourney ? midjourneyQuantity(input.quantity ?? midjourneyOutputCount, midjourneyOptions.draft) : input.quantity === undefined ? 1 : Number(input.quantity);
    const maxQuantity = type === 'image' ? 10 : 4;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !isMidjourney && quantity > maxQuantity) {
      const message = isMidjourney ? midjourneyOptions.draft ? '草稿模式的生成数量需为 24 或 48' : 'Midjourney 生成数量需为 4 的倍数（4–8）' : `${type === 'image' ? '图片' : '视频'}生成数量需为 1–${maxQuantity} 的整数`;
      return sendJson(res, 400, { error:message }), true;
    }
    const taskIds = generationRequestId ? Array.from({ length:quantity }, (_, index) => quantity === 1 ? generationRequestId : `${generationRequestId}-${index + 1}`) : Array.from({ length:quantity }, () => randomId());
    const bindDramaTasks = Boolean(dramaProject && dramaShot && input.quantity !== undefined);
    pricingForTask = type === 'video'
      ? { ...pricingForTask, videoBillingUnit:videoBillingUnit(pricing, modelId), videoPerSecondMicro:creditsToMicro(modelPrice(pricing, modelId, videoRequest.quality, pricingForTask.videoPerSecondMicro / 1_000_000)) }
      : { ...pricingForTask, imagePerRequestMicro:creditsToMicro(modelPrice(pricing, pricedModelId, imagePriceQuality, pricingForTask.imagePerRequestMicro / 1_000_000)) };
    const basePricingSnapshot = routeSelection
      ? { version:pricing.version, contentType:type, ...modelRouteCharge(routeSelection, videoRequest.duration, { referenceVideoSeconds }), routeId:routeSelection.id, routeVersion:routeSelection.version, upstreamModelId:routeSelection.upstreamModelId, markupPercent:20, priceVersion:publicRoutePriceVersion(routeSelection) }
      : pricingSnapshot(pricingForTask, type, type === 'video' ? duration : 1);
    const discountQuality = type === 'video' ? videoRequest.quality : imagePriceQuality;
    const pricingSnapshotValue = discountedSnapshot(basePricingSnapshot, modelDiscountBp(user.id, pricedModelId, discountQuality));
    if (routeSelection && input.expectedPriceVersion && input.expectedPriceVersion !== pricingSnapshotValue.priceVersion) return sendJson(res, 409, { error:'当前价格已变化，请刷新价格后重试', code:'PRICE_CHANGED', price:{ credits:pricingSnapshotValue.total, yuan:pricingSnapshotValue.total / 10, priceVersion:pricingSnapshotValue.priceVersion } }), true;
    const batchId = quantity > 1 ? randomId() : '';
    const chargedUnits = isMidjourney ? quantity / midjourneyOutputCount : quantity;
    // Edits and anything made from a finished picture are always paid for.
    const freeGroups = trial && isMidjourney && !editing && !midjourneyOptions.masked ? Math.min(chargedUnits, trialUsesLeft(user.id)) : 0;
    const totalCostMicro = pricingSnapshotValue.totalMicro * (chargedUnits - freeGroups);
    const discountFields = pricingSnapshotValue.discountBp ? { discount:discountRate(pricingSnapshotValue.discountBp), originalCredits:pricingSnapshotValue.originalTotalMicro * chargedUnits / 1000000 } : {};
    if (previewOnly) return sendJson(res, 200, { modelId, type, quantity, credits:totalCostMicro / 1000000, costMicro:totalCostMicro, ...(freeGroups ? { trialUses:freeGroups } : discountFields), priceVersion:pricingSnapshotValue.priceVersion || '', duration, size, quality:type === 'image' ? imageQuality : videoRequest.quality }), true;
    // The button said free; never charge for it without asking again.
    if (trial && Number(input.expectedTrialUses) > freeGroups) return sendJson(res, 409, { error:'免费体验次数有变化，请确认费用后重新生成', code:'TRIAL_CHANGED' }), true;
    if (totalCostMicro > maxCostMicro) return sendJson(res, 409, { error:'价格已变化或超出已授权费用，请重新确认', code:'AGENT_BUDGET_EXCEEDED' }), true;
    const tasks = Array.from({ length:quantity }, (_, index) => {
      const outputIndex = isMidjourney ? index % midjourneyOutputCount : null;
      const groupIndex = isMidjourney ? Math.floor(index / midjourneyOutputCount) : null;
      const outputIds = isMidjourney
        ? taskIds.slice(groupIndex * midjourneyOutputCount, (groupIndex + 1) * midjourneyOutputCount)
        : [];
      const isIncludedOutput = isMidjourney && outputIndex > 0;
      const isTrial = groupIndex !== null && groupIndex < freeGroups;
      return {
        ...taskExtras,
        id:taskIds[index], ownerId:user.id, originDeviceId:scope.deviceId, originWorkspaceId:scope.workspaceId, type, prompt, referenceAssetIds, provider,
        ...(dramaProjectId ? {dramaProjectId}:{}),
        ...(styleSnapshot ? {userPrompt,dramaStyleSnapshot:styleSnapshot,stylePromptMaxLength:promptMaxLength}:{}),
        model:type === 'video' ? minimaxH3RecordedModel({ videoModelId:videoRequest.modelId, videoProfile:videoRequest.profileKey, referenceImageCount:referenceCounts.image }, routeSelection?.upstreamModelId || videoRequest.model, routeSelection || {}) : modelId, modelId, size,
        quality:type === 'image' ? (isMidjourney ? midjourneyOptions.quality : imageQuality) : videoRequest.quality, aspectRatio, duration,
        ...(isMidjourney ? {
          midjourneyOptions,
          ...(autoFix ? { dropExcludedClothing:true } : {}),
          midjourneyOutputGroupIndex:groupIndex + 1,
          midjourneyOutputIndex:outputIndex,
          midjourneyOutputCount,
          midjourneyOutputIds:outputIds,
          midjourneyPrimaryId:outputIds[0],
        } : {}),
        ...(type === 'video' ? { referenceImageCount:referenceCounts.image, videoModelId:videoRequest.modelId, generationType:videoRequest.generationType, videoProfile:videoRequest.profileKey, maxReferenceImages:videoRequest.maxImages, referenceLimits:routeSelection ? { image:routeSelection.capabilities.image, video:routeSelection.capabilities.video, audio:routeSelection.capabilities.audio, total:routeSelection.capabilities.image + routeSelection.capabilities.video + routeSelection.capabilities.audio } : videoRequest.referenceLimits, dramaProjectId, dramaShotId } : {}),
        ...(imageRouteFields || {}),
        ...(routeSelection ? { routeId:routeSelection.id, routeVersion:routeSelection.version, routePriority:routeSelection.priority, routeDisplayName:routeSelection.displayName, routeAdapter:routeSelection.adapterType, routeBaseUrl:routeSelection.baseUrl, routeCredentialId:routeSelection.credentialId, routeTextPlaceholderImage:routeSelection.textPlaceholderImage } : {}),
        ...(generationRequestId ? { requestId:generationRequestId } : {}), ...(requestFingerprint ? { requestFingerprint } : {}), ...(quantity > 1 ? { batchId:generationRequestId || batchId, batchIndex:index + 1, batchSize:quantity } : {}),
        creditCost:isIncludedOutput || isTrial ? 0 : pricingSnapshotValue.total,
        creditCostMicro:isIncludedOutput || isTrial ? 0 : pricingSnapshotValue.totalMicro,
        ...(isTrial ? { trialUse:true } : {}),
        pricingVersion:pricingSnapshotValue.version, pricingSnapshot:pricingSnapshotValue,
        creditStatus:isIncludedOutput ? 'included' : 'charged', status:'queued', providerTaskId:'', assetId:'', error:'', createdAt:now(), updatedAt:now(), finishedAt:null,
      };
    });
    const existingTasks = tasks.map(task => findGeneration(user.id, task.id, scope));
    if (existingTasks.some(Boolean)) {
      if (!existingTasks.every(Boolean)) return sendJson(res, 409, { error:'重复生成请求的任务记录不完整，请联系支持' }), true;
      if (requestFingerprint && existingTasks.some(task => task.requestFingerprint && task.requestFingerprint !== requestFingerprint)) return sendJson(res, 409, { error:'同一个幂等键不能用于不同请求', code:'IDEMPOTENCY_KEY_REUSED' }), true;
      if (bindDramaTasks) { for (const task of existingTasks) if (!dramaShot.videoVersions.includes(task.id)) dramaShot.videoVersions.push(task.id); dramaShot.selectedVideoTaskId = existingTasks.at(-1).id; await saveDramaProject(user.id, dramaProject); }
      const boundProject = bindDramaTasks ? { project:publicDramaProject(dramaProject) } : {};
      if (quantity === 1) return sendJson(res, 202, { ...publicGeneration(existingTasks[0]), balance:walletOf(user.id).balance, ...boundProject }), true;
      return sendJson(res, 202, { tasks:existingTasks.map(publicGeneration), quantity, balance:walletOf(user.id).balance, ...boundProject }), true;
    }
    const chargeItems = tasks.map((task, index) => ({ generationId:task.id, costMicro:task.creditCostMicro, metadata:{ modelId, contentType:type, provider, pricingVersion:task.pricingVersion, ...discountEntryFields(task.pricingSnapshot, task.creditCostMicro), ...(task.trialUse && !isMidjourneyOutputChild(task) ? { note:'免费体验' } : {}), onCharged:() => { if (task.trialUse && !isMidjourneyOutputChild(task)) takeTrialUse(user.id, task.id); saveGeneration(user.id, task); if (generationRequestId && index === 0) createGenerationRequest({ userId:user.id, idempotencyKey:generationRequestId, requestHash:requestFingerprint, generationIds:taskIds }); if (!task.awaitingReferences && !isMidjourneyOutputChild(task)) enqueueGenerationJob({ userId:user.id, generationId:task.id }); } } }));
    let charged;
    try { charged = quantity === 1 ? await chargeGenerationMicro(user.id, tasks[0].id, tasks[0].creditCostMicro, chargeItems[0].metadata) : await chargeGenerationBatchMicro(user.id, chargeItems); }
    catch (error) {
      // Another submission spent the last free use first; nothing was saved.
      if (error.code === 'TRIAL_CHANGED') return sendJson(res, error.statusCode, { error:error.message, code:error.code }), true;
      throw error;
    }
    if (charged.error) return sendJson(res, charged.status, { error:charged.error, balance:charged.balance }), true;
    const effectiveTasks = tasks.map(task => findGeneration(user.id, task.id, scope) || task);
    if (bindDramaTasks) { for (const task of effectiveTasks) if (!dramaShot.videoVersions.includes(task.id)) dramaShot.videoVersions.push(task.id); dramaShot.selectedVideoTaskId = effectiveTasks.at(-1).id; await saveDramaProject(user.id, dramaProject); }
    effectiveTasks.forEach(task => { if (task.status === 'queued' && !isMidjourneyOutputChild(task)) enqueueGenerationJob({ userId:user.id, generationId:task.id }); });
    if (precheckEvent) recordPrecheck({ ...precheckEvent, generationIds:effectiveTasks.map(task => task.id),
      outcome:precheckOutcomes.has(input.precheckOutcome) ? input.precheckOutcome : precheckMode === 'shadow' ? 'shadow' : 'not_prompted' });
    const boundProject = bindDramaTasks ? { project:publicDramaProject(dramaProject) } : {};
    if (quantity === 1) return sendJson(res, 202, { ...publicGeneration(effectiveTasks[0]), balance:charged.balance, ...boundProject }), true;
    return sendJson(res, 202, { tasks:effectiveTasks.map(publicGeneration), quantity, balance:charged.balance, ...(freeGroups ? { trial:trialStatus(user.id) } : {}), ...boundProject }), true;
  }

    await execute();
    return res.result;
  }

  const maskedEdit = createMaskedEdit?.({ submitGeneration });

  async function handleGenerationSubmit(req, res) {
    const user = await requireUser(req, res); if (!user) return true;
    const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return true;
    const input = await bodyJson(req);
    const result = await submitGeneration({ user, scope, input, headerRequestId:String(req.headers['idempotency-key'] || '').trim(), precheck:true, trial:true });
    sendJson(res, result.status, result.data);
    return true;
  }

  const generationRoute = async function generationRoute(req, res, url) {
    if (await handleModelQuote(req, res, url)) return true;
    if (url.pathname === '/api/generations' && req.method === 'POST') return handleGenerationSubmit(req, res);
    if(url.pathname==='/api/speech/voices'&&req.method==='GET') {
      const user=await requireUser(req,res);if(!user)return true;
      if(!requireDesktopWorkspaceScope(req,res))return true;
      await speech.refreshVoices();
      return sendJson(res,200,{voices:speech.voices(user.id)}),true;
    }
    return handleGenerations(req, res, url);
  };
  generationRoute.submit = submitGeneration;
  return generationRoute;
}
