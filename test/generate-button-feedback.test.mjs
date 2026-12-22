import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
const start = app.indexOf('async function submitGeneration(');
const source = app.slice(start, app.indexOf("$('#imageModel').addEventListener", start));

function feedbackContext(check, { cost = '12', credits = 100 } = {}) {
  const button = { dataset:{}, attributes:{}, classes:new Set(), label:{ textContent:'生成视频' },
    classList:{ add(name) { button.classes.add(name); }, remove(name) { button.classes.delete(name); } },
    querySelector:selector => selector === 'span:first-child' ? button.label : null,
    setAttribute(name, value) { button.attributes[name] = value; }, removeAttribute(name) { delete button.attributes[name]; } };
  const form = { querySelector:selector => selector === '.generate' ? button : null };
  const editors = { image:{ innerHTML:'', dispatchEvent() {} }, video:{ innerHTML:'', dispatchEvent() {} } };
  const state = { generationPreparations:[], credits, refs:{ image:[], video:[], style:[] }, videoFrames:{ first:'', last:'' }, imagePromptMentions:[], videoPromptMentions:[], files:[], tasks:[] };
  const messages = [];
  const context = vm.createContext({ state, generationSubmissionForms:new Set(), renderTasks:() => {}, toast:message => messages.push(message),
    isMidjourneyModel:id => id === 'midjourney', crypto:{ randomUUID:() => 'group-1' }, setTimeout:() => 0, clearTimeout:() => {}, promptPrecheck:{ check },
    $:selector => (selector === '#imageCost' || selector === '#videoCost' ? { textContent:cost } : selector === '#imageModel' ? { value:'midjourney' } : null),
    setCreditBalance:value => { state.credits = value; }, pendingReferenceJob:() => null, removeUploadJob() {}, renderReferences() {},
    Event:class {}, imagePromptEditor:() => editors.image, videoPromptEditor:() => editors.video,
    imagePromptText:() => editors.image.innerHTML, videoPromptText:() => editors.video.innerHTML,
    setImagePromptText:value => { editors.image.innerHTML = value; state.imagePromptMentions = []; },
    setVideoPromptText:value => { editors.video.innerHTML = value; state.videoPromptMentions = []; } });
  vm.runInContext(source, context);
  return { context, state, button, form, messages, editors };
}

test('clicking generate only presses the button and adds a progress card', async () => {
  let finishCheck;
  const { context, state, button, form } = feedbackContext(() => new Promise(resolve => { finishCheck = resolve; }));
  const preparation = context.startGenerationPreparation('video', form, { prompt:'视频' });
  const pending = context.checkPromptBeforeGeneration(preparation, { prompts:['视频'] });
  assert.equal(state.generationPreparations.length, 1);
  assert.ok(button.classes.has('is-pressed'));
  assert.equal(button.attributes['aria-busy'], undefined, 'the button never shows a busy state');
  assert.equal(button.label.textContent, '生成视频');
  assert.ok(context.generationSubmissionForms.has(form), 'one click submits once while the prompt check runs');
  finishCheck({ action:'submit', prompts:['视频'], fields:{} });
  assert.equal((await pending).action, 'submit');
  assert.equal(state.generationPreparations.length, 1);
});

test('the prompt, references and credits change the moment generate is pressed', () => {
  const { context, state, form, editors } = feedbackContext(async () => ({ action:'submit' }));
  editors.image.innerHTML = '一只猫';
  state.refs.image = ['ref-1'];
  context.startGenerationPreparation('image', form, { prompt:'一只猫', referenceIds:state.refs.image });
  assert.equal(editors.image.innerHTML, '');
  assert.equal(state.refs.image.length, 0);
  assert.equal(state.credits, 88);
});

test('a video whose route quote failed is charged at its configured price right away', () => {
  const { context, state, form, editors } = feedbackContext(async () => ({ action:'submit' }), { cost:'暂不可用' });
  Object.assign(context, { currentVideoQuoteInput:() => ({ modelId:'seedance-2.0', duration:10 }), configuredVideoCredits:input => input.duration * 3 });
  editors.video.innerHTML = '视频';
  context.startGenerationPreparation('video', form, { prompt:'视频' });
  assert.equal(state.credits, 70);
});

