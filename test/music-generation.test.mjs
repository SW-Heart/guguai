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
import { createSunoProvider, sunoPayload, sunoCoverUrl } from '../providers/duomi-suno.mjs';
import { musicQuote, advanceMusicJob } from '../services/music-generation.mjs';
import { changeMusicMode, musicPromptField, musicTags, toggleMusicTag, newMusicDraft, musicModels, musicQuantityMax } from '../public/features/music/catalog.js';
import vm from 'node:vm';
import { createGenerationPresentation } from '../public/features/generation/presentation.js';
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

test('music drafts preserve separate lyrics, description and instrumental style on reopen, with text links only', () => {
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
    modelIcon:()=>'<span class="model-logo"></span>',esc:value=>String(value).replaceAll('<','&lt;'),
  });
  vm.runInContext(app.slice(app.indexOf('function trackTime('),app.indexOf('function elementFromHtml(')),context);
  const song={...simple,id:'song',title:'<track>',status:'completed',duration:221.72,musicVersion:1,musicCoverUrl:'https://cdn2.suno.ai/image_test.jpeg'};
  const html=context.taskCard(song);
  assert.match(html,/class="task-card completed has-track"/);
  assert.match(html,/data-track-play/);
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
    syncSegmentedControl(){},refreshProductSelect(){},autoResizePrompt(){},toggleClass(){},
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
    ['index.html', '/app.js?v=681'],
    ['app.js', './drama-studio.js?v=344'],
    ['app.js', './features/agent/workspace.js?v=209'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=233'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=233'],
    ['features/drama/director-workspace.js', '../speech/composer.js?v=6'],
    ['features/speech/composer.js', './catalog.js?v=4'],
  ];
  for (const [file, url] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});
