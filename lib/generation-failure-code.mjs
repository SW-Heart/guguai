import { withoutWordDashes, withParameterDashes } from './midjourney-dashes.mjs';
import { canonicalParameter, parseMidjourneyPrompt, typedMidjourneyParameters } from '../providers/midjourney-prompt.mjs';

// Codes that blame a reference image. A task known to have none can't fail
// for one, whatever words the upstream message happens to contain.
const REFERENCE_FAULT_CODES = new Set(['INVALID_REFERENCE', 'REFERENCE_UPLOAD_FAILED', 'REFERENCE_PREPARATION_FAILED', 'REFERENCE_UNAVAILABLE']);

// Maps a failed generation to a stable failure code. The order of the checks
// matters: user-input problems (content review, references, prompt, ratio)
// are matched before generic service failures so an upstream 4xx/5xx wrapper
// around a moderation message is still treated as a content problem.
export function generationFailureCode(task) {
  const code = rawGenerationFailureCode(task);
  const knownWithoutReferences = Array.isArray(task.referenceAssetIds) && task.referenceAssetIds.length === 0;
  return knownWithoutReferences && REFERENCE_FAULT_CODES.has(code) ? 'INVALID_REQUEST' : code;
}

/**
 * The length limit a channel stated when it refused a description as too long,
 * or 0. Some channels put this limit and an unrelated reference problem in one
 * message, so a description within the limit was not refused for its length.
 */
export function statedPromptLimit(message, prompt) {
  const raw = String(message || '');
  const limit = Number(raw.match(/提示词[^，。；;,]{0,20}(?:最多|不能超过|不超过|上限为?)\s*(\d{3,6})\s*个?(?:字|字符)/)?.[1] || raw.match(/maximum allowed length of\s*(\d+)/i)?.[1] || raw.match(/prompts? must be\s*(\d+)\s*or fewer/i)?.[1]) || 0;
  return limit && prompt !== undefined && Array.from(String(prompt || '')).length <= limit ? 0 : limit;
}