test('while a route quote is pending the button shows the configured price instead of waiting', () => {
  const start = app.indexOf('function updateVideoCost(');
  const cost = { textContent:'' };
  const timers = [];
  const context = vm.createContext({ $:selector => selector === '#videoCost' ? cost : {}, videoQuoteTimer:0, videoQuoteSequence:0, state:{ modelQuote:null, pricing:{} },
    clearTimeout() {}, setTimeout:callback => timers.push(callback), creditText:String,
    currentVideoQuoteInput:() => ({ modelId:'kling-4.0', duration:5 }), videoModelParameters:() => ({}), videoPricingFor:() => ({ unit:'second', amount:4 }) });
  vm.runInContext(app.slice(start, app.indexOf("$('#videoModel').onchange", start)), context);
  context.updateVideoCost();
  assert.equal(cost.textContent, '20');
  assert.equal(timers.length, 1, 'the route quote still follows');
});

test('cancelling the prompt check returns the prompt, references and credits', async () => {
  const { context, state, button, form, editors } = feedbackContext(async () => ({ action:'cancel' }));
  editors.image.innerHTML = '图片';
  state.refs.image = ['ref-1'];
  const preparation = context.startGenerationPreparation('image', form, { prompt:'图片', count:2, referenceIds:state.refs.image });
  assert.equal(state.generationPreparations.length, 2);
  assert.equal(await context.checkPromptBeforeGeneration(preparation, { prompts:['图片'] }), null);
  assert.equal(state.generationPreparations.length, 0);
  assert.equal(button.label.textContent, '生成视频');
  assert.equal(context.generationSubmissionForms.has(form), false);
  assert.equal(editors.image.innerHTML, '图片');
  assert.deepEqual(Array.from(state.refs.image), ['ref-1']);
  assert.equal(state.credits, 100);
});

function submissionFixture(api) {
  let finishUpload;
  const f = feedbackContext(async () => ({ action:'submit' }));
  Object.assign(f.context, {
    accountScope:{ snapshot:() => ({}), isCurrent:() => true }, needsReferenceUpload:() => false,
    resolveReferenceAssetIds:() => new Promise(resolve => { finishUpload = resolve; }), referenceCountsForIds:() => ({}),
    api, mergeTasksIntoLoadedHistory() {}, creditText:String, loadTasks:async () => {}, loadCredits:async () => {},
    syncImagePromptState() {}, updateImageCost() {}, console,
  });
  f.editors.image.innerHTML = '第一条';
  f.state.refs.image = ['ref-1'];
  const preparation = f.context.startGenerationPreparation('image', f.form, { prompt:'第一条', referenceIds:f.state.refs.image });
  const submitted = f.context.submitGeneration('image', f.form, { prompt:'第一条' }, preparation);
  return { ...f, submitted, finishUpload:ids => finishUpload(ids) };
}

test('the form is free for the next generation while references upload and the request runs', async () => {
  const f = submissionFixture(async () => ({ id:'task-1', creditCost:12, balance:88 }));
  assert.equal(f.context.generationSubmissionForms.has(f.form), false, 'a second generation can start before the first returns');
  f.editors.image.innerHTML = '第二条';
  f.finishUpload(['cloud-1']);
  await f.submitted;
  assert.equal(f.editors.image.innerHTML, '第二条', 'a prompt written for the next generation is kept');
  assert.equal(f.state.credits, 88);
});

test('a generation that cannot start refunds the shown credits and returns the composer', async () => {
  const f = submissionFixture(async () => { throw new Error('积分不足'); });
  assert.equal(f.state.credits, 88);
  f.finishUpload(['cloud-1']);
  await f.submitted;
  assert.equal(f.state.credits, 100);
  assert.equal(f.editors.image.innerHTML, '第一条');
  assert.deepEqual(Array.from(f.state.refs.image), ['ref-1']);
  assert.deepEqual(f.messages, ['积分不足']);
});

