import { joinMusic, encodeMusicMp3, musicSoundEnd } from './services/music-join.mjs';
import { musicModels } from './public/features/music/catalog.js';
import { createSunoProvider, musicReferenceMinSeconds, musicReferenceTooShortMessage, sunoCoverUrl } from './providers/duomi-suno.mjs';
import { advanceMusicJob, LYRICS_CREDITS } from './services/music-generation.mjs';
import { createSpeechService } from './services/speech-generation.mjs';
import { generateMinimaxSpeech } from './providers/minimax-speech.mjs';
import { speechModels } from './public/features/speech/catalog.js';
import { tuziImageRetryUrl } from './desktop/media-retry.mjs';
import { editVideoLayers } from './services/agent-video-edit.mjs';
import { createAgentSessionRepository } from './repositories/agent-sessions.mjs';
import { textModels } from './lib/text-models.mjs';
import { seedreamModel } from './lib/seedream.mjs';
import { createAgentGateway, agentConfig } from './lib/agent/gateway.mjs';
import { createAgentSkills } from './lib/agent/skills.mjs';
import { createAgentTools } from './lib/agent/tools.mjs';
import { createModelExperienceRepository } from './repositories/model-experience.mjs';
import { createAgentRuntime } from './lib/agent/runtime.mjs';
import { createAgentRouteHandler } from './server/routes/agent.mjs';
import { createProjectListRouteHandler } from './server/routes/projects.mjs';
import { probeVideo, readVideoFrames, detectVideoBoundaries, extractSourceAudio, inspectVideoAudio, composeVideoClips, burnVideoCaptions, probeAudioTrack, prepareSpeechAudio } from './services/agent-video-analysis.mjs';
import { transcribeDeepgramAudio } from './services/agent-speech-transcription.mjs';
import { createAgentImageReader } from './services/agent-image-analysis.mjs';
import http from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { validateDownloadedMedia } from './desktop/media-integrity.mjs';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { conservativeInputTokenUpperBound, creditsToMicro, llmRatesFromEnv, llmReservationMicro, normalizeWallet } from './lib/billing.mjs';
import { closeDatabase, openDatabase, resolveDbFile, sql, tx } from './lib/db.mjs';
import { chargeGenerationBatchMicro, chargeGenerationMicro, configureLedger, markLlmBillingReconcile, recentCreditEntries, refundGenerationMicro, releaseLlmCredits, reserveLlmCredits, settleLlmCredits, walletOf } from './lib/ledger.mjs';
import { onboardingPending } from './lib/onboarding.mjs';
import { claimLegacyWorkspace, claimUploadIntent, decodeCursor, encodeCursor, completeUploadIntentWithAsset, configureCursors, countActiveUploadIntents, cancelUploadIntent, createSessionRecord, createSmsUser, createUploadIntent, deleteAsset, deleteDramaProject, deleteSession, expireUploadIntent, expireUploadIntents, findAsset, findAssetBySha256, findCloudAssets, listAssetsWithObjects, findDramaProject, findGeneration, findUploadIntent, findUserById, findUserByLogin, findUserByPhoneNumber, latestDramaProject, listAssetChanges, listAssets, listDramaProjects, listGenerations, listLyricsGenerations, listPendingAssetDeliveries, listPendingGenerations, listRecoverableUploadIntents, markAssetDeliveryPending, markAssetDeliveryReady, markUploadIntentFailed, parseLimit, purgeExpiredSessions, registerUser, saveAssetRecord, saveDramaProjectRecord, saveGenerationRecord, renewSession, updateUserProfile, userForSession } from './lib/store.mjs';
import { clearGenerationHold, generationHoldActive, generationHoldState, lostByRestart, prepareInterruptedResubmission } from './services/generation-hold.mjs';
import { claimGenerationJobs, completeGenerationJob, createGenerationRequest, enqueueGenerationJob, findGenerationRequest, generationJobLeaseActive, generationQueueStats, releaseAbandonedGenerationJobs, rescheduleGenerationJob, renewGenerationJobLease, revokeGenerationJobs } from './repositories/generation-jobs.mjs';
import { STORYBOARD_ENGINE_VERSION } from './lib/storyboard-engine.mjs';
import { callLlm, isLlmConfigured, llmConfigFromEnv } from './lib/llm-client.mjs';
import { buildVideoPayload, billsReferenceVideoSeconds, VIDEO_MODEL_IDS, LEGACY_VIDEO_MODEL_IDS, MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY } from './lib/video-capabilities.mjs';
import { createProviderAdapterRegistry } from './lib/provider-adapters.mjs';
import { generationRequestFingerprint } from './lib/generation-service.mjs';
import { createProjectService } from './services/projects.mjs';
import { visibleGenerationPrompt } from './lib/drama-style.mjs';
import { createDirectorService } from './services/director.mjs';
import { createDuomiProvider } from './providers/duomi.mjs';
import { createTuziProvider } from './providers/tuzi.mjs';
import { createWjImageProvider } from './providers/wj-image.mjs';
import { createDiwImageProvider } from './providers/diw-image.mjs';
import { createYkImageProvider } from './providers/yk-image.mjs';
import { createTtapiImageProvider } from './providers/ttapi-image.mjs';
import { createEphoneMidjourneyProvider } from './providers/ephone-midjourney.mjs';
import { hasStyleReference } from './providers/midjourney-prompt.mjs';
import { apilioMidjourneyMode, MJAPI_PROVIDER, createTuziMidjourneyProvider, tuziMidjourneyMaxPollMs, tuziMidjourneyMode } from './providers/tuzi-midjourney.mjs';
import { kling45Channel } from './lib/kling-45-channels.mjs';
import { createReferenceImageFitter, referenceImageByteBudget, slowReferenceDownloads } from './services/reference-image-fit.mjs';
import { GPT_IMAGE_26_ASPECTS } from './lib/gpt-image-26.mjs';
import { createTtapiProvider } from './providers/ttapi.mjs';
import { createCntcnProvider } from './providers/cntcn.mjs';
import { createRoutedProvider } from './providers/routed.mjs';
import { createAutodlProvider } from './providers/autodl.mjs';
import { createAliyunVsrProvider } from './providers/aliyun-vsr.mjs';
import { VIDEO_UPSCALE_MODEL_ID, VIDEO_UPSCALE_PROVIDER } from './public/features/generation/upscale.js';
import { createVideoUpscaleService } from './services/video-upscale.mjs';
import { paintCutOut, pasteRedrawnFiles } from './services/mask-paste.mjs';
import { createImage4kService, image4kJob, image4kNeedsDrawingRoute, supports4k, useDrawingRoute } from './services/image-4k.mjs';
import { createMaskedEditService } from './services/masked-edit.mjs';
import { createMidjourneyActionService, supportsActions } from './services/midjourney-actions.mjs';
import { midjourneyActionLabel } from './public/features/generation/midjourney-actions.js';
import { IMAGE_4K_CREDITS, IMAGE_4K_LABEL, IMAGE_4K_MODEL_ID, IMAGE_4K_PRICE_QUALITY, isImage4kTask } from './public/features/generation/image-4k.js';
import { createMediaRetentionService } from './services/media-retention.mjs';
import { createOaiProvider } from './providers/oai.mjs';
import { generationAttemptContext, generationRetryAllowed, isValueVideoTask, nextRouteRequest, outageRetryDelayMs, prepareGenerationRetry, refreshGenerationRetryRoute } from './services/generation-retry.mjs';
import { createGenerationAdminControl } from './services/generation-admin-control.mjs';
import { isPromptContentRejection, repairGenerationPrompt } from './services/generation-prompt-repair.mjs';
import { createProviderTransport } from './providers/transport.mjs';
import { createStorageKeyService } from './storage/keys.mjs';
import { createGenerationJobPolicy } from './jobs/generation-policy.mjs';
import { createGenerationLifecycleService } from './services/generations.mjs';
import { uploadFileWithRetry } from './services/reference-upload.mjs';
import { createGenerationRecoveryService } from './services/generation-recovery.mjs';
import { createMediaArchiveService } from './services/media-archive.mjs';
import { MIDJOURNEY_GROUP_SIZE, MIDJOURNEY_MODELS, midjourneyModel } from './lib/midjourney-models.mjs';
import { createMidjourneyGridService } from './services/midjourney-grid.mjs';
import { createRuntimeLifecycle } from './services/runtime-lifecycle.mjs';
import { bodyBuffer, bodyForm, bodyJson, mutationAllowed, publicHttpErrorBody, publicHttpErrorMessage, requestTraceId, requestUrl, sendJson, sendText } from './server/http-protocol.mjs';
import { isDesktopRequest, serveFile, serveStatic, staticCacheControl, staticEntryFile } from './server/static.mjs';
import { serveSeoRoute } from './server/seo.mjs';
import { serveApiSitePage } from './server/api-site-pages.mjs';
import { createAuthRouteHandler } from './server/routes/auth.mjs';
import { createAccountRouteHandler } from './server/routes/account.mjs';
import { createSupportChatRouteHandler } from './server/routes/support-chat.mjs';
import { closeAllSupportStreams } from './lib/support-chat-hub.mjs';
import { createDramaRouteHandler } from './server/routes/drama.mjs';
import { createFilesRouteHandler } from './server/routes/files.mjs';
import { createGenerationRouteHandler } from './server/routes/generations.mjs';
import { createPromptPrecheckRouteHandler } from './server/routes/prompt-precheck.mjs';
import { recordPromptPrecheckEvent } from './repositories/prompt-precheck.mjs';
import { scanPromptRisk } from './lib/prompt-precheck.mjs';
import { createSystemRouteHandler } from './server/routes/system.mjs';
import { createOpenAiCompatRoute } from './server/routes/openai-compat.mjs';
import { createApiConsoleRoute } from './server/routes/api-console.mjs';
import { createApiPlatformRepository, API_LOG_RETENTION_DAYS } from './repositories/api-platform.mjs';
import { buildApiModelCatalog } from './lib/api-catalog.mjs';
import { handleAdminRequest } from './lib/admin-api.mjs';
import { createSmsAlertMonitor } from './lib/sms-alerts.mjs';
import { createBalanceAlerts } from './lib/balance-alerts.mjs';
import { createMailer } from './lib/mailer.mjs';
import { clientIp, createCaptchaStore, createLoginAttemptLimiter, createSmsSendLimiter, normalizePhoneNumber } from './lib/auth.mjs';
import { checkSmsVerifyCode, sendSmsVerifyCode, smsConfigFromEnv } from './lib/sms.mjs';
import { musicSongPrice, currentPricing, pricingSnapshot, modelPrice, videoBillingUnit, liveLlmRates } from './lib/pricing.mjs';
import { claimTrial, takeTrialUse, trialStatus, trialUsesLeft } from './lib/trial-passes.mjs';
import { discountEntryFields, discountedSnapshot, discountRate, userModelDiscountBp } from './lib/user-discounts.mjs';
import { NANO_BANANA_MODELS, nanoBananaModel } from './lib/nano-banana.mjs';
import { ensureDefaultImageRoutes, FULL_MIDJOURNEY_ADAPTERS, LAST_EDIT_ROUTE_ID, midjourneyEditRoute, imageRouteHealth, imageRouteModel, imageRouteTaskFields, imageRouteUsable, ownMidjourneyAccount, ownMidjourneyGateway, ownMidjourneyPace, relaxRouteFor4k, restoreTuziMidjourneyStall, selectImageRoute, STYLE_REFERENCE_ADAPTERS, tuziMidjourneyStall } from './lib/image-routes.mjs';
import { TUZI_STALL_PROBE_MS, tuziRefusedService } from './services/tuzi-midjourney-stall.mjs';
import { imageChannelFailure, nextImageRoute } from './services/image-route-failover.mjs';
import { IMAGE_MODEL_DESCRIPTIONS, isModelEnabled, isImageModelAvailable, listModelControls, modelControl, publicVideoCapabilitiesWithControls, validateControlledVideoRequest as validateVideoRequest, withModelDescriptions } from './lib/model-controls.mjs';
import { ensureDefaultModelRoutes, isRouteModel, listSwitchableModelRoutes, modelRoute, modelRouteForOutageRetry, modelRoutePromptLimit, modelRouteReferenceProblem, publicModelPrices, publicRoutePriceVersion, modelRouteUsable, routeCredential, selectAndClaimModelRoute, selectModelRoute, startModelRouteMonitor } from './lib/model-routes.mjs';
import { recordModelRouteFailure, recordModelRouteSuccess } from './lib/model-route-health.mjs';
import { placeholderReferenceImage } from './lib/placeholder-image.mjs';
import { channelBusy, generationFailureCode, refusedExclusions, refusedParameters, refusedPromptWording, refusedPromptWords, statedPromptLimit } from './lib/generation-failure-code.mjs';
import { buildShotVideoPrompt } from './public/video-prompt.js';
import { getNotification, listNotifications, markAllNotificationsRead, markNotificationRead, unreadNotificationCount } from './lib/notifications.mjs';
import { appendSystemEvent } from './lib/audit.mjs';
import { startStallMonitor } from './lib/stall-monitor.mjs';
import { handleClientErrorReport, installServerErrorCapture, isClientAbort, reportServerError } from './lib/error-tracker.mjs';
import { backfillIssues, pruneErrorHistory } from './lib/error-issues.mjs';
import { OWN_ACCOUNT_CHECK_MS, readOwnAccountHealth } from './services/own-midjourney-account.mjs';
import { dispatchNewUserNotification, notifyGenerationFailure, notifySmsAlert } from './lib/feishu.mjs';
import { putSupportLogObject, supportLogMaxBytes, supportLogObjectKey, supportLogStorageReady, SUPPORT_LOG_MIME } from './lib/support-logs.mjs';
import {
  closePaymentOrder,
  createPaymentOrder,
  handleAlipayNotification,
  paymentOrderForUser,
  paymentReturnPage,
  publicCreditPackages,
  publicNotifyUrl,
  publicReturnUrl,
  queryPaymentOrder,
  queryPaymentRefund,
  refundPaymentOrder,
} from './lib/alipay-payments.mjs';

