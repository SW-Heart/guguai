import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Some channels answer only once the picture is ready and give no task ID, so
// a restart in the middle loses the result. Before a deployment this file asks
// the running server not to begin new generations; they stay queued and start
// after the restart. It expires by itself, so an abandoned deployment can
// never leave the site without generations. Once the last picture is drawn,
// saves: true also keeps finished results waiting, so that none is being cut up
// or stored when the server stops. A restart would not lose those, only delay them.
const holdFile = dataDir => path.join(dataDir, 'generation-hold.json');

export function setGenerationHold(dataDir, durationMs, now = Date.now(), { saves = false } = {}) {
  const file = holdFile(dataDir);
  writeFileSync(`${file}.tmp`, JSON.stringify({ expiresAt:now + durationMs, saves }));
  renameSync(`${file}.tmp`, file);
}

export function clearGenerationHold(dataDir) {
  rmSync(holdFile(dataDir), { force:true });
}

/** What a deployment keeps waiting: new generations, and saving finished results. */
export function generationHoldState(dataDir, now = Date.now()) {
  try {
    const { expiresAt, saves } = JSON.parse(readFileSync(holdFile(dataDir), 'utf8'));
    const active = Number(expiresAt) > now;
    return { generations:active, saves:active && saves === true };
  } catch { return { generations:false, saves:false }; }
}

export function generationHoldActive(dataDir, now = Date.now()) {
  return generationHoldState(dataDir, now).generations;
}

/** Whether stopping the server now would lose this generation. */
export function lostByRestart(task) {
  return Boolean(task) && ['queued', 'running'].includes(task.status)
    && !task.providerTaskId && !task.sourceUrl && !task.archivePending;
}

// Audio jobs note when they submitted; without the note they simply carry on.
const AUDIO_SUBMISSION_MARKS = ['speechStartedAt', 'musicStartedAt', 'lyricsStartedAt'];

/**
 * Readies a generation the previous server process left unfinished for one more
 * submission. The charge and the retry count stay as they are, so channels
 * with idempotency keys return the original job instead of a second one.
 */
export function prepareInterruptedResubmission(task, serverStartedAt, at = new Date().toISOString()) {
  const audio = ['audio', 'lyrics'].includes(task.type);
  if (task.status !== 'running' || !lostByRestart(task) || task.submissionUncertain || task.resubmittedAfterRestartAt
    || !(Date.parse(task.attemptStartedAt) < serverStartedAt)
    || (audio && !AUDIO_SUBMISSION_MARKS.some(mark => task[mark]))) return false;
  if (audio) for (const mark of AUDIO_SUBMISSION_MARKS) delete task[mark];
  Object.assign(task, { resubmittedAfterRestartAt:at, interruptedAttemptStartedAt:task.attemptStartedAt, error:'', finishedAt:null, progress:null });
  return true;
}
