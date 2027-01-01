import { cutOutMask } from '../../services/image-mask.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { IMAGE_4K_MODEL_ID } from '../../public/features/generation/image-4k.js';
import { normalizeImageRequest, normalizeImageFollowUpRequest, normalizeLyricsRequest, normalizeMusicRequest, normalizeVideoRequest, publicModelObject } from '../../lib/api-catalog.mjs';
import { assertPublicUrl, decodeDataUrl, fetchRemoteMedia, mediaKind, sniffMediaType } from '../../lib/remote-media.mjs';
import { billsReferenceVideoSeconds } from '../../lib/video-capabilities.mjs';
import { generationRequestFingerprint } from '../../lib/generation-service.mjs';
import { musicGenerationIds } from '../../services/music-generation.mjs';
import { midjourneyModel } from '../../lib/midjourney-models.mjs';
import { API_SCOPE, hashApiKey } from '../../repositories/api-platform.mjs';

// OpenAI-compatible endpoints. Paths and payload shapes follow the OpenAI API
// (models, images, videos); image creation is asynchronous like videos, and
// results are read back with GET /v1/images/{id} the same way as videos.
// Music has no OpenAI counterpart and follows the same task shape as images
// at /v1/music: one task, several songs in data[]. A cover or continuation
// names its source audio with audio_url. AI lyrics is its own task kind at
// /v1/music/lyrics: one task, the written drafts in data[].

const MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
// Source audio for a cover or continuation may be longer lossless audio.
const MAX_MUSIC_AUDIO_BYTES = 50 * 1024 * 1024;
// API results are kept for 24 hours after they finish (see media retention).
const RESULT_RETENTION_SECONDS = 24 * 3600;
// Result links in task responses open without an API key; they stay valid
// until the result itself expires.
const LINK_TTL_SECONDS = RESULT_RETENTION_SECONDS;
const LINK_SCOPE = 'api-content';
const EXTENSIONS = Object.freeze({
  'image/png':'.png', 'image/jpeg':'.jpg', 'image/webp':'.webp', 'video/mp4':'.mp4', 'video/webm':'.webm', 'video/quicktime':'.mov',
  'audio/mpeg':'.mp3', 'audio/wav':'.wav', 'audio/ogg':'.ogg', 'audio/mp4':'.m4a', 'audio/flac':'.flac', 'audio/webm':'.weba',
});
// Per kind: URL segment, task ID prefix, object name and how results are named.
const KINDS = Object.freeze({
  image:Object.freeze({ path:'images', prefix:'img', label:'图片', unit:'张图片' }),
  video:Object.freeze({ path:'videos', prefix:'video', label:'视频', unit:'个视频' }),
  music:Object.freeze({ path:'music', prefix:'music', label:'音乐', unit:'首音乐' }),
  lyrics:Object.freeze({ path:'music/lyrics', prefix:'lyrics', label:'写词', unit:'份歌词' }),
});
const KIND_BY_PATH = Object.freeze(Object.fromEntries(Object.entries(KINDS).map(([kind, item]) => [item.path, kind])));
const TASK_ID = '((?:img|video|music|lyrics)_[a-f0-9]{8,64})';
const ERROR_TYPES = Object.freeze({ 400:'invalid_request_error', 401:'invalid_request_error', 403:'permission_error', 404:'invalid_request_error', 405:'invalid_request_error', 409:'invalid_request_error', 410:'invalid_request_error', 413:'invalid_request_error', 415:'invalid_request_error', 429:'rate_limit_error' });

export class ApiError extends Error {
  constructor(status, message, { code = null, param = null, type = null, headers = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.param = param;
    this.type = type || ERROR_TYPES[status] || 'server_error';
    this.headers = headers;
  }
}

const unix = value => {
  const parsed = Date.parse(value || '');
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
};
const sha256 = value => createHash('sha256').update(value).digest('hex');

export function createRateLimiter({ limit, windowMs = 60_000, maxEntries = 20_000 }) {
  const hits = new Map();
  return {
    take(key, at = Date.now()) {
      if (!(limit > 0)) return { ok:true };
      const recent = (hits.get(key) || []).filter(time => at - time < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { ok:false, retryAfterSeconds:Math.max(1, Math.ceil((recent[0] + windowMs - at) / 1000)) };
      }
      recent.push(at);
      if (!hits.has(key) && hits.size >= maxEntries) hits.delete(hits.keys().next().value);
      hits.set(key, recent);
      return { ok:true };
    },
  };
}

export function createOpenAiCompatRoute({
  repo,
  apiCatalog,
  submitGeneration,
  submitLyrics,
  submitImage4k,
  submitMidjourneyAction,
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
  encodeCursor = null,
  decodeCursor = null,
  now = () => new Date().toISOString(),
  requestRateLimit = Number(process.env.API_KEY_RATE_LIMIT_PER_MINUTE || 3000),
  createRateLimit = Number(process.env.API_KEY_CREATE_LIMIT_PER_MINUTE || 300),
  fetchMedia = fetchRemoteMedia,
} = {}) {
  const requestLimiter = createRateLimiter({ limit:requestRateLimit });
  const createLimiter = createRateLimiter({ limit:createRateLimit });
  const keyLocks = new Map();

  async function withKeyLock(keyId, action) {
    const previous = keyLocks.get(keyId) || Promise.resolve();
    const current = previous.catch(() => {}).then(action);
    keyLocks.set(keyId, current);
    try { return await current; } finally { if (keyLocks.get(keyId) === current) keyLocks.delete(keyId); }
  }

  function setCors(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', String(req.headers['access-control-request-headers'] || 'Authorization, Content-Type, Idempotency-Key').slice(0, 1000));
      res.setHeader('Access-Control-Max-Age', '600');
    }
  }

