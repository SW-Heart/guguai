import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, closeDatabase } from '../lib/db.mjs';
import { insertUser, findGeneration, findAsset, listGenerations, saveGenerationRecord } from '../lib/store.mjs';
import { grantSignupBonus, walletOf } from '../lib/ledger.mjs';
import { modelPriceFields } from '../lib/pricing.mjs';
import { createSunoProvider, sunoPayload, sunoCoverUrl, musicReferenceTooShortMessage } from '../providers/duomi-suno.mjs';
import { MUSIC_EXCLUDE_MAX, MUSIC_POLL_ERROR_LIMIT, musicQuote, advanceMusicJob } from '../services/music-generation.mjs';
import { musicSoundEnd, encodeMusicMp3 } from '../services/music-join.mjs';
import { probeAudioTrack } from '../services/agent-video-analysis.mjs';
import { writeFileSync } from 'node:fs';
import { changeMusicMode, musicPayload, musicPromptField, musicTags, toggleMusicTag, newMusicDraft, musicModels, musicQuantityMax } from '../public/features/music/catalog.js';
import { selectMusicReference, musicCut, musicTime, musicSoundEnd as clientSoundEnd } from '../public/features/music/reference.js';
import { openLyricsWriter } from '../public/features/music/lyrics.js';
import { createCreditPresentation } from '../public/features/credits/presentation.js';
import vm from 'node:vm';
import { createGenerationPresentation } from '../public/features/generation/presentation.js';
import * as image4k from '../public/features/generation/image-4k.js';
import * as midjourneyActions from '../public/features/generation/midjourney-actions.js';
import { createCanvasGenerationDraft, canvasGenerationPayload } from '../public/features/drama/canvas-generation.js';
import { normalizeDirectorWorkspace } from '../public/features/drama/director-actions.js';
import { isInlineGenerator, linkError, generationRequestDraft, resolveGenerationInputs } from '../public/features/drama/canvas-links.js';

const simple = { type:'audio', musicMode:'simple', modelId:'suno-v6.1', prompt:'雨夜，温暖的弦乐', instrumental:false };
const custom = { ...simple, quantity:2, modelId:'suno-v6.1-wild', musicMode:'custom', style:'民谣', title:'归途', prompt:'晚风拂过山岗', exclude:'摇滚', vocalGender:'m', styleWeight:100, weirdness:0 };
const quote = input => musicQuote(input, { version:1 }, true);

test('Suno uses allowlisted modes, distinct description and lyric fields, and opt-in sliders', () => {
  assert.deepEqual(sunoPayload(quote({...simple, task:'gen_stem', callback_url:'private', styleWeight:30}).request),
    { mv:'chirp-v6.1', custom_mode:false, make_instrumental:false, gpt_description_prompt:simple.prompt });
  assert.deepEqual(sunoPayload(quote(custom).request), {
    mv:'chirp-v6.1-wild', custom_mode:true, make_instrumental:false, prompt:custom.prompt, tags:'民谣', negative_tags:'摇滚', title:'归途',
    metadata:{ create_mode:'custom', vocal_gender:'m', control_sliders:{style_weight:1,weirdness_constraint:0}, can_control_sliders:['style_weight','weirdness_constraint'] },
  });
  const instrumental = sunoPayload(quote({...custom, instrumental:true, prompt:'弦乐'}).request);
  assert.equal(instrumental.tags,'弦乐');
  assert.equal(instrumental.prompt,'');
  assert.equal(instrumental.metadata.vocal_gender,undefined);
  for (const patch of [{ modelId:'other' },{ musicMode:'stems' },{ instrumental:'false' },{ styleWeight:-1 },{ weirdness:101 },{ prompt:'' },{ instrumental:true, prompt:'' },{ referenceAssetIds:['recording'] }]) {
    assert.throws(() => quote({...custom,...patch}), e => e.statusCode === 400);
  }
  const styleless = sunoPayload(quote({...custom, style:''}).request);
  assert.equal(styleless.tags,'');
  assert.equal(styleless.prompt,custom.prompt);
  // The music service silently drops songs whose excluded styles exceed 255 characters.
  assert.equal(MUSIC_EXCLUDE_MAX,255);
  assert.equal(sunoPayload(quote({...custom, exclude:'鼓'.repeat(255)}).request).negative_tags.length,255);
  assert.throws(() => quote({...custom, exclude:'x'.repeat(256)}), e => e.statusCode === 400 && e.message.includes('255'));
  assert.match(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="musicExclude" maxlength="255"/);
  assert.throws(() => musicQuote(simple, {}, false), e => e.statusCode === 503);
  assert.equal(quote(simple).credits,5);
  for(const quantity of [2,4,6,8,10])assert.equal(quote({...simple,quantity}).credits,quantity*2.5);
  for(const quantity of [0,1,3,5,12,2.5,'4',null])assert.throws(()=>quote({...simple,quantity}),e=>e.statusCode===400);
  assert.equal(musicQuote({...simple,quantity:4},{version:2,modelPrices:{'suno-v6.1:单曲':3}},true).credits,12);
  assert.equal(musicQuote(simple,{version:2,modelPrices:{'suno-v6.1:标准':7}},true).credits,7);
  assert.equal(modelPriceFields({}).filter(row=>row.modelId.startsWith('suno-')&&row.unit==='首').length,2);
});

test('music modes preserve distinct inputs, chosen tags, and percentage limits', () => {
  const draft = createCanvasGenerationDraft('music');
  assert.equal(musicPromptField(draft).label,'歌词');
  const text = '木吉他、钢琴\n温暖明快';
  const tagged = toggleMusicTag(text,'爵士');
  assert.deepEqual(musicTags(tagged),['木吉他','钢琴','温暖明快','爵士']);
  assert.equal(toggleMusicTag(tagged,'爵士'),text);
  Object.assign(draft, custom);
  const request = () => sunoPayload(quote(canvasGenerationPayload(draft)).request);
  assert.deepEqual(request().metadata.control_sliders,{style_weight:1,weirdness_constraint:0});
  changeMusicMode(draft,'custom',true);
  assert.equal(musicPromptField(draft).label,'音乐风格');
  assert.equal(request().tags,custom.style);
  assert.equal(request().metadata.vocal_gender,undefined);
  changeMusicMode(draft,'custom',false);
  assert.equal(request().prompt,custom.prompt);
  assert.equal(request().metadata.vocal_gender,'m');
  changeMusicMode(draft,'simple',false);
  assert.equal(musicPromptField(draft).label,'音乐描述');
  draft.prompt = simple.prompt;
  assert.equal(request().metadata,undefined);
});

