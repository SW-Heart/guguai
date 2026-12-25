// Each Midjourney version is its own model. Prices are the fallback shown
// before the live price list arrives: credits per group of four images.
// quality, draft, exp: whether the version supports these options.
// editModel: edits asked of this version are made, and priced, as that one.
// editCredits: it can also redraw characters from their pictures, at this price.
const models = Object.freeze({
  midjourney: Object.freeze({ label:'Midjourney V9', version:'9', quality:true, draft:true, exp:true, credits:Object.freeze({ '1k':7, '2k':8 }), editModel:'midjourney-v8.2' }),
  'midjourney-v8.2': Object.freeze({ label:'Midjourney V8.2', version:'8.2', quality:false, draft:true, exp:true, credits:Object.freeze({ '1k':3, '2k':4 }), editCredits:Object.freeze({ '1k':5, '2k':9 }) }),
  'midjourney-niji-8': Object.freeze({ label:'Niji 8 动漫', version:'niji 8', quality:false, draft:true, exp:false, credits:Object.freeze({ '1k':3, '2k':4 }), editCredits:Object.freeze({ '1k':5, '2k':9 }) }),
});
// Images that only set the style, on top of the seven content references.
export const midjourneyStyleImageLimit = 4;
// Codes separated by spaces or commas; null when any of them is not a number.
export function styleCodesFromText(value) {
  const codes = [...new Set(String(value ?? '').split(/[\s,，、]+/).filter(Boolean))];
  return codes.length <= 4 && codes.every(code => /^\d{1,20}$/.test(code)) ? codes.join(' ') : null;
}
// Personal style codes; null when any of them cannot be one.
export function profileCodesFromText(value) {
  const codes = [...new Set(String(value ?? '').split(/[\s,，、]+/).filter(Boolean))];
  return codes.length <= 4 && codes.every(code => /^[a-z0-9]{4,40}$/i.test(code)) ? codes.join(' ') : null;
}
export const midjourneyModel = modelId => (Object.hasOwn(models, String(modelId || '')) ? models[modelId] : null);
export const isMidjourneyModel = modelId => Boolean(midjourneyModel(modelId));
/** The version that draws the job, whose price applies. */
export const midjourneyJobModel = (modelId, editing = false) => editing && midjourneyModel(modelId)?.editModel || modelId;
export const midjourneyCredits = (modelId, resolution, editing = false) => {
  const { credits, editCredits } = midjourneyModel(midjourneyJobModel(modelId, editing));
  return (editing && editCredits || credits)[resolution === '2k' ? '2k' : '1k'];
};
/** The row of the price list this job is charged by. */
export const midjourneyPriceQuality = (resolution, editing = false) => {
  const large = resolution === '2k';
  return editing ? large ? '2K 改图' : '改图' : large ? '2K' : '标准';
};
/** Pictures in one group of drafts; any other group has four. */
export const MIDJOURNEY_DRAFT_SIZE = 24;
/** Typing --draft in the description asks for drafts too. */
export const typesMidjourneyDraft = prompt => /(?:^|\s)(?:--|[—–])draft(?=\s|$)/i.test(String(prompt || ''));
export const midjourneyEditImageLimit = 2;
/** Whether editing is on sale for the model right now. */
export const midjourneyEditAvailable = (modelId, prices) => Boolean(midjourneyModel(modelId)
  && prices?.some(item => item.modelId === midjourneyJobModel(modelId, true) && item.quality === '改图' && item.available !== false));
/** Typing --edit in the description asks for an edit too. */
export const typesMidjourneyEdit = prompt => /(?:^|\s)(?:--|[—–])edit(?=\s|$)/i.test(String(prompt || ''));
/** Why this edit cannot be made, or an empty string. */
export function midjourneyEditProblem(prompt, imageCount) {
  const links = [...String(prompt || '').matchAll(/(?:^|\s)(?:--|[—–])edit((?:\s+https?:\/\/\S+)+)/gi)].flatMap(match => match[1].trim().split(/\s+/));
  const count = imageCount + new Set(links).size;
  return !count ? '改图需要先添加角色图' : count > midjourneyEditImageLimit ? `改图最多使用 ${midjourneyEditImageLimit} 张角色图` : '';
}
