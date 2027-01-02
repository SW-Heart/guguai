// Our own Midjourney account draws without limit in relax, three jobs at a time, and has
// 15 hours of fast time a month. Jobs start in relax. Fast only helps a standard group out
// when relax has a line, from a share of the time left for each day until the account renews.
export const RELAX_SLOTS = 3;
/** Longer than this and a standard group goes to fast mode, while today's share lasts. */
export const FAST_AFTER_WAIT_SECONDS = 30;
/** Longer than this and a job goes to the other channels. */
export const LEAVE_AFTER_WAIT_SECONDS = 180;
/** What a standard group uses up; a 2K one takes 2.4 minutes and never goes to fast (January 2027). */
export const FAST_MINUTES_PER_GROUP = 1;
// Average times in relax (January 2027). 4K copies and variations are always drawn in relax, whatever was asked for.
const SECONDS = { '1k':83, '2k':108, '4k':125, change:105 };
// A job past its average is taken to need this much longer.
const OVERDUE_SECONDS = 15;
const DAY_MS = 86_400_000;
const BEIJING_MS = 8 * 3_600_000;

/** How long a new job would wait in relax. jobs: { kind, sinceMs } of the unfinished ones. */
export function relaxWaitSeconds(jobs, nowMs) {
  const freeIn = Array(RELAX_SLOTS).fill(0);
  [...jobs].sort((a, b) => a.sinceMs - b.sinceMs).forEach((job, index) => {
    const slot = freeIn.indexOf(Math.min(...freeIn));
    const seconds = SECONDS[job.kind] || SECONDS['1k'];
    // The oldest ones are being drawn; the rest have not started.
    freeIn[slot] += index < RELAX_SLOTS ? Math.max(OVERDUE_SECONDS, seconds - (nowMs - job.sinceMs) / 1000) : seconds;
  });
  return Math.min(...freeIn);
}

/** Minutes of fast time still to be used today (Beijing time): what was left this morning, spread over the days to go. */
export function fastMinutesLeftToday({ remainingMinutes, usedTodayMinutes, renewAt }, nowMs) {
  if (nowMs >= renewAt) return 0;
  const dayStart = Math.floor((nowMs + BEIJING_MS) / DAY_MS) * DAY_MS - BEIJING_MS;
  const share = (remainingMinutes + usedTodayMinutes) / Math.max(1, (renewAt - dayStart) / DAY_MS);
  return Math.min(remainingMinutes, share - usedTodayMinutes);
}

export function createOwnMidjourneyPace({ unfinishedJobs, nowMs = Date.now }) {
  let fastTime = null;
  // Groups sent to fast mode since the gateway was last asked.
  let sentMinutes = 0;
  return Object.freeze({
    waitSeconds:() => relaxWaitSeconds(unfinishedJobs(), nowMs()),
    /** False while the time left is unknown. */
    fastAllowed:() => Boolean(fastTime) && fastMinutesLeftToday(fastTime, nowMs()) - sentMinutes >= FAST_MINUTES_PER_GROUP,
    sentToFast() { sentMinutes += FAST_MINUTES_PER_GROUP; },
    update(value) {
      fastTime = value && ['remainingMinutes', 'usedTodayMinutes', 'renewAt'].every(key => Number.isFinite(value[key])) ? value : null;
      sentMinutes = 0;
    },
  });
}
