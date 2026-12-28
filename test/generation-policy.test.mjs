import test from 'node:test';
import assert from 'node:assert/strict';
import { createGenerationJobPolicy } from '../jobs/generation-policy.mjs';

const policy = createGenerationJobPolicy({
  imagePollIntervalMs: 10,
  oaiPollIntervalMs: 20,
  autodlPollIntervalMs: 30,
  ttapiPollIntervalMs: 40,
  cntcnPollIntervalMs: 50,
  defaultPollIntervalMs: 60,
  recoverySweepMs: 70,
  archiveRescheduleMs: 100,
  providerTaskIdDeadline: task => task.deadline,
});

test('generation job policy chooses provider intervals without side effects', () => {
  assert.equal(policy.pollInterval({ type: 'image', provider: 'duomi' }), 10);
  assert.equal(policy.pollInterval({ type: 'image', provider: 'tuzi' }), 10);
  assert.equal(policy.pollInterval({ type: 'image', provider: 'yk', imageRouteId: 'img-gpt-image-2-6-yk' }), 10);
  assert.equal(policy.pollInterval({ provider: 'oai' }), 20);
  assert.equal(policy.pollInterval({ provider: 'autodl' }), 30);
  assert.equal(policy.pollInterval({ provider: 'ttapi' }), 40);
  assert.equal(policy.pollInterval({ provider: 'cntcn' }), 50);
  assert.equal(policy.pollInterval({ provider: 'duomi', type: 'video' }), 8_000);
  assert.equal(policy.pollInterval({ provider: 'other' }), 60);
});

test('generation job policy keeps recovery kind and bounded backoff deterministic', () => {
  assert.equal(policy.recoveryKind({musicUploadId:'audio-1'}), 'poll');
  assert.equal(policy.recoveryKind({ archivePending: true, providerTaskId: 'task' }), 'archive');
  assert.equal(policy.recoveryKind({ submissionUncertain: true }), 'reconcile_submission');
  assert.equal(policy.recoveryKind({ providerTaskId: 'task' }), 'poll');
  assert.equal(policy.recoveryKind({}), 'generation');
  assert.equal(policy.nextRunAt({ localDeliveryDeadlineAt:'1970-01-01T00:00:01.500Z' }, 'archive', 1_000), 1_500);
  assert.equal(policy.nextRunAt({ localDeliveryDeadlineAt:'1970-01-01T00:00:00.500Z' }, 'archive', 1_000), 1_000);
  assert.equal(policy.nextRunAt({ archiveFailureCount: 2, localDeliveryDeadlineAt:'1970-01-01T00:00:10.000Z' }, 'archive', 1_000), 1_100);
  assert.equal(policy.nextRunAt({ pollFailureCount: 2, provider: 'oai' }, 'poll', 1_000), 1_080);
  assert.equal(policy.nextRunAt({ deadline: 1_234 }, 'reconcile_submission', 1_000), 1_234);
});

test('explicit generation retries wait five seconds instead of the recovery sweep', () => {
  for (const type of ['image', 'video']) {
    for (const generationRetryCount of [1, 2, 3]) {
      const task = { type, status:'queued', generationRetryCount, providerTaskId:'' };
      assert.equal(policy.nextRunAt(task, policy.recoveryKind(task), 1_000), 6_000);
    }
  }
  assert.equal(policy.nextRunAt({ status:'queued' }, 'generation', 1_000), 1_070);
  assert.equal(policy.nextRunAt({ status:'running', generationRetryCount:1, provider:'oai' }, 'poll', 1_000), 1_020);
});

test('a rate-limited job waits longer each time, and not at all longer once it has moved', () => {
  const at = (attempts, random = 0) => createGenerationJobPolicy({ providerTaskIdDeadline:() => 0, random:() => random })
    .nextRunAt({ status:'queued', generationRetryCount:attempts.length, imageRouteId:'relax', generationAttempts:attempts }, 'generation', 0);
  const busy = { busy:true, imageRouteId:'relax' };
  assert.equal(at([busy]), 8_000);
  assert.equal(at([busy], 1), 12_000);
  assert.equal(at([busy, busy]), 15_000);
  assert.equal(at([{ ...busy, imageRouteId:'other' }]), 5_000);
  assert.equal(at([{ imageRouteId:'relax' }]), 5_000);
});

test('a result that cannot be downloaded is tried again soon, then less and less often', () => {
  const minutes = createGenerationJobPolicy({ archiveRescheduleMs:5 * 60_000, providerTaskIdDeadline:() => 0 });
  const waits = Array.from({ length:9 }, (_, index) => minutes.nextRunAt({ archivePending:true, archiveFailureCount:index + 1 }, 'archive', 0) / 60_000);
  assert.deepEqual(waits, [0.5, 1, 2, 5, 10, 20, 40, 60, 60]);
});