const scrypt = promisify(scryptCallback);
const here = path.dirname(fileURLToPath(import.meta.url));
const isMainModule = path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url);
const runtimeBootstrapEnabled = isMainModule || process.env.NODE_ENV === 'test';
const publicDir = path.join(here, 'public');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(here, 'data');
const userDataDir = path.join(dataDir, 'users');
const mediaTmpDir = process.env.MEDIA_TMP_DIR ? path.resolve(process.env.MEDIA_TMP_DIR) : path.join(dataDir, 'tmp');
const mediaTmpMaxAgeMs = Math.max(60_000, Number(process.env.MEDIA_TMP_MAX_AGE_MINUTES || 360) * 60_000);
const port = Number(process.env.PORT || 4317);
const duomiBase = (process.env.DUOMI_API_BASE || 'https://duomiapi.com').replace(/\/$/, '');
const tuziBase = (process.env.TUZI_API_BASE || 'https://api.tu-zi.com').replace(/\/$/, '');
const wjImageBase = (process.env.WJ_API_BASE || 'https://www.weijinapi.top').replace(/\/$/, '');
const ttapiBase = (process.env.TTAPI_API_BASE || 'https://api.ttapi.io').replace(/\/$/, '');
const configuredCntcnBase = String(process.env.CNTCN_API_BASE || '').trim().replace(/\/$/, '');
const cntcnBase = /\/v1$/i.test(configuredCntcnBase) ? configuredCntcnBase : `${configuredCntcnBase}/v1`;
const configuredOaiBase = (process.env.OAI_API_BASE || 'https://newapi.oairegbox.cc/v1').replace(/\/$/, '');
const oaiBase = /\/v1$/i.test(configuredOaiBase) ? configuredOaiBase : `${configuredOaiBase}/v1`;
const autodlBase = (process.env.AUTODL_API_BASE || 'https://autodl.art').replace(/\/$/, '');
const autodlWorkflowId = process.env.AUTODL_MINIMAX_H3_15S_WORKFLOW_ID || process.env.AUTODL_MINIMAX_H3_ID || 'minimax_h3_image_audio_to_video_v2_15s';
const autodlConfigured = Boolean(process.env.AUTODL_COMFYUI_KEY && autodlWorkflowId);
const videoUpscaleSourceRetentionMs = Math.max(60 * 60_000, Number(process.env.ALIYUN_VSR_SOURCE_RETENTION_HOURS || 6) * 3600_000);
const videoUpscaleSweepMs = 60 * 60_000;
const mediaRetentionEnabled = String(process.env.MEDIA_RETENTION_ENABLED ?? 'true').toLowerCase() !== 'false';
const mediaRetentionSweepMs = 60 * 60_000;
const ttapiConfigured = Boolean(process.env.TTAPI_API_KEY);
const cntcnConfigured = Boolean(process.env.CNTCN_KEY && configuredCntcnBase);
const oaiConfigured = Boolean(process.env.OAIAPI_GEMINI_KEY);
const oaiVeoConfigured = Boolean(process.env.OAIAPI_VEO_KEY);
const oaiPollIntervalMs = 4_000;
const oaiRequestTimeoutMs = 300_000;
const videoMaxPollDurationMs = Math.max(60_000, Number(process.env.VIDEO_MAX_POLL_DURATION_MS || 120 * 60_000));
// Special-offer channels queue for a long time; their generation wait is a full day.
const valueVideoMaxPollDurationMs = Math.max(videoMaxPollDurationMs, Number(process.env.VALUE_VIDEO_MAX_POLL_DURATION_MS || 24 * 60 * 60_000));
const imagePollIntervalMs = Math.max(10, Number(process.env.IMAGE_POLL_INTERVAL_MS || 6_000));
const imageMaxPollDurationMs = Math.max(imagePollIntervalMs, Number(process.env.IMAGE_MAX_POLL_DURATION_MS || 10 * 60_000));
const providerSubmissionShutdownGraceMs = Math.max(1_000, Number(process.env.PROVIDER_SUBMISSION_SHUTDOWN_GRACE_MS || 15_000));
const oaiMaxPollDurationMs = Math.max(oaiPollIntervalMs, Number(process.env.OAI_MAX_POLL_DURATION_MS || videoMaxPollDurationMs));
const oaiMaxPolls = Math.max(1, Math.ceil(oaiMaxPollDurationMs / oaiPollIntervalMs));
const ttapiPollIntervalMs = 8_000;
const ttapiMaxPollBackoffMs = 60_000;
const ttapiRequestTimeoutMs = 60_000;
const cntcnRequestTimeoutMs = 60_000;
const cntcnPollIntervalMs = 5_000;
const routedVideoSubmitTimeoutMs = Math.max(30_000, Number(process.env.VIDEO_ROUTE_SUBMIT_TIMEOUT_MS || 10 * 60_000));
const providerTaskIdTimeoutMs = Math.max(60_000, Number(process.env.VIDEO_PROVIDER_TASK_ID_TIMEOUT_MS || 10 * 60_000));
// Tuzi can take minutes to return the task ID. Keep the submit window inside
// the task-ID deadline so a slow but successful submission is never failed first.
const tuziImageSubmitTimeoutMs = Math.max(30_000, Math.min(
  Number(process.env.TUZI_IMAGE_SUBMIT_TIMEOUT_MS || 6 * 60_000),
  providerTaskIdTimeoutMs - 60_000,
));
const autodlPollIntervalMs = Math.max(5_000, Number(process.env.AUTODL_POLL_INTERVAL_MS || 10_000));
const autodlRequestTimeoutMs = Math.max(30_000, Number(process.env.AUTODL_REQUEST_TIMEOUT_MS || 60_000));
const autodlMaxPollDurationMs = Math.max(autodlPollIntervalMs, Number(process.env.AUTODL_MAX_POLL_DURATION_MS || videoMaxPollDurationMs));
const autodlMaxPolls = Math.max(1, Number(process.env.AUTODL_MAX_POLLS || Math.ceil(autodlMaxPollDurationMs / autodlPollIntervalMs)));
const generationRetryMaxDelayMs = 60_000;
const archiveRescheduleMs = 5 * 60_000;
const generationRecoverySweepMs = Math.max(15_000, Number(process.env.GENERATION_RECOVERY_SWEEP_MS || 60_000));
// Jobs that only submit, poll or archive, and image jobs that stay busy until
// the picture is ready, have separate slots so neither can hold up the other.
const generationJobConcurrency = Object.freeze({
  general:Math.max(1, Math.min(50, Number(process.env.GENERATION_JOB_CONCURRENCY) || 12)),
  image:Math.max(1, Math.min(200, Number(process.env.GENERATION_IMAGE_JOB_CONCURRENCY) || 100)),
});
const generationJobLeaseMs = Math.max(60_000, Number(process.env.GENERATION_JOB_LEASE_MS || 300_000));
const generationJobPollMs = Math.max(5_000, Number(process.env.GENERATION_JOB_POLL_MS || 5_000));
const generationJobPolicy = createGenerationJobPolicy({
  imagePollIntervalMs,
  oaiPollIntervalMs,
  autodlPollIntervalMs,
  ttapiPollIntervalMs,
  cntcnPollIntervalMs,
  defaultPollIntervalMs: generationJobPollMs,
  recoverySweepMs: generationRecoverySweepMs,
  archiveRescheduleMs,
  providerTaskIdDeadline: task => {
    const anchor = Date.parse(task?.attemptStartedAt || task?.createdAt || task?.submissionUncertainAt || '');
    return (Number.isFinite(anchor) ? anchor : Date.now()) + providerTaskIdTimeoutMs;
  },
});
const generationJobOwner = `${process.pid}:${randomUUID()}`;
const serverStartedAt = Date.now();
const generationJobGuards = new Map();
const desktopDirectDeliveryGraceMs = Math.max(10_000, Number(process.env.DESKTOP_DIRECT_DELIVERY_GRACE_SECONDS || 120) * 1_000);
// The web surface is a public product page. The creator workspace is served
// only to requests carrying the desktop client marker; tests can opt out to
// exercise the HTTP API without having to add that marker.
// The creator workspace is a desktop product. Only isolated HTTP tests may
// disable the desktop request marker; production configuration cannot turn the
// browser workspace back on.
const desktopAppOnly = process.env.NODE_ENV === 'production' || String(process.env.GUGU_TEST_ALLOW_BROWSER_WORKSPACE || '') !== '1';
const defaultPublicDownloadBaseUrl = 'https://guguai.oss-cn-hangzhou.aliyuncs.com/oline/desktop-updates';
const publicDownloadUrls = Object.freeze({
  mac: String(process.env.PUBLIC_MAC_DOWNLOAD_URL || `${defaultPublicDownloadBaseUrl}/latest-mac.dmg`).trim(),
  windows: String(process.env.PUBLIC_WINDOWS_DOWNLOAD_URL || `${defaultPublicDownloadBaseUrl}/latest-windows.exe`).trim(),
});
const llmConfig = llmConfigFromEnv();
const llmRates = liveLlmRates(llmRatesFromEnv());
const r2Endpoint = String(process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
const r2Bucket = String(process.env.R2_BUCKET || '').trim();
const r2Region = String(process.env.R2_REGION || 'auto').trim() || 'auto';
const r2Configured = Boolean(process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && r2Endpoint && r2Bucket);
const r2 = r2Configured ? new S3Client({
  region: r2Region,
  endpoint: r2Endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
}) : null;
// Reference images use a separate public bucket. Credentials and connection
// settings may be shared with the private media bucket, but the bucket itself
// must be configured explicitly so a public domain never exposes user media.
const r2ReferenceAccessKeyId = String(process.env.R2_REFERENCE_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || '').trim();
const r2ReferenceSecretAccessKey = String(process.env.R2_REFERENCE_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || '').trim();
const r2ReferenceEndpoint = String(process.env.R2_REFERENCE_ENDPOINT || process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
const r2ReferenceBucket = String(process.env.R2_REFERENCE_BUCKET || '').trim();
const r2ReferenceRegion = String(process.env.R2_REFERENCE_REGION || process.env.R2_REGION || 'auto').trim() || 'auto';
const r2ReferenceConfigured = Boolean(r2ReferenceAccessKeyId && r2ReferenceSecretAccessKey && r2ReferenceEndpoint && r2ReferenceBucket);
const r2Reference = r2ReferenceConfigured ? new S3Client({
  region: r2ReferenceRegion,
  endpoint: r2ReferenceEndpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: r2ReferenceAccessKeyId, secretAccessKey: r2ReferenceSecretAccessKey },
}) : null;
const storagePrefix = String(process.env.MEDIA_OBJECT_PREFIX || 'model-studio').replace(/^\/+|\/+$/g, '');
const r2ReferencePublicBaseUrl = String(process.env.R2_REFERENCE_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const r2ReferenceImagePrefix = String(process.env.R2_REFERENCE_IMAGE_PREFIX || 'model-studio/temporary/reference-images').trim().replace(/^\/+|\/+$/g, '');
const configuredR2ReferenceImageTtlMinutes = Number(process.env.R2_REFERENCE_IMAGE_TTL_MINUTES || 60);
const r2ReferenceImageTtlMinutes = Number.isFinite(configuredR2ReferenceImageTtlMinutes) && configuredR2ReferenceImageTtlMinutes > 0 ? configuredR2ReferenceImageTtlMinutes : 60;
const r2ReferenceImageTtlMs = Math.round(r2ReferenceImageTtlMinutes * 60_000);
const directUploadEnabled = String(process.env.DIRECT_UPLOAD_ENABLED ?? 'true').toLowerCase() !== 'false';
const uploadIntentExpiresSeconds = Math.max(60, Number(process.env.UPLOAD_INTENT_EXPIRES_SECONDS || 600));
const uploadUrlExpiresSeconds = Math.max(60, Number(process.env.R2_UPLOAD_EXPIRES_SECONDS || 300));
const assetUrlExpiresSeconds = Math.max(60, Number(process.env.R2_ASSET_URL_EXPIRES_SECONDS || 900));
const modelInputUrlExpiresSeconds = Math.max(60, Number(process.env.R2_MODEL_INPUT_URL_EXPIRES_SECONDS || 7200));
const assetPreviewCacheSeconds = Math.max(30, Math.min(300, assetUrlExpiresSeconds - 30));
const uploadMaxPendingPerUser = Math.max(1, Number(process.env.UPLOAD_MAX_PENDING_PER_USER || 3));
// Only guards against runaway clients: a single generation can carry dozens of
// references, and the unfinished-upload cap already bounds concurrency.
const uploadInitLimitPerMinute = Math.max(1, Number(process.env.UPLOAD_INIT_LIMIT_PER_MINUTE || 60));
const uploadInitAttempts = new Map();
// 诊断日志上传是人工触发的排查动作，一小时几次足够，限流只为挡住异常重试。
const supportLogWindowMs = 60 * 60_000;
const supportLogLimitPerHour = Math.max(1, Number(process.env.SUPPORT_LOG_LIMIT_PER_HOUR || 6));
const supportLogAttempts = new Map();
const sessionMaxAge = 60 * 60 * 24 * 14;
const maxUploadBytes = 25 * 1024 * 1024;
// Music covers and continuations accept longer lossless audio; video models keep the 25 MB reference limit.
const maxMusicAudioBytes = 50 * 1024 * 1024;
const maxReferenceImageBytes = 20 * 1024 * 1024;
// Image and video models refuse reference images of 10 MB or more. Larger ones
// are never refused here: the copy sent out is made smaller.
const maxSentReferenceImageBytes = 10 * 1024 * 1024 - 1;

const activeGenerations = new Map();
const activeGenerationJobs = new Map();
const activeGenerationIds = new Set();
const runtimeLifecycle = createRuntimeLifecycle();
const activeRequests = new Set();
let stallMonitor = null;
const runtimeMetrics = {
  projectVersionConflicts: 0,
  idempotencyConflicts: 0,
  generationJobsClaimed: 0,
  generationJobsCompleted: 0,
  generationJobsRescheduled: 0,
  generationJobLeaseRenewalFailures: 0,
  generationJobExecutionFailures: 0,
  recoveryRuns: 0,
};
const pendingProviderSubmissions = new Set();
const generationRetryTimers = new Map();
const providerTaskIdTimeoutTimers = new Map();
const assetRestores = new Map();
const r2ReferenceImageCleanupTimers = new Map();
const loginLimiter = createLoginAttemptLimiter({ maxAttempts: 8, windowMs: 15 * 60_000 });
const smsConfig = smsConfigFromEnv();
const captchaStore = createCaptchaStore();
const positiveIntEnv = (name, fallback) => { const value = Number(process.env[name]); return Number.isSafeInteger(value) && value > 0 ? value : fallback; };
const smsAlerts = createSmsAlertMonitor({
  notify: alert => notifySmsAlert(alert),
  sendThreshold: positiveIntEnv('SMS_ALERT_HOURLY_THRESHOLD', 30),
});
const smsSendLimiter = createSmsSendLimiter({
  intervalMs: smsConfig.intervalSeconds * 1000,
  phoneDailyLimit: positiveIntEnv('SMS_PHONE_DAILY_LIMIT', 10),
  ipHourlyLimit: positiveIntEnv('SMS_IP_HOURLY_LIMIT', 20),
  globalHourlyLimit: positiveIntEnv('SMS_GLOBAL_HOURLY_LIMIT', 100),
});
const smsVerifyLimiter = createLoginAttemptLimiter({ maxAttempts: 6, windowMs: 15 * 60_000 });
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const videoTypes = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const audioTypes = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/webm', 'audio/flac']);
const uploadMimeByExtension = Object.freeze({ '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.mp4':'video/mp4', '.webm':'video/webm', '.mov':'video/quicktime', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.ogg':'audio/ogg', '.m4a':'audio/mp4', '.aac':'audio/aac', '.weba':'audio/webm', '.flac':'audio/flac' });
const imageSizes = new Set(['1:1', '3:2', '2:3', '16:9', '9:16', '1:2', '2:1', '4:3', '3:4', '5:4', '4:5']);
const tuziImageSizes = new Set(['1024x1024', '2048x2048', '2880x2880', '816x1232', '1360x2048', '2352x3520', '1232x816', '2048x1360', '3520x2352', '880x1184', '1552x2080', '2336x3120', '1184x880', '2080x1552', '3120x2336', '1360x768', '2048x1152', '3536x1984', '768x1360', '1152x2048', '1984x3536', '720x1440', '1024x2048', '1920x3840', '1440x720', '2048x1024', '3840x1920', '1120x896', '1920x1536', '3200x2560', '896x1120', '1536x1920', '2560x3200', 'auto']);
const tuziImageTiers = new Set(['1k', '2k', '4k']);
const tuziImageCredits = Object.freeze({ '1k':1, '2k':2, '4k':4 });
// This is the persistence envelope shared by every configured video model.
// Model-specific validation still happens in validateVideoRequest; keeping the
// union here prevents a valid professional-workbench choice from being silently
// rewritten while the drama project is saved.
const videoAspectRatios = new Set(['2:3', '3:2', '1:1', '9:16', '16:9', '21:9', '4:3', '3:4']);
const videoDurations = new Set([8, 10, 15, 20, 30]);
// Short-drama shots are model-specific. Minimax H3 accepts every integer
// duration from 1 to 15 seconds, so the project persistence layer must not
// collapse those values back to the legacy 8/10/15/20/30-second set.
const dramaVideoDurations = new Set(Array.from({ length: 30 }, (_, index) => index + 1));
const dramaStepOrder = ['script', 'resources', 'storyboard', 'video'];
const fixedModels = Object.freeze({ image: 'gpt-image-2.5' });
const imageModelIds = Object.freeze({ gptImage26:'gpt-image-2.6', seedream50:'seedream-5.0', seedream55:'seedream-5.5', gptImage2: 'gpt-image-2', gptImage25: 'gpt-image-2.5', midjourney: 'midjourney', midjourneyV82: 'midjourney-v8.2', midjourneyNiji8: 'midjourney-niji-8', nanoBanana21: 'nano-banana-2.1', nanoBanana3: 'nano-banana-3' });
const supportedImageModelIds = new Set(Object.values(imageModelIds));
const imageModelCatalog = Object.freeze([
  { id:imageModelIds.gptImage26, label:'GPT Image 2.6', description:IMAGE_MODEL_DESCRIPTIONS[imageModelIds.gptImage26], qualityOptions:['1K', '2K', '4K'] },
  { id:imageModelIds.seedream55, label:'Seedream 5.5', description:IMAGE_MODEL_DESCRIPTIONS[imageModelIds.seedream55], qualityOptions:['2K'] },
  { id:imageModelIds.seedream50, label:'Seedream 5.0', description:IMAGE_MODEL_DESCRIPTIONS[imageModelIds.seedream50], qualityOptions:['2K', '3K', '4K'] },
  { id:imageModelIds.gptImage25, label:'GPT Image 2.5', description:IMAGE_MODEL_DESCRIPTIONS[imageModelIds.gptImage25], qualityOptions:['1K', '2K', '4K'] },
  { id:imageModelIds.gptImage2, label:'GPT-Image-2', description:IMAGE_MODEL_DESCRIPTIONS[imageModelIds.gptImage2] },
  ...Object.values(MIDJOURNEY_MODELS).map(model => ({ id:model.id, label:model.label, description:IMAGE_MODEL_DESCRIPTIONS[model.id] })),
  ...Object.values(NANO_BANANA_MODELS).map(model => ({ id:model.id, label:model.label, description:IMAGE_MODEL_DESCRIPTIONS[model.id], qualityOptions:model.qualities.map(quality => quality.toUpperCase()) })),
]);
// Available image models with the descriptions written in the admin console.
function availableImageModels() {
  const controls = new Map(listModelControls().map(item => [item.modelId, item]));
  const models = imageModelCatalog.filter(model => isImageModelAvailable(model.id))
    .sort((a, b) => (controls.get(a.id)?.sortOrder ?? 999) - (controls.get(b.id)?.sortOrder ?? 999));
  return withModelDescriptions(models, controls);
}
const invitationCodes = new Set();
const creditPricing = Object.freeze({ image: 1, videoPerSecond: 1, signupBonus: 50 });

if (runtimeBootstrapEnabled) {
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.mkdir(mediaTmpDir, { recursive: true });
  const staleMediaCutoff = Date.now() - mediaTmpMaxAgeMs;
  for (const entry of await fs.readdir(mediaTmpDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const target = path.join(mediaTmpDir, entry.name);
    const stat = await fs.stat(target).catch(() => null);
    if (stat && stat.mtimeMs < staleMediaCutoff) await fs.rm(target, { recursive: true, force: true }).catch(error => console.error(`[media] 启动清理失败 ${target}`, error.message));
  }
}

// Metadata lives in SQLite; media binaries use local caches and private R2 objects.
if (runtimeBootstrapEnabled) {
  openDatabase({ verbose: true, file: isMainModule ? null : ':memory:' });
  // Seeded Minimax routes start at the price users paid before routing,
  // including any admin price override stored in the pricing table.
  ensureDefaultModelRoutes({ defaultSalePriceYuan: route => {
    const fallback = route.logicalModelId === VIDEO_MODEL_IDS.MINIMAX_H3_15S ? MINIMAX_H3_15S_DEFAULT_PRICING_BY_QUALITY[route.quality]?.amount : undefined;
    return fallback === undefined ? null : modelPrice(currentPricing(), route.logicalModelId, route.quality, fallback) / 10;
  } });
  ensureDefaultImageRoutes();
  configureLedger({ llmRates, llmProtocol: llmConfig.protocol, llmModel: llmConfig.model });
  // Signing key for opaque list cursors. Derived from the session secret material
  // so it survives restarts without adding another env var to manage.
  configureCursors(createHash('sha256').update(`cursor:${process.env.DUOMI_API_KEY || ''}:${resolveDbFile()}`).digest('hex'));
}

const expiredSessions = runtimeBootstrapEnabled ? purgeExpiredSessions(new Date().toISOString()) : 0;
if (expiredSessions) console.log(`[sessions] 启动清理过期会话 ${expiredSessions} 条`);
const sessionSweeper = runtimeBootstrapEnabled ? setInterval(() => {
  try {
    const removed = purgeExpiredSessions(new Date().toISOString());
    if (removed) console.log(`[sessions] 定期清理过期会话 ${removed} 条`);
  } catch (error) { console.error('清理过期会话失败', error); }
}, 6 * 60 * 60 * 1000) : null;
sessionSweeper?.unref();
if (sessionSweeper) runtimeLifecycle.registerTimer(sessionSweeper);

const now = () => new Date().toISOString();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function videoPollTimeoutError(provider, taskId) {
  return Object.assign(new Error(`${provider || '视频'}任务等待超时`), {
    provider,
    providerTaskId: taskId,
    upstreamTerminal: true,
    pollTimedOut: true,
  });
}
function videoPollRemainingMs(startedAt, maxDurationMs) {
  return Math.max(0, maxDurationMs - (Date.now() - startedAt));
}
function videoPollStartedAt(task, fallback = Date.now()) {
  for (const value of [task?.submittedAt, task?.attemptStartedAt, task?.createdAt]) {
    const persisted = Date.parse(value || '');
    if (Number.isFinite(persisted)) return persisted;
  }
  return fallback;
}
function videoPollRequestSignal(provider, taskId, startedAt, maxDurationMs, requestTimeoutMs) {
  const remainingMs = videoPollRemainingMs(startedAt, maxDurationMs);
  if (remainingMs <= 0) throw videoPollTimeoutError(provider, taskId);
  return AbortSignal.timeout(Math.max(1, Math.min(requestTimeoutMs, remainingMs)));
}
const safeId = value => String(value || '').replace(/[^a-zA-Z0-9_-]/g, '');
const storageKeyService = createStorageKeyService({ storagePrefix, referenceImagePrefix: r2ReferenceImagePrefix, safeId, id: randomUUID });
const normalizeDeviceId = value => {
  const deviceId = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{8,128}$/.test(deviceId) ? deviceId : '';
};
const normalizeWorkspaceId = value => {
  const workspaceId = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{8,128}$/.test(workspaceId) ? workspaceId : '';
};
function desktopWorkspaceScope(req) {
  const desktop = String(req.headers['x-gugu-desktop'] || '') === '1';
  const deviceId = normalizeDeviceId(req.headers['x-gugu-device-id']);
  const workspaceId = normalizeWorkspaceId(req.headers['x-gugu-workspace-id']);
  return { desktop, deviceId, workspaceId, valid:!desktop || Boolean(deviceId && workspaceId) };
}
function requireDesktopWorkspaceScope(req, res) {
  const scope = desktopWorkspaceScope(req);
  if (!scope.valid) {
    sendJson(res, 400, { error:'桌面工作区标识缺失，请重启客户端后重试', code:'WORKSPACE_SCOPE_REQUIRED' });
    return null;
  }
  return scope;
}
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const charLength = value => Array.from(String(value || '')).length;
const profileNicknamePattern = /^[\p{L}\p{N}_-]{2,24}$/u;
// Opt-out preference: users who never saved it keep automatic rewording on.
const autoPromptRepairEnabled = user => user?.preferences?.autoPromptRepair !== false;
const publicUser = user => ({
  id: user.id,
  username: user.username,
  nickname: user.nickname || '',
  displayName: user.nickname || user.username,
  phoneNumber: user.phoneNumber || '',
  preferences: { autoPromptRepair: autoPromptRepairEnabled(user), onboarding: onboardingPending(user) },
  role: user.role || 'user',
  status: user.status || 'active',
  credits: normalizeWallet(user).balance,
  createdAt: user.createdAt,
});
const uploadSweepIntervalMs = Math.max(60_000, Number(process.env.UPLOAD_SWEEP_INTERVAL_MINUTES || 10) * 60_000);
const uploadVerifyStaleMs = Math.max(60_000, Number(process.env.UPLOAD_VERIFY_STALE_MINUTES || 10) * 60_000);
const uploadSweeper = runtimeBootstrapEnabled ? setInterval(() => {
  if (!directUploadEnabled || !r2Configured) return;
  const nowIso = now();
  try {
    const expired = expireUploadIntents(nowIso);
    if (expired.length) expired.forEach(intent => deleteObject(intent.temporaryObjectKey).catch(() => {}));
    const staleBefore = new Date(Date.now() - uploadVerifyStaleMs).toISOString();
    const stale = listRecoverableUploadIntents(nowIso, staleBefore);
    stale.forEach(intent => {
      markUploadIntentFailed(intent.userId, intent.id, { errorCode: 'UPLOAD_VERIFY_TIMEOUT', nowIso });
      deleteObject(intent.temporaryObjectKey).catch(() => {});
      deleteObject(intent.finalObjectKey).catch(() => {});
    });
    if (expired.length || stale.length) console.log(`[uploads] 清理过期 ${expired.length} 条，超时 ${stale.length} 条`);
  } catch (error) { console.error('[uploads] 定期清理失败', error); }
}, uploadSweepIntervalMs) : null;
uploadSweeper?.unref();
if (uploadSweeper) runtimeLifecycle.registerTimer(uploadSweeper);
const generationFailureCatalog = Object.freeze({
  CONTENT_REJECTED: Object.freeze({ message: '内容未通过生成检查', suggestion: '请调整可能涉及敏感、侵权或高风险的描述及参考图片后重试。', action: 'edit_input' }),
  REFERENCE_REQUIRED: Object.freeze({ message: '当前视频服务要求参考图片', suggestion: '请添加符合要求的参考图片，或切换到支持纯文本生成的视频服务后重试。', action: 'edit_input' }),
  INVALID_REFERENCE: Object.freeze({ message: '参考图片不符合生成要求', suggestion: '请检查图片格式、大小和数量，移除异常图片后重新生成。', action: 'edit_input' }),
  REFERENCE_UPLOAD_FAILED: Object.freeze({ message: '参考图片上传失败', suggestion: '请重新上传或更换参考图片后重试。', action: 'edit_input' }),
  REFERENCE_PREPARATION_FAILED: Object.freeze({ message: '参考图片暂时无法使用', suggestion: '请稍后重试；若持续失败，请重新上传参考图片或联系支持。', action: 'retry_later' }),
  REFERENCE_UNAVAILABLE: Object.freeze({ message: '参考图片暂时无法读取', suggestion: '请重新上传参考图片，确认素材已同步后再试。', action: 'edit_input' }),
  PORTRAIT_RESTRICTED: Object.freeze({ message: '参考图片未通过真人肖像检查', suggestion: '当前服务不接受这张真人参考图片，请更换图片或切换支持该类素材的模型后重试。', action: 'edit_input' }),
  INVALID_REQUEST: Object.freeze({ message: '生成参数不符合要求', suggestion: '请检查提示词、画幅、时长和生成模式后重试。', action: 'edit_input' }),
  PROMPT_TOO_LONG: Object.freeze({ message: '创作描述过长', suggestion: '请精简创作描述后重试。', action: 'edit_input' }),
  UNSUPPORTED_ASPECT_RATIO: Object.freeze({ message: '当前视频服务不支持所选画幅', suggestion: '请更换画幅后重试。', action: 'edit_input' }),
  RATE_LIMITED: Object.freeze({ message: '当前生成请求较多', suggestion: '请稍等几分钟再试，不要连续重复提交。', action: 'retry_later' }),
  TIMEOUT: Object.freeze({ message: '生成等待超时', suggestion: '本次任务已停止，可重新生成；若持续发生，请稍后再试。', action: 'retry' }),
  MODEL_UNRESPONSIVE: Object.freeze({ message: '模型无响应', suggestion: '生成服务未在规定时间内返回任务编号，本次任务已停止，请稍后重试。', action: 'retry_later' }),
  MODEL_UNAVAILABLE: Object.freeze({ message: '当前模型服务暂时不可用', suggestion: '请稍后重试，或切换其他模型；若持续出现，请联系支持。', action: 'retry_later' }),
  SERVICE_UNAVAILABLE: Object.freeze({ message: '生成服务暂时不可用', suggestion: '请稍后重试；若持续失败，请联系支持并提供本平台任务编号。', action: 'retry_later' }),
  SERVICE_NOT_CONFIGURED: Object.freeze({ message: '生成服务尚未配置', suggestion: '请联系支持处理当前生成服务配置后再试。', action: 'contact_support' }),
  NETWORK_ERROR: Object.freeze({ message: '生成服务连接失败', suggestion: '平台暂时无法连接生成服务，请稍后重试；若持续失败，请联系支持。', action: 'retry_later' }),
  UPSTREAM_BILLING: Object.freeze({ message: '生成服务暂时不可用', suggestion: '请稍后重试；若持续失败，请联系支持并提供本平台任务编号。', action: 'retry_later' }),
  UPSTREAM_REJECTED: Object.freeze({ message: '生成服务拒绝了本次任务', suggestion: '请调整提示词或参考素材后重试；若仍失败，请联系支持并提供本平台任务编号。', action: 'edit_input' }),
  RESULT_INVALID: Object.freeze({ message: '生成结果暂不可用', suggestion: '服务没有返回完整成品，请重新生成；若重复出现，请联系支持。', action: 'retry' }),
  ARCHIVE_FAILED: Object.freeze({ message: '成品归档暂未完成', suggestion: '模型已完成生成，请稍后刷新，不要重复提交；持续未恢复时请联系支持。', action: 'wait' }),
  INTERRUPTED: Object.freeze({ message: '任务处理被中断', suggestion: '任务未能继续执行，请确认积分状态后重新生成。', action: 'retry' }),
  REFUND_PENDING: Object.freeze({ message: '任务失败，积分退回待处理', suggestion: '请勿重复提交，联系支持并提供本平台任务编号。', action: 'contact_support' }),
  REQUEST_REJECTED: Object.freeze({ message: '画面描述或参考图片未通过生成检查', suggestion: '请修改画面描述中可能敏感或违规的内容，或更换参考图片后重试。', action: 'edit_input' }),
  UNSUPPORTED_PARAMETER: Object.freeze({ message: '当前模型不支持所填的参数', suggestion: '请检查描述里以 -- 开头的参数和个人风格编号，修改或删除后重试。', action: 'edit_input' }),
  PROMPT_LINK_UNAVAILABLE: Object.freeze({ message: '描述里的图片链接无法打开', suggestion: '请把图片下载后上传为参考图，并删除描述里的链接后重试。', action: 'edit_input' }),
  UNKNOWN: Object.freeze({ message: '生成失败，服务未返回具体原因', suggestion: '可调整提示词或参考图片后重试；若持续失败，请联系支持。', action: 'edit_input' }),
});
function referenceNumber(raw) {
  const match = String(raw || '').match(/(?:reference\s+(?:image\s+)?|image\s+reference\s+|参考(?:图片|图)\s*)#?(\d+)/i);
  return match ? Number(match[1]) : 0;
}
// Upscale failures never involve prompts or references, so the generic
// generation suggestions would point users at the wrong fix.
function videoUpscaleFailure(task) {
  const raw = String(task.error || '');
  const failure = /分辨率超出/.test(raw) ? { code:'UPSCALE_SOURCE_UNSUPPORTED', message:'这个视频的分辨率无法放大', suggestion:'高清放大支持 1080p 及以下的视频。', action:'none' }
    : /时长超出/.test(raw) ? { code:'UPSCALE_SOURCE_UNSUPPORTED', message:'这个视频的时长无法放大', suggestion:'高清放大支持 120 秒以内的视频。', action:'none' }
    : /读取本地视频失败/.test(raw) ? { code:'UPSCALE_SOURCE_UNREADABLE', message:'无法读取本地视频', suggestion:'请将客户端更新到最新版本后重新放大。', action:'retry' }
    : /无法读取/.test(raw) ? { code:'UPSCALE_SOURCE_UNREADABLE', message:'视频文件无法处理', suggestion:'请确认视频可以正常播放后重新放大。', action:'retry' }
    : /上传/.test(raw) ? { code:'UPSCALE_UPLOAD_FAILED', message:'视频上传未完成', suggestion:'请保持客户端开启并联网，重新发起高清放大。', action:'retry' }
    : /超时/.test(raw) ? { code:'TIMEOUT', message:'高清放大处理超时', suggestion:'请稍后重新放大。', action:'retry' }
    : { code:'UPSCALE_FAILED', message:'高清放大失败', suggestion:'请稍后重新放大；若持续失败，请联系支持。', action:'retry' };
  return task.creditStatus === 'refund_failed' ? { code:'REFUND_PENDING', ...generationFailureCatalog.REFUND_PENDING } : failure;
}
function image4kFailure(task) {
  if (task.creditStatus === 'refund_failed') return { code:'REFUND_PENDING', ...generationFailureCatalog.REFUND_PENDING };
  const raw = String(task.error || '');
  return /已无法超分/.test(raw) ? { code:'UPSCALE_SOURCE_EXPIRED', message:'这张图片已无法超分', suggestion:'请用同样的描述重新生成一组，再选择满意的图片超分。', action:'none' }
    : /超时|time(?:d )?\s?out/i.test(raw) ? { code:'TIMEOUT', message:'4K 超分超时', suggestion:'请稍后重试。', action:'retry' }
    : { code:'UPSCALE_FAILED', message:'4K 超分失败', suggestion:'请稍后重试；若持续失败，请联系支持。', action:'retry' };
}
function midjourneyActionFailure(task) {
  if (task.creditStatus === 'refund_failed') return { code:'REFUND_PENDING', ...generationFailureCatalog.REFUND_PENDING };
  const raw = String(task.error || ''), label = midjourneyActionLabel(task.midjourneyAction);
  return /已无法继续修改/.test(raw) ? { code:'ACTION_SOURCE_EXPIRED', message:'这张图片已无法继续修改', suggestion:'请用同样的描述重新生成一组，再选择满意的图片。', action:'none' }
    : /超时|time(?:d )?\s?out/i.test(raw) ? { code:'TIMEOUT', message:`${label}超时`, suggestion:'请稍后重试。', action:'retry' }
    : { code:'ACTION_FAILED', message:`${label}失败`, suggestion:'请稍后重试；若持续失败，请联系支持。', action:'retry' };
}
function generationFailure(task) {
  if(task.type==='lyrics'&&task.creditStatus!=='refund_failed')return {code:'LYRICS_FAILED',message:'写词失败',suggestion:'请调整写词要求后重试。',action:'edit_input'};
  if(task.musicAction&&task.creditStatus!=='refund_failed')return {code:'MUSIC_FAILED',message:task.musicAction==='extend'?'音乐续写失败':'翻唱失败',
    suggestion:/已发行的歌曲或歌词|参考音频不可用/.test(String(task.error||''))?'这段音频可能包含已发行的歌曲或歌词，请换一段原创音乐。':'请检查参考音频，或换一段音乐重试。',action:'edit_input'};
  if(task.musicMode&&task.creditStatus!=='refund_failed')return {code:'MUSIC_FAILED',message:'音乐生成失败',suggestion:'请调整音乐描述或歌词后重试。',action:'edit_input'};
  if(task.type==='audio'&&task.creditStatus!=='refund_failed')return {code:'SPEECH_FAILED',message:'语音生成失败',suggestion:'请检查文本或更换音色后重新生成。',action:'edit_input'};
  if (task.modelId === VIDEO_UPSCALE_MODEL_ID) return videoUpscaleFailure(task);
  if (isImage4kTask(task)) return image4kFailure(task);
  if (task.midjourneyAction) return midjourneyActionFailure(task);
  const code = generationFailureCode(task);
  const base = { code, ...(generationFailureCatalog[code] || generationFailureCatalog.UNKNOWN) };
  const raw = String(task.error || '');
  if (code === 'REFERENCE_REQUIRED') {
    const minimum = raw.match(/requires?\s+at least\s+([1-9]\d*)\s+(?:reference images?|image references?)/i);
    if (minimum) {
      const count = minimum[1] === '1' ? '一' : minimum[1];
      return { ...base, message: `当前模型至少需要${count}张参考图`, suggestion: '请添加参考图后重试；如果要纯文本生成，请切换到支持纯文本生成的模型。' };
    }
    const range = raw.match(/requires?\s+(\d+)\s+to\s+(\d+)\s+reference images?/i);
    const requirement = range ? `${range[1]}～${range[2]} 张` : '至少 1 张';
    return { ...base, message: '当前视频服务要求参考图片', suggestion: `本次要求 ${requirement}参考图片，请添加后重试；如果要纯文本生成，请切换到支持纯文本的视频服务。` };
  }
  if (code === 'REFERENCE_UPLOAD_FAILED') {
    return { ...base, suggestion: '参考图片未能上传到生成服务，请重新上传或更换图片后重试。' };
  }
  if (code === 'REFERENCE_UNAVAILABLE') {
    const number = referenceNumber(raw);
    const label = number ? `第 ${number} 张参考图` : '参考图';
    return { ...base, message: `${label}暂时无法读取`, suggestion: `请重新上传${label}，确认素材已同步后再试。` };
  }
  if (code === 'PORTRAIT_RESTRICTED') {
    const requiresOwnerPortrait = /only supports.*(?:本人|real person)|包含本人肖像/.test(raw.toLowerCase());
    return requiresOwnerPortrait
      ? { ...base, suggestion: '当前模型只接受包含本人肖像的参考图，请使用已获本人授权且符合当前服务规则的素材，或移除参考图改用纯文本生成。' }
      : { ...base, suggestion: '当前服务不接受这张真人参考图；如果当前服务规则允许，可先转换为彩铅或插画风格，或按要求增加面部网格/标记后重试。请确保素材已获授权并符合服务规则；也可以改用虚构角色或非真人素材，或切换到明确支持真人肖像的模型。' };
  }
  if (code === 'REQUEST_REJECTED' && Array.isArray(task.referenceAssetIds) && task.referenceAssetIds.length === 0) {
    return { ...base, message: '画面描述未通过生成检查', suggestion: '请修改画面描述中可能敏感或违规的内容后重试。' };
  }
  const exclusions = code === 'UNSUPPORTED_PARAMETER' ? refusedExclusions(task) : null;
  if (exclusions) {
    return { ...base, message: exclusions.length ? `排除内容中的${exclusions.map(item => `“${item}”`).join('、')}无法使用` : '排除内容中有无法使用的词', suggestion: '请删除或换个说法后重试。' };
  }
  const wording = code === 'UNSUPPORTED_PARAMETER' ? refusedPromptWording(task) : null;
  if (wording) {
    const words = wording.words.map(word => `“${word}”`).join('、');
    return { ...base, message: words ? `画面描述中的${words}无法识别` : '画面描述中有无法识别的内容',
      suggestion: words ? '请把其中的连字符换成空格，或换个说法后重试。' : '请把 blood-spattered 这类词中的连字符换成空格，并删除多余的符号后重试。' };
  }
  const refused = code === 'UNSUPPORTED_PARAMETER' ? refusedParameters(task) : null;
  if (refused) {
    const names = refused.parameters.join('、');
    if (refused.reason === 'value') return { ...base, message: `参数 ${names} 的值无法使用`, suggestion: '请在描述中修改或删除后重试。' };
    if (refused.reason === 'conflict') return { ...base, message: refused.others.length ? `参数 ${names} 不能和 ${refused.others.join('、')} 同时使用` : `参数 ${names} 不能用于当前设置`, suggestion: '请从描述中删除后重试。' };
    return { ...base, message: `当前模型不支持参数 ${names}`, suggestion: '请从描述中删除后重试。' };
  }
  if (code === 'CONTENT_REJECTED') {
    const named = text => refusedPromptWords(raw, text);
    const inPrompt = named(visibleGenerationPrompt(task));
    const words = inPrompt.length ? inPrompt : named(task.midjourneyOptions?.negativePrompt);
    if (words.length) return { ...base, message: `${inPrompt.length ? '画面描述' : '排除内容'}中的${words.map(word => `“${word}”`).join('、')}未通过检查`, suggestion: '请换个说法后重试。' };
  }
  if (code === 'CONTENT_REJECTED' && /reference|image reference|参考图|图片/.test(raw.toLowerCase())) {
    const number = referenceNumber(raw);
    const label = number ? `第 ${number} 张参考图` : '参考图片';
    return { ...base, message: `${label}未通过内容安全检查`, suggestion: `请更换或移除触发检查的${label}后重试。` };
  }
  // The channel refused "the prompt or image" without saying which one.
  if (code === 'CONTENT_REJECTED' && /prompt or image/i.test(raw) && task.referenceAssetIds?.length) {
    return { ...base, message: '画面描述或参考图片未通过内容安全检查', suggestion: '请修改画面描述中可能涉及敏感、违规或侵权的内容，或更换参考图片后重试。' };
  }
  if (code === 'CONTENT_REJECTED' && isPromptContentRejection({ message: raw })) {
    return { ...base, message: '画面描述未通过内容安全检查', suggestion: '请修改画面描述中可能涉及敏感、违规或侵权的内容后重试。' };
  }
  if (code === 'INVALID_REFERENCE' && /file size exceeds/i.test(raw)) {
    const number = referenceNumber(raw);
    const label = number ? `第 ${number} 张参考图` : '参考图片';
    const limit = Number(raw.match(/maximum allowed size:?\s*(\d+)\s*bytes/i)?.[1]) || 0;
    const size = limit ? `${Math.round(limit / 1024 / 1024)} MB` : '';
    return { ...base, message: size ? `${label}超过 ${size}` : `${label}超过大小上限`, suggestion: size ? `请换用小于 ${size} 的图片后重试。` : '请压缩或更换图片后重试。' };
  }
  if (code === 'PROMPT_TOO_LONG') {
    const limit = statedPromptLimit(raw);
    return { ...base, suggestion: limit ? `请将创作描述压缩到 ${limit} 个字符以内后重试。` : base.suggestion };
  }
  if (code === 'UNSUPPORTED_ASPECT_RATIO') {
    const requested = task.aspectRatio || '当前';
    const supported = raw.match(/可选[：:]\s*([^。]+)/i)?.[1]?.trim();
    return { ...base, message: `当前视频服务不支持 ${requested} 画幅`, suggestion: supported ? `请改用 ${supported} 后重试。` : '请改用支持的画幅后重试。' };
  }
  if (code === 'RATE_LIMITED' && /系统繁忙|overloaded|capacity/.test(raw.toLowerCase())) {
    return { ...base, message: '当前视频生成服务暂时繁忙', suggestion: '请稍后重试，或切换其他可用模型。' };
  }
  if (code === 'UPSTREAM_BILLING') {
    return { ...base, message: task.type === 'image' ? '当前图像生成服务暂时不可用' : '当前视频生成服务暂时不可用' };
  }
  if (code === 'INTERRUPTED' && /服务重启/.test(raw)) {
    return { ...base, message: '任务在提交前被服务重启中断', suggestion: '本次任务没有提交到模型服务，可以直接重新生成。' };
  }
  return base;
}
const publicGenerationFields = Object.freeze([
  'id', 'type', 'status', 'prompt', 'referenceAssetIds', 'modelId', 'size', 'quality', 'aspectRatio', 'duration',
  'musicMode', 'instrumental', 'speechMode', 'characters', 'voiceId', 'voiceName', 'previewText', 'speed', 'emotion',
  'videoModelId', 'generationType', 'midjourneyOptions', 'assetId', 'creditCost', 'creditStatus', 'createdAt', 'updatedAt', 'submittedAt',
  'finishedAt', 'progress', 'awaitingReferences', 'batchSize', 'trialUse', 'midjourneyOutputIndex', 'midjourneyOutputCount', 'styleReferenceSkipped',
]);
function publicGeneration(task) {
  // Keep this response allow-listed. Generation records also contain provider
  // credentials, endpoints, provider task IDs, upstream model IDs and raw
  // diagnostics that must never cross the customer API boundary.
  const value = Object.fromEntries(publicGenerationFields
    .filter(field => Object.hasOwn(task, field))
    .map(field => [field, field === 'prompt' ? visibleGenerationPrompt(task) : task[field]]));
  // Drafts of one job are shown together. The first one lists them all.
  if (task.midjourneyOptions?.draft && task.midjourneyOutputCount > 4) {
    value.draftGroupId = task.midjourneyPrimaryId;
    if (task.id === task.midjourneyPrimaryId) value.draftIds = task.midjourneyOutputIds;
  }
  // The picture that was painted on, not the cut-out copy made for the job.
  if (task.maskedSource) value.referenceAssetIds = [task.maskedSource.assetId].filter(Boolean);
  if (task.musicMode) {
    const cover = sunoCoverUrl(task.musicCoverUrl, task.musicClipId);
    if (cover) value.musicCoverUrl = cover;
    if (task.musicParentId || task.musicSecondId) value.musicVersion = task.musicVersion || (task.musicParentId ? 2 : 1);
    for (const key of ['title','style','exclude','vocalGender','styleWeight','weirdness','musicAction','continueAt','audioWeight','musicPartial']) {
      if (Object.hasOwn(task,key)) value[key] = task[key];
    }
  }
  const failure = task.status === 'failed' ? generationFailure(task) : null;
  const progressStage = task.awaitingReferences ? 'preparing_references'
    // An automatic retry re-queues a job the user already saw running.
    : task.status === 'queued' && Number(task.generationRetryCount) > 0 ? 'retrying'
    : task.status !== 'running' ? task.status
    : task.submissionUncertain ? 'awaiting_reconciliation'
      : task.archivePending ? 'archiving'
        : task.lastPollError ? 'polling_retry'
          : task.providerTaskId ? 'provider_processing'
            : 'submitting';
  if (failure && task.creditStatus === 'refunded') failure.suggestion += task.trialUse ? ' 本次免费次数已退回。' : ' 本次预扣积分已退回。';
  const upscale = task.upscale ? {
    upscale:{
      sourceGenerationId:task.upscale.sourceGenerationId,
      sourceWidth:task.upscale.sourceWidth,
      sourceHeight:task.upscale.sourceHeight,
      outputWidth:task.upscale.outputWidth,
      outputHeight:task.upscale.outputHeight,
    },
  } : {};
  return {
    ...value,
    ...upscale,
    ...(image4k.eligible(task) ? { canUpscale4k:true } : {}),
    ...(midjourneyActions.eligible(task) ? { canVary:true, ...(midjourneyActions.pannable(task) ? {} : { canPan:false }) } : {}),
    ...(task.midjourneyAction ? { midjourneyAction:{ kind:task.midjourneyAction.kind, ...(task.midjourneyAction.direction ? { direction:task.midjourneyAction.direction } : {}), sourceGenerationId:task.midjourneyAction.sourceGenerationId } } : {}),
    ...(task.maskedSource ? { maskedSource:{ generationId:task.maskedSource.generationId } } : {}),
    ...(task.image4k ? { image4k:{ sourceGenerationId:task.image4k.sourceGenerationId } } : {}),
    progressStage,
    error: failure ? `${failure.message}。${failure.suggestion}` : '',
    failure,
  };
}
const normalizeInviteCode = value => String(value || '').trim().toUpperCase();
const isKnownInviteCode = value => invitationCodes.has(normalizeInviteCode(value));
const generationCost = (type, duration = 0) => type === 'image' ? creditPricing.image : Math.max(1, Math.round(Number(duration) || 1)) * creditPricing.videoPerSecond;
function resolveVideoPrompt(submittedPrompt, fallbackPrompt = '') {
  const submitted = String(submittedPrompt ?? '');
  return submitted.trim() ? submitted : String(fallbackPrompt ?? '');
}

function userDir(userId) { return path.join(userDataDir, safeId(userId)); }
/** Local cache of media binaries. The authoritative copy lives in R2. */
function assetFilesDir(userId) { return path.join(userDir(userId), 'files'); }
async function ensureUserDirs(userId) { await fs.mkdir(assetFilesDir(userId), { recursive: true }); }

function parseCookies(header = '') { return Object.fromEntries(header.split(';').map(part => part.trim().split('=')).filter(x => x[0]).map(([key, ...rest]) => [key, decodeURIComponent(rest.join('='))])); }
function setSessionCookie(res, token) { res.setHeader('Set-Cookie', `studio_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionMaxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`); }
function clearSessionCookie(res) { res.setHeader('Set-Cookie', 'studio_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); }
async function hashPassword(password) { const salt = randomBytes(16).toString('hex'); const derived = await scrypt(password, salt, 64); return `scrypt:${salt}:${Buffer.from(derived).toString('hex')}`; }
async function verifyPassword(password, stored) { const [, salt, expectedHex] = String(stored).split(':'); if (!salt || !expectedHex) return false; const actual = Buffer.from(await scrypt(password, salt, 64)); const expected = Buffer.from(expectedHex, 'hex'); return actual.length === expected.length && timingSafeEqual(actual, expected); }
function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  createSessionRecord({
    tokenHash: tokenHash(token),
    userId,
    expiresAt: new Date(Date.now() + sessionMaxAge * 1000).toISOString(),
    createdAt: now(),
  });
  return token;
}
// Logins slide: once a day of use has passed, the session and its cookie are
// extended to a full term again, so only sessionMaxAge of inactivity signs out.
const sessionRenewAfterMs = 24 * 60 * 60 * 1000;
function currentUser(req, res = null) {
  const token = parseCookies(req.headers.cookie).studio_session;
  if (!token) return null;
  const nowIso = now();
  const user = userForSession(tokenHash(token), nowIso);
  if (user && res && !res.headersSent && !res.getHeader('Set-Cookie') && user.sessionScope === 'user') {
    const expiresAt = new Date(Date.parse(nowIso) + sessionMaxAge * 1000);
    if (expiresAt - Date.parse(user.sessionExpiresAt) >= sessionRenewAfterMs && renewSession(tokenHash(token), expiresAt.toISOString(), nowIso)) setSessionCookie(res, token);
  }
  return user;
}
function requireUser(req, res) { const user = currentUser(req, res); if (!user) { sendJson(res, 401, { error: '请先登录' }); return null; } return user; }
const publicCreditModelIds = new Set([
  'suno-lyrics',
  fixedModels.image,
  imageModelIds.gptImage25,
  imageModelIds.midjourney,
  imageModelIds.midjourneyV82,
  imageModelIds.midjourneyNiji8,
  IMAGE_4K_MODEL_ID,
  imageModelIds.nanoBanana21,
  imageModelIds.nanoBanana3,
  imageModelIds.gptImage26,
  ...Object.values(VIDEO_MODEL_IDS),
  ...Object.values(LEGACY_VIDEO_MODEL_IDS),
  ...musicModels.map(model => model.id),
]);
function publicCreditEntry(entry) {
  const value = {
    type: entry?.type || 'credit_entry',
    amount: Number(entry?.amount) || 0,
    createdAt: entry?.createdAt || '',
  };
  if (['image', 'video', 'audio'].includes(entry?.contentType)) value.contentType = entry.contentType;
  if (publicCreditModelIds.has(entry?.modelId)) value.modelId = entry.modelId;
  const discount = discountRate(entry?.discountBp);
  if (discount && Number.isSafeInteger(entry?.originalAmountMicro) && entry.originalAmountMicro > 0) {
    value.discount = discount;
    value.originalAmount = (value.amount < 0 ? -1 : 1) * entry.originalAmountMicro / 1_000_000;
  }
  return value;
}
const publicLlmUsageFields = Object.freeze([
  'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'chargedCredits', 'attemptCount', 'maxAttemptCount',
  'recoveryAttempts', 'maxRecoveryRounds', 'initialReturnedCount', 'recoveredShotCount',
  'completionCount', 'recoveryMode', 'correctedProblemCount', 'autoCompleted',
  'autoRegenerated', 'autoCorrected',
]);
function publicLlmUsage(usage) {
  const value = Object.fromEntries(publicLlmUsageFields
    .filter(field => Object.hasOwn(usage || {}, field))
    .map(field => [field, usage[field]]));
  if (Array.isArray(usage?.attempts)) {
    value.attempts = usage.attempts.map(attempt => Object.fromEntries(
      ['type', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'chargedCredits']
        .filter(field => Object.hasOwn(attempt || {}, field))
        .map(field => [field, attempt[field]]),
    ));
  }
  return value;
}
/**
 * Pagination travels in headers so the response bodies keep their original
 * shape. The front end consumes /api/generations and /api/files as bare arrays,
 * so wrapping them in a pagination envelope would break it.
 */
function setPageHeaders(res, page) {
  if (page.total !== null && page.total !== undefined) res.setHeader('X-Total-Count', String(page.total));
  if (page.nextCursor) res.setHeader('X-Next-Cursor', page.nextCursor);
}
function publicPlatformPrices(pricing, videoCapabilities) {
  const dynamicByModel = new Map();
  for (const item of publicModelPrices()) {
    const group = dynamicByModel.get(item.modelId) || [];
    group.push(item);
    dynamicByModel.set(item.modelId, group);
  }
  const seedanceIds = [VIDEO_MODEL_IDS.SEEDANCE_2_MINI, VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE, VIDEO_MODEL_IDS.SEEDANCE_2, VIDEO_MODEL_IDS.SEEDANCE_2_FAST, VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE, VIDEO_MODEL_IDS.SEEDANCE_25, VIDEO_MODEL_IDS.SEEDANCE_2_VALUE, VIDEO_MODEL_IDS.SEEDANCE_25_VALUE, VIDEO_MODEL_IDS.SEEDANCE_25_SLOW, VIDEO_MODEL_IDS.SEEDANCE_25_FLASH, VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE, VIDEO_MODEL_IDS.SEEDANCE_26, VIDEO_MODEL_IDS.SEEDANCE_26_VALUE, VIDEO_MODEL_IDS.SEEDANCE_26_FLASH, VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE];
  const modelOrder = { [VIDEO_MODEL_IDS.WAN_3]: 42, [VIDEO_MODEL_IDS.WAN_3_VALUE]: 43, [VIDEO_MODEL_IDS.HAPPYWAN]: 43.5, [VIDEO_MODEL_IDS.HAPPYWAN_VALUE]: 43.6, [VIDEO_MODEL_IDS.KLING_4]: 44, [VIDEO_MODEL_IDS.KLING_45]: 44.1, [VIDEO_MODEL_IDS.KLING_45_VALUE]: 44.2, [VIDEO_MODEL_IDS.MUSE_2]: 44.3, [VIDEO_MODEL_IDS.MUSE_2_VALUE]: 44.4, [VIDEO_MODEL_IDS.SEEDANCE_2_MINI]: 32, [VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE]: 33, [VIDEO_MODEL_IDS.MINIMAX_H3_15S]: 10, [VIDEO_MODEL_IDS.GROK]: 20, [VIDEO_MODEL_IDS.SEEDANCE_2]: 30, [VIDEO_MODEL_IDS.SEEDANCE_25]: 40, [VIDEO_MODEL_IDS.SEEDANCE_2_FAST]: 50, [VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE]: 51, [VIDEO_MODEL_IDS.SEEDANCE_2_VALUE]: 31, [VIDEO_MODEL_IDS.SEEDANCE_25_VALUE]: 41, [VIDEO_MODEL_IDS.SEEDANCE_25_SLOW]: 40.5, [VIDEO_MODEL_IDS.SEEDANCE_25_FLASH]: 40.7, [VIDEO_MODEL_IDS.MAGI_2]: 44.5, [VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE]: 41.5, [VIDEO_MODEL_IDS.MAGI_2_VALUE]: 44.6, [VIDEO_MODEL_IDS.SEEDANCE_26]: 39, [VIDEO_MODEL_IDS.SEEDANCE_26_VALUE]: 39.1, [VIDEO_MODEL_IDS.SEEDANCE_26_FLASH]: 39.2, [VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE]: 39.3 };
  const models = [...(videoCapabilities.models || [])].sort((a, b) => (modelOrder[a.id] ?? 100) - (modelOrder[b.id] ?? 100));
  const items = [];
  for (const model of models) {
    if (model.enabled === false || model.availability === 'coming-soon') continue;
    if (seedanceIds.includes(model.id) || isRouteModel(model.id)) {
      const routeItems = dynamicByModel.get(model.id) || [];
      for (const item of routeItems) {
        if (!item.available || item.credits === null || item.yuan === null) continue;
        const seconds = item.unit === 'request' ? 1 : Math.max(1, Number(item.duration) || 1);
        const { selectedRouteId, selectedRouteName, ...safeItem } = item;
        items.push({ ...safeItem, enabled: true, availability: 'available', unit: item.unit, totalCredits: item.credits * seconds, totalYuan: Number((item.yuan * seconds).toFixed(8)), credits: item.credits, yuan: item.yuan });
      }
      continue;
    }
    const mode = model.modes?.find(item => item.generationType === 'TEXT') || model.modes?.[0];
    if (!mode) continue;
    for (const quality of mode.qualityOptions?.length ? mode.qualityOptions : ['标准']) {
      const price = mode.pricingByQuality?.[quality] || mode.pricing || { currency: 'credit', amount: pricing.videoPerSecond, unit: 'second' };
      const credits = modelPrice(pricing, model.id, quality, Number(price.amount || 0));
      items.push({ modelId:model.id, label:model.label, quality, duration:null, available:true, enabled:model.enabled !== false, availability:model.availability || 'available', credits, yuan:credits * 0.1, unit:videoBillingUnit(pricing, model.id), priceVersion:`v1-${createHash('sha256').update(`gugu-price:platform:${pricing.version}:${model.id}:${quality}`).digest('hex').slice(0, 32)}` });
    }
  }
  for (const imageModel of availableImageModels()) {
    const qualities = imageModel.qualityOptions?.length ? imageModel.qualityOptions : imageModel.id === imageModelIds.gptImage25 ? ['1K', '2K', '4K'] : midjourneyModel(imageModel.id) ? midjourneyPrices(imageModel.id).map(item => item.quality) : ['标准'];
    for (const quality of qualities) {
      const credits = modelPrice(pricing, imageModel.id, quality, imageModel.id === imageModelIds.gptImage25
        ? tuziImageCredits[quality.toLowerCase()]
        : seedreamModel(imageModel.id) ? seedreamModel(imageModel.id).credits : nanoBananaModel(imageModel.id) ? nanoBananaModel(imageModel.id).credits[quality.toLowerCase()] : imageModel.id === imageModelIds.gptImage26 ? 1 : midjourneyModel(imageModel.id) ? midjourneyPrices(imageModel.id).find(item => item.quality === quality).credits : pricing.imagePerRequest);
      items.push({ modelId:imageModel.id, label:imageModel.id === imageModelIds.gptImage2 ? 'GPT-Image-2' : imageModel.label, quality, duration:null, available:true, enabled:true, availability:'available', credits, yuan:credits * 0.1, unit:'request', ...(midjourneyModel(imageModel.id) ? { imagesPerRequest:MIDJOURNEY_GROUP_SIZE } : {}), priceVersion:`v1-${createHash('sha256').update(`gugu-price:platform:${pricing.version}:${imageModel.id}:${quality}`).digest('hex').slice(0, 32)}` });
    }
  }
  if (image4kAvailable()) {
    const credits = modelPrice(pricing, IMAGE_4K_MODEL_ID, IMAGE_4K_PRICE_QUALITY, IMAGE_4K_CREDITS);
    items.push({ modelId:IMAGE_4K_MODEL_ID, label:`Midjourney ${IMAGE_4K_LABEL}`, quality:IMAGE_4K_PRICE_QUALITY, duration:null, available:true, enabled:true, availability:'available', credits, yuan:credits * 0.1, unit:'request' });
  }
  for (const model of musicModels) {
    const credits = musicSongPrice(pricing, model.id);
    const enabled = Boolean(process.env.DUOMI_API_KEY);
    items.push({ modelId:model.id, label:model.label, kind:'audio', quality:'单曲', unit:'song', credits, yuan:credits*.1, available:enabled, enabled });
  }
  for(const model of speechModels) {const credits=modelPrice(pricing,model.id,'标准',model.creditsPerTenThousand??model.creditsPerVoice);items.push({modelId:model.id,label:model.label,kind:'audio',quality:'标准',unit:model.creditsPerVoice===undefined?'ten_thousand_characters':'voice',credits,yuan:credits*.1,available:Boolean(process.env.MINIMAX_API_KEY),enabled:Boolean(process.env.MINIMAX_API_KEY)});}
  return items;
}

// Editing is offered, and priced, only while its channel has a key.
function midjourneyPrices(modelId) {
  const { prices, editPrices = [] } = midjourneyModel(modelId);
  return editPrices.length && midjourneyEditRoute() ? [...prices, ...editPrices] : prices;
}

// 4K upscales run on the channel that drew the picture, so they are offered
// only while its key is set and the switch in the admin console is on.
function image4kAvailable() {
  const control = modelControl(IMAGE_4K_MODEL_ID);
  return Boolean(control?.enabled && control.userVisible && routeCredential('tuzi-image'));
}

// Variations and panning follow the switch of the version that drew the picture.
function midjourneyActionsAvailable(modelId) {
  const control = modelControl(modelId);
  return Boolean(control?.enabled && control.userVisible && routeCredential('tuzi-image'));
}

function configState() {
  const pricing = currentPricing();
  const videoCapabilities = publicVideoCapabilitiesWithControls();
  return {
    imageGeneration: availableImageModels().length > 0,
    imageModels: availableImageModels().map(model => ({ ...model, availability:'available', enabled:true })),
    music:{enabled:Boolean(process.env.DUOMI_API_KEY),models:musicModels},
    speech:{enabled:Boolean(process.env.MINIMAX_API_KEY),designEnabled:false,models:speechModels},
    smsLogin: smsConfig.configured,
    mediaStorageReady: r2Configured,
    directUpload: r2Configured && directUploadEnabled,
    llm: isLlmConfigured(llmConfig),
    pricing: { version: pricing.version, imagePerRequest: pricing.imagePerRequest, videoPerSecond: pricing.videoPerSecond },
    videoCapabilities,
    modelPrices: publicPlatformPrices(pricing, videoCapabilities),
  };
}

// The marketing site must be able to show the same prices as the workspace
// without exposing credentials, route IDs, upstream model names, or admin
// controls. Keep this response deliberately smaller than /api/config.
function publicModelPriceState() {
  const pricing = currentPricing();
  const videoCapabilities = publicVideoCapabilitiesWithControls();
  const items = publicPlatformPrices(pricing, videoCapabilities).map(item => {
    const { selectedRouteId, selectedRouteName, ...safeItem } = item;
    return safeItem;
  });
  const pricedModelIds = new Set(items.map(item => item.modelId));
  const models = [
    ...availableImageModels().map(model => ({ ...model, availability:'available', qualityOptions:model.qualityOptions || ['标准'] })),
    ...(videoCapabilities.models || []).map(model => ({
      id: model.id,
      label: model.label,
      description: model.description || '',
      availability: model.availability || 'available',
      qualityOptions: [...new Set((model.modes || []).flatMap(mode => mode.qualityOptions || []))],
      priced: pricedModelIds.has(model.id),
    })),
  ];
  return {
    generatedAt: now(),
    currency: 'CNY',
    pricingVersion: pricing.version,
    yuanPerCredit: 0.1,
    items,
    models: models.filter(model => pricedModelIds.has(model.id)),
  };
}

function errorMessage(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(item => errorMessage(item)).filter(Boolean).join('；');
  if (value && typeof value === 'object') return errorMessage(value.message || value.msg || value.detail || value.error || value.errors || value.code) || fallback;
  return fallback;
}
function videoProgress(value) {
  if (value?.progress_known === false || value?.data?.progress_known === false) return null;
  const hasProgress = Object.prototype.hasOwnProperty.call(value || {}, 'progress')
    || Object.prototype.hasOwnProperty.call(value?.data || {}, 'progress');
  if (!hasProgress) return null;
  const raw = Object.prototype.hasOwnProperty.call(value || {}, 'progress') ? value.progress : value.data.progress;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}
const providerTransport = createProviderTransport({ fetchImpl: (...args) => globalThis.fetch(...args), errorMessage, videoProgress, sleep, pendingProviderSubmissions });
const duomiProvider = createDuomiProvider({
  submitTimeoutMs: providerTaskIdTimeoutMs,
  baseUrl: duomiBase,
  apiKey: process.env.DUOMI_API_KEY,
  ...providerTransport,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  imageMaxPollDurationMs,
  videoMaxPollDurationMs,
  buildVideoPayload,
  errorMessage,
});
const tuziProvider = createTuziProvider({
  baseUrl:tuziBase,
  apiKey:process.env.TUZI_DEFAULT_API_KEY,
  ...providerTransport,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  imageMaxPollDurationMs,
  imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs,
  errorMessage,
});
const wjImageProvider = createWjImageProvider({
  baseUrl:wjImageBase,
  apiKey:process.env.WJ_IMAGE_KEY,
  ...providerTransport,
  sleep,
  imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs,
});
const ttapiProvider = createTtapiProvider({
  submitTimeoutMs: providerTaskIdTimeoutMs,
  baseUrl: ttapiBase,
  apiKey: process.env.TTAPI_API_KEY,
  ...providerTransport,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  videoMaxPollDurationMs,
  pollIntervalMs: ttapiPollIntervalMs,
  maxBackoffMs: ttapiMaxPollBackoffMs,
  requestTimeoutMs: ttapiRequestTimeoutMs,
  errorMessage,
});
const cntcnProvider = createCntcnProvider({
  submitTimeoutMs: providerTaskIdTimeoutMs,
  baseUrl: cntcnBase,
  apiKey: process.env.CNTCN_KEY,
  ...providerTransport,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  videoMaxPollDurationMs,
  pollIntervalMs: cntcnPollIntervalMs,
  requestTimeoutMs: cntcnRequestTimeoutMs,
  buildVideoPayload,
  errorMessage,
});
const routedProvider = createRoutedProvider({
  ...providerTransport,
  sleep,
  routeCredential,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  videoMaxPollDurationMs: task => isValueVideoTask(task) ? valueVideoMaxPollDurationMs : videoMaxPollDurationMs,
  submitTimeoutMs: routedVideoSubmitTimeoutMs,
  errorMessage,
  createAutodlRouteProvider: ({ baseUrl, workflowId, apiKey, providerName }) => createAutodlProvider({
    submitTimeoutMs: providerTaskIdTimeoutMs,
    baseUrl, workflowId, apiKey, providerName,
    ...providerTransport,
    sleep,
    errorMessage,
    videoPollTimeoutError,
    pollIntervalMs: autodlPollIntervalMs,
    requestTimeoutMs: autodlRequestTimeoutMs,
    maxPollDurationMs: autodlMaxPollDurationMs,
    maxPolls: autodlMaxPolls,
  }),
});
const autodlProvider = createAutodlProvider({
  submitTimeoutMs: providerTaskIdTimeoutMs,
  baseUrl: autodlBase,
  workflowId: autodlWorkflowId,
  apiKey: process.env.AUTODL_COMFYUI_KEY,
  ...providerTransport,
  sleep,
  notifyVideoProgress: providerTransport.notifyVideoProgress,
  upstreamRequestErrorDetail: providerTransport.upstreamRequestErrorDetail,
  isDefinitiveSubmitRejection: providerTransport.isDefinitiveSubmitRejection,
  errorMessage,
  videoPollTimeoutError,
  pollIntervalMs: autodlPollIntervalMs,
  requestTimeoutMs: autodlRequestTimeoutMs,
  maxPollDurationMs: autodlMaxPollDurationMs,
  maxPolls: autodlMaxPolls,
});
const aliyunVsrProvider = createAliyunVsrProvider({
  accessKeyId: process.env.ALIYUN_VSR_ACCESS_KEY_ID,
  accessKeySecret: process.env.ALIYUN_VSR_ACCESS_KEY_SECRET,
  bucket: process.env.ALIYUN_VSR_OSS_BUCKET || 'gugu-vsr-sh',
  region: process.env.ALIYUN_VSR_OSS_REGION || 'oss-cn-shanghai',
  prefix: process.env.ALIYUN_VSR_OSS_PREFIX || 'video-upscale',
  endpoint: process.env.ALIYUN_VSR_ENDPOINT || 'https://videoenhan.cn-shanghai.aliyuncs.com/',
  fetchImpl: (...args) => fetch(...args),
  sleep,
  maxPollDurationMs: videoMaxPollDurationMs,
});
const oaiProvider = createOaiProvider({
  submitTimeoutMs: providerTaskIdTimeoutMs,
  baseUrl: oaiBase,
  keys: {
    gemini: process.env.OAIAPI_GEMINI_KEY,
    veo: process.env.OAIAPI_VEO_KEY,
    grok: process.env.OAIAPI_GROK_KEY,
  },
  ...providerTransport,
  sleep,
  videoPollRemainingMs,
  videoPollRequestSignal,
  videoPollTimeoutError,
  videoPollStartedAt,
  videoModelIds: VIDEO_MODEL_IDS,
  legacyVideoModelIds: LEGACY_VIDEO_MODEL_IDS,
  pollIntervalMs: oaiPollIntervalMs,
  requestTimeoutMs: oaiRequestTimeoutMs,
  maxPollDurationMs: oaiMaxPollDurationMs,
  maxPolls: oaiMaxPolls,
  errorMessage,
});
const { trackProviderSubmission, waitForProviderSubmissions } = providerTransport;
const pollDuomiImage = (...args) => duomiProvider.pollImage(...args);
const createImage = (...args) => duomiProvider.createImage(...args);
const routedVideoPayload = routedProvider.payload;

// Image tasks placed through an image route keep that channel's address and
// key ID, so submission, polling and recovery all reach the same channel even
// after an administrator changes the route. Tasks from before image routes
// fall back to the providers configured from environment variables.
const legacyImageProviders = { tuzi:tuziProvider, wj:wjImageProvider, duomi:duomiProvider };
const routedImageProviders = new Map();
function imageProviderFor(task) {
  if (!task.imageRouteId) return legacyImageProviders[task.provider] || duomiProvider;
  const apiKey = routeCredential(task.imageRouteCredentialId);
  if (!apiKey) throw Object.assign(new Error('当前调用线路的 API Key 尚未配置'), { provider:task.provider, upstreamTerminal:true });
  const baseUrl = String(task.imageRouteBaseUrl || '').replace(/\/+$/, '');
  // Tuzi serves Midjourney through an interface of its own, and Apilio through the same one.
  const apilio = task.imageRouteAdapter === 'apilio-image';
  const midjourneyMode = apilio ? apilioMidjourneyMode(task) : tuziMidjourneyMode(task);
  const tuziMidjourney = FULL_MIDJOURNEY_ADAPTERS.includes(task.imageRouteAdapter) && Boolean(midjourneyModel(task.modelId) || isImage4kTask(task));
  const cacheKey = `${task.imageRouteAdapter}${tuziMidjourney ? `:midjourney:${midjourneyMode}` : ''}\n${baseUrl}\n${apiKey}`;
  let provider = routedImageProviders.get(cacheKey);
  if (provider) return provider;
  const common = { baseUrl, apiKey, ...providerTransport, sleep };
  if (tuziMidjourney) provider = createTuziMidjourneyProvider({ ...common, mode:midjourneyMode, ...(apilio ? { provider:'apilio' } : task.imageRouteAdapter === 'mjapi-image' ? { provider:MJAPI_PROVIDER } : {}), submitTimeoutMs:providerTaskIdTimeoutMs, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, errorMessage });
  else if (task.imageRouteAdapter === 'tuzi-image') provider = createTuziProvider({ ...common, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs, errorMessage });
  else if (task.imageRouteAdapter === 'wj-image') provider = createWjImageProvider({ ...common, imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs });
  else if (task.imageRouteAdapter === 'diw-image') provider = createDiwImageProvider({ ...common, imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs });
  else if (task.imageRouteAdapter === 'yk-image') provider = createYkImageProvider({ ...common, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, imageSubmitTimeoutMs:tuziImageSubmitTimeoutMs, errorMessage });
  else if (task.imageRouteAdapter === 'ttapi-image') provider = createTtapiImageProvider({ ...common, submitTimeoutMs:providerTaskIdTimeoutMs, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, errorMessage });
  else if (task.imageRouteAdapter === 'ephone-image') provider = createEphoneMidjourneyProvider({ ...common, submitTimeoutMs:providerTaskIdTimeoutMs, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, errorMessage });
  else if (task.imageRouteAdapter === 'duomi-image') provider = createDuomiProvider({ ...common, submitTimeoutMs:providerTaskIdTimeoutMs, videoPollRemainingMs, videoPollRequestSignal, videoPollTimeoutError, videoPollStartedAt, imageMaxPollDurationMs, videoMaxPollDurationMs, buildVideoPayload, errorMessage });
  else throw Object.assign(new Error('当前调用线路的接口协议不支持图片生成'), { provider:task.provider, upstreamTerminal:true });
  // Replaced keys leave stale entries behind; a small cap keeps that bounded.
  if (routedImageProviders.size >= 32) routedImageProviders.clear();
  routedImageProviders.set(cacheKey, provider);
  return provider;
}

const buildOaiVideoPayload = oaiProvider.payload;
const autodlRetryableResponseError = autodlProvider.retryableResponseError;
const buildAutodlPayload = autodlProvider.payload;
const pollAutodlVideo = (...args) => autodlProvider.pollVideo(...args);
const createAutodlVideo = (...args) => autodlProvider.createVideo(...args);
function canonicalVideoModelId(value) {
  const modelId = String(value || '').trim().toLowerCase();
  return modelId === LEGACY_VIDEO_MODEL_IDS.GUGU_2 ? VIDEO_MODEL_IDS.MINIMAX_H3_15S : modelId;
}
const projectService = createProjectService({
  videoAspectRatios, dramaVideoDurations, dramaStepOrder, canonicalVideoModelId, publicLlmUsage,
});
const { publicDramaProject, createDefaultDramaShot, normalizeDramaProject, dramaProjectGenerationIds, removeGenerationFromDramaProject } = projectService;
const agentSkills = createAgentSkills();
const directorService = createDirectorService({
  skills:agentSkills,
  storyboardEngineVersion: STORYBOARD_ENGINE_VERSION,
  llmConfig,
  conservativeInputTokenUpperBound,
  llmReservationMicro,
  llmRates,
  reserveLlmCredits,
  settleLlmCredits,
  releaseLlmCredits,
  markLlmBillingReconcile,
  callLlm,
  publicLlmUsage,
  publicDramaProject,
  normalizeDramaProject,
});
const { runSmartDirector, optimizeShotPrompt } = directorService;
async function createVideo(task, refs, hooks = {}) {
  const adapter = videoProviderAdapters.forTask(task);
  if (!adapter) throw new Error(`不支持的视频供应商：${task.provider || '未指定'}`);
  adapter.validate(task);
  return adapter.submit(task, refs, hooks);
}

function persistedProviderTask(task) {
  return task?.providerTaskId ? { taskId:String(task.providerTaskId) } : null;
}
function validVideoTask(task) {
  if (!task || task.type !== 'video') throw new Error('视频任务参数无效');
  return task;
}
const videoProviderAdapters = createProviderAdapterRegistry({
  duomi: {
    validate: validVideoTask,
    submit: (task, refs, hooks) => duomiProvider.createVideo(task, refs, hooks),
    poll: (task, hooks, startedAt, options) => duomiProvider.pollVideo(task, hooks, startedAt, options),
    lookup: persistedProviderTask,
  },
  ttapi: {
    validate: task => { validVideoTask(task); if (!ttapiConfigured) throw new Error('TTAPI 视频服务尚未配置'); return task; },
    submit: (task, refs, hooks) => ttapiProvider.createVideo(task, refs, hooks),
    poll: (task, hooks, startedAt, options) => ttapiProvider.pollVideo(task.providerTaskId, hooks, startedAt, options),
    lookup: persistedProviderTask,
  },
  cntcn: {
    validate: task => { validVideoTask(task); if (!cntcnConfigured) throw new Error('CNTCN Seedance 视频服务尚未配置'); return task; },
    submit: (task, refs, hooks) => cntcnProvider.createVideo(task, refs, hooks),
    poll: (task, hooks, startedAt, options) => cntcnProvider.pollVideo(task.providerTaskId, hooks, startedAt, options),
    lookup: persistedProviderTask,
  },
  autodl: {
    validate: task => { validVideoTask(task); if (!autodlConfigured) throw new Error('AutoDL Minimax H3 视频服务尚未配置'); return task; },
    submit: (task, refs, hooks) => autodlProvider.createVideo(task, refs, hooks),
    poll: (task, hooks, _startedAt) => autodlProvider.pollVideo(task.providerTaskId, hooks, { startedAt: videoPollStartedAt(task) }),
    lookup: persistedProviderTask,
  },
  [VIDEO_UPSCALE_PROVIDER]: {
    validate: task => { validVideoTask(task); if (!aliyunVsrProvider.configured) throw Object.assign(new Error('高清放大服务尚未配置'), { upstreamTerminal:true, retryable:false }); return task; },
    submit: (task, _refs, hooks) => aliyunVsrProvider.submit(task, hooks),
    poll: (task, hooks, _startedAt, options) => aliyunVsrProvider.poll(task, hooks, options),
    lookup: persistedProviderTask,
  },
  oai: {
    validate: task => {
      validVideoTask(task);
      if (!oaiProvider.keyForTask(task)) {
        const message = oaiProvider.isLegacyGrokTask(task)
          ? '历史 Grok Video 服务尚未配置'
          : task.videoModelId === VIDEO_MODEL_IDS.VEO_31
            ? 'Veo 3.1 服务尚未配置'
            : 'OAI 视频服务尚未配置';
        throw new Error(message);
      }
      return task;
    },
    submit: (task, refs, hooks) => oaiProvider.createVideo(task, refs, hooks),
    poll: (task, hooks, _startedAt, options) => oaiProvider.pollVideo(task, hooks, options),
    lookup: persistedProviderTask,
  },
  route: {
    validate: validVideoTask,
    submit: (task, refs, hooks) => routedProvider.createVideo(task, refs, hooks),
    poll: (task, hooks) => routedProvider.pollVideo(task, hooks),
    lookup: persistedProviderTask,
  },
});
function downloadErrorDetail(error) { const cause = error?.cause; return [cause?.code, cause?.message || error?.message].filter(Boolean).join(' · ') || '未知网络错误'; }
async function downloadToFile(url, target, attempts = 4, options = {}) {
  const partial = `${target}.part`;
  let lastError,targetUrl=url;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let downloadUrl=targetUrl;
    try {
      const response = await fetch(targetUrl, { signal: AbortSignal.timeout(180_000), headers: { 'User-Agent': 'Model-Studio/1.0', Accept: '*/*', ...(targetUrl===url?options.headers || {}:{}) } });
      downloadUrl=response.url||targetUrl;
      if (!response.ok) { await response.body?.cancel().catch(() => {});throw new Error(`HTTP ${response.status}`); }
      if (!response.body) throw new Error('响应没有文件内容');
      const hash = createHash('sha256');
      let prefix = Buffer.alloc(0);
      const digest = new Transform({ transform(chunk, _encoding, done) {
        hash.update(chunk);
        if (prefix.length < 512) prefix = Buffer.concat([prefix, chunk.subarray(0, 512 - prefix.length)]);
        done(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body), digest, createWriteStream(partial, { flags:'w' }));
      const stat = await fs.stat(partial);
      const detectedType = validateDownloadedMedia(prefix, stat.size, { kind:options.kind, contentType:response.headers.get('content-type') || '' });
      await fs.rename(partial, target);
      return { contentType: detectedType || response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream', size: stat.size, sha256:hash.digest('hex') };
    } catch (error) {
      lastError = error;
      targetUrl=tuziImageRetryUrl(downloadUrl,options.kind)||targetUrl;
      await fs.unlink(partial).catch(() => {});
      if (attempt < attempts) await sleep(1500 * 2 ** (attempt - 1));
    }
  }
  throw new Error(`成品下载失败（已重试 ${attempts} 次）：${downloadErrorDetail(lastError)}`);
}

function assertGenerationJobLease(task, leaseGuard = generationJobGuards.get(task?.id)) {
  const guard = leaseGuard;
  if (!guard) return;
  if (!generationJobLeaseActive(guard)) {
    throw Object.assign(new Error('生成任务执行租约已失效'), { code:'GENERATION_JOB_LEASE_LOST' });
  }
}
function saveGeneration(userId, task) {
  assertGenerationJobLease(task);
  task.updatedAt = now();
  return saveGenerationRecord(userId, task);
}
async function saveGenerationWithRetry(userId, task, phase = 'update') {
  let failures = 0;
  for (;;) {
    try { return await saveGeneration(userId, task); }
    catch (error) {
      if (error.code === 'GENERATION_JOB_LEASE_LOST') throw error;
      failures++;
      console.error('[generation] critical state persistence retry', { generationId: task.id, phase, failures, message: error.message });
      await sleep(Math.min(500 * 2 ** Math.min(failures - 1, 6), generationRetryMaxDelayMs));
    }
  }
}
function saveDramaProject(userId, project, { create = false, expectedRevision = project.revision } = {}) {
  if (create) {
    project.revision = Math.max(1, Number(project.revision) || 1);
    project.updatedAt = now();
    saveDramaProjectRecord(userId, project, { insertOnly: true });
    return project;
  }

  const currentRevision = Number(expectedRevision);
  if (!Number.isSafeInteger(currentRevision) || currentRevision < 1) {
    throw Object.assign(new Error('项目版本无效，请刷新后重试'), {
      statusCode: 409,
      code: 'PROJECT_VERSION_CONFLICT',
      publicMessage: '项目版本已过期，请刷新后重试',
    });
  }
  const candidate = { ...project, revision: currentRevision + 1, updatedAt: now() };
  const result = saveDramaProjectRecord(userId, candidate, { expectedRevision: currentRevision });
  if (!result.saved) {
    runtimeMetrics.projectVersionConflicts++;
    throw Object.assign(new Error('项目已在其他操作中更新'), {
      statusCode: 409,
      code: 'PROJECT_VERSION_CONFLICT',
      publicMessage: '项目已在其他操作中更新，请刷新后重试',
    });
  }
  Object.assign(project, candidate);
  return project;
}
async function loadDramaProject(userId, id, scope = {}) {
  const project = findDramaProject(userId, id, scope);
  if (!project) return null;
  normalizeDramaProject(project);
  // Projects outlive generation records. Repair references while loading so a
  // deleted work can never leave the short-drama page pointing at a phantom
  // task and showing “任务记录不可用” forever.
  const staleIds = dramaProjectGenerationIds(project).filter(taskId => !findGeneration(userId, taskId, scope));
  if (staleIds.length) {
    staleIds.forEach(taskId => removeGenerationFromDramaProject(project, taskId));
    await saveDramaProject(userId, project);
  }
  return project;
}
function reconcileDramaProjectGenerationReferences(userId, project, scope = {}) {
  const staleIds = dramaProjectGenerationIds(project).filter(taskId => !findGeneration(userId, taskId, scope));
  staleIds.forEach(taskId => removeGenerationFromDramaProject(project, taskId));
  return staleIds.length > 0;
}
async function saveAsset(userId, asset) {
  asset.updatedAt = now();
  saveAssetRecord(userId, asset);
  return asset;
}
function saveGenerationAsset(userId, asset, task, leaseGuard) {
  assertGenerationJobLease(task, leaseGuard);
  return tx(() => {
    assertGenerationJobLease(task, leaseGuard);
    asset.updatedAt = now();
    const saved = saveAssetRecord(userId, asset);
    assertGenerationJobLease(task, leaseGuard);
    return saved;
  });
}
async function removeGenerationFromDramaProjects(userId, task) {
  const id=String(task?.id||'');
  if(!id)return;
  const targetId=safeId(task?.dramaProjectId);
  const projects=[];
  if(targetId){
    const project=findDramaProject(userId,targetId);
    if(project)projects.push(project);
  }
  if(!projects.length){
    let cursor=null;
    do{
      const page=listDramaProjects(userId,{limit:200,cursor});
      projects.push(...page.items);
      cursor=page.nextCursor;
    }while(cursor);
  }
  for(const project of projects)if(removeGenerationFromDramaProject(project,id))await saveDramaProject(userId,project);
}
async function removeGenerationOutput(userId, task, { project = null } = {}) {
  const id = String(task?.id || '');
  if (!id) throw new Error('生成记录不存在');
  const retryTimer = generationRetryTimers.get(id);
  if (retryTimer) { clearTimeout(retryTimer); generationRetryTimers.delete(id); }
  clearProviderTaskIdTimeout(id);
  const asset = task.assetId ? findAsset(userId, task.assetId) : null;
  // Generation rows are audit records. Removing a generated file must never
  // remove the task itself from the admin log. Clear the output reference and
  // persist that fact before deleting the file so the task remains searchable.
  task.assetId = '';
  task.outputDeletedAt = now();
  task.outputDeleted = true;
  saveGeneration(userId, task);
  // Mutate the supplied project in memory so the short-drama endpoint can
  // return the exact post-delete selection in the same response.
  if (project) removeGenerationFromDramaProject(project, id);
  await deleteAssetRecord(userId, asset);
  if (project) await saveDramaProject(userId, project);
  else await removeGenerationFromDramaProjects(userId, task);
  return { deletedAssetId: asset?.id || null, generationLogPreserved: true };
}
async function hideGenerationForUser(userId, task) {
  const deleted = await removeGenerationOutput(userId, task);
  task.userDeleted = true;
  task.userDeletedAt = now();
  saveGeneration(userId, task);
  return { ...deleted, userRecordDeleted: true };
}
// 单条与批量的本地接收确认共用同一套校验和副作用：写回素材元数据、标记该设备投递完成、
// 结束对应生成任务的归档重试。返回 { error, status } 表示这一条被拒绝，调用方决定是整个
// 请求失败（单条入口）还是只记录该条结果（批量入口）。
const localReadyBatchLimit = 200;
async function applyLocalReadyAcknowledgement(userId, asset, { size, sha256, mimeType, deviceId = '' } = {}) {
  const normalizedSize = Number(size);
  const normalizedSha256 = String(sha256 || '').trim().toLowerCase();
  const normalizedMimeType = String(mimeType || '').trim().toLowerCase();
  if (!Number.isSafeInteger(normalizedSize) || normalizedSize <= 0) return { status: 400, error: '本地文件大小无效' };
  if (!/^[a-f0-9]{64}$/.test(normalizedSha256)) return { status: 400, error: '本地文件 SHA-256 无效' };
  if (![...imageTypes, ...videoTypes, ...audioTypes].includes(normalizedMimeType)) return { status: 400, error: '本地文件类型无效' };
  // Client receipt is evidence of local delivery, not a replacement for
  // metadata already measured by the server while archiving.
  if (asset.objectKey && ((asset.size > 0 && asset.size !== normalizedSize) || (asset.sha256 && asset.sha256 !== normalizedSha256))) {
    return { status:409, error:'本地文件与云端文件不一致，请重新下载' };
  }
  if (!asset.objectKey) {
    asset.size = normalizedSize;
    asset.sha256 = normalizedSha256;
    asset.mimeType = normalizedMimeType;
  }
  asset.deliveryStatus = 'local_ready';
  asset.localReadyAt = now();
  asset.remoteStatus = asset.objectKey ? 'ready' : 'local_only';
  await saveAsset(userId, asset);
  if (deviceId) markAssetDeliveryReady(userId, deviceId, asset.id);
  if (asset.sourceGenerationId) {
    const task = findGeneration(userId, asset.sourceGenerationId, { deviceId:asset.originDeviceId, workspaceId:asset.originWorkspaceId });
    if (task?.assetId === asset.id) {
      task.archivePending = false;
      task.localReadyAt = asset.localReadyAt;
      task.localDeliveryDeadlineAt = '';
      task.lastArchiveError = '';
      task.lastArchiveErrorAt = null;
      task.status = 'completed';
      task.error = '';
      task.finishedAt ||= asset.localReadyAt;
      await saveGenerationWithRetry(userId, task, 'local-delivery-ack');
      const timer = generationRetryTimers.get(task.id);
      if (timer) { clearTimeout(timer); generationRetryTimers.delete(task.id); }
    }
  }
  return { asset };
}
async function deleteAssetRecord(userId, asset) { if (!asset) return; if (asset.objectKey) await deleteObject(asset.objectKey); deleteAsset(userId, asset.id); if (!asset.storageName) return; await fs.unlink(path.join(assetFilesDir(userId), asset.storageName)).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
const publicAssetFields = Object.freeze([
  'id', 'name', 'category', 'kind', 'mimeType', 'size', 'sha256', 'width', 'height', 'source', 'createdAt', 'updatedAt', 'deliveryStatus', 'remoteStatus', 'sourceGenerationId', 'remoteExpiredAt',
]);
function publicAsset(asset) {
  const value = Object.fromEntries(publicAssetFields
    .filter(field => Object.hasOwn(asset, field))
    .map(field => [field, asset[field]]));
  const url = `/api/files/${encodeURIComponent(asset.id)}/content`;
  return {
    ...value,
    ...(asset.sourceGenerationId ? { sourceGenerationId: asset.sourceGenerationId } : {}),
    referenceSourceAvailable: Boolean(asset.objectKey && r2Configured),
    remoteStatus: asset.objectKey ? 'ready' : (asset.remoteStatus || (asset.sourceUrl ? 'pending' : 'local_only')),
    url,
    directUrl: `/api/files/${encodeURIComponent(asset.id)}/direct`,
    ...(asset.kind === 'image' ? { previewUrl: `/api/files/${encodeURIComponent(asset.id)}/preview` } : {}),
  };
}
const assetObjectKey = storageKeyService.assetObjectKey;
const midjourneyGridService = createMidjourneyGridService();
const mediaArchive = createMediaArchiveService({
  assertGenerationJobLease,
  findAsset,
  findGeneration,
  saveAsset,
  saveGenerationAsset,
  withMediaTempDir,
  generationAssetExtension,
  generationAssetName,
  generationSourceHeaders,
  assetObjectKey,
  download:downloadToFile,
  put:putObject,
  remove:deleteObject,
  splitImage:midjourneyGridService.splitImage,
  // Our own account redraws the whole picture: only the area the user marked is kept of it.
  finishImages:async (userId, task, files, jobDir) => {
    if (!paintsMask(task)) return;
    const asset = findAsset(userId, task.referenceAssetIds?.[0], task.referenceScope);
    if (!asset) throw new Error('局部重画的原图已不存在');
    await pasteRedrawnFiles(await ensureLocalAsset(userId, asset, jobDir), files);
  },
  statFile:filePath => fs.stat(filePath),
  now,
});
const { prepareGenerationAsset, archiveGenerationResult, archiveMidjourneyGridResult } = mediaArchive;
async function withMediaTempDir(label, callback) {
  const jobDir = path.join(mediaTmpDir, `${safeId(label) || 'job'}-${randomUUID()}`);
  await fs.mkdir(jobDir, { recursive: true, mode: 0o700 });
  try { return await callback(jobDir); }
  finally { await fs.rm(jobDir, { recursive: true, force: true }).catch(error => console.error(`[media] 临时目录清理失败 ${jobDir}`, error.message)); }
}
const uploadExtension = storageKeyService.uploadExtension;
const pendingUploadKey = storageKeyService.pendingUploadKey;
const finalUploadKey = storageKeyService.finalUploadKey;
function storageUnavailable(label = 'R2') { return Object.assign(new Error(`${label} 文件存储服务尚未配置`), { statusCode: 503 }); }
async function putObject(key, sourceFile, mimeType) {
  if (!r2) throw storageUnavailable();
  if (typeof sourceFile !== 'string') {
    await r2.send(new PutObjectCommand({ Bucket: r2Bucket, Key: key, Body: sourceFile, ContentType: mimeType }));
    return key;
  }
  // The SDK cannot resend a file stream after a dropped connection, so the
  // retry reopens the file. Only the last failure reaches the archive retry.
  await uploadFileWithRetry({
    client:r2, bucket:r2Bucket, key, sourceFile, mimeType, sleep,
    onRetry:({ attempt, error }) => console.warn('[media] upload retry', { key, attempt, message:error.message }),
  });
  return key;
}
async function putR2ReferenceObject(key, sourceFile, mimeType, onRetry) {
  if (!r2Reference) throw storageUnavailable('r2-reference');
  const attempts = await uploadFileWithRetry({ client:r2Reference, bucket:r2ReferenceBucket, key, sourceFile, mimeType, sleep, onRetry });
  return { key, attempts };
}
async function deleteR2ReferenceObject(key) {
  if (!r2Reference) throw storageUnavailable('r2-reference');
  await r2Reference.send(new DeleteObjectCommand({ Bucket: r2ReferenceBucket, Key: key }));
}
async function deleteObject(key) {
  if (!r2) throw storageUnavailable();
  await r2.send(new DeleteObjectCommand({ Bucket: r2Bucket, Key: key }));
}
const r2ReferenceImageKey = storageKeyService.referenceImageKey;
function clearR2ReferenceImageCleanup(key) {
  const timer = r2ReferenceImageCleanupTimers.get(key);
  if (timer) clearTimeout(timer);
  r2ReferenceImageCleanupTimers.delete(key);
}
// Live requests get an exact-key timer. After a process restart, expiration is
// handled by the R2 lifecycle rule on r2ReferenceImagePrefix; there is no
// bucket-wide ListObjects scan in the application hot path.
function scheduleR2ReferenceImageCleanup(key, deleteAt = Date.now() + r2ReferenceImageTtlMs) {
  clearR2ReferenceImageCleanup(key);
  const timer = setTimeout(async () => {
    r2ReferenceImageCleanupTimers.delete(key);
    try { await deleteR2ReferenceObject(key); }
    catch (error) { console.error('[image-reference] R2 临时参考图清理失败', { key, message: error.message }); }
  }, Math.max(0, deleteAt - Date.now()));
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  r2ReferenceImageCleanupTimers.set(key, timer);
}
function storageStatus(error) { return error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || error?.res?.status; }
function isStorageNotFound(error) {
  const status = storageStatus(error);
  const code = String(error?.name || error?.code || '');
  return status === 404 || /NoSuchKey|NotFound|NoSuchObject/i.test(code);
}
async function headObject(key) {
  if (!r2) throw storageUnavailable();
  try {
    const result = await r2.send(new HeadObjectCommand({ Bucket: r2Bucket, Key: key }));
    return { size: Number(result.ContentLength || 0), mimeType: String(result.ContentType || '').split(';')[0].toLowerCase(), etag: String(result.ETag || '').replace(/^"|"$/g, ''), status: result.$metadata?.httpStatusCode || 200 };
  } catch (error) {
    error.status = storageStatus(error);
    throw error;
  }
}
async function readObjectPrefix(key) {
  if (!r2) throw storageUnavailable();
  const result = await r2.send(new GetObjectCommand({ Bucket: r2Bucket, Key: key, Range: 'bytes=0-63' }));
  const chunks = [];
  for await (const chunk of result.Body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).subarray(0, 64);
}
async function copyObject(sourceKey, destinationKey, mimeType) {
  if (!r2) throw storageUnavailable();
  const copySource = `/${r2Bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`;
  await r2.send(new CopyObjectCommand({ Bucket: r2Bucket, Key: destinationKey, CopySource: copySource, MetadataDirective: 'REPLACE', ContentType: mimeType }));
}
function publicR2ReferenceUrl(key) {
  return r2ReferencePublicBaseUrl ? `${r2ReferencePublicBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}` : '';
}
async function signedAssetUrl(key, expires = assetUrlExpiresSeconds, { cacheControl = '' } = {}) {
  if (!r2) throw storageUnavailable();
  return getSignedUrl(r2, new GetObjectCommand({ Bucket: r2Bucket, Key: key, ...(cacheControl ? { ResponseCacheControl: cacheControl } : {}) }), { expiresIn: expires });
}
async function signedUploadUrl(key, mimeType, expires = uploadUrlExpiresSeconds) {
  if (!r2) throw storageUnavailable();
  return getSignedUrl(r2, new PutObjectCommand({ Bucket: r2Bucket, Key: key, ContentType: mimeType }), { expiresIn: expires });
}
function uploadInitRateAllowed(userId, timestamp = Date.now()) {
  const key = String(userId);
  const current = uploadInitAttempts.get(key);
  if (!current || timestamp - current.startedAt >= 60_000) {
    uploadInitAttempts.set(key, { startedAt: timestamp, count: 1 });
    return true;
  }
  if (current.count >= uploadInitLimitPerMinute) return false;
  current.count += 1;
  return true;
}
function uploadInitRetryAfterSeconds(userId, timestamp = Date.now()) {
  const current = uploadInitAttempts.get(String(userId));
  if (!current) return 1;
  return Math.max(1, Math.ceil((current.startedAt + 60_000 - timestamp) / 1000));
}
function supportLogRateAllowed(userId, timestamp = Date.now()) {
  const key = String(userId);
  const current = supportLogAttempts.get(key);
  if (!current || timestamp - current.startedAt >= supportLogWindowMs) {
    supportLogAttempts.set(key, { startedAt: timestamp, count: 1 });
    return true;
  }
  if (current.count >= supportLogLimitPerHour) return false;
  current.count += 1;
  return true;
}
function uploadSizeLimit(mimeType) { return imageTypes.has(mimeType) ? maxReferenceImageBytes : audioTypes.has(mimeType) ? maxMusicAudioBytes : maxUploadBytes; }
function uploadKind(mimeType) { return imageTypes.has(mimeType) ? 'image' : videoTypes.has(mimeType) ? 'video' : 'audio'; }
function normalizeUploadMime(mimeType, name = '') {
  const declared = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (declared === 'image/jpg' || declared === 'image/pjpeg') return 'image/jpeg';
  if (declared === 'audio/x-m4a' || declared === 'audio/m4a') return 'audio/mp4';
  if ([...imageTypes, ...videoTypes, ...audioTypes].includes(declared)) return declared;
  const extension = path.extname(String(name || '')).toLowerCase();
  return uploadMimeByExtension[extension] || declared;
}
function magicMatches(mimeType, content) {
  const bytes = Buffer.from(content || '');
  if (mimeType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (mimeType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mimeType === 'video/webm') return bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
  if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') return bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE';
  if (mimeType === 'audio/ogg') return bytes.subarray(0, 4).toString('ascii') === 'OggS';
  if (mimeType === 'audio/mpeg' || mimeType === 'audio/mp3') return bytes.subarray(0, 3).toString('ascii') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (mimeType === 'audio/aac') return bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
  if (mimeType === 'audio/mp4') return bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  if (mimeType === 'audio/webm') return bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
  if (mimeType === 'audio/flac') return bytes.subarray(0, 4).toString('ascii') === 'fLaC';
  return false;
}
async function verifyUploadedObject(intent) {
  let meta;
  try { meta = await headObject(intent.temporaryObjectKey); } catch (error) {
    throw Object.assign(new Error('上传对象不存在或暂时不可读取'), { statusCode: 422, code: 'UPLOAD_OBJECT_MISSING', cause: error });
  }
  if (meta.size !== Number(intent.expectedSize)) throw Object.assign(new Error('文件没有完整上传，请重新上传'), { statusCode: 422, code: 'UPLOAD_SIZE_MISMATCH', actualSize: meta.size, objectEtag: meta.etag });
  if (normalizeUploadMime(meta.mimeType) !== String(intent.mimeType).toLowerCase()) throw Object.assign(new Error('上传过程中文件信息不一致，请重新上传'), { statusCode: 422, code: 'UPLOAD_MIME_MISMATCH', actualSize: meta.size, objectEtag: meta.etag });
  const prefix = await readObjectPrefix(intent.temporaryObjectKey);
  let contentMimeType;
  try { contentMimeType = detectUploadContentMime(intent, prefix); }
  catch (error) { throw Object.assign(error, { actualSize: meta.size, objectEtag: meta.etag }); }
  return { ...meta, contentMimeType };
}
const uploadKindLabels = Object.freeze({ image:'图片', video:'视频', audio:'音频' });
const uploadKindFormats = Object.freeze({ image:'PNG、JPG、WebP', video:'MP4、MOV、WebM', audio:'MP3、WAV、M4A、AAC、OGG、FLAC' });
// The file extension only decides the declared type, so a JPEG saved as
// ".png" is common. Trust the content signature instead: accept any supported
// format of the declared kind and reject only content that is not one.
function detectUploadContentMime(intent, prefix) {
  if (magicMatches(intent.mimeType, prefix)) return intent.mimeType;
  const kindTypes = { image:imageTypes, video:videoTypes, audio:audioTypes };
  const matched = [...(kindTypes[intent.kind] || [])].find(type => magicMatches(type, prefix));
  if (matched) return matched;
  const otherKind = Object.keys(kindTypes).find(kind => kind !== intent.kind && [...kindTypes[kind]].some(type => magicMatches(type, prefix)));
  const expected = uploadKindLabels[intent.kind] || '媒体';
  const message = otherKind
    ? `这个文件实际是${uploadKindLabels[otherKind]}，不是${expected}，请确认文件后重新选择`
    : `这个文件不是可识别的${expected}，可能已损坏或格式不受支持。请转存为 ${uploadKindFormats[intent.kind] || '常见格式'} 后重新上传`;
  throw Object.assign(new Error(message), { statusCode: 422, code: 'UPLOAD_MAGIC_MISMATCH' });
}
async function promoteUploadedObject(intent, mimeType = intent.mimeType) {
  if (!r2Configured) throw storageUnavailable();
  try {
    const existing = await headObject(intent.finalObjectKey);
    if (existing.size === Number(intent.expectedSize) && existing.mimeType === String(mimeType).toLowerCase()) return existing;
    throw Object.assign(new Error('正式对象已存在但内容不匹配'), { statusCode: 409, code: 'UPLOAD_FINAL_CONFLICT' });
  } catch (error) {
    if (error.code === 'UPLOAD_FINAL_CONFLICT') throw error;
    if (!isStorageNotFound(error)) throw error;
  }
  await copyObject(intent.temporaryObjectKey, intent.finalObjectKey, mimeType);
  return headObject(intent.finalObjectKey);
}
async function uploadAsset(userId, asset) {
  if (!r2Configured) throw storageUnavailable();
  const key = asset.objectKey || assetObjectKey(userId, asset.storageName);
  await putObject(key, path.join(assetFilesDir(userId), asset.storageName), asset.mimeType);
  asset.objectKey = key; asset.objectUploadedAt = now();
  await saveAsset(userId, asset);
  return key;
}
// providerLink: the Assistant works on the server and cannot ask the desktop to
// upload a generation that only exists there. For it, a provider result link
// that is still valid is copied into our own storage once; later reads and
// reference submissions use that copy. Paid reference staging never passes it.
async function ensureLocalAsset(userId, asset, targetDir = assetFilesDir(userId), { providerLink = false } = {}) {
  const permanentFile = path.join(assetFilesDir(userId), asset.storageName);
  if (await fs.access(permanentFile).then(() => true).catch(() => false)) return permanentFile;
  const providerSource = providerLink && !(r2Configured && asset.objectKey) ? generationProviderSource(userId, asset) : null;
  const directory = providerSource ? assetFilesDir(userId) : targetDir;
  const localFile = path.join(directory, asset.storageName);
  const restoreKey = `${safeId(userId)}:${asset.id}:${directory}`;
  if (assetRestores.has(restoreKey)) return assetRestores.get(restoreKey);
  const restore = (async () => {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    if (await fs.access(localFile).then(() => true).catch(() => false)) return localFile;
    if (r2Configured && asset.objectKey) {
      const url = await signedAssetUrl(asset.objectKey);
      await downloadToFile(url, localFile, 4);
      return localFile;
    }
    if (providerSource) {
      try {
        await downloadToFile(providerSource.url, localFile, 2, { headers:providerSource.headers });
        return localFile;
      } catch (error) {
        console.warn('[agent-media] 生成结果副本保存失败', { assetId:asset.id, message:error.message });
        throw assetOnlyOnDevice(asset, error);
      }
    }
    // Provider result links expire. Only our own copy is a source; without one
    // the desktop uploads its local file again.
    throw providerLink ? assetOnlyOnDevice(asset) : referenceNotReady(asset);
  })().finally(() => assetRestores.delete(restoreKey));
  assetRestores.set(restoreKey, restore);
  return restore;
}
// Image-to-video-only channels need an image even for a text request. The
// placeholder only satisfies that requirement; it is never shown to users.
async function stagePlaceholderReference(userId, task, targetDir) {
  if (!r2Reference) throw storageUnavailable('r2-reference');
  const image = placeholderReferenceImage(task.aspectRatio);
  const sourceFile = path.join(targetDir, `placeholder-${image.width}x${image.height}.png`);
  await fs.writeFile(sourceFile, image.buffer);
  const key = r2ReferenceImageKey(userId, task.id, { mimeType:image.mimeType });
  try {
    await putR2ReferenceObject(key, sourceFile, image.mimeType, ({ attempt, error }) => {
      console.warn('[image-reference] 占位参考图上传重试', { generationId:task.id, attempt, message:error.message });
    });
    const url = publicR2ReferenceUrl(key) || await getSignedUrl(r2Reference, new GetObjectCommand({ Bucket: r2ReferenceBucket, Key: key, ResponseCacheControl: 'private, no-store' }), { expiresIn: Math.ceil(r2ReferenceImageTtlMs / 1_000) });
    scheduleR2ReferenceImageCleanup(key);
    return url;
  } catch (error) {
    console.error('[image-reference] 占位参考图暂存失败', { generationId:task.id, message:error.message });
    throw new Error(`参考图片准备失败：${error.message}`, { cause:error });
  }
}
const referenceImageFitter = createReferenceImageFitter();
// Image channels with tighter reference caps than maxSentReferenceImageBytes.
const smallReferenceImages = Object.freeze({ maxImageBytes:8 * 1024 * 1024, maxTotalBytes:16 * 1024 * 1024 });
const imageReferenceByteCaps = Object.freeze({ 'yk-image':smallReferenceImages, 'diw-image':smallReferenceImages });
// Seedream behind Tuzi gives up on a reference after about 10 seconds of
// downloading, which pictures of a few MB sometimes hit (December 2026).
const lightReferenceImageBytes = 1024 * 1024;
const needsLightReferences = task => task.imageRouteAdapter === 'tuzi-image' && Boolean(seedreamModel(task.modelId));
// Pictures made here can be far larger than any upload (a 4K one is 27–40 MB).
// The upload limit does not apply to them.
// After its cloud copy expired, the same file comes back as a plain upload.
function isGeneratedImage(userId, asset) {
  return asset?.kind === 'image' && Boolean(asset.sourceGenerationId || (asset.sha256 && findAssetBySha256(userId, asset.sha256, asset.size, { generated:true })));
}
const paintsMask = task => Boolean(task.midjourneyOptions?.masked) && task.imageRouteAdapter === 'mjapi-image';
async function stageImageReference(userId, task, asset, targetDir, { maxBytes:channelMaxBytes = 0, rules = null, light = false, paint = false } = {}) {
  // A public link sent through the API goes to the provider unchanged.
  if (asset.externalUrl) return asset.externalUrl;
  if (!r2Reference) throw storageUnavailable('r2-reference');
  const maxBytes = Math.min(channelMaxBytes || Infinity, maxSentReferenceImageBytes);
  let sourceFile;
  try {
    sourceFile = await ensureLocalAsset(userId, asset, targetDir);
  } catch (error) {
    if (error.code === 'REFERENCE_NOT_READY') throw error;
    task.referencePreparationStage = 'source';
    console.error('[image-reference] 参考图读取失败', { generationId:task.id, assetId:asset.id, message:error.message });
    throw new Error(`参考图片准备失败：${error.message}`, { cause:error });
  }
  let mimeType = asset.mimeType;
  try {
    task.referencePreparationStage = 'fit';
    if (paint) {
      const painted = await paintCutOut(await fs.readFile(sourceFile));
      sourceFile = path.join(targetDir, `${asset.id}-painted.png`);
      await fs.writeFile(sourceFile, painted.buffer, { mode:0o600 });
      task.maskPaint = painted.color;
    }
    if (rules) ({ file:sourceFile, mimeType } = await referenceImageFitter.fitToRules(sourceFile, mimeType, rules, targetDir));
    if (light) {
      // Only makes the download quicker, so a picture that cannot be made smaller is sent as it is.
      const lightened = await referenceImageFitter.lighten(sourceFile, lightReferenceImageBytes, targetDir, { slowDownloads:slowReferenceDownloads(task) })
        .catch(error => { console.warn('[image-reference] 参考图未能压缩，按原图发送', { generationId:task.id, assetId:asset.id, message:error.message }); return null; });
      if (lightened?.resized) {
        console.info('[image-reference] 参考图已压缩以加快下载', { generationId:task.id, assetId:asset.id, from:asset.size, size:lightened.size });
        ({ file:sourceFile, mimeType } = lightened);
      }
    }
    const fitted = await referenceImageFitter.fitToBytes(sourceFile, maxBytes, targetDir);
    if (fitted.resized) {
      console.info('[image-reference] 参考图已按渠道限制压缩', { generationId:task.id, assetId:asset.id, maxBytes, size:fitted.size });
      sourceFile = fitted.file;
      mimeType = fitted.mimeType;
    }
  } catch (error) {
    console.error('[image-reference] 参考图压缩失败', { generationId:task.id, assetId:asset.id, maxBytes, message:error.message });
    throw new Error(`参考图片准备失败：${error.message}`, { cause:error });
  }
  const key = r2ReferenceImageKey(userId, task.id, { ...asset, mimeType });
  let uploaded = false;
  try {
    task.referencePreparationStage = 'upload';
    const upload = await putR2ReferenceObject(key, sourceFile, mimeType, ({ attempt, error }) => {
      console.warn('[image-reference] 临时参考图上传重试', { generationId:task.id, assetId:asset.id, attempt, message:error.message });
    });
    task.referenceUploadAttempts = upload.attempts;
    uploaded = true;
    task.referencePreparationStage = 'url';
    const publicUrl = publicR2ReferenceUrl(key);
    const url = publicUrl || await getSignedUrl(r2Reference, new GetObjectCommand({ Bucket: r2ReferenceBucket, Key: key, ResponseCacheControl: 'private, no-store' }), { expiresIn: Math.ceil(r2ReferenceImageTtlMs / 1_000) });
    scheduleR2ReferenceImageCleanup(key);
    task.referencePreparationStage = 'ready';
    return url;
  } catch (error) {
    if (uploaded) await deleteR2ReferenceObject(key).catch(cleanupError => console.error('[image-reference] R2 临时参考图回滚失败', { key, message: cleanupError.message }));
    if (error.referenceUploadAttempts) task.referenceUploadAttempts = error.referenceUploadAttempts;
    console.error('[image-reference] 参考图暂存失败', { generationId:task.id, assetId:asset.id, phase:task.referencePreparationStage, attempts:task.referenceUploadAttempts || 0, message:error.message });
    throw new Error(`参考图片准备失败：${error.message}`, { cause:error });
  }
}
async function resolveImageRefs(userId, ids, task = {}) {
  const styleCount = Number(task.midjourneyOptions?.styleReferenceCount) || 0;
  const referenceIds = ids.slice(0, (task.referenceLimits?.image || 7) + styleCount);
  const scope = task.referenceScope || { deviceId:task.originDeviceId, workspaceId:task.originWorkspaceId };
  if (!referenceIds.length) return [];
  // Image providers may fetch the reference after submission. Always stage a
  // short-lived copy in the dedicated reference bucket.
  const caps = imageReferenceByteCaps[task.imageRouteAdapter];
  const maxBytes = caps ? referenceImageByteBudget({ count:new Set(referenceIds).size, ...caps }) : 0;
  return withMediaTempDir(`image-reference-${task.id}`, async jobDir => {
    const refs = [];
    const staged = new Map();
    for (const [index, id] of referenceIds.entries()) {
      const asset = findAsset(userId, id, scope);
      if (!asset || asset.kind !== 'image') {
        // Style images are counted from the end, so none of them may go missing.
        if (index >= referenceIds.length - styleCount) throw new Error('参考图片准备失败：风格参考图已不存在');
        if (task.midjourneyOptions?.edit) throw new Error('参考图片准备失败：角色图已不存在');
        continue;
      }
      if (!staged.has(id)) staged.set(id, await stageImageReference(userId, task, asset, jobDir, { maxBytes, light:needsLightReferences(task), paint:paintsMask(task) }));
      refs.push(staged.get(id));
    }
    return refs;
  });
}
async function resolveRefs(userId, ids, task = {}) {
  const mixed = task.routeId || task.videoModelId === VIDEO_MODEL_IDS.WAN_3 || task.videoModelId === VIDEO_MODEL_IDS.WAN_3_VALUE || task.videoModelId === VIDEO_MODEL_IDS.HAPPYWAN || task.videoModelId === VIDEO_MODEL_IDS.HAPPYWAN_VALUE || task.videoModelId === VIDEO_MODEL_IDS.KLING_4 || task.videoModelId === VIDEO_MODEL_IDS.KLING_45 || task.videoModelId === VIDEO_MODEL_IDS.KLING_45_VALUE || task.videoModelId === VIDEO_MODEL_IDS.MUSE_2 || task.videoModelId === VIDEO_MODEL_IDS.MUSE_2_VALUE || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_26 || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_26_VALUE || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_26_FLASH || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_26_FLASH_VALUE || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2_MINI || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2_MINI_VALUE || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2 || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_25 || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_25_SLOW || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_25_FLASH || task.videoModelId === VIDEO_MODEL_IDS.MAGI_2 || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_25_FLASH_VALUE || task.videoModelId === VIDEO_MODEL_IDS.MAGI_2_VALUE || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2_FAST || task.videoModelId === VIDEO_MODEL_IDS.SEEDANCE_2_FAST_VALUE || task.provider === 'autodl';
  const scope = { deviceId:task.originDeviceId, workspaceId:task.originWorkspaceId };
  const refs = mixed ? { images: [], videos: [], audios: [] } : [];
  // Image references use the dedicated reference bucket; video and audio
  // references use longer-lived signed URLs from the private media bucket.
  return withMediaTempDir(`video-reference-${task.id}`, async jobDir => {
    const staged = new Map();
    for (const id of ids.slice(0, task.referenceLimits?.total || 15)) {
      const asset = findAsset(userId, id, scope);
      if (!asset || !['image', 'video', 'audio'].includes(asset.kind)) continue;
      if (!mixed && asset.kind !== 'image') continue;
      if (!staged.has(id)) {
        let url;
        if (asset.kind === 'image') {
          url = await stageImageReference(userId, task, asset, jobDir, { rules:kling45Channel(task.routeAdapter, task.model)?.referenceImage });
        } else if (asset.externalUrl) {
          url = asset.externalUrl;
        } else {
          const key = asset.objectKey || await uploadAsset(userId, asset);
          url = await signedAssetUrl(key, modelInputUrlExpiresSeconds);
        }
        staged.set(id, url);
      }
      const url = staged.get(id);
      if (mixed) refs[`${asset.kind}s`].push(url);
      else refs.push(url);
    }
    if (task.routeId && task.routeTextPlaceholderImage && !refs.images.length) {
      refs.images.push(await stagePlaceholderReference(userId, task, jobDir));
    }
    return refs;
  });
}
async function validateReferenceAssets(userId, value, limits = null, { requireReadable = true, scope = {}, maxMediaBytes = maxUploadBytes } = {}) {
  if (value !== undefined && !Array.isArray(value)) throw Object.assign(new Error('参考素材 referenceAssetIds 必须使用数组格式'), { statusCode: 400 });
  const ids = (value || []).map(safeId).filter(Boolean);
  const referenceLimits = limits || { image: 7, video: 0, audio: 0, total: 7 };
  if (ids.length > referenceLimits.total) throw Object.assign(new Error(`参考素材最多支持 ${referenceLimits.total} 个（图片 ${referenceLimits.image} / 视频 ${referenceLimits.video} / 音频 ${referenceLimits.audio}）`), { statusCode: 400 });
  const counts = { image: 0, video: 0, audio: 0 };
  const assets = new Map();
  const readable = new Set();
  for (const id of ids) {
    const asset = assets.get(id) || findAsset(userId, id, scope);
    if (!asset || !Object.hasOwn(counts, asset.kind)) throw Object.assign(new Error('参考素材不存在或类型不受当前模型支持'), { statusCode: 400 });
    assets.set(id, asset);
    counts[asset.kind]++;
    if (counts[asset.kind] > Number(referenceLimits[asset.kind] || 0)) throw Object.assign(new Error(`参考${asset.kind === 'image' ? '图片' : asset.kind === 'video' ? '视频' : '音频'}最多支持 ${referenceLimits[asset.kind]} 个`), { statusCode: 400 });
    if (asset.kind === 'image' && Number(asset.size) > maxReferenceImageBytes && !isGeneratedImage(userId, asset)) throw Object.assign(new Error(`参考图“${asset.name}”超过 20 MB`), { statusCode: 400 });
    if (asset.kind !== 'image' && Number(asset.size) > maxMediaBytes) throw Object.assign(new Error(`参考素材“${asset.name}”超过 ${maxMediaBytes / 1024 / 1024} MB`), { statusCode: 400 });
    if (requireReadable && !readable.has(id)) {
      if (!await referenceAssetHasReadableSource(userId, asset)) throw referenceNotReady(asset);
      readable.add(id);
    }
  }
  return ids;
}
// Reference videos are billed by their real length, read from our own copy of
// the file, never from what the client says. A file's length does not change,
// so one reading per stored file is enough.
const referenceVideoDurationCache = new Map();
async function referenceVideoDurationSeconds(userId, asset) {
  // Links are never kept for models billed by reference length (the API downloads those).
  if (asset.externalUrl) throw Object.assign(new Error(`无法读取参考视频“${asset.name || '未命名文件'}”的时长，请上传视频文件后重试`), { statusCode:400 });
  const cacheKey = `${asset.id}:${asset.storageName || ''}:${asset.objectKey || ''}:${asset.size || ''}`;
  if (referenceVideoDurationCache.has(cacheKey)) return referenceVideoDurationCache.get(cacheKey);
  const permanentFile = asset.storageName ? path.join(assetFilesDir(userId), asset.storageName) : '';
  const local = permanentFile && await fs.access(permanentFile).then(() => true).catch(() => false);
  if (!local && !(asset.objectKey && r2Configured)) throw referenceNotReady(asset);
  const source = local ? permanentFile : await signedAssetUrl(asset.objectKey, 600);
  let seconds = null;
  try { seconds = (await probeVideo(source)).durationSeconds; } catch (error) { console.warn('[reference-video] 时长读取失败', { assetId:asset.id, message:error.message }); }
  if (!Number.isFinite(seconds) || seconds <= 0) throw Object.assign(new Error(`无法读取参考视频“${asset.name || '未命名文件'}”的时长，请换一个视频后重试`), { statusCode:400 });
  if (referenceVideoDurationCache.size > 2000) referenceVideoDurationCache.delete(referenceVideoDurationCache.keys().next().value);
  referenceVideoDurationCache.set(cacheKey, seconds);
  return seconds;
}
async function billedReferenceVideoSeconds(userId, modelId, ids, scope = {}) {
  if (!billsReferenceVideoSeconds(modelId)) return 0;
  let total = 0;
  for (const id of new Set(ids || [])) {
    const asset = findAsset(userId, id, scope);
    if (asset?.kind === 'video') total += await referenceVideoDurationSeconds(userId, asset);
  }
  // Round the combined length up to whole seconds, ignoring float noise.
  return total > 0 ? Math.ceil(Math.round(total * 1000) / 1000) : 0;
}
// Reference images we must copy to the reference bucket (links are used as they are).
function stagedReferenceImageCount(userId, ids, scope = {}) {
  return (ids || []).filter(id => { const asset = findAsset(userId, id, scope); return asset?.kind === 'image' && !asset.externalUrl; }).length;
}
function referenceAssetCounts(userId, ids, scope = {}) {
  const counts = { image: 0, video: 0, audio: 0 };
  for (const id of ids || []) {
    const asset = findAsset(userId, id, scope);
    if (asset && Object.hasOwn(counts, asset.kind)) counts[asset.kind]++;
  }
  return counts;
}
function normalizeQuoteReferenceCounts(value) {
  const counts = { image: 0, video: 0, audio: 0 };
  if (value === undefined || value === null) return counts;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('参考素材数量格式无效'), { statusCode:400 });
  for (const kind of Object.keys(counts)) {
    const count = value[kind] === undefined ? 0 : Number(value[kind]);
    if (!Number.isSafeInteger(count) || count < 0 || count > 100) throw Object.assign(new Error('参考素材数量无效'), { statusCode:400 });
    counts[kind] = count;
  }
  if (Object.values(counts).reduce((sum, count) => sum + count, 0) > 100) throw Object.assign(new Error('参考素材数量过多'), { statusCode:400 });
  return counts;
}
function assertReferenceCountsWithinLimits(counts, limits) {
  if (!limits) return;
  const normalized = counts || {};
  const total = ['image', 'video', 'audio'].reduce((sum, kind) => sum + Number(normalized[kind] || 0), 0);
  if (total > Number(limits.total || 0)) throw Object.assign(new Error(`参考素材最多支持 ${limits.total} 个`), { statusCode: 400 });
  for (const kind of ['image', 'video', 'audio']) {
    if (Number(normalized[kind] || 0) > Number(limits[kind] || 0)) {
      const label = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频';
      throw Object.assign(new Error(`参考${label}最多支持 ${limits[kind] || 0} 个`), { statusCode: 400 });
    }
  }
}
async function referenceAssetHasReadableSource(userId, asset) {
  if (asset?.externalUrl) return true;
  if (!asset?.storageName) return false;
  const permanentFile = path.join(assetFilesDir(userId), asset.storageName);
  if (await fs.access(permanentFile).then(() => true).catch(() => false)) return true;
  return Boolean(asset.objectKey && r2Configured);
}
function referenceNotReady(asset) {
  return Object.assign(new Error(`参考素材“${asset?.name || '未命名文件'}”需要重新上传，请重新选择后再试`), { statusCode:409, code:'REFERENCE_NOT_READY' });
}
function assetOnlyOnDevice(asset, cause) {
  return Object.assign(new Error(`“${asset?.name || '未命名文件'}”只保存在你的电脑上，现在无法读取。请把这个文件重新添加到对话中再试，不需要重新生成`), { statusCode:409, code:'ASSET_ONLY_ON_DEVICE', ...(cause ? { cause } : {}) });
}
function generationProviderSource(userId, asset) {
  if (!asset?.sourceGenerationId || !asset.sourceUrl || asset.remoteExpiredAt) return null;
  let url;
  try { url = new URL(asset.sourceUrl); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const task = findGeneration(userId, asset.sourceGenerationId);
  return { url:url.toString(), headers:generationSourceHeaders(task, url.toString()) };
}
function ensureAgentMediaFile(userId, asset, targetDir) {
  return ensureLocalAsset(userId, asset, targetDir, { providerLink:true });
}
// Reference checks on submission accept only our own copy. Give the Assistant's
// generated references one before it submits, so it can chain its own results.
async function prepareAgentReferences(userId, scope, ids) {
  for (const id of Array.isArray(ids) ? ids.map(safeId).filter(Boolean) : []) {
    const asset = findAsset(userId, id, scope);
    if (!asset?.storageName || await referenceAssetHasReadableSource(userId, asset)) continue;
    await ensureAgentMediaFile(userId, asset);
  }
}
function generationSourceHeaders(task, resultUrl) {
  const routeContent = task?.routeId && /\/v1\/videos\/[^/]+\/content(?:$|\?)/.test(String(resultUrl || ''))
    && new URL(resultUrl).origin === new URL(task.routeBaseUrl).origin;
  if (routeContent) return { Authorization: `Bearer ${routeCredential(task.routeCredentialId)}` };
  const contentUrl = task?.provider === 'oai' ? `${oaiBase}/videos/${encodeURIComponent(task.providerTaskId)}/content` : '';
  if (contentUrl && resultUrl === contentUrl) return { Authorization: `Bearer ${oaiProvider.keyForTask(task)}` };
  return {};
}
function generationAssetExtension(task) { return task?.type === 'audio' ? '.wav' : task?.type === 'image' ? '.png' : '.mp4'; }
function generationAssetName(task, extension = generationAssetExtension(task)) {
  const kind = isImage4kTask(task) ? '4K 图片' : task?.type === 'image' ? '生成图片' : task?.modelId === VIDEO_UPSCALE_MODEL_ID ? `高清视频 ${task.quality || ''}`.trim() : '生成视频';
  return `${kind} ${new Date(task?.createdAt || Date.now()).toLocaleString('zh-CN')}${extension}`;
}
async function servePendingGenerationSource(res, asset) {
  if (!asset?.sourceUrl || asset.objectKey) return false;
  const sourceUrl = new URL(asset.sourceUrl);
  if (!['http:', 'https:'].includes(sourceUrl.protocol)) return false;
  if (!asset.sourceRequiresAuth) {
    res.writeHead(302, { Location: sourceUrl.toString(), 'Cache-Control': 'private, no-store' });
    res.end();
    return true;
  }
  const task = asset.sourceGenerationId ? findGeneration(asset.ownerId, asset.sourceGenerationId) : null;
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', cancel);
  try {
    const response = await fetch(sourceUrl, { headers:generationSourceHeaders(task, sourceUrl.toString()), signal:AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]) });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      sendJson(res, 502, { error:`成品下载暂时失败（${response.status}）` });
      return true;
    }
    const contentType = response.headers.get('content-type')?.split(';')[0] || asset.mimeType || 'application/octet-stream';
    const contentLength = response.headers.get('content-length');
    const headers = { 'Content-Type':contentType, 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' };
    if (contentLength) headers['Content-Length'] = contentLength;
    res.writeHead(200, headers);
    await pipeline(Readable.fromWeb(response.body), res, { signal:controller.signal });
  } catch (error) {
    if (!res.destroyed && !res.headersSent) sendJson(res, 502, { error:'成品下载中断，请重试' });
    else if (!res.destroyed) res.destroy();
    if (!controller.signal.aborted) console.warn('[delivery] 上游传输中断', { assetId:asset.id, message:error.message });
  } finally { res.off('close', cancel); }
  return true;
}
function progressPersistenceHooks(userId, task) {
  return {
    onProgress: async ({ progress }) => {
      const pollRecovered = clearPollFailureState(task);
      if (task.progress === progress && !pollRecovered) return;
      task.progress = progress;
      await saveGeneration(userId, task);
    },
    onProgressAbsent: async () => {
      if (!Object.prototype.hasOwnProperty.call(task, 'progress')) return;
      delete task.progress;
      await saveGeneration(userId, task);
    },
  };
}
function clearPollFailureState(task) {
  const changed = Boolean(task.lastPollError || task.lastPollErrorAt || task.pollFailureCount);
  if (!changed) return false;
  task.lastPollError = '';
  task.lastPollErrorAt = null;
  task.pollFailureCount = 0;
  return true;
}
function imagePersistenceHooks(userId, task) {
  return {
    ...progressPersistenceHooks(userId, task),
    // A cancelled job throws here; one interrupted by a shutdown goes back to the queue.
    canResubmit: () => { assertGenerationJobLease(task); return !serverDraining; },
    onSubmitted: async ({ provider, taskId }) => {
      clearProviderTaskIdTimeout(task.id);
      task.provider = provider;
      task.providerTaskId = taskId;
      task.submittedAt ||= now();
      task.submissionUncertain = false;
      task.error = '';
      task.lastPollError = '';
      task.lastPollErrorAt = null;
      task.pollFailureCount = 0;
      await saveGenerationWithRetry(userId, task, `${provider}-image-submitted`);
    },
    onPollError: async ({ consecutiveErrors, detail }) => {
      task.status = 'running';
      task.lastPollError = detail;
      task.lastPollErrorAt = now();
      task.pollFailureCount = consecutiveErrors;
      await saveGeneration(userId, task);
    },
    onPollRecovered: async () => {
      if (!clearPollFailureState(task)) return;
      await saveGeneration(userId, task);
    },
  };
}
function duomiVideoPersistenceHooks(userId, task) {
  return { ...progressPersistenceHooks(userId, task), ...imagePersistenceHooks(userId, task) };
}
function oaiPersistenceHooks(userId, task) {
  return {
    ...progressPersistenceHooks(userId, task),
    onSubmitted: async ({ provider, taskId }) => {
      clearProviderTaskIdTimeout(task.id);
      task.provider = provider;
      task.providerTaskId = taskId;
      task.submittedAt ||= now();
      task.submissionUncertain = false;
      task.error = '';
      task.lastPollError = '';
      task.lastPollErrorAt = null;
      task.pollFailureCount = 0;
      await saveGenerationWithRetry(userId, task, 'oai-submitted');
    },
    onPollError: async ({ consecutiveErrors, detail }) => {
      task.status = 'running';
      task.lastPollError = detail;
      task.lastPollErrorAt = now();
      task.pollFailureCount = consecutiveErrors;
      await saveGeneration(userId, task);
    },
    onPollRecovered: async () => {
      if (!clearPollFailureState(task)) return;
      await saveGeneration(userId, task);
    },
  };
}
function ttapiPersistenceHooks(userId, task) {
  return {
    ...progressPersistenceHooks(userId, task),
    onSubmitted: async ({ provider, taskId }) => {
      clearProviderTaskIdTimeout(task.id);
      task.provider = provider;
      task.providerTaskId = taskId;
      task.submittedAt ||= now();
      task.submissionUncertain = false;
      task.error = '';
      task.lastPollError = '';
      task.lastPollErrorAt = null;
      task.pollFailureCount = 0;
      await saveGenerationWithRetry(userId, task, 'ttapi-submitted');
    },
    onPollError: async ({ consecutiveErrors, detail }) => {
      task.status = 'running';
      task.lastPollError = detail;
      task.lastPollErrorAt = now();
      task.pollFailureCount = consecutiveErrors;
      await saveGeneration(userId, task);
    },
    onPollRecovered: async () => {
      if (!clearPollFailureState(task)) return;
      await saveGeneration(userId, task);
    },
  };
}
function cntcnPersistenceHooks(userId, task) {
  return {
    ...progressPersistenceHooks(userId, task),
    onSubmitted: async ({ provider, taskId }) => {
      clearProviderTaskIdTimeout(task.id);
      task.provider = provider;
      task.providerTaskId = taskId;
      task.submittedAt ||= now();
      task.submissionUncertain = false;
      task.error = '';
      task.lastPollError = '';
      task.lastPollErrorAt = null;
      task.pollFailureCount = 0;
      await saveGenerationWithRetry(userId, task, 'cntcn-submitted');
    },
    onPollError: async ({ consecutiveErrors, detail }) => {
      task.status = 'running';
      task.lastPollError = detail;
      task.lastPollErrorAt = now();
      task.pollFailureCount = consecutiveErrors;
      await saveGeneration(userId, task);
    },
    onPollRecovered: async () => {
      if (!clearPollFailureState(task)) return;
      await saveGeneration(userId, task);
    },
  };
}
function routedPersistenceHooks(userId, task) { return cntcnPersistenceHooks(userId, task); }
function autodlPersistenceHooks(userId, task) {
  return {
    ...progressPersistenceHooks(userId, task),
    onSubmitted: async ({ provider, taskId }) => {
      clearProviderTaskIdTimeout(task.id);
      task.provider = provider;
      task.providerTaskId = taskId;
      task.submittedAt ||= now();
      task.submissionUncertain = false;
      task.error = '';
      task.lastPollError = '';
      task.lastPollErrorAt = null;
      task.pollFailureCount = 0;
      await saveGenerationWithRetry(userId, task, 'autodl-submitted');
    },
    onPollError: async ({ consecutiveErrors, detail }) => {
      task.status = 'running';
      task.lastPollError = detail;
      task.lastPollErrorAt = now();
      task.pollFailureCount = consecutiveErrors;
      await saveGeneration(userId, task);
    },
    onPollRecovered: async () => {
      if (!clearPollFailureState(task)) return;
      await saveGeneration(userId, task);
    },
  };
}
function requestGenerationArchive(userId, asset) {
  if (asset.objectKey) return { status:'ready' };
  if (asset.localReadyAt || asset.deliveryStatus === 'local_ready') return { status:'local_ready' };
  if (asset.remoteExpiredAt) return { error:'这个文件已过云端保存期限' };
  const task = asset.sourceGenerationId ? findGeneration(userId, asset.sourceGenerationId, { deviceId:asset.originDeviceId, workspaceId:asset.originWorkspaceId }) : null;
  if (!task || task.assetId !== asset.id || task.status !== 'completed' || !asset.sourceUrl) return { error:'没有可恢复的生成结果' };
  if (task.localReadyAt) return { status:'local_ready' };
  tx(() => {
    task.sourceUrl ||= asset.sourceUrl;
    task.archivePending = true;
    task.localReadyAt = '';
    task.localDeliveryDeadlineAt = '';
    asset.localReadyAt = '';
    asset.deliveryStatus = 'awaiting_local';
    asset.remoteStatus = 'pending';
    saveAssetRecord(userId, { ...asset, updatedAt:now() });
    saveGenerationRecord(userId, { ...task, updatedAt:now() });
    enqueueGenerationJob({ userId, generationId:task.id, kind:'archive', nextRunAt:Date.now() });
  });
  drainGenerationJobs();
  return { status:'pending' };
}

function scheduleGenerationArchive(userId, task) {
  if (generationRetryTimers.has(task.id)) return;
  const deadline = Date.parse(task.localDeliveryDeadlineAt || '');
  const remaining = Number.isFinite(deadline) ? deadline - Date.now() : NaN;
  const delay = Number.isFinite(remaining) && remaining > 0 ? remaining : archiveRescheduleMs;
  const timer = setTimeout(() => {
    generationRetryTimers.delete(task.id);
    const current = findGeneration(userId, task.id);
    if (current?.archivePending && current.sourceUrl && !current.localReadyAt) {
      enqueueGenerationJob({ userId, generationId:current.id, kind:'archive', nextRunAt:Date.now() });
      drainGenerationJobs();
    }
  }, delay);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  generationRetryTimers.set(task.id, timer);
}
function isMidjourneyGridTask(task) {
  return Boolean(midjourneyModel(task?.modelId))
    && Array.isArray(task.midjourneyOutputIds)
    && task.midjourneyOutputIds.length > 1;
}
function isMidjourneyGridChild(task) {
  return isMidjourneyGridTask(task) && Number(task.midjourneyOutputIndex) > 0;
}
function findMidjourneyGridTasks(userId, task) {
  if (!isMidjourneyGridTask(task)) return [task];
  return task.midjourneyOutputIds
    .map(id => id === task.id ? task : findGeneration(userId, id))
    .filter(Boolean)
    .sort((left, right) => Number(left.midjourneyOutputIndex || 0) - Number(right.midjourneyOutputIndex || 0));
}
async function markMidjourneyGridOutputsRunning(userId, task) {
  if (!isMidjourneyGridTask(task) || isMidjourneyGridChild(task)) return;
  for (const outputTask of findMidjourneyGridTasks(userId, task)) {
    if (outputTask.id === task.id || outputTask.status !== 'queued') continue;
    outputTask.status = 'running';
    outputTask.finishedAt = null;
    outputTask.error = '';
    await saveGenerationWithRetry(userId, outputTask, 'midjourney-output-running');
  }
}
async function archiveGenerationWithRetry(userId, task) {
  let current = findGeneration(userId, task.id) || task;
  if (!current.archivePending || current.localReadyAt) { Object.assign(task, current); return true; }
  let validSource = false;
  try { validSource = typeof current.sourceUrl === 'string' && ['http:', 'https:'].includes(new URL(current.sourceUrl).protocol); } catch {}
  if (!validSource) {
    if (isMidjourneyGridTask(current)) {
      await failGeneration(userId, current, new Error('生成结果链接缺失或无效，无法拆分 Midjourney 图片'));
      current = findGeneration(userId, task.id) || current;
      current.archivePending = false;
      current.finishedAt = now();
      await saveGenerationWithRetry(userId, current, 'archive-invalid-source');
      Object.assign(task, current);
      return true;
    }
    current.archivePending = false;
    current.lastArchiveError = '生成结果链接缺失或无效，归档已停止，请联系支持';
    current.lastArchiveErrorAt = now();
    current.archiveErrorCode = 'INVALID_SOURCE_URL';
    await saveGenerationWithRetry(userId, current, 'archive-invalid-source');
    Object.assign(task, current);
    return true;
  }
  try {
    if (isMidjourneyGridTask(current)) {
      const outputTasks = findMidjourneyGridTasks(userId, current);
      await archiveMidjourneyGridResult(userId, outputTasks, current.sourceUrl);
      for (const outputTask of outputTasks) {
        const asset = findAsset(userId, outputTask.assetId || `generation-${outputTask.id}`);
        if (!asset?.objectKey) throw new Error('Midjourney 切图未完成云端保存');
        outputTask.assetId = asset.id;
        if (current.styleReferenceSkipped !== undefined) outputTask.styleReferenceSkipped = current.styleReferenceSkipped;
        // Later variations and 4K upscales need the original job and the picture's place in it.
        if (current.midjourneyJob) outputTask.midjourneySource = { ...current.midjourneyJob, index:Number(outputTask.midjourneyOutputIndex) || 0 };
        if (current.midjourney4kJob) outputTask.midjourney4kSource = { ...current.midjourney4kJob, index:Number(outputTask.midjourneyOutputIndex) || 0 };
        outputTask.archiveFailureCount = 0;
        outputTask.archivePending = false;
        outputTask.localDeliveryDeadlineAt = '';
        outputTask.lastArchiveError = '';
        outputTask.lastArchiveErrorAt = null;
        outputTask.status = 'completed';
        outputTask.error = '';
        outputTask.finishedAt ||= now();
        await saveGenerationWithRetry(userId, outputTask, outputTask.id === current.id ? 'archive-completed' : 'midjourney-output-completed');
      }
    } else {
      await archiveGenerationResult(userId, current, current.sourceUrl);
    }
    current = findGeneration(userId, task.id) || current;
    if (!isMidjourneyGridTask(current)) {
      current.archiveFailureCount = 0;
      current.archivePending = false;
      current.localDeliveryDeadlineAt = '';
      current.lastArchiveError = '';
      current.lastArchiveErrorAt = null;
      current.status = 'completed';
      current.error = '';
      current.finishedAt ||= now();
      await saveGenerationWithRetry(userId, current, 'archive-completed');
    }
    Object.assign(task, current);
    return true;
  } catch (error) {
    current = findGeneration(userId, task.id) || current;
    if (current.localReadyAt || !current.archivePending) { Object.assign(task, current); return true; }
    const failures = (Number(current.archiveFailureCount) || 0) + 1;
    generationLifecycle.markArchivePending(current);
    if (isMidjourneyGridTask(current)) {
      current.status = 'running';
      current.finishedAt = null;
    }
    current.archiveFailureCount = failures;
    current.lastArchiveError = error.message;
    current.lastArchiveErrorAt = now();
    await saveGeneration(userId, current);
    Object.assign(task, current);
    console.error('[generation] archive retry scheduled', { generationId: task.id, failures, message: error.message });
    return false;
  }
}
async function completeGenerationResult(userId, task, result) {
  assertGenerationJobLease(task);
  trackModelRouteSuccess(task);
  if (task.imageRouteId && !task.midjourneyAction) imageRouteHealth.succeeded(task.imageRouteId);
  if (task.provider === 'tuzi' && midjourneyModel(task.modelId) && tuziMidjourneyStall.completed(task.modelId)) console.info('[image-routes] Tuzi draws Midjourney again', { generationId:task.id });
  task.provider = result.provider || task.provider;
  task.providerTaskId = result.taskId || task.providerTaskId;
  task.sourceUrl = result.url;
  task.sourceRequiresAuth = Boolean(result.requiresAuth);
  // A transient poll failure is diagnostic state, not part of the terminal
  // result. Clear it here as a defensive boundary so a completed task cannot
  // carry a stale retry indicator into a later client refresh.
  clearPollFailureState(task);
  if (isMidjourneyGridTask(task)) {
    const urls = Array.isArray(result.urls) ? result.urls : [], expected = task.midjourneyOutputIds.length;
    // Drafts come as single pictures only; there is no grid to cut them from.
    if (task.midjourneyOptions?.draft && urls.length < expected) throw Object.assign(new Error('图片任务返回的图片不完整'), { provider:task.provider, providerTaskId:task.providerTaskId, upstreamTerminal:true });
    task.midjourneyImageUrls = urls.length >= expected ? urls.slice(0, expected) : [];
    if (supportsActions(task, result)) task.midjourneyJob = image4kJob(task);
    if (supports4k(task, result)) task.midjourney4kJob = image4kJob(task);
    task.archivePending = true;
    task.localReadyAt = '';
    task.localDeliveryDeadlineAt = now();
    task.status = 'running';
    task.finishedAt = null;
    task.error = '';
    await saveGenerationWithRetry(userId, task, 'provider-result');
    task.creditStatus = 'charged';
    await saveGenerationWithRetry(userId, task, 'local-delivery-ready');
    scheduleGenerationArchive(userId, task);
    return true;
  }
  const asset = await prepareGenerationAsset(userId, task, result);
  task.assetId = asset.id;
  task.archivePending = true;
  task.localReadyAt = '';
  task.localDeliveryDeadlineAt = new Date(Date.now() + desktopDirectDeliveryGraceMs).toISOString();
  task.status = 'completed';
  task.error = '';
  await saveGenerationWithRetry(userId, task, 'provider-result');
  task.creditStatus = 'charged';
  await saveGenerationWithRetry(userId, task, 'local-delivery-ready');
  scheduleGenerationArchive(userId, task);
  return true;
}
const generationFailureNotifications = new Set();
function dispatchGenerationFailureNotification(userId, task, error) {
  if (!task?.id || generationFailureNotifications.has(task.id)) return;
  if (generationFailureNotifications.size >= 10_000) generationFailureNotifications.delete(generationFailureNotifications.values().next().value);
  generationFailureNotifications.add(task.id);
  let user = null;
  try { user = findUserById(userId); }
  catch (lookupError) {
    console.error('[feishu] 生成失败卡片读取用户名失败', { generationId:task.id, message:lookupError.message });
  }
  void notifyGenerationFailure({ task, user, error, createdAt:now() }).catch(notificationError => {
    console.error('[feishu] 生成失败卡片发送失败', {
      generationId: task.id,
      message: notificationError.message,
    });
  });
}
const recordedRouteFailures = new Set();
function trackModelRouteFailure(task, error) {
  if (!task?.routeId) return;
  // A job counts at most once per channel model: its retry on the same
  // channel is not new evidence, so one job alone can never pause a channel.
  if ((task.generationAttempts || []).some(attempt => attempt.routeId === task.routeId)) return;
  const key = `${task.id}:${task.routeId}`;
  if (recordedRouteFailures.has(key)) return;
  if (recordedRouteFailures.size >= 10_000) recordedRouteFailures.delete(recordedRouteFailures.values().next().value);
  recordedRouteFailures.add(key);
  try {
    const outcome = recordModelRouteFailure({ routeId:task.routeId, error, generationId:task.id, attemptStartedAt:task.attemptStartedAt });
    if (outcome.autoDisabled) console.warn('[model-routes] route auto-disabled', { routeId:task.routeId, generationId:task.id, failures:outcome.failures, code:outcome.code });
  } catch (healthError) {
    console.error('[model-routes] route failure tracking failed', { routeId:task.routeId, generationId:task.id, message:healthError.message });
  }
}
function trackModelRouteSuccess(task) {
  if (!task?.routeId) return;
  try { recordModelRouteSuccess(task.routeId, { generationId:task.id }); }
  catch (healthError) { console.error('[model-routes] route success tracking failed', { routeId:task.routeId, generationId:task.id, message:healthError.message }); }
}
// Like video channels: one job counts at most once per channel. A failed
// variation says nothing about drawing, so it never pauses the channel. An edit
// only pauses the channel that has another one behind it.
function trackImageRouteFailure(task, error) {
  if (task?.type !== 'image' || !task.imageRouteId || task.midjourneyAction || (task.midjourneyOptions?.edit && task.imageRouteId === LAST_EDIT_ROUTE_ID) || !imageRouteModel(task.modelId)?.failover) return;
  if ((task.generationAttempts || []).some(attempt => attempt.imageRouteId === task.imageRouteId)) return;
  if (imageChannelFailure(error) === 'fault' && imageRouteHealth.failed(task.imageRouteId)) console.warn('[image-routes] route paused', { routeId:task.imageRouteId, generationId:task.id });
}
async function failGeneration(userId, task, error) {
  assertGenerationJobLease(task);
  // Update channel health first; the job then retries its channel once and
  // moves on to the next one while it is still inside its retry window.
  trackModelRouteFailure(task, error);
  // A locked account is skipped as a whole, so it does not count against its channel.
  if (task.provider !== 'mjapi' || !ownMidjourneyAccount.refused(error)) trackImageRouteFailure(task, error);
  const at = now();
  if (task.provider === 'tuzi' && midjourneyModel(task.modelId) && task.providerTaskId && error.pollTimedOut && error.neverStarted && tuziMidjourneyStall.report(task)) {
    console.warn('[image-routes] Tuzi stopped drawing Midjourney, new jobs use the other channels', { generationId:task.id, taskId:task.providerTaskId });
  }
  if (midjourneyModel(task.modelId) && tuziRefusedService(task, error) && tuziMidjourneyStall.refused()) {
    console.warn('[image-routes] Tuzi refuses every Midjourney job, new jobs use the other channels', { generationId:task.id, detail:error.message });
  }
  // Otherwise a busy relax mode would keep every trial, and so every job, away from turbo and fast.
  if (task.provider === 'tuzi' && midjourneyModel(task.modelId) && (task.providerTaskId || channelBusy(error)) && tuziMidjourneyStall.answered()) {
    console.info('[image-routes] Tuzi answers Midjourney jobs again', { generationId:task.id });
  }
  const nextRoute = nextImageRoute(task, error, { selectImageRoute, selectEditRoute:midjourneyEditRoute, routeUsable:imageRouteUsable, tuziStalled:tuziMidjourneyStall.active });
  const toDrawingRoute = image4kNeedsDrawingRoute(task, error);
  // Only the channel that drew the picture can say for sure that it is gone.
  if (toDrawingRoute && error.upscaleGone) error.retryable = true;
  const retryOptions = { hasNextRoute:Boolean(nextRoute) || toDrawingRoute };
  let retry = generationRetryAllowed(task, error, at, retryOptions);
  // Refused by one channel's own word list, the job moves on with its description as written.
  if (retry && !(nextRoute && isPromptContentRejection(error))) {
    const repaired = autoPromptRepairEnabled(findUserById(userId)) && await repairGenerationPrompt(task, error, {
      callLlm, config: llmConfig,
      save: task => saveGenerationWithRetry(userId, task, 'generation-prompt-repair'),
    });
    // A refused description sent again unchanged is only refused again, on
    // any channel: tell the user right away instead.
    if (!repaired && isPromptContentRejection(error)) retry = false;
  }
  if (retry && prepareGenerationRetry(task, error, at, retryOptions)) {
    if (nextRoute) {
      delete task.imageUpstreamModelId;
      Object.assign(task, imageRouteTaskFields(nextRoute));
    } else if (toDrawingRoute) useDrawingRoute(task);
    // During an outage a job with another channel moves on quickly; one without
    // gives this channel time to come back.
    const outageDelayMs = outageRetryDelayMs(task, at);
    if (outageDelayMs) {
      const referenceCounts = referenceAssetCounts(userId, task.referenceAssetIds, { deviceId:task.originDeviceId, workspaceId:task.originWorkspaceId });
      if (!selectModelRoute(nextRouteRequest(task, referenceCounts))) task.retryNotBefore = new Date(Date.parse(at) + outageDelayMs).toISOString();
    }
    clearProviderTaskIdTimeout(task.id);
    await saveGenerationWithRetry(userId, task, 'generation-retry-scheduled');
    console.info('[generation] retry scheduled', { generationId:task.id, retryCount:task.generationRetryCount, error:error.message });
    return;
  }
  task.status = 'failed';
  task.error = error.message;
  if (task.musicSecondId) {
    const second = findGeneration(userId, task.musicSecondId);
    if (second?.status === 'completed' && second.creditStatus === 'included') return;
    if (second && second.status !== 'completed') {
      second.status = 'failed';
      second.error = error.message;
      second.finishedAt = now();
      if (second.creditStatus === 'charged') await refundFailedOutput(userId,second);
      await saveGenerationWithRetry(userId, second, 'music-output-failed');
    }
  }
  if(task.type==='audio'&&!task.musicMode){speech.releaseVoice(userId,task);const source=path.join(assetFilesDir(userId),`${task.id}.speech-source`);await Promise.all([fs.unlink(source).catch(()=>{}),fs.unlink(`${source}.json`).catch(()=>{})]);}
  const includedOutput = isMidjourneyGridChild(task) || Boolean(task.musicParentId);
  // Each busy reply along the way is only a warning; a job lost to them is an issue.
  if (!includedOutput && task.type === 'image' && midjourneyModel(task.modelId) && channelBusy(error)) {
    console.error('[image] Midjourney job failed, every channel busy', { generationId:task.id, provider:task.provider, detail:error.message });
  }
  if (!includedOutput && task.type !== 'lyrics') dispatchGenerationFailureNotification(userId, task, error);
  if (isMidjourneyGridTask(task) && !includedOutput) {
    for (const outputTask of findMidjourneyGridTasks(userId, task)) {
      if (outputTask.id === task.id || outputTask.status === 'failed') continue;
      outputTask.status = 'failed';
      outputTask.error = error.message;
      outputTask.finishedAt = now();
      outputTask.creditStatus = 'included';
      await saveGenerationWithRetry(userId, outputTask, 'midjourney-output-failed');
    }
  }
  if (includedOutput) {
    task.creditStatus = 'included';
    return;
  }
  if (error.upscaleGone) image4k.markSourceGone(userId, task);
  await refundFailedOutput(userId,task);
}
async function refundFailedOutput(userId,task) {
  try {
    await refundGenerationMicro(userId, task.id, task.creditCostMicro ?? creditsToMicro(task.creditCost));
    task.creditStatus = 'refunded';
  } catch (refundError) {
    task.creditStatus = 'refund_failed';
    task.error += `；自动退款失败：${refundError.message}`;
    enqueueGenerationJob({ userId, generationId:task.id, kind:'refund_reconcile', nextRunAt:Date.now() + archiveRescheduleMs });
  }
}
function providerTaskIdDeadline(task) {
  const anchor = Date.parse(task.attemptStartedAt || task.createdAt || task.submissionUncertainAt || '');
  return (Number.isFinite(anchor) ? anchor : Date.now()) + providerTaskIdTimeoutMs;
}
function awaitingProviderTaskId(task) {
  return ['queued', 'running'].includes(task.status)
    && !task.providerTaskId
    && !task.sourceUrl
    && Boolean(task.submissionUncertain);
}
function providerTaskIdTimedOut(task, at = Date.now()) {
  return awaitingProviderTaskId(task) && at >= providerTaskIdDeadline(task);
}
const generationLifecycle = createGenerationLifecycleService({ now, saveGenerationWithRetry, providerTaskIdDeadline });
const generationRecovery = createGenerationRecoveryService({ activeGenerations, now, saveGeneration, saveGenerationWithRetry, completeGenerationResult, failGeneration });
// Admin writes bypass the job lease on purpose: the control first revokes the
// job, so the record is no longer owned by any worker.
const generationAdminControl = createGenerationAdminControl({
  generationOwner: id => sql('SELECT user_id FROM generations WHERE id = :id').get({ id })?.user_id || '',
  findGeneration: (userId, id) => findGeneration(userId, id),
  saveGenerationRecord: (userId, task) => saveGenerationRecord(userId, { ...task, updatedAt:now() }),
  revokeGenerationJobs, enqueueGenerationJob, drainGenerationJobs, clearProviderTaskIdTimeout,
  refundGenerationMicro, creditsToMicro, listSwitchableModelRoutes, modelRoute,
  referenceCounts: (userId, task) => referenceAssetCounts(userId, task.referenceAssetIds, task.referenceScope || { deviceId:task.originDeviceId, workspaceId:task.originWorkspaceId }),
  relatedOutputs: (userId, task) => findMidjourneyGridTasks(userId, task),
  now,
});
function clearProviderTaskIdTimeout(generationId) {
  const timer = providerTaskIdTimeoutTimers.get(generationId);
  if (timer) clearTimeout(timer);
  providerTaskIdTimeoutTimers.delete(generationId);
}
async function failMissingProviderTaskId(userId, task) {
  clearProviderTaskIdTimeout(task.id);
  generationLifecycle.markSubmissionTimedOut(task);
  // The channel accepted the connection but never produced a task ID, which
  // counts as a channel failure for route health tracking.
  await failGeneration(userId, task, Object.assign(new Error(`模型无响应：等待${Math.round(providerTaskIdTimeoutMs / 60_000)}分钟仍未收到响应`), { routeAttempt:true }));
  task.finishedAt = now();
  await saveGenerationWithRetry(userId, task, 'provider-task-id-timeout');
}
function scheduleProviderTaskIdTimeout(userId, task) {
  if (!awaitingProviderTaskId(task) || providerTaskIdTimeoutTimers.has(task.id)) return;
  const delay = Math.max(0, providerTaskIdDeadline(task) - Date.now());
  const timer = setTimeout(async () => {
    providerTaskIdTimeoutTimers.delete(task.id);
    try {
      const current = findGeneration(userId, task.id);
      if (current && providerTaskIdTimedOut(current)) {
        enqueueGenerationJob({ userId, generationId:current.id, kind:'reconcile_submission', nextRunAt:Date.now() });
        drainGenerationJobs();
      }
    } catch (error) {
      console.error('[generation] provider task ID timeout handling failed', { generationId: task.id, message: error.message });
    }
  }, delay);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  providerTaskIdTimeoutTimers.set(task.id, timer);
}
async function validateMusicReference(userId, request, scope) {
  const [id] = await validateReferenceAssets(userId, request.referenceAssetIds, {image:0,video:0,audio:1,total:1}, {scope,maxMediaBytes:maxMusicAudioBytes});
  const asset = id && findAsset(userId,id,scope);
  if (!asset || id !== request.referenceAssetIds[0] || asset.externalUrl || asset.kind !== 'audio') {
    throw Object.assign(new Error('请重新选择参考音频'), {statusCode:400});
  }
  const extend = request.musicAction === 'extend';
  const uploaded = !reusableMusicClip(userId, request, asset, scope);
  if (!extend && !uploaded) return;
  let duration = asset.duration, soundEnd = null;
  if (!duration || extend) {
    const probe = withMediaTempDir('music-duration', async dir => {
      const file = await ensureLocalAsset(userId,asset,dir);
      const length = duration || (await probeAudioTrack(file)).durationSeconds;
      // A failed silence check never blocks the request.
      if (extend && length > 0) soundEnd = await musicSoundEnd(file,length).catch(() => null);
      return length;
    });
    // A cover can still go ahead when the length cannot be read here; the music service checks it again.
    duration = extend && !asset.duration ? await probe : await probe.catch(() => asset.duration || 0);
  }
  if (uploaded && duration > 0 && duration < musicReferenceMinSeconds) throw Object.assign(new Error(musicReferenceTooShortMessage), {statusCode:400});
  if (extend && !(duration > 0 && request.continueAt <= duration)) throw Object.assign(new Error('请在音频时长内选择续写起点'), {statusCode:400});
  if (extend && soundEnd !== null) {
    if (soundEnd < 0.1) throw Object.assign(new Error('这段参考音频几乎没有声音，请换一段音频'), {statusCode:400});
    // Starting inside the silent ending gives back little more than silence.
    if (request.continueAt > soundEnd + 0.5) {
      throw Object.assign(new Error(`续写起点在音频结尾的静音里，请选在 ${Math.floor(soundEnd * 10) / 10} 秒之前`), {statusCode:400});
    }
  }
}
// Songs this service generated are reused by their Suno clip instead of being uploaded again.
function reusableMusicClip(userId, task, source, scope) {
  const original = source?.sourceGenerationId && findGeneration(userId, source.sourceGenerationId, scope);
  return task.audioWeight == null && original?.musicClipId && original.assetId === source.id && original.musicAction !== 'extend'
    ? original.musicClipId : '';
}

async function runMusicGeneration(userId, task, provider = createSunoProvider()) {
  await ensureUserDirs(userId);
  const second = findGeneration(userId, task.musicSecondId);
  if (!second || second.musicParentId !== task.id) throw Object.assign(new Error('音乐记录不完整'), { upstreamTerminal:true });
  const scope = {deviceId:task.originDeviceId,workspaceId:task.originWorkspaceId};
  const source = task.musicAction && findAsset(userId,task.referenceAssetIds[0],scope);
  if (task.musicAction && !task.providerTaskId && !task.musicReferenceClipId && !task.musicUploadId) {
    if (!source || source.kind !== 'audio') throw new Error('找不到参考音频');
    const clipId = reusableMusicClip(userId, task, source, scope);
    if (clipId) {
      task.musicReferenceClipId = clipId;
    } else {
      const extension = ({'audio/mpeg':'mp3','audio/mp4':'m4a','audio/wav':'wav','audio/x-wav':'wav','audio/ogg':'ogg','audio/flac':'flac'})[source.mimeType] || 'mp3';
      const url = await signedAssetUrl(source.objectKey || await uploadAsset(userId,source),modelInputUrlExpiresSeconds);
      assertGenerationJobLease(task);
      task.musicUploadId = await provider.uploadAudio(url,extension);
      task.musicUploadAt = now();
      await saveGenerationWithRetry(userId,task,'music-reference');
      return;
    }
  }
  await advanceMusicJob(task, {
    provider, second,
    save:output => {
      assertGenerationJobLease(task);
      return saveGenerationWithRetry(userId, output, 'music-output');
    },
    deliver:async (output, result) => {
      const name = String(result.title || task.title || '原创音乐').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().slice(0, 60);
      let audio = result;
      if (task.musicAction !== 'extend' && result.format === 'm4a') {
        audio = await withMediaTempDir('music-encode', dir => encodeMusicMp3(dir, result));
      } else if (task.musicAction === 'extend') {
        try {
          audio = await withMediaTempDir('music-join', async dir =>
            joinMusic(dir, await ensureLocalAsset(userId,source,dir), result, task.continueAt));
        } catch {
          // Preserve the playable continuation even when its source is unavailable.
          output.musicPartial = true;
        }
      }
      await saveAudioOutput(userId, output, audio, name || '原创音乐', task);
    },
  });
}

async function saveAudioOutput(userId, task, audio, name, owner = task) {
  const { format, data, mimeType } = audio;
  const id = `audio-${task.id}`, storageName = `${id}.${format}`;
  const target = path.join(assetFilesDir(userId), storageName);
  assertGenerationJobLease(owner);
  await fs.writeFile(target, data);
  const metadata = await probeAudioTrack(target);
  if (!metadata.hasAudio || !metadata.durationSeconds) throw new Error('生成结果没有可播放的声音');
  const asset = {
    id, ownerId:userId, name:`${name}.${format}`, kind:'audio', mimeType, size:data.length,
    duration:metadata.durationSeconds, sha256:createHash('sha256').update(data).digest('hex'),
    storageName, source:'generation', deliveryStatus:'awaiting_local', sourceGenerationId:task.id,
    createdAt:task.createdAt, updatedAt:now(), originDeviceId:task.originDeviceId, originWorkspaceId:task.originWorkspaceId,
  };
  assertGenerationJobLease(owner);
  if (r2Configured) await uploadAsset(userId, asset);
  else await saveAsset(userId, asset);
  task.duration = asset.duration;
  task.assetId = id;
}

async function runLyricsGeneration(userId, task) {
  const provider = createSunoProvider({ baseUrl:process.env.DUOMI_SUNO_LYRICS_API_BASE || 'https://duomiapi.com' });
  if (!task.providerTaskId) {
    if (task.lyricsStartedAt) throw new Error('歌词生成已中断');
    task.lyricsStartedAt = now();
    await saveGenerationWithRetry(userId, task, 'lyrics-started');
    task.providerTaskId = await provider.submitLyrics(task.prompt);
    task.submittedAt = now();
    await saveGenerationWithRetry(userId, task, 'lyrics-submitted');
    return;
  }
  if (Date.now() - Date.parse(task.submittedAt) > 180_000) {
    throw Object.assign(new Error('歌词生成超时'), { upstreamTerminal:true });
  }
  const lyrics = await provider.pollLyrics(task.providerTaskId);
  if (!lyrics) return;
  task.lyrics = lyrics;
  task.status = 'completed';
  task.finishedAt = now();
}

async function runSpeechGeneration(userId,task) {
  await ensureUserDirs(userId);
  const source=path.join(assetFilesDir(userId),`${task.id}.speech-source`),checkpoint=`${source}.json`;
  let generated;
  try {generated={data:await fs.readFile(source),...JSON.parse(await fs.readFile(checkpoint,'utf8'))};}
  catch(error) {
    if(task.speechStartedAt)throw new Error('本次语音生成已中断，请重新生成');
    task.speechStartedAt=now();await saveGenerationWithRetry(userId,task,'speech-started');
    generated=await generateMinimaxSpeech(task,task.speechMode==='tts'?speech.voice(userId,task.voiceId):'');
    await fs.writeFile(source,generated.data);
    await fs.writeFile(checkpoint,JSON.stringify({providerVoiceId:generated.providerVoiceId||'',format:generated.format,durationSeconds:generated.durationSeconds||0,usageCharacters:generated.usageCharacters||0}));
  }
  if(task.speechMode==='design') {
    task.voiceId=speech.saveVoice(userId,task,generated.providerVoiceId);
    await saveGenerationWithRetry(userId,task,'speech-voice-created');
  }
  speech.activateVoice(userId,task);
  const format=generated.data.toString('ascii',0,4)==='RIFF'?'wav':'mp3';
  const name=`${task.speechMode==='design'?task.voiceName:'配音'} ${new Date(task.createdAt).toLocaleTimeString('zh-CN').replace(/:/g,'-')}`;
  await saveAudioOutput(userId, task, {data:generated.data, format, mimeType:format==='wav'?'audio/wav':'audio/mpeg'}, name);
  task.upstreamUsageCharacters=generated.usageCharacters||0;
  task.status='completed';task.finishedAt=now();
  await saveGenerationWithRetry(userId,task,'speech-completed');
  await Promise.all([fs.unlink(source).catch(()=>{}),fs.unlink(checkpoint).catch(()=>{})]);
}
function startGeneration(userId, task, { deferPolling = false } = {}) {
  if (activeGenerations.has(task.id)) return activeGenerations.get(task.id);
  const promise = (async () => {
    try {
      if (task.routeId && Number(task.generationRetryCount) > 0) {
        const referenceCounts = referenceAssetCounts(userId, task.referenceAssetIds, { deviceId:task.originDeviceId, workspaceId:task.originWorkspaceId });
        const previousRouteId = task.routeId;
        const route = refreshGenerationRetryRoute(task, { selectModelRoute:selectAndClaimModelRoute, routeUsable:modelRouteUsable, outageRoute:modelRouteForOutageRetry, referenceCounts });
        console.info('[generation] retry route selected', {
          generationId: task.id,
          retryCount: task.generationRetryCount,
          previousRouteId,
          routeId: route.id,
        });
      }
      task.attemptStartedAt = now();
      generationLifecycle.markRunning(task);
      await saveGenerationWithRetry(userId, task, 'generation-running');
      await markMidjourneyGridOutputsRunning(userId, task);
      if (task.type === 'lyrics') { await runLyricsGeneration(userId, task); return; }
      if(task.type==='audio') {
        if (task.musicMode) await runMusicGeneration(userId, task);
        else await runSpeechGeneration(userId,task);
        return;
      }
      const refs = task.type === 'image'
        ? await resolveImageRefs(userId, task.referenceAssetIds, task)
        : await resolveRefs(userId, task.referenceAssetIds, task);
      const hooks = task.type === 'image' && ['duomi', 'tuzi', 'wj', 'yk', 'ttapi', 'apilio', 'ephone', 'diw', 'mjapi'].includes(task.provider)
        ? imagePersistenceHooks(userId, task)
        : task.provider === 'oai'
        ? oaiPersistenceHooks(userId, task)
        : task.routeId
        ? routedPersistenceHooks(userId, task)
        : task.provider === 'ttapi'
        ? ttapiPersistenceHooks(userId, task)
        : task.provider === 'cntcn'
          ? cntcnPersistenceHooks(userId, task)
          : ['autodl', VIDEO_UPSCALE_PROVIDER].includes(task.provider)
            ? autodlPersistenceHooks(userId, task)
            : {};
      hooks.deferPolling = deferPolling;
      if (hasStyleReference(task) && midjourneyModel(task.modelId)) task.styleReferenceSkipped = !STYLE_REFERENCE_ADAPTERS.includes(task.imageRouteAdapter) && !task.midjourneyOptions?.edit;
      const result = task.type === 'image'
        ? await imageProviderFor(task).createImage(task, refs, hooks)
        : await createVideo(task, refs, hooks);
      if (result?.pending) return;
      if (!result.url) throw new Error('模型任务完成，但没有返回结果地址');
      await completeGenerationResult(userId, task, result);
    } catch (error) {
      if (error.submissionUncertain) {
        generationLifecycle.markSubmissionUncertain(task, error);
        console.error('[video] async provider submission outcome is uncertain; no refund issued', { generationId: task.id, provider: task.provider, message: error.message });
      } else if ((task.type === 'image' || task.provider === 'duomi' || task.routeId || ['ttapi', 'cntcn', 'autodl', VIDEO_UPSCALE_PROVIDER].includes(task.provider)) && task.providerTaskId && !error.upstreamTerminal) {
        generationLifecycle.markProviderTaskPaused(task, error);
        console.error('[video] async provider task paused without refund', { generationId: task.id, provider: task.provider, providerTaskId: task.providerTaskId, message: error.message });
      } else {
        await failGeneration(userId, task, error);
      }
    } finally {
      generationLifecycle.markFinished(task);
      try { await saveGenerationWithRetry(userId, task, 'generation-final'); }
      finally {
        activeGenerations.delete(task.id);
        scheduleProviderTaskIdTimeout(userId, task);
      }
    }
  })();
  activeGenerations.set(task.id, promise);
  return promise;
}
function resumeOaiGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    startPhase: 'oai-recovery-running',
    finalPhase: 'oai-recovery-final',
    useRetryForStart: true,
    poll: ({ pollOnce }) => oaiProvider.pollVideo(task, oaiPersistenceHooks(userId, task), { immediate:true, allowExpiredFinalCheck:true, pollOnce }),
    missingUrlMessage: 'OAI 视频任务完成，但没有返回结果地址',
    pauseMessage: error => `任务恢复暂时中断，将继续由持久化任务恢复：${error.message}`,
    logContext: () => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeDuomiImageGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    startPhase: 'duomi-image-recovery-running',
    finalPhase: 'duomi-image-recovery-final',
    useRetryForStart: true,
    poll: ({ pollOnce }) => imageProviderFor(task).pollImage(task.providerTaskId, imagePersistenceHooks(userId, task), videoPollStartedAt(task), { immediate:true, allowExpiredFinalCheck:true, pollOnce, modelId:task.modelId }),
    missingUrlMessage: '图片任务完成，但没有返回结果地址',
    logScope: 'image',
    logContext: () => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeTuziImageGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    startPhase:`${task.provider}-image-recovery-running`,
    finalPhase:`${task.provider}-image-recovery-final`,
    useRetryForStart:true,
    poll:({ pollOnce }) => {
      const options = { immediate:true, allowExpiredFinalCheck:true, pollOnce, modelId:task.midjourneyOptions?.edit ? '' : task.modelId, masked:Boolean(task.midjourneyOptions?.masked), ...(FULL_MIDJOURNEY_ADAPTERS.includes(task.imageRouteAdapter) && midjourneyModel(task.modelId) ? { maxPollMs:tuziMidjourneyMaxPollMs(task) } : {}) };
      const provider = imageProviderFor(task), hooks = imagePersistenceHooks(userId, task), startedAt = videoPollStartedAt(task);
      return isImage4kTask(task) || task.midjourneyAction ? provider.pollFollowUp(task, hooks, startedAt, options) : provider.pollImage(task.providerTaskId, hooks, startedAt, options);
    },
    missingUrlMessage:'图片任务完成，但没有返回结果地址',
    logScope:'image',
    logContext:() => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeDuomiVideoGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    startPhase: 'duomi-video-recovery-running',
    finalPhase: 'duomi-video-recovery-final',
    useRetryForStart: true,
    poll: ({ pollOnce }) => duomiProvider.pollVideo(task, duomiVideoPersistenceHooks(userId, task), videoPollStartedAt(task), { immediate:true, allowExpiredFinalCheck:true, pollOnce }),
    logContext: () => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeTtapiGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    finalPhase: 'ttapi-recovery-final',
    poll: ({ pollOnce }) => ttapiProvider.pollVideo(task.providerTaskId, ttapiPersistenceHooks(userId, task), videoPollStartedAt(task), { immediate:true, pollOnce }),
  });
}
function resumeCntcnGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    finalPhase: 'cntcn-recovery-final',
    poll: ({ pollOnce }) => cntcnProvider.pollVideo(task.providerTaskId, cntcnPersistenceHooks(userId, task), videoPollStartedAt(task), { immediate:true, pollOnce }),
  });
}
function resumeRoutedGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    finalPhase: 'routed-recovery-final',
    poll: ({ pollOnce }) => routedProvider.pollVideo(task, routedPersistenceHooks(userId, task), { immediate:true, pollOnce }),
    logContext: () => ({ routeId:task.routeId }),
  });
}
function resumeAutodlGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    finalPhase: 'autodl-recovery-final',
    poll: ({ pollOnce }) => autodlProvider.pollVideo(task.providerTaskId, autodlPersistenceHooks(userId, task), { startedAt: videoPollStartedAt(task), pollOnce }),
    logContext: () => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeVideoUpscaleGeneration(userId, task, options = {}) {
  return generationRecovery.resume(userId, task, {
    ...options,
    finalPhase: 'video-upscale-recovery-final',
    poll: ({ pollOnce }) => aliyunVsrProvider.poll(task, autodlPersistenceHooks(userId, task), { pollOnce }),
    logContext: () => ({ providerTaskId:task.providerTaskId }),
  });
}
function resumeGenerationArchive(userId, task) {
  if (activeGenerations.has(task.id)) return activeGenerations.get(task.id);
  const promise = (async () => {
    try {
      await archiveGenerationWithRetry(userId, task);
      task.creditStatus = 'charged';
    } finally {
      Object.assign(task, findGeneration(userId, task.id) || task);
      if (!isMidjourneyGridTask(task)) generationLifecycle.markArchivePending(task);
      else if (task.archivePending) { task.status = 'running'; task.finishedAt = null; }
      try { await saveGenerationWithRetry(userId, task, 'archive-recovery-final'); }
      finally { activeGenerations.delete(task.id); }
    }
  })();
  activeGenerations.set(task.id, promise);
  return promise;
}

