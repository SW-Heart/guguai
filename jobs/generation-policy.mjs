const earlyArchiveRetryMs = [30_000, 60_000, 120_000];

export function createGenerationJobPolicy({
  imagePollIntervalMs,
  oaiPollIntervalMs,
  autodlPollIntervalMs,
  ttapiPollIntervalMs,
  cntcnPollIntervalMs,
  duomiPollIntervalMs = 8_000,
  videoUpscalePollIntervalMs = 10_000,
  defaultPollIntervalMs,
  recoverySweepMs,
  archiveRescheduleMs,
  providerTaskIdDeadline,
  random = Math.random,
} = {}) {
  const dependencies = { imagePollIntervalMs, oaiPollIntervalMs, autodlPollIntervalMs, ttapiPollIntervalMs, cntcnPollIntervalMs, duomiPollIntervalMs, videoUpscalePollIntervalMs, defaultPollIntervalMs, recoverySweepMs, archiveRescheduleMs, providerTaskIdDeadline };
  for (const [name, dependency] of Object.entries(dependencies)) {
    if (typeof dependency !== 'function' && !['imagePollIntervalMs', 'oaiPollIntervalMs', 'autodlPollIntervalMs', 'ttapiPollIntervalMs', 'cntcnPollIntervalMs', 'duomiPollIntervalMs', 'videoUpscalePollIntervalMs', 'defaultPollIntervalMs', 'recoverySweepMs', 'archiveRescheduleMs'].includes(name)) throw new TypeError(`生成任务策略缺少 ${name} 依赖`);
  }

  function pollInterval(task) {
    if (task?.type === 'image' && ['duomi', 'tuzi', 'yk', 'ttapi', 'apilio', 'ephone', 'mjapi'].includes(task.provider)) return imagePollIntervalMs;
    if (task?.provider === 'oai') return oaiPollIntervalMs;
    if (task?.provider === 'autodl') return autodlPollIntervalMs;
    if (task?.provider === 'ttapi') return ttapiPollIntervalMs;
    if (task?.provider === 'cntcn' || task?.routeId) return task?.routeId ? 10_000 : cntcnPollIntervalMs;
    if (task?.provider === 'duomi') return duomiPollIntervalMs;
    if (task?.provider === 'aliyun-vsr') return videoUpscalePollIntervalMs;
    return defaultPollIntervalMs;
  }
  // A channel that asked to slow down is left alone for longer each time. Jobs
  // refused together are spread out so they do not all return at once.
  function busyWaitMs(task) {
    const attempts = task.generationAttempts || [];
    if (!attempts.at(-1)?.busy || attempts.at(-1).imageRouteId !== task.imageRouteId) return 0;
    const waitMs = attempts.filter(attempt => attempt.busy && attempt.imageRouteId === task.imageRouteId).length > 1 ? 15_000 : 8_000;
    return Math.round(waitMs * (1 + random() * 0.5));
  }
  function nextRunAt(task, kind, at = Date.now()) {
    if (kind === 'generation' && task?.status === 'queued' && Number(task.generationRetryCount) > 0) return Math.max(at + (busyWaitMs(task) || 5_000), Date.parse(task.retryNotBefore || '') || 0);
    if (kind === 'reconcile_submission') return providerTaskIdDeadline(task);
    if (kind === 'archive') {
      const failures = Math.max(0, Number(task?.archiveFailureCount) || 0);
      if (!failures) {
        const deadline = Date.parse(task?.localDeliveryDeadlineAt || '');
        return Math.max(at, Number.isFinite(deadline) ? deadline : at);
      }
      // Result links often fail only briefly and may expire, so the first few
      // tries come soon; after that the wait grows up to an hour.
      const early = earlyArchiveRetryMs[failures - 1];
      if (early) return at + Math.min(early, archiveRescheduleMs);
      return at + Math.min(archiveRescheduleMs * 2 ** Math.min(failures - earlyArchiveRetryMs.length - 1, 4), 60 * 60_000);
    }
    if (kind === 'poll') {
      const failures = Math.max(0, Number(task?.pollFailureCount) || 0);
      return Math.max(at + Math.min(pollInterval(task) * 2 ** Math.min(failures, 3), 60_000), Number(task?.providerNextPollAt) || 0);
    }
    return at + recoverySweepMs;
  }
  function recoveryKind(task) {
    if (task?.archivePending) return 'archive';
    if (task?.submissionUncertain && !task?.providerTaskId) return 'reconcile_submission';
    if (task?.providerTaskId || task?.musicUploadId) return 'poll';
    return 'generation';
  }
  return { pollInterval, nextRunAt, recoveryKind };
}