test('music drafts preserve separate lyrics, description and instrumental style on reopen, without treating a voice profile as a song', () => {
  const draft = createCanvasGenerationDraft('music');
  assert.equal(draft.musicMode,'custom');
  changeMusicMode(draft,'simple',false);
  draft.prompt = simple.prompt;
  changeMusicMode(draft,'custom',false);
  Object.assign(draft, custom);
  changeMusicMode(draft,'custom',true);
  assert.equal(draft.prompt,custom.style);
  const [saved] = normalizeDirectorWorkspace({generationDrafts:[draft]}).generationDrafts;
  assert.equal(saved.speechMode,undefined);
  assert.equal(isInlineGenerator(saved),false);
  assert.equal(linkError(saved,{id:'x',kind:'text'}),'');
  assert.ok(linkError(saved,{id:'x',kind:'audio',voiceId:'v'}));
  changeMusicMode(saved,'custom',false);
  assert.deepEqual(canvasGenerationPayload(saved),custom);
  const inputs=resolveGenerationInputs(saved,[{from:'x',to:saved.id}],()=>({kind:'text',text:'第一段'}));
  assert.equal(canvasGenerationPayload(generationRequestDraft(saved,inputs)).prompt,'第一段\n\n'+custom.prompt);
  changeMusicMode(saved,'simple',false);
  assert.equal(saved.prompt,simple.prompt);
});

test('Duomi submits once with raw authentication and retrieves only finished audio without forwarding credentials', async () => {
  const calls=[];
  let state='running';
  const provider=createSunoProvider({apiKey:'secret',fetchImpl:async(url,options)=>{
    calls.push({url,...options});
    const data=options.method==='POST'?[{task_id:'a+b'},{task_id:'c'}]:{state,audio_url:'https://example.org/a',clip_id:'private',image_url:'https://cdn2.suno.ai/image_sample.jpeg'};
    return {ok:true,json:async()=>({code:200,data})};
  },download:async(url,options)=>{
    assert.equal(url,'https://example.org/a');
    assert.equal(options.headers,undefined);
    return {buffer:Buffer.from('ID3abc')};
  }});
  assert.deepEqual(await provider.submit(simple),['a+b','c']);
  assert.equal(calls[0].url,'https://api.wike.cc/api/suno/generate');
  assert.equal(calls[0].headers.Authorization,'secret');
  assert.deepEqual(await provider.poll('a+b'),{pending:true});
  assert.equal(calls[1].url,'https://api.wike.cc/api/suno/feed?task_id=a%2Bb');
  state='succeeded';
  const result = await provider.poll('c');
  assert.equal(result.format,'mp3');
  assert.equal(result.coverUrl,'https://cdn2.suno.ai/image_sample.jpeg');
  assert.equal(result.audioUrl,'https://example.org/a');
  state='error';
  assert.deepEqual(await provider.poll('c'),{failed:true});
});

test('Duomi rejections are logged with their reason and a too-short reference is explained to the user', async () => {
  let reply;
  const provider=createSunoProvider({apiKey:'secret',fetchImpl:async()=>({ok:true,json:async()=>reply})});
  const warn=console.warn, logged=[];
  console.warn=(...args)=>logged.push(args);
  try {
    reply={code:400,msg:'audio too short: record at least 6 seconds',data:null};
    await assert.rejects(provider.uploadAudio('https://example.org/a.mp3','mp3'),error=>error.message===musicReferenceTooShortMessage&&error.upstreamTerminal===true);
    reply={code:500,msg:'internal error',data:null};
    await assert.rejects(provider.submit(simple),/音乐服务未能处理请求/);
  } finally { console.warn=warn; }
  assert.deepEqual(logged.map(([,detail])=>detail),[
    {path:'uploads/audio',code:400,message:'audio too short: record at least 6 seconds'},
    {path:'generate',code:500,message:'internal error'},
  ]);
  assert.doesNotMatch(JSON.stringify(logged),/secret/);
});

test('a partially successful music job keeps its playable result, bounds retries, and never resubmits',async()=>{
  const task={providerTaskId:'a',musicIds:['a','b'],submittedAt:new Date(0).toISOString()}, second={};
  let clock=100, polls=[];
  const deps={second,save:async()=>{},deliver:async output=>{output.assetId='playable';},now:()=>clock,
    provider:{poll:async id=>{polls.push(id);if(id==='b')throw new Error('timeout');return {title:'歌'};}}};
  await advanceMusicJob(task,deps);
  assert.equal(second.assetId,'playable');
  clock=21*60_000;
  await assert.rejects(advanceMusicJob(task,deps),e=>e.upstreamTerminal);
  assert.deepEqual(polls,['a','b','b']);
  await assert.rejects(advanceMusicJob({musicStartedAt:'earlier'},deps),/已中断/);
});

function wave(){
  const data=Buffer.alloc(44+16000);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(16000,40);
  // An audible tone: a silent fixture would read as a reference with nothing to continue.
  for(let i=0;i<8000;i++)data.writeInt16LE(Math.round(Math.sin(i/16000*2*Math.PI*440)*8000),44+i*2);
  return data;
}