async function reconcileMissingProviderTaskId(userId, task) {
  task.status = 'running';
  task.finishedAt = null;
  task.creditStatus = 'charged';
  task.submissionUncertain = true;
  task.submissionUncertainAt ||= task.updatedAt || task.createdAt || now();
  task.error ||= '服务中断时未能确认上游任务 ID，正在核对结果，超时未返回将自动退款';
  if (providerTaskIdTimedOut(task)) {
    await failMissingProviderTaskId(userId, task);
    return;
  }
  await saveGenerationWithRetry(userId, task, 'provider-task-id-reconciliation');
  scheduleProviderTaskIdTimeout(userId, task);
}

async function failUnsupportedGenerationRecovery(userId, task) {
  await failGeneration(userId, task, new Error(task.error || `任务恢复时不支持供应商 ${task.provider || 'unknown'}`));
  task.finishedAt = now();
  await saveGenerationWithRetry(userId, task, 'unsupported-recovery-provider');
}

async function reconcileGenerationRefund(userId, task) {
  if (task.status !== 'failed' || task.creditStatus !== 'refund_failed') return;
  assertGenerationJobLease(task);
  try {
    await refundGenerationMicro(userId, task.id, task.creditCostMicro ?? creditsToMicro(task.creditCost));
    task.creditStatus = 'refunded';
    task.error = String(task.error || '').replace(/；自动退款失败：.*$/, '');
    await saveGenerationWithRetry(userId, task, 'refund-reconcile-completed');
  } catch (error) {
    task.creditStatus = 'refund_failed';
    task.error = `${String(task.error || '').replace(/；自动退款失败：.*$/, '')}；自动退款失败：${error.message}`;
    await saveGenerationWithRetry(userId, task, 'refund-reconcile-deferred');
    throw error;
  }
}