test('generate button sinks like a pressed key', () => {
  assert.match(css, /\.gradient-button\.generate:active:not\(:disabled\), \.gradient-button\.generate\.is-pressed \{ transform: translateY\(4px\)/);
  assert.match(css, /\.gradient-button\.generate \{ --generate-edge:[^}]*box-shadow: 0 4px 0 var\(--generate-edge\)/);
});

test('music uses the shared preparation and submission flow with one price for two songs', async () => {
  const { context, state, form, button, messages } = feedbackContext();
  const payload = { type:'audio', musicMode:'custom', modelId:'suno-v6.1-wild', prompt:'晚风吹过', style:'民谣', title:'晚风' };
  const requests = [];
  state.tasks = [];
  Object.assign(context, {
    musicDraft:{...payload}, syncMusicForm(){}, updateMusicCost(){}, $:() => ({textContent:'5'}),
    accountScope:{snapshot:()=>1,isCurrent:()=>true}, resolveReferenceAssetIds:async()=>[], referenceCountsForIds:()=>({}),
    mergeTasksIntoLoadedHistory(){}, loadTasks:async()=>{}, loadCredits:async()=>{}, creditText:String,
    api:async (path, options) => {
      const body=JSON.parse(options.body);
      requests.push({path,body,headers:options.headers});
      if (path==='/api/model-quote') return {credits:5,priceVersion:'price'};
      return {balance:95,tasks:[{id:'a',creditCost:5},{id:'b',creditCost:0}]};
    },
  });
  const prep=context.startGenerationPreparation('music',form,{prompt:payload.prompt,count:2});
  assert.ok(button.classes.has('is-pressed'));
  assert.equal(context.musicDraft.prompt,'');
  assert.equal(state.credits,95);
  assert.equal(state.generationPreparations.length,2);
  prep.requestId='song-retry-1';
  await context.submitGeneration('music',form,payload,prep);
  assert.deepEqual(requests.map(item=>item.path),['/api/model-quote','/api/generations']);
  assert.equal(requests[1].body.type,'audio');
  assert.equal(requests[1].body.requestId,'song-retry-1');
  assert.equal(requests[1].headers['Idempotency-Key'],'song-retry-1');
  assert.equal(requests[1].body.expectedPriceVersion,'price');
  assert.equal(state.generationPreparations.length,0);
  assert.equal(state.tasks.length,2);
  assert.equal(state.credits,95);
  assert.match(messages[0],/音乐.*5 积分/);
});

test('failed music submission restores the input and credits without overwriting new lyrics', () => {
  const {context,state,form}=feedbackContext();
  Object.assign(context,{musicDraft:{prompt:'旧歌词',title:'曲名',submission:{id:'pending'}},syncMusicForm(){},$:()=>({textContent:'5'})});
  const prepare=()=>context.startGenerationPreparation('music',form,{prompt:'旧歌词',count:2});
  const first=prepare();
  first.clear();first.settle({restore:true});first.release();
  assert.equal(context.musicDraft.prompt,'旧歌词');
  assert.equal(context.musicDraft.title,'曲名');
  assert.equal(context.musicDraft.submission.id,'pending');
  assert.equal(state.credits,100);
  const second=prepare();
  context.musicDraft.prompt='新歌词';
  second.clear();second.settle({restore:true});second.release();
  assert.equal(context.musicDraft.prompt,'新歌词');
  assert.equal(state.credits,100);
});

test('style images leave the form with the submission and come back when it is cancelled', () => {
  const { context, state, form, editors } = feedbackContext(() => {});
  Object.assign(state.refs, { image:['person'], style:['style-1', 'style-2'] });
  editors.image.innerHTML = '一只猫';
  const preparation = context.startGenerationPreparation('image', form, { prompt:'一只猫', count:4, referenceIds:[...state.refs.image, ...state.refs.style] });
  assert.deepEqual([...preparation.referenceIds], ['person', 'style-1', 'style-2']);
  assert.deepEqual([[...state.refs.image], [...state.refs.style]], [[], []]);
  preparation.settle({ restore:true });
  assert.deepEqual([[...state.refs.image], [...state.refs.style]], [['person'], ['style-1', 'style-2']]);
});

test('reusing a Midjourney job puts style images back apart from content images', () => {
  const pick = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  const state = { refs:{ image:['old'], video:[], style:['old-style'] } };
  const context = vm.createContext({ state, fileById:id => ({ id, kind:'image' }), renderReferences() {}, restoreTaskPromptMentions() {} });
  vm.runInContext(pick('function taskReferenceIds(', 'function restoreTaskPromptMentions(').split('\nfunction ').filter((part, index) => index === 0 || /^task(Style)?Reference/.test(part)).map((part, index) => index ? `function ${part}` : part).join('\n'), context);
  vm.runInContext(pick('function addTaskReference(', 'function continueFromTask('), context);
  const task = { type:'image', assetId:'output', referenceAssetIds:['a', 'b', 'c'], midjourneyOptions:{ styleReferenceCount:1 } };
  context.addTaskReference(task, 'image', { replace:true });
  assert.deepEqual([[...state.refs.image], [...state.refs.style]], [['a', 'b'], ['c']]);
  context.addTaskReference({ ...task, referenceAssetIds:['a'], midjourneyOptions:{} }, 'image', { replace:true });
  assert.deepEqual([[...state.refs.image], [...state.refs.style]], [['a'], []]);
});
