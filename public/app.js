import { openLyricsWriter } from './features/music/lyrics.js?v=2';
import { mountMusicReference, selectMusicReference } from './features/music/reference.js?v=4';
import { changeMusicMode, musicModels, musicQuantityMax, musicPayload, musicPromptField, musicSettings, musicTags, newMusicDraft, toggleMusicTag } from './features/music/catalog.js?v=7';
import { modelLogoUrls, modelLogoMarkup } from './components/model-logo.js?v=26';
import { releaseNotesFor } from './features/updates/release-notes.js?v=2';
import { defaultVideoDuration } from './features/generation/video-defaults.js?v=12';
import { createConfigSync } from './state/config-sync.js?v=2';
import { MIDJOURNEY_DRAFT_SIZE, typesMidjourneyDraft, isMidjourneyModel, midjourneyCredits, midjourneyEditAvailable, midjourneyEditProblem, midjourneyJobModel, midjourneyModel, midjourneyPriceQuality, midjourneyStyleImageLimit, profileCodesFromText, styleCodesFromText, typesMidjourneyEdit } from './state/midjourney.js?v=5';
import { MIDJOURNEY_OPTION_HINTS, MIDJOURNEY_REFERENCE_HINTS, MIDJOURNEY_STYLE_IMAGE_HINT, asksToKeepPerson } from './state/midjourney-hints.js?v=1';
import { officialPriceDiscount, priceComparisonRow, requestPricePerSecond } from './state/official-model-prices.js?v=20';
import { createModelPriceNotice } from './state/model-price-notice.js?v=1';
import { listSignature, mergeActiveRecords, mergeRecordsAddedDuringRequest, recordSignature } from './list-sync.js?v=3';
import { replaceAssetMentions } from './video-prompt.js?v=8';
import { canRemoveImportedLocalAsset, cloudAssetFromDesktopSync, isRemoteReferenceReady, needsReferenceUpload, withoutSupersededLocalFiles } from './desktop-media-sync.js?v=16';
import { createApiClient } from './api-client.js?v=4';
import { createRecordIndexes } from './state/records.js?v=2';
import { createDesktopScope } from './platform/desktop-scope.js?v=4';
import { createTaskPoller } from './features/generation/polling.js?v=5';
import { createGenerationPresentation } from './features/generation/presentation.js?v=7';
import { createVideoUpscaleController, isVideoUpscaleTask } from './features/generation/upscale-controller.js?v=3';
import { IMAGE_4K_LABEL, IMAGE_4K_MODEL_ID, canUpscaleTo4k, image4kCredits, image4kIcon, image4kResultOf, isImage4kTask } from './features/generation/image-4k.js?v=2';
import { collapseDraftGroups, draftsOf, isDraftGroup } from './features/generation/draft-groups.js?v=1';
import { MASKED_EDIT_LABEL, isMaskedEditTask } from './features/generation/masked-edit.js?v=1';
import { createMaskedEditController } from './features/generation/masked-edit-controller.js?v=1';
import { canVaryPicture, isMidjourneyActionTask, midjourneyActionCredits, midjourneyActionLabel } from './features/generation/midjourney-actions.js?v=1';
import { createCreditPresentation } from './features/credits/presentation.js?v=12';
import { createRechargePromotion } from './features/promotions/recharge-promotion.js?v=1';
import { createCreditRedemptionController } from './features/credits/redemption.js?v=3';
import { trialClaimedText, trialCostText, trialUsesFor } from './features/credits/trial.js?v=1';
import { createCreditShortagePrompt, isInsufficientCreditsError } from './features/credits/shortage.js?v=1';
import { createPromptEditorCodec, linkTextMentions, pastePlainText, textMentionEntries } from './components/prompt-editor.js?v=3';
import { createAccountScope } from './state/account-scope.js?v=2';
import { createNotificationController } from './features/notifications/controller.js?v=12';
import { emptyHistory, resetAccountState } from './state/account-state.js?v=4';
import { createAccountLifecycle } from './state/account-lifecycle.js?v=1';
import { createMediaController } from './features/media/controller.js?v=16';
import { createVideoPreviews } from './features/media/video-previews.js?v=6';
import { createJustifiedFileLayout } from './features/media/justified-layout.js?v=4';
import { mediaRatio, rememberMediaRatio } from './features/media/media-ratio.js?v=1';
import { createOffscreenImages } from './features/media/offscreen-images.js?v=1';
import { imageThumbnailUrl } from './features/media/thumbnail-url.js?v=2';
import { createSupportLogController } from './features/support/controller.js?v=3';
import { createSupportChatController } from './features/support/chat-controller.js?v=1';
import { createFeedbackController } from './features/feedback/controller.js?v=1';
import { createDesktopUpdateExit } from './platform/desktop-update-exit.js?v=3';
import { createProjectLibrary, openProjectTypeDialog } from './features/projects/library.js?v=5';
import { createDramaStyleDialog } from './features/drama/style-dialog.js?v=4';
import { createPromptPrecheck } from './features/prompt-precheck/guard.js?v=4';
import { createErrorReporter } from './features/errors/reporter.js?v=1';
import { createOnboardingController } from './features/onboarding/controller.js?v=3';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const toggleClass = (element, className, force) => element?.classList.toggle(className, force);
const assetPreviewUrl = file => file?.kind === 'image' ? (String(file.url || '').startsWith('gugu-media://') ? file.url : (file.previewUrl || file.url || '')) : (file?.url || '');
const state = { user:null, route:'image', authMode:'sms', tasks:[], generationPreparations:[], generationTab:'works', generationHistory:emptyHistory(), files:[], credits:0, creditTransactions:[], creditTransactionsLoaded:false, creditWallet:{ balance:0, held:0, available:0 }, creditDetailTab:'spend', creditDetailRestoreFocus:null, creditPurchaseRestoreFocus:null, alipayTopupCredits:10, purchaseProvider:'wechat', wechatTopupAmount:'1', wechatCustomAmount:'', wechatPayRestoreFocus:null, alipayOrderNo:'', notifications:[], unreadNotifications:0, pricing:{ image:1, videoPerSecond:1, signupBonus:50, yuanPerCredit:.1 }, modelQuote:null, config:{}, dramaAnalysis:null, dramaProject:null, dramaLoading:false, initialSyncReady:false, fileKind:'all', referenceTarget:'image', referenceKind:'all', refs:{ image:[], video:[], style:[] }, imagePromptMentions:[], videoPromptMentions:[], videoGenerationType:'TEXT', videoFrames:{ first:'', last:'' }, videoFrameTarget:'', dialogSelection:[], uploadJobs:[], detailTaskId:null, previewFileId:null };
const accountScope = createAccountScope({ getUser: () => state.user });
const alipayOrderStorageKey = user => `gugu_alipay_order:${encodeURIComponent(String(user?.id || user?.username || 'anonymous'))}`;
let referenceDialogCommitted = false;
let referenceDialogOriginal = null;
let canvasAssetRequest = null;
let referenceLibraryRequest=0;
const recordIndexes = createRecordIndexes({ getFiles: () => state.files, getTasks: () => state.tasks, getHistory: () => state.generationHistory });
const fileById = recordIndexes.fileById;
const taskById = recordIndexes.taskById;
const taskForAsset = recordIndexes.taskForAsset;
let openDraftGroupId = '';
let lastTaskRender = { route:'', tab:'', ready:null, tasks:null, preparations:null, files:null };
const failedWorkRetentionMs = 5 * 60 * 1000;
const transientFailureDeadlines = new Map();
const transientFailureTimers = new Map();
// The 创作 home keeps the internal route name "agent"; the 项目 page keeps "drama".
const routePaths = Object.freeze({ agent:'/create', assistant:'/assistant', image:'/image', video:'/video', music:'/music', drama:'/projects', files:'/files' });
const legacyRoutePaths = Object.freeze({ '/agent':'agent', '/lab':'agent', '/drama':'drama' });
const authPath = '/login';
const dramaProjectPath = /^\/projects\/drama(?:\/([\w-]+))?\/?$/;
const dramaProjectIdFromPath = (pathname = window.location.pathname) => decodeURIComponent(pathname.match(dramaProjectPath)?.[1] || '');
const routeFromPath = pathname => dramaProjectPath.test(pathname) ? 'drama' : /^\/projects\/[\w-]+\/?$/.test(pathname) ? 'project' : Object.entries(routePaths).find(([, path]) => path === pathname)?.[0] || legacyRoutePaths[pathname] || 'agent';
const taskSignatureFields = ['id','type','musicMode','title','musicCoverUrl','musicVersion','status','progress','progressStage','awaitingReferences','assetId','updatedAt','error','failure','creditStatus','prompt','size','quality','aspectRatio','duration','videoModelId','modelId','midjourneyOptions','createdAt','submittedAt','finishedAt'];
const fileSignatureFields = ['id','name','kind','mimeType','size','url','remoteUrl','directUrl','localStatus','localPath','deliveryStatus','remoteStatus','referenceSourceAvailable','updatedAt','sourceGenerationId','createdAt'];
const taskCardSignatureFields = taskSignatureFields.filter(field => field !== 'updatedAt');
const fileCardSignatureFields = fileSignatureFields.filter(field => field !== 'updatedAt');
let tasksRequest = null;
let desktopSyncInfo = { deviceId:'', workspaceId:'', cursor:'' };
const activePollDelay = 2000;
const notificationPollDelay = 60000;
let desktopUpdateUnsubscribe = null;
let desktopWindowStateUnsubscribe = null;
let desktopAccountEpoch = 0;
let desktopUpdateReminderSnoozed = false;
let desktopUpdateDialogDismissed = false;
const generationSubmissionForms = new WeakSet();
let desktopUpdateState = { status: 'idle' };
let rechargePromotion = null;
let desktopClientInfo = {};
const desktopUpdateExit = createDesktopUpdateExit({ getBridge: () => window.guguDesktop, getInfo: () => desktopClientInfo, closeWindow: () => window.close() });
const desktopDownloadUrl = 'https://guguai.xyz/#download';
const isWindows071 = () => desktopClientInfo.platform === 'win32' && desktopClientInfo.version === '0.7.1';
const legacyWindowsUpdateStatuses = new Set(['available', 'downloading', 'downloaded', 'installing', 'error']);
let routeRenderFrame = 0;
let routeRenderTimer = 0;
let routeRenderEpoch = 0;

const desktopScope = createDesktopScope({ getWindow: () => window, getSyncInfo: () => desktopSyncInfo, getMediaKind: item => desktopMediaKind(item) });
const desktopScopeHeaders = desktopScope.headers;
const apiResponseShape = url => /\/api\/generations\?/.test(String(url)) && /(?:^|[?&])(?:ids|view)=/.test(String(url)) ? 'array' : 'object';
const { request: requestApi, page: apiPage } = createApiClient({ scopeHeaders: desktopScopeHeaders, responseShapeFor: apiResponseShape });
const creditShortage = createCreditShortagePrompt({
  toast: message => toast(message),
  openPurchase: () => { void openCreditPurchase(); },
  isPurchaseOpen: () => Boolean(document.querySelector('#creditPurchaseDialog')?.open),
});
// Every module receives this wrapper, so any paid action that comes back short
// prompts first and then opens the purchase dialog, whichever page started it.
const api = (url, options) => requestApi(url, options).catch(error => {
  if (isInsufficientCreditsError(error)) creditShortage.notify(error.message);
  throw error;
});
createErrorReporter({
  headers: () => window.guguDesktop ? { ...desktopScopeHeaders(), 'X-GuGu-Desktop':'1' } : {},
  meta: () => ({ appVersion:String(desktopClientInfo.version || ''), platform:String(desktopClientInfo.platform || '') }),
}).install(window);
const promptPrecheck = createPromptPrecheck({ api });
const projectLibrary = createProjectLibrary({
  api,
  accountSnapshot: accountScope.snapshot,
  isAccountCurrent: accountScope.isCurrent,
  toast: message => toast(message),
  onOpen: item => openProjectItem(item),
  onCreate: () => void startProjectCreation(),
  onRename: (item, trigger) => void renameProjectItem(item, trigger),
  onDelete: item => void deleteProjectItem(item),
  onShowAll: () => navigate('drama'),
});
function clearFileReferencesForIds(assetIds) {
  const ids = new Set((Array.isArray(assetIds) ? assetIds : [assetIds]).map(value => String(value || '')).filter(Boolean));
  for (const id of ids) {
    clearFileReferences(id);
    state.refs.image = state.refs.image.filter(value => !ids.has(String(value || '')));
    state.refs.video = state.refs.video.filter(value => !ids.has(String(value || '')));
    state.refs.style = state.refs.style.filter(value => !ids.has(String(value || '')));
    if (ids.has(String(state.videoFrames.first || ''))) state.videoFrames.first = '';
    if (ids.has(String(state.videoFrames.last || ''))) state.videoFrames.last = '';
  }
}
function renderAfterDesktopAssetHydration() {
  if (fileById(state.previewFileId)?.localStatus === 'missing') $('#previewDialog')?.close();
  if (fileById(taskById(state.detailTaskId)?.assetId)?.localStatus === 'missing' && $('#generationDetailDialog')?.open) closeGenerationDetail();
  if (state.route === 'files') {
    if (state.initialSyncReady) scheduleRouteContentRender('files', false);
  }
  renderReferences();
  if (['image', 'video', 'music'].includes(state.route) && state.initialSyncReady) scheduleRouteContentRender(state.route, false);
  else if (state.route === 'drama') dramaController?.refreshTasks?.();
  else if (['agent', 'project'].includes(state.route)) agentController?.refreshTasks?.();
}
const mediaController = createMediaController({
  state,
  api,
  desktopScope,
  recordIndexes,
  fileById,
  accountSnapshot:accountScope.snapshot,
  isAccountCurrent:accountScope.isCurrent,
  getAccountEpoch:() => desktopAccountEpoch,
  getDesktopSyncInfo:() => desktopSyncInfo,
  setDesktopSyncInfo:info => { desktopSyncInfo = info; },
  getWindow:() => window,
  getFileKind:() => state.fileKind,
  getFileSearch:() => $('#fileSearch')?.value?.trim() || '',
  matchesLibraryFile:file => libraryFileMatches(file),
  clearFileReferencesForIds,
  onChanged:() => renderAfterDesktopAssetHydration(),
  onError:(error, context) => {
    if (context?.action === 'show-folder') toast(`打开失败：${error.message}`);
    if (context?.action === 'copy-asset') toast(`复制失败：${error.message}`);
    if (context?.action === 'load-files') toast(`素材库加载失败：${error.message}`);
  },
  removeDramaAssemblyAssets:(assetIds, projectId) => {
    if (dramaController) return dramaController.removeAssemblyVideosForAssets?.(assetIds, projectId);
    if (!projectId) return undefined;
    return ensureDramaController().then(controller => controller.removeAssemblyVideosForAssets?.(assetIds, projectId));
  },
  refreshDramaProject:options => dramaController?.refreshProject?.(options),
});
const desktopLocalClientAsset = mediaController.desktopLocalClientAsset;
const syncDesktopDeliveries = mediaController.syncDesktopDeliveries;
const loadFiles = mediaController.loadFiles;
const loadReferenceFiles = mediaController.loadReferenceFiles;
const loadFilesByIds = mediaController.loadFilesByIds;
const removeDesktopCloudAssets = mediaController.removeDesktopCloudAssets;
const claimLegacyWorkspace = mediaController.claimLegacyWorkspace;
const showDesktopAssetInFolder = mediaController.showAssetInFolder;
const copyDesktopAssetToClipboard = mediaController.copyAssetToClipboard;
async function confirmGenerationDeletion(task, { title = '确认删除作品' } = {}) {
  const failed = task?.status === 'failed';
  if (!await confirmDelete({
    title,
    message: failed ? '失败作品删除后无法恢复。' : '作品、关联文件和短剧引用都会删除，且无法恢复。',
  })) return false;
  if (failed) return true;
  return confirmDelete({
    title:'再次确认永久删除',
    message:'这是已生成的内容。确认继续删除作品、关联文件和所有短剧引用吗？',
  });
}
async function confirmFileDeletion(file) {
  const task = taskForAsset(file);
  if (file?.sourceGenerationId) {
    // A task can be outside the current paginated list. The presence of a
    // sourceGenerationId still means this is generated content, so keep the
    // stronger two-step confirmation even when its status is not hydrated.
    return confirmGenerationDeletion(task || { status:'completed' });
  }
  return confirmDelete({ title:'确认删除素材', message:'素材一旦删除，无法恢复。' });
}
const esc = (value='') => String(value).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const notificationController = createNotificationController({ state, api, esc, toast, accountSnapshot:accountScope.snapshot, isAccountCurrent:accountScope.isCurrent });
// The style picker opens before the drama workspace finishes loading; the
// workspace keeps downloading while a style is being chosen.
const dramaCreateDialog = createDramaStyleDialog({ api, esc, toast, isCurrent:request => accountScope.isCurrent(request.account),
  onCreate:async (style, request) => {
    const controller = await ensureDramaController();
    return accountScope.isCurrent(request.account) ? controller.create(style) : false;
  },
});
const { load:loadNotifications, render:renderNotifications, setPanelOpen:setNotificationPanelOpen, schedulePanelClose:scheduleNotificationPanelClose, markRead:markNotificationRead, markAllRead:markAllNotificationsRead } = notificationController;
const feedbackController = createFeedbackController({ api, toast, closeNotifications:() => setNotificationPanelOpen(false), getClientInfo:() => desktopClientInfo });
feedbackController.init();
const setAccountMenuOpen = open => {
  $('#accountMenu').classList.toggle('hidden', !open);
  $('#accountButton').setAttribute('aria-expanded', String(open));
  if (!open) setNotificationPanelOpen(false);
};
const onboardingController = createOnboardingController({
  api, getUser:() => state.user, setMenuOpen:setAccountMenuOpen,
  // 看到欢迎弹窗的当天不再自动弹出模型价格。
  onWelcome:() => markModelPricesAutoOpened(),
  openHelp:() => window.open('/help#quick-start', '_blank', 'noopener'),
});
$('#onboardingButton').onclick = event => {
  event.stopPropagation();
  setAccountMenuOpen(false);
  onboardingController.openWelcome();
};
const supportLogController = createSupportLogController({ api, toast, closeNotifications:() => setNotificationPanelOpen(false), getClientInfo:() => desktopClientInfo, getSyncInfo:() => desktopSyncInfo });
const supportChatController = createSupportChatController({
  api,
  toast,
  closeNotifications: () => setNotificationPanelOpen(false),
  getClientInfo: () => desktopClientInfo,
  getSyncInfo: () => desktopSyncInfo,
  getCurrentRoute: () => state.route,
  accountSnapshot: accountScope.snapshot,
  isAccountCurrent: accountScope.isCurrent,
});
supportChatController.init();
const generationPresentation = createGenerationPresentation({ escapeHtml:esc });
const { taskProgress, videoProgressLabel, videoProgressMarkup, generationPreparationMarkup } = generationPresentation;
const videoUpscale = createVideoUpscaleController({
  $, api, toast, setCreditBalance,
  creditText:value => creditText(value), fileById, taskById, observeTaskFailure,
  getBalance:() => state.credits,
  onInsufficientCredits:message => creditShortage.notify(message),
  onTasksChanged:tasks => {
    if (tasks.length) {
      state.tasks = [...tasks, ...state.tasks.filter(item => !tasks.some(task => task.id === item.id))];
      mergeTasksIntoLoadedHistory(tasks);
    }
    renderTasks();
    if (tasks.length) void loadTasks({ background:true });
  },
});
const image4kPending = new Set();
const image4kText = () => `${IMAGE_4K_LABEL} · ${creditText(image4kCredits(state.config?.modelPrices))} 积分`;
// One click makes a separate 4K copy. A picture that already has one opens it
// instead; the server answers with the same record and charges nothing.
async function upscaleImageTo4k(sourceId) {
  if (!sourceId || image4kPending.has(sourceId)) return;
  image4kPending.add(sourceId);
  try {
    const result = await api('/api/generations/image-4k', { method:'POST', body:JSON.stringify({ sourceGenerationId:sourceId }) });
    const [task] = result.tasks;
    state.tasks = [task, ...state.tasks.filter(item => item.id !== task.id)];
    mergeTasksIntoLoadedHistory([task]);
    if (result.balance !== undefined) setCreditBalance(result.balance);
    renderTasks();
    if (result.existing && task.status === 'completed') {
      if (task.assetId && !fileById(task.assetId)) await loadFilesByIds([task.assetId]).catch(error => console.warn('[image-4k] 作品读取失败', error.message));
      if (state.detailTaskId) closeGenerationDetail();
      openGenerationDetail(task.id);
      return;
    }
    if (state.detailTaskId) closeGenerationDetail();
    toast(result.existing ? '这张图片的 4K 版本正在生成' : '已开始生成 4K 图片');
    scheduleTaskPoll(0);
  } catch (error) {
    if (!isInsufficientCreditsError(error)) toast(error.message);
    if (error.code === 'UPSCALE_NOT_SUPPORTED') void loadTasks({ background:true });
  } finally { image4kPending.delete(sourceId); }
}
// The versions that can redraw a painted area now, with their price for four pictures.
const maskedEditModels = () => imageModelOptions().filter(model => isMidjourneyModel(model.id) && midjourneyEditAvailable(model.id, state.config?.modelPrices)).map(model => ({
  id:model.id, label:model.label.replace(/^Midjourney\s+/, ''),
  credits:state.config.modelPrices.find(item => item.modelId === midjourneyJobModel(model.id, true) && item.quality === midjourneyPriceQuality('1k', true))?.credits,
}));
const maskedEdit = createMaskedEditController({
  $, api, toast, promptPrecheck, creditText:value => creditText(value), models:maskedEditModels,
  onCreated:result => {
    showNewTasks(result);
    if ($('#previewDialog').open) $('#previewDialog').close();
  },
});
const maskedEditText = () => { const credits = maskedEditModels()[0]?.credits; return credits === undefined ? MASKED_EDIT_LABEL : `${MASKED_EDIT_LABEL} · ${creditText(credits)} 积分`; };
function openMaskedEdit(asset, options = {}) {
  if (!asset || asset.kind !== 'image' || !requireDesktopLocalAsset(asset)) return;
  if (!maskedEditModels().length) return toast('局部重画暂时不可用，请稍后重试');
  void maskedEdit.open({ asset, ...options });
}
const maskTaskPicture = task => openMaskedEdit(fileById(task?.assetId), { sourceGenerationId:task?.id, model:task?.modelId });
// Trying again opens the original with the same painted area and description.
async function reopenMaskedEdit(task) {
  const generationId = task.maskedSource?.generationId || '';
  const ids = [...new Set([task.referenceAssetIds?.[0], taskById(generationId)?.assetId].filter(Boolean))];
  if (!ids.some(id => fileById(id))) await loadFilesByIds(ids).catch(error => console.warn('[masked-edit] 原图加载失败', error.message));
  const asset = ids.map(id => fileById(id)).find(Boolean);
  if (!asset) return toast('原图已不在作品列表中，请换一张图片');
  openMaskedEdit(asset, { sourceGenerationId:generationId, prompt:task.prompt || '', model:task.modelId, jobId:String(task.id).replace(/-\d+$/, '') });
}
function showNewTasks(result) {
  closeDraftGroup();
  const ids = new Set(result.tasks.map(task => task.id));
  state.tasks = [...result.tasks, ...state.tasks.filter(item => !ids.has(item.id))];
  mergeTasksIntoLoadedHistory(result.tasks);
  if (result.balance !== undefined) setCreditBalance(result.balance);
  renderTasks();
  if (state.detailTaskId) closeGenerationDetail();
  scheduleTaskPoll(0);
}
const midjourneyActionPending = new Set();
const midjourneyActionText = (label, task, kind) => {
  const credits = midjourneyActionCredits(state.config?.modelPrices, task, kind);
  return credits === null ? label : `${label} · ${creditText(credits)} 积分`;
};
// Makes four new pictures from one; every click makes another group.
async function runMidjourneyAction(sourceId, kind, direction = '') {
  if (!sourceId || midjourneyActionPending.has(sourceId)) return;
  midjourneyActionPending.add(sourceId);
  try {
    const result = await api('/api/generations/midjourney-action', { method:'POST', body:JSON.stringify({ sourceGenerationId:sourceId, kind, direction, requestId:crypto.randomUUID() }) });
    showNewTasks(result);
    toast(`已开始生成${midjourneyActionLabel({ kind, direction })}，完成后会得到 4 张新图片`);
  } catch (error) {
    if (!isInsufficientCreditsError(error)) toast(error.message);
    if (error.code === 'ACTION_NOT_SUPPORTED') void loadTasks({ background:true });
  } finally { midjourneyActionPending.delete(sourceId); }
}
function assetImageMarkup(file, alt = '', attributes = ' loading="lazy" decoding="async"') {
  const preview = imageThumbnailUrl(assetPreviewUrl(file));
  const original = String(file?.url || file?.remoteUrl || '');
  const fallback = preview && original && preview !== original ? ` data-original-src="${esc(original)}"` : '';
  return `<img src="${esc(preview)}" alt="${esc(alt)}"${fallback}${attributes}>`;
}
function isDesktopAssetSyncing(file) {
  if (file?.localStatus === 'missing') return false;
  return Boolean(window.guguDesktop && file && file.localStatus !== 'saved' && !String(file.url || '').startsWith('gugu-media://')) || mediaController.isHydrating(file);
}
// Cloud copies are deleted a few days after a device saved the file. On any
// other computer the work then has nothing left to download.
function cloudCopyGone(file) {
  return Boolean(file?.remoteExpiredAt && file.localStatus !== 'saved' && ['local_only', 'expired'].includes(file.remoteStatus));
}
function taskLocalSyncing(task, file = fileById(task?.assetId)) {
  if (file?.localStatus === 'missing' || cloudCopyGone(file)) return false;
  if (!window.guguDesktop || task?.status !== 'completed' || !task.assetId) return false;
  const localReady = Boolean(file && file.localStatus === 'saved' && !isDesktopAssetSyncing(file));
  // A completed cloud task can be rendered before startup recovery has found
  // or downloaded its local copy. That gap is loading, not a missing result.
  return !localReady;
}
function taskDisplayStatus(task, file = fileById(task?.assetId)) {
  // Generation completion is terminal. Local delivery has its own syncing UI
  // and must never make a completed provider task look as if it is generating again.
  return task?.status;
}
function failureDeadline(task, observedAt = Date.now()) {
  const source = Date.parse(task?.finishedAt || task?.updatedAt || task?.createdAt || '');
  return (Number.isFinite(source) ? source : observedAt) + failedWorkRetentionMs;
}
function clearTransientFailureTimer(id) {
  const timer = transientFailureTimers.get(id);
  if (timer) window.clearTimeout(timer);
  transientFailureTimers.delete(id);
}
function transientFailureVisible(task, now = Date.now()) {
  if (task?.status !== 'failed' || !task?.id) return false;
  const deadline = transientFailureDeadlines.get(task.id);
  return Number.isFinite(deadline) && deadline > now;
}
function expireTransientFailure(id) {
  clearTransientFailureTimer(id);
  transientFailureDeadlines.delete(id);
  // The task array is deliberately retained for history and is therefore not
  // replaced when the works-only deadline elapses. Invalidate the gallery
  // render snapshot so the failed card is actually removed at the deadline.
  lastTaskRender.tasks = null;
  if (['image', 'video', 'music'].includes(state.route)) renderTasks();
}
function observeTaskFailure(task, previous = null, { force=false } = {}) {
  if (!task?.id || task.status !== 'failed') return;
  if (previous?.status === 'failed' && transientFailureDeadlines.has(task.id)) return;
  // A failed row read from history or a project during startup is not a new
  // failure event. Only a status transition observed from an in-session
  // task (or an explicit local cancellation) may start works retention.
  if (!force && (!previous || previous.status === 'failed')) return;
  clearTransientFailureTimer(task.id);
  const deadline = failureDeadline(task);
  if (deadline <= Date.now()) {
    transientFailureDeadlines.delete(task.id);
    return;
  }
  transientFailureDeadlines.set(task.id, deadline);
  transientFailureTimers.set(task.id, window.setTimeout(() => expireTransientFailure(task.id), Math.max(0, deadline - Date.now())));
}
function pruneExpiredTransientFailures(now = Date.now()) {
  for (const [id, deadline] of transientFailureDeadlines) if (deadline <= now) expireTransientFailure(id);
}
function clearTransientFailures() {
  for (const timer of transientFailureTimers.values()) window.clearTimeout(timer);
  transientFailureTimers.clear();
  transientFailureDeadlines.clear();
}
function mergeTasksIntoLoadedHistory(tasks = []) {
  for (const task of Array.isArray(tasks) ? tasks : [tasks]) {
    const entry = state.generationHistory[task?.musicMode ? 'music' : task?.type];
    if (!entry?.loaded || !task?.id) continue;
    entry.items = [task, ...entry.items.filter(item => item.id !== task.id)];
  }
  if (state.generationTab === 'history') renderGenerationHistory();
}
function desktopSyncMarkup(task) {
  const delivery = mediaController.downloadState(task?.assetId);
  if (delivery?.status === 'failed') return `<div class="skeleton-progress" role="status"><span>${esc(delivery.error || '保存失败')}</span><button type="button" class="retry-local-download" data-asset-id="${esc(task.assetId)}">重新保存</button></div>`;
  const label = delivery?.status === 'retrying' ? '网络较慢，仍在保存…' : '正在保存到本地…';
  return `<div class="skeleton-progress" role="status" aria-live="polite" aria-label="${label}"><div class="skeleton-progress-head"><span><i aria-hidden="true"></i>${label}</span></div></div>`;
}
function requireDesktopLocalAsset(file) {
  if (file?.localStatus === 'missing') { toast('文件不存在，请重新选择'); return false; }
  if (!isDesktopAssetSyncing(file)) return true;
  toast('文件还在保存，请稍后再预览');
  return false;
}
// Desktops that advertise video covers return a still frame for local videos.
const videoCoverUrl = src => window.guguDesktop?.capabilities?.videoCovers && String(src || '').startsWith('gugu-media://') ? imageThumbnailUrl(src) : '';
const videoPreviews = createVideoPreviews({ root:document.body, IntersectionObserver:window.IntersectionObserver, MutationObserver:window.MutationObserver, coverUrl:videoCoverUrl, onCoverSize:(video, width, height) => rememberCardMediaRatio(video, width, height) });
// Release decoded previews outside each scrolling workspace, including generation history.
[['#fileGrid', '.file-card:not(.upload-job-card) img'], ['#referenceGrid', '.reference-option img'], ['#generationGrid', '.card-media img', '600px'], ['#generationHistory', '.history-thumb img', '600px']].forEach(([selector, images, margin]) => {
  const root = document.querySelector(selector);
  if (root) createOffscreenImages({ root, selector:images, margin, IntersectionObserver:window.IntersectionObserver, MutationObserver:window.MutationObserver, getComputedStyle:element => window.getComputedStyle(element) }).scan();
});
const fileLibraryLayout = createJustifiedFileLayout($('#fileGrid'));
let videoPreviewScanFrame = 0;
function hydrateVisibleVideoPreviews() {
  videoPreviewScanFrame = 0;
  videoPreviews.scan();
}
function scheduleVideoPreviewHydration() {
  if (!videoPreviewScanFrame) videoPreviewScanFrame = requestAnimationFrame(hydrateVisibleVideoPreviews);
}
function videoPreviewMarkup(file, className = '') {
  if (String(file?.url || '').startsWith('gugu-media://')) {
    scheduleVideoPreviewHydration();
    return `<video data-preview-src="${esc(file.url)}" preload="none" muted playsinline></video><span class="play-mark"><svg viewBox="0 0 24 24"><path d="m9 7 8 5-8 5z"/></svg></span>`;
  }
  return `<span class="video-placeholder${className ? ` ${className}` : ''}" aria-hidden="true"><span class="play-mark"><svg viewBox="0 0 24 24"><path d="m9 7 8 5-8 5z"/></svg></span></span>`;
}
document.addEventListener('error', event => {
  const media = event.target;
  if (media instanceof HTMLImageElement) {
    const original = media.dataset.originalSrc;
    if (!original || media.dataset.previewFallback === 'true') return;
    media.dataset.previewFallback = 'true';
    media.src = original;
    return;
  }
  if (!(media instanceof HTMLVideoElement)) return;
  if (media.dataset.previewSrc) {
    videoPreviews.fail(media);
    return;
  }
  const src = media.currentSrc || media.src || media.dataset.previewSrc || '';
  if (!src.startsWith('gugu-media://')) return;
  console.warn('[desktop] 本地视频播放失败，刷新本地索引并尝试重新同步', {
    src,
    networkState: media.networkState,
    readyState: media.readyState,
    errorCode: media.error?.code || 0,
  });
  void loadFiles({ background:true });
}, true);
const videoRichEditorEmptyChar = '\u200B';
let videoPromptMentionRequest = null;
let videoPromptCompositionFrame = 0;
const videoPromptCodec = createPromptEditorCodec({ mentionClass: 'video-prompt-mention', mentionSelector: '[data-video-prompt-mention-id]', labelAttribute: 'videoPromptMentionLabel', emptyChar: videoRichEditorEmptyChar });
const imagePromptCodec = createPromptEditorCodec({ mentionClass: 'image-prompt-mention', mentionSelector: '[data-image-prompt-mention-id]', labelAttribute: 'imagePromptMentionLabel', emptyChar: videoRichEditorEmptyChar });

function videoPromptEditor() { return $('#videoPrompt'); }
function videoPromptMentionLabel(mention, file) { return String(mention?.label || file?.name || '未命名素材').replace(/^@/, '').trim() || '未命名素材'; }
function videoPromptMentionKindLabel(kind) { return ({ image:'图片', video:'视频', audio:'音频' }[kind] || '素材'); }
function videoPromptMentionMarkup(mention, resolvedFile = null) {
  const file = resolvedFile || state.files.find(item => item.id === mention?.id);
  const label = videoPromptMentionLabel(mention, file);
  if (!file) return esc(`@${label}`);
  const preview = file.kind === 'image'
    ? assetImageMarkup(file, label)
    : file.kind === 'video'
      ? videoPreviewMarkup(file, 'video-prompt-mention-placeholder')
      : '<b>♫</b>';
  return `<span class="video-prompt-mention" data-video-prompt-mention-id="${esc(file.id)}" data-video-prompt-mention-label="${esc(label)}" data-video-prompt-mention-kind="${esc(file.kind)}" contenteditable="false" aria-label="引用${esc(label)}，${videoPromptMentionKindLabel(file.kind)}"><span class="video-prompt-mention-thumb">${preview}</span><span class="video-prompt-mention-name">${esc(label)}</span></span>`;
}
function serializeVideoPromptEditor(editor = videoPromptEditor()) {
  return videoPromptCodec.serialize(editor);
}
function videoPromptMentionsFromEditor(editor = videoPromptEditor()) {
  return videoPromptCodec.mentions(editor).map(item => ({ ...item, kind:['image', 'video', 'audio'].includes(item.kind) ? item.kind : 'image' }));
}
function normalizeEmptyVideoPrompt(editor = videoPromptEditor()) {
  if (!editor) return;
  if (serializeVideoPromptEditor(editor).trim()) { editor.dataset.empty = 'false'; return; }
  // Keep the editor truly empty so the ::before placeholder does not become
  // part of the caret's visual flow. A zero-width text node here makes the
  // browser place the caret after the generated placeholder text.
  editor.replaceChildren();
  editor.dataset.empty = 'true';
}
function videoPromptText() { return serializeVideoPromptEditor().trimEnd(); }
function restoreVideoPromptFocus(editor, range) {
  if (!editor?.isConnected) return;
  requestAnimationFrame(() => {
    if (!editor.isConnected) return;
    editor.focus({ preventScroll:true });
    if (!range || !editor.contains(range.startContainer)) return;
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
}
function setVideoPromptText(value = '') {
  const editor = videoPromptEditor();
  if (!editor) return;
  editor.textContent = String(value || '');
  state.videoPromptMentions = [];
  videoPromptMentionRequest = null;
  normalizeEmptyVideoPrompt(editor);
}
function previousVideoPromptTextPosition(range) {
  let node = range.startContainer;
  let offset = range.startOffset;
  if (node.nodeType === Node.TEXT_NODE) return { node, offset };
  const child = node.childNodes[offset - 1];
  if (!child) return null;
  node = child;
  while (node.lastChild) node = node.lastChild;
  return node.nodeType === Node.TEXT_NODE ? { node, offset:node.nodeValue.length } : null;
}
function videoPromptTriggerAtCaret(editor = videoPromptEditor()) {
  const selection = window.getSelection();
  if (!editor || !selection?.rangeCount || !selection.isCollapsed || !editor.contains(selection.anchorNode)) return false;
  const previous = previousVideoPromptTextPosition(selection.getRangeAt(0));
  return Boolean(previous && previous.offset > 0 && previous.node.nodeValue[previous.offset - 1] === '@');
}
function removeVideoPromptTrigger(range) {
  const previous = previousVideoPromptTextPosition(range);
  if (!previous || previous.offset < 1 || previous.node.nodeValue[previous.offset - 1] !== '@') return;
  previous.node.deleteData(previous.offset - 1, 1);
  range.setStart(previous.node, previous.offset - 1);
  range.collapse(true);
}
function syncVideoPromptMentionsFromEditor() {
  const previousMentionIds = new Set(state.videoPromptMentions.map(item => item.id));
  const mentions = videoPromptMentionsFromEditor();
  const mentionIds = mentions.map(item => item.id);
  const nextMentionIds = new Set(mentionIds);
  state.videoPromptMentions = mentions;
  state.refs.video = state.refs.video.filter(id => !previousMentionIds.has(id) || nextMentionIds.has(id));
  state.refs.video = normalizeVideoReferenceIds([...mentionIds, ...state.refs.video.filter(id => !nextMentionIds.has(id))]);
}
function videoPromptMentionAtCaret(editor, direction) {
  return videoPromptCodec.mentionAtCaret(editor, direction);
}
function setVideoPromptCaret(editor, node, offset = 0) {
  videoPromptCodec.setCaret(editor, node, offset);
}
function removeVideoPromptMentionAtCaret(editor, event) {
  if (!['Backspace', 'Delete'].includes(event.key) || event.isComposing || editor.dataset.composing === 'true') return false;
  const direction = event.key === 'Backspace' ? 'backward' : 'forward';
  const mention = videoPromptMentionAtCaret(editor, direction);
  if (!mention) return false;
  event.preventDefault();
  const after = mention.nextSibling;
  const before = mention.previousSibling;
  mention.remove();
  syncVideoPromptInput();
  if (after?.isConnected && after.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, after, 0);
  else if (before?.isConnected && before.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, before, before.nodeValue.length);
  else setVideoPromptCaret(editor);
  return true;
}
function removeVideoPromptMentionNodes(assetId) {
  const id = String(assetId || '');
  const editor = videoPromptEditor();
  let restoreCaret = null;
  const selection = window.getSelection();
  const selectionRange = selection?.rangeCount && editor?.contains(selection.anchorNode) ? selection.getRangeAt(0) : null;
  editor?.querySelectorAll('[data-video-prompt-mention-id]').forEach(node => {
    if (node.dataset.videoPromptMentionId !== id) return;
    let touchesSelection = false;
    try { touchesSelection = Boolean(selectionRange?.intersectsNode(node)); } catch {}
    if (touchesSelection && !restoreCaret) restoreCaret = { after:node.nextSibling, before:node.previousSibling };
    node.remove();
  });
  state.videoPromptMentions = state.videoPromptMentions.filter(item => item.id !== id);
  normalizeEmptyVideoPrompt(editor);
  syncVideoPromptState();
  if (restoreCaret) {
    if (restoreCaret.after?.isConnected && restoreCaret.after.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, restoreCaret.after, 0);
    else if (restoreCaret.before?.isConnected && restoreCaret.before.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, restoreCaret.before, restoreCaret.before.nodeValue.length);
    else setVideoPromptCaret(editor);
  }
}
function pruneVideoPromptMentionsToReferences() {
  const activeReferenceIds = new Set(state.refs.video);
  state.videoPromptMentions.filter(item => !activeReferenceIds.has(item.id)).forEach(item => removeVideoPromptMentionNodes(item.id));
}
function insertVideoPromptMentions(assetIds, request = videoPromptMentionRequest) {
  const editor = request?.editor || videoPromptEditor();
  if (!editor) return;
  const selected = [...new Set((Array.isArray(assetIds) ? assetIds : []).map(String))]
    .map(id => referenceFileById(id))
    .filter(file => file && ['image','video','audio'].includes(file.kind));
  const files = selected;
  const range = request?.range?.cloneRange?.() || document.createRange();
  if (!request?.range || !editor.contains(range.startContainer)) { range.selectNodeContents(editor); range.collapse(false); }
  editor.focus();
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  removeVideoPromptTrigger(range);
  files.forEach(file => {
    const holder = document.createElement('span');
    const mention = { id:file.id, label:file.name, kind:file.kind };
    holder.innerHTML = videoPromptMentionMarkup(mention, file);
    let chip = holder.firstElementChild;
    if (!chip) {
      // A pending local reference may not be present in state.files yet. Never
      // pass null to Range.insertNode; preserve a valid mention chip even when
      // preview markup cannot be produced.
      const label = videoPromptMentionLabel(mention, file);
      chip = document.createElement('span');
      chip.className = 'video-prompt-mention';
      chip.dataset.videoPromptMentionId = String(file.id);
      chip.dataset.videoPromptMentionLabel = label;
      chip.dataset.videoPromptMentionKind = file.kind;
      chip.contentEditable = 'false';
      chip.setAttribute('aria-label', `引用${label}，${videoPromptMentionKindLabel(file.kind)}`);
      chip.textContent = `@${label}`;
    }
    range.insertNode(chip);
    const spacer = document.createTextNode(' ');
    chip.after(spacer);
    // Keep the caret inside an editable text node. Placing it after the node
    // makes Chromium start the next IME composition with the first Latin key
    // outside the composition (for example, `z` in `zai`).
    range.setStart(spacer, spacer.nodeValue.length);
    range.collapse(true);
  });
  selection.removeAllRanges();
  selection.addRange(range);
  normalizeEmptyVideoPrompt(editor);
  syncVideoPromptMentionsFromEditor();
  videoPromptMentionRequest = null;
  return { editor, range:range.cloneRange() };
}
// Pasted text and text written before an upload both pick up `@name` references.
function promptMentionChip(markup) {
  const holder = document.createElement('span');
  holder.innerHTML = markup;
  return holder.firstElementChild;
}
function linkVideoPromptTextMentions() {
  if (videoGenerationParameters().mode === 'FIRST&LAST') return { ids:[], ambiguous:[] };
  const files = state.refs.video.map(id => referenceFileById(id)).filter(file => file && ['image','video','audio'].includes(file.kind));
  return linkTextMentions(videoPromptEditor(), textMentionEntries(files), { mentionClass:'video-prompt-mention', createChip:(file, label) => promptMentionChip(videoPromptMentionMarkup({ id:file.id, label, kind:file.kind }, file)) });
}
let imagePromptMentionRequest = null;
let imagePromptCompositionFrame = 0;
function imagePromptEditor() { return $('#imagePrompt'); }
function imagePromptMentionMarkup(mention, resolvedFile = null) {
  const file = resolvedFile || state.files.find(item => item.id === mention?.id);
  const label = videoPromptMentionLabel(mention, file);
  if (!file) return esc(`@${label}`);
  return `<span class="image-prompt-mention" data-image-prompt-mention-id="${esc(file.id)}" data-image-prompt-mention-label="${esc(label)}" data-image-prompt-mention-kind="image" contenteditable="false" aria-label="引用${esc(label)}，图片"><span class="image-prompt-mention-thumb">${assetImageMarkup(file, label)}</span><span class="image-prompt-mention-name">${esc(label)}</span></span>`;
}
function serializeImagePromptEditor(editor = imagePromptEditor()) {
  return imagePromptCodec.serialize(editor);
}
function imagePromptMentionsFromEditor(editor = imagePromptEditor()) {
  return imagePromptCodec.mentions(editor).map(item => ({ ...item, kind: 'image' }));
}
function normalizeEmptyImagePrompt(editor = imagePromptEditor()) {
  if (!editor) return;
  if (serializeImagePromptEditor(editor).trim()) { editor.dataset.empty = 'false'; return; }
  editor.replaceChildren();
  editor.dataset.empty = 'true';
}
function imagePromptText() { return serializeImagePromptEditor().trimEnd(); }
function setImagePromptText(value = '') {
  const editor = imagePromptEditor();
  if (!editor) return;
  editor.textContent = String(value || '');
  state.imagePromptMentions = [];
  imagePromptMentionRequest = null;
  normalizeEmptyImagePrompt(editor);
}
function imagePromptMentionAtCaret(editor, direction) {
  return imagePromptCodec.mentionAtCaret(editor, direction);
}
function removeImagePromptMentionAtCaret(editor, event) {
  if (!['Backspace', 'Delete'].includes(event.key) || event.isComposing || editor.dataset.composing === 'true') return false;
  const direction = event.key === 'Backspace' ? 'backward' : 'forward';
  const mention = imagePromptMentionAtCaret(editor, direction);
  if (!mention) return false;
  event.preventDefault();
  const after = mention.nextSibling;
  const before = mention.previousSibling;
  mention.remove();
  syncImagePromptInput();
  if (after?.isConnected && after.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, after, 0);
  else if (before?.isConnected && before.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, before, before.nodeValue.length);
  else setVideoPromptCaret(editor);
  return true;
}
function linkImagePromptTextMentions() {
  const files = state.refs.image.map(id => referenceFileById(id)).filter(file => file?.kind === 'image');
  return linkTextMentions(imagePromptEditor(), textMentionEntries(files), { mentionClass:'image-prompt-mention', createChip:(file, label) => promptMentionChip(imagePromptMentionMarkup({ id:file.id, label, kind:'image' }, file)) });
}
function syncImagePromptMentionsFromEditor() {
  const previousMentionIds = new Set(state.imagePromptMentions.map(item => item.id));
  const mentions = imagePromptMentionsFromEditor();
  const mentionIds = mentions.map(item => item.id);
  const nextMentionIds = new Set(mentionIds);
  state.imagePromptMentions = mentions;
  state.refs.image = state.refs.image.filter(id => !previousMentionIds.has(id) || nextMentionIds.has(id));
  state.refs.image = normalizeImageReferenceIds([...mentionIds, ...state.refs.image.filter(id => !nextMentionIds.has(id))]);
}
function removeImagePromptMentionNodes(assetId) {
  const id = String(assetId || '');
  const editor = imagePromptEditor();
  let restoreCaret = null;
  const selection = window.getSelection();
  const selectionRange = selection?.rangeCount && editor?.contains(selection.anchorNode) ? selection.getRangeAt(0) : null;
  editor?.querySelectorAll('[data-image-prompt-mention-id]').forEach(node => {
    if (node.dataset.imagePromptMentionId !== id) return;
    let touchesSelection = false;
    try { touchesSelection = Boolean(selectionRange?.intersectsNode(node)); } catch {}
    if (touchesSelection && !restoreCaret) restoreCaret = { after:node.nextSibling, before:node.previousSibling };
    node.remove();
  });
  state.imagePromptMentions = state.imagePromptMentions.filter(item => item.id !== id);
  normalizeEmptyImagePrompt(editor);
  syncImagePromptState();
  if (restoreCaret) {
    if (restoreCaret.after?.isConnected && restoreCaret.after.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, restoreCaret.after, 0);
    else if (restoreCaret.before?.isConnected && restoreCaret.before.nodeType === Node.TEXT_NODE) setVideoPromptCaret(editor, restoreCaret.before, restoreCaret.before.nodeValue.length);
    else setVideoPromptCaret(editor);
  }
}
function pruneImagePromptMentionsToReferences() {
  const activeReferenceIds = new Set(state.refs.image);
  state.imagePromptMentions.filter(item => !activeReferenceIds.has(item.id)).forEach(item => removeImagePromptMentionNodes(item.id));
}
function insertImagePromptMentions(assetIds, request = imagePromptMentionRequest) {
  const editor = request?.editor || imagePromptEditor();
  if (!editor) return;
  const selected = [...new Set((Array.isArray(assetIds) ? assetIds : []).map(String))]
    .map(id => referenceFileById(id))
    .filter(file => file?.kind === 'image');
  const files = selected;
  const range = request?.range?.cloneRange?.() || document.createRange();
  if (!request?.range || !editor.contains(range.startContainer)) { range.selectNodeContents(editor); range.collapse(false); }
  editor.focus();
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  removeVideoPromptTrigger(range);
  files.forEach(file => {
    const holder = document.createElement('span');
    const mention = { id:file.id, label:file.name, kind:'image' };
    holder.innerHTML = imagePromptMentionMarkup(mention, file);
    let chip = holder.firstElementChild;
    if (!chip) {
      const label = videoPromptMentionLabel(mention, file);
      chip = document.createElement('span');
      chip.className = 'image-prompt-mention';
      chip.dataset.imagePromptMentionId = String(file.id);
      chip.dataset.imagePromptMentionLabel = label;
      chip.dataset.imagePromptMentionKind = 'image';
      chip.contentEditable = 'false';
      chip.setAttribute('aria-label', `引用${label}，图片`);
      chip.textContent = `@${label}`;
    }
    range.insertNode(chip);
    const spacer = document.createTextNode(' ');
    chip.after(spacer);
    range.setStart(spacer, spacer.nodeValue.length);
    range.collapse(true);
  });
  selection.removeAllRanges();
  selection.addRange(range);
  normalizeEmptyImagePrompt(editor);
  syncImagePromptMentionsFromEditor();
  imagePromptMentionRequest = null;
  return { editor, range:range.cloneRange() };
}
const formatBytes = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes/1024).toFixed(1)} KB` : `${(bytes/1048576).toFixed(1)} MB`;
const fullDateText = value => value ? new Date(value).toLocaleString('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit' }) : '—';
const creditPresentation = createCreditPresentation({ getState:() => state, escapeHtml:esc, formatFullDate:fullDateText });
const { creditText, compactCreditText, creditEntryAmount, creditDateText, creditModelName, creditGenerationType, creditSpendType, creditEarnType, creditEntryStatus, signedCreditAmount, renderCreditRows } = creditPresentation;
const statusText = value => ({ queued:'生成中', running:'生成中', completed:'已完成', failed:'失败' })[value] || value;
const taskFailure = task => {
  if (task?.failure && typeof task.failure === 'object') return {
    code: String(task.failure.code || 'UNKNOWN'),
    message: String(task.failure.message || '生成失败'),
    suggestion: String(task.failure.suggestion || '请调整内容后重试。'),
    action: String(task.failure.action || 'edit_input'),
  };
  return task?.status === 'failed' ? { code:'UNKNOWN', message:'生成失败，服务未返回具体原因', suggestion:'请调整创作描述或参考图片后重试；若持续失败，请联系支持。', action:'edit_input' } : null;
};
const taskErrorText = task => { const failure = taskFailure(task); return failure ? `${failure.message}\n建议：${failure.suggestion}` : ''; };
let toastTimer;
let toastCloseTimer;
let alipayPaymentPollTimer = 0;
const orderPaymentProvider = orderNo => String(orderNo).startsWith('WX') ? 'wechat' : 'alipay';
let paymentPollingStartedAt = 0;
// A buyer can start a new order and still pay the previous QR code, so replaced
// orders stay under watch until they settle or the polling window ends.
const maxReplacedPaymentOrders = 3;
let replacedPaymentOrders = [];
let wechatPayCountdownTimer = 0;
let wechatPayExpiresAt = 0;
let paymentSuccessCountFrame = 0;
let creditPopoverCloseTimer = 0;
function toast(message) {
  const element = $('#toast');
  clearTimeout(toastTimer);
  clearTimeout(toastCloseTimer);
  element.textContent = message;
  element.classList.add('show');
  if (typeof element.showPopover === 'function') {
    if (element.matches(':popover-open')) element.hidePopover();
    element.showPopover();
  }
  toastTimer = setTimeout(() => {
    element.classList.remove('show');
    toastCloseTimer = setTimeout(() => {
      if (element.matches(':popover-open')) element.hidePopover();
    }, 180);
  }, 3200);
}
function emptyState(title, body, action='') { return `<div class="empty-state"><div class="empty-orbit"><i></i><i></i><i></i></div><h3>${esc(title)}</h3><p>${esc(body)}</p>${action}</div>`; }
function generationLoadingSkeleton() {
  const cards = Array.from({ length:8 }, () => '<article class="task-card loading-skeleton-card"><div class="card-visual"><div class="card-placeholder"><div class="skeleton-frame"><i></i><i></i><i></i></div><div class="skeleton-card-lines"><i></i><i></i></div></div></div></article>').join('');
  return `<div class="loading-skeleton loading-skeleton--gallery" role="status" aria-live="polite" aria-label="正在加载作品">${cards}</div>`;
}
function generationHistoryLoadingSkeleton() {
  const rows = Array.from({ length:7 }, () => '<article class="generation-history-row loading-skeleton-history-row"><span class="skeleton-history-thumb"></span><span class="skeleton-history-copy"><i></i><i></i></span><span class="skeleton-history-status"><i></i></span><span class="skeleton-history-date"></span><span class="skeleton-history-credit"></span><span class="skeleton-history-actions"><i></i><i></i></span></article>').join('');
  return `<div class="loading-skeleton loading-skeleton--history" role="status" aria-live="polite" aria-label="正在加载历史记录">${rows}</div>`;
}
function fileLibraryLoadingSkeleton() {
  const cards = Array.from({ length:10 }, () => '<article class="file-card loading-skeleton-file"><div class="file-preview"><span class="skeleton-file-thumb"></span><div class="skeleton-file-copy"><i class="skeleton-file-line"></i><i class="skeleton-file-line short"></i></div></div></article>').join('');
  return `<div class="loading-skeleton loading-skeleton--files" role="status" aria-live="polite" aria-label="正在加载文件库">${cards}</div>`;
}
function dramaProjectsLoadingSkeleton() {
  const cards = Array.from({ length:7 }, () => '<article class="project-card loading-skeleton-project"><div class="skeleton-project-content"><i class="skeleton-project-kicker"></i><i class="skeleton-project-title"></i><i class="skeleton-project-title short"></i><span class="skeleton-project-footer"></span></div></article>').join('');
  return `<div class="loading-skeleton loading-skeleton--projects" role="status" aria-live="polite" aria-label="正在加载项目"><div class="project-library-toolbar loading-skeleton-project-toolbar"><span class="skeleton-project-filters"></span><span class="skeleton-project-search"></span><span class="skeleton-project-count"></span></div><div class="project-library-grid"><div class="create-project-card loading-skeleton-project-create"><span></span><i></i></div>${cards}</div></div>`;
}

let captchaRequest = null;
let smsCountdownTimer = 0;
let smsCooldownUntil = 0;
function setAuthMode(mode) {
  state.authMode = mode === 'login' ? 'login' : 'sms';
  const smsLogin = state.authMode === 'sms';
  $$('.auth-tabs button').forEach(button => {
    const active = button.dataset.auth === state.authMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('#authSubmit span').textContent = '登录';
  $('#authPassword').autocomplete = 'current-password';
  $('#authUsernameField').classList.toggle('hidden', smsLogin);
  $('#authPasswordField').classList.toggle('hidden', smsLogin);
  $('#smsFields').classList.toggle('hidden', !smsLogin);
  $('#authUsername').required = !smsLogin;
  $('#authPassword').required = !smsLogin;
  $('#authPhone').required = smsLogin;
  $('#authSmsCode').required = smsLogin;
  $('#captchaCode').required = false;
  $('#authError').textContent = '';
  if (smsLogin && !$('#captchaImage').dataset.challengeId) void loadCaptcha();
}
function setupIntroCardInteraction() {
  const stage = $('#introStage');
  const card = $('#introCard');
  if (!stage || !card || stage.dataset.interactive === 'true') return;
  stage.dataset.interactive = 'true';
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const setPointerState = (x, y) => {
    if (reduceMotion) return;
    stage.style.setProperty('--pointer-shift-x', `${x * 24}px`);
    stage.style.setProperty('--pointer-shift-y', `${y * 20}px`);
    stage.style.setProperty('--pointer-tilt-x', `${x * 9}deg`);
    stage.style.setProperty('--pointer-tilt-y', `${y * -7}deg`);
    stage.style.setProperty('--pointer-roll', `${x * -1.4}deg`);
    stage.style.setProperty('--orbit-shift-x', `${x * -14}px`);
    stage.style.setProperty('--orbit-shift-y', `${y * -11}px`);
  };
  const resetPointerState = () => setPointerState(0, 0);
  stage.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const bounds = stage.getBoundingClientRect();
    const x = clamp((event.clientX - (bounds.left + bounds.width / 2)) / (bounds.width / 2), -1, 1);
    const y = clamp((event.clientY - (bounds.top + bounds.height / 2)) / (bounds.height / 2), -1, 1);
    setPointerState(x, y);
  });
  stage.addEventListener('pointerleave', resetPointerState);
  card.addEventListener('click', () => {
    const flipped = card.classList.toggle('is-flipped');
    card.style.setProperty('--flip-angle', flipped ? '180deg' : '0deg');
    card.setAttribute('aria-pressed', String(flipped));
    card.setAttribute('aria-label', flipped ? '翻回品牌卡牌正面' : '翻转品牌卡牌');
  });
}
async function loadCaptcha() {
  if (captchaRequest) return captchaRequest;
  const image = $('#captchaImage');
  image.removeAttribute('src');
  delete image.dataset.challengeId;
  captchaRequest = api('/api/auth/captcha').then(result => {
    image.src = result.image;
    image.dataset.challengeId = result.challengeId;
    $('#captchaCode').value = '';
    return result;
  }).finally(() => { captchaRequest = null; });
  return captchaRequest;
}
function updateSmsCountdown() {
  const button = $('#sendSmsCode');
  const remaining = Math.max(0, Math.ceil((smsCooldownUntil - Date.now()) / 1000));
  if (remaining > 0) {
    button.disabled = true;
    button.textContent = `${remaining}s 后重试`;
    smsCountdownTimer = window.setTimeout(updateSmsCountdown, 250);
  } else {
    button.disabled = false;
    button.textContent = '获取验证码';
    smsCountdownTimer = 0;
  }
}
function startSmsCountdown(seconds) {
  window.clearTimeout(smsCountdownTimer);
  smsCooldownUntil = Date.now() + Math.max(1, Number(seconds) || 60) * 1000;
  updateSmsCountdown();
}
$$('.auth-tabs button').forEach(button => button.onclick = () => setAuthMode(button.dataset.auth));
$('#togglePassword').onclick = () => { const input = $('#authPassword'); input.type = input.type === 'password' ? 'text' : 'password'; $('#togglePassword').setAttribute('aria-label', input.type === 'password' ? '显示密码' : '隐藏密码'); };
function captchaDialogError(message = '') {
  const error = $('#captchaDialogError');
  error.textContent = message;
  error.classList.toggle('hidden', !message);
}
function closeCaptchaDialog() {
  const dialog = $('#captchaDialog');
  if (dialog?.open) dialog.close();
}
async function openCaptchaDialog() {
  const dialog = $('#captchaDialog');
  if (!dialog || dialog.open) return;
  $('#captchaCode').value = '';
  captchaDialogError();
  dialog.showModal();
  requestAnimationFrame(() => $('#captchaCode').focus());
  if ($('#captchaImage').dataset.challengeId) return;
  try { await loadCaptcha(); }
  catch (error) { captchaDialogError(error.message); }
}
$('#refreshCaptcha').onclick = () => { captchaDialogError(); void loadCaptcha().catch(error => captchaDialogError(error.message)); };
$('#sendSmsCode').onclick = () => {
  const phone = $('#authPhone').value.trim();
  $('#authError').textContent = '';
  if (!/^1[3-9]\d{9}$/.test(phone)) { $('#authError').textContent = '请输入正确的手机号'; return; }
  void openCaptchaDialog();
};
$('#captchaForm').onsubmit = async event => {
  event.preventDefault();
  const phone = $('#authPhone').value.trim();
  const captchaCode = $('#captchaCode').value.trim();
  const captchaId = $('#captchaImage').dataset.challengeId || '';
  captchaDialogError();
  if (!/^1[3-9]\d{9}$/.test(phone)) { captchaDialogError('手机号已变化，请返回重新输入'); return; }
  if (!captchaId || !captchaCode) { captchaDialogError('请输入图中字符'); return; }
  const confirm = $('#confirmCaptcha');
  confirm.disabled = true;
  try {
    const result = await api('/api/auth/sms/send', { method:'POST', body:JSON.stringify({ phone, captchaId, captchaCode }) });
    startSmsCountdown(result.cooldownSeconds);
    toast('验证码已发送');
    closeCaptchaDialog();
    try { await loadCaptcha(); } catch {}
  } catch (error) {
    if (error.status === 429 && error.cooldownSeconds) {
      startSmsCountdown(error.cooldownSeconds);
      $('#authError').textContent = error.message;
      closeCaptchaDialog();
    } else {
      captchaDialogError(error.message);
      try { await loadCaptcha(); } catch {}
    }
  } finally {
    confirm.disabled = false;
  }
};
$('#closeCaptchaDialog').onclick = $('#cancelCaptchaDialog').onclick = closeCaptchaDialog;
$('#captchaDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeCaptchaDialog(); });
$('#captchaDialog').addEventListener('cancel', event => { event.preventDefault(); closeCaptchaDialog(); });
$('#authForm').onsubmit = async event => {
  event.preventDefault();
  const button = $('#authSubmit');
  $('#authError').textContent = '';
  if (state.authMode === 'sms') {
    const phone = $('#authPhone').value.trim();
    const code = $('#authSmsCode').value.trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) { $('#authError').textContent = '请输入正确的手机号'; return; }
    if (!/^\d{4,8}$/.test(code)) { $('#authError').textContent = '请输入短信验证码'; return; }
    button.disabled = true;
    try {
      const result = await api('/api/auth/sms/login', { method:'POST', body:JSON.stringify({ phone, code }) });
      await enterApp(result.user);
    } catch (error) { $('#authError').textContent = error.message; }
    finally { button.disabled = false; }
    return;
  }
  const username = $('#authUsername').value.trim();
  const password = $('#authPassword').value;
  if (!username || username.length > 64) { $('#authError').textContent = '请输入账号、昵称或手机号'; return; }
  if (password.length < 8) { $('#authError').textContent = '密码至少需要 8 位'; return; }
  button.disabled = true;
  try {
    const result = await api('/api/auth/login', { method:'POST', body:JSON.stringify({ username, password }) });
    await enterApp(result.user);
  } catch (error) { $('#authError').textContent = error.status === 404 ? '注册服务未启动，请重启后端服务' : error.message; }
  finally { button.disabled = false; }
};
let creditDetailPage = 1;
const creditDetailPageSize = 50;
const creditDetailRowMarkup = new WeakMap();
function renderCreditDetail() {
  const dialog = $('#creditDetailDialog'); if (!dialog?.open) return;
  const balance = Number(state.creditWallet.balance ?? state.credits) || 0;
  $('#creditDetailBalance').textContent = creditText(balance);
  const spend = state.creditDetailTab === 'spend';
  $('#creditSpendTab').classList.toggle('active', spend);
  $('#creditEarnTab').classList.toggle('active', !spend);
  $('#creditSpendTab').setAttribute('aria-selected', String(spend));
  $('#creditEarnTab').setAttribute('aria-selected', String(!spend));
  $('#creditSpendPanel').hidden = !spend;
  $('#creditEarnPanel').hidden = spend;
  const body = spend ? $('#creditSpendBody') : $('#creditEarnBody');
  const inactiveBody = spend ? $('#creditEarnBody') : $('#creditSpendBody');
  if (inactiveBody.innerHTML) inactiveBody.innerHTML = '';
  creditDetailRowMarkup.delete(inactiveBody);
  const updateRows = html => {
    if (creditDetailRowMarkup.get(body) === html) return;
    body.innerHTML = html;
    creditDetailRowMarkup.set(body, html);
    body.closest('.credit-table-wrap').scrollTop = 0;
  };
  $('#creditDetailPagination').hidden = !state.creditTransactionsLoaded;
  if (!state.creditTransactionsLoaded) {
    const loading = columns => `<tr><td colspan="${columns}"><div class="credit-empty">正在加载记录…</div></td></tr>`;
    updateRows(loading(spend ? 5 : 3));
    return;
  }
  const entries = state.creditTransactions.filter(entry => { const amount = creditEntryAmount(entry); return spend ? amount < 0 : amount > 0; });
  const pages = Math.max(1, Math.ceil(entries.length / creditDetailPageSize));
  creditDetailPage = Math.max(1, Math.min(creditDetailPage, pages));
  const start = (creditDetailPage - 1) * creditDetailPageSize;
  updateRows(renderCreditRows(entries.slice(start, start + creditDetailPageSize), spend ? 'spend' : 'earn'));
  $('#creditDetailPageInfo').textContent = `第 ${creditDetailPage} / ${pages} 页 · 共 ${entries.length} 条`;
  $('#creditDetailPrevious').disabled = creditDetailPage === 1;
  $('#creditDetailNext').disabled = creditDetailPage === pages;
}
function selectedWechatAmount() {
  return state.wechatCustomAmount.trim() || state.wechatTopupAmount;
}
function validWechatAmount(value) {
  return /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 10000;
}
function wechatAmountError(value) {
  if (validWechatAmount(value)) return '';
  if (/^\d+(?:\.\d+)?$/.test(value) && Number(value) > 10000) return '金额不能超过 10,000 元';
  if (/^-?\d+(?:\.\d+)?$/.test(value) && Number(value) < 1) return '金额不能低于 1 元';
  if (/^\d+\.\d+$/.test(value)) return '请输入整数金额，不支持小数';
  return '请输入 1–10,000 元的整数金额';
}
function renderCreditPurchase() {
  const rate = Number(state.pricing?.yuanPerCredit) || .1;
  $$('[data-alipay-credits]').forEach(button => {
    const credits = Number(button.dataset.alipayCredits);
    const selected = credits === state.alipayTopupCredits;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
    const price = button.querySelector('[data-credit-price]');
    if (price) price.textContent = `¥${(credits * rate).toFixed(2)}`;
  });
  $$('[data-payment-provider]').forEach(button => {
    const selected = button.dataset.paymentProvider === state.purchaseProvider;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  const wechat = state.purchaseProvider === 'wechat';
  $('#creditPackageLabel').textContent = wechat ? '选择充值金额' : '选择积分';
  $('#alipayCreditPackages').hidden = wechat;
  $('#wechatAmountPackages').hidden = !wechat;
  $('#wechatCustomAmountField').hidden = !wechat;
  $$('[data-wechat-amount]').forEach(button => {
    const selected = !state.wechatCustomAmount.trim() && button.dataset.wechatAmount === state.wechatTopupAmount;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = button.dataset.wechatAmount === state.wechatTopupAmount ? 0 : -1;
  });
  const amount = selectedWechatAmount();
  const valid = validWechatAmount(amount);
  const error = wechat && state.wechatCustomAmount.trim() ? wechatAmountError(amount) : '';
  $('#wechatCustomAmountError').textContent = error;
  $('#wechatCustomAmount').setAttribute('aria-invalid', String(Boolean(error)));
  const purchaseButton = $('#alipayTopupButton');
  purchaseButton.disabled = (wechat && !valid) || purchaseButton.getAttribute('aria-busy') === 'true';
  const selectedCredits = wechat ? (valid ? Math.round(Number(amount) * 100) / 10 : 0) : state.alipayTopupCredits;
  $('#alipayTopupAmount').textContent = wechat ? (valid ? `¥${Number(amount).toFixed(2)}` : '—') : `¥${(selectedCredits * rate).toFixed(2)}`;
  const meta = $('#alipayTopupMeta');
  const bonus = rechargePromotion?.bonusFor(selectedCredits) || 0;
  if (meta) {
    meta.textContent = `${wechat && !valid ? '' : `${creditText(selectedCredits)} 积分 · `}1 元 = ${creditText(wechat ? 10 : 1 / rate)} 积分`;
    if (bonus > 0) {
      const extra = document.createElement('span');
      extra.className = 'promo-bonus-meta';
      extra.textContent = ` · 活动赠送 ${creditText(bonus)} 积分`;
      meta.append(extra);
    }
  }
  renderCreditPromotion();
  const balance = $('#creditPurchaseBalance');
  if (balance) balance.textContent = creditText(state.credits);
  $('#alipayRefreshPayment').classList.toggle('hidden', !state.alipayOrderNo);
}
// Promotion hints inside the purchase sheet; all hidden when no promotion runs.
function renderCreditPromotion() {
  const active = Boolean(rechargePromotion?.isActive());
  const rateText = active ? rechargePromotion.rateText() : '';
  const banner = $('#creditPromotionBanner');
  if (banner) {
    banner.hidden = !active;
    if (active) $('#creditPromotionBannerText').textContent = `黑色星期五：今日充值额外赠送 ${rateText} 积分`;
  }
  $$('[data-alipay-credits], [data-wechat-amount]').forEach(button => {
    if (active) button.dataset.bonus = `+${rateText}`;
    else button.removeAttribute('data-bonus');
  });
}
function setAlipayStatus(message = '', tone = '') {
  // The purchase sheet and the standalone QR dialog mirror the same order status.
  for (const target of [$('#alipayTopupStatus'), $('#wechatPayStatus')]) {
    if (!target) continue;
    target.textContent = message;
    target.dataset.tone = tone;
  }
}
function stopWechatPayCountdown() { clearInterval(wechatPayCountdownTimer); wechatPayCountdownTimer = 0; }
function renderWechatPayCountdown() {
  const timer = $('#wechatPayTimer');
  const remaining = Math.max(0, wechatPayExpiresAt - Date.now());
  const seconds = Math.ceil(remaining / 1000);
  if (timer) timer.textContent = `二维码有效期 ${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  if (!remaining) markWechatPayExpired('二维码已过期，请重新下单。');
}
function markWechatPayExpired(message) {
  stopWechatPayCountdown();
  const qr = $('#wechatPayQr');
  if (qr) qr.dataset.state = 'expired';
  const timer = $('#wechatPayTimer');
  if (timer) timer.textContent = '二维码已失效';
  $('#wechatPayCheck').textContent = '重新下单';
  if (message) setAlipayStatus(message);
}
function openWechatPayDialog(result) {
  const dialog = $('#wechatPayDialog');
  if (!dialog) return;
  const rate = Number(state.pricing?.yuanPerCredit) || .1;
  const credits = Number(result.order?.credits) || state.alipayTopupCredits;
  const amount = Number(result.order?.totalAmount);
  $('#wechatPayAmount').textContent = `¥${(Number.isFinite(amount) && amount > 0 ? amount : credits * rate).toFixed(2)}`;
  const orderBonus = Number(result.order?.bonusCredits) || 0;
  $('#wechatPayCredits').textContent = orderBonus > 0 ? `${creditText(credits)} 积分 + 赠送 ${creditText(orderBonus)} 积分` : `${creditText(credits)} 积分`;
  $('#wechatPayQr img').src = result.qrCodeUrl;
  $('#wechatPayQr').dataset.state = 'pending';
  $('#wechatPayCheck').textContent = '我已完成支付';
  const expiresAt = Date.parse(result.order?.expiresAt || '');
  wechatPayExpiresAt = Number.isFinite(expiresAt) ? expiresAt : Date.now() + 300000;
  stopWechatPayCountdown();
  renderWechatPayCountdown();
  wechatPayCountdownTimer = window.setInterval(renderWechatPayCountdown, 1000);
  const purchaseDialog = $('#creditPurchaseDialog');
  if (purchaseDialog?.open) {
    // Hand the original focus target over so closing the QR dialog returns there.
    state.wechatPayRestoreFocus = state.creditPurchaseRestoreFocus;
    state.creditPurchaseRestoreFocus = null;
    purchaseDialog.close();
    purchaseDialog.hidden = true;
  } else if (!dialog.open) state.wechatPayRestoreFocus = document.activeElement;
  dialog.hidden = false;
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => $('#wechatPayCheck').focus());
}
function closeWechatPayDialog({ restoreFocus = true } = {}) {
  stopWechatPayCountdown();
  const dialog = $('#wechatPayDialog');
  if (!restoreFocus) state.wechatPayRestoreFocus = null;
  if (dialog?.open) dialog.close();
  if (dialog) dialog.hidden = true;
}
function stopAlipayPaymentPolling() { clearTimeout(alipayPaymentPollTimer); alipayPaymentPollTimer = 0; }
function scheduleAlipayPaymentPolling() {
  stopAlipayPaymentPolling();
  if (!state.alipayOrderNo && !replacedPaymentOrders.length) return;
  paymentPollingStartedAt ||= Date.now();
  if (Date.now() - paymentPollingStartedAt > 600000) {
    if (state.alipayOrderNo) setAlipayStatus('自动查询已暂停，请点击刷新支付状态。');
    return;
  }
  alipayPaymentPollTimer = window.setTimeout(() => { void refreshAlipayPayment({ polling:true }); }, 5000);
}
function trackPaymentOrder(orderNo) {
  if (state.alipayOrderNo && state.alipayOrderNo !== orderNo) {
    replacedPaymentOrders = [state.alipayOrderNo, ...replacedPaymentOrders].slice(0, maxReplacedPaymentOrders);
  }
  state.alipayOrderNo = orderNo;
  sessionStorage.setItem(alipayOrderStorageKey(state.user), orderNo);
}
async function refreshAlipayPayment({ polling = false } = {}) {
  const requestedOrderNo = state.alipayOrderNo;
  const orderNos = [requestedOrderNo, ...replacedPaymentOrders].filter(Boolean);
  if (!orderNos.length) return;
  const requestAccount = accountScope.snapshot();
  const button = $('#alipayRefreshPayment');
  const checkButton = $('#wechatPayCheck');
  button.disabled = true;
  // Checking by hand starts a new period of automatic checks.
  if (!polling) { paymentPollingStartedAt = Date.now(); checkButton.disabled = true; checkButton.setAttribute('aria-busy', 'true'); setAlipayStatus('正在确认付款结果…'); }
  try {
    const results = await Promise.allSettled(orderNos.map(orderNo =>
      api(`/api/payments/${orderPaymentProvider(orderNo)}/orders/${encodeURIComponent(orderNo)}/query`, { method:'POST', body:'{}' })));
    if (!accountScope.isCurrent(requestAccount)) return;
    const isTracked = orderNo => orderNo === state.alipayOrderNo || replacedPaymentOrders.includes(orderNo);
    const orders = results.map((result, index) => ({ orderNo:orderNos[index], order:result.value?.order, error:result.reason }))
      .filter(item => isTracked(item.orderNo));
    const paid = orders.filter(item => item.order?.status === 'PAID');
    const ended = orders.filter(item => ['PAID', 'CLOSED', 'REFUNDED', 'REFUNDING'].includes(item.order?.status)).map(item => item.orderNo);
    replacedPaymentOrders = replacedPaymentOrders.filter(orderNo => !ended.includes(orderNo));
    if (paid.length) {
      // The unpaid QR code may still be paid later; keep watching it quietly.
      if (state.alipayOrderNo && !ended.includes(state.alipayOrderNo)) replacedPaymentOrders = [state.alipayOrderNo, ...replacedPaymentOrders].slice(0, maxReplacedPaymentOrders);
      state.alipayOrderNo = '';
      sessionStorage.removeItem(alipayOrderStorageKey(state.user));
      closeWechatPayDialog({ restoreFocus:false });
      scheduleAlipayPaymentPolling();
      await loadCredits();
      if (!accountScope.isCurrent(requestAccount)) return;
      setCreditBalance(state.creditWallet.balance);
      const credits = paid.reduce((sum, item) => sum + (Number(item.order.credits) || 0), 0);
      const bonusCredits = paid.reduce((sum, item) => sum + (Number(item.order.bonusGrantedCredits) || 0), 0);
      setAlipayStatus(`${creditText(credits)} 积分已到账${bonusCredits > 0 ? `，活动赠送 ${creditText(bonusCredits)} 积分` : ''}`, 'success');
      renderCreditPurchase();
      if (window.guguDesktop?.payments?.complete) {
        try { await window.guguDesktop.payments.complete(); } catch {}
      }
      showPaymentSuccess(credits, state.creditWallet.balance, bonusCredits);
      return;
    }
    const current = orders.find(item => item.orderNo === state.alipayOrderNo);
    if (current && ended.includes(current.orderNo)) {
      state.alipayOrderNo = '';
      sessionStorage.removeItem(alipayOrderStorageKey(state.user));
      markWechatPayExpired();
      setAlipayStatus(current.order.status === 'CLOSED' ? '订单已关闭，请重新购买。' : current.order.status === 'REFUNDED' ? '订单已退款。' : '退款处理中，请稍后刷新。');
      renderCreditPurchase();
    } else if (current?.error) {
      // One failed check must not end the automatic checks.
      if (!polling) {
        const rejected = current.error.status >= 400 && current.error.status < 500;
        setAlipayStatus(rejected ? current.error.message : '正在确认付款，到账后会自动显示。', rejected ? 'error' : '');
      }
    } else if (current) {
      if (!polling) setAlipayStatus('暂未收到付款，完成支付后请再试一次。');
      else if ($('#wechatPayQr')?.dataset.state !== 'expired') setAlipayStatus('等待扫码付款…');
    }
    scheduleAlipayPaymentPolling();
  }
  finally { button.disabled = false; checkButton.disabled = false; checkButton.removeAttribute('aria-busy'); }
}
async function startAlipayTopup() {
  const requestAccount = accountScope.snapshot();
  const button = $('#alipayTopupButton');
  const retryButton = $('#wechatPayCheck');
  const provider = state.purchaseProvider === 'wechat' ? 'wechat' : 'alipay';
  const amount = selectedWechatAmount();
  if (provider === 'wechat' && !validWechatAmount(amount)) {
    renderCreditPurchase();
    $('#wechatCustomAmount').focus();
    return;
  }
  for (const target of [button, retryButton]) { target.disabled = true; target.setAttribute('aria-busy', 'true'); }
  const methodLabel = provider === 'wechat' ? '微信' : '支付宝';
  setAlipayStatus(`正在创建${methodLabel}支付订单…`);
  try {
    const input = provider === 'wechat' ? { amount } : { credits:state.alipayTopupCredits };
    const result = await api(`/api/payments/${provider}/orders`, { method:'POST', body:JSON.stringify(input) });
    if (!accountScope.isCurrent(requestAccount)) return;
    trackPaymentOrder(result.order.outTradeNo);
    renderCreditPurchase();
    paymentPollingStartedAt = Date.now();
    if (provider === 'wechat') {
      if (!result.qrCodeUrl) throw new Error('暂时无法显示微信二维码，请稍后重新购买');
      setAlipayStatus('');
      openWechatPayDialog(result);
      scheduleAlipayPaymentPolling();
      return;
    }
    if (!window.guguDesktop?.payments?.open) throw new Error('桌面支付能力尚未就绪，请重启客户端后再试');
    await window.guguDesktop.payments.open(result.paymentHtml);
    setAlipayStatus('支付宝扫码收银台已打开，支付后可刷新状态。');
    scheduleAlipayPaymentPolling();
  } catch (error) {
    if (accountScope.isCurrent(requestAccount)) setAlipayStatus(error.message || '支付订单创建失败', 'error');
  } finally {
    for (const target of [button, retryButton]) { target.disabled = false; target.removeAttribute('aria-busy'); }
    renderCreditPurchase();
  }
}
function setCreditDetailTab(tab) { state.creditDetailTab = tab === 'earn' ? 'earn' : 'spend'; creditDetailPage = 1; renderCreditDetail(); }
// The sidebar shows a short balance; the full value stays available to
// assistive tech and the credit popover.
function renderCreditBalance() {
  const full = creditText(state.credits);
  const amount = $('#creditAmount');
  if (amount) amount.textContent = compactCreditText(state.credits);
  $('#creditBalance')?.setAttribute('aria-label', `积分余额 ${full}`);
  const popoverAmount = $('#creditPopoverAmount');
  if (popoverAmount) popoverAmount.textContent = full;
}
function setCreditBalance(balance) {
  state.credits = Number(balance) || 0;
  state.creditWallet = { ...state.creditWallet, balance:state.credits, available:Math.max(0, state.credits - (Number(state.creditWallet.held) || 0)) };
  renderCreditBalance();
  renderCreditDetail();
  if ($('#creditPurchaseDialog')?.open) renderCreditPurchase();
  videoUpscale.refreshBalance();
}
// Only the open credit detail needs the history; other refreshes fetch the balance alone.
async function loadCredits() {
  const requestAccount = accountScope.snapshot();
  const withHistory = Boolean($('#creditDetailDialog')?.open);
  try {
    const result = await api(withHistory ? '/api/credits' : '/api/credits?view=summary');
    if (!accountScope.isCurrent(requestAccount)) return;
    state.pricing = result.pricing;
    rechargePromotion?.update(result.promotion);
    state.trial = result.trial || null;
    state.creditWallet = { balance:Number(result.balance) || 0, held:Number(result.held) || 0, available:Number(result.available) || 0 };
    if (Array.isArray(result.transactions)) {
      state.creditTransactions = result.transactions;
      state.creditTransactionsLoaded = true;
    }
    state.credits = state.creditWallet.balance;
    renderCreditBalance();
    updateImageCost();
    updateVideoCost();
    renderCreditDetail();
    renderCreditPurchase();
    videoUpscale.refreshBalance();
  } catch (error) { if (accountScope.isCurrent(requestAccount) && error.status === 401) location.reload(); }
}

function setCreditPopoverOpen(open) {
  ensureCreditPopoverEntry();
  const control = $('#creditControl');
  const popover = $('#creditDetailPopover');
  const button = $('#creditBalance');
  if (!control || !popover || !button) return;
  window.clearTimeout(creditPopoverCloseTimer);
  creditPopoverCloseTimer = 0;
  control.classList.toggle('is-open', open);
  toggleClass(popover, 'hidden', !open);
  popover.setAttribute('aria-hidden', String(!open));
  button.setAttribute('aria-expanded', String(open));
}
function ensureCreditPopoverEntry() {
  const popover = $('#creditDetailPopover');
  if (!popover || popover.dataset.entryReady === 'true') return;
  popover.setAttribute('aria-labelledby', 'creditPopoverLabel');
  // Full balance plus the detail entry. The sidebar only has room for the short form.
  popover.innerHTML = '<div class="rail-credit-popover-summary"><span id="creditPopoverLabel">当前积分</span><strong id="creditPopoverAmount">0</strong></div><button id="creditDetailEntry" class="rail-credit-popover-action" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/></svg><span>积分详情</span></button>';
  popover.dataset.entryReady = 'true';
  const popoverAmount = $('#creditPopoverAmount');
  if (popoverAmount) popoverAmount.textContent = creditText(state.credits);
}
function scheduleCreditPopoverClose() {
  window.clearTimeout(creditPopoverCloseTimer);
  creditPopoverCloseTimer = window.setTimeout(() => {
    const control = $('#creditControl');
    if (!control?.matches(':hover') && !control?.matches(':focus-within')) setCreditPopoverOpen(false);
  }, 160);
}
function closeCreditPurchase() {
  const dialog = $('#creditPurchaseDialog');
  if (dialog?.open) dialog.close();
  if (dialog) dialog.hidden = true;
  setCreditPopoverOpen(false);
}
function closePaymentSuccess() {
  const dialog = $('#paymentSuccessDialog');
  if (dialog?.open) dialog.close();
  if (dialog) dialog.hidden = true;
}
function showPaymentSuccess(credits, balance, bonus = 0) {
  const purchaseDialog = $('#creditPurchaseDialog');
  if (purchaseDialog?.open) {
    state.creditPurchaseRestoreFocus = null;
    purchaseDialog.close();
    purchaseDialog.hidden = true;
  }
  closeWechatPayDialog({ restoreFocus:false });
  const dialog = $('#paymentSuccessDialog');
  if (!dialog) return;
  $('#paymentSuccessCredits').textContent = bonus > 0 ? `${creditText(credits)} 积分已到账，活动赠送 ${creditText(bonus)} 积分` : `${creditText(credits)} 积分已到账`;
  dialog.hidden = false;
  if (!dialog.open) dialog.showModal();
  animatePaymentSuccessBalance(Number(balance) - Number(credits) - Number(bonus || 0), Number(balance));
  requestAnimationFrame(() => $('#closePaymentSuccess').focus());
}
// Count the balance up once the check mark has drawn; skipped for reduced motion.
function animatePaymentSuccessBalance(from, to) {
  cancelAnimationFrame(paymentSuccessCountFrame);
  const target = $('#paymentSuccessBalance');
  if (!target) return;
  const end = Number.isFinite(to) ? to : 0;
  const start = Number.isFinite(from) && from >= 0 ? from : end;
  if (start === end || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { target.textContent = creditText(end); return; }
  const delay = 520, duration = 900, startedAt = performance.now();
  target.textContent = creditText(start);
  const step = now => {
    const progress = Math.min(1, Math.max(0, (now - startedAt - delay) / duration));
    const eased = 1 - (1 - progress) ** 3;
    target.textContent = creditText(progress >= 1 ? end : start + (end - start) * eased);
    if (progress < 1) paymentSuccessCountFrame = requestAnimationFrame(step);
  };
  paymentSuccessCountFrame = requestAnimationFrame(step);
}
function closeCreditDetail() {
  const dialog = $('#creditDetailDialog');
  if (dialog?.open) dialog.close();
  if (dialog) dialog.hidden = true;
  setCreditPopoverOpen(false);
}
async function openCreditDetail() {
  const dialog = $('#creditDetailDialog'); if (!dialog || dialog.open) return;
  state.creditDetailRestoreFocus = document.activeElement;
  setNotificationPanelOpen(false);
  $('#accountMenu').classList.add('hidden');
  setCreditPopoverOpen(false);
  dialog.hidden = false;
  creditDetailPage = 1;
  dialog.showModal();
  renderCreditDetail();
  requestAnimationFrame(() => $('#closeCreditDetail').focus());
  await loadCredits();
}
async function openCreditPurchase() {
  const dialog = $('#creditPurchaseDialog'); if (!dialog || dialog.open) return;
  creditRedemption.reset();
  const active = document.activeElement;
  state.creditPurchaseRestoreFocus = active?.closest?.('#creditDetailEntry, #creditDetailPurchase, #creditPopoverPurchase') ? $('#creditBalance') : active;
  setNotificationPanelOpen(false);
  $('#accountMenu').classList.add('hidden');
  if ($('#creditDetailDialog')?.open) { state.creditDetailRestoreFocus = null; $('#creditDetailDialog').close(); $('#creditDetailDialog').hidden = true; }
  setCreditPopoverOpen(false);
  dialog.hidden = false;
  renderCreditPurchase();
  dialog.showModal();
  requestAnimationFrame(() => $('#closeCreditPurchase').focus());
  await loadCredits();
}
rechargePromotion = createRechargePromotion({
  openPurchase:() => { void openCreditPurchase(); },
  getUserId:() => state.user?.id,
  onChange:() => { if ($('#creditPurchaseDialog')?.open) renderCreditPurchase(); },
});
const creditControl = $('#creditControl');
const creditRedemption = createCreditRedemptionController({ api, accountScope, formatCredits:creditText,
  onRedeemed:result => applyRedeemed(result),
});
function applyRedeemed(result) {
  state.creditTransactionsLoaded = false;
  setCreditBalance(result.balance);
  if (!result.trial) return;
  state.trial = result.trial;
  if ($('#creditPurchaseDialog')?.open) closeCreditPurchase();
  openMidjourney();
  updateImageCost();
  toast(trialClaimedText(result.trial));
}
function openMidjourney() {
  navigate('image');
  const model = imageModelOptions().find(item => isMidjourneyModel(item.id) && item.enabled !== false);
  if (!model || isMidjourneyModel($('#imageModel').value)) return;
  $('#imageModel').value = model.id;
  refreshProductSelect('imageModel');
  syncImageModelParameters();
}
ensureCreditPopoverEntry();
creditControl?.addEventListener('mouseenter', () => setCreditPopoverOpen(true));
creditControl?.addEventListener('mouseleave', scheduleCreditPopoverClose);
creditControl?.addEventListener('focusin', () => setCreditPopoverOpen(true));
creditControl?.addEventListener('focusout', scheduleCreditPopoverClose);
$('#creditBalance').onclick = () => setCreditPopoverOpen(true);
$('#creditPurchaseButton').onclick = () => { void openCreditPurchase(); };
$('#creditDetailEntry').onclick = () => { void openCreditDetail(); };
$('#creditDetailPurchase').onclick = () => { void openCreditPurchase(); };
$('#creditSpendTab').onclick = () => setCreditDetailTab('spend');
$('#creditEarnTab').onclick = () => setCreditDetailTab('earn');
$('#creditDetailPrevious').onclick = () => { creditDetailPage -= 1; renderCreditDetail(); };
$('#creditDetailNext').onclick = () => { creditDetailPage += 1; renderCreditDetail(); };
// Radio-style card groups: click selects, arrow keys move selection like native radios.
function bindPurchaseRadioGroup(selector, select) {
  const buttons = $$(selector).filter(button => !button.hidden);
  buttons.forEach((button, index) => {
    button.onclick = () => select(button);
    button.onkeydown = event => {
      const step = { ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = buttons[(index + step + buttons.length) % buttons.length];
      select(next);
      next.focus();
    };
  });
}
bindPurchaseRadioGroup('[data-alipay-credits]', button => { state.alipayTopupCredits = Number(button.dataset.alipayCredits); setAlipayStatus(); renderCreditPurchase(); });
bindPurchaseRadioGroup('[data-wechat-amount]', button => { state.wechatTopupAmount = button.dataset.wechatAmount; state.wechatCustomAmount = ''; $('#wechatCustomAmount').value = ''; setAlipayStatus(); renderCreditPurchase(); });
$('#wechatCustomAmount').oninput = event => { state.wechatCustomAmount = event.target.value; setAlipayStatus(); renderCreditPurchase(); };
bindPurchaseRadioGroup('[data-payment-provider]', button => { state.purchaseProvider = button.dataset.paymentProvider === 'wechat' ? 'wechat' : 'alipay'; renderCreditPurchase(); });
$('#alipayTopupButton').onclick = () => { void startAlipayTopup(); };
$('#alipayRefreshPayment').onclick = () => { void refreshAlipayPayment(); };
$('#closeCreditPurchase').onclick = () => closeCreditPurchase();
$('#creditPurchaseDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeCreditPurchase(); });
$('#creditPurchaseDialog').addEventListener('cancel', event => { event.preventDefault(); closeCreditPurchase(); });
$('#creditPurchaseDialog').addEventListener('close', () => { $('#creditPurchaseDialog').hidden = true; const restore = state.creditPurchaseRestoreFocus; state.creditPurchaseRestoreFocus = null; requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); }); });
$('#closeWechatPay').onclick = () => closeWechatPayDialog();
$('#wechatPayCheck').onclick = () => { void ($('#wechatPayQr').dataset.state === 'expired' ? startAlipayTopup() : refreshAlipayPayment()); };
$('#wechatPayBack').onclick = () => {
  const restore = state.wechatPayRestoreFocus;
  closeWechatPayDialog({ restoreFocus:false });
  void openCreditPurchase();
  state.creditPurchaseRestoreFocus = restore;
};
$('#wechatPayDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeWechatPayDialog(); });
$('#wechatPayDialog').addEventListener('cancel', event => { event.preventDefault(); closeWechatPayDialog(); });
$('#wechatPayDialog').addEventListener('close', () => { stopWechatPayCountdown(); $('#wechatPayDialog').hidden = true; const restore = state.wechatPayRestoreFocus; state.wechatPayRestoreFocus = null; requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); }); });
$('#closePaymentSuccess').onclick = () => closePaymentSuccess();
$('#paymentSuccessDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closePaymentSuccess(); });
$('#paymentSuccessDialog').addEventListener('cancel', event => { event.preventDefault(); closePaymentSuccess(); });
$('#paymentSuccessDialog').addEventListener('close', () => { $('#paymentSuccessDialog').hidden = true; });
$('#creditDetailDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeCreditDetail(); });
$('#creditDetailDialog').addEventListener('cancel', event => { event.preventDefault(); closeCreditDetail(); });
$('#creditDetailDialog').addEventListener('close', () => { $('#creditDetailDialog').hidden = true; const restore = state.creditDetailRestoreFocus; state.creditDetailRestoreFocus = null; requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); }); });
$('#closeCreditDetail').onclick = () => closeCreditDetail();
document.addEventListener('pointerdown', event => { if (!creditControl?.contains(event.target)) setCreditPopoverOpen(false); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#creditPurchaseDialog')?.open && !$('#creditDetailDialog')?.open) setCreditPopoverOpen(false); });
function setDesktopSurface(surface) {
  const desktop = Boolean(window.guguDesktop);
  document.body.classList.toggle('desktop-app-visible', desktop && surface === 'app');
  toggleClass($('#desktopDragRegion'), 'hidden', !desktop || surface === 'app');
}
function updateWindowState(maximized) {
  const button = $('#windowMaximize');
  const isMaximized = Boolean(maximized);
  toggleClass(button?.querySelector('.maximize-icon'), 'hidden', isMaximized);
  toggleClass(button?.querySelector('.restore-icon'), 'hidden', !isMaximized);
  button?.setAttribute('aria-label', isMaximized ? '还原窗口' : '最大化窗口');
  if (button) button.title = isMaximized ? '还原' : '最大化';
}
function updateFullscreenState(state) {
  const payload = state && typeof state === 'object' ? state : { fullscreen: state };
  // The mark only appears once macOS settled the window frame, so it never
  // fades in on top of an animating titlebar.
  const settledFullscreen = Boolean(payload.fullscreen) && !payload.transitioning;
  document.body.classList.toggle('desktop-fullscreen', settledFullscreen);
}
function isMandatoryDesktopUpdate(payload = desktopUpdateState) {
  return Boolean(payload?.mandatory || payload?.forceUpdate || payload?.critical);
}
function closeDesktopUpdateDialog({ dismiss = false } = {}) {
  const dialog = $('#desktopUpdateDialog');
  if (!dialog) return;
  if (dismiss && (desktopUpdateExit.pending || (desktopUpdateState.status === 'installing' && !desktopUpdateExit.isLegacyWindows()))) return;
  if (dismiss && isMandatoryDesktopUpdate()) return;
  if (dismiss) desktopUpdateDialogDismissed = true;
  if (dialog.open) dialog.close();
  else dialog.hidden = true;
}
function openDesktopUpdateDialog() {
  const dialog = $('#desktopUpdateDialog');
  const mandatory = isMandatoryDesktopUpdate();
  if ((desktopUpdateDialogDismissed && !mandatory) || !dialog || !['available', 'downloading', 'downloaded', 'installing', 'error', 'checking'].includes(desktopUpdateState.status)) return;
  dialog.hidden = false;
  if (!dialog.open) dialog.showModal();
}
function renderDesktopUpdateDialog(payload, { open = false } = {}) {
  const dialog = $('#desktopUpdateDialog');
  if (!dialog) return;
  desktopUpdateState = { ...desktopUpdateState, ...(payload || {}) };
  const status = desktopUpdateState.status;
  const currentVersion = desktopUpdateState.currentVersion || '—';
  const version = desktopUpdateState.version || '新版本';
  const title = $('#desktopUpdateTitle');
  const message = $('#desktopUpdateMessage');
  const current = $('#desktopUpdateCurrentVersion');
  const next = $('#desktopUpdateVersion');
  const progressWrap = $('#desktopUpdateProgressWrap');
  const progress = $('#desktopUpdateProgress');
  const hint = $('#desktopUpdateHint');
  const action = $('#desktopUpdateAction');
  const later = $('#laterDesktopUpdate');
  const closeButton = $('#closeDesktopUpdate');
  if (!title || !message || !current || !next || !progressWrap || !progress || !hint || !action || !later) return;
  const mandatory = isMandatoryDesktopUpdate();
  toggleClass(closeButton, 'hidden', mandatory);
  toggleClass(later, 'hidden', mandatory);
  closeButton?.setAttribute('aria-hidden', String(mandatory));
  later.setAttribute('aria-hidden', String(mandatory));
  const setProgressLabel = text => progressWrap.setAttribute('aria-label', text);
  current.textContent = currentVersion;
  next.textContent = version;
  const notes = $('#desktopUpdateNotes');
  const noteItems = ['available', 'downloading', 'downloaded'].includes(status) && !(isWindows071() && legacyWindowsUpdateStatuses.has(status)) ? releaseNotesFor(desktopUpdateState.version) : [];
  if (notes) {
    notes.innerHTML = noteItems.map(item => `<li><strong>${esc(item.title)}</strong>${esc(item.text)}</li>`).join('');
    toggleClass(notes, 'hidden', !noteItems.length);
  }
  dialog.classList.toggle('update-ready', status === 'downloaded');
  dialog.classList.toggle('update-error', status === 'error');
  progress.classList.remove('is-indeterminate');
  progressWrap.classList.remove('hidden');
  later.disabled = status === 'installing';
  if (closeButton) closeButton.disabled = status === 'installing';
  if (isWindows071() && legacyWindowsUpdateStatuses.has(status)) {
    title.textContent = '请下载新版客户端';
    message.textContent = `GuGu AI ${version} 已发布，请前往官网下载并安装。`;
    progressWrap.classList.add('hidden');
    hint.textContent = '下载后打开安装包，按提示完成安装。';
    action.textContent = '前往官网下载';
    action.disabled = false;
    later.disabled = false;
    if (closeButton) closeButton.disabled = false;
    if (open && !desktopUpdateDialogDismissed) openDesktopUpdateDialog();
    return;
  }
  if (status === 'checking' && mandatory) {
    title.textContent = '需要更新客户端';
    message.textContent = '当前版本需要更新后才能继续使用。';
    progress.style.width = '0%';
    progress.classList.add('is-indeterminate');
    setProgressLabel('正在检查更新…');
    hint.textContent = '请保持客户端打开，更新完成后即可继续使用。';
    action.textContent = '正在检查…';
    action.disabled = true;
  } else if (status === 'available') {
    title.textContent = mandatory ? '需要更新客户端' : '发现新版本';
    message.textContent = mandatory ? '当前版本需要更新后才能继续使用。' : `GuGu AI ${version} 可更新。`;
    progress.style.width = '0%';
    progress.classList.add('is-indeterminate');
    setProgressLabel('准备下载…');
    hint.textContent = mandatory ? '更新完成后将重启客户端。' : '下载完成后可重启更新。';
    action.textContent = '准备下载…';
    action.disabled = true;
  } else if (status === 'downloading') {
    const percent = Number(desktopUpdateState.percent);
    const hasProgress = Number.isFinite(percent) && percent >= 0;
    title.textContent = mandatory ? '正在准备客户端更新' : '正在下载更新';
    message.textContent = mandatory ? '更新完成前暂时无法继续使用。' : `GuGu AI ${version} 正在下载。`;
    progress.style.width = `${Math.max(0, Math.min(100, hasProgress ? percent : 0))}%`;
    if (!hasProgress) progress.classList.add('is-indeterminate');
    setProgressLabel(hasProgress ? `${Math.round(percent)}% · 正在下载` : '正在下载…');
    hint.textContent = mandatory ? '请保持客户端打开，下载完成后重启更新。' : '下载完成后可重启更新。';
    action.textContent = '正在下载…';
    action.disabled = true;
  } else if (status === 'downloaded') {
    title.textContent = mandatory ? '更新已准备好' : '下载已完成';
    message.textContent = mandatory ? '请重启客户端完成更新后继续使用。' : `GuGu AI ${version} 已下载。`;
    progress.style.width = '100%';
    setProgressLabel('下载完成');
    hint.textContent = mandatory ? '必须完成更新才能继续使用。' : '重启后立即应用。';
    action.textContent = '重启更新';
    action.disabled = false;
  } else if (status === 'installing') {
    title.textContent = '正在退出客户端';
    message.textContent = `GuGu AI ${version} 正在安装。`;
    progress.style.width = '100%';
    setProgressLabel('正在退出…');
    hint.textContent = '请稍候。';
    const canContinue = desktopUpdateExit.isLegacyWindows() && !desktopUpdateExit.pending;
    action.textContent = canContinue ? '继续更新' : '正在退出…';
    action.disabled = !canContinue;
  } else if (status === 'error') {
    title.textContent = mandatory ? '必须更新客户端' : '更新暂不可用';
    message.textContent = mandatory ? '更新暂时未完成，请检查网络后重试。' : (desktopUpdateState.message || '更新下载失败，请稍后重试。');
    progressWrap.classList.add('hidden');
    hint.textContent = mandatory ? '完成更新后才能继续使用。' : '可以稍后再次检查更新。';
    action.textContent = '重新检查';
    action.disabled = false;
  }
  if ((open || mandatory) && (status !== 'checking' || mandatory) && ['available', 'downloading', 'downloaded', 'installing', 'error', 'checking'].includes(status)) openDesktopUpdateDialog();
}
function initDesktopUpdateDialog(bridge) {
  const dialog = $('#desktopUpdateDialog');
  if (!dialog || !bridge?.updates || dialog.dataset.bound === 'true') return;
  const close = () => { if (!isMandatoryDesktopUpdate()) closeDesktopUpdateDialog({ dismiss: true }); };
  const snooze = async () => {
    if (desktopUpdateExit.pending || (desktopUpdateState.status === 'installing' && !desktopUpdateExit.isLegacyWindows())) return;
    if (isMandatoryDesktopUpdate()) return;
    // Hide immediately even if the IPC round trip is slow. The main process
    // also keeps this state so a renderer reload cannot bring the reminder
    // back during the same client session.
    desktopUpdateReminderSnoozed = true;
    desktopUpdateState = { ...desktopUpdateState, snoozed: true };
    const updateButton = $('#desktopUpdateButton');
    updateButton?.classList.add('hidden');
    updateButton?.classList.remove('has-update');
    closeDesktopUpdateDialog({ dismiss: true });
    try { await bridge.updates.snooze?.(); }
    catch (error) { console.warn('[desktop] 稍后提醒状态保存失败', error); }
  };
  $('#closeDesktopUpdate').onclick = close;
  $('#laterDesktopUpdate').onclick = () => void snooze();
  $('#desktopUpdateAction').onclick = async () => {
    if (isWindows071() && legacyWindowsUpdateStatuses.has(desktopUpdateState.status)) {
      window.open(desktopDownloadUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (desktopUpdateState.status === 'error') {
      if (!isMandatoryDesktopUpdate()) close();
      try { await bridge.updates.check(); } catch (error) { console.warn('[desktop] 重新检查更新失败', error); }
      return;
    }
    if (desktopUpdateExit.pending) return;
    if (desktopUpdateState.status !== 'downloaded' && !(desktopUpdateState.status === 'installing' && desktopUpdateExit.isLegacyWindows())) return;
    const action = $('#desktopUpdateAction');
    action.disabled = true;
    renderDesktopUpdateDialog({ status: 'installing', version: desktopUpdateState.version });
    try {
      await desktopUpdateExit.install();
    } catch (error) {
      action.disabled = false;
      renderDesktopUpdateDialog({ status: 'error', message: error.message, version: desktopUpdateState.version }, { open: true });
    }
  };
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { dialog.hidden = true; });
  dialog.dataset.bound = 'true';
}
function initWindowControls(bridge, info = {}) {
  const controls = $('#desktopWindowControls');
  const windowApi = bridge?.window;
  if (!windowApi) return;
  // Windows uses Electron's native Window Controls Overlay. Keep the HTML
  // controls only for platforms that still need the custom fallback.
  const custom = Boolean(info.platform) && info.platform !== 'darwin' && info.nativeWindowControls !== true;
  desktopWindowStateUnsubscribe?.();
  desktopWindowStateUnsubscribe = null;
  toggleClass(controls, 'hidden', !custom);
  const safeAction = action => Promise.resolve().then(action).catch(error => console.warn('[desktop] 窗口操作失败', error));
  if (custom && controls?.dataset.bound !== 'true') {
    $('#windowMinimize').onclick = () => void safeAction(() => windowApi.minimize());
    $('#windowMaximize').onclick = () => void safeAction(() => windowApi.toggleMaximize());
    $('#windowClose').onclick = () => void safeAction(() => windowApi.close());
    controls.dataset.bound = 'true';
  }
  desktopWindowStateUnsubscribe = typeof windowApi.onState === 'function' ? windowApi.onState(payload => {
    updateWindowState(payload?.maximized);
    updateFullscreenState(payload);
  }) : null;
  Promise.resolve(windowApi.isMaximized?.()).then(updateWindowState).catch(() => updateWindowState(false));
  Promise.resolve(windowApi.isFullScreen?.()).then(updateFullscreenState).catch(() => updateFullscreenState(false));
  // Most routes have no topbar, so the top row of each workspace acts as the titlebar.
  const shell = $('#appView');
  if (shell && shell.dataset.windowDragBound !== 'true') {
    shell.addEventListener('dblclick', event => {
      const target = event.target;
      if (!target?.closest?.('.topbar, .content-head, .library-toolbar, .project-library-toolbar')) return;
      if (target.closest('button, a, input, textarea, select, [contenteditable="true"], .drama-steps, .search-box')) return;
      void safeAction(() => windowApi.toggleMaximize());
    });
    shell.dataset.windowDragBound = 'true';
  }
}
function initDesktopModalState(bridge) {
  const setModalState = bridge?.window?.setModalState;
  if (typeof setModalState !== 'function' || document.body.dataset.desktopModalStateBound === 'true') return;
  let queuedFrame = 0;
  let active = false;
  const sync = () => {
    queuedFrame = 0;
    const next = !desktopUpdateExit.pending && Boolean(document.querySelector('dialog[open]'));
    if (next === active) return;
    active = next;
    void Promise.resolve(setModalState(active)).catch(error => console.warn('[desktop] 弹窗标题栏状态同步失败', error));
  };
  const queueSync = () => {
    if (queuedFrame) return;
    queuedFrame = window.requestAnimationFrame(sync);
  };
  const observer = new MutationObserver(queueSync);
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  document.body.dataset.desktopModalStateBound = 'true';
  sync();
}
function setBootProgress(progress, label = '', { indeterminate = false } = {}) {
  const progressWrap = $('#bootProgress');
  const track = $('#bootProgressTrack');
  const fill = $('#bootProgressFill');
  const value = $('#bootProgressValue');
  const labelElement = $('#bootProgressLabel');
  if (!progressWrap || !track || !fill || !value || !labelElement) return;
  const next = Math.max(0, Math.min(100, Number(progress) || 0));
  progressWrap.classList.remove('hidden');
  progressWrap.classList.toggle('is-indeterminate', indeterminate);
  fill.style.width = indeterminate ? '42%' : `${next}%`;
  labelElement.textContent = label || '正在处理';
  value.textContent = indeterminate ? '进行中' : `${Math.round(next)}%`;
  track.setAttribute('aria-valuetext', indeterminate ? labelElement.textContent : `${Math.round(next)}% · ${labelElement.textContent}`);
  if (indeterminate) track.removeAttribute('aria-valuenow');
  else track.setAttribute('aria-valuenow', String(Math.round(next)));
}
function hideBootProgress() {
  const progressWrap = $('#bootProgress');
  const track = $('#bootProgressTrack');
  if (!progressWrap || !track) return;
  progressWrap.classList.add('hidden');
  progressWrap.classList.remove('is-indeterminate');
  track.setAttribute('aria-valuenow', '0');
}
function updateBootCopy(title, message) {
  if (title !== undefined) $('#bootTitle').textContent = title;
  if (message !== undefined) $('#bootMessage').textContent = message;
}
function showBoot(title = '正在连接服务…', message = '', { retry = false, progress = null, progressLabel = '' } = {}) {
  setDesktopSurface('boot');
  updateBootCopy(title, message);
  if (Number.isFinite(progress)) setBootProgress(progress, progressLabel);
  else hideBootProgress();
  toggleClass($('#bootRetry'), 'hidden', !retry);
  toggleClass($('#bootView'), 'hidden', false);
  toggleClass($('#authView'), 'hidden', true);
  toggleClass($('#appView'), 'hidden', true);
}
function clearDesktopAccountState() {
  musicDraft = newMusicDraft();
  syncMusicForm();
  tasksRequest = null;
  state.alipayOrderNo = '';
  replacedPaymentOrders = [];
  paymentPollingStartedAt = 0;
  closeWechatPayDialog({ restoreFocus:false });
  stopAlipayPaymentPolling();
  clearTransientFailures();
  taskPoller.stop();
  mediaController.reset();
  state.files = [];
  state.tasks = [];
  state.generationPreparations = [];
  state.refs = { image:[], video:[], style:[] };
  state.imagePromptMentions = [];
  state.videoPromptMentions = [];
  state.uploadJobs.splice(0).forEach(job => {
    if (job.revokePreview && job.previewUrl) URL.revokeObjectURL(job.previewUrl);
  });
  dramaCreateDialog.close();
  closeDraftGroup();
  onboardingController.reset();
  dramaController?.resetForAccount?.();
  assistantController?.dispose();assistantController=null;
  projectLibrary.reset();
  notificationController.closeNotificationDialog();
  supportChatController.reset();
  resetAccountState(state);
  rechargePromotion?.reset();
  creditShortage.cancel();
  desktopSyncInfo = { deviceId:'', workspaceId:'', cursor:'', accountId:'' };
  cancelRouteContentRender();
  recordIndexes.invalidateAll();
  lastTaskRender = { route:'', tab:'', ready:null, tasks:null, preparations:null, files:null };
}
const accountLifecycle = createAccountLifecycle({
  advanceScope:accountScope.advance,
  onInvalidate:epoch => { desktopAccountEpoch = epoch; },
  resetState:clearDesktopAccountState,
});
function resetDesktopAccountState() { accountLifecycle.reset(); }
async function activateDesktopAccount(user) {
  const bridge = window.guguDesktop;
  if (!bridge?.workspace?.activateAccount || !user?.id) throw new Error('客户端账号工作区尚未就绪');
  const info = await accountLifecycle.activate(user, account => bridge.workspace.activateAccount(String(account.id)));
  if (!info) throw Object.assign(new Error('账号切换已取消'), { stale:true });
  // Keep the workspace path out of the native `title` tooltip. The button sits
  // in the page chrome, and a long native tooltip can appear to belong to the
  // adjacent works area while the pointer is resting there.
  $$('[data-workspace-open]').forEach(button => { button.removeAttribute('title'); });
  desktopSyncInfo = {
    deviceId: String(info.deviceId || desktopSyncInfo.deviceId || ''),
    workspaceId: String(info.workspaceId || desktopSyncInfo.workspaceId || ''),
    cursor: String(info.cursor || ''),
    accountId: String(info.accountId || user.id),
  };
  return info;
}
async function initDesktopBridge() {
  const bridge = window.guguDesktop;
  const buttons = $$('[data-workspace-open]');
  if (!bridge) {
    toggleClass($('#desktopWindowControls'), 'hidden', true);
    return false;
  }
  document.body.classList.add('desktop-runtime');
  initWindowControls(bridge);
  try {
    const info = await bridge.getInfo();
    desktopSyncInfo = {
      deviceId: String(info.deviceId || ''),
      workspaceId: String(info.workspaceId || ''),
      cursor: String(info.assetSyncCursor || ''),
      accountId: String(info.workspaceAccountId || ''),
    };
    if (!desktopSyncInfo.deviceId && bridge.sync?.getState) desktopSyncInfo = { ...desktopSyncInfo, ...(await bridge.sync.getState()) };
    desktopClientInfo = info;
    const desktopVersion = $('#desktopVersion');
    const version = String(info.version || '').trim();
    if (desktopVersion) {
      desktopVersion.textContent = version ? `v${version}` : '';
      desktopVersion.classList.toggle('hidden', !version);
      if (version) desktopVersion.title = `当前版本 v${version}`;
    }
    document.body.classList.add(`desktop-${info.platform}`);
    initWindowControls(bridge, info);
    initDesktopModalState(bridge);
    initDesktopUpdateDialog(bridge);
    supportLogController.init(bridge);
    supportLogController.initRendererLogForwarding(bridge);
    buttons.forEach(button => {
      button.classList.remove('hidden');
      button.removeAttribute('title');
      button.onclick = async () => {
        try {
          const opened = await bridge.workspace.open();
          if (!opened) toast('工作区尚未准备好');
        } catch (error) {
          toast(`打开工作区失败：${error.message}`);
        }
      };
    });
    const updateButton = $('#desktopUpdateButton');
    if (updateButton && bridge.updates && info.updateUrl) {
      const updateLabel = updateButton.querySelector('.rail-update-label') || updateButton.querySelector('span') || updateButton;
      const setUpdateLabel = text => { updateLabel.textContent = text; };
      // The rail tooltip reads data-rail-tip; aria-label carries the same text for screen readers.
      const setUpdateTitle = text => {
        updateButton.dataset.railTip = text;
        updateButton.setAttribute('aria-label', text);
        updateButton.removeAttribute('title');
      };
      const setUpdateState = state => { if (state) updateButton.dataset.updateState = state; else delete updateButton.dataset.updateState; };
      const setUpdateProgress = percent => {
        const value = Number(percent);
        if (percent !== undefined && percent !== null && Number.isFinite(value) && value >= 0) {
          updateButton.style.setProperty('--update-progress', `${Math.min(100, Math.round(value))}%`);
          updateButton.dataset.progress = 'known';
        } else {
          updateButton.style.removeProperty('--update-progress');
          delete updateButton.dataset.progress;
        }
      };
      // Clicking the rail entry is an explicit request, so it reopens the
      // dialog even after the automatic prompt was closed earlier.
      const openUpdateFromRail = () => {
        desktopUpdateDialogDismissed = false;
        openDesktopUpdateDialog();
      };
      const hideUpdateButton = () => {
        updateButton.classList.add('hidden');
        updateButton.classList.remove('has-update');
        updateButton.disabled = false;
        desktopVersion?.classList.toggle('hidden', !version);
      };
      // The update entry sits above the account dock, so the version stays visible.
      const showUpdateButton = () => {
        updateButton.classList.remove('hidden');
        updateButton.classList.add('has-update');
      };
      hideUpdateButton();
      const applyUpdateStatus = payload => {
        const status = payload?.status;
        desktopUpdateState = { ...desktopUpdateState, ...(payload || {}) };
        const mandatory = isMandatoryDesktopUpdate(payload);
        if (mandatory) {
          desktopUpdateDialogDismissed = false;
          desktopUpdateReminderSnoozed = false;
        }
        if (isWindows071() && legacyWindowsUpdateStatuses.has(status)) {
          showUpdateButton();
          setUpdateState('available');
          setUpdateProgress(null);
          setUpdateLabel('更新');
          setUpdateTitle('前往官网下载新版客户端');
          updateButton.disabled = false;
          updateButton.onclick = () => {
            desktopUpdateDialogDismissed = false;
            renderDesktopUpdateDialog(desktopUpdateState, { open: true });
          };
          renderDesktopUpdateDialog(payload, { open: !desktopUpdateDialogDismissed });
          return;
        }
        if (!mandatory && (desktopUpdateReminderSnoozed || payload?.snoozed)) {
          desktopUpdateReminderSnoozed = true;
          hideUpdateButton();
          closeDesktopUpdateDialog();
          return;
        }
        const shouldPrompt = mandatory || payload?.promptOnStartup === true || payload?.promptOnOpen === true;
        if (payload?.promptOnOpen) desktopUpdateDialogDismissed = false;
        if (!mandatory && (status === 'unconfigured' || status === 'current' || status === 'idle')) { hideUpdateButton(); closeDesktopUpdateDialog(); return; }
        if (status === 'checking') {
          if (mandatory) { renderDesktopUpdateDialog(payload, { open: true }); return; }
          if (payload?.promptOnStartup) desktopUpdateDialogDismissed = false;
          hideUpdateButton(); closeDesktopUpdateDialog(); setUpdateLabel('更新'); setUpdateTitle('正在检查更新'); updateButton.disabled = true; return;
        }
        // The first automatic check is part of the launch experience. Any
        // update found after that is intentionally silent; the bottom-left
        // control appears only after the download is complete.
        if (status === 'available' || status === 'downloading') {
          if (shouldPrompt) showUpdateButton();
          else hideUpdateButton();
        } else {
          showUpdateButton();
        }
        renderDesktopUpdateDialog(payload, { open: shouldPrompt });
        const nextVersion = desktopUpdateState.version ? `GuGu AI ${desktopUpdateState.version}` : '新版本';
        if (status === 'available') { setUpdateState('available'); setUpdateProgress(null); setUpdateLabel('更新'); setUpdateTitle(`${nextVersion} 可更新`); updateButton.disabled = false; updateButton.onclick = openUpdateFromRail; }
        else if (status === 'downloading') { setUpdateState('downloading'); setUpdateProgress(payload?.percent); setUpdateLabel('下载中'); setUpdateTitle(`正在下载 ${nextVersion}`); updateButton.disabled = false; updateButton.onclick = openUpdateFromRail; }
        else if (status === 'downloaded') { setUpdateState('downloaded'); setUpdateProgress(null); setUpdateLabel('更新'); setUpdateTitle(`${nextVersion} 已就绪，重启即可更新`); updateButton.disabled = false; updateButton.onclick = openUpdateFromRail; }
        else if (status === 'installing') { setUpdateState('installing'); setUpdateProgress(null); setUpdateLabel('安装中'); setUpdateTitle('正在安装更新'); updateButton.disabled = desktopUpdateExit.pending || !desktopUpdateExit.isLegacyWindows(); updateButton.onclick = openUpdateFromRail; }
        else if (status === 'error') { setUpdateState('error'); setUpdateProgress(null); setUpdateLabel('重试'); setUpdateTitle('更新暂不可用，点击查看'); updateButton.disabled = false; updateButton.onclick = openUpdateFromRail; }
      };
      desktopUpdateUnsubscribe?.();
      desktopUpdateUnsubscribe = bridge.updates.onStatus(applyUpdateStatus);
      Promise.resolve(bridge.updates.getStatus?.()).then(payload => {
        if (payload?.status && payload.status !== 'idle') applyUpdateStatus(payload);
      }).catch(() => {});
    }
    return true;
  } catch (error) {
    buttons.forEach(button => { button.title = `工作区不可用：${error.message}`; });
    return false;
  }
}
function showAuth() {
  setDesktopSurface('auth');
  resetDesktopAccountState();
  void Promise.resolve(window.guguDesktop?.workspace?.deactivateAccount?.()).catch(error => console.warn('[desktop] 关闭账号工作区失败', error));
  state.user = null;
  toggleClass($('#bootView'), 'hidden', true);
  toggleClass($('#authView'), 'hidden', false);
  toggleClass($('#appView'), 'hidden', true);
  setAuthMode('sms');
  setupIntroCardInteraction();
  document.title = '登录 · GuGu AI';
}
async function showApp(isCurrent = () => true) {
  const boot = $('#bootView');
  const app = $('#appView');
  // Paint the workspace under the loading surface before removing it. This
  // avoids creating the rail's first paint in the same frame as the handoff.
  boot.classList.add('is-revealing');
  app.inert = true;
  toggleClass(app, 'hidden', false);
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  app.inert = false;
  if (!isCurrent()) {
    boot.classList.remove('is-revealing');
    return;
  }
  setDesktopSurface('app');
  toggleClass(boot, 'hidden', true);
  boot.classList.remove('is-revealing');
  toggleClass($('#authView'), 'hidden', true);
}
function loginReturnDestination() {
  if (window.location.pathname !== authPath) return '';
  const value = new URLSearchParams(window.location.search).get('next');
  if (!value) return '';
  try {
    const target = new URL(value, window.location.origin);
    if (target.origin !== window.location.origin || target.pathname !== '/pricing') return '';
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return ''; }
}
function accountDisplayName(user = state.user) {
  return String(user?.nickname || user?.displayName || user?.username || 'user');
}
function accountUuid(user = state.user) {
  return String(user?.id || user?.uuid || user?.userId || '').trim();
}
function ensureAccountMenuProfile() {
  const menu = $('#accountMenu');
  const profile = menu?.querySelector('.account-profile');
  if (!menu || !profile) return null;
  const copy = profile.querySelector('p');
  if (copy) copy.className = 'account-profile-copy';
  const legacyMeta = $('#menuAccountMeta');
  legacyMeta?.remove();
  menu.querySelector('.account-credit-row')?.remove();
  if (!profile.querySelector('#copyAccountUuid')) {
    const button = document.createElement('button');
    button.id = 'copyAccountUuid';
    button.className = 'account-uuid';
    button.type = 'button';
    button.title = '复制 UUID';
    button.setAttribute('aria-label', '复制 UUID');
    button.innerHTML = '<span>UUID</span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
    button.onclick = event => { event.stopPropagation(); void copyAccountUuid(); };
    copy?.append(button);
  }
  return profile;
}
async function copyAccountUuid() {
  const uuid = accountUuid();
  if (!uuid) return toast('暂无可复制的 UUID');
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(uuid);
    else if (!copyTextFallback(uuid)) throw new Error('copy failed');
    toast('UUID 已复制');
  } catch {
    toast('复制失败，请手动重试');
  }
}
function updateAccountIdentity(user = state.user) {
  const displayName = accountDisplayName(user);
  const phone = String(user?.phoneNumber || '').replace(/\D/g, '');
  const initial = phone.length >= 3 ? phone.slice(0, 3) : Array.from(displayName)[0]?.toUpperCase() || 'U';
  $('#accountName').textContent = displayName;
  $('#menuName').textContent = displayName;
  $('#accountInitial').textContent = initial;
  $('#menuInitial').textContent = initial;
  $('#accountButton')?.setAttribute('aria-label', `打开${displayName}的用户菜单`);
  $('#accountButton')?.setAttribute('data-rail-tip', displayName);
  ensureAccountMenuProfile();
}
function finishInitialWorkspaceSync() {
  state.initialSyncReady = true;
  scheduleRouteContentRender(state.route, false);
}
function scheduleStartupDialogs(isStartupCurrent) {
  let notificationChecked = false;
  const scheduleNext = () => window.setTimeout(showNext, 300);
  function showNext() {
    if (!isStartupCurrent()) return;
    const activeDialog = document.querySelector('dialog[open]');
    if (activeDialog) {
      activeDialog.addEventListener('close', scheduleNext, { once:true });
      return;
    }
    // 新用户先看功能介绍；未读消息仍可在账户菜单里查看。
    if (!notificationChecked && onboardingController.openForNewUser()) return;
    if (!notificationChecked) {
      notificationChecked = true;
      if (notificationController.openLatestUnread()) {
        $('#notificationDialog').addEventListener('close', scheduleNext, { once:true });
        return;
      }
    }
    void openModelPriceDialog({ auto:true });
  }
  scheduleNext();
}
async function enterApp(user) {
  const returnDestination = loginReturnDestination();
  if (returnDestination) {
    window.location.replace(returnDestination);
    return;
  }
  await activateDesktopAccount(user);
  state.user = user;
  const startupRequest = accountLifecycle.snapshot();
  const isStartupCurrent = () => accountLifecycle.isCurrent(startupRequest);
  state.alipayOrderNo = sessionStorage.getItem(alipayOrderStorageKey(user)) || '';
  state.initialSyncReady = false;
  showBoot('正在加载工作区', '正在读取素材与生成记录，请稍候。', { progress:8, progressLabel:'准备工作区' });
  updateAccountIdentity(user);
  setCreditBalance(user.credits);

  // The desktop workspace is local-only. Do not block startup on a cloud
  // history scan or attempt to hydrate files created on another device.
  try {
    await claimLegacyWorkspace(user);
    if (!isStartupCurrent()) return;
  } catch (error) {
    if (!isStartupCurrent()) return;
    // A temporary API failure must not prevent the local editor from opening;
    // the claim is retried on the next startup until it succeeds.
    console.warn('[desktop] 老版本本地记录归属迁移暂不可用', error.message);
  }
  if (!isStartupCurrent()) return;
  navigate(routeFromPath(window.location.pathname), { historyMode:'replace' });
  // Only the creation settings are needed before the workspace opens. Credits,
  // messages, files and history start at the same time and fill in behind the
  // workspace's own loading placeholders; each reports its own failures.
  const backgroundLoads = Promise.allSettled([loadCredits, loadNotifications, loadFiles, loadTasks, () => supportChatController.onAccountEnter()].map(run => Promise.resolve().then(run)));
  updateBootCopy('正在加载工作区', '正在准备创作设置，请稍候。');
  setBootProgress(40, '读取创作配置');
  await loadConfig();
  if (!isStartupCurrent()) return;
  setBootProgress(100, '工作区已准备好');
  await showApp(isStartupCurrent);
  if (!isStartupCurrent()) return;
  await backgroundLoads;
  if (!isStartupCurrent()) return;
  finishInitialWorkspaceSync();
  void syncDesktopDeliveries().catch(error => console.warn('[desktop] 启动时同步本地投递确认失败', error.message));
  scheduleStartupDialogs(isStartupCurrent);
  // The price catalog is non-essential for the first interaction. It is
  // deferred until the initial background sync settles so it cannot compete
  // with the first page render or duplicate the config request.
}

let accountSettingsRestoreFocus = null;
function accountSettingsError(message = '') {
  const error = $('#accountSettingsError');
  error.textContent = message;
  error.classList.toggle('hidden', !message);
}
function maskedPhoneNumber(phone) {
  const value = String(phone || '');
  return /^1[3-9]\d{9}$/.test(value) ? `${value.slice(0, 3)} ${value.slice(3, 7)} ${value.slice(7)}` : '未绑定手机号';
}
function selectSettingsTab(name, { focus = false } = {}) {
  for (const tab of $$('#accountSettingsDialog [data-settings-tab]')) {
    const selected = tab.dataset.settingsTab === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#${tab.getAttribute('aria-controls')}`).hidden = !selected;
    if (selected && focus) tab.focus();
  }
}
function showAccountSettingsFieldError(message, field) {
  accountSettingsError(message);
  selectSettingsTab('account');
  field.focus();
}
$('#accountSettingsDialog .settings-tabs').addEventListener('click', event => {
  const tab = event.target.closest('[data-settings-tab]');
  if (tab) selectSettingsTab(tab.dataset.settingsTab);
});
$('#accountSettingsDialog .settings-tabs').addEventListener('keydown', event => {
  const tabs = $$('#accountSettingsDialog [data-settings-tab]');
  const index = tabs.indexOf(document.activeElement);
  const step = { ArrowDown:1, ArrowRight:1, ArrowUp:-1, ArrowLeft:-1 }[event.key];
  if (index < 0 || (!step && !['Home', 'End'].includes(event.key))) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length;
  selectSettingsTab(tabs[next].dataset.settingsTab, { focus:true });
});
function openAccountSettings() {
  const dialog = $('#accountSettingsDialog');
  if (!dialog || dialog.open || !state.user) return;
  accountSettingsRestoreFocus = $('#accountButton');
  setNotificationPanelOpen(false);
  $('#accountMenu').classList.add('hidden');
  $('#accountPhone').value = maskedPhoneNumber(state.user.phoneNumber);
  $('#accountNickname').value = state.user.nickname || '';
  $('#accountNewPassword').value = '';
  $('#accountPasswordConfirm').value = '';
  $('#autoPromptRepair').checked = state.user.preferences?.autoPromptRepair !== false;
  accountSettingsError();
  selectSettingsTab('account');
  $('#saveAccountSettings').disabled = false;
  dialog.showModal();
  requestAnimationFrame(() => $('#accountNickname').focus());
}
function closeAccountSettings() {
  const dialog = $('#accountSettingsDialog');
  if (dialog?.open) dialog.close();
}
$('#accountSettingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  const nickname = $('#accountNickname').value.trim();
  const password = $('#accountNewPassword').value;
  const confirmation = $('#accountPasswordConfirm').value;
  accountSettingsError();
  if (nickname && !/^[\p{L}\p{N}_-]{2,24}$/u.test(nickname)) {
    showAccountSettingsFieldError('昵称需为 2–24 位中文、字母、数字、下划线或短横线', $('#accountNickname'));
    return;
  }
  if (password && (password.length < 8 || password.length > 128)) {
    showAccountSettingsFieldError('密码长度需为 8–128 位', $('#accountNewPassword'));
    return;
  }
  if (password !== confirmation) {
    showAccountSettingsFieldError('两次输入的密码不一致', $('#accountPasswordConfirm'));
    return;
  }
  const button = $('#saveAccountSettings');
  button.disabled = true;
  try {
    const payload = { nickname, preferences:{ autoPromptRepair:$('#autoPromptRepair').checked } };
    if (password) payload.password = password;
    const result = await api('/api/auth/profile', { method:'PATCH', body:JSON.stringify(payload) });
    state.user = result.user;
    updateAccountIdentity(result.user);
    closeAccountSettings();
    toast('设置已保存');
  } catch (error) {
    accountSettingsError(error.message);
    button.disabled = false;
  }
});
$('#closeAccountSettings').onclick = $('#cancelAccountSettings').onclick = closeAccountSettings;
$('#accountSettingsDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeAccountSettings(); });
$('#accountSettingsDialog').addEventListener('cancel', event => { event.preventDefault(); closeAccountSettings(); });
$('#accountSettingsDialog').addEventListener('close', () => {
  const restore = accountSettingsRestoreFocus;
  accountSettingsRestoreFocus = null;
  accountSettingsError();
  requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); });
});

let deleteConfirmationResolver = null;
let deleteConfirmationRestoreFocus = null;
function settleDeleteConfirmation(confirmed) { const resolver = deleteConfirmationResolver; const restoreFocus = deleteConfirmationRestoreFocus; deleteConfirmationResolver = null; deleteConfirmationRestoreFocus = null; const dialog = $('#deleteConfirmDialog'); if (dialog.open) dialog.close(); resolver?.(confirmed); requestAnimationFrame(() => { if (restoreFocus?.isConnected && !restoreFocus.disabled) restoreFocus.focus(); }); }
function confirmAction({ kicker = '危险操作', title = '确认操作', message = '操作后无法恢复。', confirmLabel = '确认' } = {}) { if (deleteConfirmationResolver) settleDeleteConfirmation(false); const dialog = $('#deleteConfirmDialog'); deleteConfirmationRestoreFocus = document.activeElement; $('#deleteConfirmKicker').textContent = kicker; $('#deleteConfirmTitle').textContent = title; $('#deleteConfirmMessage').textContent = message; $('#acceptDeleteConfirm').textContent = confirmLabel; return new Promise(resolve => { deleteConfirmationResolver = resolve; dialog.showModal(); requestAnimationFrame(() => $('#acceptDeleteConfirm').focus()); }); }
function confirmDelete({ title = '确认删除', message = '删除后无法恢复。' } = {}) { return confirmAction({ kicker:'危险操作', title, message, confirmLabel:'确认删除' }); }
$('#cancelDeleteConfirm').onclick = () => settleDeleteConfirmation(false);
$('#acceptDeleteConfirm').onclick = () => settleDeleteConfirmation(true);
$('#deleteConfirmDialog').addEventListener('cancel', event => { event.preventDefault(); settleDeleteConfirmation(false); });

let renameFileId = '';
let renameFileRestoreFocus = null;
function renameFileError(message = '') { const error = $('#renameFileError'); error.textContent = message; error.classList.toggle('hidden', !message); }
function openRenameFileDialog(file) {
  if (!file) return;
  renameFileId = file.id;
  renameFileRestoreFocus = document.activeElement;
  $('#renameFileInput').value = file.name || '';
  renameFileError();
  $('#saveRenameFile').disabled = false;
  const dialog = $('#renameFileDialog');
  dialog.showModal();
  requestAnimationFrame(() => { const input = $('#renameFileInput'); input.focus(); input.select(); });
}
function closeRenameFileDialog() { const dialog = $('#renameFileDialog'); if (dialog.open) dialog.close(); }
$('#renameFileForm').addEventListener('submit', async event => {
  event.preventDefault();
  const file = state.files.find(item => item.id === renameFileId);
  const name = $('#renameFileInput').value;
  if (!file) return closeRenameFileDialog();
  if (!name.trim()) { renameFileError('请输入文件名。'); $('#renameFileInput').focus(); return; }
  if (name === file.name) return closeRenameFileDialog();
  const button = $('#saveRenameFile'); button.disabled = true; renameFileError();
  try {
    if (!window.guguDesktop?.media?.renameLocal) throw new Error('桌面文件能力尚未就绪，请重启客户端后再试');
    await window.guguDesktop.media.renameLocal({ assetId:file.localId || file.id, name });
    file.name = name.trim();
    recordIndexes.invalidateFiles();
    closeRenameFileDialog(); toast('文件名已保存'); await loadFiles();
  }
  catch (error) { renameFileError(error.message); button.disabled = false; }
});
$('#closeRenameFile').onclick = $('#cancelRenameFile').onclick = closeRenameFileDialog;
$('#renameFileDialog').addEventListener('cancel', event => { event.preventDefault(); closeRenameFileDialog(); });
$('#renameFileDialog').addEventListener('close', () => { const restore = renameFileRestoreFocus; renameFileId = ''; renameFileRestoreFocus = null; renameFileError(); requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); }); });

// Canvas projects (smart canvas): rename and delete from the project lists.
let renameAgentProjectItem = null;
let renameAgentProjectRestoreFocus = null;
const deletingAgentProjectIds = new Set();
const openAgentProjectId = () => state.route === 'project' ? decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) || '') : '';
function renameAgentProjectError(message = '') { const error = $('#renameAgentProjectError'); error.textContent = message; error.classList.toggle('hidden', !message); }
function openRenameAgentProjectDialog(item, restoreFocus = null) {
  if (!item?.id) return;
  renameAgentProjectItem = item;
  renameAgentProjectRestoreFocus = restoreFocus || document.activeElement;
  const input = $('#renameAgentProjectInput');
  input.value = item.title || '';
  renameAgentProjectError();
  const button = $('#saveRenameAgentProject');
  button.disabled = false;
  button.textContent = '保存名称';
  $('#renameAgentProjectDialog').showModal();
  requestAnimationFrame(() => { input.focus(); input.select(); });
}
function closeRenameAgentProjectDialog() { const dialog = $('#renameAgentProjectDialog'); if (dialog.open) dialog.close(); }
$('#renameAgentProjectForm').addEventListener('submit', async event => {
  event.preventDefault();
  const item = renameAgentProjectItem;
  const input = $('#renameAgentProjectInput');
  const button = $('#saveRenameAgentProject');
  if (!item) return closeRenameAgentProjectDialog();
  const title = input.value.trim();
  if (!title) { renameAgentProjectError('请输入名称。'); input.focus(); return; }
  if (title === item.title) return closeRenameAgentProjectDialog();
  const requestAccount = accountScope.snapshot();
  button.disabled = true;
  button.textContent = '保存中…';
  renameAgentProjectError();
  try {
    const result = await api(`/api/agent/projects/${encodeURIComponent(item.id)}`, { method:'PATCH', body:JSON.stringify({ title }) });
    if (!accountScope.isCurrent(requestAccount)) return;
    const saved = result?.project?.title || title;
    projectLibrary.renamed('canvas', item.id, saved);
    agentController?.renameProject?.(item.id, saved);
    closeRenameAgentProjectDialog();
    toast('名称已修改');
  } catch (error) {
    if (!accountScope.isCurrent(requestAccount)) return;
    renameAgentProjectError(error.message);
    button.disabled = false;
    button.textContent = '保存名称';
    input.focus();
    input.select();
  }
});
$('#closeRenameAgentProject').onclick = $('#cancelRenameAgentProject').onclick = closeRenameAgentProjectDialog;
$('#renameAgentProjectDialog').addEventListener('cancel', event => { event.preventDefault(); closeRenameAgentProjectDialog(); });
$('#renameAgentProjectDialog').addEventListener('close', () => { const restore = renameAgentProjectRestoreFocus; renameAgentProjectItem = null; renameAgentProjectRestoreFocus = null; renameAgentProjectError(); requestAnimationFrame(() => { if (restore?.isConnected && !restore.disabled) restore.focus(); }); });
async function deleteAgentProject(item) {
  const id = String(item?.id || '');
  if (!id || deletingAgentProjectIds.has(id)) return;
  const confirmed = await confirmDelete({ title:'确认删除项目', message:`删除“${item.title || '新项目'}”后，其中的对话和画布内容将无法恢复。已生成的图片和视频会保留在文件库中。` });
  if (!confirmed) return;
  const requestAccount = accountScope.snapshot();
  deletingAgentProjectIds.add(id);
  try {
    await api(`/api/agent/projects/${encodeURIComponent(id)}`, { method:'DELETE', body:'{}' });
    if (!accountScope.isCurrent(requestAccount)) return;
    projectLibrary.removed('canvas', id);
    // Leave the page of a project that no longer exists.
    if (openAgentProjectId() === id) navigate('agent');
    toast('项目已删除');
  } catch (error) {
    if (accountScope.isCurrent(requestAccount)) toast(`删除失败：${error.message}`);
  } finally {
    deletingAgentProjectIds.delete(id);
  }
}

// Canvas styles are large and only needed by the canvas workspaces, so they load
// alongside those modules instead of with every page. Failures never block the page.
const referenceCanvasStylesUrl = '/vendor/director/reference-canvas.css?v=6';
let referenceCanvasStylesPromise = null;
function loadReferenceCanvasStyles() {
  if (referenceCanvasStylesPromise) return referenceCanvasStylesPromise;
  referenceCanvasStylesPromise = new Promise(resolve => {
    const existing = document.querySelector(`link[href="${referenceCanvasStylesUrl}"]`);
    if (existing) { resolve(); return; }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = referenceCanvasStylesUrl;
    link.addEventListener('load', () => resolve(), { once:true });
    link.addEventListener('error', () => { referenceCanvasStylesPromise = null; link.remove(); resolve(); }, { once:true });
    document.head.append(link);
  });
  return referenceCanvasStylesPromise;
}

// Startup begins downloading the opening route's module while sign-in and
// settings load; the later controller setup reuses the same request.
const importAgentWorkspace = () => import('./features/agent/workspace.js?v=235');
const importDramaStudio = () => import('./drama-studio.js?v=368');
function prefetchRouteModule(route) {
  const load = ['agent', 'project'].includes(route) ? importAgentWorkspace : route === 'drama' ? importDramaStudio : null;
  void load?.().catch(() => {});
}
let assistantController = null;
let assistantStyles;
function loadAssistantStyles() {
  if(!assistantStyles)assistantStyles=new Promise((resolve,reject)=>{
    const link=document.createElement('link');link.rel='stylesheet';link.href='/features/assistant/workspace.css?v=15';
    link.onload=resolve;link.onerror=()=>{link.remove();assistantStyles=null;reject(new Error('页面样式加载失败，请重试'));};document.head.append(link);
  });
  return assistantStyles;
}
let agentController = null;
let agentControllerPromise = null;
function ensureAgentController() {
  if (agentController) return Promise.resolve(agentController);
  if (!agentControllerPromise) agentControllerPromise = importAgentWorkspace().then(({createAgentWorkspace}) => {
    agentController = createAgentWorkspace({loadCanvasStyles:loadReferenceCanvasStyles,api,state,toast,importCanvasAsset:pickAndImportDramaCanvasAsset,registerCanvasFile,importLocalMedia,renameCanvasFile,loadReferenceFiles,loadFiles,loadTasks,scheduleTaskPoll,syncDesktopDeliveries,setCreditBalance,accountSnapshot:accountScope.snapshot,isAccountCurrent:accountScope.isCurrent,onProjectTitleChanged:(id,title)=>projectLibrary.renamed('canvas',id,title),onCreateProject:trigger=>void startProjectCreation(trigger),renderRecentProjects:(root,options)=>projectLibrary.renderRecent(root,options)});
    return agentController;
  }).catch(error=>{agentControllerPromise=null;throw error;});
  return agentControllerPromise;
}
let dramaController = null;
let dramaControllerPromise = null;
function ensureDramaController() {
  if (dramaController) return Promise.resolve(dramaController);
  if (!dramaControllerPromise) {
    dramaControllerPromise = importDramaStudio().then(({ createDramaStudio }) => {
      dramaController = createDramaStudio({ loadCanvasStyles:loadReferenceCanvasStyles, api, promptPrecheck, state, esc, toast, setCreditBalance, creditText, loadTasks, scheduleTaskPoll, loadCredits, loadFiles, loadFilesByIds, uploadImage:pickAndUploadDramaImage, uploadAsset:pickAndUploadDramaAsset, importCanvasAsset:pickAndImportDramaCanvasAsset, registerCanvasFile, importLocalMedia, renameCanvasFile, loadReferenceFiles, confirmDelete, taskFailure, isAssetSyncing:isDesktopAssetSyncing, localDeliveryMarkup:desktopSyncMarkup, localDeliverySignature:id => JSON.stringify(mediaController.downloadState(id)), retryLocalDownload:id => mediaController.retryDownload(id), showAssetInFolder:showDesktopAssetInFolder, removeCloudAssets:removeDesktopCloudAssets, syncDesktopDeliveries, accountSnapshot:accountScope.snapshot, isAccountCurrent:accountScope.isCurrent, getDesktopSyncInfo:()=>desktopSyncInfo, renderProjectList:root => projectLibrary.renderPage(root), onProjectViewChange:syncDramaProjectLocation });
      return dramaController;
    }).catch(error=>{dramaControllerPromise=null;throw error;});
  }
  return dramaControllerPromise;
}

function renderRouteLoadingShell(route) {
  if (route === 'files') {
    const library = mediaController.libraryState();
    const count = library.files.length ? `${library.total} 个文件` : '正在加载…';
    $('#fileCount').textContent = count;
    const grid = $('#fileGrid');
    // Keep existing media nodes when returning to the library. Replacing them
    // with a one-frame skeleton discards the reconciler's cached cards and
    // forces Chromium to recreate their image/video resources on every visit.
    if (grid && !grid.children.length) {
      grid.innerHTML = fileLibraryLoadingSkeleton();
      $('#loadMoreFiles')?.classList.add('hidden');
    }
    return;
  }
  if (['image', 'video', 'music'].includes(route)) {
    // Reconcile the cached route before its first paint. A skeleton here used
    // to discard every media node on return and force images to load again.
    // renderTasks also selects the correct records when image/video changes.
    renderTasks();
    if (state.generationTab !== 'history') layoutGenerationMasonry();
    return;
  }
  if (route === 'drama') {
    const id = dramaProjectIdFromPath();
    setDramaOpening(Boolean(id) && String(dramaController?.project?.id || '') !== id);
    const projects = $('#dramaProjects');
    if (!id && projects && !projects.children.length) projects.innerHTML = dramaProjectsLoadingSkeleton();
  }
  if (route === 'agent') {
    // The creation page draws itself once its module is ready; until then the
    // empty section would show as a blank page.
    // A failed attempt is replaced as well, so returning to the page retries.
    const view = $('#agentView');
    if (view && !agentController && (!view.children.length || view.querySelector('[data-agent-route-failed]'))) view.innerHTML = '<div class="agent-project-loading is-opening" role="status" aria-live="polite" aria-busy="true"><span class="button-spinner" aria-hidden="true"></span><strong>正在打开创作页…</strong><span>请稍候</span></div>';
  }
}
// Without the page's module the loading state above would spin forever, so a
// failed download turns it into a message with a retry button.
function showAgentRouteFailure(route, error, fallback) {
  const view = $('#agentView');
  if (agentController || !view || state.route !== route) { toast(`${fallback}：${error.message}`); return; }
  view.innerHTML = '<div class="agent-project-loading is-opening" role="alert" data-agent-route-failed><strong>创作页没有打开</strong><span>请检查网络后重试</span><button class="secondary-button" type="button" data-agent-route-retry>重试</button></div>';
  view.querySelector('[data-agent-route-retry]').onclick = () => navigate(route, { historyMode:'none' });
}

// Opening a short-drama project waits for its module and data. Cover the list
// meanwhile so the click visibly takes effect, as the canvas does.
function setDramaOpening(opening) {
  const loading = $('#dramaOpening');
  if (!loading) return;
  loading.hidden = !opening;
  toggleClass($('#dramaView'), 'drama-opening', opening);
}
function cancelRouteContentRender() {
  if (routeRenderFrame) cancelAnimationFrame(routeRenderFrame);
  if (routeRenderTimer) window.clearTimeout(routeRenderTimer);
  routeRenderFrame = 0;
  routeRenderTimer = 0;
  routeRenderEpoch += 1;
}
function scheduleRouteContentRender(route, routeChanged) {
  cancelRouteContentRender();
  const epoch = routeRenderEpoch;
  // Let the route shell paint first. The second task is intentional: doing the
  // heavy card/media render directly inside requestAnimationFrame would still
  // delay the first frame after a navigation click.
  routeRenderFrame = requestAnimationFrame(() => {
    routeRenderFrame = 0;
    routeRenderTimer = window.setTimeout(() => {
      routeRenderTimer = 0;
      if (epoch !== routeRenderEpoch || state.route !== route) return;
      if (route === 'files') {
        renderFiles();
        return;
      }
      if (route === 'assistant') {
        void Promise.all([import('./features/assistant/workspace.js?v=23'),loadAssistantStyles()]).then(([{mountAssistant}])=>{
          if(epoch!==routeRenderEpoch||state.route!=='assistant')return;
          if(!assistantController)assistantController=mountAssistant({host:$('#assistantView'),api,toast,setCreditBalance});
        }).catch(error=>toast(`助手打开失败：${error.message}`));
        return;
      }
      if (route === 'agent') {
        void ensureAgentController().then(controller=>{
          if(epoch!==routeRenderEpoch||state.route!=='agent')return;
          return controller.load();
        }).catch(error=>showAgentRouteFailure('agent',error,'创作页加载失败'));
        return;
      }
      if (route === 'project') {
        const id=window.location.pathname.split('/').filter(Boolean).at(-1);
        void ensureAgentController().then(controller=>{
          if(epoch!==routeRenderEpoch||state.route!=='project')return;
          return controller.loadProject(id);
        }).catch(error=>showAgentRouteFailure('project',error,'项目打开失败'));
        return;
      }
      if (route === 'drama') {
        // The list is drawn by the shared project library, so it appears while
        // the module that edits an opened project is still loading.
        const projectsRoot = $('#dramaProjects');
        if (!dramaController && !dramaProjectIdFromPath() && projectsRoot) projectLibrary.renderPage(projectsRoot);
        void ensureDramaController().then(async controller => {
          if (epoch !== routeRenderEpoch || state.route !== 'drama') return;
          controller.modelState();
          await controller.load();
          if (epoch !== routeRenderEpoch || state.route !== 'drama') return;
          // Follow the address: open the project it names, or show the list.
          const id = dramaProjectIdFromPath();
          if (id && controller.project?.id !== id) return controller.open(id);
          if (!id && controller.project) return controller.close();
        }).catch(error => { console.error('[drama] 页面加载失败', error); toast('项目页暂时无法打开，请刷新后重试'); })
          .finally(() => { if (epoch === routeRenderEpoch && state.route === 'drama') setDramaOpening(false); });
        return;
      }
      renderTasks();
      if(routeChanged)void loadTasks({background:true});
      if (state.generationTab === 'history' && !state.generationHistory[route]?.loaded) void loadGenerationHistory();
    }, 0);
  });
}
// Short-drama projects open inside the 项目 page at /projects/drama/:id.
function syncDramaProjectLocation(id, { replace = false, created = false } = {}) {
  setDramaOpening(false);
  const path = id ? `/projects/drama/${encodeURIComponent(id)}` : routePaths.drama;
  if (state.route !== 'drama') {
    // A project created from the 创作 home opens on the 项目 page.
    if (!created || !id) return;
    window.history.pushState({ route:'drama' }, '', path);
    navigate('drama', { historyMode:'none' });
    return;
  }
  if (window.location.pathname === path) return;
  window.history[replace ? 'replaceState' : 'pushState']({ route:'drama' }, '', path);
}
function openProjectItem(item) {
  if (item?.source === 'canvas') return openAgentProject(item.id);
  if (item?.source !== 'drama' || !item.id) return;
  const path = `/projects/drama/${encodeURIComponent(item.id)}`;
  if (window.location.pathname !== path) window.history.pushState({ route:'drama' }, '', path);
  navigate('drama', { historyMode:'none' });
}
async function startProjectCreation(trigger) {
  const type = await openProjectTypeDialog(trigger);
  try {
    if (type === 'canvas') await (await ensureAgentController()).createProject();
    else if (type === 'drama') {
      void ensureDramaController().catch(() => {});
      await dramaCreateDialog.open({ request:{ account:accountScope.snapshot() } });
    }
  } catch (error) {
    toast(error.message || '项目创建失败，请重试');
  }
}
async function renameProjectItem(item, trigger) {
  if (item.source === 'canvas') return openRenameAgentProjectDialog(item, trigger);
  (await ensureDramaController()).rename(item.id, trigger);
}
async function deleteProjectItem(item) {
  if (item.source === 'canvas') return deleteAgentProject(item);
  await (await ensureDramaController()).remove(item.id);
}
function openAgentProject(id) {
  if (!id) return;
  const path = `/projects/${encodeURIComponent(id)}`;
  if (state.route === 'project' && window.location.pathname === path) return;
  window.history.pushState({ route:'project' }, '', path);
  navigate('project', { historyMode:'none' });
}
function navigate(route, { historyMode = 'push' } = {}) {
  const validProjectPath=route==='project'&&/^\/projects\/[\w-]+\/?$/.test(window.location.pathname)&&!dramaProjectPath.test(window.location.pathname);
  const nextRoute=(routePaths[route]||validProjectPath)?route:'agent';
  const routeChanged = state.route !== nextRoute;
  if (routeChanged && state.route === 'music') $$('#generationGrid audio, #musicReference audio').forEach(player => player.pause());
  const creativeRoutes=['agent','project'];
  // Dispose the old canvas before changing its grid or allowing a route-shell paint.
  if (creativeRoutes.includes(state.route) && !creativeRoutes.includes(nextRoute)) agentController?.suspend?.();
  else if (state.route === 'project' && nextRoute === 'agent') agentController?.showHome?.();
  else if (nextRoute === 'project') agentController?.prepareProject?.(window.location.pathname.split('/').filter(Boolean).at(-1));
  if (state.route === 'assistant' && nextRoute !== 'assistant'){assistantController?.dispose();assistantController=null;}
  if (state.route === 'drama' && nextRoute !== 'drama') dramaController?.suspend?.();
  // Keep an open short-drama path on load and back/forward; a sidebar click shows the list.
  const keepDramaPath=nextRoute==='drama'&&historyMode!=='push'&&Boolean(dramaProjectIdFromPath());
  const targetPath=nextRoute==='project'||keepDramaPath?window.location.pathname:routePaths[nextRoute];
  if (historyMode !== 'none' && (window.location.pathname !== targetPath || (nextRoute === 'agent' && window.location.search))) {
    window.history[historyMode === 'replace' ? 'replaceState' : 'pushState']({ route:nextRoute }, '', targetPath);
  }
  state.route = nextRoute;
  const routeTitles = { assistant:'通用助手', agent:'创作', project:'创作', image:'图像生成', video:'视频生成', music:'音乐生成', drama:'项目', files:'文件库' };
  $('#routeTitle').textContent = routeTitles[nextRoute];
  document.title = `${routeTitles[nextRoute]} · GuGu AI`;
  $$('.rail-button[data-route]').forEach(button => {
    const active = button.dataset.route === nextRoute;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  const files = nextRoute === 'files';
  const drama = nextRoute === 'drama';
  const agent = nextRoute === 'agent';
  const project = nextRoute === 'project';
  const creative = agent || project;
  const assistant = nextRoute==='assistant';
  const wide = files || drama || creative || assistant;
  toggleClass($('#appView'), 'library-mode', files);
  toggleClass($('#appView'), 'wide-mode', drama || creative || assistant);
  toggleClass($('#appView'), 'agent-route', creative);
  toggleClass($('#appView'), 'assistant-route', assistant);
  toggleClass($('#appView'), 'agent-project-open', project);
  toggleClass($('#appView'), 'drama-project-open', drama && Boolean(state.dramaProject));
  toggleClass($('#appView'), 'drama-professional-open', drama && state.dramaProject?.mode === 'professional');
  toggleClass($('#creatorPanel'), 'hidden', wide);
  toggleClass($('#generationView'), 'hidden', wide);
  toggleClass($('#filesView'), 'hidden', !files);
  toggleClass($('#dramaView'), 'hidden', !drama);
  toggleClass($('#agentView'), 'hidden', !creative);
  toggleClass($('#assistantView'),'hidden',!assistant);
  cancelRouteContentRender();
  if (!wide) {
    $$('[data-panel]').forEach(panel => toggleClass(panel, 'hidden', panel.dataset.panel !== nextRoute));
    if (nextRoute === 'music') syncMusicForm();
    renderRouteLoadingShell(nextRoute);
  } else if (files) {
    renderRouteLoadingShell('files');
  } else if (drama) {
    renderRouteLoadingShell('drama');
  } else if (creative) {
    renderRouteLoadingShell('agent');
  }
  scheduleRouteContentRender(nextRoute, routeChanged);
  if (routeChanged && state.user && !document.querySelector('dialog[open]')) notificationController.openArrivedUnread();
}
$$('.rail-button[data-route]').forEach(button => button.onclick = () => navigate(button.dataset.route));
window.addEventListener('popstate', () => { if (state.user) navigate(routeFromPath(window.location.pathname), { historyMode:'none' }); });

// The skip link may only surface while the user is genuinely tabbing. Neither
// `:focus` nor `:focus-visible` is trustworthy here: the desktop shell hides the
// window to the tray, and when it is shown again macOS restores the first
// responder, which Chromium reports as a keyboard focus. That repainted the
// panel over the window chrome on every reopen, so keyboard intent is tracked
// explicitly and reset whenever the window stops being the active one.
const setKeyboardNavigating = active => document.body.classList.toggle('keyboard-nav', active);
window.addEventListener('keydown', event => { if (event.key === 'Tab') setKeyboardNavigating(true); }, true);
window.addEventListener('pointerdown', () => setKeyboardNavigating(false), true);
window.addEventListener('blur', () => setKeyboardNavigating(false));
const notificationMenuItem = $('.notification-menu-item');
const notificationMenuButton = $('#notificationMenuButton');
notificationMenuItem?.addEventListener('mouseenter', () => { if (!$('#accountMenu').classList.contains('hidden')) setNotificationPanelOpen(true); });
notificationMenuItem?.addEventListener('mouseleave', () => { if (!notificationMenuItem.matches(':focus-within')) scheduleNotificationPanelClose(); });
notificationMenuItem?.addEventListener('focusin', () => { if (!$('#accountMenu').classList.contains('hidden')) setNotificationPanelOpen(true); });
notificationMenuItem?.addEventListener('focusout', () => requestAnimationFrame(() => { if (!notificationMenuItem.matches(':focus-within') && !notificationMenuItem.matches(':hover')) scheduleNotificationPanelClose(); }));
notificationMenuButton?.addEventListener('click', event => { event.stopPropagation(); setNotificationPanelOpen(true); });
$('#accountSettingsButton').onclick = event => { event.stopPropagation(); openAccountSettings(); };
$('#accountButton').onclick = event => { event.stopPropagation(); const menu = $('#accountMenu'); const opening = menu.classList.contains('hidden'); menu.classList.toggle('hidden', !opening); $('#accountButton').setAttribute('aria-expanded', String(opening)); if (!opening) setNotificationPanelOpen(false); if (opening) renderNotifications(); };
$('#markAllNotifications').onclick = event => { event.stopPropagation(); void markAllNotificationsRead(); };
document.addEventListener('click', event => { if (!$('#accountMenu').contains(event.target) && event.target !== $('#accountButton')) { $('#accountMenu').classList.add('hidden'); setNotificationPanelOpen(false); $('#accountButton').setAttribute('aria-expanded', 'false'); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#accountMenu').classList.contains('hidden')) { $('#accountMenu').classList.add('hidden'); setNotificationPanelOpen(false); $('#accountButton').setAttribute('aria-expanded', 'false'); $('#accountButton').focus(); } });
$('#logoutButton').onclick = async () => {
  if (!await confirmAction({ kicker:'账号操作', title:'确认退出登录', message:'退出后需要重新登录才能继续创作。', confirmLabel:'确认退出' })) return;
  accountLifecycle.invalidate();
  taskPoller.stop();
  try { await api('/api/auth/logout', { method:'POST', body:'{}' }); }
  finally {
    resetDesktopAccountState();
    await Promise.resolve(window.guguDesktop?.workspace?.deactivateAccount?.()).catch(error => console.warn('[desktop] 关闭账号工作区失败', error));
    location.reload();
  }
};
function applyLiveConfig(config) {
  state.config = config;
  updateMusicCost();
  modelPriceNotice.update(catalogPriceItems(config.modelPrices), { viewing: Boolean($('#modelPriceDialog')?.open) });
  if (config.pricing) state.pricing = { ...state.pricing, image: config.pricing.imagePerRequest, videoPerSecond: config.pricing.videoPerSecond };
  syncImageModelOptions();
  syncVideoModelOptions();
  const service = $('#serviceState');
  service?.classList.toggle('hidden', Boolean(config.imageGeneration));
  service?.querySelector('i')?.classList.add('bad');
  const label = service?.querySelector('span');
  if (label) label.textContent = '服务异常';
  if (service) service.title = '生成服务暂时不可用，请稍后再试';
  updateDramaModelState();
  if (state.route === 'drama' && dramaController?.project) dramaController.render(true, { focus:false });
  if ($('#modelPriceDialog')?.open) renderModelPrices(config.modelPrices || []);
}
const refreshConfig = createConfigSync({
  fetchConfig: ({ knownVersion = '' } = {}) => api(knownVersion ? `/api/config?known=${encodeURIComponent(knownVersion)}` : '/api/config', { cache:'no-store' }),
  getConfig: () => state.config,
  applyConfig: applyLiveConfig,
  accountScope,
});
async function loadConfig({ background = false } = {}) {
  const requestAccount = accountScope.snapshot();
  try { return await refreshConfig(); }
  catch {
    if (background || !accountScope.isCurrent(requestAccount)) return null;
    applyLiveConfig({ imageModels:[], videoCapabilities:{ models:[] } });
    return null;
  }
}
function refreshLiveConfig() {
  if (state.user && !document.hidden) void loadConfig({ background:true });
}
window.setInterval(refreshLiveConfig, 3000);
window.addEventListener('focus', refreshLiveConfig);
document.addEventListener('visibilitychange', refreshLiveConfig);

function updateDramaModelState() { dramaController?.modelState?.(); }

function dramaProjectGenerationIds(project) {
  return new Set([
    ...(project?.resources || []).flatMap(resource => [resource.selectedTaskId, ...(resource.versions || [])]),
    ...(project?.shots || []).flatMap(shot => [
      shot.selectedVideoTaskId,
      ...(shot.videoVersions || []),
      ...(shot.pendingImageGenerations || []).map(item => item?.taskId),
    ]),
    ...(project?.storyboard?.shots || []).flatMap(shot => [shot.keyframeTaskId, shot.videoTaskId]),
    ...(project?.directorWorkspace?.generationDrafts || []).map(item => item.taskId),
  ].map(value => String(value || '')).filter(Boolean));
}

// The works list omits failures, so every open canvas re-reads its own
// results by ID. Otherwise a failed card falls back to the queued placeholder.
function canvasGenerationIds() {
  if (state.route === 'drama') return dramaProjectGenerationIds(state.dramaProject);
  return new Set(agentController?.generationIds?.() || []);
}
// A group of drafts counts as one work, so that a few of them do not push the rest off the list.
async function loadWorks() {
  const items = [];
  let cursor = '';
  for (let pages = 0; pages < 4; pages++) {
    const page = await apiPage(`/api/generations?view=works&limit=200${cursor ? `&includeTotal=0&cursor=${encodeURIComponent(cursor)}` : ''}`);
    items.push(...page.items);
    cursor = page.nextCursor || '';
    if (!cursor || !items.some(task => task.draftGroupId) || collapseDraftGroups(items).length >= 200) break;
  }
  return items;
}
async function loadTasks({ background=false, activeOnly=false, projectOnly=false }={}) {
  if (tasksRequest) {
    const pending = tasksRequest;
    if (background) return projectOnly ? pending.then(() => loadTasks({ background:true, projectOnly:true })) : pending;
    return pending.then(() => loadTasks({ background:true, activeOnly, projectOnly }));
  }
  const requestSnapshot = state.tasks;
  const requestAccount = accountScope.snapshot();
  const activeIds = activeOnly ? activeGenerationIds() : [];
  if (activeOnly && !activeIds.length) return state.tasks;
  const request = (async () => {
    try {
      const projectTaskIds = projectOnly || !activeOnly ? canvasGenerationIds() : new Set();
      const targetedIds = projectOnly ? [...projectTaskIds] : activeIds;
      const responseTasks = activeOnly || projectOnly
        ? (targetedIds.length
          ? (await Promise.all(Array.from({ length:Math.ceil(targetedIds.length / 200) }, (_, index) => api(`/api/generations?ids=${encodeURIComponent(targetedIds.slice(index * 200, index * 200 + 200).join(','))}`)))).flat()
          : [])
          : await loadWorks();
      if (!accountScope.isCurrent(requestAccount)) return state.tasks;
      // The global list is ordered/paginated for the gallery. A project must
      // never use that list as the authority for one of its versions: the
      // gallery request can already be in flight when a task reaches terminal
      // failure. Re-read every task referenced by the open drama project by ID
      // and let those records win.
      const projectTaskIdsToHydrate = projectOnly ? [] : [...projectTaskIds];
      const projectTasks = [];
      try {
        for (let index = 0; index < projectTaskIdsToHydrate.length; index += 100) {
          const ids = projectTaskIdsToHydrate.slice(index, index + 100);
          projectTasks.push(...await api(`/api/generations?ids=${encodeURIComponent(ids.join(','))}`));
        }
      } catch (error) {
        if (error.status === 401) throw error;
        console.warn('[tasks] failed to hydrate drama project generations', error);
        const responseTaskIds = new Set(responseTasks.map(task => task.id));
        const hydratedTaskIds = new Set(projectTasks.map(task => task.id));
        // Keep an already-known project task only when the global response did
        // not contain it. Never let a stale in-memory record replace a newer
        // terminal status returned by the gallery request.
        projectTasks.push(...state.tasks.filter(task => projectTaskIds.has(task.id)
          && !responseTaskIds.has(task.id)
          && !hydratedTaskIds.has(task.id)));
      }
      if (!accountScope.isCurrent(requestAccount)) return state.tasks;
      const hydratedTasks = [...responseTasks];
      const hydratedIndexById = new Map(hydratedTasks.map((task, index) => [task.id, index]));
      for (const task of projectTasks) {
        const index = hydratedIndexById.get(task.id);
        if (index === undefined) {
          hydratedIndexById.set(task.id, hydratedTasks.length);
          hydratedTasks.push(task);
        } else {
          hydratedTasks[index] = task;
        }
      }
      // A local submission may finish while this GET is in flight. Do not let
      // its older response erase tasks that are already visible in memory.
      // The works query intentionally omits failures, so keep failures that
      // were observed during this session until their task-local deadline.
      const transientFailures = state.tasks.filter(task => transientFailureVisible(task)
        && !hydratedTasks.some(item => item.id === task.id));
      // A task can change from queued/running to failed while this works
      // request is in flight. Keep the last active snapshot long enough for
      // the task-targeted poll to observe that terminal event; otherwise the
      // works query would remove the ID before the failure can be scheduled.
      const activeTasks = !activeOnly && !projectOnly ? state.tasks.filter(task => ['queued', 'running'].includes(task.status)
        && !hydratedTasks.some(item => item.id === task.id)) : [];
      const tasks = activeOnly || projectOnly
        ? mergeActiveRecords(state.tasks, hydratedTasks, activeOnly ? activeIds : [...projectTaskIds])
        : mergeRecordsAddedDuringRequest(requestSnapshot, state.tasks, [...hydratedTasks, ...transientFailures, ...activeTasks]);
      const previousTasks = new Map(state.tasks.map(task => [task.id, task]));
      for (const task of tasks) observeTaskFailure(task, previousTasks.get(task.id));
      const previousCreditStatus = new Map(state.tasks.map(task => [task.id, task.creditStatus]));
      const refundedTask = tasks.some(task => ['refunded', 'refund_failed'].includes(task.creditStatus) && previousCreditStatus.get(task.id) !== task.creditStatus);
      // updatedAt is useful metadata but is not rendered on a task card. Do
      // not rebuild the gallery merely because the server touched a timestamp
      // during background polling.
      const stateChanged = listSignature(state.tasks, taskSignatureFields) !== listSignature(tasks, taskSignatureFields);
      const cardsChanged = listSignature(state.tasks, taskCardSignatureFields) !== listSignature(tasks, taskCardSignatureFields);
      if (stateChanged) state.tasks = tasks;
      mergeTasksIntoLoadedHistory(tasks);
      if (cardsChanged && $('#previewDialog')?.open && state.previewFileId) {
        const previewFile = fileById(state.previewFileId);
        if (previewFile) renderPreviewMeta(previewFile);
      }
      if (refundedTask) await loadCredits();
      if (!accountScope.isCurrent(requestAccount)) return state.tasks;
      const assetTasks = projectOnly ? hydratedTasks : tasks;
      const taskAssetIds = [...new Set(assetTasks
        .filter(task => task?.status === 'completed')
        .map(task => String(task?.assetId || ''))
        .filter(Boolean))];
      const candidateAssetIds = taskAssetIds.filter(assetId => {
        const file = fileById(assetId);
        return file?.localStatus !== 'missing'
          && (!file || file.localStatus !== 'saved' || !String(file.url || '').startsWith('gugu-media://'));
      });
      let assetsChanged = false;
      if (candidateAssetIds.length && window.guguDesktop?.media?.listLocalByCloudIds) {
        const localAssets = [];
        for (let index = 0; index < candidateAssetIds.length; index += 500) {
          localAssets.push(...(await window.guguDesktop.media.listLocalByCloudIds(candidateAssetIds.slice(index, index + 500)))
            .map(desktopLocalClientAsset)
            .filter(Boolean));
        }
        if (!accountScope.isCurrent(requestAccount)) return state.tasks;
        mediaController.mergeLocalAssets(localAssets);
        assetsChanged = localAssets.length > 0;
      }
      const unresolvedAssetIds = candidateAssetIds.filter(assetId => {
        const file = fileById(assetId);
        if (file?.localStatus === 'missing') return false;
        return !file || file.localStatus !== 'saved' || !String(file.url || '').startsWith('gugu-media://');
      });
      if (unresolvedAssetIds.length && window.guguDesktop?.sync && desktopSyncInfo.deviceId && desktopSyncInfo.workspaceId) {
        // A cloud metadata row is not proof that the desktop has the file.
        // Re-request unresolved completed outputs so the hydration queue also
        // starts when a stale or remote-only row is already in state.files.
        void syncDesktopDeliveries({ assetIds:unresolvedAssetIds }).catch(error => console.warn('[tasks] failed to re-request missing local assets', error));
      }
      if (state.route === 'drama') {
        if (stateChanged || assetsChanged) dramaController?.refreshTasks?.();
      } else if (['agent', 'project'].includes(state.route)) {
        if (stateChanged || assetsChanged) agentController?.refreshTasks?.();
      } else if ((cardsChanged || assetsChanged) && state.initialSyncReady) {
        scheduleRouteContentRender(state.route, false);
      }
      videoUpscale.resumePendingUploads(state.tasks);
      if (state.user && (!document.hidden || window.guguDesktop)) scheduleTaskPoll();
      return state.tasks;
    } catch (error) {
      if (!accountScope.isCurrent(requestAccount)) return state.tasks;
      if (error.status === 401) return location.reload();
      if (!background) toast(error.message);
      return state.tasks;
    }
  })();
  tasksRequest = request;
  try { return await request; }
  finally { if (tasksRequest === request) tasksRequest = null; }
}
function localFileAction(file, label='打开文件所在文件夹') {
  return `<button class="task-action show-in-folder" type="button" data-asset-id="${esc(file.id)}" data-tooltip="${esc(label)}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2 2h9v10H3z"/><path d="m12 13 3 3m0-3v3h-3"/></svg></button>`;
}
function configureLocalFileAction(link, file) {
  if (!link || !file) return;
  link.onclick = null;
  link.href = '#';
  link.removeAttribute('download');
  link.title = '在文件夹中显示';
  link.setAttribute('aria-label', '在文件夹中显示');
  const icon = link.querySelector('svg');
  if (icon) icon.innerHTML = '<path d="M3 7h7l2 2h9v10H3z"/><path d="m12 13 3 3m0-3v3h-3"/>';
  const labelNode = [...link.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  if (labelNode) labelNode.textContent = '在文件夹中显示';
  link.onclick = event => { event.preventDefault(); void showDesktopAssetInFolder(file, link); };
}
// Cards are sized before their media loads, and keep that size when the
// cover is released offscreen; otherwise the masonry columns reshuffle on scroll.
function cardMediaAttributes(task, asset) {
  const ratio = mediaRatio(asset.id, [asset.width, asset.height], task.aspectRatio, task.size, task.midjourneyOptions?.aspectRatio);
  return ` data-media-key="${esc(asset.id)}"${ratio ? ` style="--media-ratio:${ratio}"` : ''}`;
}
function rememberCardMediaRatio(media, width, height) {
  const holder = media?.closest?.('.card-media[data-media-key]');
  if (!holder || !rememberMediaRatio(holder.dataset.mediaKey, width, height)) return;
  holder.style.setProperty('--media-ratio', String(width / height));
}
document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-album-cover]')) event.target.remove();
}, true);
function trackTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–:––';
  const total = Math.floor(seconds);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2,'0');
}
function trackArtwork(task) {
  const cover = task.musicCoverUrl;
  const image = cover ? `<img data-album-cover src="${esc(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
  return `<div class="album-art" aria-hidden="true" data-version="${task.musicVersion === 2 ? 2 : 1}">
    <div class="album-record"><span>${image}</span></div>
    <div class="album-sleeve">${modelIcon(task.modelId)}${image}</div>
  </div>`;
}
function bindTrackPlayer(card, audio) {
  const button = card.querySelector('[data-track-play]');
  const seek = card.querySelector('[data-track-seek]');
  const elapsed = card.querySelector('[data-elapsed]');
  const duration = card.querySelector('[data-duration]');
  const title = audio.getAttribute('aria-label');
  function sync() {
    const length = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(audio.dataset.seconds);
    const current = audio.currentTime || 0;
    const progress = length > 0 ? Math.min(100, current / length * 100) : 0;
    elapsed.textContent = trackTime(current);
    duration.textContent = trackTime(length || NaN);
    seek.disabled = !length;
    seek.max = length || 1;
    seek.value = current;
    seek.style.setProperty('--played', progress+'%');
    seek.setAttribute('aria-valuetext', elapsed.textContent + ' / ' + duration.textContent);
  }
  function playing(active) {
    card.classList.toggle('is-playing',active);
    button.setAttribute('aria-label',(active ? '暂停' : '播放') + title);
  }
  button.onclick = async () => {
    if (!audio.paused) return audio.pause();
    try { await audio.play(); }
    catch (error) {
      if (error.name !== 'AbortError') toast('音乐无法播放，请检查本地文件');
    }
  };
  audio.addEventListener('play', () => {
    $$('#generationGrid audio').forEach(other => { if (other !== audio && !other.paused) other.pause(); });
    card.ownerDocument?.querySelector('#musicReference audio')?.pause();
    playing(true);
  });
  for (const event of ['pause','ended','error']) audio.addEventListener(event, () => playing(false));
  for (const event of ['timeupdate','loadedmetadata','durationchange','seeked']) audio.addEventListener(event,sync);
  seek.oninput = () => {
    const time = Number(seek.value);
    if (!audio.readyState && !audio.currentSrc) audio.preload = 'metadata';
    audio.currentTime = time;
    sync();
  };
  sync();
}
function taskCard(task) {
  const asset = fileById(task.assetId);
  const localSyncing = taskLocalSyncing(task, asset);
  const localReady = Boolean(asset && asset.localStatus === 'saved' && !localSyncing);
  const displayStatus = taskDisplayStatus(task, asset);
  const progressMarkup = task.localPreparation || task.awaitingReferences || (task.musicMode && ['queued','running'].includes(task.status)) ? generationPreparationMarkup(task, videoUpscale.preparationProgress(task)) : localSyncing ? desktopSyncMarkup(task) : videoProgressMarkup(task);
  const failure = task.status === 'failed' ? taskFailure(task) : null;
  const musicTitle = task.musicMode && (task.title || task.prompt?.split('\n')[0] || '原创音乐');
  const player = localReady && task.musicMode ? `
    <div class="track-info">
      <div><b title="${esc(musicTitle)}">${esc(musicTitle)}</b>
        <small>${modelIcon(task.modelId)}${esc(generationModelName(task))}${task.musicVersion ? ' · 版本 ' + esc(task.musicVersion) : ''}${task.musicPartial?' · 续写片段':''}</small>
      </div>
      <button type="button" data-track-play aria-label="播放${esc(musicTitle)}"></button>
    </div>
    <div class="track-timeline">
      <time data-elapsed>0:00</time>
      <input type="range" min="0" step="0.1" value="0" data-track-seek aria-label="播放进度">
      <time data-duration>${trackTime(task.duration || asset.duration)}</time>
    </div>
    <audio preload="none" data-seconds="${Number(task.duration || asset.duration) || 0}" aria-label="${esc(musicTitle)}" src="${esc(asset.url)}"></audio>` : '';
  const media = player
    ? trackArtwork(task)
    : localReady
    ? (task.type === 'image' ? `<div class="card-media"${cardMediaAttributes(task, asset)}>${assetImageMarkup(asset, asset.name)}</div>` : `<div class="card-media video"${cardMediaAttributes(task, asset)}>${videoPreviewMarkup(asset)}</div>`)
    : cloudCopyGone(asset)
      ? `<div class="card-failure"><svg viewBox="0 0 24 24"><path d="M12 8v5M12 17h.01"/><path d="M10.3 3.7 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/></svg><b>${asset.remoteStatus === 'expired' ? '文件已过保存期限' : '文件保存在其他电脑上'}</b><p>${asset.remoteStatus === 'expired' ? '这个作品没有保存到本地，已无法下载' : '请在保存过它的电脑上查看'}</p></div>`
    : task.status === 'failed'
      ? `<div class="card-failure"><svg viewBox="0 0 24 24"><path d="M12 8v5M12 17h.01"/><path d="M10.3 3.7 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/></svg><b>${esc(failure?.message || '生成失败')}</b><p>${esc(failure?.suggestion || '请调整内容后重试')}</p></div>`
      : `<div class="card-placeholder ${displayStatus}"${progressMarkup ? '' : ' aria-hidden="true"'}><div class="skeleton-frame"><i></i><i></i><i></i></div>${progressMarkup}</div>`;
  const imageActions = task.type === 'image'
    ? `<button class="task-action" type="button" data-action="reference" data-task-id="${task.id}" data-tooltip="用作参考图" aria-label="用作参考图"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="m4 16 5-5 4 4 2-2 5 4"/><path d="M18 3v5M15.5 5.5h5"/></svg></button>
      <button class="task-action" type="button" data-action="video-reference" data-task-id="${task.id}" data-tooltip="生成视频" aria-label="生成视频"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="14" height="14" rx="2"/><path d="m17 10 4-2v8l-4-2"/><path d="m8 9 4 3-4 3z"/></svg></button>`
    : '';
  const copyIcon = task.type === 'image'
    ? '<path d="M8 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/><path d="m9 15 2-2 2 2 2-2 2 2"/>'
    : '<path d="M8 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/><path d="m10 12 4 2-4 2z"/>';
  const copyLabel = task.type === 'image' ? '复制图片' : '复制视频';
  const upscaleAction = videoUpscale.canUpscale(task)
    ? `<button class="task-action" type="button" data-action="upscale" data-task-id="${task.id}" data-tooltip="高清放大" aria-label="高清放大"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="m10 9 5 3-5 3z"/></svg></button>`
    : '';
  const image4kLabel = canUpscaleTo4k(task) ? (image4kResultOf(state.tasks, task.id)?.status === 'completed' ? '查看 4K 图片' : image4kText()) : '';
  const image4kAction = image4kLabel ? `<button class="task-action" type="button" data-action="image-4k" data-task-id="${task.id}" data-tooltip="${image4kLabel}" aria-label="${image4kLabel}">${image4kIcon}</button>` : '';
  const maskedEditAction = task.type === 'image' && maskedEditModels().length ? `<button class="task-action" type="button" data-action="masked-edit" data-task-id="${task.id}" data-tooltip="${MASKED_EDIT_LABEL}" aria-label="${MASKED_EDIT_LABEL}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 10 3 3"/><path d="M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.708 1.792A1 1 0 0 0 3 21z"/><path d="M9.969 17.031 21.378 5.624a1 1 0 0 0-3.002-3.002L6.967 14.031"/></svg></button>` : '';
  const regenerateAction = isVideoUpscaleTask(task) || isImage4kTask(task) || isMidjourneyActionTask(task) ? '' : `<button class="task-action" type="button" data-action="regenerate" data-task-id="${task.id}" data-tooltip="再次生成" aria-label="再次生成"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>`;
  const completedActions = localReady
    ? `<div class="card-workflow-actions" aria-label="作品操作">
        ${player ? `<button class="task-action music-remix" type="button" data-action="cover" data-task-id="${task.id}">翻唱</button>
        <button class="task-action music-remix" type="button" data-action="extend" data-task-id="${task.id}">续写</button>` : ''}
        ${image4kAction}
        ${maskedEditAction}
        ${imageActions}
        ${upscaleAction}
        ${regenerateAction}
        ${player ? '' : `<button class="task-action" type="button" data-action="copy" data-task-id="${task.id}" data-tooltip="${copyLabel}" aria-label="${copyLabel}"><svg viewBox="0 0 24 24" aria-hidden="true">${copyIcon}</svg></button>`}
        ${localFileAction(asset)}
        <button class="task-action danger-action" type="button" data-action="delete" data-task-id="${task.id}" data-tooltip="删除" aria-label="删除"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg></button>
      </div>`
    : '';
  const failedActions = task.status === 'failed' ? `<div class="card-failure-actions" aria-label="失败作品操作"><button class="failure-retry task-action" type="button" data-action="retry" data-task-id="${task.id}" title="重试"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg><span>重试</span></button><button class="failure-delete task-action" type="button" data-action="delete" data-task-id="${task.id}" title="删除失败作品" aria-label="删除失败作品"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg><span>删除</span></button></div>` : '';
  const openButton = localReady || task.status === 'failed' ? `<button class="media-open open-task" type="button" data-task-id="${task.id}" aria-label="查看${task.musicMode ? '音乐' : task.type === 'image' ? '图片' : '视频'}详情"></button>` : '';
  return `<article class="task-card ${displayStatus}${player?' has-track':''}${localSyncing ? ' local-syncing' : ''}" data-record-id="${task.id}"><div class="card-visual">${media}${localReady && isImage4kTask(task) ? '<span class="card-4k-badge">4K</span>' : ''}${openButton}${completedActions}${failedActions}</div>${player}</article>`;
}
function elementFromHtml(html) { const template = document.createElement('template'); template.innerHTML = html.trim(); return template.content.firstElementChild; }
let generationLayoutFrame = 0;
let generationLayoutObserver = null;
function scheduleGenerationLayout() {
  if (generationLayoutFrame || !$('#generationGrid')) return;
  generationLayoutFrame = requestAnimationFrame(layoutGenerationMasonry);
}
function layoutGenerationMasonry() {
  generationLayoutFrame = 0;
  const grid = $('#generationGrid');
  if (!grid || !['image','video','music'].includes(state.route)) return;
  const cards = [...grid.children].filter(node => node.classList.contains('task-card'));
  if (!cards.length || !grid.clientWidth) {
    grid.classList.remove('masonry-ready');
    grid.style.removeProperty('height');
    generationLayoutObserver?.disconnect();
    return;
  }
  const computed = getComputedStyle(grid);
  const columns = Math.max(1, Number.parseInt(computed.getPropertyValue('--generation-columns'), 10) || 1);
  const paddingLeft = Number.parseFloat(computed.paddingLeft) || 0;
  const paddingRight = Number.parseFloat(computed.paddingRight) || 0;
  const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
  const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0;
  const gap = Number.parseFloat(computed.columnGap) || Number.parseFloat(computed.gap) || 0;
  const contentWidth = grid.clientWidth - paddingLeft - paddingRight;
  const cardWidth = (contentWidth - gap * (columns - 1)) / columns;
  if (cardWidth <= 0) return;

  grid.classList.add('masonry-ready');
  const columnHeights = Array.from({ length: columns }, () => 0);
  cards.forEach((card, index) => {
    const column = index < columns ? index : columnHeights.indexOf(Math.min(...columnHeights));
    card.style.width = `${cardWidth}px`;
    card.style.left = `${paddingLeft + column * (cardWidth + gap)}px`;
    card.style.top = `${paddingTop + columnHeights[column]}px`;
    columnHeights[column] += card.offsetHeight + gap;
  });
  const contentHeight = Math.max(...columnHeights, 0) - (cards.length ? gap : 0);
  grid.style.height = `${Math.max(0, paddingTop + contentHeight + paddingBottom)}px`;

  if ('ResizeObserver' in window) {
    generationLayoutObserver ||= new ResizeObserver(() => scheduleGenerationLayout());
    generationLayoutObserver.disconnect();
    cards.forEach(card => generationLayoutObserver.observe(card));
  }
}
function reconcileCards(container, records, { card, signature, bind, empty, preserve = () => false }) {
  const preserved = [...container.children].filter(preserve);
  const existing = new Map([...container.children].filter(node => node.dataset.recordId).map(node => [node.dataset.recordId, node]));
  if (!records.length) {
    if (preserved.length) {
      [...container.children].forEach(node => { if (!preserve(node)) node.remove(); });
      delete container.dataset.emptySignature;
      return;
    }
    const emptySignature = empty;
    const isPlaceholder = node => node?.classList.contains('empty-state') || node?.classList.contains('loading-skeleton');
    if (container.dataset.emptySignature !== emptySignature || container.children.length !== 1 || !isPlaceholder(container.firstElementChild)) container.innerHTML = empty;
    container.classList.remove('masonry-ready');
    container.style.removeProperty('height');
    generationLayoutObserver?.disconnect();
    container.dataset.emptySignature = emptySignature;
    return;
  }
  delete container.dataset.emptySignature;
  const desired = records.map(record => {
    const value = signature(record);
    const current = existing.get(record.id);
    if (current?.dataset.renderSignature === value) return current;
    const node = elementFromHtml(card(record));
    node.dataset.renderSignature = value;
    bind(node);
    return node;
  });
  const desiredNodes = new Set([...desired, ...preserved]);
  [...container.children].forEach(node => { if (!desiredNodes.has(node)) node.remove(); });
  desired.forEach((node, index) => { const position=index+preserved.length; if (container.children[position] !== node) container.insertBefore(node, container.children[position] || null); });
}
function draftGroupCard(group) {
  const id = esc(group.draftGroupId), count = group.draftMembers.length;
  const cells = group.draftMembers.slice(0, 9).map(task => {
    const asset = fileById(task.assetId);
    return `<span>${asset?.localStatus === 'saved' && !taskLocalSyncing(task, asset) ? assetImageMarkup(asset, '') : ''}</span>`;
  }).join('');
  return `<article class="task-card draft-group-card" data-record-id="${esc(group.id)}"><div class="card-visual"><div class="draft-mosaic">${cells}</div><span class="draft-group-badge">草稿 ${count} 张</span><button class="media-open open-drafts" type="button" data-group-id="${id}" aria-label="查看这组草稿，共 ${count} 张"></button><div class="card-workflow-actions" aria-label="草稿操作"><button class="task-action" type="button" data-action="regenerate" data-task-id="${esc(group.draftMembers[0].id)}" data-tooltip="再次生成" aria-label="再次生成"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button><button class="task-action danger-action delete-drafts" type="button" data-group-id="${id}" data-tooltip="删除整组" aria-label="删除整组草稿"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg></button></div></div></article>`;
}
const recordCard = record => (isDraftGroup(record) ? draftGroupCard(record) : taskCard(record));
function bindDraftGroupActions(node) {
  node.querySelector('.open-drafts')?.addEventListener('click', event => { void openDraftGroup(event.currentTarget.dataset.groupId); });
  node.querySelector('.delete-drafts')?.addEventListener('click', event => { event.stopPropagation(); void deleteDraftGroup(event.currentTarget.dataset.groupId); });
}
// Every picture of the group that is loaded, from the works and the history.
function knownDrafts(groupId) {
  const tasks = new Map([...(state.generationHistory.image?.items || []), ...state.tasks].map(task => [task.id, task]));
  return draftsOf([...tasks.values()], groupId);
}
// Lists come in pages, so a group can arrive in part.
async function loadDraftGroup(groupId) {
  const known = knownDrafts(groupId);
  let ids = known.find(task => task.draftIds)?.draftIds;
  if (ids?.every(id => known.some(task => task.id === id))) return;
  const read = list => api(`/api/generations?ids=${encodeURIComponent(list.join(','))}`);
  ids ||= (await read([groupId]))[0]?.draftIds || [];
  const missing = ids.filter(id => !known.some(task => task.id === id));
  if (!missing.length) return;
  const tasks = await read(missing);
  state.tasks = [...state.tasks, ...tasks.filter(task => !state.tasks.some(item => item.id === task.id))];
  const assetIds = tasks.map(task => task.assetId).filter(id => id && !fileById(id));
  if (assetIds.length) await loadFilesByIds(assetIds);
}
function renderDraftGroup() {
  if (!openDraftGroupId) return;
  const tasks = knownDrafts(openDraftGroupId).filter(task => task.status === 'completed' && fileById(task.assetId)?.localStatus !== 'missing');
  if (!tasks.length) return closeDraftGroup();
  $('#draftGroupCount').textContent = `共 ${tasks.length} 张，点开满意的一张，可以用作参考图继续创作`;
  reconcileCards($('#draftGroupGrid'), tasks, { card:taskCard, signature:taskRenderSignature, bind:bindTaskCard, empty:'' });
}
function closeDraftGroup() { if ($('#draftGroupDialog').open) $('#draftGroupDialog').close(); }
async function openDraftGroup(groupId) {
  openDraftGroupId = groupId;
  renderDraftGroup();
  if (!openDraftGroupId) return;
  if (!$('#draftGroupDialog').open) $('#draftGroupDialog').showModal();
  try { await loadDraftGroup(groupId); }
  catch (error) { toast(error.message); }
  if (openDraftGroupId === groupId) renderDraftGroup();
}
async function deleteDraftGroup(groupId) {
  try { await loadDraftGroup(groupId); } catch (error) { toast(error.message); return; }
  const tasks = knownDrafts(groupId);
  if (tasks.some(task => ['queued', 'running'].includes(task.status) || taskLocalSyncing(task))) { toast('草稿还在生成或保存，完成后才能删除'); return; }
  const failed = tasks.every(task => task.status === 'failed');
  if (!await confirmGenerationDeletion({ status:failed ? 'failed' : 'completed' }, { title:failed ? '确认删除作品' : `确认删除这组草稿（${tasks.filter(task => task.status === 'completed').length} 张）` })) return;
  const deleted = new Set(), assetIds = [], waiting = [...tasks];
  let problem = null;
  await Promise.all(Array.from({ length:4 }, async () => {
    while (waiting.length && !problem) {
      const task = waiting.shift();
      try {
        const result = await api(`/api/generations/${task.id}`, { method:'DELETE', body:'{}' });
        deleted.add(task.id);
        if (result.deletedAssetId || task.assetId) assetIds.push(result.deletedAssetId || task.assetId);
      } catch (error) { problem ||= error; }
    }
  }));
  try {
    if (assetIds.length) await removeDesktopCloudAssets(assetIds);
    state.tasks = state.tasks.filter(task => !deleted.has(task.id));
    for (const entry of Object.values(state.generationHistory)) entry.items = entry.items.filter(item => !deleted.has(item.id));
    deleted.forEach(id => { clearTransientFailureTimer(id); transientFailureDeadlines.delete(id); });
    renderTasks();
    await Promise.all([loadTasks(), loadFiles()]);
  } catch (error) { problem ||= error; }
  toast(problem ? problem.message : failed ? '失败记录已删除' : '这组草稿已删除');
}
function bindTaskCard(card) {
  bindDraftGroupActions(card);
  const audio = card.querySelector('audio[data-seconds]');
  if (audio) bindTrackPlayer(card,audio);
  card.querySelector('.retry-local-download')?.addEventListener('click', event => {
    event.stopPropagation();
    mediaController.retryDownload(event.currentTarget.dataset.assetId);
  });
  card.querySelector('.open-task')?.addEventListener('click', event => openGenerationDetail(event.currentTarget.dataset.taskId));
  card.querySelectorAll('.task-action[data-action]').forEach(button => button.addEventListener('click', event => { event.stopPropagation(); void handleTaskAction(button.dataset.action, button.dataset.taskId, button); }));
  card.querySelector('.show-in-folder')?.addEventListener('click', async event => {
    event.stopPropagation();
    await showDesktopAssetInFolder(fileById(event.currentTarget.dataset.assetId), event.currentTarget);
  });
}
function taskRenderSignature(task) {
  if (isDraftGroup(task)) return `drafts:${task.draftMembers.map(taskRenderSignature).join('||')}`;
  const asset = fileById(task.assetId);
  return `${recordSignature(task, taskCardSignatureFields)}|asset:${asset ? recordSignature(asset, fileCardSignatureFields) : ''}|delivery:${JSON.stringify(mediaController.downloadState(task.assetId))}`;
}
function syncGenerationTab() {
  const history = state.generationTab === 'history';
  if (history && state.route === 'music') $$('#generationGrid audio').forEach(player => player.pause());
  const worksPanel = $('#generationWorksPanel');
  const historyPanel = $('#generationHistoryPanel');
  toggleClass(worksPanel, 'hidden', history);
  toggleClass(historyPanel, 'hidden', !history);
  if (worksPanel) worksPanel.hidden = history;
  if (historyPanel) historyPanel.hidden = !history;
  $$('.generation-tab').forEach(button => {
    const active = button.dataset.generationView === state.generationTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  if (!history) scheduleGenerationLayout();
}
window.addEventListener('resize', scheduleGenerationLayout, { passive:true });
['load', 'loadedmetadata'].forEach(type => $('#generationGrid')?.addEventListener(type, event => {
  const media = event.target;
  // Released previews fall back to a 1px placeholder; never record that.
  if (media.dataset?.releasedSrc || String(media.currentSrc || '').startsWith('data:')) return;
  rememberCardMediaRatio(media, media.naturalWidth || media.videoWidth, media.naturalHeight || media.videoHeight);
}, true));
function taskRecency(task) { return String(task?.finishedAt || task?.updatedAt || task?.createdAt || ''); }
function compareTasksByRecency(left, right) {
  const timeOrder = taskRecency(right).localeCompare(taskRecency(left));
  return timeOrder || String(right.id || '').localeCompare(String(left.id || ''));
}
function fileRecency(file) {
  const generation = taskForAsset(file);
  return taskRecency(generation) || String(file?.createdAt || file?.updatedAt || '');
}
function compareFilesByRecency(left, right) {
  const leftTime = Date.parse(fileRecency(left));
  const rightTime = Date.parse(fileRecency(right));
  if (Number.isFinite(leftTime) || Number.isFinite(rightTime)) {
    const timeOrder = (Number.isFinite(rightTime) ? rightTime : -Infinity) - (Number.isFinite(leftTime) ? leftTime : -Infinity);
    if (timeOrder) return timeOrder;
  }
  return String(right?.id || '').localeCompare(String(left?.id || ''));
}
function sortFilesByRecency(files) { return [...files].sort(compareFilesByRecency); }
function historyTaskThumbnail(task) {
  const asset = fileById(task.assetId);
  if (asset?.localStatus === 'missing') return '<span class="history-missing-mark">文件已移除</span>';
  const localReady = Boolean(asset && asset.localStatus === 'saved' && !taskLocalSyncing(task, asset));
  if (localReady && task.musicMode) return task.musicCoverUrl
    ? `<span class="album-thumb">${modelIcon(task.modelId)}<img data-album-cover src="${esc(task.musicCoverUrl)}" loading="lazy" alt="" referrerpolicy="no-referrer"></span>`
    : modelIcon(task.modelId);
  if (localReady) return task.type === 'image' ? assetImageMarkup(asset, assetDisplayName(asset)) : videoPreviewMarkup(asset, 'history-video-placeholder');
  if (task.status === 'failed') return '<span class="history-failure-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8v5M12 17h.01"/><path d="M10.3 3.7 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7 3 2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/></svg></span>';
  return '<span class="history-loading-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
}
function historyTaskSummary(task) {
  if (task.musicMode && task.title) return task.title;
  const prompt = String(task.prompt || '').replace(/\s+/g, ' ').trim();
  return prompt ? prompt.slice(0, 90) + (prompt.length > 90 ? '…' : '') : `未命名${task.type === 'image' ? '图像' : '视频'}`;
}
function historyTaskMeta(task) {
  if (task.musicMode) return `${task.musicPartial?'续写片段':task.musicAction==='extend'?'续写':task.musicAction==='cover'?'翻唱':'音乐'} · ${generationModelName(task)} · ${task.instrumental ? '纯音乐' : '歌曲'}`;
  const type = task.type === 'image' ? '图像' : '视频';
  const parameter = task.type === 'image' ? task.size || '—' : isVideoUpscaleTask(task) ? videoUpscale.resolutionText(task) : `${task.aspectRatio || '—'} · ${task.duration || '—'} 秒`;
  return `${type} · ${generationModelName(task)} · ${parameter}`;
}
function historyTaskCredit(task) {
  if (task.creditStatus === 'included') return '';
  if (task.trialUse) return task.creditStatus === 'refunded' ? '免费体验 · 次数已退回' : '免费体验';
  const cost = Number(task.creditCost);
  if (!Number.isFinite(cost)) return '';
  if (task.creditStatus === 'refunded') return `${cost} 积分 · 已退回`;
  if (task.creditStatus === 'refund_failed') return `${cost} 积分 · 退款异常`;
  return `${cost} 积分`;
}
function historyTaskRow(task) {
  if (isDraftGroup(task)) {
    const lead = task.draftMembers.find(item => fileById(item.assetId)?.localStatus === 'saved') || task.draftMembers[0], id = esc(task.draftGroupId), summary = historyTaskSummary(task);
    const credit = historyTaskCredit(knownDrafts(task.draftGroupId)[0] || lead);
    return `<article class="generation-history-row" data-record-id="${esc(task.id)}"><button class="history-open open-drafts" type="button" data-group-id="${id}" aria-label="查看这组草稿：${esc(summary)}"><span class="history-thumb completed">${historyTaskThumbnail(lead)}</span><span class="history-copy"><b title="${esc(summary)}">${esc(summary)}</b><small>${esc(historyTaskMeta(task))} · 草稿 ${task.midjourneyOutputCount} 张</small></span><span class="history-status completed"><i aria-hidden="true"></i>${esc(statusText('completed'))}</span><time datetime="${esc(taskRecency(task))}">${esc(fullDateText(taskRecency(task)))}</time><em class="history-credit${credit ? '' : ' is-empty'}"${credit ? '' : ' aria-hidden="true"'}>${esc(credit)}</em></button><span class="history-actions"><button class="history-action" type="button" data-action="continue" data-task-id="${esc(lead.id)}">再创作</button><button class="history-action history-delete delete-drafts" type="button" data-group-id="${id}">删除</button></span></article>`;
  }
  const status = taskDisplayStatus(task);
  const summary = historyTaskSummary(task);
  const credit = historyTaskCredit(task);
  const canContinue = ['completed', 'failed'].includes(task.status);
  const action = task.status === 'failed' ? `<button class="history-action" type="button" data-action="retry" data-task-id="${esc(task.id)}">重试</button>` : canContinue ? `<button class="history-action" type="button" data-action="continue" data-task-id="${esc(task.id)}">再创作</button>` : '';
  const remix = task.musicMode && task.status === 'completed' && fileById(task.assetId)?.localStatus === 'saved'
    ? `<button class="history-action" type="button" data-action="cover" data-task-id="${esc(task.id)}">翻唱</button><button class="history-action" type="button" data-action="extend" data-task-id="${esc(task.id)}">续写</button>` : '';
  const deletable = !taskLocalSyncing(task) && !['queued', 'running'].includes(task.status);
  const creditMarkup = `<em class="history-credit${credit ? '' : ' is-empty'}"${credit ? '' : ' aria-hidden="true"'}>${esc(credit)}</em>`;
  return `<article class="generation-history-row${remix?' music-history-row':''}" data-record-id="${esc(task.id)}"><button class="history-open" type="button" data-task-id="${esc(task.id)}" aria-label="查看${esc(summary)}"><span class="history-thumb ${status}">${historyTaskThumbnail(task)}</span><span class="history-copy"><b title="${esc(summary)}">${esc(summary)}</b><small>${esc(historyTaskMeta(task))}</small></span><span class="history-status ${status}"><i aria-hidden="true"></i>${esc(statusText(status))}</span><time datetime="${esc(taskRecency(task))}">${esc(fullDateText(taskRecency(task)))}</time>${creditMarkup}</button><span class="history-actions">${remix}${action}${deletable ? `<button class="history-action history-delete" type="button" data-action="delete" data-task-id="${esc(task.id)}">删除</button>` : ''}</span></article>`;
}
function bindHistoryRow(row) {
  bindDraftGroupActions(row);
  row.querySelector('.history-open:not(.open-drafts)')?.addEventListener('click', event => openGenerationDetail(event.currentTarget.dataset.taskId));
  row.querySelectorAll('.history-action[data-action]').forEach(button => button.addEventListener('click', event => { event.stopPropagation(); void handleTaskAction(button.dataset.action, button.dataset.taskId, button); }));
}
function renderGenerationHistory() {
  if (!['image', 'video', 'music'].includes(state.route) || state.generationTab !== 'history') return;
  const entry = state.generationHistory[state.route];
  const container = $('#generationHistory');
  if (!container || !entry) return;
  const tasks = collapseDraftGroups([...entry.items].sort(compareTasksByRecency));
  const empty = entry.error
    ? emptyState('历史记录加载失败', entry.error, '<button class="secondary-button history-retry" type="button">重试</button>')
    : entry.loaded
      ? emptyState(`还没有${state.route === 'music' ? '音乐' : state.route === 'image' ? '图像' : '视频'}历史记录`, '完成一次生成后，作品会出现在这里。')
      : generationHistoryLoadingSkeleton();
  reconcileCards(container, tasks, { card:historyTaskRow, signature:taskRenderSignature, bind:bindHistoryRow, empty });
  container.querySelector('.history-retry')?.addEventListener('click', () => void loadGenerationHistory({ reset:true }), { once:true });
  const loadMore = $('#loadMoreGenerationHistory');
  if (loadMore) {
    loadMore.classList.toggle('hidden', !entry.hasMore || !entry.loaded);
    loadMore.disabled = entry.loading;
    loadMore.textContent = entry.loading ? '正在加载…' : entry.hasMore ? '加载更多历史记录' : '已加载全部历史记录';
  }
}
async function loadGenerationHistory({ reset=false, background=false } = {}) {
  if (!['image', 'video', 'music'].includes(state.route)) return;
  const kind = state.route;
  const entry = state.generationHistory[kind];
  const requestAccount = accountScope.snapshot();
  if (!entry || entry.loading || (!reset && entry.loaded && !entry.hasMore)) return;
  if (reset) {
    entry.items = [];
    entry.cursor = '';
    entry.hasMore = true;
    entry.loaded = false;
    entry.error = '';
  }
  entry.loading = true;
  renderGenerationHistory();
  try {
    const query = new URLSearchParams({ view:'history', type:kind, limit:'50' });
    if (entry.cursor) query.set('cursor', entry.cursor);
    if (entry.cursor) query.set('includeTotal', '0');
    const page = await apiPage(`/api/generations?${query}`);
    if (!accountScope.isCurrent(requestAccount) || state.generationHistory[kind] !== entry) return;
    const ids = new Set(entry.items.map(task => task.id));
    entry.items = [...entry.items, ...page.items.filter(task => !ids.has(task.id))];
    entry.cursor = page.nextCursor || '';
    entry.hasMore = Boolean(entry.cursor);
    entry.loaded = true;
    entry.error = '';
  } catch (error) {
    if (!accountScope.isCurrent(requestAccount) || state.generationHistory[kind] !== entry) return;
    entry.error = error.message || '请稍后重试';
    if (!background) toast(`历史记录加载失败：${error.message}`);
  } finally {
    if (accountScope.isCurrent(requestAccount) && state.generationHistory[kind] === entry) {
      entry.loading = false;
      renderGenerationHistory();
    }
  }
}
function setGenerationTab(tab) {
  const next = tab === 'history' ? 'history' : 'works';
  if (state.generationTab === next && document.querySelector('.generation-tab.active')) return;
  state.generationTab = next;
  syncGenerationTab();
  renderTasks();
  if (next === 'history') void loadGenerationHistory();
  else void loadTasks({background:true});
}
function renderTasks() {
  renderDraftGroup();
  if (!['image','video','music'].includes(state.route)) return;
  syncGenerationTab();
  if (state.generationTab === 'history') {
    renderGenerationHistory();
    return;
  }
  const renderState = { route:state.route, tab:state.generationTab, ready:state.initialSyncReady, tasks:state.tasks, preparations:state.generationPreparations, files:state.files };
  if (lastTaskRender.route === renderState.route
    && lastTaskRender.tab === renderState.tab
    && lastTaskRender.ready === renderState.ready
    && lastTaskRender.tasks === renderState.tasks
    && lastTaskRender.preparations === renderState.preparations
    && lastTaskRender.files === renderState.files) return;
  // Keep completed tasks with an asset ID visible until their local delivery
  // is resolved. Hiding them here made the generation page show only the
  // failed sibling versions while the drama page showed a spinner forever.
  let tasks = [...state.generationPreparations, ...state.tasks].filter(task => (task.musicMode ? 'music' : task.type) === state.route
    && fileById(task.assetId)?.localStatus !== 'missing'
    && (task.status !== 'completed' || Boolean(task.assetId))
    && (task.status !== 'failed' || transientFailureVisible(task)));
  tasks.sort(compareTasksByRecency);
  const hasInitialData = state.initialSyncReady || state.tasks.length > 0 || state.generationPreparations.length > 0;
  const empty = hasInitialData
    ? state.route === 'music' ? emptyState('还没有音乐作品', '写下音乐描述或歌词，生成后就能在这里试听。')
    : emptyState(`还没有${state.route === 'image' ? '图像' : '视频'}作品`, state.route === 'image' ? '写下想法或添加参考图，生成第一张图像。' : '用文字、图片或首尾帧，生成第一段视频。')
    : generationLoadingSkeleton();
  tasks = collapseDraftGroups(tasks);
  reconcileCards($('#generationGrid'), hasInitialData ? tasks : [], { card:recordCard, signature:taskRenderSignature, bind:bindTaskCard, empty });
  scheduleGenerationLayout();
  lastTaskRender = renderState;
}
$$('.generation-tab').forEach(button => {
  button.onclick = () => setGenerationTab(button.dataset.generationView);
  button.onkeydown = event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setGenerationTab(button.dataset.generationView === 'works' ? 'history' : 'works'); document.querySelector('.generation-tab.active')?.focus(); } };
});
$('#loadMoreGenerationHistory')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await loadGenerationHistory(); } finally { button.disabled = false; }
});

function detailRow(label, value, id='') { return `<div><dt>${esc(label)}</dt><dd${id ? ` id="${id}"` : ''}>${esc(value)}</dd></div>`; }
const imageQualityLabels = Object.freeze({ low:'低', medium:'中', high:'高' });
function generationModelName(task) {
  if (task?.musicMode) return musicModels.find(model => model.id === task.modelId)?.label || 'Suno';
  const modelId = String(task?.videoModelId || task?.modelId || task?.model || '').trim();
  if (!modelId) return '—';
  if (modelId === 'gpt-image-2') return 'GPT-Image-2';
  if (modelId === 'gpt-image-2.5') return 'GPT Image 2.5';
  if (modelId === 'gpt-image-2.6') return 'GPT Image 2.6';
  if (modelId === 'seedream-5.0') return 'Seedream 5.0';
  if (modelId === 'seedream-5.5') return 'Seedream 5.5';
  if (modelId === 'nano-banana-2.1') return 'Nano Banana 2.1';
  if (modelId === 'nano-banana-3') return 'Nano Banana 3';
  if (isMidjourneyModel(modelId)) return midjourneyModel(modelId).label;
  if (modelId === 'video-upscale') return '高清放大';
  if (modelId === IMAGE_4K_MODEL_ID) return IMAGE_4K_LABEL;
  const configuredModels = Array.isArray(state.config?.videoCapabilities?.models) ? state.config.videoCapabilities.models : [];
  const model = [...configuredModels, ...fallbackVideoModels].find(item => item.id === modelId);
  if (model?.label) return model.label;
  const legacyLabels = { 'grok-15':'Minimax H3', 'legacy-grok-video-1.5':'Grok 1.5' };
  return legacyLabels[modelId] || modelId;
}
function generationModeName(task) {
  const value = String(task?.generationType || '').toUpperCase();
  if (value === 'TEXT') return '文生视频';
  if (value === 'REFERENCE') return '参考素材';
  if (value === 'FIRST&LAST') return '首尾帧';
  return task?.type === 'video' ? (task?.referenceAssetIds?.length ? '参考素材' : '文生视频') : '—';
}
function generationReferenceText(task) {
  const ids = Array.isArray(task?.referenceAssetIds) ? task.referenceAssetIds.map(String).filter(Boolean) : [];
  if (!ids.length) return '无';
  const names = ids.map(id => fileById(id)).filter(Boolean).map(file => assetDisplayName(file));
  if (!names.length) return `${ids.length} 个素材`;
  const shown = names.slice(0, 3).join('、');
  return names.length > 3 ? `${shown} 等 ${ids.length} 个素材` : shown;
}
function generationParameterRows(task) {
  if (!task) return '';
  const rows = [detailRow('使用模型', generationModelName(task))];
  if (task.musicMode) {
    if (task.title) rows.push(detailRow('曲名', task.title));
    if (task.musicAction) rows.push(detailRow('创作方式', task.musicAction === 'cover' ? '翻唱' : '续写'));
    if (task.musicPartial) rows.push(detailRow('作品内容', '仅续写片段，原曲未能合并'));
    if (task.continueAt != null) rows.push(detailRow('续写起点', task.continueAt + ' 秒'));
    if (task.audioWeight != null) rows.push(detailRow('音频参考度', task.audioWeight + '%'));
    rows.push(detailRow('音乐类型', task.instrumental ? '纯音乐' : '歌曲'));
    if (task.style) rows.push(detailRow('音乐风格', task.style));
    if (task.exclude) rows.push(detailRow('排除风格', task.exclude));
    if (task.vocalGender) rows.push(detailRow('人声', task.vocalGender === 'f' ? '女声' : '男声'));
    if (task.styleWeight != null) rows.push(detailRow('风格贴合度', task.styleWeight + '%'));
    if (task.weirdness != null) rows.push(detailRow('实验程度', task.weirdness + '%'));
  } else if (task.type === 'image') {
    if (isMidjourneyModel(task.modelId)) {
      const options = task.midjourneyOptions || {};
      rows.push(detailRow('画面比例', options.aspectRatio || task.size || '—'));
      rows.push(detailRow('版本', options.version ? (/^niji/.test(options.version) ? options.version.replace('niji', 'Niji') : `V${options.version}`) : '—'));
      rows.push(detailRow('清晰度', options.resolution === '2k' ? '高清 2K' : '标准 1K'));
      if (options.quality) rows.push(detailRow('质量', options.quality));
      rows.push(detailRow('风格化 / 混乱度', `${options.stylize ?? 100} / ${options.chaos ?? 0}`));
      const styleText = [options.styleReferenceCount ? `${options.styleReferenceCount} 张图片` : '', options.styleCodes ? `编号 ${options.styleCodes}` : ''].filter(Boolean).join('、');
      if (styleText) rows.push(detailRow('风格参考', `${styleText} · 强度 ${options.styleWeight ?? 100}`));
      if (task.styleReferenceSkipped) rows.push(detailRow('风格效果', '本次未能应用风格参考，可重新生成'));
      if (isMidjourneyActionTask(task)) rows.push(detailRow('制作方式', midjourneyActionLabel(task.midjourneyAction)));
      if (options.edit) rows.push(detailRow('制作方式', options.masked ? MASKED_EDIT_LABEL : '改图'));
      if (options.profileCodes) rows.push(detailRow('个人风格', options.profileCodes));
      if (options.exp) rows.push(detailRow('实验美感', options.exp));
      if (options.draft) rows.push(detailRow('草稿模式', '已开启'));
      if (options.negativePrompt) rows.push(detailRow('排除内容', options.negativePrompt));
    } else if (task.modelId === 'gpt-image-2.5') {
      const selection = tuziSelectionForSize(task.size, task.quality);
      rows.push(detailRow('画面比例', selection.aspect === 'auto' ? '自动' : selection.aspect));
      rows.push(detailRow('输出尺寸', task.size === 'auto' ? '自动' : String(task.size || '—').replace('x', ' × ')));
      rows.push(detailRow('清晰度', String(task.quality || '1k').toUpperCase()));
    } else if (isImage4kTask(task) || ['nano-banana-2.1', 'nano-banana-3', 'seedream-5.0', 'seedream-5.5', 'gpt-image-2.6'].includes(task.modelId)) {
      rows.push(detailRow('画面比例', task.size || '—'));
      rows.push(detailRow('清晰度', String(task.quality || '1k').toUpperCase()));
    } else {
      rows.push(detailRow('画面比例', task.size || '—'));
      rows.push(detailRow('质量', imageQualityLabels[task.quality] || task.quality || '—'));
    }
    if (Number(task.batchSize) > 1) rows.push(detailRow('生成数量', `${task.batchSize} 张`));
  } else if (isVideoUpscaleTask(task)) {
    const output = task.upscale || {};
    rows.push(detailRow('原分辨率', output.sourceWidth ? `${output.sourceWidth} × ${output.sourceHeight}` : '—'));
    rows.push(detailRow('放大后', videoUpscale.resolutionText(task)));
    rows.push(detailRow('时长', Number.isFinite(Number(task.duration)) ? `${task.duration} 秒` : '—'));
  } else {
    rows.push(detailRow('生成模式', generationModeName(task)));
    rows.push(detailRow('画幅', task.aspectRatio || '—'));
    rows.push(detailRow('时长', Number.isFinite(Number(task.duration)) ? `${task.duration} 秒` : '—'));
    rows.push(detailRow('分辨率', task.quality || '—'));
  }
  rows.push(detailRow('生成时间', fullDateText(task.createdAt)));
  return rows.join('');
}
function generationSupplementalRows(task, fileText, fileInfoId='generationDetailFile') {
  if (!task) return '';
  const credit = Number.isFinite(Number(task.creditCost)) ? `${task.creditCost} 积分` : '—';
  const creditText = task.trialUse && task.creditStatus !== 'included' ? historyTaskCredit(task) : task.creditStatus === 'included' ? (task.musicMode ? '已包含在本次音乐生成中' : '已包含在本次 Midjourney 生成中') : task.creditStatus === 'refunded' ? `${credit} · 已退回` : task.creditStatus === 'refund_failed' ? `${credit} · 退款异常` : credit;
  return detailRow('内容类型', task.musicMode ? '音乐' : task.type === 'image' ? '图片' : '视频')
    + detailRow('参考素材', generationReferenceText(task))
    + detailRow('文件信息', fileText, fileInfoId)
    + detailRow('积分记录', creditText)
    + detailRow('任务 ID', task.id);
}
function taskReferenceIds(task, { fallbackToOutput = false, forceOutput = false } = {}) {
  if (!task) return [];
  if ((forceOutput || fallbackToOutput) && task.type === 'image' && task.assetId) {
    if (forceOutput) return [String(task.assetId)];
  }
  const references = Array.isArray(task.referenceAssetIds) ? task.referenceAssetIds.map(String).filter(Boolean) : [];
  if (references.length || !fallbackToOutput || task.type !== 'image') return references;
  return task.assetId ? [String(task.assetId)] : [];
}
// The last references of a Midjourney job may only have set its style.
function taskStyleReferenceIds(task) {
  const count = Number(task?.midjourneyOptions?.styleReferenceCount) || 0;
  return count ? (task.referenceAssetIds || []).map(String).filter(Boolean).slice(-count) : [];
}
function taskReferenceFiles(task, target, options = {}) {
  const allowedKinds = target === 'image' ? new Set(['image']) : new Set(['image', 'video', 'audio']);
  const ids = taskReferenceIds(task, options);
  const styleCount = options.forceOutput ? 0 : taskStyleReferenceIds(task).length;
  const contentIds = ids.slice(0, ids.length - styleCount);
  if (!contentIds.length && options.fallbackToOutput && task?.type === 'image' && task.assetId) contentIds.push(String(task.assetId));
  return contentIds.map(id => fileById(id)).filter(file => file && allowedKinds.has(file.kind));
}
function taskPromptMentionNode(target, file) {
  const mention = { id:file.id, label:file.name, kind:file.kind };
  const holder = document.createElement('span');
  holder.innerHTML = target === 'image' ? imagePromptMentionMarkup(mention, file) : videoPromptMentionMarkup(mention, file);
  const chip = holder.firstElementChild;
  if (chip) return chip;
  const fallback = document.createElement('span');
  fallback.className = target === 'image' ? 'image-prompt-mention' : 'video-prompt-mention';
  fallback.dataset[`${target}PromptMentionId`] = String(file.id);
  fallback.dataset[`${target}PromptMentionLabel`] = videoPromptMentionLabel(mention, file);
  fallback.dataset[`${target}PromptMentionKind`] = file.kind;
  fallback.contentEditable = 'false';
  fallback.textContent = `@${videoPromptMentionLabel(mention, file)}`;
  return fallback;
}
function restoreTaskPromptMentions(target, task, files) {
  const editor = target === 'image' ? imagePromptEditor() : videoPromptEditor();
  if (!editor) return 0;
  const byKind = { image:[], video:[], audio:[] };
  files.forEach(file => { if (byKind[file.kind]) byKind[file.kind].push(file); });
  const source = String(task?.prompt || '');
  const tokenPattern = /\b(Image|Video|Audio)(\d+)\b/g;
  const mentions = [];
  let cursor = 0;
  let restored = 0;
  editor.replaceChildren();
  for (const match of source.matchAll(tokenPattern)) {
    const kind = match[1].toLowerCase();
    const file = byKind[kind]?.[Number(match[2]) - 1];
    if (!file) continue;
    if (match.index > cursor) editor.append(document.createTextNode(source.slice(cursor, match.index)));
    editor.append(taskPromptMentionNode(target, file));
    mentions.push({ id:String(file.id), label:videoPromptMentionLabel({ label:file.name }, file), kind:file.kind });
    cursor = match.index + match[0].length;
    restored += 1;
  }
  if (cursor < source.length) editor.append(document.createTextNode(source.slice(cursor)));
  if (target === 'image') {
    state.imagePromptMentions = mentions;
    normalizeEmptyImagePrompt(editor);
  } else {
    state.videoPromptMentions = mentions;
    normalizeEmptyVideoPrompt(editor);
  }
  return restored;
}
function addTaskReference(task, target=task.type, { fallbackToOutput = false, forceOutput = false, replace = false, restoreMentions = false } = {}) {
  if (!task) return false;
  const styleIds = target === 'image' && !forceOutput ? taskStyleReferenceIds(task) : [];
  const references = taskReferenceFiles(task, target, { fallbackToOutput, forceOutput });
  const ids = references.map(file => String(file.id));
  if (target === 'video' && String(task.generationType || '').toUpperCase() === 'FIRST&LAST') {
    const [first, last] = ids;
    state.videoFrames = replace ? { first:first || '', last:last || '' } : { first:state.videoFrames.first || first || '', last:state.videoFrames.last || last || '' };
    if (replace) state.refs.video = [];
  } else {
    if (replace && target === 'image') state.refs.style = styleIds.filter(id => fileById(id)?.kind === 'image');
    state.refs[target] = replace ? ids : [...new Set([...ids, ...state.refs[target]])];
  }
  if (restoreMentions) restoreTaskPromptMentions(target, task, references);
  renderReferences();
  return ids.length + styleIds.length > 0;
}
function continueFromTask(task, target=task.type, includeReference=false, { fallbackToOutput = false, forceOutput = false, replaceReferences = false, restoreMentions = false, carryPrompt = true } = {}) {
  if (!task) return;
  // An upscaled video carries no creation settings of its own; reuse the
  // settings of the video it was made from.
  if (isVideoUpscaleTask(task)) {
    const source = taskById(task.upscale?.sourceGenerationId);
    if (!source) return toast('原视频已不在作品列表中');
    task = source;
  }
  // A 4K copy or a variation keeps the settings of the picture it was made from.
  while ((isImage4kTask(task) || isMidjourneyActionTask(task)) && carryPrompt) {
    const source = taskById((task.image4k || task.midjourneyAction)?.sourceGenerationId);
    if (!source) return toast('原图已不在作品列表中');
    task = source;
  }
  if ($('#generationDetailDialog').open) closeGenerationDetail();
  closeDraftGroup();
  if (includeReference && replaceReferences) {
    state.refs[target] = [];
    if (target === 'video') state.videoFrames = { first:'', last:'' };
  }
  if (target === 'video') {
    if (task.type === 'video') {
      const generationType = String(task.generationType || '').toUpperCase();
      state.videoGenerationType = ['TEXT', 'REFERENCE', 'FIRST&LAST'].includes(generationType)
        ? generationType
        : (task.referenceAssetIds?.length ? 'REFERENCE' : 'TEXT');
    } else if (includeReference && (fallbackToOutput || forceOutput)) {
      state.videoGenerationType = 'REFERENCE';
    }
  }
  navigate(target);
  const prompt = $(`#${target}Prompt`);
  if (carryPrompt) {
    if (target === 'video') setVideoPromptText(task.prompt || '');
    else setImagePromptText(task.prompt || '');
  }
  if (carryPrompt && target === 'image') {
    const taskModelId = task.modelId || 'gpt-image-2';
    if (imageModelOptions().some(model => model.id === taskModelId && model.enabled !== false)) $('#imageModel').value = taskModelId;
    refreshProductSelect('imageModel');
    syncImageModelParameters();
    if (isMidjourneyModel(taskModelId)) {
      const options = task.midjourneyOptions || {};
      if (options.aspectRatio) $('#imageMjAspect').value = options.aspectRatio;
      if (options.quality) $('#imageMjQuality').value = options.quality;
      $('#imageMjResolution').value = options.resolution === '2k' ? '2k' : '1k';
      $('#imageMjReferenceUse').value = options.edit ? 'edit' : 'reference';
      if (options.stylize !== undefined) $('#imageMjStylize').value = options.stylize;
      if (options.chaos !== undefined) $('#imageMjChaos').value = options.chaos;
      if (options.weird !== undefined) $('#imageMjWeird').value = options.weird;
      if (options.seed !== undefined) $('#imageMjSeed').value = options.seed;
      if (options.imageWeight !== undefined) $('#imageMjImageWeight').value = options.imageWeight;
      $('#imageMjStyleCodes').value = options.styleCodes || '';
      $('#imageMjStyleWeight').value = options.styleWeight ?? 100;
      $('#imageMjProfile').value = options.profileCodes || '';
      $('#imageMjExp').value = options.exp || 0;
      $('#imageMjNegative').value = options.negativePrompt || '';
      $('#imageMjRaw').checked = Boolean(options.raw); $('#imageMjTile').checked = Boolean(options.tile); $('#imageMjDraft').checked = Boolean(options.draft);
      syncRatioGridSelection($('.ratio-grid[data-select="imageMjAspect"]'), $('#imageMjAspect').value);
      syncSegmentedControl('imageMjQuality');
      syncSegmentedControl('imageMjResolution');
      syncSegmentedControl('imageMjReferenceUse');
      syncMidjourneyEdit();
      syncMidjourneyRangeLabels();
    } else if (taskModelId === 'gpt-image-2.5') {
      const selection = tuziSelectionForSize(task.size, task.quality);
      $('#imageTuziAspect').value = selection.aspect;
      $('#imageTuziQuality').value = selection.quality;
      syncRatioGridSelection($('.ratio-grid[data-select="imageTuziAspect"]'), selection.aspect);
      syncSegmentedControl('imageTuziQuality');
      syncTuziImageParameters();
    } else {
      if (task.size) { $('#imageSize').value = task.size; syncRatioGridSelection($('.ratio-grid[data-select="imageSize"]'), task.size); }
      if (task.quality) { $('#imageQuality').value = task.quality; syncSegmentedControl('imageQuality'); }
    }
  }
  if (carryPrompt && target === 'image') syncImageQuantityControl();
  if (carryPrompt && target === 'image' && task.batchSize) commitImageQuantity(task.batchSize);
  if (target === 'video' && task.type === 'video') {
    const taskModelId = task.videoModelId || task.modelId;
    const selectableModel = videoModelOptions().some(model => model.id === taskModelId && model.availability !== 'coming-soon' && model.availability !== 'unavailable');
    if (selectableModel) $('#videoModel').value = taskModelId;
    refreshProductSelect('videoModel');
    syncVideoModelParameters();
  }
  const carriedReference = includeReference && addTaskReference(task, target, { fallbackToOutput, forceOutput, replace:replaceReferences, restoreMentions });
  if (target === 'video' && task.type === 'video') {
    const parameters = videoGenerationParameters().parameters;
    if (parameters?.aspectRatios.includes(task.aspectRatio)) $('#videoAspect').value = task.aspectRatio;
    if (parameters?.durations.includes(Number(task.duration))) $('#videoDuration').value = String(task.duration);
    if (parameters?.qualityOptions.includes(task.quality)) $('#videoResolution').value = task.quality;
    refreshProductSelect('videoAspect'); refreshProductSelect('videoDuration'); refreshProductSelect('videoResolution'); updateVideoCost();
  }
  if (carryPrompt) prompt.dispatchEvent(new Event('input', { bubbles:true }));
  $('#creatorPanel').scrollTo({ top:0, behavior:'smooth' }); prompt.focus();
  toast(includeReference && (carriedReference || !carryPrompt) ? (carryPrompt ? '已带入参考素材和创作描述' : target === 'image' ? '已添加为参考图' : '已带入视频参考素材') : '已带入创作描述，可调整后重新生成');
}
// Retrying or remixing a past generation brings back the same reference
// images; ones that are no longer in the open library are loaded first.
async function regenerateFromTask(task) {
  if (task.musicMode) {
    if (state.detailTaskId) closeGenerationDetail();
    const ids = task.musicAction ? task.referenceAssetIds || [] : [];
    if (ids.some(id => !fileById(id))) await loadFilesByIds(ids).catch(()=>{});
    const attachments = ids.map(id=>fileById(id)).filter(Boolean);
    if (task.musicAction && !attachments.length) toast('原参考音频已失效，请重新选择');
    musicDraft = { ...musicSettings({...task,quantity:task.batchSize}), attachments, modelId:task.modelId, prompt:task.prompt || '' };
    navigate('music');
    syncMusicForm();
    $('#musicPrompt').focus();
    return;
  }
  if (isMaskedEditTask(task)) return reopenMaskedEdit(task);
  const ids = taskReferenceIds(task);
  if (ids.some(id => !fileById(id))) await loadFilesByIds(ids).catch(error => console.warn('[generation] 参考素材加载失败', error.message));
  continueFromTask(task, task.type, true, { replaceReferences:true, restoreMentions:true });
}
async function deleteGenerationTask(task, button = null) {
  if (!task) return false;
  // A failed group is shown as one card, so it goes as a whole.
  if (task.draftGroupId && task.status === 'failed') { await deleteDraftGroup(task.draftGroupId); return true; }
  const active = taskLocalSyncing(task) || ['queued','running'].includes(task.status);
  if (active) { toast('作品生成中，完成后才能删除'); return false; }
  if (!await confirmGenerationDeletion(task)) return false;
  const card = button?.closest('.task-card');
  const originalButtonMarkup = button?.innerHTML || '';
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.innerHTML = '<span>删除中…</span>';
  }
  card?.classList.add('is-removing');
  try {
    const id = task.id;
    const result = await api(`/api/generations/${id}`, { method:'DELETE', body:'{}' });
    if (result.deletedAssetId || task.assetId) await removeDesktopCloudAssets([result.deletedAssetId || task.assetId]);
    else if (task.assetId) clearFileReferences(task.assetId);
    if (state.route === 'drama') await Promise.resolve(dramaController?.refreshProject?.({ quiet:true })).catch(error => console.warn('[drama] 刷新项目删除状态失败', error));
    for (const entry of Object.values(state.generationHistory)) entry.items = entry.items.filter(item => item.id !== id);
    if (state.generationTab === 'history') renderGenerationHistory();
    clearTransientFailureTimer(id);
    transientFailureDeadlines.delete(id);
    if ($('#generationDetailDialog')?.open && state.detailTaskId === id) closeGenerationDetail();
    await Promise.all([loadTasks(), loadFiles()]);
    toast(task.status === 'failed' ? '失败记录已删除' : '作品及关联文件已删除');
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.innerHTML = originalButtonMarkup;
    }
    card?.classList.remove('is-removing');
  }
}
async function copyTaskAsset(task, button = null) {
  const file = fileById(task?.assetId);
  if (!file || !requireDesktopLocalAsset(file)) return;
  if (!copyDesktopAssetToClipboard) return toast('复制素材需要更新客户端后使用');
  const copied = await copyDesktopAssetToClipboard(file, button);
  if (copied) toast(`${task.type === 'image' ? '图片' : '视频'}已复制到剪贴板`);
}
function handleTaskAction(action, id, button = null) {
  const task = taskById(id);
  if (!task) return;
  if (action === 'preview' || action === 'more') return openGenerationDetail(id);
  if (action === 'reference') { continueFromTask(task, 'image', true, { forceOutput:true, carryPrompt:false }); return; }
  if (action === 'video-reference') { continueFromTask(task, 'video', true, { forceOutput:true, carryPrompt:false }); return; }
  if (task.musicMode && (action === 'cover' || action === 'extend')) {
    const file = fileById(task.assetId);
    if (!file) return toast('找不到这首音乐，请重新选择');
    if (state.detailTaskId) closeGenerationDetail();
    if (!musicDraft.prompt.trim() && !musicDraft.lyricsText && !musicDraft.style) {
      musicDraft.instrumental = Boolean(task.instrumental);
      musicDraft.style = task.style || '';
      if (task.instrumental) musicDraft.prompt = musicDraft.style;
    }
    setMusicAudio(file,action);
    fillCoverLyrics(file);
    return;
  }
  if (action === 'regenerate') { void regenerateFromTask(task); return; }
  if (action === 'copy') { void copyTaskAsset(task, button); return; }
  if (action === 'upscale') { void videoUpscale.open(task); return; }
  if (action === 'masked-edit') return maskTaskPicture(task);
  if (action === 'image-4k') { void upscaleImageTo4k(task.id); return; }
  if (isImage4kTask(task) && (action === 'retry' || action === 'continue')) { void upscaleImageTo4k(task.image4k?.sourceGenerationId); return; }
  if (isMidjourneyActionTask(task) && (action === 'retry' || action === 'continue')) { const { sourceGenerationId, kind, direction } = task.midjourneyAction; void runMidjourneyAction(sourceGenerationId, kind, direction); return; }
  if (isVideoUpscaleTask(task) && (action === 'retry' || action === 'continue')) {
    const source = taskById(task.upscale?.sourceGenerationId);
    if (!source) return toast('原视频已不在作品列表中，无法重新放大');
    void videoUpscale.open(source);
    return;
  }
  if (action === 'retry' || action === 'continue') { void regenerateFromTask(task); return; }
  if (action === 'delete') return deleteGenerationTask(task, button);
}
function fitDetailMedia(media, width, height) { if (!media || !width || !height) return; const portrait=height>width; media.classList.toggle('portrait-media', portrait); media.classList.toggle('landscape-media', !portrait); }
function resetDetailFit(dialog) { dialog.classList.remove('portrait-detail'); dialog.style.removeProperty('--portrait-dialog-width'); }
function closeGenerationDetail() { const dialog = $('#generationDetailDialog'); dialog.close(); resetDetailFit(dialog); $('#generationDetailMedia').innerHTML = ''; state.detailTaskId = null; }
function openGenerationDetail(id) {
  const task = taskById(id); if (!task) return;
  const asset = fileById(task.assetId);
  const localSyncing = taskLocalSyncing(task, asset);
  const localReady = Boolean(asset && asset.localStatus === 'saved' && !localSyncing);
  if (task.musicMode) $$('#generationGrid audio,#musicReference audio').forEach(player => player.pause());
  if (localSyncing && !requireDesktopLocalAsset(asset)) return; state.detailTaskId = id;
  const displayStatus = taskDisplayStatus(task, asset);
  const detailFailure = task.status === 'failed' ? taskFailure(task) : null;
  const media = localSyncing
    ? desktopSyncMarkup(task)
    : localReady
    ? task.musicMode ? `${trackArtwork(task)}<audio controls preload="metadata" src="${esc(asset.url)}" aria-label="${esc(task.title || '音乐')}"></audio>`
    : (task.type === 'image' ? `<img src="${asset.url}" alt="${esc(asset.name)}">` : `<video src="${asset.url}" controls autoplay></video>`)
    : asset?.localStatus === 'missing'
      ? '<div class="detail-missing-file"><b>文件已移除</b><span>请重新选择素材或重新生成</span></div>'
    : detailFailure
      ? `<div class="detail-missing-file" role="alert"><b>${esc(detailFailure.message || '生成失败')}</b><span>${esc(detailFailure.suggestion || '请调整内容后重试')}</span></div>`
      : `<div class="detail-placeholder ${task.status}" aria-hidden="true"><div class="loader-ring"></div></div>`;
  $('#generationDetailMedia').innerHTML = media;
  $('#generationDetailMedia').querySelector('.retry-local-download')?.addEventListener('click', () => mediaController.retryDownload(task.assetId));
  $('#generationDetailTitle').textContent = '文件详情';
  const status = $('#generationDetailStatus'); status.className = `detail-status ${displayStatus}`; status.textContent = statusText(displayStatus);
  $('#generationDetailPrompt').textContent = task.prompt;
  const promptElement = $('#generationDetailPrompt'); const promptToggle = $('#generationDetailPromptToggle'); promptElement.classList.remove('expanded'); promptToggle.classList.add('hidden'); promptToggle.setAttribute('aria-expanded', 'false'); promptToggle.textContent = '展开全部'; requestAnimationFrame(() => { const overflowing = promptElement.scrollHeight > promptElement.clientHeight + 1; promptToggle.classList.toggle('hidden', !overflowing); });
  const fileText = localSyncing ? '正在保存到本地' : localReady ? `${formatBytes(asset.size)}${asset.width && asset.height ? ` · ${asset.width} × ${asset.height} px` : ''}` : '暂无成品文件';
  $('#generationCoreMeta').innerHTML = generationParameterRows(task);
  $('#generationDetailMeta').innerHTML = generationSupplementalRows(task, fileText);
  const error = $('#generationDetailError'); const failure = taskFailure(task); error.textContent = taskErrorText(task); error.classList.toggle('hidden', !failure);
  const fileAction = $('#downloadGeneration'); fileAction.classList.toggle('hidden', !localReady); configureLocalFileAction(fileAction, localReady ? asset : null);
  $('#useGenerationReference').classList.toggle('hidden', !localReady || task.type !== 'image');
  const image4kButton = $('#upscaleGeneration4k'); image4kButton.classList.toggle('hidden', !localReady || !canUpscaleTo4k(task));
  image4kButton.textContent = image4kResultOf(state.tasks, task.id)?.status === 'completed' ? '查看 4K 图片' : image4kText();
  const maskButton = $('#maskGeneration'); maskButton.classList.toggle('hidden', !localReady || task.type !== 'image' || !maskedEditModels().length);
  maskButton.textContent = maskedEditText();
  const midjourneyActions = $('#midjourneyActions'); midjourneyActions.classList.toggle('hidden', !localReady || !canVaryPicture(task));
  $('#varyGeneration').textContent = midjourneyActionText('变体', task, 'vary');
  $$('#midjourneyActions .pan-actions, #midjourneyActions .pan-actions + .midjourney-actions-hint').forEach(element => element.classList.toggle('hidden', task.canPan === false));
  $('#panGenerationLabel').textContent = midjourneyActionText('平移', task, 'pan');
  const deriveButton = $('#deriveGeneration'); const deriveSame = task.type !== 'image'; deriveButton.classList.toggle('hidden', !localReady); deriveButton.classList.toggle('gradient-button', deriveSame); deriveButton.classList.toggle('secondary-button', !deriveSame); deriveButton.innerHTML = deriveSame ? '<svg viewBox="0 0 24 24"><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/></svg>生成同款' : '生成视频'; deriveButton.parentElement.classList.toggle('single-action', deriveSame);
  const deleteButton = $('#deleteGeneration'); const active = localSyncing || ['queued','running'].includes(task.status); deleteButton.disabled = active; deleteButton.title = active ? '作品生成中，完成后才能删除' : '';
  $('#generationDetailDialog').showModal();
  if (localReady && !task.musicMode) {
    if (task.type === 'image') {
      const image = $('#generationDetailMedia img');
      const syncImage = () => { asset.width = image.naturalWidth; asset.height = image.naturalHeight; fitDetailMedia(image, asset.width, asset.height); $('#generationDetailFile').textContent = `${formatBytes(asset.size)} · ${asset.width} × ${asset.height} px`; };
      if (image.complete) syncImage(); else image.onload = syncImage;
    } else {
      const video = $('#generationDetailMedia video');
      const syncVideo = () => { asset.width = video.videoWidth; asset.height = video.videoHeight; fitDetailMedia(video, asset.width, asset.height); $('#generationDetailFile').textContent = `${formatBytes(asset.size)}${asset.width && asset.height ? ` · ${asset.width} × ${asset.height} px` : ''}`; };
      if (video.readyState >= 1) syncVideo(); else video.onloadedmetadata = syncVideo;
    }
  }
}
function copyTextFallback(text) { const textarea = document.createElement('textarea'); textarea.value = text; textarea.setAttribute('readonly', ''); textarea.style.position = 'fixed'; textarea.style.opacity = '0'; document.body.append(textarea); textarea.select(); const copied = document.execCommand('copy'); textarea.remove(); return copied; }
async function copyGenerationPrompt() { const task = taskById(state.detailTaskId); const prompt = task?.prompt || ''; if (!prompt) return toast('暂无可复制的创作描述'); try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(prompt); else if (!copyTextFallback(prompt)) throw new Error('copy failed'); toast('创作描述已复制'); } catch { toast('复制失败，请手动选择文字复制'); const text = $('#generationDetailPrompt'); const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(text); selection.removeAllRanges(); selection.addRange(range); } }
$('#closeGenerationDetail').onclick = closeGenerationDetail;
$('#closeDraftGroup').onclick = closeDraftGroup;
$('#draftGroupDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeDraftGroup(); });
$('#draftGroupDialog').addEventListener('close', () => { openDraftGroupId = ''; $('#draftGroupGrid').replaceChildren(); });
$('#generationDetailDialog').addEventListener('click', event => { if (event.target === event.currentTarget) closeGenerationDetail(); });
$('#generationDetailDialog').addEventListener('close', () => { $('#generationDetailMedia').innerHTML = ''; $('#generationDetailPrompt').classList.remove('expanded'); $('#generationDetailPromptToggle').classList.add('hidden'); state.detailTaskId = null; });
$('#generationDetailPromptToggle').onclick = () => { const prompt = $('#generationDetailPrompt'); const toggle = $('#generationDetailPromptToggle'); const expanded = prompt.classList.toggle('expanded'); toggle.setAttribute('aria-expanded', String(expanded)); toggle.textContent = expanded ? '收起描述' : '展开全部'; };
$('#copyGenerationPrompt').onclick = copyGenerationPrompt;
const deleteGenerationButton = document.createElement('button');
deleteGenerationButton.id = 'deleteGeneration';
deleteGenerationButton.className = 'danger-text-button';
deleteGenerationButton.type = 'button';
deleteGenerationButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>删除作品';
$('#downloadGeneration').before(deleteGenerationButton);
$('#upscaleGeneration4k').onclick = () => void upscaleImageTo4k(state.detailTaskId);
$('#maskGeneration').onclick = () => maskTaskPicture(taskById(state.detailTaskId));
$('#varyGeneration').onclick = () => void runMidjourneyAction(state.detailTaskId, 'vary');
$$('#midjourneyActions [data-pan]').forEach(button => { button.onclick = () => void runMidjourneyAction(state.detailTaskId, 'pan', button.dataset.pan); });
$('#useGenerationReference').onclick = () => continueFromTask(taskById(state.detailTaskId), 'image', true, { forceOutput:true, carryPrompt:false });
$('#deriveGeneration').onclick = () => { const task = taskById(state.detailTaskId); if (task?.musicMode) return regenerateFromTask(task); continueFromTask(task, 'video', true, { forceOutput:task?.type === 'image', carryPrompt:task?.type === 'video' }); };
$('#deleteGeneration').onclick = async () => { if ($('#deleteGeneration').disabled) return; const task = taskById(state.detailTaskId); if (!task) return; await deleteGenerationTask(task, $('#deleteGeneration')); };

function assetDisplayName(file) {
  const stem = String(file.name || '').replace(/\.[^.]+$/, '').trim();
  const technical = /^(?:生成图片|生成视频)(?:\s|$)|^codex-clipboard-|^[a-f\d-]{20,}$|^\d+(?:\s*\(\d+\))?$|^(?=[A-Za-z0-9_-]{12,}$)(?=.*\d)[A-Za-z0-9_-]+$/i.test(stem);
  if (!technical && stem) return stem;
  const task = taskForAsset(file);
  if (task?.prompt) { const subject = task.prompt.trim().split(/[，。；,;\n]/)[0].replace(/^(请|帮我|生成|制作|创建|一张|一幅|一个|一段)/, '').trim().slice(0, 18); if (subject) return `${subject}｜${file.kind === 'image' ? '商品图' : file.kind === 'audio' ? '音频' : '商品视频'}`; }
  const date = new Date(file.createdAt); const day = Number.isNaN(date.getTime()) ? '' : `｜${String(date.getMonth()+1).padStart(2,'0')}月${String(date.getDate()).padStart(2,'0')}日`;
  return `导入${file.kind === 'image' ? '图片' : file.kind === 'audio' ? '音频' : '视频'}${day}`;
}
function musicCoverForAsset(file) { return file?.kind === 'audio' ? String(taskForAsset(file)?.musicCoverUrl || '') : ''; }
function musicCoverImage(cover) { return cover ? `<img data-album-cover src="${esc(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''; }
function audioFileMarkup(file) { const cover = musicCoverForAsset(file); return `<span class="audio-file-mark${cover ? ' has-cover' : ''}">♫${musicCoverImage(cover)}</span>`; }
function fileCard(file) { const displayName = assetDisplayName(file); const media = file.kind === 'image' ? assetImageMarkup(file, displayName) : file.kind === 'audio' ? audioFileMarkup(file) : videoPreviewMarkup(file); const reveal = `<button class="show-in-folder" data-asset-id="${esc(file.id)}">在文件夹中显示</button>`; return `<article class="file-card" data-record-id="${file.id}" data-aspect-ratio="${file.width > 0 && file.height > 0 ? file.width / file.height : 1}"><button class="file-preview preview-file" data-id="${file.id}" aria-label="预览 ${esc(displayName)}">${media}<span class="asset-preview-label">预览</span></button><button class="more-button file-card-more" aria-label="文件操作" data-id="${file.id}"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button><div class="file-menu hidden" data-menu="${file.id}"><button class="rename-file" data-id="${file.id}">重命名</button>${reveal}<button class="delete-file danger" data-id="${file.id}">删除</button></div></article>`; }
function fileRenderSignature(file) { return `${recordSignature(file, fileCardSignatureFields)}|name:${assetDisplayName(file)}|dimensions:${file.width || 0}:${file.height || 0}|cover:${musicCoverForAsset(file)}`; }
function uploadJobKind(mimeType) { const value = String(mimeType || ''); return value.startsWith('image/') ? 'image' : value.startsWith('video/') ? 'video' : value.startsWith('audio/') ? 'audio' : ''; }
function uploadJobMediaMarkup(job) { if (job.kind === 'image' && job.previewUrl) return `<img src="${esc(job.previewUrl)}" alt="${esc(job.name)}">`; if (job.kind === 'video' && job.previewUrl) return `<video data-preview-src="${esc(job.previewUrl)}" preload="none" muted></video><span class="play-mark"><svg viewBox="0 0 24 24"><path d="m9 7 8 5-8 5z"/></svg></span>`; return '<span class="audio-file-mark">♫</span>'; }
function uploadJobCard(job, variant='file') {
  const failed = job.status === 'failed';
  const completed = job.status === 'completed';
  const progress = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
  const percent = failed ? '失败' : `${progress}%`;
  const label = failed ? job.error : completed ? (job.selected ? '上传完成，已选中' : '上传完成') : (job.label || '准备上传');
  const selected = job.selected ? '<i class="upload-job-selected" aria-label="已选中">✓</i>' : '';
  const ring = failed ? '<span class="upload-progress-ring upload-progress-error"><b>!</b></span>' : `<span class="upload-progress-ring" style="--upload-progress:${progress}%"><b>${percent}</b></span>`;
  const media = uploadJobMediaMarkup(job);
  if (variant === 'reference') return `<article class="reference-upload-placeholder upload-job-card ${failed ? 'failed' : ''} ${completed ? 'completed' : ''}" data-upload-id="${esc(job.id)}" aria-live="polite" aria-label="${esc(job.name)}，${esc(label)}"><div class="reference-upload-visual upload-job-visual">${media}<span class="upload-job-shade">${ring}</span>${selected}</div><span title="${esc(job.name)}">${esc(job.name)}</span></article>`;
  return `<article class="file-card upload-job-file-card upload-job-card ${failed ? 'failed' : ''} ${completed ? 'completed' : ''}" data-upload-id="${esc(job.id)}" aria-live="polite" aria-label="${esc(job.name)}，${esc(label)}"><div class="file-preview upload-job-visual">${media}<span class="upload-job-shade">${ring}</span>${selected}</div></article>`;
}
function renderUploadJobCards(container, jobs, variant='file', offset=0) {
  const existing = new Map([...container.querySelectorAll('[data-upload-id]')].map(node => [node.dataset.uploadId, node]));
  const ids = new Set(jobs.map(job => job.id));
  existing.forEach((node, id) => { if (!ids.has(id)) node.remove(); });
  jobs.forEach((job, index) => {
    const mediaKey = JSON.stringify([variant, job.kind, job.previewUrl, job.name]);
    let node = existing.get(job.id);
    if (!node || node.dataset.uploadMediaKey !== mediaKey) {
      const next = elementFromHtml(uploadJobCard(job, variant));
      next.dataset.uploadMediaKey = mediaKey;
      if (node) node.replaceWith(next);
      node = next;
    } else {
      const failed = job.status === 'failed', completed = job.status === 'completed';
      const progress = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
      const label = failed ? job.error : completed ? (job.selected ? '上传完成，已选中' : '上传完成') : (job.label || '准备上传');
      node.classList.toggle('failed', failed);
      node.classList.toggle('completed', completed);
      node.setAttribute('aria-label', `${job.name}，${label}`);
      // Update only the small progress overlay; retain the media element and
      // its decoder throughout all progress and completion notifications.
      node.querySelector('.upload-job-shade').innerHTML = failed
        ? '<span class="upload-progress-ring upload-progress-error"><b>!</b></span>'
        : `<span class="upload-progress-ring" style="--upload-progress:${progress}%"><b>${progress}%</b></span>`;
      const selected = node.querySelector('.upload-job-selected');
      if (!job.selected) selected?.remove();
      else if (!selected) node.querySelector('.upload-job-visual').insertAdjacentHTML('beforeend', '<i class="upload-job-selected" aria-label="已选中">✓</i>');
    }
    const position = index + offset;
    if (container.children[position] !== node) container.insertBefore(node, container.children[position] || null);
  });
}
function notifyUploadSurfaceChanged() { if (state.route === 'files') renderFiles(); if ($('#referenceDialog')?.open) renderReferenceDialog(); renderReferences(); window.dispatchEvent(new CustomEvent('gugu-upload-state-change')); }
function createUploadJob(file, context, { previewUrl='', mimeType='', deferUpload=false, localAssetId='', removeLocalOnDiscard=false } = {}) {
  const job = { id:`upload-${crypto.randomUUID()}`, context, referenceTarget:context==='reference' ? state.referenceTarget : '', videoFrameTarget:context==='reference' ? state.videoFrameTarget : '', name:String(file?.name || '未命名文件'), mimeType, kind:uploadJobKind(mimeType), size:Number(file?.size || 0), previewUrl:String(previewUrl || ''), revokePreview:false, localAssetId, removeLocalOnDiscard, deferUpload, progress:0, status:deferUpload ? 'pending' : 'queued', label:deferUpload ? '已选择' : '准备上传', error:'', selected:false, assetId:'' };
  state.uploadJobs.push(job); notifyUploadSurfaceChanged(); return job;
}
function updateUploadJob(job, progress, label='正在上传') { if (!job) return; job.progress=Math.max(0, Math.min(100, Number(progress) || 0)); job.label=label; job.status=job.status === 'queued' ? 'uploading' : job.status; const now=Date.now(); if (now-job.lastRenderAt < 60 && job.progress < 100) return; job.lastRenderAt=now; notifyUploadSurfaceChanged(); }
function finishUploadJob(job, asset, selected=false, afterAsset=null) { if (!job || !asset) return; mediaController.mergeLocalAssets([asset]); const finalSelected=afterAsset ? Boolean(afterAsset(asset)) : selected; job.assetId=asset.id; job.progress=100; job.status='completed'; job.label=finalSelected ? '上传完成，已选中' : '上传完成'; job.selected=finalSelected; notifyUploadSurfaceChanged(); window.setTimeout(() => removeUploadJob(job.id), 1200); }
function failUploadJob(job, error) { if (!job) return; job.status='failed'; job.progress=0; job.error=error?.message || '上传失败'; job.label=job.error; notifyUploadSurfaceChanged(); }
function removeUploadJob(id) {
  const index = state.uploadJobs.findIndex(job => job.id === id);
  if (index < 0 || state.uploadJobs[index].inUse) return;
  const [job] = state.uploadJobs.splice(index, 1);
  if (job.revokePreview && job.previewUrl) URL.revokeObjectURL(job.previewUrl);
  // Removing a reference/upload UI entry never deletes a library asset.
  // Physical deletion belongs to the explicit file-library delete action.
  notifyUploadSurfaceChanged();
}
function autoSelectUploadedReference(asset, kind, job) {
  if (!asset || job?.context !== 'reference') return false;
  const referenceTarget=job.referenceTarget || state.referenceTarget; const isFrame=referenceTarget==='video-frame'; const isVideo=referenceTarget==='video';
  const limits=isFrame ? {image:1,video:0,audio:0,total:1} : isVideo ? referenceLimits() : imageReferenceLimits(referenceTarget);
  const allowedKinds=isFrame ? new Set(['image']) : isVideo ? referenceFileKinds() : new Set(['image']);
  if (!allowedKinds.has(kind)) return false;
  const limitIds=referenceDialogLimitIds(referenceTarget);
  const selectedFiles=limitIds.map(id=>referenceFileById(id)).filter(Boolean);
  const counts=Object.fromEntries(['image','video','audio'].map(type=>[type,selectedFiles.filter(file=>file.kind===type).length]));
  const alreadyReferenced=referencePromptMentionMode(referenceTarget) && state.refs[referenceTarget].includes(asset.id);
  if (state.dialogSelection.includes(asset.id) || (!alreadyReferenced && limitIds.length >= limits.total) || (!alreadyReferenced && counts[kind] >= Number(limits[kind] || 0))) return false;
  state.dialogSelection.push(asset.id); return true;
}
function projectPendingReferenceToCreation(job) {
  if (!job?.deferUpload) return;
  if (job.referenceTarget === 'video-frame') state.videoFrames[job.videoFrameTarget] = job.id;
  else if (['image','video','style'].includes(job.referenceTarget) && !state.refs[job.referenceTarget].includes(job.id)) state.refs[job.referenceTarget] = [...state.refs[job.referenceTarget], job.id];
  renderReferences();
}
function libraryFileMatches(file) {
  const query = $('#fileSearch').value.trim().toLowerCase();
  return (state.fileKind === 'all' || file.kind === state.fileKind)
    && (!query || `${file.name} ${assetDisplayName(file)}`.toLowerCase().includes(query));
}
function renderFiles() {
  if (state.route !== 'files') return;
  const { files:libraryFiles, total:localFileTotal, hasMore:localFileHasMore } = mediaController.libraryState();
  const query = $('#fileSearch').value.trim().toLowerCase();
  const uploads = state.uploadJobs.filter(job => job.context === 'library' && (!query || job.name.toLowerCase().includes(query)) && (state.fileKind === 'all' || job.kind === state.fileKind));
  const uploadingAssetIds = new Set(uploads.map(job => job.assetId).filter(Boolean));
  const files = libraryFiles.filter(file => libraryFileMatches(file) && !uploadingAssetIds.has(file.id))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  const hasInitialData = state.initialSyncReady || libraryFiles.length > 0 || uploads.length > 0;
  $('#fileCount').textContent = hasInitialData ? `${localFileTotal + uploads.length} 个文件${uploads.length ? ` · ${uploads.length} 个上传中` : ''}` : '正在加载…';
  const empty = hasInitialData
    ? uploads.length ? '' : emptyState(libraryFiles.length ? '没有匹配的文件' : '文件库还是空的', libraryFiles.length ? '换个关键词或文件类型试试。' : '上传素材，或完成一次生成后，文件会自动保存在这里。', libraryFiles.length ? '' : '<button class="upload-button empty-upload">上传第一个文件</button>')
    : fileLibraryLoadingSkeleton();
  const grid = $('#fileGrid');
  reconcileCards(grid, files, { card:fileCard, signature:fileRenderSignature, bind:bindFileActions, empty, preserve:node => uploads.some(job => job.id === node.dataset.uploadId) });
  renderUploadJobCards(grid, uploads, 'file');
  fileLibraryLayout.schedule();
  grid.querySelector('.empty-upload')?.addEventListener('click', () => openUploadPicker('library'), { once:true });
  const loadMore = $('#loadMoreFiles');
  if (loadMore) {
    const hasMore = localFileHasMore;
    loadMore.classList.toggle('hidden', !hasMore);
    loadMore.disabled = false;
    loadMore.textContent = hasMore ? '加载更多' : '已加载全部';
  }
}
let fileSearchTimer = 0;
$('#fileSearch').oninput = () => {
  renderFiles();
  clearTimeout(fileSearchTimer);
  fileSearchTimer = window.setTimeout(() => void loadFiles(), 240);
};
$$('.type-tabs button').forEach(button => button.onclick = () => {
  state.fileKind = button.dataset.kind;
  $$('.type-tabs button').forEach(x => {
    const active = x === button;
    x.classList.toggle('active', active);
    x.setAttribute('aria-selected', String(active));
  });
  renderFiles();
  void loadFiles({ background:true });
});
$('#loadMoreFiles')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await loadFiles({ loadMore:true }); } finally { button.disabled = false; }
});
function clearFileReferences(fileId) {
  state.refs.image = state.refs.image.filter(id => id !== fileId);
  state.refs.video = state.refs.video.filter(id => id !== fileId);
  state.refs.style = state.refs.style.filter(id => id !== fileId);
  if (state.videoFrames.first === fileId) state.videoFrames.first = '';
  if (state.videoFrames.last === fileId) state.videoFrames.last = '';
  removeImagePromptMentionNodes(fileId);
  removeVideoPromptMentionNodes(fileId);
}
async function removeFile(file) {
  const cloudAssetId = file?.localOnly ? '' : String(file?.cloudAssetId || file?.id || '');
  if (cloudAssetId) {
    const result = await api(`/api/files/${encodeURIComponent(cloudAssetId)}`, { method:'DELETE', body:'{}' });
    await removeDesktopCloudAssets([result.deletedAssetId || cloudAssetId]);
    if (state.route === 'drama') await Promise.resolve(dramaController?.refreshProject?.({ quiet:true })).catch(error => console.warn('[drama] 刷新项目删除状态失败', error));
    await Promise.all([loadTasks(), loadFiles()]);
    return;
  }
  await mediaController.removeLocalAsset(file);
}
function bindFileActions(root) {
  root.querySelector('.preview-file')?.addEventListener('click', event => openPreview(event.currentTarget.dataset.id));
  root.querySelector('.more-button')?.addEventListener('click', event => { event.stopPropagation(); const button = event.currentTarget; $$('.file-card .file-menu[data-menu]').forEach(menu => menu.classList.toggle('hidden', menu.dataset.menu !== button.dataset.id || !menu.classList.contains('hidden'))); });
  root.querySelector('.show-in-folder')?.addEventListener('click', async event => { event.stopPropagation(); await showDesktopAssetInFolder(fileById(event.currentTarget.dataset.assetId), event.currentTarget); });
  root.querySelector('.rename-file')?.addEventListener('click', event => { event.stopPropagation(); const file = state.files.find(x => x.id === event.currentTarget.dataset.id); openRenameFileDialog(file); });
  root.querySelector('.delete-file')?.addEventListener('click', async event => { const file = state.files.find(x => x.id === event.currentTarget.dataset.id); if (!file || !await confirmFileDeletion(file)) return; try { await removeFile(file); toast(file.sourceGenerationId ? '作品及关联文件已删除' : '文件已删除'); } catch (error) { toast(error.message); } });
}
document.addEventListener('click', () => $$('.file-card .file-menu[data-menu]').forEach(menu => menu.classList.add('hidden')));

function videoReferenceParameters(modelId=$('#videoModel')?.value) { return videoModelParameters(modelId, 'REFERENCE'); }
function referenceLimits(modelId=$('#videoModel')?.value) { const parameters = videoReferenceParameters(modelId); const configured = parameters?.referenceLimits; if (configured) return configured; const maxImages = Number(parameters?.maxImages || 0); return { image: maxImages, video: 0, audio: 0, total: maxImages }; }
function referenceFileKinds(modelId=$('#videoModel')?.value) { const limits = referenceLimits(modelId); return new Set(['image', 'video', 'audio'].filter(kind => Number(limits[kind] || 0) > 0)); }
function imageReferenceLimits(target) { const image = target === 'style' ? midjourneyStyleImageLimit : 7; return { image, video:0, audio:0, total:image }; }
function normalizeStyleReferenceIds(ids) { return normalizeImageReferenceIds(ids).slice(0, midjourneyStyleImageLimit); }
function normalizeImageReferenceIds(ids) { return [...new Set(Array.isArray(ids) ? ids : [])].filter(id => referenceFileById(id)?.kind === 'image').slice(0, 7); }
function pendingReferenceJob(id) { return state.uploadJobs.find(job => job.id === id && job.context === 'reference') || null; }
function pendingReferenceFile(job) { return job ? { id:job.id, name:job.name, kind:job.kind, mimeType:job.mimeType, size:job.size, url:job.previewUrl, previewUrl:job.previewUrl, pendingUpload:true, localOnly:true } : null; }
function referenceFileById(id) {
  const file = state.files.find(item => item.id === id);
  return file || pendingReferenceFile(pendingReferenceJob(id));
}
function videoReferenceCounts(ids=state.dialogSelection) { return Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, (Array.isArray(ids) ? ids : []).reduce((count, id) => count + Number(referenceFileById(id)?.kind === kind), 0)])); }
function referencePromptMentionMode(target=state.referenceTarget) {
  return target === 'image' ? Boolean(imagePromptMentionRequest) : target === 'video' ? Boolean(videoPromptMentionRequest) : false;
}
function referenceDialogLimitIds(target=state.referenceTarget) {
  const selected = Array.isArray(state.dialogSelection) ? state.dialogSelection : [];
  if (!referencePromptMentionMode(target)) return selected;
  return [...state.refs[target], ...selected.filter(id => !state.refs[target].includes(id))];
}
function normalizeVideoReferenceIds(ids, modelId=$('#videoModel')?.value) {
  const limits = referenceLimits(modelId);
  const allowedKinds = referenceFileKinds(modelId);
  const counts = { image:0, video:0, audio:0 };
  const selected = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const file = referenceFileById(id);
    if (!file || !allowedKinds.has(file.kind) || selected.length >= Number(limits.total || 0)) continue;
    if (counts[file.kind] >= Number(limits[file.kind] || 0)) continue;
    selected.push(id);
    counts[file.kind] += 1;
  }
  return selected;
}
function desktopMediaKind(item) {
  const mimeType = String(item?.mimeType || '').toLowerCase();
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return '';
}
async function verifyImportedImagePreview(url) {
  if (!url) throw new Error('图片无法读取，请重新选择原图');
  const preview = new Image();
  preview.src = url;
  try { await preview.decode(); }
  catch { throw new Error('图片无法读取或解码，请确认原图能正常打开后重新导入'); }
}
async function desktopImportToContext(context, { multiple = true, maxFiles = Infinity } = {}) {
  const bridge = window.guguDesktop;
  if (!bridge?.media?.chooseAndImport) throw new Error('上传功能暂时未准备好，请重启客户端后再试');
  const imported = await bridge.media.chooseAndImport({ multiple });
  if (!imported.length) return [];
  const inDialog = context === 'reference';
  const canvasOnly = context === 'director-canvas';
  // Importing only copies files into the local library. Files are uploaded
  // later, when a generation or a sent message actually needs them.
  const localOnly = !inDialog && !canvasOnly;
  const isFrame = inDialog && state.referenceTarget === 'video-frame';
  const isVideoReference = inDialog && state.referenceTarget === 'video';
  const allowedKinds = inDialog ? (isFrame ? new Set(['image']) : referenceFileKinds()) : canvasOnly ? new Set(['image', 'video']) : new Set(['image', 'video', 'audio']);
  const limits = isFrame ? { image: 1, video: 0, audio: 0, total: 1 } : isVideoReference ? referenceLimits() : imageReferenceLimits(state.referenceTarget);
  const allowedKindText = [...allowedKinds].map(kind => kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频').join('、');
  let localImported = 0;
  let localAdded = 0;
  let selected = 0;
  const processedFiles = [];
  for (const item of imported) {
    if (processedFiles.length >= maxFiles) { toast(`一次最多添加 ${maxFiles} 个文件`); break; }
    if (item.error) { if (canRemoveImportedLocalAsset(item)) void bridge.media.removeLocal(item.id).catch(()=>{}); toast(`${item.filePath || '文件'} 导入失败：${item.error}`); continue; }
    const kind = desktopMediaKind(item);
    const discardImported = () => { if (canRemoveImportedLocalAsset(item)) void bridge.media.removeLocal(item.id).catch(error => console.warn('[desktop] 清理非法导入失败', error)); };
    // Audio for music may be up to 50 MB; video model references stay at 25 MB.
    const sizeLimitMb = kind === 'image' ? 20 : kind === 'audio' && !isVideoReference ? 50 : 25;
    if (item.size > sizeLimitMb * 1024 * 1024) {
      discardImported();
      toast(`${item.name || '文件'} 超过 ${sizeLimitMb} MB`);
      continue;
    }
    if (!kind || ((inDialog || canvasOnly) && (!allowedKinds.has(kind) || (inDialog && limits[kind] <= 0)))) {
      discardImported();
      toast(`${item.name || '文件'} 类型不支持，请选择${allowedKindText}文件`);
      continue;
    }
    const selectedCounts = inDialog ? videoReferenceCounts(referenceDialogLimitIds()) : null;
    if (inDialog && selectedCounts[kind] >= Number(limits[kind] || 0)) {
      discardImported();
      toast(`最多选择 ${limits[kind]} 个${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}`);
      continue;
    }
    let job=null;
    try {
      const previewUrl=await bridge.media.url(item.id).catch(()=> '');
      if (canvasOnly) {
        if (!previewUrl) throw new Error('素材预览失败，请重新选择');
        processedFiles.push({
          ...item,
          url: previewUrl,
          previewUrl,
          localId: item.id,
          localOnly: true,
          localStatus: 'saved',
          remoteStatus: 'local_only',
        });
        localImported += 1;
        continue;
      }
      if (kind === 'image') await verifyImportedImagePreview(previewUrl);
      const localFile = desktopScope.localAsset({ ...item, url:previewUrl });
      if (localFile) mediaController.mergeLocalAssets([localFile]);
      if (localOnly) {
        if (!localFile) throw new Error('素材预览失败，请重新选择');
        processedFiles.push(localFile);
        localAdded += 1;
        continue;
      }
      job=createUploadJob({ name:item.name, size:item.size, type:item.mimeType }, context, { previewUrl, mimeType:item.mimeType, deferUpload:inDialog, localAssetId:item.id, removeLocalOnDiscard:!item.reused });
      if (inDialog) {
        if (!autoSelectUploadedReference(pendingReferenceFile(job), kind, job)) throw new Error('参考素材数量已达到上限');
        job.selected=true; job.label='已选择'; projectPendingReferenceToCreation(job); selected+=1;
        processedFiles.push(pendingReferenceFile(job));
        continue;
      }
    } catch (error) {
      console.warn('[desktop] 导入素材处理失败', { assetId:item.id, name:item.name, stage:job ? 'reference' : 'preview', message:error.message });
      if (job) failUploadJob(job,error);
      toast(`${item.name || '文件'} ${inDialog ? '添加到参考素材' : '添加'}失败：${error.message}`);
    }
  }
  renderReferenceDialog(); resetReferenceDialogScroll(); renderReferences();
  await loadFiles({ background:inDialog || localOnly });
  if (localImported) toast(`${localImported} 个素材已添加到画布`);
  if (localAdded && context !== 'director-chat') toast(`已添加 ${localAdded} 个素材`);
  if (selected) toast(`${selected} 个参考素材已添加`);
  return processedFiles;
}
function openUploadPicker(context) {
  void desktopImportToContext(context).catch(error => toast(`导入素材失败：${error.message}`));
}
async function pickAndUploadDramaImage({ context='professional' } = {}) {
  const files = await desktopImportToContext(context, { multiple:false });
  return files.find(file => file?.kind === 'image') || null;
}
async function pickAndUploadDramaAsset({ context='professional-project', multiple=false } = {}) {
  const files = await desktopImportToContext(context, { multiple });
  return multiple ? files : files[0] || null;
}
// Saves media held in memory (pasted or edited canvas images, files picked in
// the browser) into the local library. Returns null on clients without this
// ability so callers can keep their previous behaviour.
async function importLocalMedia({ name, blob }) {
  const media = window.guguDesktop?.media;
  if (!media?.importBytes || !blob) return null;
  const item = await media.importBytes({ name, bytes:new Uint8Array(await blob.arrayBuffer()) });
  const file = desktopScope.localAsset({ ...item, url:await media.url(item.id) });
  if (file) mediaController.mergeLocalAssets([file]);
  return file;
}
async function registerCanvasFile(file) {
  const requestAccount=accountScope.snapshot();
  const existing=fileById(file.id);
  if(existing?.localStatus==='saved')return existing;
  mediaController.mergeStateFiles([file]);
  notifyUploadSurfaceChanged();
  if(window.guguDesktop&&!file.localOnly&&file.localStatus!=='saved'){
    try{await mediaController.hydrateDesktopAsset(file);}
    catch(error){
      // One expired file must not stop the rest of the canvas from being saved,
      // or be tried again after every canvas change.
      if(!error.unavailable)throw error;
      if(accountScope.isCurrent(requestAccount))toast(error.userMessage||error.message);
      return accountScope.isCurrent(requestAccount)?fileById(file.id)||file:null;
    }
    if(!accountScope.isCurrent(requestAccount))return null;
  }
  if(!accountScope.isCurrent(requestAccount))return null;
  await loadFiles({background:true});
  if(!accountScope.isCurrent(requestAccount))return null;
  notifyUploadSurfaceChanged();
  return fileById(file.id)||file;
}
function pickAndImportDramaCanvasAsset({ music = false, chat = false, generation = false, projectAssets = false, multiple = false, maxFiles = 30 } = {}) {
  return new Promise(resolve => {
    if (!$('#referenceDialog')) { resolve(null); return; }
    if (canvasAssetRequest) canvasAssetRequest.resolve(null);
    canvasAssetRequest = { resolve, music, projectAssets, chat:chat||generation||projectAssets, generation, multiple:!generation&&multiple, limit:!generation&&multiple?(chat?Math.max(1,Math.min(30,maxFiles)):Infinity):1 };
    openReferenceDialog('canvas');
  });
}
$('#uploadButton').onclick = () => openUploadPicker('library');
function videoGenerationParameters(modelId=$('#videoModel')?.value) {
  const modes = videoModelModes(modelId);
  const mode = resolveVideoGenerationType(modelId, modes);
  return { mode, parameters: videoModelParameters(modelId, mode) };
}
function videoHasImages() {
  return state.refs.video.length > 0 || Boolean(state.videoFrames.first || state.videoFrames.last);
}
function resolveVideoGenerationType(modelId=$('#videoModel')?.value, modes=videoModelModes(modelId)) {
  const supportsText = modes.some(item => item.generationType === 'TEXT');
  const supportsReference = modes.some(item => item.generationType === 'REFERENCE');
  const supportsFirstLast = modes.some(item => item.generationType === 'FIRST&LAST');
  // 普通视频页不再让用户直接选择模式：无图默认文生视频；有图默认参考图。
  // 只有同时支持参考图和首尾帧的模型，才保留用户通过切换按钮选择的首尾帧状态。
  if (supportsReference && supportsFirstLast && state.videoGenerationType === 'FIRST&LAST') return 'FIRST&LAST';
  if (!videoHasImages()) return supportsText ? 'TEXT' : supportsReference ? 'REFERENCE' : modes[0]?.generationType || 'TEXT';
  if (supportsReference) return 'REFERENCE';
  return supportsFirstLast ? 'FIRST&LAST' : supportsText ? 'TEXT' : modes[0]?.generationType || 'TEXT';
}
function videoReferenceLimit() {
  return referenceLimits().total || 0;
}
function referenceCapabilityText(limits=referenceLimits()) {
  const parts = [['image', '图片'], ['video', '视频'], ['audio', '音频']].filter(([kind]) => Number(limits[kind] || 0) > 0).map(([kind, label]) => `${label} ${limits[kind]} 个`);
  return parts.length ? `可选择 ${parts.join('、')}，共 ${limits.total} 项` : '暂时无法添加参考素材';
}
// Models that take frames but no reference elements show the frame slots even
// before an image is chosen, so a first frame can be added from the start.
function videoTakesFramesOnly(modelId=$('#videoModel')?.value) {
  return supportsVideoFirstLast(modelId) && !supportsVideoMode('REFERENCE', modelId);
}
function videoShowsFrameSlots(mode=videoGenerationParameters().mode) {
  return mode === 'FIRST&LAST' || videoTakesFramesOnly();
}
// Images handed to a frames-only model fill its empty first and last frame
// slots in order; such a model takes no other reference material.
function adoptVideoReferencesAsFrames() {
  if (!videoTakesFramesOnly() || !state.refs.video.length) return;
  const images = state.refs.video.filter(id => referenceFileById(id)?.kind === 'image');
  for (const key of ['first', 'last']) if (!state.videoFrames[key] && images.length) state.videoFrames[key] = images.shift();
  state.refs.video = [];
  pruneVideoPromptMentionsToReferences();
}
function renderVideoGenerationMode() {
  const toggle = $('#videoModeToggle');
  const label = $('#videoReferenceLabel');
  const hint = $('#videoReferenceHint');
  if (!toggle || !label) return;
  const limits = referenceLimits();
  const dualModeModel = supportsVideoMode('REFERENCE') && supportsVideoFirstLast();
  const { mode } = videoGenerationParameters();
  const firstLast = mode === 'FIRST&LAST';
  const frameSlots = videoShowsFrameSlots(mode);
  label.classList.remove('hidden');
  label.textContent = frameSlots ? '首尾帧' : '参考素材';
  if (hint) hint.textContent = frameSlots && !dualModeModel ? '可只上传首帧，也可同时上传首帧和尾帧' : firstLast ? '上传两张图分别代表控制视频的首尾画面' : referenceCapabilityText(limits);
  toggle.classList.toggle('hidden', !dualModeModel);
  if (!dualModeModel) {
    toggle.onclick = null;
    return;
  }
  const alternate = firstLast ? '参考素材' : '首尾帧';
  toggle.innerHTML = `<span class="video-mode-switch" aria-hidden="true">⇄</span><span>${alternate}</span>`;
  toggle.setAttribute('aria-label', `当前为${label.textContent}，点击切换为${alternate}`);
  toggle.setAttribute('aria-pressed', String(firstLast));
  toggle.onclick = () => setVideoGenerationType(firstLast ? 'REFERENCE' : 'FIRST&LAST');
  toggle.disabled = false;
}
function renderVideoFrameSlots() {
  const container = $('#videoReferences');
  if (!container) return;
  const frame = (key, label, hint) => {
    const file = referenceFileById(state.videoFrames[key]);
    return file
      ? `<figure class="video-frame-slot filled">${referenceMediaMarkup(file, file.name)}<figcaption>${label}</figcaption><button type="button" class="remove-ref" data-video-frame-remove="${key}" aria-label="移除${label}">×</button></figure>`
      : `<button type="button" class="video-frame-slot" data-video-frame="${key}"><span>＋</span><b>${label}</b><small>${hint}</small></button>`;
  };
  container.innerHTML = frame('first', '首帧', '上传首帧图片') + '<span class="video-frame-transition" aria-hidden="true">→</span>' + frame('last', '尾帧', '上传尾帧图片');
  container.classList.add('video-frame-strip');
  container.querySelectorAll('[data-video-frame]').forEach(button => button.onclick = () => openVideoFrameDialog(button.dataset.videoFrame));
  container.querySelectorAll('[data-video-frame-remove]').forEach(button => button.onclick = () => { const id=state.videoFrames[button.dataset.videoFrameRemove]; state.videoFrames[button.dataset.videoFrameRemove] = ''; if (pendingReferenceJob(id)) removeUploadJob(id); renderReferences(); });
}
function renderReferences() {
  adoptVideoReferencesAsFrames();
  const { mode } = videoGenerationParameters();
  const limits = referenceLimits();
  const canAddVideoReference = supportsVideoMode('REFERENCE') && limits.total > 0;
  if (mode !== 'FIRST&LAST') {
    state.refs.video = normalizeVideoReferenceIds(state.refs.video);
    pruneVideoPromptMentionsToReferences();
  }
  state.refs.image = normalizeImageReferenceIds(state.refs.image);
  pruneImagePromptMentionsToReferences();
  if (linkImagePromptTextMentions().ids.length) { syncImagePromptMentionsFromEditor(); syncImagePromptState(); }
  if (linkVideoPromptTextMentions().ids.length) { syncVideoPromptMentionsFromEditor(); syncVideoPromptState(); }
  if (state.videoFrames.first && !referenceFileById(state.videoFrames.first)) state.videoFrames.first = '';
  if (state.videoFrames.last && !referenceFileById(state.videoFrames.last)) state.videoFrames.last = '';
  const imageSelected = state.refs.image.map(id => referenceFileById(id)).filter(Boolean);
  const imageReferences = $('#imageReferences');
  const strip = (files, target, label, limit) => files.map(file => `<div class="reference-thumb${file.pendingUpload ? ' pending-reference-thumb' : ''}">${referenceMediaMarkup(file, file.name)}${file.pendingUpload ? '<small>待上传</small>' : ''}<button type="button" class="remove-ref" data-target="${target}" data-id="${file.id}" aria-label="移除${label}">×</button></div>`).join('') + (files.length < limit ? `<button class="add-reference pick-reference" aria-label="添加${label}" data-target="${target}" type="button"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>添加</span></button>` : '');
  if (imageReferences) imageReferences.innerHTML = strip(imageSelected, 'image', '参考图', Infinity);
  syncMidjourneyReferenceHint();
  state.refs.style = normalizeStyleReferenceIds(state.refs.style);
  const styleReferences = $('#imageStyleReferences');
  if (styleReferences) styleReferences.innerHTML = strip(state.refs.style.map(id => referenceFileById(id)).filter(Boolean), 'style', '风格参考图', midjourneyStyleImageLimit);
  const videoReferenceHead = $('#videoReferenceLabel')?.closest('.reference-head');
  const videoReferences = $('#videoReferences');
  videoReferenceHead?.classList.remove('hidden');
  videoReferences?.classList.remove('hidden');
  if (videoShowsFrameSlots(mode)) {
    if (videoReferences) renderVideoFrameSlots();
  } else if (videoReferences) {
    const selected = state.refs.video.map(id => referenceFileById(id)).filter(Boolean);
    videoReferences.classList.remove('video-frame-strip');
    videoReferences.innerHTML = selected.map((file, index) => `<div class="reference-thumb reference-${file.kind}${file.pendingUpload ? ' pending-reference-thumb' : ''}">${referenceMediaMarkup(file, file.name)}${file.pendingUpload ? '<small>待上传</small>' : ''}<button type="button" class="remove-ref" data-target="video" data-index="${index}" data-id="${file.id}" aria-label="移除参考素材">×</button></div>`).join('') + (canAddVideoReference ? `<button class="add-reference pick-reference" data-target="video" type="button"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>添加</span></button>` : `<button class="add-reference" type="button" disabled><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>不支持</span></button>`);
  }
  $$('.pick-reference').forEach(button => button.onclick = () => openReferenceDialog(button.dataset.target));
  $$('.remove-ref[data-target]').forEach(button => button.onclick = () => {
    const id=button.dataset.id;
    const target=button.dataset.target;
    if (target === 'video') state.refs.video.splice(Number(button.dataset.index), 1);
    else state.refs[target] = state.refs[target].filter(item => item !== id);
    if (target === 'image' && !state.refs.image.includes(id)) removeImagePromptMentionNodes(id);
    if (target === 'video' && !state.refs.video.includes(id)) removeVideoPromptMentionNodes(id);
    if (!Object.values(state.refs).some(ids => ids.includes(id)) && pendingReferenceJob(id)) removeUploadJob(id);
    if (!videoHasImages()) state.videoGenerationType = 'TEXT';
    renderReferences();
  });
  renderVideoGenerationMode();
  syncVideoModelParameters();
}
function setVideoGenerationType(type) {
  if (!supportsVideoMode(type) || !['REFERENCE', 'FIRST&LAST'].includes(type)) return;
  const current = state.videoGenerationType === 'FIRST&LAST' ? 'FIRST&LAST' : (videoHasImages() ? 'REFERENCE' : videoGenerationParameters().mode);
  if (type === 'FIRST&LAST') {
    if (state.videoPromptMentions.length) return toast('创作描述中已引用参考素材，请先移除后再使用首尾帧');
    const imageRefs = state.refs.video.filter(id => referenceFileById(id)?.kind === 'image');
    const [first, last] = imageRefs.slice(0, 2);
    state.videoFrames = { first: first || '', last: last || '' };
  } else if (current === 'FIRST&LAST') {
    state.refs.video = normalizeVideoReferenceIds([state.videoFrames.first, state.videoFrames.last, ...state.refs.video]);
    state.videoFrames = { first:'', last:'' };
  }
  state.videoGenerationType = type;
  renderReferences();
}
function cleanupUncommittedReferenceJobs() {
  const committed = new Set([...state.refs.image, ...state.refs.video, ...state.refs.style, state.videoFrames.first, state.videoFrames.last].filter(Boolean));
  state.uploadJobs.filter(job => job.context === 'reference' && job.deferUpload && !job.assetId && !job.inUse && !committed.has(job.id)).map(job => job.id).forEach(removeUploadJob);
}
function restoreReferenceDialogOriginal() {
  if (!referenceDialogOriginal) return;
  if (referenceDialogOriginal.target === 'video-frame') state.videoFrames[referenceDialogOriginal.frame] = referenceDialogOriginal.value || '';
  else if (['image','video','style'].includes(referenceDialogOriginal.target)) state.refs[referenceDialogOriginal.target] = [...referenceDialogOriginal.value];
}
function refreshReferenceLibrary() {
  const version=++referenceLibraryRequest,requestAccount=accountScope.snapshot();
  void loadReferenceFiles().then(()=>{
    if(version===referenceLibraryRequest&&accountScope.isCurrent(requestAccount)&&$('#referenceDialog')?.open)renderReferenceDialog();
  }).catch(error=>{
    if(version===referenceLibraryRequest&&accountScope.isCurrent(requestAccount)&&$('#referenceDialog')?.open)toast(error.message||'素材加载失败，请重试');
  });
}
function openReferenceDialog(target, { mentionRequest = null } = {}) {
  const isCanvas = target === 'canvas';
  if (target === 'video' && !$('#videoModel').value) return toast('请先选择视频模型');
  if (target === 'video' && !supportsVideoMode('REFERENCE')) return toast('这个视频暂时不能添加参考素材');
  if (target === 'video' && videoGenerationParameters().mode === 'FIRST&LAST') return toast('请分别选择首帧和尾帧图片');
  referenceDialogCommitted=false;
  referenceDialogOriginal=isCanvas ? { target:'canvas', value:[] } : { target, value:[...state.refs[target]] };
  imagePromptMentionRequest = target === 'image' ? mentionRequest : null;
  videoPromptMentionRequest = target === 'video' ? mentionRequest : null;
  const promptMentionMode = ['image', 'video'].includes(target) && Boolean(mentionRequest);
  state.referenceTarget = target; state.videoFrameTarget = ''; state.referenceKind = 'all'; state.dialogSelection = isCanvas || promptMentionMode ? [] : [...state.refs[target]]; renderReferenceDialog(); $('#referenceDialog').showModal(); resetReferenceDialogScroll();
  refreshReferenceLibrary();
}
function openVideoFrameDialog(frame) {
  if (!supportsVideoFirstLast()) return;
  referenceDialogCommitted=false;
  referenceDialogOriginal={ target:'video-frame', frame, value:state.videoFrames[frame] || '' };
  imagePromptMentionRequest = null;
  videoPromptMentionRequest = null;
  state.referenceTarget = 'video-frame'; state.videoFrameTarget = frame; state.referenceKind = 'all'; state.dialogSelection = state.videoFrames[frame] ? [state.videoFrames[frame]] : []; renderReferenceDialog(); $('#referenceDialog').showModal(); resetReferenceDialogScroll();
  refreshReferenceLibrary();
}
function closeReferenceDialog() { imagePromptMentionRequest = null; videoPromptMentionRequest = null; $('#referenceDialog').close(); }
$('#closeReference').onclick = $('#cancelReference').onclick = closeReferenceDialog;
$('#referenceDialog').addEventListener('close', () => {
  const audio=$('#musicChoicePlayer');
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
});
$('#musicChoicePlayer').onplay=()=>$$('.music-ref audio,#generationGrid audio').forEach(audio=>audio.pause());
$('#referenceDialog').addEventListener('close', () => { const request = canvasAssetRequest; if (!referenceDialogCommitted) { restoreReferenceDialogOriginal(); cleanupUncommittedReferenceJobs(); renderReferences(); } referenceDialogCommitted=false; referenceDialogOriginal=null; imagePromptMentionRequest = null; videoPromptMentionRequest = null; if (request) { canvasAssetRequest=null; request.resolve(null); } });
$('#confirmReference').onclick = () => {
  if (state.referenceTarget === 'canvas') {
    const request = canvasAssetRequest;
    const files = state.dialogSelection.map(referenceFileById).filter(file => file && (request?.chat ? ['image', 'video', 'audio'] : ['image', 'video']).includes(file.kind)).slice(0,request?.limit||1);
    canvasAssetRequest = null;
    referenceDialogCommitted = true;
    $('#referenceDialog').close();
    request?.resolve(request.multiple ? files : files[0] || null);
    return;
  }
  const pendingCount = state.dialogSelection.filter(id => pendingReferenceJob(id)?.deferUpload).length;
  const mentionRequest = state.referenceTarget === 'image' ? imagePromptMentionRequest : state.referenceTarget === 'video' ? videoPromptMentionRequest : null;
  if (state.referenceTarget === 'video-frame') state.videoFrames[state.videoFrameTarget] = state.dialogSelection[0] || '';
  else if (mentionRequest) {
    state.refs[state.referenceTarget] = state.referenceTarget === 'image'
      ? normalizeImageReferenceIds([...state.refs.image, ...state.dialogSelection])
      : normalizeVideoReferenceIds([...state.refs.video, ...state.dialogSelection.filter(id => !state.refs.video.includes(id))]);
  } else state.refs[state.referenceTarget] = [...state.dialogSelection];
  let insertion = null;
  if (mentionRequest) insertion = state.referenceTarget === 'image'
    ? insertImagePromptMentions(state.dialogSelection, mentionRequest)
    : insertVideoPromptMentions(state.dialogSelection, mentionRequest);
  else { imagePromptMentionRequest = null; videoPromptMentionRequest = null; }
  cleanupUncommittedReferenceJobs();
  referenceDialogCommitted=true;
  renderReferences(); $('#referenceDialog').close();
  if (pendingCount) toast(`已添加 ${pendingCount} 个素材`);
  if (insertion) restoreVideoPromptFocus(insertion.editor, insertion.range);
};
async function uploadCanvasDialogAsset() {
  try {
    const request=canvasAssetRequest,chat=Boolean(request?.chat);
    const remaining=request?.multiple?request.limit-state.dialogSelection.length:1;
    if(remaining<=0){toast(`一次最多添加 ${request?.limit||1} 个文件`);return;}
    const files = await desktopImportToContext(chat?'director-chat':'director-canvas', { multiple:Boolean(request?.multiple), maxFiles:remaining });
    if(canvasAssetRequest!==request)return;
    if (request?.music && files.some(file=>file.kind !== 'audio')) return toast('请选择音频文件');
    const valid=files.filter(item => item && (chat?['image','video','audio']:['image','video']).includes(item.kind));
    if (!valid.length) return;
    const ids=new Set(valid.map(file=>file.id));
    state.files = [...valid, ...state.files.filter(item => !ids.has(item.id))];
    state.dialogSelection = [...new Set([...(request?.multiple?state.dialogSelection:[]),...ids])].slice(0,request?.limit||1);
    renderReferenceDialog();
  } catch (error) {
    toast(`导入素材失败：${error.message}`);
  }
}
$('#dialogUpload').onclick = () => state.referenceTarget === 'canvas' ? void uploadCanvasDialogAsset() : openUploadPicker('reference');

function audioCoverMarkup(file) { return `<div class="reference-audio-cover" aria-hidden="true"><b>♫</b><small>AUDIO</small>${musicCoverImage(musicCoverForAsset(file))}</div>`; }
function referenceMediaMarkup(file, displayName = file.name) {
  if (file.pendingUpload) return uploadJobMediaMarkup(file);
  if (file.kind === 'image') return assetImageMarkup(file, displayName);
  if (file.kind === 'video') return videoPreviewMarkup(file);
  return audioCoverMarkup(file);
}
function resetReferenceDialogScroll() {
  const dialog = $('#referenceDialog');
  const grid = $('#referenceGrid');
  if (dialog) dialog.scrollTop = 0;
  if (grid) grid.scrollTop = 0;
}
function renderReferenceDialog() {
  const isMusic=Boolean(canvasAssetRequest?.music);
  const isChat=Boolean(canvasAssetRequest?.chat);
  const isProjectAssets=Boolean(canvasAssetRequest?.projectAssets);
  const isCanvas = state.referenceTarget === 'canvas';
  const isFrame = state.referenceTarget === 'video-frame';
  const isVideo = state.referenceTarget === 'video';
  const promptMentionMode = ['image', 'video'].includes(state.referenceTarget) && Boolean(isVideo ? videoPromptMentionRequest : imagePromptMentionRequest);
  const canvasLimit=canvasAssetRequest?.limit||1;
  const limits = isCanvas ? { image: canvasLimit, video: canvasLimit, audio: isChat?canvasLimit:0, total: canvasLimit } : isFrame ? { image: 1, video: 0, audio: 0, total: 1 } : isVideo ? referenceLimits() : imageReferenceLimits(state.referenceTarget);
  const allowedKinds = isMusic ? new Set(['audio']) : isCanvas ? new Set(isChat?['image','video','audio']:['image','video']) : isFrame ? new Set(['image']) : isVideo ? referenceFileKinds() : new Set(['image']);
  if (state.referenceKind !== 'all' && !allowedKinds.has(state.referenceKind)) state.referenceKind = 'all';
  const visibleKind = state.referenceKind;
  state.dialogSelection = state.dialogSelection.filter(id => { const file=referenceFileById(id); return file && allowedKinds.has(file.kind); });
  const limitSelectionIds = referenceDialogLimitIds(state.referenceTarget);
  const selectedFiles = limitSelectionIds.map(id => referenceFileById(id)).filter(Boolean);
  const counts = Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, selectedFiles.filter(file => file.kind === kind).length]));
  const totalSelected = limitSelectionIds.length;
  $('#referenceDialog h2').textContent = isMusic ? '选择参考音频' : isCanvas ? (isProjectAssets?'添加项目资产':canvasAssetRequest?.generation?'添加参考素材':isChat?'添加对话附件':'添加画布素材') : isFrame ? `选择${state.videoFrameTarget === 'first' ? '首帧' : '尾帧'}图片` : promptMentionMode ? '选择要引用的素材' : state.referenceTarget === 'style' ? '选择风格参考图' : '选择参考素材';
  $('#referenceDialog .dialog-help').textContent = isMusic ? '选择一段音乐，或上传本地音频，最大 50 MB。' : isCanvas ? (isProjectAssets?'选择图片、视频或音频，也可以直接上传文件。':canvasAssetRequest?.generation?'选择一份图片、视频或音频作为参考，也可以直接上传文件。':isChat?`选择要发送的图片、视频或音频，最多添加 ${canvasLimit} 个，也可以直接上传文件。`:'选择要放到画布上的图片或视频，也可以直接上传文件。') : isFrame ? '选择一张图片作为视频画面，单张不超过 20 MB。' : `${promptMentionMode ? '选择后会放入创作描述中。' : ''}${referenceCapabilityText(limits)}；${isVideo ? '图片不超过 20 MB，视频或音频不超过 25 MB' : '单张图片不超过 20 MB'}。`;
  $('#dialogUpload').innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg><span>${isCanvas ? '上传文件' : isFrame ? '上传首尾帧图片' : '上传素材'}</span>`;
  $('#selectionCount').textContent = isCanvas ? (Number.isFinite(canvasLimit)?`已选择 ${totalSelected} / ${canvasLimit}`:`已选择 ${totalSelected} 个`) : isFrame ? `已选择 ${totalSelected} / 1` : `已选择 ${totalSelected} / ${limits.total}（图片 ${counts.image}、视频 ${counts.video}、音频 ${counts.audio}）`;
  const confirmLabel = isMusic ? '使用此音频' : isCanvas ? (isProjectAssets?'添加资产':canvasAssetRequest?.generation?'使用此素材':isChat?'添加到对话':'添加到画布') : isFrame ? '使用此图片' : promptMentionMode ? '插入并使用所选素材' : '使用所选素材';
  $('#confirmReference').textContent = confirmLabel;
  $('#confirmReference').disabled = isMusic && !selectedFiles.length;
  $('#referenceDialog').classList.toggle('music-picker',isMusic);
  const audio=$('#musicChoicePlayer');
  const choice=isMusic && selectedFiles[0]?.url;
  audio.hidden=!choice;
  if (!choice) audio.pause();
  else if (audio.getAttribute('src')!==choice) audio.src=choice;
  const kindLabels = { all:'全部', image:'图片', video:'视频', audio:'音频' };
  const uploadContext = isCanvas ? (isChat?'director-chat':'director-canvas') : 'reference';
  // A local copy already uploaded for reference is listed once; keep it visible only while it is still selected.
  const listedFileIds = new Set(withoutSupersededLocalFiles(state.files).map(file => file.id));
  const pickerFiles = state.files.filter(file => listedFileIds.has(file.id) || state.dialogSelection.includes(file.id));
  const kindCounts = Object.fromEntries(['image', 'video', 'audio'].map(kind => [kind, pickerFiles.filter(file => file.localStatus !== 'missing' && allowedKinds.has(file.kind) && file.kind === kind).length + state.uploadJobs.filter(job => job.context === uploadContext && !job.deferUpload && allowedKinds.has(job.kind) && job.kind === kind).length]));
  $('#referenceKindFilter').hidden = isMusic;
  $('#referenceKindFilter').innerHTML = [['all', '全部'], ...['image', 'video', 'audio'].filter(kind => allowedKinds.has(kind)).map(kind => [kind, kindLabels[kind]])].map(([kind, label]) => `<button type="button" role="tab" class="${visibleKind === kind ? 'active' : ''}" data-reference-kind="${kind}" aria-selected="${visibleKind === kind}"><span>${label}</span><small>${kind === 'all' ? kindCounts.image + kindCounts.video + kindCounts.audio : kindCounts[kind]}</small></button>`).join('');
  $$('#referenceKindFilter [data-reference-kind]').forEach(button => button.onclick = () => { state.referenceKind = button.dataset.referenceKind; renderReferenceDialog(); });
  const uploadJobs = state.uploadJobs.filter(job => job.context === uploadContext);
  const pendingJobs = uploadJobs.filter(job => job.deferUpload && allowedKinds.has(job.kind) && (visibleKind === 'all' || job.kind === visibleKind));
  const uploadingAssetIds = new Set(uploadJobs.map(job => job.assetId).filter(Boolean));
  const pendingMarkup = pendingJobs.map(job => {
    const file=pendingReferenceFile(job); const selected=state.dialogSelection.includes(job.id); const status=job.status === 'failed' ? '素材不可用，请重新选择' : '已选择';
    return `<button class="reference-option pending-reference-option ${selected ? 'selected' : ''} ${job.status === 'failed' ? 'failed' : ''}" data-id="${esc(job.id)}" type="button">${referenceMediaMarkup(file, file.name)}<span>${esc(file.name)}<small>${esc(status)}</small></span><i>✓</i></button>`;
  }).join('');
  const uploadMarkup = uploadJobs.filter(job => !job.deferUpload && (visibleKind === 'all' || job.kind === visibleKind)).map(job => uploadJobCard(job, 'reference')).join('');
  const pendingLocalAssetIds = new Set(pendingJobs.map(job => job.localAssetId).filter(Boolean));
  const files = sortFilesByRecency(pickerFiles.filter(file => file.localStatus !== 'missing' && allowedKinds.has(file.kind) && (visibleKind === 'all' || file.kind === visibleKind) && (file.localOnly ? Boolean(window.guguDesktop) && !pendingLocalAssetIds.has(file.localId || file.id) : !uploadingAssetIds.has(file.id))));
  const fileMarkup = isMusic ? files.map(file=>{
    const selected=state.dialogSelection.includes(file.id);
    const duration=file.duration ? trackTime(file.duration) : '';
    const size=file.size ? (file.size/1024**2).toFixed(1)+' MB' : '';
    return `<button type="button" class="reference-option${selected?' selected':''}" aria-pressed="${selected}" data-id="${esc(file.id)}"><span title="${esc(file.name)}">${esc(file.name)}</span><small>${[duration,size].filter(Boolean).join(' · ')}</small></button>`;
  }).join('') : files.map(file => `<button class="reference-option ${state.dialogSelection.includes(file.id) ? 'selected' : ''}" data-id="${file.id}" type="button">${referenceMediaMarkup(file, file.name)}<span>${esc(file.name)}</span><i>✓</i></button>`).join('');
  const grid = $('#referenceGrid');
  const activeUploads = uploadJobs.filter(job => !job.deferUpload && (visibleKind === 'all' || job.kind === visibleKind));
  const contentKey = JSON.stringify([isCanvas, pendingMarkup, fileMarkup, activeUploads.map(job => [job.id, job.kind, job.previewUrl, job.name])]);
  if (grid.dataset.referenceContentKey !== contentKey || !grid.childElementCount) {
    grid.innerHTML = pendingMarkup + uploadMarkup + (fileMarkup || pendingMarkup || uploadMarkup ? fileMarkup : emptyState(isMusic ? '还没有可用音频' : isCanvas ? '文件库中没有可用素材' : '没有可用参考素材', isMusic ? '选择本地音乐开始创作。' : isCanvas ? '先上传一张图片或视频到文件库。' : '先上传可用的图片、视频或音频。'));
    grid.dataset.referenceContentKey = contentKey;
  }
  renderUploadJobCards(grid, activeUploads, 'reference', pendingJobs.length);
  $$('.reference-option').forEach(button => button.onclick = () => {
    let id = button.dataset.id;
    let file = referenceFileById(id);
    if (!file) {
      const local = state.files.find(item => item.id === id && item.localOnly);
      if (!local) return;
      const localAssetId = local.localId || local.id;
      const existingJob = state.uploadJobs.find(job => job.context === 'reference' && job.deferUpload && job.localAssetId === localAssetId);
      const job = existingJob || createUploadJob({ name:local.name, size:local.size, type:local.mimeType }, 'reference', { previewUrl:local.url, mimeType:local.mimeType, deferUpload:true, localAssetId });
      id = job.id; file = pendingReferenceFile(job);
    }
    if (!file || !allowedKinds.has(file.kind)) return toast('该素材不符合当前创作模式');
    if (state.dialogSelection.includes(id)) {
      state.dialogSelection = state.dialogSelection.filter(item => item !== id);
      if (pendingReferenceJob(id)) {
        if (state.referenceTarget === 'video-frame' && state.videoFrames[state.videoFrameTarget] === id) state.videoFrames[state.videoFrameTarget] = '';
        else if (['image','video','style'].includes(state.referenceTarget)) state.refs[state.referenceTarget] = state.refs[state.referenceTarget].filter(item => item !== id);
      }
    } else {
      if (isMusic) { state.dialogSelection = [id]; renderReferenceDialog(); return; }
      const alreadyReferenced = promptMentionMode && state.refs[state.referenceTarget].includes(id);
      if (!alreadyReferenced && totalSelected >= limits.total) return toast(`参考素材最多选择 ${limits.total} 个`);
      if (!alreadyReferenced && (counts[file.kind] || 0) >= (limits[file.kind] || 0)) return toast(`参考${file.kind === 'image' ? '图片' : file.kind === 'video' ? '视频' : '音频'}最多选择 ${limits[file.kind] || 0} 个`);
      state.dialogSelection.push(id);
      if (file.pendingUpload) projectPendingReferenceToCreation(pendingReferenceJob(id));
    }
    renderReferenceDialog();
  });
}

function syncSegmentedControl(id) {
  const select = $(`#${id}`);
  const group = $(`.segmented[data-select="${id}"]`);
  if (!select || !group) return;
  group.querySelectorAll('button[data-value]').forEach(button => {
    const selected = button.dataset.value === select.value;
    button.classList.toggle('selected', selected);
    if (button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', String(selected));
  });
}
function syncRatioGridSelection(group, value) {
  if (!group) return;
  const selected = group.querySelector(`button[data-value="${CSS.escape(String(value))}"]`);
  group.querySelectorAll('button[data-value]').forEach(button => {
    const active = button === selected;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-selected', String(active));
  });
  if (selected?.classList.contains('ratio-extra')) {
    selected.classList.remove('hidden');
    group.querySelector('.ratio-more-toggle')?.setAttribute('aria-expanded', 'true');
  }
}
$$('.segmented[data-select]').forEach(group => group.querySelectorAll('button').forEach(button => button.onclick = () => { group.querySelectorAll('button').forEach(x => x.classList.toggle('selected', x === button)); const select = $(`#${group.dataset.select}`); select.value = button.dataset.value; select.dispatchEvent(new Event('change', { bubbles:true })); }));
$$('.ratio-grid').forEach(group => group.querySelectorAll('button[data-value]').forEach(button => button.onclick = () => { const select = $(`#${group.dataset.select}`); if (!select) return; select.value = button.dataset.value; syncRatioGridSelection(group, button.dataset.value); }));
$('.ratio-grid[data-select="imageTuziAspect"]')?.addEventListener('click', event => { if (event.target.closest('button[data-value]')) syncTuziImageParameters(); });
$('.segmented[data-select="imageTuziQuality"]')?.addEventListener('click', event => { if (event.target.closest('button[data-value]')) syncTuziImageParameters(); });
$('#imageMjDraft').addEventListener('change', () => updateImageCost());
renderMidjourneyOptionHints();
$('#imageMjSwitchToEdit')?.addEventListener('click', () => $('.segmented[data-select="imageMjReferenceUse"] button[data-value="edit"]')?.click());
$('.segmented[data-select="imageMjReferenceUse"]')?.addEventListener('click', event => { if (event.target.closest('button[data-value]')) { syncMidjourneyEdit(); updateImageCost(); } });
['imageQuality', 'imageMjResolution'].forEach(name => $(`.segmented[data-select="${name}"]`)?.addEventListener('click', event => { if (event.target.closest('button[data-value]')) updateImageCost(); }));
function bindRatioMoreToggle(toggle, extras) {
  if (!toggle) return;
  toggle.onclick = () => { const opening = toggle.getAttribute('aria-expanded') !== 'true'; toggle.setAttribute('aria-expanded', String(opening)); extras.forEach(button => button.classList.toggle('hidden', !opening && !button.classList.contains('selected'))); };
}
bindRatioMoreToggle($('#moreRatios'), $$('.ratio-grid[data-select="imageSize"] .ratio-extra'));
bindRatioMoreToggle($('#imageTuziMoreRatios'), $$('.ratio-grid[data-select="imageTuziAspect"] .ratio-extra'));
bindRatioMoreToggle($('#imageMjMoreRatios'), $$('.ratio-grid[data-select="imageMjAspect"] .ratio-extra'));
function ratioIcon(value) { const [width, height] = value.split(':').map(Number); const scale = Math.min(27 / width, 22 / height); return `<span class="select-ratio-icon" aria-hidden="true"><i style="width:${Math.round(width*scale)}px;height:${Math.round(height*scale)}px"></i></span>`; }
function resolutionIcon(value) {
  const lineCount = value === '1080p' || value === '4k' ? 4 : value === '720p' ? 3 : 2;
  const detailLines = Array.from({ length: lineCount }, (_, index) => `<path d="M7 ${9 + index * 2.2}h10"/>`).join('');
  return `<span class="select-resolution-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="14" rx="2"/>${detailLines}<path d="M8 21h8"/></svg></span>`;
}
function clockIcon() { return '<span class="select-clock" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7v5l3.5 2"></path></svg></span>'; }
const tuziImageDimensions = Object.freeze({
  '1:1':Object.freeze({ '1k':'1024x1024', '2k':'2048x2048', '4k':'2880x2880' }),
  '2:3':Object.freeze({ '1k':'816x1232', '2k':'1360x2048', '4k':'2352x3520' }),
  '3:2':Object.freeze({ '1k':'1232x816', '2k':'2048x1360', '4k':'3520x2352' }),
  '3:4':Object.freeze({ '1k':'880x1184', '2k':'1552x2080', '4k':'2336x3120' }),
  '4:3':Object.freeze({ '1k':'1184x880', '2k':'2080x1552', '4k':'3120x2336' }),
  '16:9':Object.freeze({ '1k':'1360x768', '2k':'2048x1152', '4k':'3536x1984' }),
  '9:16':Object.freeze({ '1k':'768x1360', '2k':'1152x2048', '4k':'1984x3536' }),
  '1:2':Object.freeze({ '1k':'720x1440', '2k':'1024x2048', '4k':'1920x3840' }),
  '2:1':Object.freeze({ '1k':'1440x720', '2k':'2048x1024', '4k':'3840x1920' }),
  '5:4':Object.freeze({ '1k':'1120x896', '2k':'1920x1536', '4k':'3200x2560' }),
  '4:5':Object.freeze({ '1k':'896x1120', '2k':'1536x1920', '4k':'2560x3200' }),
});
const tuziImageCredits = Object.freeze({ '1k':1, '2k':2, '4k':4 });
function tuziImageSize(aspect=$('#imageTuziAspect')?.value, quality=$('#imageTuziQuality')?.value) {
  return aspect === 'auto' ? 'auto' : tuziImageDimensions[aspect]?.[quality] || tuziImageDimensions['1:1']['1k'];
}
function tuziSelectionForSize(size, quality='1k') {
  const normalizedQuality = Object.hasOwn(tuziImageCredits, String(quality).toLowerCase()) ? String(quality).toLowerCase() : '1k';
  if (size === 'auto') return { aspect:'auto', quality:'1k' };
  for (const [aspect, tiers] of Object.entries(tuziImageDimensions)) {
    for (const [tier, dimensions] of Object.entries(tiers)) if (dimensions === size) return { aspect, quality:tier };
  }
  return { aspect:'1:1', quality:normalizedQuality };
}
function syncTuziImageParameters() {
  const aspect = $('#imageTuziAspect')?.value || '1:1';
  const qualitySelect = $('#imageTuziQuality');
  const automatic = aspect === 'auto';
  if (automatic && qualitySelect) qualitySelect.value = '1k';
  const quality = qualitySelect?.value || '1k';
  const group = $('.segmented[data-select="imageTuziQuality"]');
  group?.querySelectorAll('button').forEach(button => {
    button.disabled = automatic && button.dataset.value !== '1k';
    button.classList.toggle('selected', button.dataset.value === quality);
  });
  updateImageCost();
}
const fallbackVideoModels = Object.freeze([
  // Front-end fallback must mirror modelCatalog above: no FIRST&LAST for Grok 1.5.
  { id:'grok', label:'Grok 1.5', description:'支持最长 20 秒视频和 7 张参考图', modes:[
    { generationType:'TEXT', aspectRatios:['2:3','3:2','1:1','9:16','16:9'], durations:[10,15,20], qualityOptions:['480p','720p'], pricing:{ currency:'credit', amount:1.5, unit:'second' }, minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['2:3','3:2','1:1','9:16','16:9'], durations:[10,15,20], qualityOptions:['480p','720p'], pricing:{ currency:'credit', amount:1.5, unit:'second' }, minImages:1, maxImages:7 },
  ] },
  // Front-end fallback: route to the upstream model selected by resolution.
  { id:'seedance-2.0', label:'Seedance 2.0', description:'支持 15 秒、1:1/16:9/9:16 文生视频与参考图视频', modes:[
    { generationType:'TEXT', aspectRatios:['16:9','9:16','1:1'], durations:[15], qualityOptions:[], referenceLimits:{image:9,video:3,audio:3,total:15}, minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['16:9','9:16','1:1'], durations:[15], qualityOptions:[], referenceLimits:{image:9,video:3,audio:3,total:15}, minImages:1, maxImages:9 },
  ] },
  { id:'seedance-2.5', label:'Seedance 2.5', description:'支持多种时长和多模态参考素材', modes:[
    { generationType:'TEXT', aspectRatios:['16:9','9:16','1:1'], durations:[30], qualityOptions:[], referenceLimits:{image:30,video:10,audio:10,total:50}, minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['16:9','9:16','1:1'], durations:[30], qualityOptions:[], referenceLimits:{image:30,video:10,audio:10,total:50}, minImages:1, maxImages:30 },
  ] },
  // Front-end fallback: Omni Flash supports TEXT and REFERENCE only.
  { id:'oai', label:'Omni Flash', description:'Google 最新视频模型，高质量，英文支持效果好', modes:[
    { generationType:'TEXT', aspectRatios:['16:9','9:16'], durations:[10], qualityOptions:['720p'], minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['16:9','9:16'], durations:[10], qualityOptions:['720p'], minImages:1, maxImages:5 },
  ] },
  // Front-end fallback: Veo 3.1 supports TEXT, REFERENCE and FIRST&LAST.
  { id:'veo-31', label:'Veo 3.1', description:'支持首尾帧、支持1080P', modes:[
    { generationType:'TEXT', aspectRatios:['16:9','9:16'], durations:[8], qualityOptions:['720p','1080p'], minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['16:9'], durations:[8], qualityOptions:['720p','1080p'], minImages:1, maxImages:3 },
    { generationType:'FIRST&LAST', aspectRatios:['16:9','9:16'], durations:[8], qualityOptions:['720p','1080p'], minImages:1, maxImages:2 },
  ] },
  // Front-end fallback: Minimax H3 is available through the AutoDL workflow.
  { id:'minimax-h3-15s', label:'Minimax H3', description:'支持最多 9 张参考图片 + 3 段参考音频，1～15 秒视频生成', modes:[
    { generationType:'TEXT', aspectRatios:['16:9','9:16'], durations:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], qualityOptions:['768p','480p'], pricing:{ currency:'credit', amount:0.6, unit:'second' }, pricingByQuality:{ '480p':{ currency:'credit', amount:0.5, unit:'second' }, '768p':{ currency:'credit', amount:0.6, unit:'second' } }, referenceLimits:{image:9,video:0,audio:3,total:12}, minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['16:9','9:16'], durations:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], qualityOptions:['768p','480p'], pricing:{ currency:'credit', amount:0.6, unit:'second' }, pricingByQuality:{ '480p':{ currency:'credit', amount:0.5, unit:'second' }, '768p':{ currency:'credit', amount:0.6, unit:'second' } }, referenceLimits:{image:9,video:0,audio:3,total:12}, minImages:1, maxImages:9 },
  ] },
  // Front-end fallback: Veo 3.1 Fast is coming soon and cannot be selected.
  { id:'veo', label:'Veo 3.1 Fast', description:'支持首尾帧模式，固定8秒，速度快', availability:'coming-soon', modes:[
    { generationType:'TEXT', aspectRatios:['2:3','3:2','1:1','9:16','16:9'], durations:[8], qualityOptions:['720p'], minImages:0, maxImages:0 },
    { generationType:'REFERENCE', aspectRatios:['2:3','3:2','1:1','16:9'], durations:[8], qualityOptions:['720p'], minImages:1, maxImages:3 },
    { generationType:'FIRST&LAST', aspectRatios:['16:9','9:16'], durations:[8], qualityOptions:['720p'], minImages:1, maxImages:2 },
  ] },
]);
function videoModelModes(modelId=$('#videoModel')?.value) { return videoModelOptions().find(model => model.id === modelId)?.modes || []; }
function supportsVideoMode(type, modelId=$('#videoModel')?.value) { return videoModelModes(modelId).some(mode => mode.generationType === type); }
function supportsVideoFirstLast(modelId=$('#videoModel')?.value) { return supportsVideoMode('FIRST&LAST', modelId); }
function videoModelOptions() {
  const hasServerCatalog = Array.isArray(state.config?.videoCapabilities?.models);
  const models = hasServerCatalog ? state.config.videoCapabilities.models : [];
  return models
    .filter(model => model.enabled !== false && model.availability !== 'coming-soon' && model.availability !== 'unavailable' && model.modes?.some(mode => mode.qualityOptions?.length && mode.durations?.length && mode.aspectRatios?.length))
    .map(model => model.id === 'grok'
      ? { ...model, modes: model.modes?.map(mode => ({ ...mode, durations: mode.durations?.filter(value => Number(value) !== 30) })) }
      : model);
}
function videoModelParameters(modelId, generationType) { return videoModelOptions().find(model => model.id === modelId)?.modes?.find(mode => mode.generationType === generationType) || null; }
function videoModelPromo(modelId) { if (state.config?.modelPrices?.some(item => item.modelId === modelId && item.unit === 'request')) return ''; return modelId === 'minimax-h3-15s' ? '限时特惠 ¥0.05/s 起' : ''; }
function imageModelOptions() {
  const models = Array.isArray(state.config?.imageModels) ? state.config.imageModels : [];
  return models.filter(model => model.enabled !== false && model.availability !== 'coming-soon' && model.availability !== 'unavailable');
}
function imageModelPromo() { return ''; }
const modelIconUrls = {
  ...modelLogoUrls,
  'speech-2.8-hd': modelLogoUrls['minimax-h3-15s'],
  'speech-2.8-turbo': modelLogoUrls['minimax-h3-15s'],
  'minimax-voice-design': modelLogoUrls['minimax-h3-15s'],
  'minimax-voice-preview': modelLogoUrls['minimax-h3-15s'],
};
function modelIcon(modelId) { const src = modelIconUrls[modelId]; return src ? modelLogoMarkup(src, { className: 'select-model-icon' }) : clockIcon(); }
function productSelectIcon(widget, option) { return widget.dataset.model ? modelIcon(option.value) : widget.dataset.ratio ? ratioIcon(option.value) : widget.dataset.resolution ? resolutionIcon(option.value) : clockIcon(); }
function selectModelOptions(widget) { return widget?.dataset.for === 'musicModel' ? musicModels : widget?.dataset.imageModel ? imageModelOptions() : videoModelOptions(); }
function modelTitleMarkup(widget, option) { const model = widget?.dataset.model ? selectModelOptions(widget).find(item => item.id === option?.value) : null; const promo = model && widget.dataset.for !== 'musicModel' ? (widget.dataset.imageModel ? imageModelPromo(model.id) : videoModelPromo(model.id)) : ''; return `<span class="select-model-title"><b>${esc(option?.textContent || '')}</b>${model?.isNew ? '<em class="model-new-badge">New</em>' : ''}${promo ? `<em class="model-promo">${promo}</em>` : ''}</span>`; }
function productSelectMarkup(widget, select) { return [...select.options].map(option => { const model = widget.dataset.model ? selectModelOptions(widget).find(item => item.id === option.value) : null; return `<button type="button" role="option" aria-selected="${option.selected}" data-value="${esc(option.value)}" ${option.disabled ? 'disabled' : ''}>${productSelectIcon(widget, option)}<span class="select-option-label">${modelTitleMarkup(widget, option)}${model?.description ? `<small class="select-model-description">${esc(model.description)}</small>` : ''}</span><i>✓</i></button>`; }).join(''); }
function selectSubtitle(widget, option = null) { if (!widget?.dataset.model) return ''; const selected = option || $(`#${widget.dataset.for}`)?.selectedOptions[0]; const model = selected ? selectModelOptions(widget).find(item => item.id === selected.value) : null; return model?.description ? `<small class="select-model-description">${esc(model.description)}</small>` : ''; }
function refreshProductSelect(id) { const select = $(`#${id}`); const widget = $(`.product-select[data-for="${id}"]`); if (!select || !widget) return; const option = select.selectedOptions[0]; const trigger = widget.querySelector('.product-select-trigger'); const menu = widget.querySelector('.product-select-menu'); if (!trigger || !menu) return; if (!option) { trigger.innerHTML = `<span>${widget.dataset.model ? '暂无可用模型' : '暂无可用选项'}</span>`; trigger.disabled = true; menu.innerHTML = ''; return; } trigger.disabled = select.disabled; trigger.innerHTML = `${productSelectIcon(widget, option)}<span>${modelTitleMarkup(widget, option)}${selectSubtitle(widget, option)}</span><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>`; widget.querySelectorAll('[role="option"]').forEach(item => item.setAttribute('aria-selected', String(item.dataset.value === select.value))); if (widget.dataset.dynamicOptions === 'true') menu.innerHTML = productSelectMarkup(widget, select); }
function setProductSelectEnabled(id, enabled) { const select = $(`#${id}`); const widget = $(`.product-select[data-for="${id}"]`); if (!select || !widget) return; select.disabled = !enabled; const trigger = widget.querySelector('.product-select-trigger'); if (trigger) trigger.disabled = !enabled; widget.classList.toggle('is-disabled', !enabled); if (!enabled) closeProductSelects(); }
function setVideoSelectOptions(id, values, label, preferred, { preserveCurrent = true } = {}) { const select = $(`#${id}`); const widget = $(`.product-select[data-for="${id}"]`); if (!select || !widget) return; const current = select.value; const options = Array.isArray(values) ? values : []; select.innerHTML = options.map(value => `<option value="${esc(value)}">${esc(label(value))}</option>`).join(''); const supported = options.map(String); const desired = preserveCurrent && supported.includes(String(current)) ? current : supported.includes(String(preferred)) ? String(preferred) : String(options[0] || ''); select.value = desired; widget.dataset.dynamicOptions = 'true'; refreshProductSelect(id); }
function syncImageModelOptions() {
  const select = $('#imageModel');
  const widget = $('.product-select[data-for="imageModel"]');
  if (!select || !widget) return;
  const current = select.value;
  const models = imageModelOptions();
  select.innerHTML = models.map(model => `<option value="${esc(model.id)}">${esc(model.label)}</option>`).join('');
  select.value = models.some(model => model.id === current) ? current : String(models[0]?.id || '');
  widget.dataset.dynamicOptions = 'true';
  refreshProductSelect('imageModel');
  syncImageModelParameters();
}
function syncVideoModelOptions() {
  const select = $('#videoModel');
  const widget = $('.product-select[data-for="videoModel"]');
  if (!select || !widget) return;
  const current = select.value;
  const models = videoModelOptions();
  select.innerHTML = models.map(model => `<option value="${esc(model.id)}">${esc(model.label)}</option>`).join('');
  const selectableModels = models.filter(model => model.availability !== 'coming-soon' && model.availability !== 'unavailable');
  select.value = selectableModels.some(model => model.id === current) ? current : String(selectableModels[0]?.id || '');
  widget.dataset.dynamicOptions = 'true';
  refreshProductSelect('videoModel');
  syncVideoModelParameters();
}
// GPT Image 2.6 has no 1:2 or 2:1 output; hide those ratios while it is selected.
const gptImage26UnsupportedSizes = new Set(['1:2', '2:1']);
function syncImageSizeChoices(modelId) {
  const restricted = modelId === 'gpt-image-2.6';
  $('.ratio-grid[data-select="imageSize"]')?.querySelectorAll('button[data-value]').forEach(button => {
    button.hidden = restricted && gptImage26UnsupportedSizes.has(button.dataset.value);
  });
  const select = $('#imageSize');
  if (!select) return;
  [...select.options].forEach(option => { option.disabled = restricted && gptImage26UnsupportedSizes.has(option.value); });
  if (restricted && gptImage26UnsupportedSizes.has(select.value)) {
    select.value = '1:1';
    syncRatioGridSelection($('.ratio-grid[data-select="imageSize"]'), '1:1');
  }
}
// A new model starts at its lowest resolution; re-syncing the same model keeps the user's choice.
let imageQualityModelId = null;
function syncImageModelParameters() {
  const modelId = $('#imageModel')?.value;
  const modelChanged = modelId !== imageQualityModelId;
  imageQualityModelId = modelId;
  const isMidjourney = isMidjourneyModel(modelId);
  const isTuzi = modelId === 'gpt-image-2.5';
  const isNanoBanana = ['nano-banana-2.1', 'nano-banana-3', 'gpt-image-2.6'].includes(modelId);
  const isSeedream = modelId === 'seedream-5.0' || modelId === 'seedream-5.5';
  syncImageSizeChoices(modelId);
  const qualitySelect = $('#imageQuality');
  const qualityGroup = $('.segmented[data-select="imageQuality"]');
  const qualities = modelId === 'seedream-5.5' ? [['2k','2K']] : isSeedream ? [['2k','2K'],['3k','3K'],['4k','4K']] : modelId === 'nano-banana-3' ? [['1k','1K'],['2k','2K'],['4k','4K'],['8k','8K']] : isNanoBanana ? [['1k','1K'],['2k','2K'],['4k','4K']] : [['low','低'],['medium','中'],['high','高']];
  if (qualitySelect && qualityGroup) {
    const current = qualitySelect.value;
    qualitySelect.innerHTML = qualities.map(([value,label]) => `<option value="${value}">${label}</option>`).join('');
    const defaultQuality = isSeedream || isNanoBanana ? qualities[0][0] : 'medium';
    qualitySelect.value = !modelChanged && qualities.some(([value]) => value === current) ? current : defaultQuality;
    if (qualityGroup.querySelectorAll('button').length !== qualities.length) {
      qualityGroup.innerHTML = qualities.map(() => '<button type="button"></button>').join('');
      qualityGroup.querySelectorAll('button').forEach(button => button.onclick = () => { qualityGroup.querySelectorAll('button').forEach(x => x.classList.toggle('selected', x === button)); qualitySelect.value = button.dataset.value; });
    }
    qualityGroup.querySelectorAll('button').forEach((button,index) => { button.dataset.value = qualities[index][0]; button.textContent = qualities[index][1]; });
    qualityGroup.parentElement.querySelector('.field-label').textContent = isSeedream || isNanoBanana ? '清晰度' : '质量';
    syncSegmentedControl('imageQuality');
  }
  $('#imageGptOptions')?.classList.toggle('hidden', isMidjourney || isTuzi);
  $('#imageTuziOptions')?.classList.toggle('hidden', !isTuzi);
  $('#imageMidjourneyOptions')?.classList.toggle('hidden', !isMidjourney);
  $('#imageStyleField')?.classList.toggle('hidden', !isMidjourney);
  if (isMidjourney) {
    const { quality, draft, exp } = midjourneyModel(modelId);
    $('#imageMidjourneyOptions .mj-quality-field')?.classList.toggle('hidden', !quality);
    $('#imageMjDraft')?.closest?.('label')?.classList.toggle('hidden', !draft);
    $('#imageMjExp')?.closest?.('label')?.classList.toggle('hidden', !exp);
  }
  syncMidjourneyEdit();
  if (isTuzi) syncTuziImageParameters();
  syncImageQuantityControl();
  syncImagePromptState();
  updateImageCost();
}
// Editing keeps the characters in the reference pictures. It is chosen here or
// by typing --edit in the description.
function midjourneyEditing(modelId = $('#imageModel')?.value) {
  return isMidjourneyModel(modelId) && (typesMidjourneyEdit(imagePromptText())
    || $('#imageMjReferenceUse')?.value === 'edit' && midjourneyEditAvailable(modelId, state.config?.modelPrices));
}
// Says what the chosen use does; offers the switch when the description asks to
// keep a person that the chosen use would draw anew.
function syncMidjourneyReferenceHint() {
  const editing = midjourneyEditing();
  const hint = $('#imageMjReferenceHint');
  if (hint) hint.textContent = MIDJOURNEY_REFERENCE_HINTS[editing ? 'edit' : 'reference'];
  $('#imageMjSwitchToEdit')?.classList.toggle('hidden', editing || !state.refs.image.length || !asksToKeepPerson(imagePromptText()));
}
function renderMidjourneyOptionHints() {
  const add = (host, text) => { if (!host) return; const hint = document.createElement('small'); hint.className = 'mj-option-hint'; hint.textContent = text; host.append(hint); };
  Object.entries(MIDJOURNEY_OPTION_HINTS).forEach(([name, text]) => {
    const input = $({ profileCodes:'#imageMjProfile', negativePrompt:'#imageMjNegative' }[name] || `#imageMj${name[0].toUpperCase()}${name.slice(1)}`);
    add(input?.closest('label, .control-section'), text);
  });
  $('#imageMjStyleHint').textContent = MIDJOURNEY_STYLE_IMAGE_HINT;
}
function syncMidjourneyEdit() {
  const modelId = $('#imageModel')?.value;
  const available = midjourneyEditAvailable(modelId, state.config?.modelPrices);
  const editing = available && $('#imageMjReferenceUse')?.value === 'edit';
  $('#imageMjReferenceUseField')?.classList.toggle('hidden', !available);
  syncMidjourneyReferenceHint();
  if (!isMidjourneyModel(modelId)) return;
  $('#imageMjDraft')?.closest?.('label')?.classList.toggle('hidden', editing || !midjourneyModel(modelId).draft);
  ['#imageMjTile', '#imageMjImageWeight'].forEach(id => $(id)?.closest?.('label')?.classList.toggle('hidden', editing));
}
function styleWeightValue() {
  const value = Math.round(Number($('#imageMjStyleWeight').value));
  return $('#imageMjStyleWeight').value.trim() && Number.isFinite(value) ? Math.max(0, Math.min(1000, value)) : 100;
}
function currentMidjourneyOptions() {
  const edit = midjourneyEditing();
  return {
    edit,
    aspectRatio:$('#imageMjAspect').value,
    version:midjourneyModel($('#imageModel').value).version,
    quality:$('#imageMjQuality').value,
    resolution:$('#imageMjResolution')?.value === '2k' ? '2k' : '1k',
    stylize:Number($('#imageMjStylize').value),
    chaos:Number($('#imageMjChaos').value),
    weird:Number($('#imageMjWeird').value),
    seed:$('#imageMjSeed').value.trim(),
    negativePrompt:$('#imageMjNegative').value.trim(),
    imageWeight:Number($('#imageMjImageWeight').value),
    raw:$('#imageMjRaw').checked,
    tile:!edit && $('#imageMjTile').checked,
    draft:imageDrafting(),
    styleCodes:styleCodesFromText($('#imageMjStyleCodes').value),
    styleWeight:styleWeightValue(),
    styleReferenceCount:state.refs.style.length,
    profileCodes:profileCodesFromText($('#imageMjProfile').value),
    exp:midjourneyModel($('#imageModel').value).exp ? Math.max(0, Math.min(100, Math.round(Number($('#imageMjExp').value)) || 0)) : 0,
  };
}
function syncMidjourneyRangeLabels() {
  [['imageMjStylize','imageMjStylizeValue'], ['imageMjChaos','imageMjChaosValue'], ['imageMjWeird','imageMjWeirdValue']].forEach(([inputId, valueId]) => { const input = $(`#${inputId}`); const value = $(`#${valueId}`); if (input && value) value.textContent = input.value; });
}

function syncVideoModelParameters({ reset = false } = {}) {
  const modelId = $('#videoModel')?.value || '';
  const modes = videoModelModes(modelId);
  const { mode:generationType, parameters } = videoGenerationParameters(modelId);
  renderVideoGenerationMode();
  if (!parameters) { setProductSelectEnabled('videoAspect', false); setProductSelectEnabled('videoDuration', false); setProductSelectEnabled('videoResolution', false); syncVideoPromptState(); updateVideoCost(); return; }
  let durations = parameters.durations;
  const qualities = parameters.qualityOptions;
  const preserveCurrent = !reset;
  setVideoSelectOptions('videoAspect', parameters.aspectRatios, value => value, '16:9', { preserveCurrent });
  setVideoSelectOptions('videoResolution', qualities, value => value === '4k' ? '4K' : value, modelId === 'minimax-h3-15s' ? '768p' : '720p', { preserveCurrent });
  durations = parameters.durationsByQuality?.[$('#videoResolution').value]?.[$('#videoAspect').value] || durations;
  setVideoSelectOptions('videoDuration', durations, value => `${value} 秒`, defaultVideoDuration(modelId, durations, modelId === 'veo' || modelId === 'veo-31' ? 8 : 10), { preserveCurrent });
  setProductSelectEnabled('videoAspect', true); setProductSelectEnabled('videoDuration', true); setProductSelectEnabled('videoResolution', qualities.length > 0);
  syncVideoPromptState(); updateVideoCost();
}
function closeProductSelects(except=null) { $$('.product-select').forEach(widget => { if (widget === except) return; widget.querySelector('.product-select-menu')?.classList.add('hidden'); widget.querySelector('.product-select-trigger')?.setAttribute('aria-expanded', 'false'); }); }
let musicDraft = newMusicDraft();
function setMusicAudio(file,action) {
  if (file?.size > 50 * 1024 ** 2) return toast('请选择不超过 50 MB 的参考音频');
  selectMusicReference(musicDraft,file,action);
  syncMusicForm();
  $('#musicReference').scrollIntoView({block:'nearest'});
}
// A cover sings only the lyrics it is given, so a song made here starts with its own lyrics.
function fillCoverLyrics(file) {
  const source = file?.sourceGenerationId && taskById(file.sourceGenerationId);
  if (musicDraft.musicAction !== 'cover' || musicDraft.instrumental || musicDraft.prompt.trim()) return;
  if (source?.musicMode !== 'custom' || source.instrumental || !source.prompt) return;
  musicDraft.prompt = source.prompt;
  syncMusicForm();
}
async function pickMusicAudio(){
  const draft=musicDraft;
  const file=await pickAndImportDramaCanvasAsset({generation:true,music:true});
  if (file?.kind==='audio' && draft===musicDraft) { setMusicAudio(file,draft.musicAction || 'cover'); fillCoverLyrics(file); }
}
const musicSliders = { musicStyleWeight:'styleWeight', musicWeirdness:'weirdness' };
function syncMusicForm() {
  const draft = musicDraft;
  const custom = draft.musicMode === 'custom';
  const vocals = custom && !draft.instrumental;
  mountMusicReference($('#musicReference'),draft,draft.attachments?.[0],{
    choose:pickMusicAudio,remove:()=>setMusicAudio(null),refresh:syncMusicForm,changed:updateMusicCost,toast,
  });
  $('#musicForm .generate > span:first-child').textContent = custom && draft.musicAction
    ? draft.musicAction === 'extend' ? '生成续写' : '生成翻唱' : '生成音乐';
  const { label, limit, placeholder } = musicPromptField(draft);
  $('#musicPromptLabel').textContent = label;
  $('#writeMusicLyrics').hidden = !vocals;
  $('#musicPromptLimit').textContent = limit;
  const prompt = $('#musicPrompt');
  prompt.maxLength = limit;
  prompt.placeholder = placeholder;
  prompt.value = draft.prompt;
  $('#musicTitle').value = draft.title;
  $('#musicStyle').value = draft.style;
  $('#musicExclude').value = draft.exclude;
  $('#musicModel').value = draft.modelId;
  refreshProductSelect('musicModel');
  const tagGroup = $(vocals ? '#musicGenre' : '#musicWriting');
  if ($('#musicTags').parentElement !== tagGroup) tagGroup.append($('#musicTags'));
  $('#musicMode').value = draft.musicMode;
  $('#musicGender').value = draft.instrumental ? 'none' : custom ? draft.vocalGender : '';
  for (const id of ['musicMode','musicGender']) syncSegmentedControl(id);
  $$('[data-music-custom]').forEach(el => toggleClass(el,'hidden',!custom));
  toggleClass($('.music-voice-switch'),'is-compact',!custom);
  showMusicPromptError('');
  $$('[data-music-vocals]').forEach(el => toggleClass(el,'hidden',!vocals));
  for (const [id,key] of Object.entries(musicSliders)) $('#' + id).value = draft[key] ?? 50;
  updateMusicCost();
}
function updateMusicCost() {
  const draft = musicDraft;
  const row = state.config?.modelPrices?.find(row => row.modelId === draft.modelId);
  const price = row?.unit === 'request' ? row.credits / 2 : row?.credits;
  const available = state.config?.music?.enabled && Number.isFinite(price);
  const prompt = $('#musicPrompt');
  if (state.route === 'music') autoResizePrompt(prompt);
  $('#musicPromptCount').textContent = prompt.value.length;
  $('#musicQuantity').value = draft.quantity;
  $('#musicQuantityDecrease').disabled = draft.quantity <= 2;
  $('#musicQuantityIncrease').disabled = draft.quantity >= musicQuantityMax || row?.unit === 'request';
  $('#musicUnitPrice').textContent = available ? `¥${(price / 10).toFixed(2)} / 首 · ${price} 积分 / 首` : '';
  $('#musicCost').textContent = available ? Number((price * draft.quantity).toFixed(6)) : '—';
  const tags = musicTags(draft.musicMode === 'custom' && !draft.instrumental ? draft.style : draft.prompt);
  $$('input[name="musicTag"]').forEach(input => { input.checked = tags.includes(input.value); });
  for (const [id,key] of Object.entries(musicSliders)) {
    const value = draft[key] == null ? '自动' : draft[key] + '%';
    const output = $('#' + id + 'Value');
    if (output.textContent !== value) output.textContent = value;
    $('#' + id + 'Reset').hidden = draft[key] == null;
    $('#' + id).setAttribute('aria-valuetext', value);
  }
  $('#musicHelp').textContent = available ? '' : '音乐服务暂不可用，请稍后重试。';
  $('#musicForm .generate').disabled = !available;
}
function showMusicPromptError(message) {
  const error = $('#musicPromptError');
  if (error.textContent !== message) error.textContent = message;
  toggleClass(error,'hidden',!message);
  toggleClass($('#musicWriting .prompt-box'),'is-invalid',Boolean(message));
  $('#musicPrompt').setAttribute('aria-invalid', String(Boolean(message)));
}
function musicMissingPrompt(draft) {
  if (draft.prompt.trim()) return '';
  if (!draft.instrumental && draft.musicMode === 'custom' && draft.musicAction === 'cover' && draft.attachments?.length) return '';
  if (draft.musicMode === 'simple') return '写下想要的音乐描述后即可生成';
  if (!draft.instrumental && draft.musicAction === 'extend') return '请填写接下来要唱的歌词';
  return draft.instrumental ? '描述想要的曲风、乐器或节奏后即可生成' : '写下歌词后即可生成，也可以切换到灵感创作';
}
for (const [name,delta] of [['Decrease',-2],['Increase',2]]) {
  $('#musicQuantity'+name).onclick = () => {
    musicDraft.quantity = Math.max(2, Math.min(musicQuantityMax,musicDraft.quantity + delta));
    updateMusicCost();
  };
}
$('#musicModel').replaceChildren(...musicModels.map(model => new Option(model.label,model.id)));
$('#musicModel').addEventListener('change', event => {
  musicDraft.modelId = event.target.value;
  updateMusicCost();
});
for (const id of ['musicMode','musicGender']) {
  $('#' + id).addEventListener('change', () => {
    const voice = $('#musicGender').value;
    const instrumental = voice === 'none';
    if (id === 'musicGender' && !instrumental) musicDraft.vocalGender = voice;
    changeMusicMode(musicDraft, $('#musicMode').value, id === 'musicMode' ? musicDraft.instrumental : instrumental);
    syncMusicForm();
  });
}
$('#musicForm').addEventListener('input', ({target}) => {
  if (target.name === 'musicTag') {
    const input = $(musicDraft.musicMode === 'custom' && !musicDraft.instrumental ? '#musicStyle' : '#musicPrompt');
    const text = toggleMusicTag(input.value, target.value);
    if (text.length > input.maxLength) { target.checked = false; input.focus(); return; }
    input.value = text;
    input.dispatchEvent(new Event('input', {bubbles:true}));
    return;
  }
  const slider = musicSliders[target.id];
  const key = slider || { musicPrompt:'prompt', musicStyle:'style', musicTitle:'title', musicExclude:'exclude' }[target.id];
  if (!key) return;
  musicDraft[key] = slider ? Number(target.value) : target.value;
  if (key === 'prompt' && target.value.trim()) showMusicPromptError('');
  updateMusicCost();
});
for (const [id,key] of Object.entries(musicSliders)) {
  $('#' + id + 'Reset').onclick = () => {
    musicDraft[key] = null;
    const range = $('#' + id);
    range.value = range.defaultValue;
    range.focus({preventScroll:true});
    updateMusicCost();
  };
}
$('#writeMusicLyrics').onclick = () => {
  const draft = musicDraft;
  const account = accountScope.snapshot();
  const canApply = () => accountScope.isCurrent(account) && musicDraft === draft
    && state.route === 'music' && draft.musicMode === 'custom' && !draft.instrumental;
  openLyricsWriter({
    draft, request:api, canApply, hasLyrics:()=>Boolean(draft.prompt.trim()),
    continuation:draft.musicAction === 'extend',
    onBalance:balance=>setCreditBalance(balance - pendingGenerationCredits),
    apply:text => {
      const prompt = $('#musicPrompt');
      prompt.value = text;
      prompt.dispatchEvent(new Event('input',{ bubbles:true }));
      requestAnimationFrame(()=>prompt.focus());
    },
  });
};
$('#musicForm').onkeydown = event => {
  if (event.key === 'Enter' && event.target.matches('[data-mr="seconds"]')) {
    event.preventDefault();
    event.target.blur();
    return;
  }
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
  event.preventDefault();
  event.currentTarget.requestSubmit();
};
$('#musicForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (generationSubmissionForms.has(form) || form.querySelector('.generate').disabled) return;
  const missing = musicMissingPrompt(musicDraft);
  if (missing) {
    showMusicPromptError(missing);
    const prompt = $('#musicPrompt');
    prompt.scrollIntoView({ block:'nearest', behavior:'smooth' });
    prompt.focus({ preventScroll:true });
    return;
  }
  let payload;
  try { payload = musicPayload(musicDraft); } catch (error) { toast(error.message); return; }
  // Reuse the request ID if an unacknowledged submission is restored and retried.
  const key = JSON.stringify(payload);
  if (musicDraft.submission?.key !== key) musicDraft.submission = { key, id:crypto.randomUUID() };
  const requestId = musicDraft.submission.id;
  const preparation = startGenerationPreparation('music',form,{prompt:payload.prompt,count:payload.quantity,referenceIds:payload.referenceAssetIds});
  preparation.requestId = requestId;
  await submitGeneration('music',form,payload,preparation);
};

$$('.product-select').forEach(widget => { const select = $(`#${widget.dataset.for}`); const trigger = widget.querySelector('.product-select-trigger'); const menu = widget.querySelector('.product-select-menu'); if (!select || !trigger || !menu) return; const renderTrigger = () => { const option = select.selectedOptions[0]; if (!option) return; trigger.innerHTML = `${productSelectIcon(widget, option)}<span>${modelTitleMarkup(widget, option)}${selectSubtitle(widget, option)}</span><svg viewBox="0 0 24 24"><path d="m7 10 5 5-5 5"/></svg>`; }; menu.innerHTML = productSelectMarkup(widget, select); const choose = value => { select.value = value; menu.querySelectorAll('[role="option"]').forEach(item => item.setAttribute('aria-selected', item.dataset.value === value)); renderTrigger(); closeProductSelects(); select.dispatchEvent(new Event('change', { bubbles:true })); }; menu.querySelectorAll('[role="option"]').forEach(item => item.onclick = () => choose(item.dataset.value)); trigger.onclick = event => { event.stopPropagation(); const opening = menu.classList.contains('hidden'); closeProductSelects(opening ? widget : null); menu.classList.toggle('hidden', !opening); trigger.setAttribute('aria-expanded', String(opening)); if (opening) menu.querySelector(`[data-value="${CSS.escape(select.value)}"]`)?.focus(); }; trigger.onkeydown = event => { if (['ArrowDown','ArrowUp'].includes(event.key)) { event.preventDefault(); menu.classList.remove('hidden'); trigger.setAttribute('aria-expanded', 'true'); const options = [...menu.querySelectorAll('button')]; (event.key === 'ArrowDown' ? options[0] : options.at(-1))?.focus(); } }; menu.onkeydown = event => { const options = [...menu.querySelectorAll('button')]; const index = options.indexOf(document.activeElement); if (event.key === 'Escape') { closeProductSelects(); trigger.focus(); } if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); options[(index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus(); } }; renderTrigger(); });
document.addEventListener('click', event => { if (!event.target.closest('.product-select')) closeProductSelects(); });
document.addEventListener('click', event => { const option = event.target.closest('.product-select[data-dynamic-options="true"] .product-select-menu [role="option"]'); if (!option || option.disabled) return; const widget = option.closest('.product-select'); const select = $(`#${widget.dataset.for}`); if (!select) return; select.value = option.dataset.value; refreshProductSelect(widget.dataset.for); closeProductSelects(); select.dispatchEvent(new Event('change', { bubbles:true })); });
const imagePromptMaxLength = 5000;
const videoPromptMaxLength = 10000;
function videoPromptLimit() { return videoPromptMaxLength; }
const promptMaxHeight = 200;
function autoResizePrompt(prompt) { if (!prompt) return; prompt.style.height = 'auto'; prompt.style.height = `${Math.min(prompt.scrollHeight, promptMaxHeight)}px`; }
function syncImagePromptState() { const prompt = imagePromptEditor(); autoResizePrompt(prompt); const count = Array.from(imagePromptText()).length; const countElement = $('#imagePromptCount'); const overLimit = count > imagePromptMaxLength; countElement.textContent = count; countElement.classList.toggle('over-limit', overLimit); prompt.setAttribute('aria-invalid', String(overLimit)); prompt.dataset.maxLength = String(imagePromptMaxLength); $('#imageForm .generate').disabled = overLimit || !$('#imageModel')?.value; if (isMidjourneyModel($('#imageModel')?.value)) { updateImageCost(); syncMidjourneyReferenceHint(); } }
function syncVideoPromptState() {
  const prompt = videoPromptEditor();
  autoResizePrompt(prompt);
  const count = Array.from(videoPromptText()).length;
  const countElement = $('#videoPromptCount');
  const maxLength = videoPromptLimit();
  $('#videoPromptLimit').textContent = maxLength;
  const overLimit = count > maxLength;
  const { mode, parameters } = videoGenerationParameters();
  const missingImages = mode === 'REFERENCE' ? state.refs.video.length === 0 : mode === 'FIRST&LAST' ? !state.videoFrames.first : false;
  countElement.textContent = count;
  countElement.classList.toggle('over-limit', overLimit);
  prompt.setAttribute('aria-invalid', String(overLimit));
  prompt.dataset.maxLength = String(maxLength);
  $('#videoForm .generate').disabled = overLimit || !$('#videoModel').value || !parameters?.qualityOptions?.length || missingImages;
}
function syncImagePromptInput() {
  const prompt = imagePromptEditor();
  const previousReferenceIds = [...state.refs.image];
  normalizeEmptyImagePrompt(prompt);
  syncImagePromptMentionsFromEditor();
  syncImagePromptState();
  updateImageCost();
  if (previousReferenceIds.length !== state.refs.image.length || previousReferenceIds.some(id => !state.refs.image.includes(id))) renderReferences();
  if (imagePromptMentionRequest || !videoPromptTriggerAtCaret(prompt)) return;
  const selection = window.getSelection();
  imagePromptMentionRequest = { editor:prompt, range:selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null };
  openReferenceDialog('image', { mentionRequest:imagePromptMentionRequest });
}
$('#imagePrompt').addEventListener('compositionstart', () => { $('#imagePrompt').dataset.composing = 'true'; });
$('#imagePrompt').addEventListener('compositionend', () => {
  const editor = imagePromptEditor();
  editor.dataset.composing = 'false';
  cancelAnimationFrame(imagePromptCompositionFrame);
  imagePromptCompositionFrame = requestAnimationFrame(() => syncImagePromptInput());
});
$('#imagePrompt').addEventListener('keydown', event => { removeImagePromptMentionAtCaret(imagePromptEditor(), event); });
$('#imagePrompt').addEventListener('paste', event => {
  if (!pastePlainText(imagePromptEditor(), event)) return;
  const { ambiguous } = linkImagePromptTextMentions();
  syncImagePromptInput();
  if (ambiguous.length) toast(`@${ambiguous[0]} 对应多张同名图片，请补全文件后缀`);
});
$('#imagePrompt').oninput = event => {
  const editor = imagePromptEditor();
  if (event.isComposing || event.inputType === 'insertCompositionText' || editor.dataset.composing === 'true') return;
  syncImagePromptInput();
};
function syncVideoPromptInput() {
  const prompt = videoPromptEditor();
  const previousReferenceIds = [...state.refs.video];
  normalizeEmptyVideoPrompt(prompt);
  syncVideoPromptMentionsFromEditor();
  syncVideoPromptState();
  if (previousReferenceIds.length !== state.refs.video.length || previousReferenceIds.some(id => !state.refs.video.includes(id))) renderReferences();
  if (videoPromptMentionRequest || !videoPromptTriggerAtCaret(prompt)) return;
  const selection = window.getSelection();
  videoPromptMentionRequest = { editor:prompt, range:selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null };
  openReferenceDialog('video', { mentionRequest:videoPromptMentionRequest });
}
$('#videoPrompt').addEventListener('compositionstart', () => { $('#videoPrompt').dataset.composing = 'true'; });
$('#videoPrompt').addEventListener('compositionend', () => {
  const editor = $('#videoPrompt');
  editor.dataset.composing = 'false';
  cancelAnimationFrame(videoPromptCompositionFrame);
  videoPromptCompositionFrame = requestAnimationFrame(() => syncVideoPromptInput());
});
$('#videoPrompt').addEventListener('keydown', event => { removeVideoPromptMentionAtCaret($('#videoPrompt'), event); });
$('#videoPrompt').addEventListener('paste', event => {
  if (!pastePlainText(videoPromptEditor(), event)) return;
  const { ambiguous } = linkVideoPromptTextMentions();
  syncVideoPromptInput();
  if (ambiguous.length) toast(`@${ambiguous[0]} 对应多个同名素材，请补全文件后缀`);
});
$('#videoPrompt').oninput = event => {
  const editor = $('#videoPrompt');
  if (event.isComposing || event.inputType === 'insertCompositionText' || editor.dataset.composing === 'true') return;
  syncVideoPromptInput();
};
function replacePendingReferenceId(oldId, newId) {
  const replace = ids => ids.map(id => id === oldId ? newId : id);
  state.refs.image=replace(state.refs.image);
  state.refs.video=replace(state.refs.video);
  state.refs.style=replace(state.refs.style);
  if (state.videoFrames.first === oldId) state.videoFrames.first=newId;
  if (state.videoFrames.last === oldId) state.videoFrames.last=newId;
  state.dialogSelection=replace(state.dialogSelection);
  state.imagePromptMentions=state.imagePromptMentions.map(item => item.id === oldId ? { ...item, id:newId } : item);
  state.videoPromptMentions=state.videoPromptMentions.map(item => item.id === oldId ? { ...item, id:newId } : item);
  $('#imagePrompt')?.querySelectorAll(`[data-image-prompt-mention-id="${CSS.escape(oldId)}"]`).forEach(node => { node.dataset.imagePromptMentionId=newId; });
  $('#videoPrompt')?.querySelectorAll(`[data-video-prompt-mention-id="${CSS.escape(oldId)}"]`).forEach(node => { node.dataset.videoPromptMentionId=newId; });
}
// Generations can be submitted back to back with the same references; they
// share one upload per file instead of each sending it again.
const referenceUploads = new Map();
function sharedReferenceUpload(key, start) {
  if (!referenceUploads.has(key)) referenceUploads.set(key, start().finally(() => referenceUploads.delete(key)));
  return referenceUploads.get(key);
}
async function uploadPendingReferenceJob(job) {
  if (!job) throw new Error('参考素材不存在，请重新选择');
  const existing=job.assetId ? state.files.find(file => file.id === job.assetId) : null;
  if (existing && !existing.localOnly) return existing;
  if (!job.localAssetId || !window.guguDesktop?.media?.syncLocal) throw new Error(`${job.name} 未准备好，请重新选择`);
  return sharedReferenceUpload(`job:${job.id}`, async () => {
    updateUploadJob(job, 8, '正在上传');
    const result=await window.guguDesktop.media.syncLocal({ assetId:job.localAssetId });
    const cloudAsset=cloudAssetFromDesktopSync(result);
    if (!cloudAsset?.id || cloudAsset.remoteStatus === 'local_only') throw new Error('参考素材上传失败，请重新上传后再试');
    const file={ ...cloudAsset, url:result.url, remoteUrl:cloudAsset.url, localId:job.localAssetId, localStatus:'saved', localPath:result.relativePath, sha256:cloudAsset.sha256 };
    finishUploadJob(job, file, false);
    return file;
  });
}
// Two references upload at a time and keep their original order; after a
// failure no further uploads start.
async function resolveReferenceAssetIds(ids, { force = false } = {}) {
  async function resolveReferenceAsset(id, force) {
    const file=state.files.find(item => item.id === id);
    if (!force && isRemoteReferenceReady(file)) return file.id;
    if (needsReferenceUpload(file) || (force && (file?.localId || file?.localOnly))) {
      const localAssetId=file.localId || (file.localOnly ? file.id : '');
      if (!localAssetId || !window.guguDesktop?.media?.syncLocal) throw new Error('这份参考素材暂时无法使用，请重新上传后再试');
      const result=await sharedReferenceUpload(`local:${localAssetId}`, () => window.guguDesktop.media.syncLocal({ assetId:localAssetId, uploadForReference:true }));
      const cloudAsset=cloudAssetFromDesktopSync(result);
      if (!cloudAsset?.id || cloudAsset.remoteStatus === 'local_only') throw new Error('参考素材上传失败，请重新上传后再试');
      const syncedFile={ ...cloudAsset, url:result.url || file.url, remoteUrl:cloudAsset.url, localId:localAssetId, localStatus:'saved', localPath:result.relativePath || file.localPath, sha256:cloudAsset.sha256 || file.sha256 };
      state.files=[syncedFile,...state.files.filter(item=>item.id!==syncedFile.id)];
      replacePendingReferenceId(id, syncedFile.id);
      return syncedFile.id;
    }
    const job=pendingReferenceJob(id);
    if (!job) throw new Error('参考素材不存在，请重新选择');
    const asset=await uploadPendingReferenceJob(job);
    replacePendingReferenceId(id, asset.id);
    return asset.id;
  }
  // One picture can guide both content and style; it is uploaded once.
  const pending=new Map();
  const resolveOnce=id => { if (!pending.has(id)) pending.set(id, resolveReferenceAsset(id, force)); return pending.get(id); };
  const list=Array.isArray(ids) ? ids : [];
  const resolved=new Array(list.length);
  let next=0, failed=false;
  await Promise.all(Array.from({ length:Math.min(2, list.length) }, async () => {
    while (!failed && next < list.length) {
      const index=next++;
      try { resolved[index]=await resolveOnce(list[index]); }
      catch (error) { failed=true; throw error; }
    }
  }));
  renderReferences();
  return resolved;
}
function referenceCountsForIds(ids) {
  const files = (Array.isArray(ids) ? ids : []).map(referenceFileById).filter(Boolean);
  return Object.fromEntries(['image','video','audio'].map(kind => [kind, files.filter(file => file.kind === kind).length]));
}
async function submitGeneration(type, form, payload, preparation) {
  if (!preparation) {
    if (generationSubmissionForms.has(form)) return;
    preparation = startGenerationPreparation(type, form, { prompt:payload.prompt, count:type === 'image' ? Number(payload.quantity) || 1 : 1, referenceIds:type === 'video' ? payload.referenceAssetIds : state.refs[type] });
  }
  const requestAccount = accountScope.snapshot();
  const requestedReferenceIds = type === 'video' ? [...(payload.referenceAssetIds || [])] : [...preparation.referenceIds];
  // The click is the whole submission: the form is free again right away and
  // references, pricing and the request continue behind the progress card.
  preparation.release();
  const routedVideo = type === 'video' && ['wan-3.0','wan-3.0-value','happywan','happywan-value','kling-4.0','kling-4.5','kling-4.5-value','muse-2.0','muse-2.0-value','seedance-2.6','seedance-2.6-value','seedance-2.6-flash','seedance-2.6-flash-value','seedance-2.0','seedance-2.0-mini','seedance-2.0-mini-value','seedance-2.0-fast','seedance-2.0-fast-value','seedance-2.5','seedance-2.5-slow','seedance-2.5-flash','magi-2','seedance-2.5-flash-value','magi-2-value','seedance-2.0-value','seedance-2.5-value'].includes(payload.modelId);
  try {
    const localAssetIds = [...new Set(requestedReferenceIds.map(id => {
      const file = state.files.find(item => item.id === id);
      return pendingReferenceJob(id)?.localAssetId || (needsReferenceUpload(file) ? file.localId || (file.localOnly ? file.id : '') : '');
    }).filter(Boolean))];
    if (localAssetIds.length && window.guguDesktop?.media?.listLocal) {
      const page = await window.guguDesktop.media.listLocal({ localAssetIds });
      if (!accountScope.isCurrent(requestAccount)) return;
      const items = Array.isArray(page) ? page : page.items || [];
      const unavailable = localAssetIds.find(id => !items.some(item => item.id === id && item.localStatus === 'saved'));
      if (unavailable) throw new Error(type==='music'?'参考音频无法使用，请重新选择':'参考素材无法使用，请重新选择原图后再创作');
    }
    const referenceAssetIds = await resolveReferenceAssetIds(requestedReferenceIds);
    if (!accountScope.isCurrent(requestAccount)) return;
    if (type === 'music' && referenceAssetIds.length) {
      payload.referenceAssetIds = referenceAssetIds;
      if (musicDraft.attachments?.[0]?.id === requestedReferenceIds[0]) {
        musicDraft.attachments[0].id = referenceAssetIds[0];
        if (musicDraft.submission?.id === preparation.requestId) musicDraft.submission.key = JSON.stringify(payload);
      }
    }
    const referenceCounts = referenceCountsForIds(referenceAssetIds);
    const quoteInput = type === 'video' ? { modelId:payload.modelId, aspectRatio:payload.aspectRatio, duration:payload.duration, quality:payload.quality, generationType:payload.generationType, referenceAssetIds:[], referenceCounts } : null;
    const quoteSignature = quoteInput ? JSON.stringify(quoteInput) : '';
    let expectedPriceVersion = '';
    if (type === 'music') {
      const quote = await api('/api/model-quote', { method:'POST', body:JSON.stringify(payload) });
      if (!accountScope.isCurrent(requestAccount)) return;
      if (quote.credits !== preparation.cost) {
        await refreshConfig();
        throw new Error('费用已更新，请确认后重新生成');
      }
      expectedPriceVersion = quote.priceVersion;
    } else if (routedVideo) {
      if (state.modelQuote?.signature !== quoteSignature) {
        const quote=await api('/api/model-quote', { method:'POST', body:JSON.stringify(quoteInput) });
        if (!accountScope.isCurrent(requestAccount)) return;
        state.modelQuote={ ...quote, signature:quoteSignature };
      }
      expectedPriceVersion=state.modelQuote.priceVersion || '';
    }
    const submit = referenceAssetIds => {
      const requestId = preparation.requestId || crypto.randomUUID();
      return api('/api/generations', { method:'POST', headers:{ 'Idempotency-Key':requestId }, body:JSON.stringify({ type, ...payload, referenceAssetIds, requestId, ...(expectedPriceVersion ? { expectedPriceVersion } : {}), ...(preparation.trialUses ? { expectedTrialUses:preparation.trialUses } : {}) }) });
    };
    // The cloud copy of a reference can be gone while this device still has
    // the file. Upload it again from the local file and resubmit once.
    const result = await submit(referenceAssetIds).catch(async error => {
      if (error?.code !== 'REFERENCE_NOT_READY' || !referenceAssetIds.length || !window.guguDesktop?.media?.syncLocal) throw error;
      const refreshedIds = await resolveReferenceAssetIds(referenceAssetIds, { force:true });
      if (!accountScope.isCurrent(requestAccount)) throw error;
      return submit(refreshedIds);
    });
    if (!accountScope.isCurrent(requestAccount)) return;
    const tasks = Array.isArray(result.tasks) ? result.tasks : [result];
    if (type === 'music' && musicDraft.submission?.id === preparation.requestId) musicDraft.submission=null;
    preparation.clear();
    preparation.settle();
    state.tasks = [...tasks, ...state.tasks.filter(item => !tasks.some(task => task.id === item.id))];
    mergeTasksIntoLoadedHistory(tasks);
    renderTasks();
    setCreditBalance(Number(result.balance) - pendingGenerationCredits);
    if (result.trial) state.trial = result.trial;
    const totalCost = tasks.reduce((sum, task) => sum + (Number(task.creditCost) || 0), 0);
    if (result.trial && !totalCost) toast(result.trial.remaining ? `已开始生成，还可免费体验 ${result.trial.remaining} 次` : '已开始生成，免费体验次数已用完');
    else toast(type === 'music' ? `已开始生成音乐，预计消耗 ${creditText(totalCost)} 积分` : tasks.length > 1 ? `已开始生成 ${tasks.length} 张图片，预计消耗 ${creditText(totalCost)} 积分` : `已开始生成，消耗 ${tasks[0].creditCost} 积分`);
    await loadTasks();
  } catch (error) {
    if (!accountScope.isCurrent(requestAccount)) return;
    preparation.clear();
    preparation.settle({ restore:true });
    if (type === 'music' && error.code === 'PRICE_CHANGED') void refreshConfig().catch(() => {});
    renderTasks(); renderReferences(); toast(error.message); await loadCredits();
  }
  finally { preparation.settle(); preparation.release(); if (type === 'music') updateMusicCost(); else if (type === 'image') { syncImagePromptState(); updateImageCost(); } else { syncVideoPromptState(); updateVideoCost(); } }
}
// Clicking generate only presses the button and adds a progress card; the
// button itself never shows a busy state, so the next generation can start
// at once. The prompt check, references and pricing run behind the card.
function pressGenerateButton(form) {
  const button = form?.querySelector?.('.generate');
  if (!button) return;
  button.classList.add('is-pressed');
  clearTimeout(button.pressTimer);
  button.pressTimer = setTimeout(() => button.classList.remove('is-pressed'), 160);
}
// Credits shown as spent for generations whose request has not returned yet.
let pendingGenerationCredits = 0;
// Free uses the image button shows now, and those already pressed for.
let imageTrialUses = 0;
let pendingTrialUses = 0;
function generationCostEstimate(type) {
  const value = Number(String($(type === 'music' ? '#musicCost' : type === 'video' ? '#videoCost' : '#imageCost')?.textContent || '').replace(/,/g, ''));
  if (Number.isFinite(value) && value > 0) return value;
  if (type === 'image' && imageTrialUses) return 0;
  // A failed route quote leaves no price on the button; charge the price-card
  // price now and let the server balance correct it when the request returns.
  const input = type === 'video' ? currentVideoQuoteInput() : null;
  const fallback = input ? Number(configuredVideoCredits(input)) : 0;
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}
function composerEmpty(type) {
  const prompt = type === 'video' ? videoPromptText() : imagePromptText();
  return !prompt.trim() && !state.refs[type].length && (type !== 'image' || !isMidjourneyModel($('#imageModel').value) || !state.refs.style.length) && (type !== 'video' || (!state.videoFrames.first && !state.videoFrames.last));
}
// The composer empties the moment generate is pressed. If the generation
// cannot start, what was submitted comes back unless something new was typed.
function takeComposer(type) {
  if (type === 'music') {
    if (musicDraft.musicMode === 'custom' && musicDraft.musicAction) return () => {};
    const saved = musicDraft;
    musicDraft = { ...saved, prompt:'', title:'', submission:null };
    const cleared = musicDraft;
    syncMusicForm();
    return () => {
      if (musicDraft !== cleared || musicDraft.musicMode !== saved.musicMode || musicDraft.instrumental !== saved.instrumental) return;
      if (!musicDraft.prompt && !musicDraft.title) {
        musicDraft.prompt = saved.prompt;
        musicDraft.title = saved.title;
        musicDraft.submission = saved.submission;
        syncMusicForm();
      }
    };
  }
  const editor = type === 'video' ? videoPromptEditor() : imagePromptEditor();
  const snapshot = { html:editor?.innerHTML || '', mentions:[...(type === 'video' ? state.videoPromptMentions : state.imagePromptMentions)], refs:[...state.refs[type]], styleRefs:type === 'image' && isMidjourneyModel($('#imageModel').value) ? [...state.refs.style] : null, frames:type === 'video' ? { ...state.videoFrames } : null };
  if (type === 'video') setVideoPromptText(''); else setImagePromptText('');
  editor?.dispatchEvent(new Event('input', { bubbles:true }));
  state.refs[type] = [];
  if (snapshot.styleRefs) state.refs.style = [];
  if (type === 'video') state.videoFrames = { first:'', last:'' };
  renderReferences();
  return () => {
    if (!composerEmpty(type)) return;
    const restoredId = id => pendingReferenceJob(id)?.assetId || id;
    if (editor) editor.innerHTML = snapshot.html;
    if (type === 'video') state.videoPromptMentions = snapshot.mentions; else state.imagePromptMentions = snapshot.mentions;
    state.refs[type] = snapshot.refs.map(restoredId);
    if (snapshot.styleRefs) state.refs.style = snapshot.styleRefs.map(restoredId);
    if (snapshot.frames) state.videoFrames = { first:snapshot.frames.first ? restoredId(snapshot.frames.first) : '', last:snapshot.frames.last ? restoredId(snapshot.frames.last) : '' };
    editor?.dispatchEvent(new Event('input', { bubbles:true }));
    renderReferences();
  };
}
function startGenerationPreparation(type, form, { prompt, count = 1, referenceIds = [] }) {
  // Held only while the prompt check runs, so one click submits once.
  generationSubmissionForms.add(form);
  pressGenerateButton(form);
  const requestedReferenceIds = [...(referenceIds || [])];
  // Hold uploads the cleared composer no longer shows until this request is done.
  const referenceJobs = requestedReferenceIds.map(pendingReferenceJob).filter(Boolean);
  referenceJobs.forEach(job => { job.inUse = (job.inUse || 0) + 1; });
  const cost = generationCostEstimate(type);
  pendingGenerationCredits += cost;
  setCreditBalance(state.credits - cost);
  const trialUses = type === 'image' ? imageTrialUses : 0;
  pendingTrialUses += trialUses;
  const restoreComposer = takeComposer(type);
  let settled = false;
  const groupId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const preparations = Array.from({ length:Math.max(1, count) }, (_, index) => ({ id:`local-preparation-${groupId}-${index + 1}`, type, status:'running', progressStage:'submitting', prompt, createdAt, localPreparation:true }));
  const ids = new Set(preparations.map(item => item.id));
  state.generationPreparations = [...preparations, ...state.generationPreparations];
  renderTasks();
  return {
    clear() {
      state.generationPreparations = state.generationPreparations.filter(item => !ids.has(item.id));
      renderTasks();
    },
    release() {
      generationSubmissionForms.delete(form);
    },
    cost, trialUses, referenceIds:requestedReferenceIds,
    // Once per click: returns the shown credits and, if the generation could
    // not start, the submitted prompt and references.
    settle({ restore = false } = {}) {
      if (settled) return;
      settled = true;
      pendingGenerationCredits = Math.max(0, pendingGenerationCredits - cost);
      pendingTrialUses = Math.max(0, pendingTrialUses - trialUses);
      if (trialUses && restore) updateImageCost();
      if (restore) { setCreditBalance(state.credits + cost); restoreComposer(); }
      referenceJobs.forEach(job => { job.inUse = Math.max(0, (job.inUse || 0) - 1); if (!job.inUse && job.assetId) removeUploadJob(job.id); });
    },
  };
}
async function checkPromptBeforeGeneration(preparation, input) {
  try {
    const checked = await promptPrecheck.check(input);
    if (checked.action !== 'cancel') return checked;
  } catch (error) { toast(error.message); }
  preparation.clear();
  preparation.settle({ restore:true });
  preparation.release();
  return null;
}
$('#imageModel').addEventListener('change', () => syncImageModelParameters());
['imageMjStylize', 'imageMjChaos', 'imageMjWeird'].forEach(id => $(`#${id}`)?.addEventListener('input', syncMidjourneyRangeLabels));
$('#imageForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (generationSubmissionForms.has(form)) return;
  syncImagePromptInput();
  const prompt = imagePromptText();
  if (!prompt.trim()) return toast('请填写创作描述');
  if (Array.from(prompt).length > imagePromptMaxLength) return;
  const modelId = $('#imageModel').value;
  if (!modelId) return toast('当前没有可用的图像模型，请稍后再试');
  const midjourneyOptions = isMidjourneyModel(modelId) ? currentMidjourneyOptions() : null;
  const tuziQuality = modelId === 'gpt-image-2.5' ? ($('#imageTuziQuality').value || '1k') : '';
  const quantity = commitImageQuantity($('#imageQuantity').value);
  if (midjourneyOptions?.styleCodes === null) { toast('风格编号只能填写数字，最多 4 个，用空格分开'); $('#imageMjStyleCodes').focus(); return; }
  if (midjourneyOptions?.profileCodes === null) { toast('个人风格编号只能包含字母和数字，最多 4 个，用空格分开'); $('#imageMjProfile').closest('details').open = true; $('#imageMjProfile').focus(); return; }
  if (midjourneyOptions?.draft && midjourneyOptions.resolution === '2k') { toast('草稿模式只能生成标准 1K 图片，请改用标准 1K 或关闭草稿模式'); return; }
  const editProblem = midjourneyOptions?.edit ? midjourneyEditProblem(prompt, state.refs.image.length) : '';
  if (editProblem) { toast(editProblem); return; }
  // Style images go last; midjourneyOptions.styleReferenceCount says how many.
  const referenceIds = midjourneyOptions ? [...state.refs.image, ...state.refs.style] : state.refs.image;
  // Everything is read before the composer empties for the next generation.
  const mentions = state.imagePromptMentions;
  const size = midjourneyOptions ? midjourneyOptions.aspectRatio : modelId === 'gpt-image-2.5' ? tuziImageSize() : $('#imageSize').value;
  const quality = midjourneyOptions ? midjourneyOptions.quality : modelId === 'gpt-image-2.5' ? tuziQuality : $('#imageQuality').value;
  const preparation = startGenerationPreparation('image', form, { prompt:replaceAssetMentions(prompt, mentions), count:midjourneyOptions && imageDrafting() ? quantity / MIDJOURNEY_DRAFT_SIZE : quantity, referenceIds });
  // Edits made in the check dialog apply to this submission only; @mentions in the text still resolve.
  const negativePrompt = midjourneyOptions?.negativePrompt || '';
  const checked = await checkPromptBeforeGeneration(preparation, { modelId, source:'image',
    ...(negativePrompt ? { prompts:[prompt, negativePrompt], labels:['创作描述', '排除内容'], excluded:[1] } : { prompts:[prompt] }) });
  if (!checked) return;
  if (negativePrompt) midjourneyOptions.negativePrompt = checked.prompts[1].trim();
  submitGeneration('image', form, {
    modelId,
    prompt:replaceAssetMentions(checked.prompts[0], mentions),
    ...checked.fields,
    size,
    quality,
    quantity,
    ...(midjourneyOptions ? { midjourneyOptions } : {}),
  }, preparation);
};
$('#imageQuantity').oninput = () => { const input = $('#imageQuantity'); const value = imageQuantityValue(input.value); if (value !== null) input.value = String(value); updateImageCost(); };
$('#imageQuantity').onchange = () => commitImageQuantity($('#imageQuantity').value);
$('#imageQuantityDecrease').onclick = () => changeImageQuantity(-1);
$('#imageQuantityIncrease').onclick = () => changeImageQuantity(1);
$('#videoForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (generationSubmissionForms.has(form)) return;
  syncVideoPromptState();
  const prompt = videoPromptText();
  if (!$('#videoModel').value) return toast('请先选择视频模型');
  if (!prompt.trim()) { toast('请填写创作描述'); videoPromptEditor().focus(); return; }
  if (Array.from(prompt).length > videoPromptLimit()) return;
  syncVideoModelParameters();
  const input = currentVideoFormInput();
  if (!input) return toast('创作参数已变化，请重新选择时长、画幅和清晰度');
  const referenceAssetIds = input.generationType === 'FIRST&LAST' ? [state.videoFrames.first, state.videoFrames.last].filter(Boolean) : [...state.refs.video];
  const mentions = state.videoPromptMentions;
  const preparation = startGenerationPreparation('video', form, { prompt:replaceAssetMentions(prompt, mentions), referenceIds:referenceAssetIds });
  const checked = await checkPromptBeforeGeneration(preparation, { prompts:[prompt], modelId:input.modelId, source:'video' });
  if (!checked) return;
  submitGeneration('video', form, { prompt:replaceAssetMentions(checked.prompts[0], mentions), ...input, referenceAssetIds, ...checked.fields }, preparation);
};
const imageQuantityMin = 1;
const imageQuantityMax = 10;
// Functions, because prices are first shown while this file is still loading.
function imageDrafting(modelId = $('#imageModel')?.value) {
  return isMidjourneyModel(modelId) && midjourneyModel(modelId).draft && !midjourneyEditing(modelId)
  && ($('#imageMjDraft').checked || typesMidjourneyDraft(imagePromptText()) && $('#imageMjResolution')?.value !== '2k');
}
function imageGroupSize() { return imageDrafting() ? MIDJOURNEY_DRAFT_SIZE : 4; }
function imageQuantityConfig(modelId=$('#imageModel')?.value) { const size = imageGroupSize(); return isMidjourneyModel(modelId) ? { min:size, max:2 * size, step:size } : { min:imageQuantityMin, max:imageQuantityMax, step:1 }; }
function imageQuantityValue(value, modelId=$('#imageModel')?.value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const quantity = Number(text);
  if (!Number.isInteger(quantity)) return null;
  const config = imageQuantityConfig(modelId);
  const stepped = config.min + Math.round((quantity - config.min) / config.step) * config.step;
  return Math.min(config.max, Math.max(config.min, stepped));
}
function syncImageQuantityControl() {
  const input = $('#imageQuantity');
  if (!input) return;
  const modelId = $('#imageModel')?.value || '';
  const config = imageQuantityConfig();
  input.min = String(config.min);
  input.max = String(config.max);
  input.step = String(config.step);
  // Drafts come in larger groups: switching keeps the number of groups at one.
  const kind = `${modelId}:${config.step}`;
  if (input.dataset.kind && input.dataset.kind !== kind) input.value = String(config.min);
  input.dataset.kind = kind;
  const quantity = imageQuantityValue(input.value);
  if (quantity !== null) input.value = String(quantity);
}
function updateImageQuantityButtons(value=imageQuantityValue($('#imageQuantity')?.value)) {
  const config = imageQuantityConfig();
  const quantity = value ?? config.min;
  $('#imageQuantityDecrease').disabled = quantity <= config.min;
  $('#imageQuantityIncrease').disabled = quantity >= config.max;
}
function updateImageCost() {
  const cost = $('#imageCost');
  const quantity = $('#imageQuantity');
  if (!cost || !quantity) return;
  syncImageQuantityControl();
  const count = imageQuantityValue(quantity.value) ?? imageQuantityConfig().min;
  const isMidjourney = isMidjourneyModel($('#imageModel')?.value);
  const selectedModel = $('#imageModel')?.value;
  const selectedQuality = selectedModel === 'gpt-image-2.5' ? $('#imageTuziQuality')?.value : ['nano-banana-2.1', 'nano-banana-3', 'seedream-5.0', 'seedream-5.5', 'gpt-image-2.6'].includes(selectedModel) ? $('#imageQuality')?.value : isMidjourney ? midjourneyPriceQuality($('#imageMjResolution')?.value, midjourneyEditing(selectedModel)) : '标准';
  const configuredPrice = state.config.modelPrices?.find(item => item.modelId === (isMidjourney ? midjourneyJobModel(selectedModel, midjourneyEditing(selectedModel)) : selectedModel) && item.quality.toLowerCase() === String(selectedQuality).toLowerCase());
  const unitPrice = configuredPrice?.credits ?? (selectedModel === 'seedream-5.5' ? 3 : selectedModel === 'seedream-5.0' ? 2 : selectedModel === 'nano-banana-3' ? ({ '1k':1.5, '2k':1.5, '4k':2, '8k':4 }[$('#imageQuality')?.value] || 1.5) : ['nano-banana-2.1', 'gpt-image-2.6'].includes(selectedModel) ? 1 : isMidjourney ? midjourneyCredits(selectedModel, $('#imageMjResolution')?.value, midjourneyEditing(selectedModel)) : selectedModel === 'gpt-image-2.5' ? tuziImageCredits[$('#imageTuziQuality')?.value] || 1 : Number(state.pricing.image) || 1);
  const units = isMidjourney ? count / imageGroupSize() : count;
  imageTrialUses = isMidjourney ? trialUsesFor(state.trial, units, { editing:midjourneyEditing(selectedModel), pending:pendingTrialUses }) : 0;
  cost.textContent = creditText((units - imageTrialUses) * unitPrice);
  const free = imageTrialUses > 0 && imageTrialUses === units;
  $('#imageCostCredits').hidden = free;
  $('#imageCostTrial').hidden = !imageTrialUses;
  $('#imageCostTrial').textContent = free ? trialCostText(state.trial.remaining - pendingTrialUses) : imageTrialUses ? `，另有 ${imageTrialUses} 组免费` : '';
  updateImageQuantityButtons(count);
}
function commitImageQuantity(value) {
  const input = $('#imageQuantity');
  const quantity = imageQuantityValue(value) ?? imageQuantityConfig().min;
  input.value = String(quantity);
  updateImageCost();
  return quantity;
}
function changeImageQuantity(delta) {
  const input = $('#imageQuantity');
  const config = imageQuantityConfig();
  const current = imageQuantityValue(input.value) ?? config.min;
  commitImageQuantity(current + delta * config.step);
}
function videoPricingFor(modelId, parameters, quality) {
  const configuredPrice = state.config.modelPrices?.find(item => item.modelId === modelId && item.quality.toLowerCase() === String(quality).toLowerCase());
  if (configuredPrice) return { currency:'credit', amount:configuredPrice.credits, unit:configuredPrice.unit };
  const selectedPricing = parameters?.pricingByQuality?.[quality] || parameters?.pricing;
  if (selectedPricing) return selectedPricing;
  return null;
}
let videoQuoteTimer = 0;
let videoQuoteSequence = 0;
function currentVideoReferenceIds() { const mode = videoGenerationParameters().mode; return mode === 'FIRST&LAST' ? [state.videoFrames.first, state.videoFrames.last].filter(Boolean) : state.refs.video; }
function currentVideoFormInput() {
  const modelId = $('#videoModel')?.value || '';
  const { mode, parameters } = videoGenerationParameters(modelId);
  if (!modelId || !parameters) return null;
  const aspectRatio = String($('#videoAspect')?.value || '').trim();
  const duration = Number($('#videoDuration')?.value);
  const quality = String($('#videoResolution')?.value || '').trim();
  if (!parameters.aspectRatios.includes(aspectRatio) || !Number.isFinite(duration) || !parameters.durations.includes(duration) || !parameters.qualityOptions.includes(quality)) return null;
  return { modelId, aspectRatio, duration, quality, generationType:mode };
}
// Models whose price also counts the length of reference videos. The quote
// uses the length read from the selected files; the final charge is measured
// again when the generation is submitted.
const referenceVideoBilledModelIds = new Set(['happywan','happywan-value']);
const referenceVideoSecondsBySource = new Map();
function readVideoSeconds(src) {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const finish = seconds => { clearTimeout(timer); video.removeAttribute('src'); video.load(); resolve(seconds); };
    const timer = setTimeout(() => finish(null), 15000);
    video.preload = 'metadata'; video.muted = true;
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    video.onerror = () => finish(null);
    video.src = src;
  });
}
function referenceVideoSeconds(ids) {
  let total = 0;
  for (const id of new Set(ids || [])) {
    const file = referenceFileById(id);
    if (file?.kind !== 'video') continue;
    const src = String(file.previewUrl || file.url || '');
    if (!src) continue;
    const known = referenceVideoSecondsBySource.get(src);
    if (known === undefined) {
      referenceVideoSecondsBySource.set(src, null);
      readVideoSeconds(src).then(seconds => { referenceVideoSecondsBySource.set(src, seconds || 0); updateVideoCost(); });
    }
    total += Number(known) || 0;
  }
  return total > 0 ? Math.ceil(Math.round(total * 1000) / 1000) : 0;
}
function currentVideoQuoteInput() {
  const input = currentVideoFormInput();
  const referenceIds = currentVideoReferenceIds();
  if (!input) return null;
  const referenceCounts = referenceCountsForIds(referenceIds);
  const referenceSeconds = referenceVideoBilledModelIds.has(input.modelId) && referenceCounts.video ? referenceVideoSeconds(referenceIds) : 0;
  return { ...input, referenceAssetIds:[], referenceCounts, ...(referenceSeconds ? { referenceVideoSeconds:referenceSeconds } : {}) };
}
function updateVideoCost() {
  const cost = $('#videoCost'); const duration = $('#videoDuration'); if (!cost || !duration) return;
  clearTimeout(videoQuoteTimer);
  const sequence = ++videoQuoteSequence;
  const input = currentVideoQuoteInput();
  if (!input) { state.modelQuote = null; cost.textContent = '—'; return; }
  const routed = ['wan-3.0','wan-3.0-value','happywan','happywan-value','kling-4.0','kling-4.5','kling-4.5-value','muse-2.0','muse-2.0-value','seedance-2.6','seedance-2.6-value','seedance-2.6-flash','seedance-2.6-flash-value','seedance-2.0','seedance-2.0-mini','seedance-2.0-mini-value','seedance-2.0-fast','seedance-2.0-fast-value','seedance-2.5','seedance-2.5-slow','seedance-2.5-flash','magi-2','seedance-2.5-flash-value','magi-2-value','seedance-2.0-value','seedance-2.5-value'].includes(input.modelId);
  if (routed) {
    const signature = JSON.stringify(input);
    if (state.modelQuote?.signature === signature) { cost.textContent = creditText(state.modelQuote.credits); return; }
    // Show the price-card price at once; the route quote replaces it shortly.
    cost.textContent = creditText(configuredVideoCredits(input));
    videoQuoteTimer = setTimeout(async () => { try { const quote = await api('/api/model-quote', { method:'POST', body:JSON.stringify(input) }); if (sequence !== videoQuoteSequence) return; state.modelQuote = { ...quote, signature }; cost.textContent = creditText(quote.credits); } catch { if (sequence !== videoQuoteSequence) return; state.modelQuote = null; cost.textContent = '暂不可用'; } }, 180);
    return;
  }
  state.modelQuote = null;
  cost.textContent = creditText(configuredVideoCredits(input));
}
// Credits from the configured price list, the same prices the price cards show.
function configuredVideoCredits(input) {
  const parameters = videoModelParameters(input.modelId, input.generationType); const selectedPricing = videoPricingFor(input.modelId, parameters, input.quality); const fixedPrice = selectedPricing?.unit === 'request' ? Number(selectedPricing.amount) / (selectedPricing.currency === 'credit' ? 1 : Number(state.pricing.yuanPerCredit || 0.1)) : null; const perSecondPrice = selectedPricing?.unit === 'second' ? Number(selectedPricing.amount) : null;
  const referenceSeconds = Number(input.referenceVideoSeconds) || 0;
  if (fixedPrice !== null) return fixedPrice * (1 + referenceSeconds / Math.max(1, Number(input.duration) || 1));
  return (input.duration + referenceSeconds) * (perSecondPrice ?? state.pricing.videoPerSecond);
}
$('#videoModel').onchange = () => {
  const hadFirstLast = state.videoGenerationType === 'FIRST&LAST';
  const supportsReference = supportsVideoMode('REFERENCE');
  const supportsFirstLast = supportsVideoFirstLast();
  const keepsFrames = supportsFirstLast && (hadFirstLast || !supportsReference);
  if ((state.videoFrames.first || state.videoFrames.last) && !keepsFrames) {
    state.refs.video = [state.videoFrames.first, state.videoFrames.last, ...state.refs.video].filter(Boolean);
    state.videoFrames = { first:'', last:'' };
  }
  if (supportsReference) state.refs.video = normalizeVideoReferenceIds(state.refs.video);
  else if (!supportsFirstLast) state.refs.video = [];
  state.videoGenerationType = hadFirstLast && supportsFirstLast ? 'FIRST&LAST' : 'TEXT';
  syncVideoModelParameters({ reset:true });
  renderReferences();
};
$('#videoDuration').onchange = () => { syncVideoModelParameters(); updateVideoCost(); };
$('#videoResolution').onchange = () => syncVideoModelParameters();
$('#videoAspect').onchange = () => syncVideoModelParameters();

const priceUnitLabels = Object.freeze({song:'首',request:'次',image:'张',second:'秒',ten_thousand_characters:'万字符',voice:'音色（首次配音）'});
function priceUnitLabel(unit) { return priceUnitLabels[unit] || '秒'; }
// Sorts quality tiers the way people read them (480p < 720p < 2k) so the card
// always opens on the cheapest tier without relying on upstream ordering.
function priceQualityWeight(quality) {
  const text = String(quality || '');
  const kilo = text.match(/([\d.]+)\s*k/i);
  if (kilo) return Number(kilo[1]) * 1000;
  const plain = text.match(/[\d.]+/);
  return plain ? Number(plain[0]) : 0;
}
function priceAmountText(yuan) { return Number(yuan).toFixed(2); }
// 每张价格是整组价格除以 4，可能有三位小数（如 0.175），四舍五入会和实际扣费对不上。
function rowAmountText(row) { return row.unit === 'image' && Math.abs(row.yuan * 100 - Math.round(row.yuan * 100)) > 1e-6 ? Number(row.yuan).toFixed(3) : priceAmountText(row.yuan); }
// Midjourney 一次出四张，按次收费，但价格按每张展示，用户更容易和其他图片模型比较。
function perImagePriceRow(row) {
  const count = Number(row?.imagesPerRequest);
  return count > 1 ? { ...row, yuan:Number(row.yuan) / count, credits:Number(row.credits) / count, unit:'image' } : row;
}
function priceCreditsText(credits, unit) {
  const amount = unit === 'second' ? Number(credits).toFixed(1) : creditText(credits);
  return `${amount} 积分 / ${priceUnitLabel(unit)}`;
}
// Per-request video prices also show the per-second equivalent over the
// longest length the model offers, e.g. "/ 次（≈¥0.13/s）".
function priceUnitText(row) {
  const perSecond = requestPricePerSecond(row);
  return `/ ${priceUnitLabel(row.unit)}${perSecond === null ? '' : `（≈¥${priceAmountText(perSecond)}/s）`}`;
}
function modelPriceCard(modelId, rows, kind, maxSeconds = 0) {
  const label = rows[0]?.label || modelId;
  const tiers = rows.map(row => priceComparisonRow(modelId, kind === 'video' && row.unit === 'request' && !(Number(row.maxDuration) > 0) && maxSeconds > 0 ? { ...row, maxDuration:maxSeconds } : row)).sort((a, b) => priceQualityWeight(a.quality) - priceQualityWeight(b.quality));
  const active = tiers.reduce((cheapest, item) => (Number(item.yuan) < Number(cheapest.yuan) ? item : cheapest), tiers[0]);
  const discount = officialPriceDiscount(modelId, active);
  const meta = kind === 'music' ? '音乐生成 · 按首计费' : kind === 'image' ? (Number(rows[0]?.imagesPerRequest) > 1 ? `图像生成 · 每次生成 ${rows[0].imagesPerRequest} 张` : '图像生成 · 按次计费') : '视频生成 · ' + (tiers.every(item => item.unit === 'request') ? '按次计费' : tiers.every(item => item.unit === 'second') ? '按秒计费' : '按所选清晰度计费');
  const tierRow = tiers.length > 1
    ? `<div class="price-tier-row" role="group" aria-label="${esc(label)} 清晰度">${tiers.map(item => `<button class="price-tier${item === active ? ' active' : ''}" type="button" aria-pressed="${item === active ? 'true' : 'false'}" data-discount="${esc(officialPriceDiscount(modelId, item)?.label || '')}" data-discount-detail="${esc(officialPriceDiscount(modelId, item)?.detail || '')}" data-amount="${rowAmountText(perImagePriceRow(item))}" data-unit="${esc(priceUnitText(perImagePriceRow(item)))}" data-credits="${esc(priceCreditsText(perImagePriceRow(item).credits, perImagePriceRow(item).unit))}">${esc(item.quality)}</button>`).join('')}</div>`
    : `<div class="price-tier-row"><span class="price-tier price-tier-static">${esc(tiers[0].quality)}</span></div>`;
  return `<article class="price-model-card"><header class="price-model-card-head">${modelIcon(modelId)}<div><h3>${esc(label)}</h3><small>${meta}</small></div><span class="price-model-discount"${discount ? '' : ' hidden'} title="${esc(discount?.detail || '')}" aria-label="${esc(discount ? `${discount.label}。${discount.detail}` : '')}">${esc(discount?.label || '')}</span></header><div class="price-model-figure"><span class="price-model-currency">¥</span><strong class="price-model-amount">${rowAmountText(perImagePriceRow(active))}</strong><span class="price-model-unit">${esc(priceUnitText(perImagePriceRow(active)))}</span></div><p class="price-model-credits">${priceCreditsText(perImagePriceRow(active).credits, perImagePriceRow(active).unit)}</p>${tierRow}</article>`;
}
function catalogPriceItems(items) {
  return items?.filter(item => item?.kind !== 'audio' || item.modelId?.startsWith('suno-'));
}
function renderModelPrices(items = state.config?.modelPrices || []) {
  const body = $('#modelPriceBody');
  if (!body) return;
  const visibleItems = catalogPriceItems(items).filter(item => item.available === true && item.enabled !== false && item.availability !== 'coming-soon' && Number.isFinite(Number(item.credits)) && Number.isFinite(Number(item.yuan)));
  if (!visibleItems.length) { body.innerHTML = '<div class="price-catalog-empty">暂时没有可用的模型价格。</div>'; return; }
  const videoModels = state.config?.videoCapabilities?.models || [];
  const videoModelIds = new Set(videoModels.map(model => model.id));
  const modelMaxSeconds = modelId => Math.max(0, ...(videoModels.find(model => model.id === modelId)?.modes || []).flatMap(mode => mode.durations || []).map(Number).filter(Number.isFinite));
  const videoModelOrderMap = new Map(videoModelOptions().map((model, index) => [model.id, index]));
  const groups = [...new Set(visibleItems.map(item => item.modelId))].map(modelId => {
    const rows = visibleItems.filter(item => item.modelId === modelId);
    return { modelId, rows, kind: modelId.startsWith('suno-') ? 'music' : videoModelIds.has(modelId) || rows.some(row => row.unit !== 'request') ? 'video' : 'image' };
  });
  const sections = [{ kind:'video', title:'视频模型', hint:'按次或按秒计费' }, { kind:'image', title:'图像模型', hint:'按次计费' }, { kind:'music', title:'音乐模型', hint:'按首计费' }];
  body.innerHTML = sections.map(section => {
    const cards = groups.filter(group => group.kind === section.kind);
    if (section.kind === 'video') cards.sort((left, right) => {
      const leftOrder = videoModelOrderMap.get(left.modelId) ?? Number.MAX_SAFE_INTEGER;
      const rightOrder = videoModelOrderMap.get(right.modelId) ?? Number.MAX_SAFE_INTEGER;
      return leftOrder - rightOrder;
    });
    if (!cards.length) return '';
    return `<section class="price-section"><header class="price-section-head"><h4>${section.title}</h4><span>${cards.length} 个 · ${section.hint}</span></header><div class="price-section-grid">${cards.map(card => modelPriceCard(card.modelId, card.rows, card.kind, modelMaxSeconds(card.modelId))).join('')}</div></section>`;
  }).join('');
}

const modelPriceAutoOpenKey = 'gugu:model-price-auto-open-date';
const modelPriceNotice = createModelPriceNotice({
  storage: { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  accountKey: () => state.user?.id || state.user?.username || 'anonymous',
  onChange: changed => {
    const button = $('#modelPriceButton');
    button.querySelector('.price-change-dot').hidden = !changed;
    const label = changed ? '查看实时模型价格，价格有变化' : '查看实时模型价格';
    button.setAttribute('aria-label', label);
    button.setAttribute('data-rail-tip', changed ? '实时模型价格 · 有变化' : '实时模型价格');
  },
});
function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
function modelPriceAutoOpenStorageKey() {
  const account = state.user?.id || state.user?.username || 'anonymous';
  return `${modelPriceAutoOpenKey}:${encodeURIComponent(String(account))}`;
}
function hasAutoOpenedModelPricesToday() {
  try { return localStorage.getItem(modelPriceAutoOpenStorageKey()) === localDateKey(); }
  catch { return false; }
}
function markModelPricesAutoOpened() {
  try { localStorage.setItem(modelPriceAutoOpenStorageKey(), localDateKey()); }
  catch {}
}
async function openModelPriceDialog({ auto = false } = {}) {
  const dialog = $('#modelPriceDialog');
  if (!dialog || dialog.open || (auto && hasAutoOpenedModelPricesToday())) return;
  if (auto) markModelPricesAutoOpened();
  renderModelPrices();
  dialog.showModal();
  modelPriceNotice.markViewed(catalogPriceItems(state.config?.modelPrices));
  const requestAccount = accountScope.snapshot();
  try {
    const config = await refreshConfig();
    if (!config || !accountScope.isCurrent(requestAccount)) return;
    renderModelPrices(config.modelPrices || []);
  }
  catch { if (!(state.config?.modelPrices || []).length) $('#modelPriceBody').innerHTML = '<div class="price-catalog-empty">价格获取失败，请稍后重试。</div>'; }
}
// Tier chips swap the headline price in place; the dialog body is a stable
// element so one delegated listener survives every re-render.
$('#modelPriceBody')?.addEventListener('click', event => {
  const tier = event.target.closest('.price-tier[data-amount]');
  const card = tier?.closest('.price-model-card');
  if (!card || tier.classList.contains('active')) return;
  for (const button of card.querySelectorAll('.price-tier')) {
    const selected = button === tier;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
  const amount = card.querySelector('.price-model-amount');
  const unit = card.querySelector('.price-model-unit');
  const credits = card.querySelector('.price-model-credits');
  if (amount) amount.textContent = tier.dataset.amount || '';
  if (unit) unit.textContent = tier.dataset.unit || '/ 秒';
  if (credits) credits.textContent = tier.dataset.credits || '';
  const discount = card.querySelector('.price-model-discount');
  if (discount) {
    discount.textContent = tier.dataset.discount || '';
    discount.title = tier.dataset.discountDetail || '';
    discount.hidden = !tier.dataset.discount;
    discount.setAttribute('aria-label', tier.dataset.discount ? `${tier.dataset.discount}。${tier.dataset.discountDetail || ''}` : '');
  }
  const figure = card.querySelector('.price-model-figure');
  if (figure) { figure.classList.remove('price-figure-flash'); void figure.offsetWidth; figure.classList.add('price-figure-flash'); }
});
$('#modelPriceButton').onclick = () => { void openModelPriceDialog(); };
$('#closeModelPrice').onclick = () => $('#modelPriceDialog').close();
$('#modelPriceDialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });

function assetFileInfoText(file, width=file?.width, height=file?.height) { if (!file) return '暂无成品文件'; const dimensions = width && height ? ` · ${width} × ${height} px` : ''; return `${formatBytes(file.size)}${dimensions}`; }
function renderPreviewGenerationDetails(file, fileText=assetFileInfoText(file)) {
  const task = taskForAsset(file);
  const details = $('#previewGenerationDetails');
  const promptSection = $('#previewGenerationPrompt');
  const advanced = $('#previewGenerationAdvanced');
  if (!details || !promptSection || !advanced) return;
  const available = Boolean(task);
  details.classList.toggle('hidden', !available);
  promptSection.classList.toggle('hidden', !available || !task.prompt);
  advanced.classList.toggle('hidden', !available);
  if (!available) return;
  $('#previewGenerationPromptText').textContent = task.prompt || '';
  $('#previewGenerationCoreMeta').innerHTML = generationParameterRows(task);
  $('#previewGenerationDetailMeta').innerHTML = generationSupplementalRows(task, fileText, 'previewGenerationFile');
  const prompt = $('#previewGenerationPromptText');
  const toggle = $('#previewGenerationPromptToggle');
  toggle.classList.add('hidden');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.textContent = '展开全部';
  requestAnimationFrame(() => toggle.classList.toggle('hidden', prompt.scrollHeight <= prompt.clientHeight + 1));
}
function renderPreviewMeta(file, width=file.width, height=file.height) {
  renderPreviewGenerationDetails(file, assetFileInfoText(file, width, height));
  $('#previewDetailMeta').innerHTML = detailRow('素材类型', file.kind === 'image' ? '图片' : file.kind === 'audio' ? '音频' : '视频')
    + detailRow('画面尺寸', file.kind === 'audio' ? '—' : width && height ? `${width} × ${height} px` : '读取中', 'previewDimensions')
    + detailRow('文件大小', formatBytes(file.size))
    + detailRow('文件格式', file.mimeType || '—')
    + detailRow('添加时间', fullDateText(file.createdAt))
    + detailRow('原始文件名', file.name);
}
function usePreviewAsset(target) { const file = state.files.find(item => item.id === state.previewFileId); if (!file || file.kind !== 'image') return; if (target === 'video' && !$('#videoModel').value) return toast('请先选择视频模型'); if (target === 'video' && supportsVideoFirstLast() && state.videoGenerationType === 'FIRST&LAST') { const frame = state.videoFrames.first ? 'last' : 'first'; state.videoFrames[frame] = file.id; } else { const limit = target === 'video' ? videoReferenceLimit() : 7; if (!state.refs[target].includes(file.id)) state.refs[target] = [file.id, ...state.refs[target]].slice(0, limit); } $('#previewDialog').close(); navigate(target); renderReferences(); toast(`已将“${assetDisplayName(file)}”设为${target === 'video' && supportsVideoFirstLast() && state.videoGenerationType === 'FIRST&LAST' ? '视频帧图片' : '参考图'}`); }
async function copyPreviewGenerationPrompt() { const task = taskForAsset(fileById(state.previewFileId)); const prompt = task?.prompt || ''; if (!prompt) return toast('暂无可复制的创作描述'); try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(prompt); else if (!copyTextFallback(prompt)) throw new Error('copy failed'); toast('创作描述已复制'); } catch { toast('复制失败，请手动选择文字复制'); const text = $('#previewGenerationPromptText'); const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(text); selection.removeAllRanges(); selection.addRange(range); } }
let previewNameEditing = false;
let previewNameSaving = false;
const previewNamePencilIcon = '<svg class="asset-name-edit-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16-.8 4.8L8 20 19.2 8.8a2 2 0 0 0-2.8-2.8L5.2 17.2"/><path d="m14.8 7.2 2.8 2.8"/></svg>';
const previewNameCheckIcon = '<svg class="asset-name-edit-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.3 4.3L19 7.2"/></svg>';
function previewNameError(message = '') { const error = $('#previewNameError'); error.textContent = message; error.classList.toggle('hidden', !message); }
function setPreviewNameEditing(editing) {
  previewNameEditing = editing;
  const display = $('#previewName');
  const input = $('#previewNameInput');
  const button = $('#editPreviewName');
  if (!display || !input || !button) return;
  display.classList.toggle('hidden', editing);
  input.classList.toggle('hidden', !editing);
  button.innerHTML = editing ? previewNameCheckIcon : previewNamePencilIcon;
  button.setAttribute('aria-label', editing ? '保存文件名' : '修改文件名');
  button.title = editing ? '保存文件名' : '修改文件名';
  button.disabled = false;
}
function resetPreviewNameEditing() {
  previewNameSaving = false;
  previewNameError();
  setPreviewNameEditing(false);
  const input = $('#previewNameInput');
  if (input) input.value = '';
}
function beginPreviewNameEditing() {
  const file = state.files.find(item => item.id === state.previewFileId);
  if (!file || previewNameSaving) return;
  previewNameError();
  $('#previewNameInput').value = file.name || '';
  setPreviewNameEditing(true);
  requestAnimationFrame(() => { const input = $('#previewNameInput'); input.focus(); input.select(); });
}
function updatePreviewFileName(file, name) {
  const identifiers = new Set([file.id, file.localId, file.cloudAssetId].filter(Boolean));
  for (const item of [file, ...state.files, ...mediaController.libraryState().files]) {
    if (identifiers.has(item.id) || identifiers.has(item.localId) || identifiers.has(item.cloudAssetId)) item.name = name;
  }
  recordIndexes.invalidateFiles();
}
async function renameCanvasFile(file,name) {
  const account=accountScope.snapshot();
  const cloudId=file.cloudAssetId||(!file.localOnly?file.id:'');
  if(cloudId)await api(`/api/files/${encodeURIComponent(cloudId)}`,{method:'PATCH',body:JSON.stringify({name})});
  if(!accountScope.isCurrent(account))throw new Error('账号已切换，请重新打开项目');
  if(window.guguDesktop?.media?.renameLocal&&(file.localId||file.localStatus==='saved'||String(file.url||'').startsWith('gugu-media://'))){
    await window.guguDesktop.media.renameLocal({assetId:file.localId||file.id,name});
  }else if(!cloudId){
    await api(`/api/files/${encodeURIComponent(file.cloudAssetId||file.id)}`,{method:'PATCH',body:JSON.stringify({name})});
  }
  if(!accountScope.isCurrent(account))throw new Error('账号已切换，请重新打开项目');
  updatePreviewFileName(file,name);
  return {...file,name};
}
async function savePreviewName({ close = false } = {}) {
  if (!previewNameEditing || previewNameSaving) return false;
  const file = state.files.find(item => item.id === state.previewFileId);
  if (!file) { resetPreviewNameEditing(); return false; }
  let name = String($('#previewNameInput').value || '').trim().replace(/[\\r\\n]/g, '').slice(0, 160);
  if (!name) { previewNameError('请输入文件名。'); $('#previewNameInput').focus(); return false; }
  if (name === String(file.name || '').trim()) { setPreviewNameEditing(false); if (close) $('#previewDialog').close(); return true; }
  previewNameSaving = true;
  $('#editPreviewName').disabled = true;
  previewNameError();
  try {
    if (!window.guguDesktop?.media?.renameLocal) throw new Error('桌面文件能力尚未就绪，请重启客户端后再试');
    await renameCanvasFile(file,name);
    $('#previewName').textContent = assetDisplayName(file);
    renderPreviewMeta(file, file.width, file.height);
    setPreviewNameEditing(false);
    renderFiles();
    toast('文件名已保存');
    if (close) $('#previewDialog').close();
    return true;
  } catch (error) {
    previewNameError(error.message || '保存文件名失败');
    return false;
  } finally {
    previewNameSaving = false;
    if (previewNameEditing) $('#editPreviewName').disabled = false;
  }
}
function openPreview(id) { const file = state.files.find(item => item.id === id); if (!file || !requireDesktopLocalAsset(file)) return; resetPreviewNameEditing(); const displayName = assetDisplayName(file); state.previewFileId = id; $('#deletePreview').disabled = false; $('#deletePreview').textContent = '删除素材'; $('#previewMedia').innerHTML = file.kind === 'image' ? `<img src="${file.url}" alt="${esc(displayName)}">` : file.kind === 'audio' ? `<div class="asset-audio-preview">${musicCoverImage(musicCoverForAsset(file))}<audio src="${file.url}" controls autoplay></audio></div>` : `<video src="${file.url}" controls autoplay></video>`; $('#previewName').textContent = displayName; $('#previewUseActions').classList.toggle('hidden', file.kind !== 'image'); $('#maskPreview').classList.toggle('hidden', !maskedEditModels().length); $('#maskPreview').textContent = maskedEditText(); renderPreviewMeta(file); if (file.kind === 'image') { const image = $('#previewMedia img'); const syncImage = () => { file.width = image.naturalWidth; file.height = image.naturalHeight; fitDetailMedia(image, file.width, file.height); renderPreviewMeta(file, file.width, file.height); }; if (image.complete) syncImage(); else image.onload = syncImage; } else if (file.kind === 'video') { const video = $('#previewMedia video'); video.onloadedmetadata = () => { file.width = video.videoWidth; file.height = video.videoHeight; fitDetailMedia(video, file.width, file.height); renderPreviewMeta(file, file.width, file.height); }; } configureLocalFileAction($('#previewDownload'), file); $('#previewDialog').showModal(); }
$('#usePreviewForImage').onclick = () => usePreviewAsset('image');
$('#maskPreview').onclick = () => { const file = fileById(state.previewFileId); openMaskedEdit(file, { sourceGenerationId:taskForAsset(file)?.id }); };
$('#usePreviewForVideo').onclick = () => usePreviewAsset('video');
$('#editPreviewName').onclick = event => { event.stopPropagation(); if (previewNameEditing) void savePreviewName(); else beginPreviewNameEditing(); };
$('#previewNameInput').addEventListener('click', event => event.stopPropagation());
$('#previewNameInput').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void savePreviewName(); } else if (event.key === 'Escape') { event.stopPropagation(); resetPreviewNameEditing(); } });
$('#closePreview').onclick = () => { if (previewNameEditing) void savePreviewName({ close:true }); else $('#previewDialog').close(); };
$('#deletePreview').onclick = async () => { if ($('#deletePreview').disabled) return; const file = state.files.find(item => item.id === state.previewFileId); if (!file || !await confirmFileDeletion(file)) return; const button = $('#deletePreview'); button.disabled = true; try { await removeFile(file); $('#previewDialog').close(); toast(file.sourceGenerationId ? '作品及关联文件已删除' : '文件已删除'); } catch (error) { toast(error.message); } finally { button.disabled = false; } };


$('#previewDialog').addEventListener('click', event => {
  if (previewNameEditing && event.target !== $('#previewNameInput') && !event.target.closest('#editPreviewName')) {
    const clickedInteractive = event.target.closest('button, a, input, select, textarea');
    if (!clickedInteractive || event.target === event.currentTarget) { event.preventDefault(); void savePreviewName({ close:event.target === event.currentTarget }); return; }
  }
  if (event.target === event.currentTarget) $('#previewDialog').close();
});
$('#previewDialog').addEventListener('close', () => { resetDetailFit($('#previewDialog')); $('#previewMedia').innerHTML = ''; $('#deletePreview').disabled = false; resetPreviewNameEditing(); state.previewFileId = null; });
$('#copyPreviewGenerationPrompt').onclick = copyPreviewGenerationPrompt;
$('#previewGenerationPromptToggle').onclick = () => { const prompt = $('#previewGenerationPromptText'); const toggle = $('#previewGenerationPromptToggle'); const expanded = prompt.classList.toggle('expanded'); toggle.setAttribute('aria-expanded', String(expanded)); toggle.textContent = expanded ? '收起描述' : '展开全部'; };

async function bootstrap() {
  prefetchRouteModule(routeFromPath(window.location.pathname));
  // The inline boot guard in index.html stands down once this script runs.
  window.guguAppStarted = true;
  const desktopReady = await initDesktopBridge().catch(error => { console.warn('[desktop] 初始化工作区桥接失败', error); return false; });
  if (!desktopReady) {
    showBoot('请使用 GuGu AI 客户端', '创作工作台不支持浏览器访问。');
    return;
  }
  showBoot();
  try {
    const { user } = await api('/api/auth/me');
    await enterApp(user);
  } catch (error) {
    if (error.status === 401) {
      showAuth();
      if (window.location.pathname !== authPath) window.history.replaceState({ route:'login' }, '', authPath);
    } else {
      showBoot('无法恢复工作区', '请检查网络后重试。', { retry:true });
    }
  }
  renderReferences();
}
$('#bootRetry').onclick = () => bootstrap();
function activeGenerationIds() {
  const historyTasks = Object.values(state.generationHistory || {}).flatMap(entry => entry?.loaded ? entry.items : []);
  return [...new Set([...state.tasks, ...historyTasks].filter(task => ['queued', 'running'].includes(task.status)).map(task => String(task.id || '')).filter(Boolean))];
}
let pendingLocalDeliverySyncAt = 0;
let pendingLocalDeliverySyncEpoch = -1;
function retryPendingLocalDeliveries() {
  if (!state.user || !window.guguDesktop?.sync || !desktopSyncInfo.deviceId || !desktopSyncInfo.workspaceId) return;
  const historyTasks = Object.values(state.generationHistory || {}).flatMap(entry => entry?.loaded ? entry.items : []);
  const assetIds = [...new Set([...state.tasks, ...historyTasks]
    .filter(task => task?.status === 'completed' && task.assetId)
    .map(task => String(task.assetId))
    .filter(assetId => {
      const file = fileById(assetId);
      const download = mediaController.downloadState(assetId);
      return file?.localStatus !== 'missing'
        && (!file || file.localStatus !== 'saved' || !String(file.url || '').startsWith('gugu-media://'))
        && !['downloading', 'retrying', 'failed'].includes(download?.status);
    }))].slice(0, 500);
  if (!assetIds.length) return;
  const currentTime = Date.now();
  if (pendingLocalDeliverySyncEpoch === desktopAccountEpoch && currentTime - pendingLocalDeliverySyncAt < 15_000) return;
  pendingLocalDeliverySyncEpoch = desktopAccountEpoch;
  pendingLocalDeliverySyncAt = currentTime;
  void syncDesktopDeliveries({ assetIds }).catch(error => console.warn('[desktop] 待接收文件重新同步失败', error.message));
}
const taskPoller = createTaskPoller({
  setTimeoutFn: window.setTimeout.bind(window),
  clearTimeoutFn: window.clearTimeout.bind(window),
  isHidden: () => document.hidden,
  getUser: () => state.user,
  getActiveIds: activeGenerationIds,
  loadActiveTasks: () => loadTasks({ background: true, activeOnly: true }),
  loadNotifications,
  activeDelay: activePollDelay,
  notificationDelay: notificationPollDelay,
});
const scheduleTaskPoll = taskPoller.scheduleTaskPoll;
const scheduleNotificationPoll = taskPoller.scheduleNotificationPoll;
window.guguDesktop?.window?.onBackgroundTaskTick?.(() => {
  void taskPoller.pollActiveInBackground();
  retryPendingLocalDeliveries();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    taskPoller.onHidden();
    return;
  }
  if (state.user) {
    pruneExpiredTransientFailures();
    const requestAccount = accountScope.snapshot();
    void Promise.all([loadTasks({ background:true, activeOnly:true }), loadNotifications()]).then(() => {
      if (!document.hidden && state.user && accountScope.isCurrent(requestAccount)) {
        scheduleTaskPoll();
        scheduleNotificationPoll();
      }
    });
  }
});
let localReconcileRequest = null;
function refreshLocalFileAvailability() {
  if (!window.guguDesktop || !state.user || document.hidden) return;
  retryPendingLocalDeliveries();
  if (localReconcileRequest) return;
  localReconcileRequest = mediaController.refreshLocalAvailability().finally(() => { localReconcileRequest = null; });
}
window.addEventListener('focus', refreshLocalFileAvailability);
document.addEventListener('visibilitychange', refreshLocalFileAvailability);
window.setInterval(refreshLocalFileAvailability, 15000);
await bootstrap();
scheduleTaskPoll();
scheduleNotificationPoll();