async function resubmitInterruptedGeneration(userId, task) {
  // Saved before anything is sent: another restart must not submit it again.
  await saveGenerationWithRetry(userId, task, 'generation-resubmitted-after-restart');
  console.warn('[recovery] interrupted generation submitted again', { generationId:task.id, modelId:task.modelId, provider:task.provider });
  return startGeneration(userId, task, { deferPolling:true });
}

function processGenerationTask(userId, task, kind = 'generation') {
  if (kind === 'refund_reconcile') return reconcileGenerationRefund(userId, task);
  if (kind === 'archive') return resumeGenerationArchive(userId, task);
  if (kind === 'reconcile_submission') return reconcileMissingProviderTaskId(userId, task);
  if (isMidjourneyGridChild(task) || task.musicParentId) return Promise.resolve();
  if (task.awaitingReferences) return Promise.resolve();
  if (!activeGenerations.has(task.id) && prepareInterruptedResubmission(task, serverStartedAt)) return resubmitInterruptedGeneration(userId, task);
  if (task.archivePending && task.sourceUrl && !task.localReadyAt) return resumeGenerationArchive(userId, task);
  const pollOnce = kind === 'poll' || Boolean(task.providerTaskId);
  if (['audio','lyrics'].includes(task.type) && ['queued','running'].includes(task.status)) return startGeneration(userId,task);
  if (task.status === 'queued' && !task.awaitingReferences) return startGeneration(userId, task, { deferPolling:true });
  if (task.type === 'image' && task.provider === 'duomi' && task.providerTaskId) return resumeDuomiImageGeneration(userId, task, { pollOnce });
  if (task.type === 'image' && task.provider === 'tuzi' && task.providerTaskId) return resumeTuziImageGeneration(userId, task, { pollOnce });
  // YK, TTAPI, Apilio and ePhone image jobs are polled the same way, through the task's own channel.
  if (task.type === 'image' && ['yk', 'ttapi', 'apilio', 'ephone', 'mjapi'].includes(task.provider) && task.imageRouteId && task.providerTaskId) return resumeTuziImageGeneration(userId, task, { pollOnce });
  if (task.type === 'video' && task.provider === 'duomi' && task.providerTaskId) return resumeDuomiVideoGeneration(userId, task, { pollOnce });
  if (task.provider === 'oai' && task.providerTaskId) return resumeOaiGeneration(userId, task, { pollOnce });
  if (task.routeId && task.providerTaskId) return resumeRoutedGeneration(userId, task, { pollOnce });
  if (task.provider === 'ttapi' && task.providerTaskId) return resumeTtapiGeneration(userId, task, { pollOnce });
  if (task.provider === 'cntcn' && task.providerTaskId) return resumeCntcnGeneration(userId, task, { pollOnce });
  if (task.provider === 'autodl' && task.providerTaskId) return resumeAutodlGeneration(userId, task, { pollOnce });
  if (task.provider === VIDEO_UPSCALE_PROVIDER && task.providerTaskId) return resumeVideoUpscaleGeneration(userId, task, { pollOnce });
  if (!task.providerTaskId) return reconcileMissingProviderTaskId(userId, task);
  return failUnsupportedGenerationRecovery(userId, task);
}

