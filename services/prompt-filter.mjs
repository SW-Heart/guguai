import { refusedPromptWords } from '../lib/generation-failure-code.mjs';
import { filteredRanges, mentionsMinor, withoutListedWords } from '../lib/prompt-filter.mjs';
import { imageRouteModel } from '../lib/image-routes.mjs';
import { excludedRanges } from '../lib/prompt-precheck.mjs';
import { addPromptFilterWord, listPromptFilterWords, setPromptFilterWordEnabled } from '../repositories/prompt-filter.mjs';
import { listPromptPrecheckEvents } from '../repositories/prompt-precheck.mjs';

// A channel's own list only counts for that channel: Tuzi draws "steam bath"
// and "exposed cables", which TTAPI refuses.
const channelScope = provider => `channel:${provider}`;
const modelFamily = modelId => /^midjourney/.test(modelId || '') ? 'midjourney' : String(modelId || '');
const modelScope = modelId => `model:${modelFamily(modelId)}`;
// Refused by name up to December 30, 2026, before the list kept itself.
const FIRST_WORDS = [
  ...['nude', 'sultry', 'bath', 'big chest', 'camisole', 'exposed', 'crotch', 'barefoot'].map(term => ({ term, scope:channelScope('ttapi') })),
  ...['nude', 'sultry'].map(term => ({ term, scope:channelScope('apilio') })),
];
const APILIO_WORDING = /敏感词|社区政策/;
const MAX_ROUNDS = 3;

// The things to leave out say nothing about who is in the picture ("--no child").
function describesMinor(prompt) {
  const text = String(prompt || '');
  let shown = '', index = 0;
  for (const [from, to] of excludedRanges(text)) { shown += text.slice(index, from); index = to; }
  return mentionsMinor(shown + text.slice(index));
}

/**
 * The list of words taken out of image descriptions. It grows by itself: from
 * words a channel names when it refuses a description, and from words the
 * pre-submit check marks.
 */
export function createPromptFilter({ isImageModel, log = console } = {}) {
  let cached = null, started = false;
  // The first use fills an empty list with what is already known.
  function start() {
    if (started) return;
    started = true;
    if (listPromptFilterWords().length) return;
    for (const entry of FIRST_WORDS) add({ ...entry, source:'channel' });
    for (const event of listPromptPrecheckEvents({ limit:20_000 })) addChecked(event);
  }
  const add = entry => {
    start();
    if (Array.from(entry.term).length < 2 || mentionsMinor(entry.term)) return false;
    const added = addPromptFilterWord(entry);
    if (added) { cached = null; log.info('[prompt-filter] word added', entry); }
    return added;
  };
  const addChecked = ({ modelId, hits }) => {
    if (!isImageModel(modelId)) return;
    for (const hit of hits) {
      // Words that only matter together, and clothing in the list of things to leave out, have rules of their own.
      if (hit.combo || hit.groupId === 'mj-excluded-clothing' || /(?:^|-)minor/.test(hit.groupId)) continue;
      add({ term:String(hit.term).trim().toLowerCase(), scope:modelScope(modelId), source:'check' });
    }
  };
  function words() {
    if (cached) return cached;
    start();
    cached = new Map();
    for (const row of listPromptFilterWords()) if (row.enabled) cached.set(row.scope, [...(cached.get(row.scope) || []), row.term]);
    return cached;
  }
  const optionsFor = (modelId, provider) => ({ modelId, checkedWords:words().get(modelScope(modelId)) || [], words:provider ? words().get(channelScope(provider)) || [] : [] });

  function filtered(task) {
    const same = { prompt:task.prompt, negativePrompt:task.midjourneyOptions?.negativePrompt };
    // A problem with the list is never a reason to fail a paid job.
    try { return listedWordsRemoved(task, same); }
    catch (error) { log.error('[prompt-filter] sent as written', { generationId:task.id, error:error.message }); return same; }
  }
  function listedWordsRemoved(task, same) {
    // Follow-ups on a finished picture never send its description.
    if (task.midjourneyAction || task.image4k || task.upscale || describesMinor(task.prompt)) return same;
    const options = optionsFor(task.modelId, task.provider);
    const prompt = withoutListedWords(task.prompt, options);
    // Nothing left to draw: let the channel answer to what was written.
    return { prompt:prompt || task.prompt, negativePrompt:same.negativePrompt && withoutListedWords(same.negativePrompt, { ...options, excluded:true }) };
  }

  /** Adds the words a channel named in a refusal; true when that changes what it would be sent. */
  function learnRefusal(task, error) {
    const written = [task.prompt, task.midjourneyOptions?.negativePrompt].filter(Boolean).join('\n');
    const named = refusedPromptWords(error?.message, written);
    if (!named.length || !task.provider) return false;
    const refusedByApilio = (task.generationAttempts || []).some(attempt => attempt.provider === 'apilio' && APILIO_WORDING.test(attempt.error || ''));
    let added = false;
    for (const word of named) {
      const term = word.toLowerCase();
      added = add({ term, scope:channelScope(task.provider), source:'channel' }) || added;
      // Apilio refuses without naming the word; the next channel just did.
      if (refusedByApilio) add({ term, scope:channelScope('apilio'), source:'channel' });
    }
    return added;
  }

  /** Sends a job without the listed words; the task itself keeps the description as written. */
  async function send(task, create) {
    for (let round = 1; ; round++) {
      const text = filtered(task);
      const changed = text.prompt !== task.prompt || text.negativePrompt !== task.midjourneyOptions?.negativePrompt;
      const options = changed && task.midjourneyOptions ? { ...task.midjourneyOptions, negativePrompt:text.negativePrompt } : task.midjourneyOptions;
      const sent = changed ? new Proxy(task, { get:(target, key) => key === 'prompt' ? text.prompt : key === 'midjourneyOptions' ? options : Reflect.get(target, key) }) : task;
      try { return await create(sent); }
      catch (error) {
        // Only a refused submission is sent again: it was never accepted, so nothing is drawn or paid twice.
        if (round >= MAX_ROUNDS || error.submissionUncertain || error.providerTaskId || task.providerTaskId || !learnRefusal(task, error)) throw error;
        const next = filtered(task);
        if (next.prompt === text.prompt && next.negativePrompt === text.negativePrompt) throw error;
        log.warn('[prompt-filter] sent again without the refused words', { generationId:task.id, provider:task.provider });
      }
    }
  }

  /** Words that are taken out anyway need no warning. */
  function withoutFilteredHits(prompt, result, { modelId, excluded = false }) {
    if (!result.hits.length || !isImageModel(modelId) || (!excluded && describesMinor(prompt))) return result;
    const ranges = filteredRanges(prompt, { ...optionsFor(modelId), excluded });
    const hits = result.hits.filter(hit => hit.combo || !ranges.some(([from, to]) => hit.start >= from && hit.end <= to));
    const count = level => hits.filter(hit => hit.level === level).length;
    return { ...result, hits, counts:{ banned:count('banned'), suspect:count('suspect') } };
  }

  return {
    send, learnRefusal, withoutFilteredHits,
    learnChecked:addChecked,
    list() { words(); return listPromptFilterWords(); },
    setEnabled(entry) { const changed = setPromptFilterWordEnabled(entry); cached = null; return changed; },
  };
}

export const promptFilter = createPromptFilter({ isImageModel:modelId => Boolean(imageRouteModel(modelId)) });
