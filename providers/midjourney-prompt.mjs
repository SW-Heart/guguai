import { withoutStyledClothing } from '../lib/midjourney-exclusions.mjs';
import { withoutWordDashes, withParameterDashes } from '../lib/midjourney-dashes.mjs';
import { midjourneyEditModelId, midjourneyModel } from '../lib/midjourney-models.mjs';

// Midjourney 提示词组装，各线路共用，保证换线路后出图参数一致。
// 用户可以把参数手写在描述里：能用的和表单设置合并成一份，当前模型用不了
// 或由系统决定的去掉，不认识的原样提交。兼容输入法把 -- 变成破折号，以及少写或多写减号的情况。
const PARAM = /(?:^|\s)(?:--|[—–])([a-z]+)(?=\s|$)/gi;
const NUMBER = /^\d+(?:\.\d+)?$/;
const URL_VALUE = /^https?:\/\/\S+$/i;
const STYLE_VALUE = /^(?:https?:\/\/\S+|\d{1,20}(?:::\d+(?:\.\d+)?)?|random)$/i;
// A weight typed apart from its link or code: "https://… ::1.6".
const SPACED_WEIGHT = /^::\d+(?:\.\d+)?[,，。;；]*$/;
const PROFILE_VALUE = /^[a-z0-9]{4,40}(?:::\d+(?:\.\d+)?)?$/i;

const ALIASES = { aspect:'ar', stylize:'s', chaos:'c', quality:'q', weird:'w', p:'profile', version:'v', r:'repeat' };
// 有对应设置项的数值参数：default 是设置项的默认值，手写的值只在设置项保持默认时生效。
const NUMERIC = {
  c:{ option:'chaos', default:0, max:100 },
  q:{ option:'quality', default:1, max:4 },
  s:{ option:'stylize', default:100, max:1000 },
  w:{ option:'weird', default:0, max:3000 },
  seed:{ option:'seed', default:'', max:4_294_967_295 },
  iw:{ option:'imageWeight', default:1, max:3 },
  sw:{ option:'styleWeight', default:100, max:1000 },
  exp:{ option:'exp', default:0, max:100 },
};
// 一律去掉的参数，以及它后面属于它的值。画幅、版本、清晰度和速度由选项或线路
// 决定（--hd 影响价格，--repeat 会多画几组）；其余在 V8.2、V9、Niji 8 上都会被拒绝。
const DROPPED = {
  ar:/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/, v:NUMBER, niji:NUMBER, repeat:NUMBER, hd:null, fast:null, relax:null, turbo:null,
  oref:URL_VALUE, ow:NUMBER, cref:URL_VALUE, cw:NUMBER, stop:NUMBER,
  video:null, motion:/^(?:low|high)$/i, loop:null, end:URL_VALUE, bs:NUMBER,
  stealth:null, public:null, preview:null,
};
// Whether a word right after --thinking belongs to it or already describes the picture.
const THINKING_VALUE = /^(?:\d+|low|medium|high|max)$/i;
const SWITCHES = new Set(['tile', 'raw', 'draft']);