test('Suno clips have individual charges, survive restart, deliver scoped audio, and refund once on total failure',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'music-test-'));
  process.env.DATA_DIR=dir;process.env.DUOMI_API_KEY='test-only';
  const {__test}=await import('../server.mjs');
  openDatabase({file:path.join(dir,'studio.db')});
  const original=globalThis.fetch;
  try {
    const time=new Date().toISOString(),user={id:randomUUID(),username:'music',passwordHash:'x',role:'user',status:'active',credits:0,creditBalanceMicro:0,creditHeldMicro:0,createdAt:time,updatedAt:time};
    insertUser(user);await grantSignupBonus(user.id,20);
    const scope={deviceId:'music-device',workspaceId:'music-workspace'};
    const submit=patch=>__test.generationRoute.submit({user,scope,input:{...simple,requestId:'music-test-1',...patch}});
    assert.equal((await submit({expectedPriceVersion:'old'})).status,409);
    const [{data},replay]=await Promise.all([submit(),submit()]);
    assert.deepEqual(replay.data.tasks,data.tasks);
    assert.equal(__test.publicCreditEntry({modelId:simple.modelId,contentType:'audio'}).modelId,simple.modelId);
    assert.deepEqual(data.tasks.map(t=>t.creditCost),[2.5,2.5]);
    assert.deepEqual((await submit()).data.tasks,data.tasks);
    assert.equal(walletOf(user.id).balance,15);
    const read=id=>findGeneration(user.id,id,scope);
    const [leader,child]=data.tasks.map(t=>t.id);
    let count=0;
    const provider={submit:async()=>{count++;return ['private-a','private-b'];},poll:async id=>({data:wave(),mimeType:'audio/wav',format:'wav',clipId:id,title:'归途',coverUrl:'https://cdn2.suno.ai/image_'+id.at(-1)+'.jpeg',audioUrl:'https://cdn1.suno.ai/'+id+'.mp3'})};
    await __test.runMusicGeneration(user.id,read(leader),provider);
    const restored=read(leader);
    await __test.runMusicGeneration(user.id,restored,provider);
    assert.equal(count,1);
    for(const task of [restored,read(child)]){
      assert.equal(task.status,'completed');
      assert.equal(task.musicSourceUrl,'https://cdn1.suno.ai/'+task.musicClipId+'.mp3');
      assert.doesNotMatch(JSON.stringify(__test.publicGeneration(task)),/private-|providerTaskId|musicSourceUrl|cdn1\.suno/);
      const view=__test.publicGeneration(task);
      assert.equal(view.musicVersion,task.id===child?2:1);
      assert.equal(view.musicCoverUrl,'https://cdn2.suno.ai/image_'+task.musicClipId.at(-1)+'.jpeg');
      const clipId=randomUUID();
      assert.equal(__test.publicGeneration({...task,musicCoverUrl:null,musicClipId:clipId}).musicCoverUrl,`https://cdn2.suno.ai/image_${clipId}.jpeg`);
      const asset=findAsset(user.id,task.assetId,scope);
      assert.equal(asset.duration,.5);
      assert.equal(asset.kind,'audio');
      assert.deepEqual(readFileSync(path.join(dir,'users',user.id,'files',asset.storageName)),wave());
    }
    globalThis.fetch=async(url,options)=>({ok:true,json:async()=>({code:200,data:options.method==='POST'?[{task_id:'abc'},{task_id:'xyz'}]:{state:'error'}})});
    const failed=(await submit({requestId:'music-test-2'})).data.tasks;
    assert.equal(walletOf(user.id).balance,10);
    for(let i=0;i<2;i++)await __test.processGenerationTask(user.id,read(failed[0].id));
    assert.equal(walletOf(user.id).balance,15);
    for(const row of failed)assert.equal(read(row.id).status,'failed');
    for(const item of failed)assert.equal(read(item.id).creditStatus,'refunded');
    const many = {requestId:'music-test-3',quantity:4};
    assert.equal((await submit({...many,quantity:8})).status,402);
    const batch = (await submit(many)).data.tasks;
    assert.equal(batch.length,4);
    assert.deepEqual(batch.map(t=>t.musicVersion),[1,2,3,4]);
    assert.deepEqual((await submit(many)).data.tasks,batch);
    assert.equal(walletOf(user.id).balance,5);
    assert.equal(read(batch[2].id).musicSecondId,batch[3].id);
    let submissions=0;
    globalThis.fetch=async(url,options)=>{
      if(options.method==='POST')submissions++;
      return {ok:true,json:async()=>({code:200,data:options.method==='POST'?[{task_id:'bad'},{task_id:'good'}]:{state:'failed'}})};
    };
    for(const t of batch)await __test.processGenerationTask(user.id,read(t.id));
    assert.equal(submissions,2);
    const partial=read(batch[0].id);
    await __test.runMusicGeneration(user.id,partial,{poll:id=>id==='good'?provider.poll(id):{failed:true}}).catch(error=>assert.ok(error.upstreamTerminal));
    assert.equal(read(batch[1].id).status,'completed');
    await __test.processGenerationTask(user.id,read(batch[0].id));
    assert.equal(read(batch[0].id).creditStatus,'refunded');
    assert.equal(read(batch[1].id).creditStatus,'charged');
    assert.equal(walletOf(user.id).balance,7.5);
    await __test.processGenerationTask(user.id,read(batch[2].id));
    assert.equal(walletOf(user.id).balance,12.5);
    const previousSong=read(child);
    const extend={...custom,requestId:'music-reference-1',musicAction:'extend',continueAt:0.3,referenceAssetIds:[previousSong.assetId]};
    for(const invalid of [{continueAt:10},{referenceAssetIds:['not-owned']}]){
      await assert.rejects(submit({...extend,...invalid}),error=>error.statusCode===400);
      assert.equal(walletOf(user.id).balance,12.5);
    }
    // An audio weight means the 0.5 s song is uploaded again, which the music service refuses under 6 s.
    for(const tooShort of [{...extend,audioWeight:50},{...extend,musicAction:'cover',continueAt:undefined,audioWeight:50}]){
      await assert.rejects(submit({...tooShort,requestId:randomUUID()}),error=>error.statusCode===400&&error.message===musicReferenceTooShortMessage);
      assert.equal(walletOf(user.id).balance,12.5);
    }
    const extension=await submit(extend);
    assert.equal(extension.status,202);
    const [parent,other]=extension.data.tasks;
    assert.deepEqual(parent.referenceAssetIds,[previousSong.assetId]);
    const service={...provider,submit:async task=>{
      assert.equal(sunoPayload(task).continue_clip_id,previousSong.musicClipId);
      return ['tail-a','tail-b'];
    }};
    await __test.runMusicGeneration(user.id,read(parent.id),service);
    const finished=read(parent.id);
    await __test.runMusicGeneration(user.id,finished,service);
    for(const output of [finished,read(other.id)]){
      assert.equal(output.status,'completed');
      assert.ok(output.duration>=0.79 && output.duration<0.95);
      assert.equal(output.musicPartial,undefined);
      assert.doesNotMatch(JSON.stringify(__test.publicGeneration(output)),/musicReferenceClipId|private-/);
    }
    assert.equal(walletOf(user.id).balance,7.5);
  }finally{
    globalThis.fetch=original;
    closeDatabase({checkpoint:false});rmSync(dir,{recursive:true,force:true});
  }
});