const generationJobNextRunAt = generationJobPolicy.nextRunAt;
const generationRecoveryKind = generationJobPolicy.recoveryKind;

async function runGenerationJob(job) {
  const heartbeatMs = Math.max(5_000, Math.floor(generationJobLeaseMs / 3));
  const heartbeat = setInterval(() => {
    if (!renewGenerationJobLease({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken, leaseUntil:Date.now() + generationJobLeaseMs })) {
      runtimeMetrics.generationJobLeaseRenewalFailures++;
      console.error('[generation-job] lease renewal failed', { jobId:job.id, generationId:job.generationId });
    }
  }, heartbeatMs);
  heartbeat.unref();
  let task = null;
  try {
    task = findGeneration(job.userId, job.generationId);
    if (task) {
      generationJobGuards.set(task.id, { id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken });
      // A refunded task is never run again, whatever its stored status says.
      if (!(job.kind === 'refund_reconcile'
        ? task.status !== 'failed' || task.creditStatus !== 'refund_failed'
        : ((['completed', 'failed'].includes(task.status) && !task.archivePending)
          || (task.creditStatus === 'refunded' && task.status !== 'completed')))) {
        await generationAttemptContext.run(task, () => processGenerationTask(job.userId, task, job.kind));
      }
    }
  } catch (error) {
    runtimeMetrics.generationJobExecutionFailures++;
    console.error('[generation-job] execution failed', { jobId:job.id, generationId:job.generationId, message:error.message });
  } finally {
    clearInterval(heartbeat);
    if (task) generationJobGuards.delete(task.id);
    const persistedTask = findGeneration(job.userId, job.generationId);
    if (job.kind === 'refund_reconcile') {
      if (!persistedTask || persistedTask.creditStatus === 'refunded') {
        if (completeGenerationJob({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken })) runtimeMetrics.generationJobsCompleted++;
      } else if (rescheduleGenerationJob({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken, kind:'refund_reconcile', nextRunAt:Date.now() + archiveRescheduleMs, errorCode:'REFUND_PENDING', errorMessage:persistedTask.error || '退款待重试' })) {
        runtimeMetrics.generationJobsRescheduled++;
      }
    } else if (persistedTask && (isMidjourneyGridChild(persistedTask) || persistedTask.musicParentId)) {
      if (completeGenerationJob({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken })) runtimeMetrics.generationJobsCompleted++;
    } else if (!persistedTask || (['completed', 'failed'].includes(persistedTask.status) && !persistedTask.archivePending)) {
      if (completeGenerationJob({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken })) runtimeMetrics.generationJobsCompleted++;
    } else if (persistedTask.awaitingReferences) {
      if (completeGenerationJob({ id:job.id, owner:generationJobOwner, leaseToken:job.leaseToken })) runtimeMetrics.generationJobsCompleted++;
    } else {
      const nextKind = generationRecoveryKind(persistedTask);
      const nextRunAt = nextKind === 'archive' && !persistedTask.archiveFailureCount
        ? Math.max(generationJobNextRunAt(persistedTask, nextKind), Date.parse(persistedTask.localDeliveryDeadlineAt || '') || 0)
        : generationJobNextRunAt(persistedTask, nextKind);
      if (rescheduleGenerationJob({
        id:job.id,
        owner:generationJobOwner,
        leaseToken:job.leaseToken,
        kind:nextKind,
        nextRunAt,
        errorCode: persistedTask.lastSubmissionError ? 'SUBMISSION_UNCERTAIN' : null,
        errorMessage: persistedTask.lastSubmissionError || persistedTask.error || null,
      })) runtimeMetrics.generationJobsRescheduled++;
    }
  }
}