/** Splits a description into its text and the Midjourney parameters typed into it. */
export function parseMidjourneyPrompt(value) {
  const source = withParameterDashes(value);
  const matches = [...source.matchAll(PARAM)];
  const words = [source.slice(0, matches[0]?.index ?? source.length)];
  const typed = { numbers:{}, switches:new Set(), styles:[], profiles:[], edit:false, edits:[], negative:[], thinking:[], other:[] };
  matches.forEach((match, index) => {
    const name = ALIASES[match[1].toLowerCase()] || match[1].toLowerCase();
    const values = source.slice(match.index + match[0].length, matches[index + 1]?.index ?? source.length).split(/\s+/).filter(Boolean);
    const take = (pattern, limit = Infinity) => {
      const taken = [];
      while (taken.length < limit && pattern.test(String(values[0] || '').replace(/[,，。;；]+$/, ''))) {
        let value = values.shift().replace(/[,，。;；]+$/, '');
        if (!value.includes('::') && SPACED_WEIGHT.test(values[0] || '')) {
          const weighted = value + values[0].replace(/[,，。;；]+$/, '');
          if (pattern.test(weighted)) { value = weighted; values.shift(); }
        }
        taken.push(value);
      }
      return taken;
    };
    if (NUMERIC[name]) {
      const [number] = take(NUMBER, 1);
      if (number !== undefined && Number(number) <= NUMERIC[name].max) typed.numbers[name] = Number(number);
    } else if (Object.hasOwn(DROPPED, name)) { if (DROPPED[name]) take(DROPPED[name], URL_VALUE === DROPPED[name] ? Infinity : 1); }
    else if (SWITCHES.has(name)) typed.switches.add(name);
    else if (name === 'style') { if (/^raw$/i.test(take(/^[a-z]+$/i, 1)[0] || '')) typed.switches.add('raw'); }
    else if (name === 'edit') { typed.edit = true; typed.edits.push(...take(URL_VALUE)); }
    else if (name === 'sref') typed.styles.push(...take(STYLE_VALUE));
    // A bare --profile would apply the channel account's own style.
    else if (name === 'profile') typed.profiles.push(...take(PROFILE_VALUE));
    else if (name === 'no') typed.negative.push(values.splice(0).join(' '));
    else if (name === 'thinking') typed.thinking = ['--thinking', ...take(THINKING_VALUE, 1)];
    else typed.other.push([`--${name}`, ...values.splice(0)].join(' '));
    // Words after a parameter's own values still describe the picture.
    words.push(values.join(' '));
  });
  // None of the versions we offer accepts weighted parts (a::2 b::1).
  return { ...typed, text:words.join(' ').replace(/::(?:-?\d+(?:\.\d+)?)?/g, ' ').replace(/\s+/g, ' ').trim() };
}

/** The parameters typed into a description that are sent on, by their short name, as the user spelled them. */
export function typedMidjourneyParameters(value) {
  const names = [...withParameterDashes(value).matchAll(PARAM)].map(match => match[1]);
  return new Map(names.map(name => [canonicalParameter(name), `--${name}`]).filter(([name]) => !Object.hasOwn(DROPPED, name)));
}

export const canonicalParameter = name => ALIASES[name.toLowerCase()] || name.toLowerCase();

/** Whether the job asks for a style reference: an image, a code, or --sref in the description. */
export function hasStyleReference(task) {
  const options = task?.midjourneyOptions || {};
  return Number(options.styleReferenceCount) > 0 || Boolean(options.styleCodes) || parseMidjourneyPrompt(task?.prompt).styles.length > 0;
}