test('music reuses the work grid and card actions, with safe, playable audio', () => {
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const context=vm.createContext({
    ...createGenerationPresentation(),fileById:()=>({id:'asset',url:'gugu-media://track',localStatus:'saved'}),
    taskLocalSyncing:()=>false,taskDisplayStatus:task=>task.status,cloudCopyGone:()=>false,
    videoUpscale:{canUpscale:()=>false,preparationProgress:()=>null},isVideoUpscaleTask:()=>false,
    localFileAction:()=>'<button class="show-in-folder"></button>',generationModelName:()=> 'Suno v6.1',
    ...image4k,...midjourneyActions,MASKED_EDIT_LABEL:'局部重画',maskedEditModels:()=>[{id:'midjourney'}],image4kText:()=>'4K 超分 · 2 积分',state:{tasks:[]},assetImageMarkup:()=>'<img>',cardMediaAttributes:()=>'',
    modelIcon:()=>'<span class="model-logo"></span>',esc:value=>String(value).replaceAll('<','&lt;'),
  });
  vm.runInContext(app.slice(app.indexOf('function trackTime('),app.indexOf('function elementFromHtml(')),context);
  const picture={id:'p',type:'image',status:'completed',modelId:'midjourney',assetId:'asset'};
  assert.match(context.taskCard({...picture,canUpscale4k:true}),/data-action="image-4k"[^>]*aria-label="4K 超分 · 2 积分"[^>]*><span class="icon-4k"/);
  assert.match(context.taskCard({...picture,modelId:'seedream-5.5'}),/data-action="masked-edit"[^>]*aria-label="局部重画"/,'pictures of any model can be redrawn in part');
  assert.doesNotMatch(context.taskCard(picture),/image-4k|card-4k-badge/,'only pictures the server allows get the button');
  const large=context.taskCard({...picture,modelId:'midjourney-4k'});
  assert.match(large,/card-4k-badge/);
  assert.doesNotMatch(large,/data-action="(?:image-4k|regenerate)"/);
  assert.doesNotMatch(context.taskCard({...picture,midjourneyAction:{kind:'vary'}}),/data-action="regenerate"/,'a variation is made from its original, not drawn again');
  const song={...simple,id:'song',title:'<track>',status:'completed',duration:221.72,musicVersion:1,musicCoverUrl:'https://cdn2.suno.ai/image_test.jpeg'};
  const html=context.taskCard(song);
  assert.match(html,/class="task-card completed has-track"/);
  assert.match(html,/data-track-play/);
  assert.match(html,/data-action="cover"/);
  assert.match(html,/data-action="extend"/);
  assert.match(html,/data-track-seek/);
  assert.match(html,/3:41/);
  assert.match(html,/版本 1/);
  assert.match(html,/album-record/);
  assert.match(html,/album-sleeve/);
  assert.ok(html.includes(song.musicCoverUrl));
  assert.doesNotMatch(context.taskCard({...song,musicCoverUrl:''}),/data-album-cover/);
  assert.match(html,/<audio preload="none"/);
  assert.match(html,/show-in-folder/);
  assert.match(html,/data-action="regenerate"/);
  assert.doesNotMatch(html,/<track>|<video|复制视频/);
  context.fileById=()=>null;
  const pending=context.taskCard({...song,status:'running'});
  assert.match(pending,/正在生成音乐/);
  assert.doesNotMatch(pending,/<audio/);
});

test('quick music uses the same form, selector and actions as image and video',async()=>{
  const {staticEntryFile}=await import('../server/static.mjs');
  assert.equal(staticEntryFile('/music',{desktop:true}),'index.html');
  const read=file=>readFileSync(new URL('../public/'+file,import.meta.url),'utf8');
  const html=read('index.html'),app=read('app.js');
  assert.match(html,/data-route="video"[^\n]+\n\s*<button[^>]+data-route="music"/);
  for(const type of ['music','image','video']){
    const form=html.split(`<form id="${type}Form" class="generator-form`)[1].split('</form>')[0];
    const order=['class="prompt-box"','class="product-select" data-for="'+type+'Model"','class="gradient-button generate"'];
    assert.ok(order.every((token,i)=>form.indexOf(token)>(i?form.indexOf(order[i-1]):-1)));
    assert.match(form,/class="product-select-menu hidden"/);
  }
  assert.match(html,/class="segmented music-voice-switch" data-select="musicGender"/);
  assert.match(html,/data-value="none"[^>]*>纯音乐</);
  assert.ok(html.indexOf('data-select="musicMode"') < html.indexOf('id="musicPrompt"'));
  assert.match(html,/data-value="custom"[^>]*>自定义创作<\/button>\s*<button[^>]*data-value="simple"[^>]*>灵感创作</);
  assert.doesNotMatch(html,/id="musicInstrumental"|描述创作/);
  assert.match(html,/音乐风格<small class="field-optional">选填<\/small>/);
  assert.match(html,/<details class="mj-collapsible mj-advanced-details music-advanced" data-music-custom>/);
  assert.doesNotMatch(html+app+read('features/drama/director-workspace.js'),/每次最多生成两首|恢复自动|id="musicReset"/);
  for (const name of ['musicStyleWeight','musicWeirdness']) {
    assert.ok(html.includes(`id="${name}Reset"`));
  }
  assert.match(app,/dataset.for === 'musicModel' \? musicModels/);
  assert.match(app,/submitGeneration\('music',form,payload,preparation\)/);
  assert.doesNotMatch(app+html,/musicView|musicWorks|music-model-menu|musicComposerMarkup/);
});

test('music controls move genre choices with their target and reset only the edited slider', () => {
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const nodes=new Map();
  const $=selector=>{
    if(!nodes.has(selector))nodes.set(selector,{
      id:selector.slice(1), defaultValue:'50', value:'', checked:false,
      setAttribute(key,value){this[key]=value;}, focus(){}, replaceChildren(){},
      addEventListener(name,handler){this[name]=handler;},
      append(child){child.parentElement=this;},
    });
    return nodes.get(selector);
  };
  const state={route:'music',config:{music:{enabled:true},modelPrices:[{modelId:'suno-v6.1',unit:'song',credits:2.5}]}};
  const context=vm.createContext({
    state,$,$$:()=>[],Option:class {},newMusicDraft,musicModels,musicQuantityMax,musicPromptField,changeMusicMode,musicTags,
    mountMusicReference(){},toast(){},syncSegmentedControl(){},refreshProductSelect(){},autoResizePrompt(){},toggleClass(){},
  });
  const start=app.indexOf('let musicDraft = newMusicDraft();');
  vm.runInContext(app.slice(start,app.indexOf("$('#musicForm').onkeydown",start)),context);
  context.syncMusicForm();
  assert.equal($('#musicTags').parentElement,$('#musicGenre'));
  assert.equal($('#musicHelp').textContent,'');
  assert.equal($('#musicQuantity').value,2);
  assert.match($('#musicUnitPrice').textContent,/¥0\.25 \/ 首/);
  assert.equal($('#musicCost').textContent,5);
  $('#musicQuantityIncrease').onclick();
  assert.equal($('#musicQuantity').value,4);
  assert.equal($('#musicCost').textContent,10);
  $('#musicQuantityDecrease').onclick();
  assert.equal($('#musicQuantityDecrease').disabled,true);
  const edit=(id,value)=>{
    const target=$('#'+id);
    target.value=value;
    $('#musicForm').input({target});
  };
  assert.equal($('#musicForm .generate').disabled,false);
  assert.match(context.musicMissingPrompt(vm.runInContext('musicDraft',context)),/写下歌词/);
  edit('musicPrompt','夏日的微风');
  assert.equal(context.musicMissingPrompt(vm.runInContext('musicDraft',context)),'');
  assert.equal($('#musicForm .generate').disabled,false);
  edit('musicStyle','古风');
  edit('musicStyleWeight','0');
  edit('musicWeirdness','75');
  assert.equal($('#musicStyleWeightReset').hidden,false);
  $('#musicStyleWeightReset').onclick();
  assert.equal($('#musicStyleWeightReset').hidden,true);
  assert.equal($('#musicStyleWeightValue').textContent,'自动');
  assert.equal($('#musicWeirdnessValue').textContent,'75%');
  assert.equal($('#musicWeirdnessReset').hidden,false);
  $('#musicGender').value='f';
  $('#musicGender').change();
  $('#musicGender').value='none';
  $('#musicGender').change();
  assert.equal($('#musicTags').parentElement,$('#musicWriting'));
  assert.equal($('#musicPrompt').value,'古风');
  assert.equal($('#musicGender').value,'none');
  $('#musicGender').value='';
  $('#musicGender').change();
  assert.equal($('#musicPrompt').value,'夏日的微风');
  assert.equal(vm.runInContext('musicDraft',context).vocalGender,'');
  $('#musicGender').value='m';
  $('#musicGender').change();
  assert.equal(vm.runInContext('musicDraft',context).vocalGender,'m');
  $('#musicMode').value='simple';
  $('#musicMode').change();
  assert.equal($('#musicTags').parentElement,$('#musicWriting'));
  assert.equal($('#musicGender').value,'');
  $('#musicMode').value='custom';
  $('#musicMode').change();
  assert.equal($('#musicGender').value,'m');
  state.config.music.enabled=false;
  context.updateMusicCost();
  assert.match($('#musicHelp').textContent,/暂不可用/);
});