function drainGenerationJobs() {
  if (serverDraining) return;
  for (const lane of Object.keys(generationJobConcurrency)) drainGenerationLane(lane);
}

function drainGenerationLane(lane) {
  const active = [...activeGenerationJobs.values()].filter(job => job.lane === lane).length;
  const capacity = generationJobConcurrency[lane] - active;
  if (capacity <= 0) return;
  const hold = generationHoldState(dataDir);
  const jobs = claimGenerationJobs({ owner:generationJobOwner, limit:capacity, leaseMs:generationJobLeaseMs, excludeGenerationIds:[...activeGenerationIds], lane, holdNew:hold.generations, holdArchives:hold.saves });
  runtimeMetrics.generationJobsClaimed += jobs.length;
  for (const job of jobs) {
    activeGenerationIds.add(job.generationId);
    const promise = runtimeLifecycle.track(runGenerationJob(job));
    activeGenerationJobs.set(job.id, { lane, kind:job.kind, promise, userId:job.userId, generationId:job.generationId });
    void promise.finally(() => {
      activeGenerationJobs.delete(job.id);
      activeGenerationIds.delete(job.generationId);
      drainGenerationJobs();
    }).catch(error => console.error('[generation-job] cleanup failed', error));
  }
}

// Submissions start right away instead of at the next poll. Queueing may happen
// inside the charge transaction, so the claim waits until that has committed.
let generationDrainScheduled = false;
function submitGenerationJob(job) {
  const queued = enqueueGenerationJob(job);
  if (generationJobPoller && !generationDrainScheduled) {
    generationDrainScheduled = true;
    setImmediate(() => {
      generationDrainScheduled = false;
      try { drainGenerationJobs(); } catch (error) { console.error('[generation-job] immediate start failed', error); }
    });
  }
  return queued;
}