/** The words a channel named when it refused a description ("banned prompt words：bath"), kept only if the user wrote them. */
export function refusedPromptWords(message, written) {
  const named = String(message || '').match(/banned prompt words?\s*[:：]\s*([^\r\n(（]+)/i)?.[1] || '';
  const text = String(written || '').toLowerCase();
  return [...new Set(named.split(/[,，、;；]/).map(word => word.trim()).filter(word => word && word.length <= 40 && text.includes(word.toLowerCase())))].slice(0, 5);
}

/**
 * Whether a Midjourney channel refused the wording of a description while
 * complaining about its parameters. It silently deletes words it does not
 * accept, so "blood-spattered" reaches Midjourney as "-spattered" and is read
 * as a parameter. Returns null when the user did type a parameter that may be
 * at fault; otherwise the hyphenated words the channel's message points at.
 */
export function refusedPromptWording(task) {
  const message = String(task?.error || '');
  const unnamed = /check the prompt parameters/i.test(message);
  if (!unnamed && !/unrecognized parameter/i.test(message)) return null;
  const typed = parseMidjourneyPrompt(task.prompt);
  if (unnamed) {
    const written = typed.other.length || typed.profiles.length || typed.styles.length || typed.thinking.length || typed.edit
      || task.midjourneyOptions?.profileCodes || task.midjourneyOptions?.styleCodes || /(?:^|\s)[-—–]+[^\s\d-—–]/.test(withoutWordDashes(typed.text));
    return written || !typed.text ? null : { words:[] };
  }
  const words = [...message.matchAll(/`-([a-z][\w'-]*)`/gi)]
    .map(([, rest]) => typed.text.match(new RegExp(`[a-z]+-${rest}(?![\\w-])`, 'i'))?.[0]).filter(Boolean);
  return words.length ? { words:[...new Set(words)].slice(0, 5) } : null;
}

/**
 * The parameters a channel named when it refused them, as the user typed them.
 * reason is 'unsupported', 'value' (the parameter is fine, its value is not) or
 * 'conflict' (refused next to other parameters, listed in others when the user
 * typed those too). Null when none of the named ones came from the user.
 */
export function refusedParameters(task) {
  const message = String(task?.error || '');
  const typed = typedMidjourneyParameters(task?.prompt);
  const names = text => [...new Set([...text.matchAll(/`--([a-z]+)/gi)].map(match => canonicalParameter(match[1])))];
  const written = list => list.filter(name => typed.has(name)).map(name => typed.get(name)).slice(0, 5);
  const [, refused, against] = message.match(/^(.*?)(?:(?:not|isn't|aren't) (?:compatible|supported) (?:with|for))(.*)$/is) || [];
  const parameters = written(names(refused ?? message));
  if (!parameters.length) return null;
  if (/invalid value for argument/i.test(message)) return { parameters, reason:'value', others:[] };
  const version = !against || /`--(?:version|v|niji)\b/i.test(against);
  return { parameters, reason:version ? 'unsupported' : 'conflict', others:version ? [] : written(names(against)) };
}

const REFUSED_EXCLUSION = /invalid --no value:?\s*([^\r\n(（]*)/i;

/**
 * The things to leave out that Midjourney refused ("Invalid --no value: clothes"),
 * as the user wrote them ("plain clothes"). Null for any other refusal, and
 * empty when none of the user's own items contains the named word.
 */
export function refusedExclusions(task) {
  const refused = String(task?.error || '').match(REFUSED_EXCLUSION);
  if (!refused) return null;
  const split = text => String(text || '').split(/[,，、;；\n]+/).map(item => item.trim()).filter(Boolean);
  const words = split(refused[1]).map(word => word.toLowerCase());
  const items = [...parseMidjourneyPrompt(task.prompt).negative, task.midjourneyOptions?.negativePrompt].flatMap(split);
  const names = (item, word) => ` ${item.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `.includes(` ${word} `);
  return [...new Set(items.filter(item => item.length <= 60 && words.some(word => names(item, word))))].slice(0, 5);
}

/** The channel only asks to slow down: the job waits or goes to another one. */
export function channelBusy(error) {
  return generationFailureCode({ error:String(error?.message || '') }) === 'RATE_LIMITED' || [429, 499].includes(Number(error?.upstreamStatus));
}

// Some channels quote the whole web page they got instead of an image. Its
// markup (a content-security-policy tag, scripts) says nothing about the job.
function withoutPageMarkup(message) {
  const text = String(message || '');
  return /<!doctype html|<html[\s>]/i.test(text) ? text.replace(/<[^>]*(?:>|$)/g, ' ') : text;
}

const FETCH_REFUSED = /failed to fetch the input file(?: from (\S+?):?(?=\s|$))?/i;

// Whether the file a channel could not download is a link written in the
// description, not an uploaded reference. The channel may mask the host
// (***.mj.run), so only its visible end is compared.
function promptLinkUnavailable(message, task) {
  const refused = message.match(FETCH_REFUSED);
  if (!refused) return false;
  const hosts = [...String(task.prompt || '').matchAll(/https?:\/\/([^\s/:?#]+)/gi)].map(match => match[1].toLowerCase());
  const host = String(refused[1] || '').toLowerCase().replace(/^https?:\/\//, '').replace(/[/:?#].*$/, '').replace(/^\*+\.?/, '');
  return host ? hosts.some(item => item === host || item.endsWith(`.${host}`)) : hosts.length > 0 && !task.referenceAssetIds?.length;
}

function rawGenerationFailureCode(task) {
  if (task.creditStatus === 'refund_failed') return 'REFUND_PENDING';
  const raw = withoutPageMarkup(task.error).toLowerCase();
  if (task.sourceUrl && (task.providerTaskId || task.archivePending)) return 'ARCHIVE_FAILED';
  // The refused word itself ("nsfw") must not be read as a content review.
  if (REFUSED_EXCLUSION.test(raw)) return 'UNSUPPORTED_PARAMETER';
  if (/服务重启|任务.*中断|interrupted|cancelled|canceled/.test(raw)) return 'INTERRUPTED';
  if (/模型无响应|未获得上游任务\s*id|未返回上游任务编号/.test(raw)) return 'MODEL_UNRESPONSIVE';
  if (FETCH_REFUSED.test(raw)) return promptLinkUnavailable(raw, task) ? 'PROMPT_LINK_UNAVAILABLE' : 'REFERENCE_UNAVAILABLE';
  if (/insufficient[_ -]?credits|quota_not_enough|insufficient balance|insufficient funds|account balance|no synced account|余额不足|账户余额|余额不够|最大可用余额/.test(raw)) return 'UPSTREAM_BILLING';
  if (/may contain real person|real person|肖像保护|本人肖像/.test(raw)) return 'PORTRAIT_RESTRICTED';
  if (/banned prompt|image denied|appeal rejected|content[_ ]policy|content[_ ]review|moderation|safety|policy|unsafe|nsfw|sensitive information|sensitive content|审核|违规|敏感|涉政|色情|拒绝生成.{0,20}(?:提示词|描述)/.test(raw)) return 'CONTENT_REJECTED';
  // The channel has no access of its own. WJ words this "403 图片服务授权暂不可用",
  // which must not be read as a reference image that answers 403.
  if (/服务授权.{0,6}(?:不可用|失效|过期)/.test(raw)) return 'SERVICE_UNAVAILABLE';
  if (/requires?\s+\d+\s+to\s+\d+\s+reference images?|requires?\s+at least\s+[1-9]\d*\s+(?:reference images?|image references?)|reference images?\s+(?:is|are)?\s*required|参考图.*必需|必须.*参考图/.test(raw)) return 'REFERENCE_REQUIRED';
  if (/image upload failed|upload failed.*image|图片上传失败/.test(raw)) return 'REFERENCE_UPLOAD_FAILED';
  if (/参考图片准备失败/.test(raw)) return 'REFERENCE_PREPARATION_FAILED';
  if (/(?:reference|参考).*(?:\b(?:404|403)\b|链接.*(?:过期|失效)|download.*failed)|(?:\b(?:404|403)\b).*(?:reference|参考图|图片)/.test(raw)) return 'REFERENCE_UNAVAILABLE';
  // A gateway's catch-all refusal that names prompt, references and size at
  // once without saying which one failed.
  if (/图片请求未通过/.test(raw)) return 'REQUEST_REJECTED';
  if (/unmarshal.*images|image.*\[\]string|参考图|参考素材.*(本地|同步|读取|云端|源地址)|文件本地缓存缺失|没有可用的云端归档|reference image|image[_ ]url|图片.*(格式|大小|尺寸|数量)|unsupported image|reference.{0,40}file size exceeds/.test(raw)) return 'INVALID_REFERENCE';
  if (/(?:not|isn't) compatible with `--|unrecognized parameter|无法识别的参数|invalid value for argument|personalization code|check the prompt parameters|(?:not|aren't) supported (?:for|with) `--/.test(raw)) return 'UNSUPPORTED_PARAMETER';
  if (statedPromptLimit(raw, task.prompt)) return 'PROMPT_TOO_LONG';
  if (/prompt length exceeds|prompts? must be \d+ or fewer|prompt.*(?:too long|maximum allowed length)|提示词.*过长|创作描述.*过长/.test(raw)) return 'PROMPT_TOO_LONG';
  if (/aspect ratio.*(?:not supported|unsupported)|不支持画幅|画幅.*不支持/.test(raw)) return 'UNSUPPORTED_ASPECT_RATIO';
  if (/模型不存在|模型.*未开放|model.*(?:does not exist|not found|not available|not enabled|not open)/.test(raw)) return 'MODEL_UNAVAILABLE';
  if (/\bupstream[_ -]?rejected\b/.test(raw)) return 'UPSTREAM_REJECTED';
  if (/\b429\b|rate.?limit|too many requests|maximum of job queues|queue is full|overloaded|capacity|繁忙|请求过多|频率/.test(raw)) return 'RATE_LIMITED';
  if (/timeout|timed out|超时|等待超时/.test(raw)) return 'TIMEOUT';
  if (/没有返回任务 id|没有返回结果|没有返回.*url|missing.*(task|result|url)|invalid response|结果地址/.test(raw)) return 'RESULT_INVALID';
  if (/服务.*(尚未配置|未配置)|尚未配置/.test(raw)) return 'SERVICE_NOT_CONFIGURED';
  // TTAPI answers 400 when it has nobody to draw a version ("V9 fast resources are currently unavailable").
  if (/no available accounts|resources? (?:is|are) (?:currently |temporarily )?unavailable|execution error, system exception|service(?:\s+is)?\s+unavailable|服务.*不可用|暂无.{0,6}可用.{0,6}渠道/.test(raw)) return 'SERVICE_UNAVAILABLE';
  if (/fetch failed|network|econn|socket/.test(raw)) return 'NETWORK_ERROR';
  // A channel that demands a reference the model never asked for is misconfigured.
  if (/缺少必填参数[:：]?\s*ref_/.test(raw)) return 'SERVICE_UNAVAILABLE';
  if (/\b400\b|\b409\b|\b422\b|invalid (parameter|argument|request)|bad request|参数|不支持.*(画幅|时长|模式)/.test(raw)) return 'INVALID_REQUEST';
  if (/\b(401|403|404|500|502|503|504)\b|fetch failed|network|econn|socket|service unavailable|服务.*(未配置|不可用)|任务没有返回任务 id/.test(raw)) return 'SERVICE_UNAVAILABLE';
  return 'UNKNOWN';
}

/**
 * Whether a channel refused a submission because of what the user wrote:
 * content review, a dead link or a wrong parameter in the description. Such a
 * refusal is no fault of the service. A parameter the user did not write was
 * added by us, so refusing that one still counts as a fault.
 */
export function causedByUserInput(error, task) {
  if (![400, 422].includes(Number(error?.upstreamStatus))) return false;
  const message = String(error.message || '');
  const prompt = String(task?.prompt || '');
  const code = generationFailureCode({ error:message, prompt, referenceAssetIds:task?.referenceAssetIds });
  if (code === 'UNSUPPORTED_PARAMETER') {
    const exclusions = refusedExclusions({ ...task, error:message });
    if (exclusions) return exclusions.length > 0;
    const typed = parseMidjourneyPrompt(prompt);
    // Personal style codes only ever come from the user, in the form or typed.
    if (/personaliz/i.test(message)) return Boolean(task?.midjourneyOptions?.profileCodes) || typed.profiles.length > 0;
    // This refusal names no parameter: look for one we do not know, or for
    // dashes in front of ordinary words ("--没有人").
    if (/check the prompt parameters/i.test(message)) return typed.other.length > 0 || /(?:^|\s)--\S/.test(typed.text);
    const named = message.match(/--[a-z][\w-]*/gi) || [];
    const written = new Set((withParameterDashes(prompt).replace(/(^|\s)[—–](?=[a-z])/gi, '$1--').match(/--[a-z][\w-]*/gi) || []).map(item => item.toLowerCase()));
    return named.length > 0 && named.every(item => written.has(item.toLowerCase()));
  }
  return ['CONTENT_REJECTED', 'PORTRAIT_RESTRICTED', 'PROMPT_LINK_UNAVAILABLE'].includes(code);
}

// Which side of a content-review rejection the upstream pointed at. Only
// 'input_text' rejections say anything about the words of a prompt, so the
// precheck lexicon is calibrated against those alone.
export function contentRejectionSource(error) {
  const raw = withoutPageMarkup(error).toLowerCase();
  if (/inputtext(?:sensitivecontentdetected|riskdetection)|input text|输入文本|输入的?(?:提示词|文字)/.test(raw)) return 'input_text';
  if (/output(?:image|video)?sensitive|generated (?:images?|videos?)|生成结果|输出(?:图片|视频|内容)|视频内容审核|图像内容审核/.test(raw)) return 'output';
  if (/肖像保护|real person|inputimage(?:sensitive|risk)|(?:input image|reference|参考图|参考素材|参考视频|输入图片|素材图片).{0,40}(?:审核|违规|版权|侵权|敏感|sensitive|moderation|policy|unsafe)/.test(raw)) return 'reference';
  // Seedance's 710082022 names no side, but on GuGu it has followed the prompt text;
  // transient repeats of an unchanged prompt that later passed are filtered out by the calibration.
  if (/710082022|疑似包含侵权\/违规内容/.test(raw)) return 'input_text';
  if (/提示词有问题|拒绝生成.{0,20}(?:提示词|描述)|违禁词|敏感词|禁用词|(?:banned|prohibited|sensitive) (?:prompt )?(?:words?|keywords?)|(?:prompt|提示词|画面描述).{0,60}(?:sensitive|violat|block|reject|unsafe|moderation|违禁|违规|敏感|拦截|审核)/.test(raw)) return 'input_text';
  if (/content[_ ]policy|content[_ ]review|moderation|safety|policy|unsafe|nsfw|审核|违规|敏感|涉政|色情/.test(raw)) return 'unknown';
  return '';
}