test('Suno covers match their own clip even for a reversed list and reject unrelated URLs',async()=>{
  const clips=[randomUUID(),randomUUID()];
  const data=clips.map(id=>({id,status:'complete',image_url:`https://cdn2.suno.ai/image_${id}.jpeg`,audio_url:'https://example.org/'+id}));
  const provider=createSunoProvider({apiKey:'test',fetchImpl:async()=>({ok:true,json:async()=>({code:200,data})}),download:async()=>({buffer:Buffer.from('ID3abc')})});
  const second=await provider.poll(clips[1]);
  assert.equal(second.clipId,clips[1]);
  assert.equal(second.coverUrl,data[1].image_url);
  for(const url of ['javascript:alert(1)','https://cdn2.suno.ai.example.com/test.jpeg','https://example.org/test.png','https://cdn2.suno.ai/test.svg']){
    assert.equal(sunoCoverUrl(url,'private'),'');
  }
});

test('playing a second recording pauses the previous one and seeking updates the elapsed time',()=>{
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const button={setAttribute(key,value){this[key]=value;}}, range={style:{setProperty(){}},setAttribute(){}}, elapsed={};
  const fields={'[data-track-play]':button,'[data-track-seek]':range,'[data-elapsed]':elapsed,'[data-duration]':{}};
  const card={querySelector:key=>fields[key],classList:{toggle(){}}};
  const previous={paused:false,pause(){this.paused=true;}};
  const audio={paused:true,currentTime:0,duration:212,readyState:1,getAttribute:()=> '歌曲',addEventListener(k,fn){this['on'+k]=fn;},play(){this.paused=false;this.onplay();},pause(){this.paused=true;this.onpause();}};
  const context=vm.createContext({$$:()=>[audio,previous]});
  vm.runInContext(source.slice(source.indexOf('function trackTime('),source.indexOf('function taskCard(')),context);
  context.bindTrackPlayer(card,audio);
  button.onclick();
  assert.equal(previous.paused,true);
  assert.equal(button['aria-label'],'暂停歌曲');
  range.value=74;
  range.oninput();
  assert.equal(elapsed.textContent,'1:14');
  button.onclick();
  assert.equal(audio.paused,true);
});