/** Resume durable generation work after a process restart without depending on any browser session. */
async function recoverPendingGenerations() {
  runtimeMetrics.recoveryRuns++;
  const startedAt = Date.now();
  const pending = listPendingGenerations();
  let scheduled = 0;
  let refundReconciliations = 0;
  let awaitingReconciliation = 0;

  for (const { userId, task } of pending) {
    if (isMidjourneyGridChild(task) || (task.musicParentId && task.creditStatus !== 'refund_failed')) continue;
    if (task.creditStatus === 'refund_failed') {
      enqueueGenerationJob({ userId, generationId:task.id, kind:'refund_reconcile', nextRunAt:Date.now(), preserveScheduledTime:true });
      refundReconciliations++;
    } else if (task.awaitingReferences) {
      if (videoUpscale.uploadExpired(task)) {
        await videoUpscale.expireUpload(userId, task).catch(error => console.error('[upscale] 过期上传任务退款失败', { generationId:task.id, message:error.message }));
      }
      continue;
    } else {
      const kind = generationRecoveryKind(task);
      const nextRunAt = kind === 'archive' ? generationJobNextRunAt(task, kind) : Date.now();
      enqueueGenerationJob({ userId, generationId:task.id, kind, nextRunAt, preserveScheduledTime:true });
      scheduled++;
      if (!task.providerTaskId) awaitingReconciliation++;
    }
  }

  drainGenerationJobs();

  if (pending.length) {
    console.log(`[recovery] 待恢复 ${pending.length} 已入队 ${scheduled} 待核对 ${awaitingReconciliation} 退款对账 ${refundReconciliations} 耗时 ${Date.now() - startedAt}ms`);
  }
}

function startOwnMidjourneyAccountCheck() {
  let unreadable = false;
  const run = async () => {
    try {
      const gateway = ownMidjourneyGateway();
      if (gateway) ownMidjourneyPace.update((await ownMidjourneyAccount.check(() => readOwnAccountHealth(gateway))).fastTime);
      unreadable = false;
    } catch (error) {
      if (!unreadable) console.warn('[image-routes] our own Midjourney account could not be checked', error.message);
      unreadable = true;
    }
  };
  const timer = setInterval(run, OWN_ACCOUNT_CHECK_MS);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  void run();
}

function startGenerationRecoverySweeper() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await recoverPendingGenerations();
    } catch (error) {
      console.error('[recovery] scheduled sweep failed', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, generationRecoverySweepMs);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  void run();
  return timer;
}

const mediaRetention = createMediaRetentionService({
  listAssetsWithObjects,
  saveAsset,
  deleteObject,
  removeServerCopy: async (userId, asset) => {
    if (!asset.storageName) return;
    await fs.unlink(path.join(assetFilesDir(userId), asset.storageName)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  },
  // A file an active task still reads must outlive its countdown.
  activeReferenceAssetIds: () => listPendingGenerations().flatMap(({ task }) => [...(task.referenceAssetIds || []), task.assetId].filter(Boolean)),
  listReferenceObjects: async function* () {
    let token;
    do {
      const page = await r2Reference.send(new ListObjectsV2Command({ Bucket:r2ReferenceBucket, Prefix:`${r2ReferenceImagePrefix}/`, ContinuationToken:token }));
      for (const object of page.Contents || []) yield { key:object.Key, lastModified:object.LastModified };
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  },
  deleteReferenceObject: deleteR2ReferenceObject,
});
function startMediaRetentionSweeper() {
  if (!mediaRetentionEnabled || !r2Configured) return null;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const assets = await mediaRetention.sweepExpiredAssets();
      if (assets.expired || assets.failed) console.log(`[retention] 云端副本到期删除 ${assets.expired} 个，失败 ${assets.failed} 个，使用中跳过 ${assets.skippedInUse} 个`);
      if (r2ReferenceConfigured) {
        const references = await mediaRetention.sweepReferenceObjects();
        if (references.deleted) console.log(`[retention] 过期参考图删除 ${references.deleted} 个`);
      }
    } catch (error) {
      console.error('[retention] 定期清理失败', error.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, mediaRetentionSweepMs);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  void run();
  return timer;
}

// Upscale sources live in a temporary bucket. Finished tasks delete their own
// file; this sweep removes abandoned uploads and sources of failed tasks.
function startVideoUpscaleSourceSweeper() {
  if (!aliyunVsrProvider.configured) return null;
  const run = () => aliyunVsrProvider.sweepExpiredSources({ maxAgeMs:videoUpscaleSourceRetentionMs })
    .then(({ deleted }) => { if (deleted) console.log(`[upscale] 清理过期临时文件 ${deleted} 个`); })
    .catch(error => console.error('[upscale] 临时文件定期清理失败', error.message));
  const timer = setInterval(run, videoUpscaleSweepMs);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  void run();
  return timer;
}

// While Tuzi is stuck, asks it about the jobs it left waiting; a read costs nothing.
function startTuziMidjourneyStallProbe() {
  let running = false;
  const run = async () => {
    if (running || !tuziMidjourneyStall.active()) return;
    running = true;
    try {
      if (await tuziMidjourneyStall.probe(job => imageProviderFor(job).jobProgress(job.providerTaskId))) console.info('[image-routes] Tuzi draws Midjourney again');
    } catch (error) {
      console.error('[image-routes] Tuzi recovery check failed', error.message);
    } finally { running = false; }
  };
  const timer = setInterval(run, TUZI_STALL_PROBE_MS);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  void run();
  return timer;
}

function startGenerationJobPoller() {
  const timer = setInterval(drainGenerationJobs, generationJobPollMs);
  timer.unref();
  runtimeLifecycle.registerTimer(timer);
  drainGenerationJobs();
  return timer;
}

function websiteApiAllowed(pathname) {
  return pathname.startsWith('/api/auth/')
    || pathname === '/api/credits'
    || pathname === '/api/credits/redeem'
    || pathname === '/api/payments/wechat/orders'
    || /^\/api\/payments\/wechat\/orders\/[A-Za-z0-9_-]+(?:\/(?:query|refunds))?$/.test(pathname)
    || pathname === '/api/payments/alipay/orders'
    || /^\/api\/payments\/alipay\/orders\/[A-Za-z0-9_-]+(?:\/(?:query|close|refunds)(?:\/[A-Za-z0-9_-]+)?)?$/.test(pathname);
}

function metricsText() {
  const queue = generationQueueStats();
  const values = {
    ...runtimeMetrics,
    ...queue,
    activeGenerations: activeGenerations.size,
    activeGenerationJobs: activeGenerationJobs.size,
    generationHold: generationHoldActive(dataDir),
    generationsBeingSaved: [...activeGenerationJobs.values()].filter(job => job.kind === 'archive').length,
    generationsLostByRestart: [...activeGenerationJobs.values()].filter(job => lostByRestart(findGeneration(job.userId, job.generationId))).length,
  };
  return Object.entries(values)
    .map(([name, value]) => `gugu_${name} ${Number(value) || 0}`)
    .join('\n') + '\n';
}

let serverDraining = false;
let shuttingDown = false;
let generationRecoverySweeper = null;
let generationJobPoller = null;
const systemRoute = createSystemRouteHandler({
  sendJson,
  sendText,
  isDraining:() => serverDraining,
  checkReady:() => sql('SELECT 1 AS ready').get(),
  queueStats:generationQueueStats,
  metricsText,
});
const authRoute = createAuthRouteHandler({
  passwordSignupEnabled:process.env.PASSWORD_SIGNUP_ENABLED === '1',
  bodyJson,
  sendJson,
  clientIp,
  normalizePhoneNumber,
  captchaStore,
  smsConfig,
  smsSendLimiter,
  smsAlerts,
  signupSource:req => (isApiSiteRequest(req) ? 'api' : isDesktopRequest(req) ? 'desktop' : 'web'),
  onUserCreated:dispatchNewUserNotification,
  smsVerifyLimiter,
  sendSmsVerifyCode,
  checkSmsVerifyCode,
  findUserByPhoneNumber,
  createSmsUser,
  hashPassword,
  randomId:randomUUID,
  randomSecret:() => randomBytes(32).toString('base64url'),
  ensureUserDirs,
  createSession,
  setSessionCookie,
  publicUser,
  now,
  registerUser,
  findUserByLogin,
  loginLimiter,
  verifyPassword,
  currentUser,
  requireUser,
  updateUserProfile,
  parseCookies,
  deleteSession,
  tokenHash,
  clearSessionCookie,
  profileNicknamePattern,
});
const accountRoute = createAccountRouteHandler({
  trialStatus,
  claimTrial:(userId, code, req) => claimTrial(userId, code, { deviceId:desktopWorkspaceScope(req).deviceId }),
  selfServiceRefundEnabled:process.env.PAYMENT_SELF_REFUND_ENABLED === '1',
  bodyForm,
  bodyJson,
  sendJson,
  sendText,
  requireUser,
  currentUser,
  port,
  publicReturnUrl,
  publicNotifyUrl,
  handleAlipayNotification,
  paymentReturnPage,
  queryPaymentOrder,
  paymentOrderForUser,
  createPaymentOrder,
  closePaymentOrder,
  refundPaymentOrder,
  queryPaymentRefund,
  configState,
  walletOf,
  currentPricing,
  recentCreditEntries,
  publicCreditEntry,
  creditPricing,
  llmRates,
  isApiSiteRequest:req => isApiSiteRequest(req),
  listNotifications,
  getNotification,
  unreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
});
const dramaRoute = createDramaRouteHandler({
  getVideoModels:() => publicVideoCapabilitiesWithControls().models,
  findAsset,
  bodyJson,
  sendJson,
  requireUser,
  requireDesktopWorkspaceScope,
  listDramaProjects,
  deleteDramaProject,
  setPageHeaders,
  publicDramaProject,
  normalizeDramaProject,
  parseLimit,
  randomId:randomUUID,
  createDefaultDramaShot,
  saveDramaProject,
  latestDramaProject,
  loadDramaProject,
  findDramaProject,
  findGeneration,
  safeId,
  dramaStepOrder,
  reconcileDramaProjectGenerationReferences,
  isLlmConfigured,
  llmConfig,
  runSmartDirector,
  removeGenerationOutput,
  activeGenerations,
  now,
  charLength,
  optimizeShotPrompt,
});
const supportChatRoute = createSupportChatRouteHandler({
  bodyJson,
  bodyBuffer,
  sendJson,
  requireUser,
});
const filesRoute = createFilesRouteHandler({
  bodyJson,
  bodyBuffer,
  sendJson,
  serveFile,
  requireUser,
  requireDesktopWorkspaceScope,
  normalizeDeviceId,
  listAssetChanges,
  listPendingAssetDeliveries,
  findCloudAssets,
  markAssetDeliveryPending,
  publicAsset,
  parseLimit,
  encodeCursor,
  decodeCursor,
  findAsset,
  listAssets,
  setPageHeaders,
  supportLogStorageReady,
  supportLogRateAllowed,
  supportLogMime:SUPPORT_LOG_MIME,
  supportLogMaxBytes,
  supportLogObjectKey,
  putSupportLogObject,
  appendSystemEvent,
  directUploadEnabled,
  r2Configured,
  uploadInitRateAllowed,
  uploadInitRetryAfterSeconds,
  uploadMaxPendingPerUser,
  uploadIntentExpiresSeconds,
  uploadUrlExpiresSeconds,
  countActiveUploadIntents,
  cancelUploadIntent,
  normalizeUploadMime,
  imageTypes,
  videoTypes,
  audioTypes,
  uploadSizeLimit,
  findAssetBySha256,
  uploadKind,
  randomId:randomUUID,
  pendingUploadKey,
  finalUploadKey,
  now,
  createUploadIntent,
  signedUploadUrl,
  findUploadIntent,
  expireUploadIntent,
  deleteObject,
  claimUploadIntent,
  verifyUploadedObject,
  promoteUploadedObject,
  uploadExtension,
  completeUploadIntentWithAsset,
  markUploadIntentFailed,
  assetFilesDir,
  assetPreviewCacheSeconds,
  fs,
  signedAssetUrl,
  localReadyBatchLimit,
  applyLocalReadyAcknowledgement,
  requestGenerationArchive,
  servePendingGenerationSource,
  safeId,
  saveAsset,
  findGeneration,
  activeGenerations,
  removeGenerationOutput,
  deleteAssetRecord,
});
const videoUpscale = createVideoUpscaleService({
  provider: aliyunVsrProvider,
  probeSource: key => probeVideo(aliyunVsrProvider.presignedObjectUrl(key)),
  findGeneration,
  saveGeneration,
  enqueueGenerationJob: job => { enqueueGenerationJob(job); drainGenerationJobs(); },
  failGeneration,
  chargeGenerationMicro,
  walletOf,
  currentPricing,
  pricingSnapshot,
  creditsToMicro,
  modelPrice,
  publicGeneration,
  safeId,
  now,
});
const image4k = createImage4kService({
  findGeneration,
  saveGeneration,
  findAsset,
  enqueueGenerationJob: job => { enqueueGenerationJob(job); drainGenerationJobs(); },
  chargeGenerationMicro,
  walletOf,
  currentPricing,
  pricingSnapshot,
  creditsToMicro,
  modelPrice,
  discountedSnapshot,
  discountEntryFields,
  modelDiscountBp:userModelDiscountBp,
  publicGeneration,
  safeId,
  available:image4kAvailable,
  firstRoute:(modelId, drawn) => { const route = relaxRouteFor4k(modelId, drawn); return route && imageRouteTaskFields(route); },
  now,
});
const midjourneyActions = createMidjourneyActionService({
  findGeneration,
  saveGeneration,
  enqueueGenerationJob: job => { enqueueGenerationJob(job); drainGenerationJobs(); },
  chargeGenerationBatchMicro,
  walletOf,
  currentPricing,
  pricingSnapshot,
  creditsToMicro,
  modelPrice,
  discountedSnapshot,
  discountEntryFields,
  modelDiscountBp:userModelDiscountBp,
  publicGeneration,
  safeId,
  available:midjourneyActionsAvailable,
  now,
});
// enforce (default) shows the check dialog and asks for confirmation on red
// marks; shadow only records matches; off skips the check entirely.
const promptPrecheckMode = ['off', 'shadow', 'enforce'].includes(process.env.PROMPT_PRECHECK_MODE) ? process.env.PROMPT_PRECHECK_MODE : 'enforce';
const promptPrecheck = { mode:() => promptPrecheckMode, autoFix:userId => autoPromptRepairEnabled(findUserById(userId)), scan:(prompt, { modelId, excluded = false, autoFix = false }) => scanPromptRisk(prompt, { modelId, excluded, autoFix }), record:recordPromptPrecheckEvent };
const promptPrecheckRoute = createPromptPrecheckRouteHandler({ bodyJson, sendJson, requireUser, promptPrecheck });
const speech=createSpeechService({sql,currentPricing});
async function lyricsRoute(req, res, url) {
  if (url.pathname !== '/api/music/lyrics' || !['GET','POST'].includes(req.method)) return false;
  const user = await requireUser(req, res);
  if (!user) return true;
  const scope = requireDesktopWorkspaceScope(req, res);
  if (!scope) return true;
  const input = req.method === 'POST' ? await bodyJson(req) : null;
  if (!input && !url.searchParams.has('requestId')) {
    const items = listLyricsGenerations(user.id, { deviceId:scope.deviceId, workspaceId:scope.workspaceId, limit:20 })
      .map(task => ({
        id:task.id,
        prompt:task.prompt,
        lyrics:task.lyrics,
        createdAt:task.finishedAt || task.createdAt,
      }));
    return sendJson(res, 200, { items }), true;
  }
  const requestId = input ? input.requestId : url.searchParams.get('requestId');
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId)) {
    return sendJson(res, 400, {error:'请求无效，请重试'}), true;
  }
  const id = generationRequestFingerprint({type:'lyrics', userId:user.id, scope, requestId});
  const present = task => ({
    status:task.status,
    ...(task.status === 'completed' ? { id:task.id, lyrics:task.lyrics, createdAt:task.finishedAt || task.createdAt } : {}),
    ...(task.status === 'failed' ? { refunded:task.creditStatus==='refunded' } : {}),
    balance:walletOf(user.id).balance,
  });
  const previous = findGeneration(user.id, id, scope);
  if (!input) return sendJson(res, previous ? 200 : 404, previous ? present(previous) : {error:'找不到这次歌词创作'}), true;
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt || prompt.length > 500) return sendJson(res, 400, {error:'请填写 1 到 500 字的写词要求'}), true;
  if (previous) {
    if (previous.prompt !== prompt) return sendJson(res, 409, {error:'写词要求已变化，请重新提交'}), true;
    return sendJson(res, 202, present(previous)), true;
  }
  const created = await createLyricsTask({ user, scope, id, prompt });
  if (created.error) return sendJson(res, created.status, {error:created.error,...(created.balance !== undefined ? {balance:created.balance} : {})}), true;
  return sendJson(res, 202, present(created.task)), true;
}

// Shared by the client's lyrics route and the open API: charges once, saves
// the record and queues it. The caller owns ID derivation and replay.
async function createLyricsTask({ user, scope, id, prompt, maxCostMicro = Infinity, taskExtras = {} }) {
  if (!process.env.DUOMI_API_KEY) return { status:503, error:'AI 写词暂不可用，请稍后重试' };
  const costMicro = creditsToMicro(LYRICS_CREDITS);
  if (costMicro > maxCostMicro) return { status:409, error:'费用超过本次预算', code:'AGENT_BUDGET_EXCEEDED' };
  const timestamp = now();
  const task = {
    ...taskExtras,
    id, ownerId:user.id, originDeviceId:scope.deviceId, originWorkspaceId:scope.workspaceId,
    type:'lyrics', modelId:'suno-lyrics', provider:'duomi', prompt, status:'queued', creditCost:LYRICS_CREDITS,
    creditCostMicro:costMicro, creditStatus:'charged', createdAt:timestamp, updatedAt:timestamp,
  };
  const charged = await chargeGenerationMicro(user.id, id, task.creditCostMicro, {
    modelId:task.modelId, note:'AI 写词', onCharged:() => {
      saveGeneration(user.id, task);
      submitGenerationJob({ userId:user.id, generationId:id });
    },
  });
  if (charged.error) return { status:charged.status, error:charged.error, balance:charged.balance };
  const saved = findGeneration(user.id, id, scope);
  if (saved.prompt !== prompt) return { status:409, error:'写词要求已变化，请重新提交' };
  return { task:saved };
}

const generationRoute = createGenerationRouteHandler({
  trialUsesLeft,
  takeTrialUse,
  trialStatus,
  createMaskedEdit:({ submitGeneration }) => createMaskedEditService({ submitGeneration, saveAsset, deleteAssetRecord, ensureUserDirs, assetFilesDir, findGenerationRequest, safeId, now }),
  selectImageRoute,
  videoUpscale,
  image4k,
  midjourneyActions,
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
  stagedReferenceImageCount,
  billedReferenceVideoSeconds,
  billsReferenceVideoSeconds,
  normalizeQuoteReferenceCounts,
  assertReferenceCountsWithinLimits,
  selectModelRoute,
  selectAndClaimModelRoute,
  modelRoutePromptLimit,
  modelRouteReferenceProblem,
  publicRoutePriceVersion,
  currentPricing,
  pricingSnapshot,
  staticPriceVersion:request => `v1-${createHash('sha256').update(`gugu-price:static:${currentPricing().version}:${request.modelId}:${request.quality}:${request.duration}`).digest('hex').slice(0, 32)}`,
  modelDiscountBp:userModelDiscountBp,
  creditsToMicro,
  charLength,
  walletOf,
  chargeGenerationMicro,
  chargeGenerationBatchMicro,
  createGenerationRequest,
  findGenerationRequest,
  generationRequestFingerprint,
  enqueueGenerationJob:submitGenerationJob,
  saveGeneration,
  failGeneration,
  hideGenerationForUser,
  saveDramaProject,
  ensureUserDirs,
  randomId:randomUUID,
  now,
  resolveVideoPrompt,
  buildShotVideoPrompt,
  isModelEnabled,
  fixedModels,
  imageSizes,
  imageModelIds:supportedImageModelIds,
  tuziImageModelId:imageModelIds.gptImage25,
  tuziImageSizes,
  tuziImageTiers,
  tuziImageCredits,
  videoModelIds:VIDEO_MODEL_IDS,
  legacyVideoModelIds:LEGACY_VIDEO_MODEL_IDS,
  storyboardEngineVersion:STORYBOARD_ENGINE_VERSION,
  r2ReferenceConfigured,
  r2ReferencePublicBaseUrl,
  providerAvailability:{
    duomi:Boolean(process.env.DUOMI_API_KEY),
    tuzi:Boolean(process.env.TUZI_DEFAULT_API_KEY),
    wjImage:Boolean(process.env.WJ_IMAGE_KEY),
    ttapi:ttapiConfigured,
    cntcn:cntcnConfigured,
    autodl:autodlConfigured,
    oai:oaiConfigured,
    oaiVeo:oaiVeoConfigured,
  },
  runtimeMetrics,
  activeGenerations,
  promptPrecheck,
});

