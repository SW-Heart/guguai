import path from 'node:path';

// Four at a time, results in order. Work already started ends before an error is passed on.
async function inParallel(items, work) {
  const results = new Array(items.length);
  let next = 0, failure = null;
  await Promise.all(Array.from({ length:Math.min(4, items.length) }, async () => {
    while (!failure && next < items.length) {
      const index = next++;
      try { results[index] = await work(items[index], index); } catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return results;
}

export function createMediaArchiveService({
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
  download,
  put,
  remove,
  splitImage,
  finishImages,
  statFile,
  now,
}) {
  async function prepareGenerationAsset(userId, task, result) {
    const assetId = task.assetId || `generation-${task.id}`;
    const extension = generationAssetExtension(task);
    const existing = findAsset(userId, assetId);
    if (existing?.sourceGenerationId === task.id && existing.objectKey) return existing;
    const asset = {
      ...(existing || {}),
      id: assetId,
      ownerId: userId,
      name: existing?.name || generationAssetName(task, extension),
      kind: task.type,
      mimeType: existing?.mimeType || (task.type === 'image' ? 'image/png' : 'video/mp4'),
      size: Number(existing?.size) || 0,
      storageName: existing?.storageName || `${assetId}${extension}`,
      source: 'generation',
      sourceGenerationId: task.id,
      originDeviceId: String(task.originDeviceId || ''),
      originWorkspaceId: String(task.originWorkspaceId || ''),
      sourceUrl: result.url,
      sourceRequiresAuth: Boolean(result.requiresAuth),
      deliveryStatus: existing?.deliveryStatus === 'local_ready' ? 'local_ready' : 'awaiting_local',
      remoteStatus: existing?.objectKey ? 'ready' : 'pending',
      createdAt: existing?.createdAt || now(),
      updatedAt: now(),
    };
    await saveAsset(userId, asset);
    return asset;
  }

  async function archiveGenerationResult(userId, task, resultUrl, overrides = {}) {
    const downloadFile = overrides.download || download;
    const putFile = overrides.put || put;
    const removeFile = overrides.remove || remove;
    const leaseGuard = overrides.leaseGuard;
    assertGenerationJobLease(task, leaseGuard);
    const assetId = task.assetId || `generation-${task.id}`;
    const existing = findAsset(userId, assetId);
    if (existing?.sourceGenerationId === task.id && existing.objectKey) {
      task.assetId = assetId;
      task.status = 'completed';
      task.error = '';
      return;
    }
    if (existing?.deliveryStatus === 'local_ready' || findGeneration(userId, task.id)?.localReadyAt) return;
    return withMediaTempDir(`generation-${task.id}`, async jobDir => {
      const extension = generationAssetExtension(task);
      const storageName = `${assetId}${extension}`;
      const localFile = path.join(jobDir, storageName);
      const saved = await downloadFile(resultUrl, localFile, 4, { headers:generationSourceHeaders(task, resultUrl), kind:task.type });
      assertGenerationJobLease(task, leaseGuard);
      const beforeUpload = findAsset(userId, assetId);
      const currentTask = findGeneration(userId, task.id);
      if (beforeUpload?.deliveryStatus === 'local_ready' || currentTask?.localReadyAt) return;
      const objectKey = beforeUpload?.objectKey || assetObjectKey(userId, storageName);
      await putFile(objectKey, localFile, saved.contentType);
      try { assertGenerationJobLease(task, leaseGuard); }
      catch (error) {
        if (!beforeUpload?.objectKey) await removeFile(objectKey).catch(cleanupError => console.warn('[generation] 清理失效租约对象失败', { generationId:task.id, message:cleanupError.message }));
        throw error;
      }
      const latest = findAsset(userId, assetId);
      const latestTask = findGeneration(userId, task.id);
      const asset = {
        ...(latest || beforeUpload || existing || {}),
        id: assetId,
        ownerId: userId,
        name: latest?.name || beforeUpload?.name || existing?.name || generationAssetName(task, extension),
        kind: task.type,
        mimeType: saved.contentType,
        size: saved.size,
        ...(saved.sha256 ? { sha256:saved.sha256 } : {}),
        storageName,
        source: 'generation',
        sourceGenerationId: task.id,
        sourceUrl: resultUrl,
        sourceRequiresAuth: Boolean(task.sourceRequiresAuth),
        originDeviceId: String(task.originDeviceId || ''),
        originWorkspaceId: String(task.originWorkspaceId || ''),
        deliveryStatus: latest?.deliveryStatus === 'local_ready' || latestTask?.localReadyAt ? 'local_ready' : 'remote_backed_up',
        remoteStatus: 'ready',
        objectKey,
        objectUploadedAt: now(),
        createdAt: latest?.createdAt || beforeUpload?.createdAt || existing?.createdAt || now(),
        updatedAt: now(),
      };
      try { saveGenerationAsset(userId, asset, task, leaseGuard); }
      catch (error) {
        if (error.code === 'GENERATION_JOB_LEASE_LOST' && !beforeUpload?.objectKey) await removeFile(objectKey).catch(cleanupError => console.warn('[generation] 清理失效租约对象失败', { generationId:task.id, message:cleanupError.message }));
        throw error;
      }
      task.assetId = assetId;
      task.status = 'completed';
      task.error = '';
    });
  }

  async function archiveMidjourneyGridResult(userId, tasks, resultUrl, overrides = {}) {
    const orderedTasks = [...new Set(Array.isArray(tasks) ? tasks : [])]
      .filter(task => task?.id)
      .sort((left, right) => Number(left.midjourneyOutputIndex || 0) - Number(right.midjourneyOutputIndex || 0));
    const leadTask = orderedTasks[0];
    if (!leadTask || orderedTasks.length < 4) throw new Error('Midjourney 输出任务不完整，无法拆分图片');
    if (typeof splitImage !== 'function') throw new Error('当前环境未配置 Midjourney 图片拆分组件');
    if (typeof statFile !== 'function') throw new Error('当前环境未配置图片文件信息读取组件');
    const downloadFile = overrides.download || download;
    const putFile = overrides.put || put;
    const removeFile = overrides.remove || remove;
    const leaseGuard = overrides.leaseGuard;
    assertGenerationJobLease(leadTask, leaseGuard);
    const imageUrls = Array.isArray(leadTask.midjourneyImageUrls) && leadTask.midjourneyImageUrls.length === orderedTasks.length
      ? leadTask.midjourneyImageUrls : [];
    return withMediaTempDir(`midjourney-grid-${leadTask.id}`, async jobDir => {
      const outputFiles = orderedTasks.map((task, index) => path.join(jobDir, `${task.id}-${index + 1}.png`));
      let singlesReady = false;
      if (imageUrls.length) {
        // 单图是原始分辨率（高清模式为 2K），拼图只是缩略预览；单图拿不到时再退回切拼图。
        try {
          await inParallel(imageUrls, (imageUrl, index) => downloadFile(imageUrl, outputFiles[index], 3, { headers:generationSourceHeaders(leadTask, imageUrl), kind:'image' }));
          singlesReady = true;
        } catch (error) {
          // Only a group of four has a grid to fall back on.
          if (orderedTasks.length !== 4) throw error;
          console.warn('[generation] Midjourney 单图下载失败，改为拆分拼图', { generationId:leadTask.id, message:error.message });
        }
      }
      if (!singlesReady) {
        if (orderedTasks.length !== 4) throw new Error('图片任务返回的图片不完整');
        const compositeFile = path.join(jobDir, `${leadTask.id}-composite`);
        await downloadFile(resultUrl, compositeFile, 4, { headers:generationSourceHeaders(leadTask, resultUrl), kind:'image' });
        await splitImage(compositeFile, outputFiles);
      }
      await finishImages?.(userId, leadTask, outputFiles, jobDir);
      return inParallel(orderedTasks, async (outputTask, index) => {
        assertGenerationJobLease(leadTask, leaseGuard);
        const assetId = outputTask.assetId || `generation-${outputTask.id}`;
        const existing = findAsset(userId, assetId);
        if (existing?.sourceGenerationId === outputTask.id && existing.objectKey) {
          return existing;
        }
        const storageName = `${assetId}.png`;
        const objectKey = existing?.objectKey || assetObjectKey(userId, storageName);
        await putFile(objectKey, outputFiles[index], 'image/png');
        try { assertGenerationJobLease(leadTask, leaseGuard); }
        catch (error) {
          if (!existing?.objectKey) await removeFile(objectKey).catch(cleanupError => console.warn('[generation] 清理失效租约对象失败', { generationId:outputTask.id, message:cleanupError.message }));
          throw error;
        }
        const fileInfo = await statFile(outputFiles[index]);
        if (!Number(fileInfo?.size)) throw new Error('Midjourney 切图结果为空');
        const latest = findAsset(userId, assetId);
        const asset = {
          ...(latest || existing || {}),
          id: assetId,
          ownerId: userId,
          name: latest?.name || existing?.name || generationAssetName(outputTask, '.png'),
          kind: 'image',
          mimeType: 'image/png',
          size: Number(fileInfo?.size) || 0,
          storageName,
          source: 'generation',
          sourceGenerationId: outputTask.id,
          sourceUrl: '',
          sourceRequiresAuth: false,
          originDeviceId: String(outputTask.originDeviceId || ''),
          originWorkspaceId: String(outputTask.originWorkspaceId || ''),
          deliveryStatus: 'remote_backed_up',
          remoteStatus: 'ready',
          objectKey,
          objectUploadedAt: now(),
          createdAt: latest?.createdAt || existing?.createdAt || now(),
          updatedAt: now(),
        };
        try { saveGenerationAsset(userId, asset, leadTask, leaseGuard); }
        catch (error) {
          if (error.code === 'GENERATION_JOB_LEASE_LOST' && !existing?.objectKey) await removeFile(objectKey).catch(cleanupError => console.warn('[generation] 清理失效租约对象失败', { generationId:outputTask.id, message:cleanupError.message }));
          throw error;
        }
        return asset;
      });
    });
  }

  return Object.freeze({ prepareGenerationAsset, archiveGenerationResult, archiveMidjourneyGridResult });
}