test('speech composer import change reaches users through refreshed cache keys', async () => {
  const { readFile } = await import('node:fs/promises');
  const entries = [
    ['index.html', '/app.js?v=713'],
    ['app.js', './drama-studio.js?v=364'],
    ['app.js', './features/agent/workspace.js?v=231'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=253'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=253'],
    ['features/drama/director-workspace.js', '../speech/composer.js?v=6'],
    ['features/speech/composer.js', './catalog.js?v=4'],
  ];
  for (const [file, url] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});

test('one song can be used for either action, preserving lyrics, cut and separate simple-mode draft',()=>{
  const draft=createCanvasGenerationDraft('music');
  const file={kind:'audio',id:'song-a',name:'晚风',duration:31.25};
  Object.assign(draft,custom);
  selectMusicReference(draft,file);
  draft.audioWeight=0;
  assert.equal(linkError(draft,{kind:'audio',id:'song-a'}),'');
  const body=sunoPayload({...quote(canvasGenerationPayload(draft)).request,musicReferenceClipId:'clip-1'});
  assert.equal(body.cover_clip_id,'clip-1');
  assert.equal(body.continue_clip_id,undefined);
  assert.equal(body.metadata.control_sliders.audio_weight,0);
  assert.ok(body.metadata.can_control_sliders.includes('audio_weight'));
  changeMusicMode(draft,'custom',false,'extend');
  assert.equal(draft.prompt,'');
  draft.prompt='下一段';
  draft.continueAt=musicCut(40,file.duration);
  assert.equal(draft.continueAt,31.2);
  assert.equal(musicTime(96.5),'1:36');
  const [restored]=normalizeDirectorWorkspace({generationDrafts:[draft]}).generationDrafts;
  assert.equal(canvasGenerationPayload(restored).continueAt,31.2);
  changeMusicMode(restored,'simple',false);
  restored.prompt='新的灵感';
  assert.equal(canvasGenerationPayload(restored).referenceAssetIds,undefined);
  changeMusicMode(restored,'custom',false);
  assert.equal(restored.prompt,'下一段');
  selectMusicReference(restored,null);
  assert.equal(restored.prompt,custom.prompt);
  assert.equal(restored.continueAt,null);
  assert.equal(restored.audioWeight,null);
  assert.deepEqual(canvasGenerationPayload(restored),custom);
  const input={...custom,musicAction:'extend',continueAt:20,referenceAssetIds:[file.id]};
  for(const patch of [{musicMode:'simple'},{continueAt:-5},{continueAt:0},{audioWeight:101},{referenceAssetIds:[]},{referenceAssetIds:['a','b']}]){
    assert.throws(()=>quote({...input,...patch}),e=>e.statusCode===400);
  }
});

test('music reference upload resumes with the saved task and only submits a ready clip once',async()=>{
  const calls=[];
  const replies=[{task_id:'audio-a+b'},{state:'running'},{status:'complete',id:'uploaded-clip'},[{task_id:'song-1'},{task_id:'song-2'}]];
  const provider=createSunoProvider({apiKey:'test',fetchImpl:async(url,options)=>{
    calls.push({url,body:options.body&&JSON.parse(options.body)});
    return {ok:true,json:async()=>({code:200,data:replies.shift()})};
  }});
  const task={...custom,musicAction:'extend',audioWeight:75,continueAt:9.5,
    musicUploadId:await provider.uploadAudio('https://example.org/demo.wav','wav'),musicUploadAt:new Date().toISOString()};
  const deps={provider,second:{},save:async()=>{}};
  await advanceMusicJob(task,deps);
  assert.equal(task.musicStartedAt,undefined);
  const resumed=structuredClone(task);
  await advanceMusicJob(resumed,deps);
  assert.deepEqual(resumed.musicIds,['song-1','song-2']);
  assert.ok(calls[0].url.endsWith('/uploads/audio'));
  assert.deepEqual(calls[0].body,{file:'https://example.org/demo.wav',extension:'wav'});
  assert.ok(calls[1].url.endsWith('/uploads/feed?task_id=audio-a%2Bb'));
  assert.equal(calls[3].body.continue_clip_id,'uploaded-clip');
  assert.equal(calls[3].body.continue_at,9.5);
  assert.equal(calls[3].body.metadata.control_sliders.audio_weight,.75);
  assert.equal(calls[3].body.cover_clip_id,undefined);
});

test('a rejected reference upload says it may contain a released song or lyrics, and the picker says so up front',async()=>{
  const provider={pollUpload:async()=>({failed:true})};
  const task={...custom,musicAction:'cover',musicUploadId:'upload-1',musicUploadAt:new Date().toISOString()};
  await assert.rejects(advanceMusicJob(task,{provider,second:{},save:async()=>{}}),/已发行的歌曲或歌词/);
  const source=readFileSync(new URL('../public/features/music/reference.js',import.meta.url),'utf8');
  assert.match(source,/添加参考音频<\/button><p>请使用原创音乐，已发行歌曲及演唱其歌词的录音无法使用<\/p>/);
  const {__test}=await import('../server.mjs');
  for(const error of ['这段音频可能包含已发行的歌曲或歌词，请换一段原创音乐','参考音频不可用，请换一段音频']){
    assert.match(__test.generationFailure({type:'audio',musicAction:'cover',status:'failed',creditStatus:'refunded',error}).suggestion,/可能包含已发行的歌曲或歌词，请换一段原创音乐/);
  }
  assert.equal(__test.generationFailure({type:'audio',musicAction:'cover',status:'failed',creditStatus:'refunded',error:'参考音频处理超时'}).suggestion,'请检查参考音频，或换一段音乐重试。');
});

test('Suno lyrics submits once, polls pending to drafts, and marks terminal failures for refund', async () => {
  const calls = [];
  const replies = [
    'lyric-1',
    { task_id:'lyric-1', action:'lyrics', state:'running', data:null },
    { task_id:'lyric-1', action:'lyrics', state:'succeeded', data:{
      ret_a:{ status:'complete', title:'雨夜'.repeat(50), text:'第一段\n'.repeat(2000) },
      ret_b:{ status:'complete', title:'微光', text:'一行灯火等我回家' },
    }},
    { task_id:'lyric-1', action:'lyrics', state:'succeeded', data:{
      ret_a:{ status:'error', title:'失败', text:'' },
      ret_b:{ status:'complete', title:'独白', text:'只有这一版可用' },
    }},
    { task_id:'lyric-1', action:'lyrics', state:'error', data:null },
    { task_id:'other', action:'lyrics', state:'succeeded', data:{ ret_a:{ status:'complete', title:'x', text:'y' } } },
  ];
  const provider = createSunoProvider({
    apiKey:'test',
    baseUrl:'https://duomiapi.com',
    fetchImpl:async (url, options) => {
      calls.push({ url, method:options.method, body:options.body && JSON.parse(options.body) });
      return { ok:true, json:async () => ({ code:200, data:replies.shift() }) };
    },
  });
  const id = await provider.submitLyrics('写一首雨夜的歌');
  assert.equal(id, 'lyric-1');
  assert.equal(calls[0].url, 'https://duomiapi.com/api/suno/submit/lyrics');
  assert.deepEqual(calls[0].body, { prompt:'写一首雨夜的歌' });
  assert.equal(await provider.pollLyrics(id), null);
  const two = await provider.pollLyrics(id);
  assert.equal(two.length, 2);
  assert.equal(two[0].title.length, 80);
  assert.equal(two[0].text.length, 5000);
  assert.deepEqual(two[1], { title:'微光', text:'一行灯火等我回家' });
  assert.deepEqual(await provider.pollLyrics(id), [{ title:'独白', text:'只有这一版可用' }]);
  await assert.rejects(provider.pollLyrics(id), error => error.upstreamTerminal === true);
  await assert.rejects(provider.pollLyrics(id), error => error.upstreamTerminal === undefined);
});

test('AI lyrics writer previews two versions before replacing, shows refund status, and resumes the same request', async () => {
  const originalDocument = globalThis.document;
  const makeNode = (tag = 'div', attrs = {}) => {
    const node = {
      tag, attrs:{}, children:[], hidden:false, disabled:false, value:'', textContent:'', isConnected:false, ...attrs,
      setAttribute(name, value) { this.attrs[name] = String(value); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = [...items]; },
      focus() {},
      showModal() { this.isConnected = true; },
      close() { this.isConnected = false; this.onclose?.(); },
      remove() { this.isConnected = false; },
    };
    return node;
  };
  let lastDialog = null;
  globalThis.document = {
    body:{ append(el) { el.isConnected = true; } },
    createTextNode:text => ({ text }),
    createElement(tag) {
      if (tag !== 'dialog') return makeNode(tag);
      const nodes = {
        close:makeNode('button'), status:makeNode('p', { hidden:true }),
        history:makeNode('section', { hidden:true }), 'history-list':makeNode('div'),
        versions:makeNode('fieldset', { hidden:true }),
        options:makeNode('div'), preview:makeNode('div', { hidden:true }), title:makeNode('strong'),
        text:makeNode('pre'), generate:makeNode('button'), apply:makeNode('button', { hidden:true }),
      };
      const textarea = makeNode('textarea');
      const dialog = Object.assign(makeNode('dialog'), {
        _nodes:nodes, _textarea:textarea,
        set innerHTML(_) {},
        querySelector(sel) {
          if (sel === 'textarea') return textarea;
          const match = /^\[data-(.+)\]$/.exec(sel);
          return match ? nodes[match[1]] : null;
        },
      });
      lastDialog = dialog;
      return dialog;
    },
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  try {
    const draft = newMusicDraft();
    draft.prompt = '原来的歌词';
    const balances = [];
    const sentIds = [];
    let historyItems = [];
    let nextReply = () => ({ id:'lyrics-rec-1', status:'completed', balance:9, createdAt:'2026-12-18T10:00:00.000Z', lyrics:[
      { title:'雨夜', text:'第一版歌词正文' },
      { title:'微光', text:'第二版歌词正文' },
    ]});
    const request = async (url, options) => {
      if (!options?.method && url === '/api/music/lyrics') return { items:historyItems };
      if (options?.body) sentIds.push(JSON.parse(options.body).requestId);
      return nextReply();
    };
    openLyricsWriter({
      draft, request, canApply:() => true, hasLyrics:() => Boolean(draft.prompt.trim()),
      onBalance:balance => balances.push(balance),
      apply:text => { draft.prompt = text; },
    });
    lastDialog._textarea.value = '写一首雨夜的歌';
    await lastDialog._nodes.generate.onclick();
    assert.equal(draft.prompt, '原来的歌词');
    assert.equal(lastDialog._nodes.history.hidden, false);
    assert.equal(lastDialog._nodes['history-list'].children.length, 1);
    assert.equal(lastDialog._nodes.versions.hidden, false);
    assert.equal(lastDialog._nodes.apply.hidden, false);
    assert.equal(lastDialog._nodes.apply.textContent, '替换歌词');
    assert.equal(lastDialog._nodes.title.textContent, '雨夜');
    assert.equal(lastDialog._nodes.text.textContent, '第一版歌词正文');
    lastDialog._nodes.options.children[1].children[0].onchange();
    assert.equal(lastDialog._nodes.title.textContent, '微光');
    assert.equal(lastDialog._nodes.text.textContent, '第二版歌词正文');
    lastDialog._nodes.apply.onclick();
    assert.equal(draft.prompt, '第二版歌词正文');
    assert.equal(lastDialog.isConnected, false);
    assert.deepEqual(balances, [9, 9]);

    // Reopening the same draft restores the just-generated versions so the user can switch without paying again.
    openLyricsWriter({
      draft, request, canApply:() => true, hasLyrics:() => Boolean(draft.prompt.trim()),
      apply:text => { draft.prompt = text; },
    });
    assert.equal(lastDialog._nodes.preview.hidden, false);
    assert.equal(lastDialog._nodes.title.textContent, '雨夜');
    assert.equal(lastDialog._nodes.text.textContent, '第一版歌词正文');
    lastDialog._nodes.apply.onclick();
    assert.equal(draft.prompt, '第一版歌词正文');

    // A fresh draft (e.g. after reload or switching surface) loads recent lyrics history from the server.
    const freshDraft = newMusicDraft();
    historyItems = [
      { id:'lyrics-rec-1', prompt:'写一首雨夜的歌', createdAt:'2026-12-18T10:00:00.000Z', lyrics:[
        { title:'雨夜', text:'第一版歌词正文' },
        { title:'微光', text:'第二版歌词正文' },
      ]},
    ];
    openLyricsWriter({
      draft:freshDraft, request, canApply:() => true, hasLyrics:() => Boolean(freshDraft.prompt.trim()),
      apply:text => { freshDraft.prompt = text; },
    });
    await flush();
    assert.equal(lastDialog._nodes.history.hidden, false);
    assert.equal(lastDialog._nodes['history-list'].children.length, 1);
    assert.equal(lastDialog._nodes.preview.hidden, true);
    lastDialog._nodes['history-list'].children[0].onclick();
    assert.equal(lastDialog._nodes['history-list'].children[0].attrs['aria-pressed'], 'true');
    assert.equal(lastDialog._nodes.preview.hidden, false);
    assert.equal(lastDialog._nodes.apply.textContent, '使用歌词');
    lastDialog._nodes.options.children[1].children[0].onchange();
    lastDialog._nodes.apply.onclick();
    assert.equal(freshDraft.prompt, '第二版歌词正文');
    historyItems = [];

    // Network failure keeps requestId across dialog reopen so the same attempt is resumed.
    const retryDraft = newMusicDraft();
    nextReply = () => { throw new Error('网络暂时中断'); };
    openLyricsWriter({
      draft:retryDraft, request, canApply:() => true, hasLyrics:() => false,
      onBalance:balance => balances.push(balance),
      apply:text => { retryDraft.prompt = text; },
    });
    lastDialog._textarea.value = '海边落日';
    await lastDialog._nodes.generate.onclick();
    assert.equal(lastDialog._nodes.generate.textContent, '继续查看');
    lastDialog._nodes.close.onclick();

    nextReply = () => ({ status:'failed', refunded:true, balance:9 });
    openLyricsWriter({
      draft:retryDraft, request, canApply:() => true, hasLyrics:() => false,
      onBalance:balance => balances.push(balance),
      apply:text => { retryDraft.prompt = text; },
    });
    assert.equal(lastDialog._textarea.value, '海边落日');
    assert.equal(lastDialog._nodes.generate.textContent, '继续查看');
    await lastDialog._nodes.generate.onclick();
    assert.equal(sentIds[1], sentIds[2]);
    assert.equal(lastDialog._nodes.status.textContent, '歌词生成失败，1 积分已退回。');
    assert.equal(retryDraft.prompt, '');
    lastDialog._nodes.close.onclick();

    // 402 insufficient credits clears requestId so the user is not told to resume a missing task.
    nextReply = () => { throw Object.assign(new Error('积分不足'), { status:402 }); };
    openLyricsWriter({
      draft:retryDraft, request, canApply:() => true, hasLyrics:() => false,
      apply:text => { retryDraft.prompt = text; },
    });
    lastDialog._textarea.value = '星空';
    await lastDialog._nodes.generate.onclick();
    assert.equal(lastDialog._nodes.generate.textContent, '生成歌词 · 1 积分');
    lastDialog._nodes.close.onclick();

    const credits = createCreditPresentation();
    assert.equal(credits.creditModelName({ modelId:'suno-lyrics' }), 'Suno');
    assert.equal(credits.creditSpendType({ modelId:'suno-lyrics' }), 'AI 写词');
  } finally {
    globalThis.document = originalDocument;
  }
});

test('a cover may keep the lyrics empty and only change the voice or style, while extend still needs lyrics', () => {
  const draft = { ...newMusicDraft(), style:'爵士', vocalGender:'m' };
  selectMusicReference(draft, { id:'a1', kind:'audio', name:'原曲.mp3', duration:120 }, 'cover');
  assert.equal(musicPromptField(draft).label, '歌词（选填）');
  const payload = musicPayload(draft);
  assert.equal(payload.prompt, '');
  assert.equal(payload.musicAction, 'cover');
  assert.equal(payload.vocalGender, 'm');
  assert.equal(sunoPayload({ ...payload, musicReferenceClipId:'clip-1' }).prompt, '');
  const extend = { ...newMusicDraft() };
  selectMusicReference(extend, { id:'a1', kind:'audio', name:'原曲.mp3', duration:120 }, 'extend');
  extend.continueAt = 30;
  assert.throws(() => musicPayload(extend), /歌词/);
  assert.throws(() => musicPayload(newMusicDraft()), /歌词/);
});

// Mono 16 kHz PCM: an audible tone for `tone` seconds, then `silence` seconds of silence.
function toneThenSilence(tone,silence){
  const samples=Math.round((tone+silence)*16000), data=Buffer.alloc(44+samples*2);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(samples*2,40);
  for(let i=0;i<tone*16000;i++)data.writeInt16LE(Math.round(Math.sin(i/16000*2*Math.PI*440)*8000),44+i*2);
  return data;
}

test('Suno songs in a plain MP4 container are kept as M4A audio and stored as MP3',async()=>{
  const id=randomUUID();
  const mp4=Buffer.concat([Buffer.from([0,0,0,0x1c]),Buffer.from('ftypisom'),Buffer.alloc(20)]);
  const provider=createSunoProvider({apiKey:'test',fetchImpl:async()=>({ok:true,json:async()=>({code:200,data:{task_id:id,state:'succeeded',clip_id:id,audio_url:'http://cn4.example.org/'+id+'.m4a'}})}),download:async()=>({buffer:mp4})});
  const result=await provider.poll(id);
  assert.equal(result.format,'m4a');
  assert.equal(result.mimeType,'audio/mp4');
  const dir=mkdtempSync(path.join(tmpdir(),'music-encode-'));
  try {
    const encoded=await encodeMusicMp3(dir,{data:toneThenSilence(1,0),format:'wav',mimeType:'audio/wav',title:'歌'});
    assert.equal(encoded.format,'mp3');
    assert.equal(encoded.mimeType,'audio/mpeg');
    assert.equal(encoded.title,'歌');
    assert.equal(encoded.data.subarray(0,3).toString(),'ID3');
  } finally { rmSync(dir,{recursive:true,force:true}); }
  const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
  assert.match(server,/task\.musicAction !== 'extend' && result\.format === 'm4a'\) \{\n\s+audio = await withMediaTempDir\('music-encode', dir => encodeMusicMp3\(dir, result\)\);/);
});

test('a music poll error is recorded and the same error repeated fails the song early',async()=>{
  const task={id:'song',providerTaskId:'a',musicIds:['a','b'],submittedAt:new Date(0).toISOString()}, second={};
  let reply='音乐文件无法播放';
  const deps={second,save:async()=>{},deliver:async()=>{},now:()=>60_000,
    provider:{poll:async id=>{if(id==='a')throw new Error(reply);return {pending:true};}}};
  const warn=console.warn, logged=[];
  console.warn=(...args)=>logged.push(args);
  try {
    for(let i=1;i<MUSIC_POLL_ERROR_LIMIT;i++)await advanceMusicJob(task,deps);
    assert.deepEqual(task.musicFailures,[]);
    assert.equal(task.lastPollError,'音乐文件无法播放');
    assert.ok(task.lastPollErrorAt);
    // A different error starts the count again.
    reply='暂时无法获取音乐';
    await advanceMusicJob(task,deps);
    assert.equal(task.musicPollErrors.a.count,1);
    reply='音乐文件无法播放';
    for(let i=0;i<MUSIC_POLL_ERROR_LIMIT;i++)await advanceMusicJob(task,deps);
    assert.deepEqual(task.musicFailures,['a']);
  } finally { console.warn=warn; }
  assert.deepEqual(logged[0],['[music] poll failed',{generationId:'song',providerTaskId:'a',count:1,message:'音乐文件无法播放'}]);
});

test('the silent ending of a reference is found so a continuation is not started inside it',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'music-silence-'));
  try {
    const cases=[[toneThenSilence(2,1.5),2],[toneThenSilence(2,0.2),2.2],[toneThenSilence(0,2),0]];
    for(const [index,[data,expected]] of cases.entries()){
      const file=path.join(dir,`case-${index}.wav`);
      writeFileSync(file,data);
      const {durationSeconds}=await probeAudioTrack(file);
      assert.ok(Math.abs(await musicSoundEnd(file,durationSeconds)-expected)<0.1,`case ${index}`);
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
  const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
  assert.match(server,/request\.continueAt > soundEnd \+ 0\.5/);
  assert.match(server,/续写起点在音频结尾的静音里，请选在 \$\{Math\.floor\(soundEnd \* 10\) \/ 10\} 秒之前/);
});

test('the music picker starts a continuation where the sound ends and warns inside a silent ending',()=>{
  const rate=11025;
  const clip=(tone,silence)=>{
    const samples=new Float32Array(Math.round((tone+silence)*rate));
    for(let i=0;i<tone*rate;i++)samples[i]=Math.sin(i/rate*2*Math.PI*440)*.25;
    return samples;
  };
  assert.ok(Math.abs(clientSoundEnd(clip(8.7,1.6),rate)-8.7)<.06);
  assert.equal(clientSoundEnd(clip(2,.2),rate),clip(2,.2).length/rate);
  assert.equal(clientSoundEnd(clip(0,2),rate),0);
  const source=readFileSync(new URL('../public/features/music/reference.js',import.meta.url),'utf8');
  assert.match(source,/已放在声音结束的位置（'\+at\+' 秒），从这里接着写。可拖动圆点或输入秒数调整。/);
  assert.match(source,/这里之后已经没有声音，从这里续写可能只会得到一段空白。/);
  assert.match(source,/移到声音结束处（/);
  // A start the user chose is kept; only a placed one follows the sound.
  assert.match(source,/if\(!extend \|\| \(draft\.continueAt!=null && placedFor\.get\(draft\)!==file\.id\)\) return;/);
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.match(css,/\.music-ref p\.is-warning\{color:var\(--warning\)\}/);
  for(const [file,url] of [['index.html','/app.js?v=713'],['index.html','/styles.css?v=468'],['app.js','./features/music/reference.js?v=4'],['features/drama/director-workspace.js','../music/reference.js?v=4'],['drama-studio.js','./features/drama/director-workspace.js?v=253'],['features/agent/workspace.js','../drama/director-workspace.js?v=253'],['app.js','./drama-studio.js?v=364'],['app.js','./features/agent/workspace.js?v=231']]){
    assert.ok(readFileSync(new URL('../public/'+file,import.meta.url),'utf8').includes(url),file+': missing '+url);
  }
});
