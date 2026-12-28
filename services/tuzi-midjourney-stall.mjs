// Now and then Tuzi accepts Midjourney jobs and draws none of them, in any
// mode, until its own queue moves again. While that lasts, new jobs go to the
// other channels. It ends when one of the waiting jobs starts, or when Tuzi
// finishes any job. Kept in memory: after a restart the next stuck job says so again.
export const TUZI_STALL_TRIAL_MS = 15 * 60_000;
export const TUZI_STALL_PROBE_MS = 30_000;
const WATCHED_JOBS = 5;

export function createTuziMidjourneyStall({ nowMs = Date.now, onRecovered = () => {} } = {}) {
  let jobs = [];
  let models = new Set();
  let active = false;
  let trialAt = 0;
  const recover = () => {
    if (!active) return false;
    jobs = [];
    models = new Set();
    active = false;
    onRecovered();
    return true;
  };
  return Object.freeze({
    active:() => active,
    /** A job Tuzi took but never started. Returns true when this begins a stall. */
    report(task) {
      const began = !active;
      active = true;
      trialAt = nowMs() + TUZI_STALL_TRIAL_MS;
      models.add(task.modelId);
      // A copy: the task itself moves on to another channel.
      jobs = [...jobs.filter(job => job.providerTaskId !== task.providerTaskId), { ...task }].slice(-WATCHED_JOBS);
      return began;
    },
    /** Tuzi may drop the waiting jobs for good, so now and then one new job tries it. */
    claimTrial() {
      if (!active || nowMs() < trialAt) return false;
      trialAt = nowMs() + TUZI_STALL_TRIAL_MS;
      return true;
    },
    /** A finished job of a version that was stuck: Tuzi draws again. */
    completed(modelId) { return models.has(modelId) && recover(); },
    /** Asks about the waiting jobs; readState answers 'waiting', 'started' or 'gone'. */
    async probe(readState) {
      if (!active) return false;
      const watched = jobs;
      const states = await Promise.all(watched.map(job => Promise.resolve().then(() => readState(job)).catch(() => 'waiting')));
      if (states.includes('started')) return recover();
      const gone = new Set(watched.filter((job, index) => states[index] === 'gone').map(job => job.providerTaskId));
      jobs = jobs.filter(job => !gone.has(job.providerTaskId));
      return false;
    },
  });
}
