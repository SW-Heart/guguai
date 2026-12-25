// People also type Midjourney parameters with one dash ("-raw -s 250"), which
// Midjourney refuses. Only a known name in front of a value that fits it counts,
// so "close-up", "- raw wood" or a list of "-soft light" lines stay descriptions.
// --draft, --edit and --thinking change the price or what is drawn and still
// need both dashes.
const END = '(?=[\\s,，。;；]|$)';
const SINGLE = new RegExp(`(^|\\s)-(?=(?:${[
  `(?:s|stylize|c|chaos|q|quality|w|weird|seed|iw|sw|exp|v|version|niji|r|repeat|ow|cw|stop)\\s+\\d+(?:\\.\\d+)?${END}`,
  `(?:ar|aspect)\\s+\\d+(?:\\.\\d+)?:\\d+(?:\\.\\d+)?${END}`,
  '(?:sref|oref|cref)\\s+https?://',
  `sref\\s+(?:\\d{1,20}(?:::\\d+(?:\\.\\d+)?)?|random)${END}`,
  // A style code has a digit in it; without one it may be an ordinary word.
  `(?:p|profile)\\s+(?=[a-z]*\\d)[a-z0-9]{4,40}(?:::\\d+(?:\\.\\d+)?)?${END}`,
  `style\\s+raw${END}`,
  // Nothing but parameters may follow a switch.
  '(?:raw|tile|hd|fast|relax|turbo)(?=\\s*$|\\s+(?:-{1,2}|[—–])[a-z])',
  // Takes everything up to the next parameter, so only on the last line.
  'no[ \\t]+[^\\s-][^\\n]*\\s*$',
].join('|')}))`, 'gi');

/** Writes those dashes as "—", which is read like "--"; the length stays the same. */
export const withParameterDashes = prompt => String(prompt || '').replace(SINGLE, '$1—');