// OpenAI-compatible API and its console (api.guguai.xyz). Same accounts,
// balance, pricing and generation pipeline as the desktop client.
const apiPlatform = createApiPlatformRepository({ sql, tx, now });
// The API is paused for now; API_PLATFORM_ENABLED=true turns it back on.
const apiPlatformEnabled = process.env.API_PLATFORM_ENABLED === 'true';
const apiPausedMessage = 'API 服务暂停使用，请使用 GuGu AI 客户端';
const apiSiteHosts = new Set(String(process.env.API_SITE_HOSTS || 'api.guguai.xyz').split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
// Outside production there is no separate domain, so the API site also
// listens on its own local port (PORT + 1 unless API_SITE_PORT says otherwise;
// 0 turns it off). Production routes by Host behind nginx.
const apiSitePort = process.env.API_SITE_PORT !== undefined && process.env.API_SITE_PORT !== ''
  ? Number(process.env.API_SITE_PORT) || 0
  : process.env.NODE_ENV === 'production' ? 0 : port + 1;
// The API platform is its own front end (api-site/), served only on the API
// host; apart from the showcased works, the website's public/ files are never
// reachable there, and the
// platform's files are never reachable on the website.
const apiSiteDir = path.join(here, 'api-site');
async function serveApiSite(req, res, url) {
  if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error:'不支持的请求方式' });
  const pathname = url.pathname.replace(/(.)\/+$/, '$1');
  // Pages are sent with their text already in place; unknown addresses answer 404.
  if (await serveApiSitePage(res, req, pathname, { siteDir:apiSiteDir, catalog:apiModelCatalog, origin:apiSiteUrl(req) })) return;
  // Its home page shows the same works as the website, from the same files.
  const shared = /^\/(?:media\/works|images\/showcase)\/[\w-]+\.(?:webp|mp4)$/.test(pathname);
  return await serveStatic(res, pathname, req, { publicDir:shared ? publicDir : apiSiteDir, appOnly:false, sendJson });
}
function isApiSiteRequest(req) {
  if (apiSitePort && req.socket?.localPort === apiSitePort) return true;
  const host = String(req.headers.host || '').trim().toLowerCase();
  return apiSiteHosts.has(host) || apiSiteHosts.has(host.replace(/:\d+$/, ''));
}
// Where the website's "使用 API" button points in the current environment.
function apiSiteUrl(req) {
  const configured = String(process.env.API_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (apiSitePort) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
    const hostname = String(req.headers.host || '127.0.0.1').replace(/:\d+$/, '');
    return `${proto}://${hostname}:${apiSitePort}`;
  }
  return `https://${[...apiSiteHosts][0] || 'api.guguai.xyz'}`;
}
// Where the API site's "访问官网" links point in the current environment.
function websiteUrl(req) {
  const configured = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (apiSitePort) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
    const hostname = String(req.headers.host || '127.0.0.1').replace(/:\d+$/, '');
    return `${proto}://${hostname}:${port}`;
  }
  return 'https://guguai.xyz';
}
// Client installers: the website and the API site both link to /downloads/<platform>.
function sendClientDownload(res, platform) {
  const target = publicDownloadUrls[platform];
  if (!target) return sendJson(res, 404, { error: '该平台客户端尚未发布' });
  res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' });
  return res.end();
}
function apiSiteApiAllowed(pathname) {
  return pathname.startsWith('/api/auth/')
    || pathname.startsWith('/api/console/')
    || pathname.startsWith('/api/public/')
    || pathname === '/api/credits'
    || pathname === '/api/credits/redeem'
    || pathname === '/api/notifications'
    || /^\/api\/notifications\/[\w-]+(?:\/read)?$/.test(pathname)
    || pathname === '/api/payments/wechat/orders'
    || /^\/api\/payments\/wechat\/orders\/[A-Za-z0-9_-]+(?:\/query)?$/.test(pathname);
}
let apiCatalogCache = { at:0, value:[] };
function apiModelCatalog() {
  if (Date.now() - apiCatalogCache.at < 5_000) return apiCatalogCache.value;
  const pricing = currentPricing();
  const videoCapabilities = publicVideoCapabilitiesWithControls();
  const value = buildApiModelCatalog({
    imageModels:availableImageModels(),
    videoModels:videoCapabilities.models || [],
    musicModels:process.env.DUOMI_API_KEY ? musicModels : [],
    prices:publicPlatformPrices(pricing, videoCapabilities),
    imageAspectRatios:[...imageSizes],
  });
  apiCatalogCache = { at:Date.now(), value };
  return value;
}
const openAiRoute = createOpenAiCompatRoute({
  repo:apiPlatform,
  apiCatalog:apiModelCatalog,
  submitGeneration:generationRoute.submit,
  submitLyrics:createLyricsTask,
  submitImage4k:image4k.create,
  submitMidjourneyAction:midjourneyActions.create,
  findGeneration,
  publicGeneration,
  findAsset,
  saveAsset,
  deleteAssetRecord,
  hideGenerationForUser,
  activeGenerations,
  findUserById,
  ensureUserDirs,
  assetFilesDir,
  serveFile,
  signedAssetUrl,
  servePendingGenerationSource,
  bodyBuffer,
  clientIp,
  encodeCursor,
  decodeCursor,
  now,
});
const balanceAlerts = createBalanceAlerts({
  mailer:createMailer(),
  billingUrl:() => `${apiSiteUrl({ headers:{} })}/billing`,
  reportError:(error, context) => reportServerError(error, { category:'server.balance-alert', ...context }),
});
const apiConsoleRoute = createApiConsoleRoute({
  repo:apiPlatform,
  apiCatalog:apiModelCatalog,
  requireUser,
  bodyJson,
  sendJson,
  walletOf,
  taskStatus:openAiRoute.taskStatus,
  consoleTask:openAiRoute.consoleTask,
  sendTaskContent:openAiRoute.sendTaskContent,
  balanceAlerts,
  // One limiter for the account, one for the address.
  alertCodeLimiters:[0, 1].map(() => createSmsSendLimiter({ intervalMs:60_000, phoneDailyLimit:10, ipHourlyLimit:20, globalHourlyLimit:60 })),
  now,
});
function startBalanceAlertScanner() {
  const run = () => balanceAlerts.scan().catch(error => reportServerError(error, { category:'server.balance-alert' }));
  const timer = setInterval(run, 60_000);
  timer.unref();
  setTimeout(run, 15_000).unref();
  return timer;
}
let apiPlatformSweeper = null;
let balanceAlertScanner = null;
let apiSiteServer = null;
function startApiPlatformSweeper() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      apiPlatform.pruneLogs(new Date(Date.now() - API_LOG_RETENTION_DAYS * 86400_000).toISOString());
      const removed = await openAiRoute.sweepReferences({
        activeAssetIds:() => listPendingGenerations().flatMap(({ task }) => task.referenceAssetIds || []),
      });
      if (removed) console.log(`[api] 过期参考素材删除 ${removed} 个`);
    } catch (error) {
      console.error('[api] 定时清理失败', error.message);
    } finally { running = false; }
  };
  const timer = setInterval(run, 3600_000);
  timer.unref();
  setTimeout(run, 60_000).unref();
  return timer;
}


const legacyAgentGateway = createAgentGateway({config:agentConfig(runtimeBootstrapEnabled&&textModels.get().version?{...process.env,AGENT_MODEL:'configured',AGENT_MODELS:'',AGENT_MODEL_CONTEXT_WINDOWS:''}:process.env)});
if(runtimeBootstrapEnabled&&!textModels.get().version)textModels.seed(await legacyAgentGateway.listModels(),llmRates);
const agentGateway = runtimeBootstrapEnabled ? createAgentGateway({config:{...legacyAgentGateway.config,configured:Boolean(legacyAgentGateway.config.apiKey&&legacyAgentGateway.config.baseUrl!=='/v1')},catalog:()=>textModels.list()}) : legacyAgentGateway;
const agentRepository = createAgentSessionRepository({ sql, tx });
const projectListRoute = createProjectListRouteHandler({ sendJson, requireUser, requireDesktopWorkspaceScope, listDramaProjects,
  listCanvasProjects:(userId, scope) => agentRepository.listProjects(userId, scope) });
const modelExperienceRepository = createModelExperienceRepository({ sql });
async function saveAgentRenderedVideo(userId,scope,id,name,video,details={}){
  const storageName=`${id}.mp4`,createdAt=now();
  await ensureUserDirs(userId);
  const target=path.join(assetFilesDir(userId),storageName);
  await fs.writeFile(target,video.data,{flag:'w'});
  const output={id,ownerId:userId,name,kind:'video',mimeType:video.mimeType,size:video.data.length,sha256:createHash('sha256').update(video.data).digest('hex'),storageName,sourceGenerationId:'',sourceUrl:'',createdAt,updatedAt:createdAt,duration:video.durationSeconds,width:video.width,height:video.height,...details,...(scope.deviceId&&scope.workspaceId?{originDeviceId:scope.deviceId,originWorkspaceId:scope.workspaceId}:{})};
  try{
    if(r2Configured)await uploadAsset(userId,output);
    else await saveAsset(userId,output);
  }catch(error){await fs.unlink(target).catch(()=>{});throw error;}
  return output;
}
function agentMediaCatalog() {
  const controls = new Map(listModelControls().map(item => [item.modelId, item]));
  const images = availableImageModels()
    .sort((a,b) => (controls.get(a.id)?.sortOrder ?? 999) - (controls.get(b.id)?.sortOrder ?? 999)).map(m => ({
    id:m.id, label:m.id === imageModelIds.gptImage2 ? 'GPT-Image-2' : m.label, description:m.description, isNew:Boolean(m.isNew), kind:'image',
    sizes:m.id === imageModelIds.gptImage25 ? [...tuziImageSizes] : m.id === imageModelIds.gptImage26 ? [...GPT_IMAGE_26_ASPECTS] : [...imageSizes],
    qualities:seedreamModel(m.id) ? [...seedreamModel(m.id).qualities] : nanoBananaModel(m.id) ? [...nanoBananaModel(m.id).qualities] : [imageModelIds.gptImage25, imageModelIds.gptImage26].includes(m.id) ? [...tuziImageTiers] : midjourneyModel(m.id) ? !midjourneyModel(m.id).quality ? [] : ['0.25','0.5','1','2','4'] : ['low','medium','high'],
    quantity:midjourneyModel(m.id) ? [4,8] : [1,2,3,4,5,6,7,8,9,10],
    referenceUsage:'referenceAssetIds 使用当前工作空间的素材 ID。Midjourney 比例、质量等设置在 midjourneyOptions，清晰度 resolution 为 2k 时价格更高。Midjourney 可参考风格：把风格图放在 referenceAssetIds 末尾并用 midjourneyOptions.styleReferenceCount 说明末尾有几张，或用 styleCodes 填风格编号，styleWeight 调强度；动漫画风优先用 midjourney-niji-8。要让图中人物保持不变、只换衣服动作或场景，用 midjourney-v8.2 或 midjourney-niji-8 并设 midjourneyOptions.edit 为 true，referenceAssetIds 放 1–2 张角色图，价格更高。实际可用性与费用由 media_prepare 检查。',
  }));
  const videos = publicVideoCapabilitiesWithControls().models.filter(m => m.enabled && m.availability !== 'coming-soon').map(m => ({ ...m, kind:'video', referenceUsage:'FIRST&LAST 模式 referenceAssetIds 按首帧、尾帧顺序；其他模式按模型参考素材限制填写。先预检实际线路与费用。' }));
  return [...images, ...videos];
}
const agentTools = createAgentTools({
  skills:agentSkills, catalog:agentMediaCatalog, generate:async args => { await prepareAgentReferences(args.user.id, args.scope, args.input?.referenceAssetIds); return generationRoute.submit({ ...args, trial:true }); },
  loadProject:loadDramaProject, saveProject:saveDramaProject, publicProject:publicDramaProject,
  findAsset, saveAsset, publicAsset, listAssets, findGeneration, publicGeneration, listGenerations,
  modelExperienceStore:modelExperienceRepository,
  observationStore:{read:(session,assetId)=>agentRepository.readObservation(session,assetId),list:session=>agentRepository.listObservations(session),write:(session,record,revision,invocationId)=>agentRepository.saveObservation(session,record,revision,invocationId)},
  transcriptStore:{list:(session,assetId)=>agentRepository.listTranscripts(session,assetId),write:(session,record)=>agentRepository.saveTranscript(session,record)},
  compositionStore:{list:session=>agentRepository.artifacts(session).compositions},
  canvasStore:{read:session=>agentRepository.canvas(session),edit:(session,build)=>agentRepository.editCanvas(session,build)},
  inspectImage:createAgentImageReader({ r2Configured, signedAssetUrl, ensureLocalAsset:ensureAgentMediaFile, withMediaTempDir }),
  inspectVideo:{
    probe:async(userId,asset)=>probeVideo(await ensureAgentMediaFile(userId,asset)),
    ensureDigest:async(userId,asset)=>{
      const file=await ensureAgentMediaFile(userId,asset);
      const hash=createHash('sha256');
      for await(const chunk of createReadStream(file))hash.update(chunk);
      const digest=hash.digest('hex');
      const current=findAsset(userId,asset.id);
      if(!current)throw new Error('素材不存在，请重新添加');
      if(!/^[a-f0-9]{64}$/.test(current.sha256||'')){
        current.sha256=digest;
        await saveAsset(userId,current);
      }
      return current.sha256;
    },
    audioInfo:async(userId,asset)=>probeAudioTrack(await ensureAgentMediaFile(userId,asset)),
    transcribe:async(userId,asset,options)=>transcribeDeepgramAudio(await prepareSpeechAudio(await ensureAgentMediaFile(userId,asset),options),{language:options.language}),
    frames:async(userId,asset,times)=>readVideoFrames(await ensureAgentMediaFile(userId,asset),times),
    boundaries:async(userId,asset,options)=>detectVideoBoundaries(await ensureAgentMediaFile(userId,asset),options),
    audioCheck:async(userId,asset,options)=>inspectVideoAudio(await ensureAgentMediaFile(userId,asset),options),
    compose:async(userId,scope,clips,options)=>{
      const id=options.id;
      const existing=findAsset(userId,id,scope);
      if(existing)return existing;
      const [sources,audioTracks]=await Promise.all([
        Promise.all(clips.map(async clip=>({...clip,file:await ensureAgentMediaFile(userId,clip.asset)}))),
        Promise.all((options.audioTracks||[]).map(async track=>({...track,file:await ensureAgentMediaFile(userId,track.asset)}))),
      ]);
      const video=await composeVideoClips(sources,{...options,audioTracks});
      return saveAgentRenderedVideo(userId,scope,id,'复刻成片.mp4',video,{source:'agent-composed-video',sourceAssetIds:[...clips.map(clip=>clip.asset.id),...audioTracks.map(track=>track.asset.id)],sourceRanges:clips.map(clip=>({startSeconds:clip.startSeconds??0,endSeconds:clip.endSeconds??null})),audioTracks:audioTracks.map(({asset,atSeconds,sourceStartSeconds,sourceEndSeconds,gainDb,fadeInSeconds,fadeOutSeconds,role})=>({assetId:asset.id,atSeconds,sourceStartSeconds,sourceEndSeconds,gainDb,fadeInSeconds,fadeOutSeconds,role})),aspectRatio:video.aspectRatio});
    },
    edit:async(userId,scope,asset,layers,options)=>{
      const existing=findAsset(userId,options.id,scope);
      if(existing)return existing;
      const prepared=await Promise.all(layers.map(async layer=>({...layer,...(layer.asset?{file:await ensureAgentMediaFile(userId,layer.asset)}:{})})));
      const video=await editVideoLayers(await ensureAgentMediaFile(userId,asset),prepared);
      return saveAgentRenderedVideo(userId,scope,options.id,'画面编辑成片.mp4',video,{source:'agent-edited-video',sourceAssetIds:Object.keys(options.editPlan.sourceDigests),editPlan:options.editPlan});
    },
    caption:async(userId,scope,asset,cues,options)=>{
      const id=options.id;
      const existing=findAsset(userId,id,scope);
      if(existing)return existing;
      const video=await burnVideoCaptions(await ensureAgentMediaFile(userId,asset),cues,options);
      return saveAgentRenderedVideo(userId,scope,id,'字幕成片.mp4',video,{source:'agent-captioned-video',sourceAssetIds:[asset.id],sourceAssetId:asset.id,captionCount:video.captionCount,captionStyle:video.style});
    },
    extract:async(userId,scope,asset,options)=>{
      const source=await ensureAgentMediaFile(userId,asset);
      const audio=await extractSourceAudio(source,options);
      const id=randomUUID(),storageName=`${id}.m4a`,createdAt=now();
      await ensureUserDirs(userId);
      const target=path.join(assetFilesDir(userId),storageName);
      await fs.writeFile(target,audio.data,{flag:'wx'});
      const output={id,ownerId:userId,name:`${asset.name.replace(/\.[^.]+$/,'')} 音轨.m4a`,kind:'audio',mimeType:audio.mimeType,size:audio.data.length,sha256:createHash('sha256').update(audio.data).digest('hex'),storageName,source:'extracted-audio',sourceAssetId:asset.id,sourceRange:{startSeconds:audio.startSeconds,endSeconds:audio.endSeconds},sourceGenerationId:'',sourceUrl:'',createdAt,updatedAt:createdAt,...(scope.deviceId&&scope.workspaceId?{originDeviceId:scope.deviceId,originWorkspaceId:scope.workspaceId}:{})};
      try{
        if(r2Configured)await uploadAsset(userId,output);
        else await saveAsset(userId,output);
      }catch(error){await fs.unlink(target).catch(()=>{});throw error;}
      return output;
    },
  },
});
const agentRuntime = createAgentRuntime({
  repository:agentRepository, gateway:agentGateway, tools:agentTools, skills:agentSkills,
  billing:{ rates:llmRates, ratesFor:model=>textModels.rates(model,llmRates), reserve:reserveLlmCredits, settle:settleLlmCredits, release:releaseLlmCredits, reconcile:markLlmBillingReconcile },
  contextFor:async session => {
    const project = session.projectId ? await loadDramaProject(session.userId,session.projectId,session.scope) : null;
    return {
      project:project ? { id:project.id,title:project.title,revision:project.revision,hasScript:Boolean(project.script),resourceCount:project.resources.length,shotCount:project.shots.length } : null,
      selectedIds:session.doc.selection || [],
      documents:session.doc.documents.map(({id,title,revision,source}) => ({id,title,revision,...(source==='attachment'?{source}: {})})),
      recentGenerations:session.doc.generations.slice(-8).map(({id,type,modelId,title})=>({id,type,modelId,title})),
    };
  },
});
const agentRoute = createAgentRouteHandler({
  repository:agentRepository,runtime:agentRuntime,gateway:agentGateway,skills:agentSkills,mediaCatalog:agentMediaCatalog,
  bodyJson,sendJson,requireUser,requireDesktopWorkspaceScope,loadProject:loadDramaProject,publicProject:publicDramaProject,
  findGeneration,publicGeneration,findAsset,publicAsset,walletOf,
});

export const __test = { validateReferenceAssets, stageImageReference, maxSentReferenceImageBytes, imageProviderFor, ensureLocalAsset, ensureAgentMediaFile, prepareAgentReferences, referenceAssetHasReadableSource, runSpeechGeneration, runMusicGeneration, processGenerationTask, generationRoute, mediaRetention, requestGenerationArchive, applyLocalReadyAcknowledgement, archiveGenerationWithRetry, servePendingGenerationSource, hashPassword, verifyPassword, parseCookies, tokenHash, currentUser, sessionMaxAge, charLength, normalizeInviteCode, isKnownInviteCode, generationCost, errorMessage, videoProgress, downloadErrorDetail, assetObjectKey, pendingUploadKey, finalUploadKey, r2ReferenceImageKey, r2ReferenceImagePrefix, r2ReferenceImageTtlMs, normalizeUploadMime, magicMatches, detectUploadContentMime, imageSizes, tuziImageSizes, tuziImageTiers, videoAspectRatios, videoDurations, fixedModels, createDefaultDramaShot, normalizeDramaProject, buildOaiVideoPayload, buildAutodlPayload, routedVideoPayload, publicPlatformPrices, publicModelPriceState, normalizeQuoteReferenceCounts, assertReferenceCountsWithinLimits, autodlRetryableResponseError, pollAutodlVideo, createAutodlVideo, pollDuomiImage, createImage, pollTuziImage:(...args) => tuziProvider.pollImage(...args), createTuziImage:(...args) => tuziProvider.createImage(...args), trackProviderSubmission, waitForProviderSubmissions, recoverPendingGenerations, generationFailureCode, generationFailure, publicGeneration, publicAsset, publicDramaProject, publicHttpErrorMessage, publicHttpErrorBody, saveGenerationAsset, archiveGenerationResult, publicCreditEntry, publicLlmUsage, generationSourceHeaders, generationAssetExtension, generationAssetName, resolveVideoPrompt, providerTaskIdDeadline, awaitingProviderTaskId, providerTaskIdTimedOut, routedVideoSubmitTimeoutMs, providerSubmissionShutdownGraceMs, imageMaxPollDurationMs, videoMaxPollDurationMs, valueVideoMaxPollDurationMs, oaiMaxPollDurationMs, oaiMaxPolls, autodlMaxPollDurationMs, videoPollTimeoutError, videoPollStartedAt, websiteApiAllowed, staticEntryFile, staticCacheControl };
const server = http.createServer(async (req, res) => {
  let finishRequest;
  const requestWork = runtimeLifecycle.track(new Promise(resolve => { finishRequest = resolve; }));
  const requestToken = { requestWork };
  activeRequests.add(requestToken);
  let released = false;
  const releaseRequest = () => {
    if (released) return;
    released = true;
    activeRequests.delete(requestToken);
    finishRequest();
  };
  res.once('finish', releaseRequest);
  res.once('close', releaseRequest);
  const requestId = requestTraceId(req);
  res.setHeader('X-Request-Id', requestId);
  try {
    const url = requestUrl(req);
    stallMonitor?.noteRequest(req.method, url.pathname);
    if (await systemRoute(req, res, url)) return;
    // API-key requests carry no cookies, so cross-origin calls are allowed.
    if (!apiPlatformEnabled && (url.pathname === '/v1' || url.pathname.startsWith('/v1/'))) return sendJson(res, 503, { error:{ message:apiPausedMessage, type:'service_unavailable', code:'api_paused' } });
    if (apiPlatformEnabled && await openAiRoute(req, res, url)) return;
    if (!mutationAllowed(req)) return sendJson(res, 403, { error: '请求来源不允许' });
    if (!apiPlatformEnabled && isApiSiteRequest(req)) {
      if (url.pathname.startsWith('/api/')) return sendJson(res, 503, { error:apiPausedMessage });
      return sendText(res, 503, apiPausedMessage);
    }
    const downloadMatch = req.method === 'GET' ? url.pathname.match(/^\/downloads\/(mac|windows)$/) : null;
    if (isApiSiteRequest(req)) {
      if (downloadMatch) return sendClientDownload(res, downloadMatch[1]);
      if (!url.pathname.startsWith('/api/')) return await serveApiSite(req, res, url);
      if (!apiSiteApiAllowed(url.pathname)) return sendJson(res, 404, { error: '接口不存在' });
      if (await apiConsoleRoute(req, res, url)) return;
    }
    if (url.pathname.startsWith('/api/admin/')) return await handleAdminRequest(req, res, { generationControl:generationAdminControl });
    // 前端错误上报不要求登录，网页端和客户端都会调用，因此放在客户端限定检查之前。
    if (url.pathname === '/api/errors' && req.method === 'POST') return await handleClientErrorReport(req, res, { user:currentUser(req), desktop:isDesktopRequest(req), ip:clientIp(req) });
    if (url.pathname === '/favicon.ico') { res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' }); return res.end(); }
    if (await accountRoute(req, res, url, { publicOnly:true })) return;
    // Public pricing data intentionally sits before the desktop-only API
    // guard so website visitors can inspect prices before signing in.
    if (url.pathname === '/api/public/model-prices' && req.method === 'GET') return sendJson(res, 200, publicModelPriceState());
    if (url.pathname === '/api/public/credit-packages' && req.method === 'GET') return sendJson(res, 200, publicCreditPackages());
    if (apiPlatformEnabled && url.pathname === '/api/public/api-models' && req.method === 'GET') return await apiConsoleRoute(req, res, url);
    if (apiPlatformEnabled && url.pathname === '/api/public/site-links' && req.method === 'GET') return sendJson(res, 200, { apiSiteUrl:apiSiteUrl(req), websiteUrl:websiteUrl(req) });
    // API-site requests reaching this point already passed apiSiteApiAllowed.
    if (desktopAppOnly && url.pathname.startsWith('/api/') && !isDesktopRequest(req) && !websiteApiAllowed(url.pathname) && !isApiSiteRequest(req)) return sendJson(res, 404, { error: '请使用 GuGu AI 客户端' });
    if (await authRoute(req, res, url)) return;
    if (await accountRoute(req, res, url)) return;
    if (await supportChatRoute(req, res, url)) return;

    // Older desktop clients did not record a workspace origin on server
    // metadata. Claim only records whose asset IDs are already present in the
    // current local library; this does not download or move any file.
    if (url.pathname === '/api/workspaces/claim-legacy' && req.method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      const scope = requireDesktopWorkspaceScope(req, res); if (!scope) return;
      const input = await bodyJson(req, 200_000);
      const assetIds = [...new Set((Array.isArray(input.assetIds) ? input.assetIds : [])
        .map(value => String(value || '').trim().slice(0, 200))
        .filter(Boolean))].slice(0, 5000);
      const result = claimLegacyWorkspace(user.id, { deviceId:scope.deviceId, workspaceId:scope.workspaceId, assetIds });
      return sendJson(res, 200, { ok:true, ...result });
    }

    if (await projectListRoute(req, res, url)) return;
    if (await agentRoute(req, res, url)) return;
    if (await dramaRoute(req, res, url)) return;

    if (await promptPrecheckRoute(req, res, url)) return;
    if (await lyricsRoute(req, res, url)) return;
    if (await generationRoute(req, res, url)) return;
    if (await filesRoute(req, res, url)) return;


    if ((req.method === 'GET' || req.method === 'HEAD') && await serveSeoRoute(res, req, url.pathname, { publicDir, priceState:publicModelPriceState })) return;
    if (downloadMatch) return sendClientDownload(res, downloadMatch[1]);
    return await serveStatic(res, url.pathname, req, { publicDir, appOnly:desktopAppOnly, sendJson });
  } catch (error) { if ((!error.statusCode || error.statusCode >= 500) && !isClientAbort(error)) reportServerError(error, { category:'server.http', requestId, details:{ method:req.method, url:String(req.url || '').slice(0, 500) } }); if (res.headersSent) return res.end(); const isAdminRequest = String(req.url || '').split('?')[0].startsWith('/api/admin/'); const message = isAdminRequest ? (error.message || '服务错误') : publicHttpErrorMessage(error); return sendJson(res, error.statusCode || (error.code === 'ENOENT' ? 404 : 500), publicHttpErrorBody(error, message)); }
});

// Importing server helpers from a test must never open the production port.
// NODE_ENV is a deployment setting, not a reliable main-module check: running
// `node --test test/auth.test.mjs` directly does not set it automatically.
async function shutdownServer() {
  if (shuttingDown) return;
  shuttingDown = true;
  serverDraining = true;
  closeAllSupportStreams();
  await agentRuntime.stop();
  clearInterval(sessionSweeper);
  clearInterval(uploadSweeper);
  if (generationRecoverySweeper) clearInterval(generationRecoverySweeper);
  if (generationJobPoller) clearInterval(generationJobPoller);
  if (apiPlatformSweeper) clearInterval(apiPlatformSweeper);
  if (balanceAlertScanner) clearInterval(balanceAlertScanner);
  for (const timer of generationRetryTimers.values()) clearTimeout(timer);
  for (const timer of providerTaskIdTimeoutTimers.values()) clearTimeout(timer);
  for (const timer of r2ReferenceImageCleanupTimers.values()) clearTimeout(timer);
  generationRetryTimers.clear();
  providerTaskIdTimeoutTimers.clear();
  r2ReferenceImageCleanupTimers.clear();
  if (apiSiteServer?.listening) apiSiteServer.close();
  const serverClosed = new Promise(resolve => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
  });
  const forceExitTimer = setTimeout(() => process.exit(0), providerSubmissionShutdownGraceMs + 5_000);
  try {
    const [runtimeResult, providerResult] = await Promise.all([
      runtimeLifecycle.drain({ timeoutMs:providerSubmissionShutdownGraceMs }),
      providerTransport.waitForProviderSubmissions(providerSubmissionShutdownGraceMs),
      serverClosed,
    ]);
    if (runtimeResult.timedOut || providerResult.timedOut || activeRequests.size) {
      console.warn('[shutdown] 优雅退出达到预算', { jobs:runtimeResult.pending, submissions:providerResult.pending, requests:activeRequests.size });
    }
  } catch (error) {
    console.error('[shutdown] 等待上游任务号落库失败', error);
  }
  try { closeDatabase(); } catch (error) { console.error('关闭数据库失败', error); }
  clearTimeout(forceExitTimer);
  process.exit(0);
}

if (isMainModule && process.env.NODE_ENV !== 'test') {
  installServerErrorCapture();
  stallMonitor = startStallMonitor();
  const pruneErrors = () => { try { pruneErrorHistory(); } catch (error) { console.error('[errors] 历史错误清理失败', error.message); } };
  try { backfillIssues(); } catch (error) { console.error('[errors] 历史错误汇总失败', error.message); }
  pruneErrors();
  setInterval(pruneErrors, 6 * 60 * 60_000).unref();
  process.once('SIGINT', shutdownServer);
  process.once('SIGTERM', shutdownServer);
  // nginx keeps idle upstream connections for 60s by default. Node's default
  // 5s keep-alive closes them first, and a POST that nginx sends on a socket
  // Node is closing gets reset and surfaces as 502 (nginx won't retry it).
  const upstreamKeepAlive = target => Object.assign(target, { keepAliveTimeout: 75_000, headersTimeout: 76_000 });
  upstreamKeepAlive(server);
  if (apiSitePort) {
    apiSiteServer = upstreamKeepAlive(http.createServer((req, res) => server.emit('request', req, res)));
    apiSiteServer.on('error', error => console.warn(`[api] API 站点端口 ${apiSitePort} 未启用：${error.message}`));
    apiSiteServer.listen(apiSitePort, '127.0.0.1', () => console.log(`GuGu AI API: http://127.0.0.1:${apiSitePort}`));
  }
  // Before the first job comes in: a restart must not send it to a queue known to be stuck.
  try {
    const waiting = restoreTuziMidjourneyStall();
    if (waiting) console.warn('[image-routes] Tuzi left Midjourney jobs waiting, new jobs use the other channels', { waiting });
  } catch (error) { console.error('[image-routes] could not look up jobs waiting at Tuzi', error.message); }
  server.listen(port, '127.0.0.1', () => {
    console.log(`GuGu AI: http://127.0.0.1:${port}`);
    // Recovery runs after the port is open so a backlog never delays startup.
    try { clearGenerationHold(dataDir); } catch (error) { console.error('[generation-job] could not lift the deployment hold', error.message); }
    // This port has one owner, so jobs still leased belong to a process that is gone.
    try { releaseAbandonedGenerationJobs(generationJobOwner); } catch (error) { console.error('[generation-job] could not release abandoned jobs', error.message); }
    generationRecoverySweeper = startGenerationRecoverySweeper();
    generationJobPoller = startGenerationJobPoller();
    startTuziMidjourneyStallProbe();
    startOwnMidjourneyAccountCheck();
    startVideoUpscaleSourceSweeper();
    startMediaRetentionSweeper();
    apiPlatformSweeper = startApiPlatformSweeper();
    if (apiPlatformEnabled) balanceAlertScanner = startBalanceAlertScanner();
    startModelRouteMonitor();
    agentRuntime.start();
  });
}
