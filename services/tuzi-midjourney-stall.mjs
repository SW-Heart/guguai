// Now and then Tuzi accepts Midjourney jobs and draws none of them, in any
// mode, until its own queue moves again. While that lasts, new jobs go to the
// other channels. It ends when one of the waiting jobs starts, or when Tuzi
// finishes any job. Refusing every submission with a server error (503, December
// 2026) counts as the same thing. Kept in memory: after a restart the next stuck job says so again.
export const TUZI_STALL_TRIAL_MS = 15 * 60_000;
export const TUZI_STALL_PROBE_MS = 30_000;
// An outage usually ends sooner than a stuck queue, and a refused trial costs a job only seconds.
export const TUZI_OUTAGE_TRIAL_MS = 5 * 60_000;
export const TUZI_OUTAGE_REFUSALS = 3;
const OUTAGE_WINDOW_MS = 5 * 60_000;
const WATCHED_JOBS = 5;

/** Tuzi's server turned a new Midjourney job away: nothing to do with the job itself. */
export function tuziRefusedService(task, error) {
  return task?.provider === 'tuzi' && !task.providerTaskId && !task.midjourneyAction && !task.image4k && !error?.submissionUncertain && Number(error?.upstreamStatus) >= 500;
}

export function createTuziMidjourneyStall({ nowMs = Date.now, onRecovered = () => {} } = {}) {
  let jobs = [];
  let models = new Set();
  let active = false;
  let trialAt = 0;
  let trialMs = TUZI_STALL_TRIAL_MS;
  let refusals = [];
  const recover = () => {
    refusals = [];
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
      trialMs = TUZI_STALL_TRIAL_MS;
      trialAt = nowMs() + trialMs;
      models.add(task.modelId);
      // A copy: the task itself moves on to another channel.
      jobs = [...jobs.filter(job => job.providerTaskId !== task.providerTaskId), { ...task }].slice(-WATCHED_JOBS);
      return began;
    },
    /** A job Tuzi's server turned away. Returns true when this begins a stall: several in a row, none finished between. */
    refused() {
      refusals = [...refusals.filter(at => nowMs() - at < OUTAGE_WINDOW_MS), nowMs()].slice(-TUZI_OUTAGE_REFUSALS);
      if (active || refusals.length < TUZI_OUTAGE_REFUSALS) return false;
      active = true;
      trialMs = TUZI_OUTAGE_TRIAL_MS;
      trialAt = nowMs() + trialMs;
      return true;
    },
    /** Tuzi answers again, if only to say it is busy: an outage is over, a stuck queue may not be. */
    answered() { return active && !models.size && recover(); },
    /** Tuzi may drop the waiting jobs for good, so now and then one new job tries it. */
    claimTrial() {
      if (!active || nowMs() < trialAt) return false;
      trialAt = nowMs() + trialMs;
      return true;
    },
    /** A finished job of a version that was stuck, or of any version after an outage: Tuzi draws again. */
    completed(modelId) {
      refusals = [];
      return (models.has(modelId) || !models.size) && recover();
    },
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
