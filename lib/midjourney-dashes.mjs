// People also type Midjourney parameters with one dash ("-raw -s 250") or three
// ("---no text"), which Midjourney refuses. Only a known name in front of a value that fits it counts,
// so "close-up", "- raw wood" or a list of "-soft light" lines stay descriptions.
// --draft, --edit and --thinking change the price or what is drawn and still
// need exactly two dashes.
const END = '(?=[\\s,，。;；]|$)';
const TYPED = new RegExp(`(^|\\s)([-—–]+)(?=(?:${[
  `(?:s|stylize|c|chaos|q|quality|w|weird|seed|iw|sw|exp|v|version|niji|r|repeat|ow|cw|stop)\\s+\\d+(?:\\.\\d+)?${END}`,
  `(?:ar|aspect)\\s+\\d+(?:\\.\\d+)?:\\d+(?:\\.\\d+)?${END}`,
  '(?:sref|oref|cref)\\s+https?://',
  `sref\\s+(?:\\d{1,20}(?:::\\d+(?:\\.\\d+)?)?|random)${END}`,
  // A style code has a digit in it; without one it may be an ordinary word.
  `(?:p|profile)\\s+(?=[a-z]*\\d)[a-z0-9]{4,40}(?:::\\d+(?:\\.\\d+)?)?${END}`,
  `style\\s+raw${END}`,
  // Nothing but parameters may follow a switch.
  '(?:raw|tile|hd|fast|relax|turbo)(?=\\s*$|\\s+[-—–]+[a-z])',
  // Takes everything up to the next parameter, so only on the last line.
  'no[ \\t]+[^\\s-][^\\n]*\\s*$',
].join('|')}))`, 'gi');

/** Writes those dashes as "—", which is read like "--"; spaces keep the length the same. */
export const withParameterDashes = prompt => String(prompt || '').replace(TYPED, (match, before, dashes) => `${before}${'—'.padStart(dashes.length)}`);

/**
 * Puts a space behind a single dash stuck to the front of a word that is not
 * in English letters ("девочка -лицо"). No parameter is called that, but
 * Midjourney takes it for one and refuses the prompt.
 */
export const withoutWordDashes = text => String(text || '').replace(/(^|\s)([-—–])(?=\p{L})(?![a-z])/giu, '$1$2 ');