  function sendApiJson(res, status, value, headers = {}) {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...headers });
    res.end(JSON.stringify(value));
  }

  function sendApiError(res, error, ctx) {
    ctx.errorCode = error.code || error.type;
    ctx.errorMessage = error.message;
    sendApiJson(res, error.status, { error:{ message:error.message, type:error.type, param:error.param ?? null, code:error.code ?? null } }, error.headers || {});
  }

  function authenticate(req) {
    const header = String(req.headers.authorization || '');
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw new ApiError(401, '缺少 API 密钥，请在请求头中设置 Authorization: Bearer <API 密钥>', { code:'missing_api_key' });
    const key = repo.findKeyByHash(hashApiKey(match[1]));
    if (!key) throw new ApiError(401, 'API 密钥无效或已删除', { code:'invalid_api_key' });
    if (key.status !== 'active') throw new ApiError(401, 'API 密钥已停用', { code:'api_key_disabled' });
    if (key.expiresAt && Date.parse(key.expiresAt) <= Date.now()) throw new ApiError(401, 'API 密钥已过期', { code:'api_key_expired' });
    const user = findUserById(key.userId);
    if (!user || user.status === 'disabled') throw new ApiError(403, '账号已停用，请联系客服', { code:'account_disabled' });
    if (!key.lastUsedAt || Date.now() - Date.parse(key.lastUsedAt) > 60_000) repo.touchKey(key.id);
    return { user, key };
  }

  function limitRate(limiter, keyId) {
    const result = limiter.take(keyId);
    if (!result.ok) throw new ApiError(429, `请求过于频繁，请 ${result.retryAfterSeconds} 秒后重试`, { code:'rate_limit_exceeded', headers:{ 'Retry-After':String(result.retryAfterSeconds) } });
  }

  async function readBody(req) {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const raw = await bodyBuffer(req, MAX_BODY_BYTES, '请求体不能超过 50 MB，较大的素材请改用链接').catch(error => {
      throw new ApiError(error.statusCode === 413 ? 413 : 400, error.message, { code:'request_too_large' });
    });
    if (contentType.startsWith('multipart/form-data')) {
      let form;
      try { form = await new Request('http://local/', { method:'POST', headers:{ 'content-type':req.headers['content-type'] }, body:raw }).formData(); }
      catch { throw new ApiError(400, 'multipart 表单格式不正确', { code:'invalid_body' }); }
      const body = {};
      for (const [rawName, value] of form.entries()) {
        const name = rawName.endsWith('[]') ? rawName.slice(0, -2) : rawName;
        const item = typeof value === 'string' ? value : { file:true, name:value.name || 'file', type:value.type || '', buffer:Buffer.from(await value.arrayBuffer()) };
        if (Object.hasOwn(body, name)) body[name] = [].concat(body[name], item);
        else body[name] = rawName.endsWith('[]') ? [item] : item;
      }
      return body;
    }
    if (!raw.length) return {};
    let body;
    try { body = JSON.parse(raw.toString('utf8')); }
    catch { throw new ApiError(400, '请求体需为 JSON 或 multipart/form-data', { code:'invalid_body' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, '请求体需为 JSON 对象', { code:'invalid_body' });
    return body;
  }

  const listOf = value => value === undefined || value === null || value === '' ? [] : [].concat(value).filter(item => item !== undefined && item !== null && item !== '');

  // A style reference is an image or a numeric style code.
  function styleReferences(body) {
    const isCode = item => typeof item === 'number' || (typeof item === 'string' && /^[\d\s,，]+$/.test(item));
    const items = listOf(body.style_reference);
    return { codes:items.filter(isCode), images:items.filter(item => !isCode(item)) };
  }

  function referenceSources(body, kind) {
    // The cover/extend source is read from our own copy: its length is checked
    // and a continuation is joined onto it.
    if (kind === 'music') return listOf(body.audio_url).slice(0, 1).map(source => ({ source, slot:'audio', param:'audio_url', download:true }));
    // Style images go last: the job counts them from the end.
    if (kind === 'image') return [
      ...listOf(body.image).map(source => ({ source, slot:'image', param:'image' })),
      ...styleReferences(body).images.map(source => ({ source, slot:'image', param:'style_reference' })),
    ];
    return [
      ...listOf(body.input_reference).map(source => ({ source, slot:'image', param:'input_reference' })),
      ...listOf(body.reference_videos).map(source => ({ source, slot:'video', param:'reference_videos' })),
      ...listOf(body.reference_audios).map(source => ({ source, slot:'audio', param:'reference_audios' })),
    ];
  }

  function sourceFingerprint(source) {
    if (typeof source === 'object' && source?.file) return `file:${sha256(source.buffer)}`;
    if (typeof source !== 'string') throw new ApiError(400, '参考素材需为文件、https 链接或 data URL', { code:'invalid_parameter' });
    return source.startsWith('data:') ? `data:${sha256(source)}` : `url:${source}`;
  }

  async function loadSource({ source, slot, param }) {
    const maxBytes = slot === 'image' ? MAX_IMAGE_BYTES : param === 'audio_url' ? MAX_MUSIC_AUDIO_BYTES : MAX_MEDIA_BYTES;
    let loaded;
    try {
      if (typeof source === 'object' && source?.file) {
        if (source.buffer.length > maxBytes) throw Object.assign(new Error(`素材超过 ${maxBytes / 1024 / 1024} MB`), { statusCode:413 });
        loaded = { buffer:source.buffer, name:source.name };
      } else if (String(source).startsWith('data:')) loaded = decodeDataUrl(source, { maxBytes });
      else loaded = await fetchMedia(source, { maxBytes });
    } catch (error) {
      throw new ApiError(error.statusCode === 413 ? 400 : 400, `${param}：${error.publicMessage || error.message || '素材无法读取'}`, { code:'invalid_reference', param });
    }
    let mimeType = sniffMediaType(loaded.buffer);
    if (slot === 'audio' && ['video/mp4', 'video/webm'].includes(mimeType)) mimeType = mimeType.replace('video/', 'audio/');
    if (slot === 'video' && mimeType === 'audio/mp4') mimeType = 'video/mp4';
    if (!mimeType || mediaKind(mimeType) !== slot) {
      const expected = slot === 'image' ? 'PNG、JPEG 或 WebP 图片' : slot === 'video' ? 'MP4、WebM 或 MOV 视频' : 'MP3、WAV、M4A、OGG 或 FLAC 音频';
      throw new ApiError(400, `${param} 需为 ${expected}`, { code:'invalid_reference', param });
    }
    if (!loaded.buffer.length) throw new ApiError(400, `${param} 是空文件`, { code:'invalid_reference', param });
    return { buffer:loaded.buffer, mimeType, kind:slot, name:String(loaded.name || '').replace(/[\r\n\u0000-\u001f]/g, '').slice(0, 120) };
  }

  // A public https link is handed to the model provider as it is: nothing is
  // downloaded or stored on our side. Uploaded files and data URLs have no
  // link, so they are kept as short-lived reference files.
  function externalReference({ source, slot, param, download }, modelId) {
    if (download || typeof source !== 'string' || source.startsWith('data:')) return null;
    let url;
    try { url = new URL(source); } catch { throw new ApiError(400, `${param}：素材链接格式不正确`, { code:'invalid_reference', param }); }
    if (url.protocol !== 'https:') throw new ApiError(400, `${param}：素材链接需为 https 地址`, { code:'invalid_reference', param });
    if (url.username || url.password || source.length > 4096) throw new ApiError(400, `${param}：素材链接格式不正确`, { code:'invalid_reference', param });
    // Reference video length is billed for some models and must be read from the file.
    if (slot === 'video' && billsReferenceVideoSeconds(modelId)) return null;
    const last = url.pathname.split('/').filter(Boolean).at(-1) || '';
    let decoded = last;
    try { decoded = decodeURIComponent(last); } catch { /* keep the raw name */ }
    const name = decoded.replace(/[\r\n\u0000-\u001f]/g, '').slice(0, 120);
    return { kind:slot, url:url.toString(), name };
  }

  // The picture and its mask become one image with the marked area cut out.
  async function maskedPicture(picture, mask) {
    const [image, area] = await Promise.all([loadSource(picture), loadSource(mask)]);
    try {
      const { buffer, ratio } = await cutOutMask(image.buffer, area.buffer);
      return { ratio, source:{ ...picture, source:{ file:true, name:'masked.png', buffer } } };
    } catch (error) {
      if (error.statusCode === 400) throw new ApiError(400, error.message, { code:'invalid_reference', param:error.apiParam });
      throw error;
    }
  }

  async function ingestReferences(userId, sources, modelId) {
    const external = sources.map(item => externalReference(item, modelId));
    await Promise.all(external.map(async (link, index) => {
      if (!link) return;
      const { param } = sources[index];
      try { await assertPublicUrl(link.url); }
      catch (error) { throw new ApiError(400, `${param}：${error.publicMessage || '素材链接必须是公开可访问的地址'}`, { code:'invalid_reference', param }); }
    }));
    const loaded = await Promise.all(sources.map((item, index) => (external[index] ? null : loadSource(item))));
    const assets = [];
    try {
      await ensureUserDirs(userId);
      for (const [index, link] of external.entries()) {
        if (!link) continue;
        const createdAt = now();
        const asset = {
          id:`apiref-${randomBytes(12).toString('hex')}`, ownerId:userId, name:link.name || 'API 参考素材', kind:link.kind, mimeType:'', size:0,
          storageName:'', externalUrl:link.url, source:'upload', apiReference:true,
          sourceGenerationId:'', sourceUrl:'', originDeviceId:API_SCOPE.deviceId, originWorkspaceId:API_SCOPE.workspaceId, createdAt, updatedAt:createdAt,
        };
        await saveAsset(userId, asset);
        assets[index] = asset;
      }
      for (const [index, item] of loaded.entries()) {
        if (!item) continue;
        const id = `apiref-${randomBytes(12).toString('hex')}`;
        const createdAt = now();
        const extension = EXTENSIONS[item.mimeType] || '';
        const asset = {
          id, ownerId:userId, name:item.name || `API 参考素材${extension}`, kind:item.kind, mimeType:item.mimeType, size:item.buffer.length,
          sha256:sha256(item.buffer), storageName:`${id}${extension}`, source:'upload', apiReference:true,
          sourceGenerationId:'', sourceUrl:'', originDeviceId:API_SCOPE.deviceId, originWorkspaceId:API_SCOPE.workspaceId, createdAt, updatedAt:createdAt,
        };
        await fs.writeFile(path.join(assetFilesDir(userId), asset.storageName), item.buffer, { mode:0o600 });
        await saveAsset(userId, asset);
        assets[index] = asset;
      }
      // Keep the caller's order: first/last frames depend on it.
      return assets;
    } catch (error) {
      await discardAssets(userId, assets.filter(Boolean));
      throw error;
    }
  }

  async function discardAssets(userId, assets) {
    for (const asset of assets) await deleteAssetRecord(userId, asset).catch(error => console.warn('[api] 参考素材清理失败', { assetId:asset.id, message:error.message }));
  }

  function generationsOf(userId, task) {
    return task.generationIds.map(id => findGeneration(userId, id, API_SCOPE));
  }

  function taskState(userId, task) {
    const generations = generationsOf(userId, task);
    const present = generations.filter(Boolean);
    const terminal = item => ['completed', 'failed'].includes(item?.status);
    const pending = present.filter(item => !terminal(item));
    const completed = present.filter(item => item.status === 'completed');
    const failed = present.filter(item => item.status === 'failed');
    // A task row is written just before its generations are created; a
    // missing generation is still being submitted for a short while.
    const submitting = Date.now() - Date.parse(task.createdAt) < 120_000;
    const missing = submitting ? 0 : generations.length - present.length;
    let status;
    if (submitting && present.length < generations.length) status = 'queued';
    else if (pending.length) status = pending.every(item => item.status === 'queued') && !completed.length ? 'queued' : 'in_progress';
    else status = completed.length ? 'completed' : 'failed';
    const progressValues = present.map(item => item.status === 'completed' || item.status === 'failed' ? 100 : Number.isFinite(Number(item.progress)) ? Math.max(0, Math.min(99, Number(item.progress))) : item.status === 'running' ? 10 : 0);
    const progress = status === 'completed' || status === 'failed' ? 100 : Math.round(progressValues.reduce((sum, value) => sum + value, 0) / Math.max(1, progressValues.length));
    const failure = failed.length ? publicGeneration(failed[0]).failure : null;
    const chargedMicro = present.filter(item => item.creditStatus !== 'refunded').reduce((sum, item) => sum + (Number.isSafeInteger(item.creditCostMicro) ? item.creditCostMicro : 0), 0);
    const finishedAt = status === 'completed' || status === 'failed'
      ? present.map(item => item.finishedAt || item.updatedAt).filter(Boolean).sort().at(-1) || null
      : null;
    let error = null;
    if (status === 'failed') error = { code:failure?.code || 'generation_failed', message:failure ? `${failure.message}。${failure.suggestion}` : '生成失败，本次费用已退回' };
    else if (status === 'completed' && (failed.length || missing)) error = { code:'partial_failure', message:`${failed.length + missing} ${KINDS[task.kind]?.unit || '项'}生成失败，对应费用已退回` };
    return { status, progress, completed, error, credits:chargedMicro / 1_000_000, refunded:status === 'failed' && failed.every(item => item.creditStatus === 'refunded'), finishedAt };
  }

  function baseUrl(req) {
    const configured = String(process.env.API_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
    return `${proto}://${req.headers.host}`;
  }

  function contentUrl(req, userId, task, index, expiresAt) {
    const base = `${baseUrl(req)}/v1/${KINDS[task.kind].path}/${task.id}/content`;
    const params = new URLSearchParams(task.kind === 'video' ? {} : { index:String(index) });
    if (encodeCursor) {
      const expires = Math.min(unix(now()) + LINK_TTL_SECONDS, expiresAt || Infinity);
      params.set('token', encodeCursor(LINK_SCOPE, { u:userId, t:task.id, i:String(index), e:expires }));
    }
    const query = params.toString();
    return query ? `${base}?${query}` : base;
  }

  function videoObject(req, userId, task) {
    const state = taskState(userId, task);
    const completedAt = state.status === 'completed' ? unix(state.finishedAt) : null;
    return {
      id:task.id,
      object:'video',
      model:task.modelId,
      status:state.status,
      progress:state.progress,
      created_at:unix(task.createdAt),
      completed_at:completedAt,
      expires_at:completedAt ? completedAt + RESULT_RETENTION_SECONDS : null,
      seconds:task.params.seconds,
      size:task.params.size,
      aspect_ratio:task.params.aspect_ratio,
      resolution:task.params.resolution,
      mode:task.params.mode,
      credits:state.credits,
      url:state.status === 'completed' ? contentUrl(req, userId, task, 0, completedAt + RESULT_RETENTION_SECONDS) : null,
      error:state.error,
    };
  }

  // What can still be made from one Midjourney picture.
  function pictureAbilities(generation) {
    const { canUpscale4k, canVary } = publicGeneration(generation);
    return { upscalable:Boolean(canUpscale4k), variable:Boolean(canVary) };
  }

  function imageObject(req, userId, task) {
    const state = taskState(userId, task);
    const styled = state.completed.filter(generation => generation.styleReferenceSkipped !== undefined);
    const styleSkipped = styled.length ? styled.some(generation => generation.styleReferenceSkipped) : undefined;
    const completedAt = state.status === 'completed' ? unix(state.finishedAt) : null;
    return {
      id:task.id,
      object:'image',
      model:task.modelId,
      status:state.status,
      progress:state.progress,
      created_at:unix(task.createdAt),
      completed_at:completedAt,
      expires_at:completedAt ? completedAt + RESULT_RETENTION_SECONDS : null,
      n:task.generationIds.length,
      size:task.params.size,
      ...(task.params.quality ? { quality:task.params.quality } : {}),
      ...(task.params.resolution ? { resolution:task.params.resolution } : {}),
      ...(task.params.draft ? { draft:true } : {}),
      ...(task.params.edit ? { edit:true } : {}),
      ...(task.params.mask ? { mask:true } : {}),
      ...(task.params.action ? { action:task.params.action } : {}),
      ...(task.params.direction ? { direction:task.params.direction } : {}),
      ...(task.params.image_id ? { source:{ image_id:task.params.image_id, index:task.params.index } } : {}),
      ...(styleSkipped === undefined ? {} : { style_reference_applied:!styleSkipped }),
      credits:state.credits,
      data:state.completed.map(generation => ({ index:task.generationIds.indexOf(generation.id), url:contentUrl(req, userId, task, task.generationIds.indexOf(generation.id), completedAt ? completedAt + RESULT_RETENTION_SECONDS : null), ...(midjourneyModel(task.modelId) ? pictureAbilities(generation) : {}) })),
      error:state.error,
    };
  }

  function musicObject(req, userId, task) {
    const state = taskState(userId, task);
    const completedAt = state.status === 'completed' ? unix(state.finishedAt) : null;
    const expiresAt = completedAt ? completedAt + RESULT_RETENTION_SECONDS : null;
    return {
      id:task.id,
      object:'music',
      model:task.modelId,
      status:state.status,
      progress:state.progress,
      created_at:unix(task.createdAt),
      completed_at:completedAt,
      expires_at:expiresAt,
      n:task.generationIds.length,
      mode:task.params.mode,
      instrumental:task.params.instrumental,
      ...(task.params.action ? { action:task.params.action } : {}),
      ...(task.params.continue_at !== undefined ? { continue_at:task.params.continue_at } : {}),
      credits:state.credits,
      data:state.completed.map(generation => {
        const index = task.generationIds.indexOf(generation.id);
        const song = publicGeneration(generation);
        return {
          index,
          url:contentUrl(req, userId, task, index, expiresAt),
          title:song.title || null,
          duration:Number.isFinite(Number(song.duration)) && song.duration !== null ? Number(song.duration) : null,
          cover_url:song.musicCoverUrl || null,
        };
      }).sort((a, b) => a.index - b.index),
      error:state.error,
    };
  }

  // Written lyrics are text and are returned inline; nothing to download.
  function lyricsDrafts(task, state) {
    const generation = state.completed[0];
    return (Array.isArray(generation?.lyrics) ? generation.lyrics : [])
      .map((item, index) => ({ index, title:String(item?.title || '') || null, text:String(item?.text || '') }))
      .filter(item => item.text);
  }

  function lyricsObject(req, userId, task) {
    const state = taskState(userId, task);
    return {
      id:task.id,
      object:'music.lyrics',
      status:state.status,
      progress:state.progress,
      created_at:unix(task.createdAt),
      completed_at:state.status === 'completed' ? unix(state.finishedAt) : null,
      prompt:task.params.prompt,
      credits:state.credits,
      data:lyricsDrafts(task, state),
      error:state.error,
    };
  }

  const objectFor = (req, userId, task) => task.kind === 'video' ? videoObject(req, userId, task)
    : task.kind === 'music' ? musicObject(req, userId, task)
      : task.kind === 'lyrics' ? lyricsObject(req, userId, task)
        : imageObject(req, userId, task);

  function submissionError(result) {
    const data = result.data || {};
    const message = String(data.error || '请求无法处理');
    if (result.status === 402) return new ApiError(429, message, { code:'insufficient_quota', type:'insufficient_quota' });
    if (data.code === 'AGENT_BUDGET_EXCEEDED') return new ApiError(429, '已达到该 API 密钥的额度上限，请在控制台调整额度', { code:'key_quota_exceeded', type:'insufficient_quota' });
    if (data.code === 'IDEMPOTENCY_KEY_REUSED') return new ApiError(409, '同一个 Idempotency-Key 不能用于不同请求', { code:'idempotency_key_reused' });
    if (result.status === 503) return new ApiError(503, message, { code:'model_unavailable', type:'server_error' });
    if (result.status >= 500) return new ApiError(result.status, message, { code:'server_error', type:'server_error' });
    return new ApiError(result.status === 409 ? 409 : 400, message, { code:result.status === 409 ? 'conflict' : 'invalid_parameter' });
  }

  function idempotencyKeyOf(req) {
    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    if (idempotencyKey && (idempotencyKey.length > 200 || /[\u0000-\u001f]/.test(idempotencyKey))) throw new ApiError(400, 'Idempotency-Key 需为 1–200 个可见字符', { code:'invalid_parameter' });
    return idempotencyKey;
  }

  const requestIdFor = (userId, idempotencyKey) => idempotencyKey
    ? `api${sha256(`${userId}:${idempotencyKey}`).slice(0, 40)}`
    : `api${randomBytes(16).toString('hex')}`;

  // Charges against the key's own limit when it has one; one at a time per key.
  function withinKeyLimit(key, submit) {
    if (key.creditLimitMicro === null) return submit(Infinity);
    return withKeyLock(key.id, () => {
      const remaining = key.creditLimitMicro - repo.keyUsageMicro(key.id);
      if (remaining <= 0) return { status:409, data:{ error:'已达到该 API 密钥的额度上限', code:'AGENT_BUDGET_EXCEEDED' } };
      return submit(remaining);
    });
  }

  // What a request on one finished picture makes: an enlarged copy, or four new pictures.
  const FOLLOW_UPS = {
    upscale:{
      hashKind:'image-4k', unfinished:'图片还在生成中，完成后才能超分',
      unsupported:['UPSCALE_NOT_SUPPORTED', '这张图片不支持 4K 超分，请使用查询结果中 upscalable 为 true 的图片', 'upscale_not_supported'],
      submit:options => submitImage4k(options).then(created => ({ ...created, tasks:[created.task] })),
      params:() => ({ resolution:'4k' }),
    },
    ...Object.fromEntries([['vary', '变体'], ['pan', '平移']].map(([kind, label]) => [kind, {
      hashKind:`image-${kind}`, unfinished:`图片还在生成中，完成后才能做${label}`,
      unsupported:['ACTION_NOT_SUPPORTED', kind === 'pan' ? '这张图片不支持平移，可以改做变体，或换一张图片' : '这张图片不支持变体，请使用查询结果中 variable 为 true 的图片', 'action_not_supported'],
      submit:(options, input, requestId) => submitMidjourneyAction({ ...options, kind, direction:input.direction, requestId }),
      params:([lead], input) => ({ resolution:lead.midjourneyOptions.resolution, action:kind, ...(input.direction ? { direction:input.direction } : {}) }),
    }])),
  };

  // Works on one picture of a finished image task. The result is a new image
  // task, so it is queried, downloaded and deleted like any other.
  async function createImageFollowUp(req, res, ctx, kind) {
    const followUp = FOLLOW_UPS[kind];
    const { user, key } = ctx.auth;
    limitRate(createLimiter, key.id);
    const body = await readBody(req);
    if (kind === 'upscale') ctx.modelId = IMAGE_4K_MODEL_ID;
    let input;
    try { input = normalizeImageFollowUpRequest(body, kind); }
    catch (error) { throw new ApiError(error.statusCode || 400, error.message, { code:error.apiCode || 'invalid_parameter', param:error.apiParam || null }); }
    const idempotencyKey = idempotencyKeyOf(req);
    const requestHash = sha256(JSON.stringify({ kind:followUp.hashKind, input }));
    const replay = () => {
      const existing = idempotencyKey ? repo.findTaskByIdempotencyKey(user.id, idempotencyKey) : null;
      if (existing && existing.requestHash !== requestHash) throw new ApiError(409, '同一个 Idempotency-Key 不能用于不同请求', { code:'idempotency_key_reused' });
      return existing;
    };
    const send = task => {
      ctx.taskId = task.id;
      return sendApiJson(res, 200, objectFor(req, user.id, task));
    };
    const repeated = replay();
    if (repeated) return send(repeated);
    const source = findOwnTask(user.id, input.imageId, 'image');
    if (kind !== 'upscale') ctx.modelId = source.modelId;
    const generationId = source.generationIds[input.index];
    if (!generationId) throw new ApiError(400, `index 需为 0–${source.generationIds.length - 1} 的整数`, { code:'invalid_parameter', param:'index' });
    const sourceStatus = findGeneration(user.id, generationId, API_SCOPE)?.status;
    if (['queued', 'running'].includes(sourceStatus)) throw new ApiError(409, followUp.unfinished, { code:'task_not_completed' });
    const requestId = requestIdFor(user.id, idempotencyKey);
    const taskId = `${KINDS.image.prefix}_${requestId.slice(3, 35)}`;
    let created;
    const result = await withinKeyLimit(key, async maxCostMicro => {
      try {
        created = await followUp.submit({ user, scope:API_SCOPE, sourceGenerationId:generationId, maxCostMicro, taskExtras:{ apiTaskId:taskId, apiKeyId:key.id } }, input, requestId);
        return { status:202, data:created.tasks[0] };
      } catch (error) {
        if (!error.statusCode) throw error;
        return { status:error.statusCode, data:{ error:error.message, code:error.code } };
      }
    });
    if (result.status >= 400) {
      const [refusal, message, code] = followUp.unsupported;
      if (result.data.code === refusal) throw new ApiError(400, message, { code, param:'image_id' });
      throw submissionError(result);
    }
    // The same picture is enlarged only once; a repeat returns the first task.
    const [lead] = created.tasks;
    const existing = created.existing && repo.findTask(user.id, lead.apiTaskId);
    if (existing) return send(existing);
    const task = {
      id:lead.apiTaskId, userId:user.id, keyId:key.id, kind:'image', modelId:lead.modelId, requestId, idempotencyKey:idempotencyKey || null, requestHash,
      generationIds:created.tasks.map(item => item.id), params:{ size:lead.size || source.params.size, ...followUp.params(created.tasks, input), image_id:source.id, index:input.index }, createdAt:now(),
    };
    try { repo.createTask(task); }
    catch (error) {
      const winner = replay() || repo.findTask(user.id, task.id);
      if (!winner) throw error;
      return send(winner);
    }
    if (!created.existing) ctx.costMicro = Number(lead.creditCostMicro || 0);
    return send(task);
  }

  async function createLyrics(req, res, ctx) {
    const { user, key } = ctx.auth;
    limitRate(createLimiter, key.id);
    const body = await readBody(req);
    ctx.modelId = 'suno-lyrics';
    let normalized;
    try { normalized = normalizeLyricsRequest(body); }
    catch (error) { throw new ApiError(error.statusCode || 400, error.message, { code:error.apiCode || 'invalid_parameter', param:error.apiParam || null }); }
    const idempotencyKey = idempotencyKeyOf(req);
    const requestHash = sha256(JSON.stringify({ kind:'lyrics', input:normalized }));
    if (idempotencyKey) {
      const existing = repo.findTaskByIdempotencyKey(user.id, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash || existing.kind !== 'lyrics') throw new ApiError(409, '同一个 Idempotency-Key 不能用于不同请求', { code:'idempotency_key_reused' });
        ctx.taskId = existing.id;
        return sendApiJson(res, 200, objectFor(req, user.id, existing));
      }
    }
    const requestId = requestIdFor(user.id, idempotencyKey);
    const generationId = generationRequestFingerprint({ type:'lyrics', userId:user.id, scope:API_SCOPE, requestId });
    const taskId = `${KINDS.lyrics.prefix}_${requestId.slice(3, 35)}`;
    ctx.taskId = taskId;
    const task = { id:taskId, userId:user.id, keyId:key.id, kind:'lyrics', modelId:'suno-lyrics', requestId, idempotencyKey:idempotencyKey || null, requestHash, generationIds:[generationId], params:{ prompt:normalized.prompt }, createdAt:now() };
    try { repo.createTask(task); }
    catch (error) {
      const existing = idempotencyKey ? repo.findTaskByIdempotencyKey(user.id, idempotencyKey) : null;
      if (existing) return sendApiJson(res, 200, objectFor(req, user.id, existing));
      throw error;
    }
    let result;
    try {
      result = await withinKeyLimit(key, async maxCostMicro => {
        const created = await submitLyrics({ user, scope:API_SCOPE, id:generationId, prompt:normalized.prompt, maxCostMicro, taskExtras:{ apiTaskId:taskId, apiKeyId:key.id } });
        return created.error ? { status:created.status, data:{ error:created.error, code:created.code } } : { status:202, data:created.task };
      });
    } catch (error) {
      repo.removeTask(user.id, taskId);
      throw error;
    }
    if (result.status >= 400) {
      repo.removeTask(user.id, taskId);
      throw submissionError(result);
    }
    ctx.costMicro = Number(result.data.creditCostMicro || 0);
    return sendApiJson(res, 200, objectFor(req, user.id, task));
  }

  async function createTask(req, res, kind, ctx, { requireImage = false } = {}) {
    const { user, key } = ctx.auth;
    limitRate(createLimiter, key.id);
    const body = await readBody(req);
    const modelId = String(body.model || '').trim();
    if (!modelId) throw new ApiError(400, '请提供 model', { code:'invalid_parameter', param:'model' });
    ctx.modelId = modelId.slice(0, 80);
    const catalog = apiCatalog();
    const model = catalog.find(item => item.id === modelId);
    if (!model) throw new ApiError(404, `模型 ${modelId} 不存在或暂不可用，可通过 GET /v1/models 查看可用模型`, { code:'model_not_found', param:'model' });
    if (model.type !== kind) throw new ApiError(400, `${model.name} 是${KINDS[model.type]?.label || ''}模型，请使用 ${model.endpoints[0]}`, { code:'invalid_model_for_endpoint', param:'model' });

    const style = kind === 'image' && midjourneyModel(model.id) ? styleReferences(body) : { codes:[], images:[] };
    if (kind === 'image' && !midjourneyModel(model.id) && listOf(body.style_reference).length) throw new ApiError(400, 'style_reference 仅支持 Midjourney 模型', { code:'invalid_parameter', param:'style_reference' });
    let sources = referenceSources(body, kind);
    const masks = kind === 'image' && midjourneyModel(model.id) ? listOf(body.mask) : [];
    if (masks.length > 1) throw new ApiError(400, 'mask 只能提供 1 张', { code:'invalid_parameter', param:'mask' });
    if (masks.length && !requireImage) throw new ApiError(400, 'mask 仅用于 /v1/images/edits', { code:'invalid_parameter', param:'mask' });
    if (requireImage && sources.length <= style.images.length) throw new ApiError(400, '请提供参考图 image', { code:'invalid_parameter', param:'image' });
    const counts = { image:0, video:0, audio:0 };
    for (const item of sources) counts[item.slot]++;
    let normalized;
    try {
      normalized = kind === 'image' ? normalizeImageRequest(model, body, { referenceCount:counts.image - style.images.length, styleReferenceCount:style.images.length, styleCodes:style.codes, masked:masks.length > 0 })
        : kind === 'music' ? normalizeMusicRequest(model, body)
          : normalizeVideoRequest(model, body, { referenceCounts:counts });
    } catch (error) {
      throw new ApiError(error.statusCode || 400, error.message, { code:error.apiCode || 'invalid_parameter', param:error.apiParam || null });
    }

    const idempotencyKey = idempotencyKeyOf(req);
    const requestHash = sha256(JSON.stringify({ kind, input:normalized.input, references:sources.map(item => [item.slot, sourceFingerprint(item.source)]), ...(masks.length ? { mask:sourceFingerprint(masks[0]) } : {}) }));
    if (idempotencyKey) {
      const existing = repo.findTaskByIdempotencyKey(user.id, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash || existing.kind !== kind) throw new ApiError(409, '同一个 Idempotency-Key 不能用于不同请求', { code:'idempotency_key_reused' });
        ctx.taskId = existing.id;
        return sendApiJson(res, 200, objectFor(req, user.id, existing));
      }
    }

    if (masks.length) {
      const cut = await maskedPicture(sources[0], { source:masks[0], slot:'image', param:'mask' });
      sources = [cut.source, ...sources.slice(1)];
      // The result has the shape of the picture, whatever size was asked for.
      normalized.input.midjourneyOptions.aspectRatio = normalized.params.size = cut.ratio;
    }

    const requestId = requestIdFor(user.id, idempotencyKey);
    const quantity = Number(normalized.input.quantity || 1);
    // Songs are stored under IDs derived from the request ID (see the music service).
    const generationIds = kind === 'music' ? musicGenerationIds(user.id, requestId, quantity)
      : quantity === 1 ? [requestId] : Array.from({ length:quantity }, (_, index) => `${requestId}-${index + 1}`);
    const taskId = `${KINDS[kind].prefix}_${requestId.slice(3, 35)}`;
    ctx.taskId = taskId;

    const assets = await ingestReferences(user.id, sources, model.id);
    const task = { id:taskId, userId:user.id, keyId:key.id, kind, modelId:model.id, requestId, idempotencyKey:idempotencyKey || null, requestHash, generationIds, params:normalized.params, createdAt:now() };
    try { repo.createTask(task); }
    catch (error) {
      await discardAssets(user.id, assets);
      const existing = idempotencyKey ? repo.findTaskByIdempotencyKey(user.id, idempotencyKey) : null;
      if (existing) return sendApiJson(res, 200, objectFor(req, user.id, existing));
      throw error;
    }

    let result;
    try {
      const submit = maxCostMicro => submitGeneration({
        user, scope:API_SCOPE, headerRequestId:requestId, maxCostMicro,
        input:kind === 'music' && !assets.length ? normalized.input : { ...normalized.input, referenceAssetIds:assets.map(asset => asset.id) },
        taskExtras:{ apiTaskId:taskId, apiKeyId:key.id },
      });
      result = await withinKeyLimit(key, submit);
    } catch (error) {
      repo.removeTask(user.id, taskId);
      await discardAssets(user.id, assets);
      if (error.statusCode && error.statusCode < 500) throw new ApiError(error.statusCode, error.publicMessage || error.message, { code:error.code === 'REFERENCE_NOT_READY' ? 'invalid_reference' : 'invalid_parameter' });
      throw error;
    }
    if (result.status >= 400) {
      repo.removeTask(user.id, taskId);
      await discardAssets(user.id, assets);
      throw submissionError(result);
    }
    const created = [].concat(result.data.tasks || result.data);
    ctx.costMicro = created.reduce((sum, item) => sum + Math.round(Number(item.creditCost || 0) * 1_000_000), 0);
    return sendApiJson(res, 200, objectFor(req, user.id, task));
  }

  function findOwnTask(userId, taskId, kind) {
    const task = repo.findTask(userId, taskId, kind);
    if (!task) throw new ApiError(404, `${KINDS[kind].label}任务 ${taskId} 不存在`, { code:'not_found' });
    return task;
  }

  function listTasks(req, res, url, kind, userId) {
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, 'limit 需为 1–100 的整数', { code:'invalid_parameter', param:'limit' });
    const order = url.searchParams.get('order') || 'desc';
    if (!['asc', 'desc'].includes(order)) throw new ApiError(400, 'order 可选 asc 或 desc', { code:'invalid_parameter', param:'order' });
    let page;
    try { page = repo.listTasks(userId, kind, { limit, after:url.searchParams.get('after') || null, order }); }
    catch (error) { throw new ApiError(400, error.message, { code:'invalid_parameter', param:error.param || null }); }
    const data = page.tasks.map(task => objectFor(req, userId, task));
    return sendApiJson(res, 200, { object:'list', data, first_id:data[0]?.id || null, last_id:data.at(-1)?.id || null, has_more:page.hasMore });
  }

  async function deleteTask(res, userId, task) {
    const generations = generationsOf(userId, task).filter(Boolean);
    if (generations.some(item => activeGenerations.has(item.id) || ['queued', 'running'].includes(item.status))) {
      throw new ApiError(409, '任务仍在生成中，完成后才能删除', { code:'task_in_progress' });
    }
    for (const generation of generations) await hideGenerationForUser(userId, generation);
    repo.markTaskDeleted(userId, task.id);
    return sendApiJson(res, 200, { id:task.id, object:`${task.kind === 'lyrics' ? 'music.lyrics' : task.kind}.deleted`, deleted:true });
  }

  async function sendContent(res, userId, task, index) {
    const state = taskState(userId, task);
    if (state.status !== 'completed') throw new ApiError(409, state.status === 'failed' ? '任务生成失败，没有可下载的内容' : '任务尚未完成，请稍后再试', { code:'task_not_completed' });
    const generationId = task.generationIds[index];
    if (!generationId) throw new ApiError(400, `index 需为 0–${task.generationIds.length - 1}`, { code:'invalid_parameter', param:'index' });
    const generation = findGeneration(userId, generationId, API_SCOPE);
    if (generation?.status !== 'completed' || !generation.assetId) throw new ApiError(404, '这一项没有生成成功，费用已退回', { code:'not_found' });
    const asset = findAsset(userId, generation.assetId, API_SCOPE);
    if (!asset) throw new ApiError(410, '生成结果已过保存期限', { code:'content_expired' });
    const localFile = path.join(assetFilesDir(userId), asset.storageName);
    if (await fs.access(localFile).then(() => true).catch(() => false)) return serveFile(res, localFile, asset.mimeType, 'private, no-store');
    if (asset.objectKey) {
      res.writeHead(302, { Location:await signedAssetUrl(asset.objectKey), 'Cache-Control':'private, no-store' });
      return res.end();
    }
    if (await servePendingGenerationSource(res, asset)) return;
    throw new ApiError(410, '生成结果已过保存期限', { code:'content_expired' });
  }

  // A result link from a task response downloads without an API key.
  async function sendLinkedContent(res, url, ctx, kind, taskId) {
    const invalid = () => new ApiError(403, '下载链接无效或已过期，请重新查询任务获取新链接', { code:'invalid_link', type:'permission_error' });
    let payload;
    try { payload = decodeCursor?.(LINK_SCOPE, url.searchParams.get('token')); } catch { throw invalid(); }
    const index = Number(payload?.i);
    if (!payload || payload.t !== taskId || !Number.isSafeInteger(index) || index < 0 || !(Number(payload.e) > unix(now()))) throw invalid();
    const task = repo.findTask(payload.u, taskId, kind);
    if (!task) throw new ApiError(404, `${KINDS[kind].label}任务 ${taskId} 不存在`, { code:'not_found' });
    ctx.userId = payload.u;
    ctx.taskId = task.id;
    ctx.modelId = task.modelId;
    limitRate(requestLimiter, `link:${payload.u}`);
    return sendContent(res, payload.u, task, index);
  }

  async function dispatch(req, res, url, ctx) {
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const linked = req.method === 'GET' && url.searchParams.has('token') && pathname.match(new RegExp(`^/v1/(images|videos|music)/${TASK_ID}/content$`));
    if (linked) return sendLinkedContent(res, url, ctx, KIND_BY_PATH[linked[1]], linked[2]);
    ctx.auth = authenticate(req);
    ctx.userId = ctx.auth.user.id;
    ctx.keyId = ctx.auth.key.id;
    limitRate(requestLimiter, ctx.keyId);
    const userId = ctx.userId;

    if (pathname === '/v1/models' && req.method === 'GET') {
      return sendApiJson(res, 200, { object:'list', data:apiCatalog().map(publicModelObject) });
    }
    const modelMatch = pathname.match(/^\/v1\/models\/(.+)$/);
    if (modelMatch && req.method === 'GET') {
      const id = decodeURIComponent(modelMatch[1]);
      const model = apiCatalog().find(item => item.id === id);
      if (!model) throw new ApiError(404, `模型 ${id} 不存在或暂不可用`, { code:'model_not_found' });
      return sendApiJson(res, 200, model);
    }
    if (pathname === '/v1/images/generations' && req.method === 'POST') return createTask(req, res, 'image', ctx);
    const followUp = pathname.match(/^\/v1\/images\/(upscale|vary|pan)$/);
    if (followUp && req.method === 'POST') return createImageFollowUp(req, res, ctx, followUp[1]);
    if (pathname === '/v1/images/edits' && req.method === 'POST') return createTask(req, res, 'image', ctx, { requireImage:true });
    if (pathname === '/v1/videos' && req.method === 'POST') return createTask(req, res, 'video', ctx);
    if (pathname === '/v1/images' && req.method === 'GET') return listTasks(req, res, url, 'image', userId);
    if (pathname === '/v1/videos' && req.method === 'GET') return listTasks(req, res, url, 'video', userId);
    if (pathname === '/v1/music/lyrics' && req.method === 'POST') return createLyrics(req, res, ctx);
    if (pathname === '/v1/music/lyrics' && req.method === 'GET') return listTasks(req, res, url, 'lyrics', userId);
    const lyricsMatch = pathname.match(new RegExp(`^/v1/music/lyrics/${TASK_ID}$`));
    if (lyricsMatch && ['GET', 'DELETE'].includes(req.method)) {
      const task = findOwnTask(userId, lyricsMatch[1], 'lyrics');
      ctx.taskId = task.id;
      ctx.modelId = task.modelId;
      return req.method === 'GET' ? sendApiJson(res, 200, objectFor(req, userId, task)) : deleteTask(res, userId, task);
    }
    if (pathname === '/v1/music' && req.method === 'POST') return createTask(req, res, 'music', ctx);
    if (pathname === '/v1/music' && req.method === 'GET') return listTasks(req, res, url, 'music', userId);

    const taskMatch = pathname.match(new RegExp(`^/v1/(images|videos|music)/${TASK_ID}(/content)?$`));
    if (taskMatch) {
      const kind = KIND_BY_PATH[taskMatch[1]];
      const task = findOwnTask(userId, taskMatch[2], kind);
      ctx.taskId = task.id;
      ctx.modelId = task.modelId;
      if (taskMatch[3] && req.method === 'GET') {
        const variant = url.searchParams.get('variant');
        if (kind === 'video' && variant && variant !== 'video') throw new ApiError(400, '目前只提供视频文件下载', { code:'invalid_parameter', param:'variant' });
        const index = kind === 'video' ? 0 : Number(url.searchParams.get('index') || 0);
        if (!Number.isSafeInteger(index) || index < 0) throw new ApiError(400, 'index 需为非负整数', { code:'invalid_parameter', param:'index' });
        return sendContent(res, userId, task, index);
      }
      if (!taskMatch[3] && req.method === 'GET') return sendApiJson(res, 200, objectFor(req, userId, task));
      if (!taskMatch[3] && req.method === 'DELETE') return deleteTask(res, userId, task);
    }
    if (/^\/v1\/(models|images|videos|music)(\/|$)/.test(pathname)) throw new ApiError(405, `不支持 ${req.method} ${pathname}`, { code:'method_not_allowed' });
    throw new ApiError(404, `接口 ${req.method} ${pathname} 不存在`, { code:'unknown_endpoint' });
  }

  async function handle(req, res, url) {
    if (url.pathname !== '/v1' && !url.pathname.startsWith('/v1/')) return false;
    setCors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return true; }
    const startedAt = Date.now();
    const ctx = { userId:null, keyId:null, modelId:null, taskId:null, costMicro:0, errorCode:null, errorMessage:null };
    res.once('finish', () => {
      if (!ctx.userId || (req.method === 'GET' && res.statusCode < 400)) return;
      try {
        repo.insertLog({
          userId:ctx.userId, keyId:ctx.keyId, requestId:String(res.getHeader('X-Request-Id') || ''), method:req.method, path:url.pathname,
          modelId:ctx.modelId, taskId:ctx.taskId, statusCode:res.statusCode, errorCode:ctx.errorCode, errorMessage:ctx.errorMessage,
          costMicro:res.statusCode < 400 ? ctx.costMicro : 0, latencyMs:Date.now() - startedAt, clientIp:clientIp(req),
        });
      } catch (error) { console.error('[api] 调用日志写入失败', error.message); }
    });
    try {
      await dispatch(req, res, url, ctx);
    } catch (error) {
      if (res.headersSent) { res.end(); return true; }
      if (error instanceof ApiError) sendApiError(res, error, ctx);
      else {
        const status = Number(error.statusCode) || 500;
        if (status >= 500) console.error('[api] 请求失败', { path:url.pathname, message:error.message });
        const message = status >= 500 ? '服务暂时不可用，请稍后重试' : String(error.publicMessage || error.message || '请求无法处理');
        sendApiError(res, new ApiError(status, message, { code:status >= 500 ? 'server_error' : 'invalid_request', type:status >= 500 ? 'server_error' : null }), ctx);
      }
    }
    return true;
  }

  // Reference files sent to the API are only needed while a task prepares
  // its inputs; remove them a day later unless a task still uses them.
  async function sweepReferences({ olderThanMs = 24 * 3600_000, activeAssetIds = () => [] } = {}) {
    const before = new Date(Date.now() - olderThanMs).toISOString();
    const inUse = new Set(activeAssetIds());
    let removed = 0;
    for (const row of repo.staleReferenceAssets(before)) {
      if (inUse.has(row.id)) continue;
      const asset = findAsset(row.userId, row.id);
      if (!asset) continue;
      await deleteAssetRecord(row.userId, asset).then(() => { removed++; }).catch(error => console.warn('[api] 过期参考素材删除失败', { assetId:row.id, message:error.message }));
    }
    return removed;
  }

  function taskStatus(userId, taskId) {
    const task = repo.findTask(userId, taskId);
    if (!task) return null;
    const state = taskState(userId, task);
    return { status:state.status, credits:state.credits, refunded:state.refunded };
  }

  // Console view of one task: the same state the API reports, plus which
  // result files can still be opened.
  function consoleTask(userId, task) {
    const state = taskState(userId, task);
    const completedAt = state.status === 'completed' ? state.finishedAt : null;
    if (task.kind === 'lyrics') {
      const drafts = lyricsDrafts(task, state);
      return {
        id:task.id, kind:task.kind, model:task.modelId, keyId:task.keyId, requestId:task.requestId,
        status:state.status, progress:state.progress, credits:state.credits, refunded:state.refunded, error:state.error,
        params:task.params, createdAt:task.createdAt, completedAt, expiresAt:null, expired:false,
        outputs:drafts.length ? drafts.map(item => ({ ...item, ready:true, mediaType:'lyrics' })) : [{ index:0, ready:false, mediaType:'lyrics' }],
      };
    }
    const outputs = task.generationIds.map((generationId, index) => {
      const generation = state.completed.find(item => item.id === generationId);
      const output = { index, ready:Boolean(generation?.assetId), mediaType:task.kind };
      if (task.kind === 'music' && generation?.title) output.title = String(generation.title).slice(0, 80);
      return output;
    });
    const expiresAt = completedAt ? new Date(Date.parse(completedAt) + RESULT_RETENTION_SECONDS * 1000).toISOString() : null;
    return {
      id:task.id, kind:task.kind, model:task.modelId, keyId:task.keyId, requestId:task.requestId,
      status:state.status, progress:state.progress, credits:state.credits, refunded:state.refunded, error:state.error,
      params:task.params, createdAt:task.createdAt, completedAt, expiresAt,
      expired:Boolean(expiresAt && Date.parse(expiresAt) <= Date.now()),
      outputs,
    };
  }

  // Sends one result file to a signed-in console user. Errors carry the
  // API's status code and message so the console can show them as they are.
  async function sendTaskContent(res, userId, taskId, index) {
    const task = repo.findTask(userId, taskId);
    if (!task) throw new ApiError(404, '任务不存在', { code:'not_found' });
    return sendContent(res, userId, task, index);
  }

  return Object.assign(handle, { sweepReferences, taskStatus, consoleTask, sendTaskContent });
}