// "Remove the sword": the area is covered already, so naming what was there only draws it again.
const REMOVAL_EN = /\b(?:remove|delete|erase|take away|get rid of)\b.*?(?=[,.;，。；\n]|\b(?:and|then)\s+(?:then\s+)?(?:add|put|replace|draw|make|show|leave|keep|use|turn|change)\b|$)/gi;
const REMOVAL_ZH = /[^,.;，。；\n]{0,20}?(?:去掉|去除|删掉|删除|删去|移除|移走|擦掉|抹掉|消除)[^,.;，。；\n]*?(?=[,.;，。；\n]|(?:并|然后|再)?(?:换成|改成|变成|加上|画上|只留|只保留)|$)/g;
const KEEPS = /(?:不|别|勿|无需)[^,.;，。；\n]{0,12}?(?:去掉|去除|删|移除|移走|擦掉|抹掉|消除)|\b(?:not|don['’]t|never|without)\s+(?:\w+\s+)?(?:remov|delet|eras|tak|get)/i;
const trimmed = text => text.replace(/\s+/g, ' ').replace(/^[\s,.;，。；]+|[\s,.;，。；!！]+$/g, '').replace(/^(?:and|then)\s+/i, '');

/** What to ask for in an area painted over in a flat colour. */
function paintedAreaPrompt(text, color) {
  const wanted = KEEPS.test(text) ? trimmed(text) : trimmed(text.replace(REMOVAL_EN, ' ').replace(REMOVAL_ZH, ' '));
  return `Fill the solid ${color} area with: ${wanted || 'the scene around it, continued naturally as if nothing had been there'}. Keep the rest of the picture exactly the same.`;
}

const list = value => String(value || '').split(/\s+/).filter(Boolean);

/** Reference links first, then the description, then the option flags.
 * Style images are the last styleReferenceCount references of the job;
 * channels that cannot take a style reference draw the picture without it.
 * In an edit the pictures are the characters to keep, not image prompts;
 * with a mask the picture is sent apart from the prompt and sets the shape,
 * unless painted names the flat colour that covers the area to redraw.
 * thinking says whether the channel may be sent --thinking. */
export function midjourneyPrompt(task, allRefs, { styleReferences = false, thinking = true, painted = '' } = {}) {
  const options = task.midjourneyOptions || {};
  const cutOut = options.masked && !painted;
  // Some versions have their edits drawn by another one.
  const model = midjourneyModel(options.edit ? midjourneyEditModelId(task.modelId) : task.modelId);
  const version = options.edit && model ? model.version : options.version;
  const styleStart = allRefs.length - Math.min(allRefs.length, Number(options.styleReferenceCount) || 0);
  const refs = cutOut ? [] : allRefs.slice(0, styleStart).slice(0, 7);
  // The editor stores image mentions as Image1/Image2 tokens. MJ expects the
  // staged image URLs at the beginning of the prompt instead. In an edit they
  // say which picture is meant ("the man of image 1 wears image 2"), so they stay.
  const written = String(task.prompt || '');
  const typed = parseMidjourneyPrompt(options.edit ? written.replace(/\bImage(\d+)\b/g, 'image $1') : written.replace(/\bImage\s*\d+\b/gi, ' '));
  const edits = options.edit ? [...new Set([...refs, ...typed.edits])] : [];
  const flags = [...(thinking && typed.thinking.length ? [typed.thinking.join(' ')] : []), ...typed.other];
  const number = name => {
    const { option, default:fallback } = NUMERIC[name];
    const chosen = options[option];
    const atDefault = chosen === undefined || chosen === '' || Number(chosen) === fallback;
    return atDefault && typed.numbers[name] !== undefined ? typed.numbers[name] : chosen;
  };
  const add = name => { const value = number(name); if (value !== undefined && value !== '') flags.push(`--${name} ${value}`); };
  if (options.aspectRatio && !cutOut) flags.push(`--ar ${options.aspectRatio}`);
  add('c');
  if (model?.quality !== false) add('q');
  add('s');
  add('w');
  add('seed');
  if (model?.exp !== false && Number(number('exp')) > 0) add('exp');
  const excluded = [...typed.negative, String(options.negativePrompt || '').trim()].filter(Boolean).join(', ');
  const negative = task.dropExcludedClothing ? withoutStyledClothing(excluded) : excluded;
  if (negative) flags.push(`--no ${withoutWordDashes(negative)}`);
  if (edits.length) flags.push(`--edit ${edits.join(' ')}`);
  else if (refs.length) add('iw');
  const profiles = [...new Set([...list(options.profileCodes), ...typed.profiles])];
  if (profiles.length) flags.push(`--profile ${profiles.join(' ')}`);
  const styles = styleReferences ? [...new Set([...allRefs.slice(styleStart), ...list(options.styleCodes), ...typed.styles])] : [];
  if (styles.length) {
    flags.push(`--sref ${styles.join(' ')}`);
    const weight = number('sw');
    if (weight !== undefined && weight !== '' && Number(weight) !== NUMERIC.sw.default) add('sw');
  }
  if (version) flags.push(/^niji /.test(version) ? `--${version}` : `--v ${version}`);
  // Midjourney refuses --tile and --draft in an edit.
  if (!options.edit && (options.tile || typed.switches.has('tile'))) flags.push('--tile');
  if (options.raw || typed.switches.has('raw')) flags.push('--raw');
  // Drafts only come in the standard size.
  if (!options.edit && options.resolution !== '2k' && (options.draft || typed.switches.has('draft'))) flags.push('--draft');
  if (options.resolution === '2k') flags.push('--hd');
  const text = withoutWordDashes(typed.text);
  return [...(edits.length ? [] : refs), painted ? paintedAreaPrompt(text, painted) : text, flags.join(' ')].filter(Boolean).join(' ').trim();
}
