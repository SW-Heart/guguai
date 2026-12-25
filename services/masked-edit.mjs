import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { midjourneyModel } from '../lib/midjourney-models.mjs';
import { cutOutMask } from './image-mask.mjs';

// The cut-out picture is an input of the job, not a work of the user: kept in
// a workspace of its own, it never shows up in a library or reaches a device.
export const MASKED_EDIT_SCOPE = Object.freeze({ deviceId:'masked-edit', workspaceId:'masked-edit' });
export const MASKED_EDIT_BODY_LIMIT = 12_000_000;

const refuse = message => { throw Object.assign(new Error(message), { statusCode:400 }); };
const decoded = value => Buffer.from(String(value || '').replace(/^data:image\/[\w.+-]+;base64,/, ''), 'base64');

/** Redraws the area painted in the client: checks it, stores the cut-out picture and submits the job. */
export function createMaskedEditService({ submitGeneration, saveAsset, deleteAssetRecord, ensureUserDirs, assetFilesDir, findGenerationRequest, safeId, now }) {
  return async function create({ user, scope, input }) {
    const requestId = String(input.requestId || '');
    if (!/^[\w-]{8,72}$/.test(requestId)) refuse('请求无效，请刷新后重试');
    if (!midjourneyModel(input.modelId)) refuse('请选择要使用的模型');
    const prompt = String(input.prompt || '').trim();
    if (!prompt) refuse('请写下想改成什么');
    const image = decoded(input.image), mask = decoded(input.mask);
    let cut;
    try { cut = await cutOutMask(image, mask); }
    catch (error) {
      if (error.statusCode !== 400) throw error;
      refuse(error.apiParam === 'mask' ? '请涂出要重画的部分，并留出不需要改的部分' : '这张图片暂时不能局部重画，请换一张图片');
    }
    // The same request always names the same picture, so sending it again is recognised and charged once.
    const id = `maskref-${createHash('sha256').update(JSON.stringify([user.id, requestId])).update(cut.buffer).digest('hex').slice(0, 32)}`;
    const known = Boolean(findGenerationRequest(user.id, requestId));
    const storageName = `${id}.png`, createdAt = now();
    const asset = {
      id, ownerId:user.id, name:'局部重画原图.png', kind:'image', mimeType:'image/png', size:cut.buffer.length,
      sha256:createHash('sha256').update(cut.buffer).digest('hex'), storageName, source:'upload',
      // Removed a day later together with the files sent to the open platform.
      apiReference:true, sourceGenerationId:'', sourceUrl:'', originDeviceId:MASKED_EDIT_SCOPE.deviceId, originWorkspaceId:MASKED_EDIT_SCOPE.workspaceId, createdAt, updatedAt:createdAt,
    };
    if (!known) {
      await ensureUserDirs(user.id);
      await fs.writeFile(path.join(assetFilesDir(user.id), storageName), cut.buffer, { mode:0o600 });
      await saveAsset(user.id, asset);
    }
    const discard = async () => {
      // Another copy of this request may have been accepted meanwhile and needs the picture.
      if (!known && !findGenerationRequest(user.id, requestId)) await deleteAssetRecord(user.id, asset).catch(error => console.warn('[masked-edit] 原图清理失败', { assetId:id, message:error.message }));
    };
    try {
      const result = await submitGeneration({
        user, scope, headerRequestId:requestId, precheck:true, referenceScope:MASKED_EDIT_SCOPE,
        input:{
          type:'image', modelId:input.modelId, prompt, quantity:4, referenceAssetIds:[id],
          midjourneyOptions:{ masked:true, aspectRatio:cut.ratio },
          precheckSource:'image', precheckConfirmed:input.precheckConfirmed, precheckOutcome:input.precheckOutcome,
        },
        taskExtras:{ referenceScope:MASKED_EDIT_SCOPE, maskedSource:{ assetId:safeId(input.sourceAssetId), generationId:safeId(input.sourceGenerationId) } },
      });
      if (result.status >= 400) await discard();
      return result;
    } catch (error) { await discard(); throw error; }
  };
}
