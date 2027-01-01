import { excludedRanges, scanPromptRisk } from './prompt-precheck.mjs';

// Taking words out of a description is only for wording that trips a review by
// accident. What a description says about age is never touched, and a
// description that may show a minor is always sent, or refused, as written.
const YOUNG = /lolita|\b(?:young|little)\s+(?:girl|boy)s?\b|\baged?\s*(?:[1-9]|1[0-7])\b|\b(?:[1-9]|1[0-7])\s?(?:yo|y\/o)\b/i;
export const mentionsMinor = text => YOUNG.test(String(text || ''))
  || scanPromptRisk(text, { includeOff:true }).hits.some(hit => /(?:^|-)minor/.test(hit.groupId));

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const latin = term => /^[\x20-\x7e]+$/.test(term);
// "nude" takes the hyphen of "nude-toned" and the start of "semi-nude" with it,
// so no stray hyphen is left to be read as a parameter.
const patternOf = term => latin(term)
  ? new RegExp(`(?<![\\p{L}\\p{N}_-])(?:[\\p{L}\\p{N}]+-)*${escaped(term).replace(/\s+/g, '[\\s-]+')}(?:-(?=\\p{L})|(?![\\p{L}\\p{N}_]))`, 'giu')
  : new RegExp(escaped(term), 'giu');

// Links, mentions, parameter names and words to be written in the picture stay as they are.
const keptRanges = text => [...text.matchAll(/https?:\/\/\S+|@[^\s@，。；：！？、,;:!?]+|(?:--|[—–])[a-z]+|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/giu)].map(match => [match.index, match.index + match[0].length]);
const within = (ranges, start, end) => ranges.some(([from, to]) => start < to && end > from);

function matches(text, { words, checkedWords, modelId, excluded }) {
  const found = words.flatMap(word => [...text.matchAll(patternOf(word))].map(match => [match.index, match.index + match[0].length]));
  if (checkedWords.length) {
    const listed = new Set(checkedWords);
    for (const hit of scanPromptRisk(text, { modelId, excluded, includeOff:true }).hits) if (listed.has(hit.term.toLowerCase())) found.push([hit.start, hit.end]);
  }
  return found;
}

/** Where the listed words sit. In a list of things to leave out the whole item goes: "exposed chest" must not become "chest". */
export function filteredRanges(text, { words = [], checkedWords = [], modelId = '', excluded = false } = {}) {
  const source = String(text || '');
  if (!source || (!words.length && !checkedWords.length)) return [];
  const lists = excluded ? [[0, source.length]] : excludedRanges(source);
  const kept = keptRanges(source);
  const ranges = matches(source, { words, checkedWords, modelId, excluded })
    .filter(([start, end]) => !within(kept, start, end))
    .map(([start, end]) => {
      const list = lists.find(([from, to]) => start >= from && end <= to);
      if (!list) return [start, end];
      while (start > list[0] && !/[,，、;；\n]/.test(source[start - 1])) start--;
      while (end < list[1] && !/[,，、;；\n]/.test(source[end])) end++;
      while (/\s/.test(source[end - 1])) end--;
      // One separator goes with the item.
      if (start > list[0]) start--; else if (end < list[1]) end++;
      return [start, end];
    }).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ranges) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** The text without the listed words. */
export function withoutListedWords(text, options) {
  const source = String(text || '');
  const ranges = filteredRanges(source, options);
  if (!ranges.length) return source;
  let result = '', index = 0;
  const join = part => {
    let next = part;
    // Close the gap a word leaves: no double spaces, no space before a comma, no doubled commas.
    if (/[,，、]\s*$/.test(result) || !result.trim()) next = next.replace(/^\s*[,，、]/, '');
    if (/^[ \t]*(?:[,，、.。;；!！?？]|$)/.test(next)) { result = result.replace(/[ \t]+$/, ''); next = next.replace(/^[ \t]+/, ''); }
    else if (/\s$/.test(result) || !result) next = next.replace(/^[ \t]+/, '');
    result += next;
  };
  for (const [start, end] of ranges) {
    if (index) join(source.slice(index, start)); else result = source.slice(0, start);
    index = end;
  }
  join(source.slice(index));
  // An exclusion list left empty must not leave "--no" behind.
  return result.replace(/\s*(?:--|[—–])no\s*(?=\s(?:--|[—–])[a-z]|$)/gi, '').replace(/[ \t]*[,，、]\s*$/, '').trim();
}
