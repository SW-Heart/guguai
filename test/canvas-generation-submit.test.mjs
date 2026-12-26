import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
const read=file=>readFileSync(new URL(`../public/${file}`,import.meta.url),'utf8');
const source=read('features/drama/director-workspace.js');
const links=await import('../public/features/drama/canvas-links.js');
test('a speech generator renders its result in the editable frame',()=>{
  const type='audio';
  for(const status of ['queued','running','completed','failed']){
    const draft={id:'g',type,prompt:'画面描述'};
    const result={id:'r',parentId:'g',taskId:'t',status,prompt:'生成时的描述'};
    const media=status==='completed'?{kind:type,url:'/result'}:null;
    const context=vm.createContext({...links,workspace:()=>({}),isDocumentCard:()=>false,liveDrafts:()=>[draft,result],
      bridge:{task:()=>({status,progress:42}),media:()=>media},
      generationFrameState:(status,hasMedia)=>hasMedia?'completed':status,generationTaskStatus:task=>task?.status,
      resultFrame:config=>config});
    vm.runInContext(source.slice(source.indexOf('  function nodeContent(n) {'),source.indexOf('  function nodeBounds(')),context);
    const rendered=context.nodeContent({kind:'canvas-generation',title:'生成',item:draft});
    assert.equal(rendered.state,status);assert.equal(rendered.media,media);
    assert.equal(rendered.caption,'生成时的描述');assert.equal(rendered.kind,type);
    draft.status='submitting';
    const pending=context.nodeContent({kind:'canvas-generation',title:'生成',item:draft});
    assert.equal(pending.media,null);assert.equal(pending.caption,'画面描述');
  }
});
function fixture(result,{entity=null,links:linked=[],describe=()=>null,quote={priceVersion:'price-v1'}}={}){
  const draft={id:'canvas-gen-draft',type:'image',prompt:'人物半身照',aspect:'3:4',attachments:[],taskId:'',...(entity?{entity}:{})};
  const workspace={generationDrafts:[draft],links:linked,positions:{[draft.id]:{x:10,y:20,width:280,height:320}}};
  const requests=[],messages=[],saves=[],uploads=[],focused=[],selected=[];
  const context=vm.createContext({activeGenerationId:draft.id,submittingDrafts:new Map(),shownTrialUses:{id:"",uses:0},epoch:1,generationDraft:id=>workspace.generationDrafts.find(item=>item.id===id),workspace:()=>workspace,
    canvasGenerationPayload:request=>({type:request.type,prompt:request.prompt,referenceAssetIds:request.attachments.map(file=>file.id)}),generationConfig:()=>({}),renderGenerationComposer(){},syncCanvas(){},scheduleCanvasSave:now=>saves.push(now),crypto:{randomUUID},
    closeGenerationMenu(){},canvas:{selectNodes:ids=>{selected.push(...ids);const node=workspace.generationDrafts.find(item=>item.id===ids[0]);context.activeGenerationId=node?.taskId?'':node?.id||'';}},focusNewCanvasContent:ids=>focused.push(...ids),
    describeInput:describe,liveCanvasNodes:()=>[{id:'other',x:386,y:20,width:200,height:200}],nodeRect:node=>({x:node.x,y:node.y,width:node.width,height:node.height}),
    canvasGenerationFrameSize:()=>({width:240,height:320}),isMidjourneyModel:()=>false,...links,
    bridge:{toast:message=>messages.push(message),prepareCloudFiles:async files=>{uploads.push(files.map(file=>file.id));return files.map(file=>({id:`cloud-${file.id}`}));},
      agentApi:async(url,options)=>{requests.push({url,options});if(url==='/api/model-quote')return quote;if(result instanceof Error)throw result;return result;}}});
  vm.runInContext(source.slice(source.indexOf('  function generationRequest(draft){'),source.indexOf('  function mount()')),context);
  return {context,draft,workspace,requests,messages,saves,uploads,focused,selected,submit:()=>context.submitGenerationArea()};
}
test('storyboard submission closes the composer and focuses the new pending output',async()=>{
  const f=fixture({id:'shot-task',status:'queued'});f.draft.role='shot';f.draft.type='video';
  await f.submit();
  const output=f.workspace.generationDrafts[1];
  assert.equal(f.context.activeGenerationId,'');
  assert.deepEqual(f.focused,[output.id]);assert.deepEqual(f.selected,[output.id]);
  assert.ok(f.workspace.positions[output.id]);assert.equal(output.taskId,'shot-task');
});
test('failed storyboard submission retains the editable composer without moving the viewport',async()=>{
  const f=fixture(new Error('余额不足'));f.draft.role='shot';
  await f.submit();
  assert.equal(f.context.activeGenerationId,f.draft.id);assert.deepEqual(f.focused,[]);assert.deepEqual(f.selected,[]);
});
for(const type of ['image','video'])test(`single ${type} responses create independent frames and keep the generator editable`,async()=>{
  const f=fixture({id:'accepted-task',status:'queued',balance:98});f.draft.type=type;
  await f.submit();
  assert.equal(f.draft.taskId,'');assert.equal(f.draft.prompt,'人物半身照');assert.equal(f.workspace.generationDrafts.length,2);
  const result=f.workspace.generationDrafts[1];
  assert.equal(result.taskId,'accepted-task');assert.equal(result.status,'queued');assert.equal(result.parentId,f.draft.id);
  assert.ok(f.workspace.positions[result.id]);
  assert.equal(links.displayedResult(f.workspace.generationDrafts,f.draft),null);
  assert.deepEqual(f.workspace.positions[f.draft.id],{x:10,y:20,width:280,height:320});
  assert.deepEqual(f.messages,['已开始生成']);assert.deepEqual(f.saves,[true]);assert.equal(f.context.activeGenerationId,'');
  assert.deepEqual(f.selected,[result.id]);assert.deepEqual(f.focused,[result.id]);
  const request=f.requests.find(request=>request.url==='/api/generations');assert.equal(request.options.headers['Idempotency-Key'],JSON.parse(request.options.body).requestId);
  f.context.activeGenerationId=f.draft.id;
  await f.submit();
  const next=f.workspace.generationDrafts.at(-1);
  assert.equal(f.workspace.generationDrafts.filter(item=>item.parentId===f.draft.id).length,2);
  assert.notDeepEqual(f.workspace.positions[next.id],f.workspace.positions[result.id]);
});

for(const kind of ['character','location','prop'])test(`${kind} submission closes the composer and selects the pending output`,async()=>{
  const f=fixture({tasks:[{id:'first',status:'running'},{id:'second',status:'queued'}]},{entity:{kind,name:'素材'}});
  await f.submit();
  const outputs=f.workspace.generationDrafts.slice(1);
  assert.equal(f.context.activeGenerationId,'');
  assert.deepEqual(f.selected,[outputs[0].id]);assert.deepEqual(f.focused,outputs.map(item=>item.id));
  assert.ok(f.workspace.positions[outputs[0].id]);
  assert.equal(outputs[0].status,'running');assert.equal(outputs[1].status,'queued');
});
test('a delayed submission does not change the node or composer the user switched to',async()=>{
  const f=fixture({id:'accepted-task',status:'queued'},{entity:{kind:'character',name:'外婆'}});
  const api=f.context.bridge.agentApi;
  let accept;
  f.context.bridge.agentApi=(...args)=>new Promise(resolve=>{accept=()=>resolve(api(...args));});
  const pending=f.submit();
  f.context.activeGenerationId='another-node';
  accept();await pending;
  assert.equal(f.context.activeGenerationId,'another-node');
  assert.deepEqual(f.selected,[]);assert.deepEqual(f.focused,[]);
  assert.equal(f.workspace.generationDrafts[1].taskId,'accepted-task');
});
for(const type of ['image','video'])test(`a batch of four ${type} results occupies four frames`,async()=>{
  const tasks=Array.from({length:4},(_,index)=>({id:`task-${index+1}`,status:index===0?'running':'queued'}));
  const f=fixture({tasks});f.draft.type=type;
  await f.submit();
  const outputs=f.workspace.generationDrafts.slice(1);
  assert.deepEqual(Array.from(outputs,item=>item.taskId),tasks.map(task=>task.id));
  assert.deepEqual(f.focused,Array.from(outputs,item=>item.id));
  const positions=outputs.map(item=>f.workspace.positions[item.id]);
  assert.ok(positions.every(Boolean));
  assert.equal(new Set(positions.map(({x,y})=>`${x},${y}`)).size,4);
  assert.deepEqual(f.messages,['已开始生成 4 个']);
});

test('saved visual results are visible after reopening, including older results',()=>{
  const generator={id:'g',type:'image',primaryId:'r2',expanded:false};
  const results=Array.from({length:5},(_,index)=>({id:`r${index+1}`,parentId:'g',type:'image',taskId:`task-${index+1}`}));
  const drafts=[generator,...results],hidden=['r5'];
  const context=vm.createContext({...links,workspace:()=>({hiddenIds:hidden}),
    liveDrafts:()=>drafts.filter(item=>!hidden.includes(item.id)),nodes:()=>drafts,
    bridge:{task:()=>({status:'completed'})}});
  const start=source.indexOf('  const hiddenIds='),end=source.indexOf('  const revealCanvasItem=',start);
  const visible=vm.runInContext(source.slice(start,end)+'canvasItems()',context);
  assert.deepEqual(Array.from(visible,item=>item.id),['g','r1','r2','r3','r4']);
  assert.doesNotMatch(source,/data-gen-result/);
});
test('a character card picks its first result as main picture and keeps a chosen one',async()=>{
  const f=fixture({id:'one',status:'queued'},{entity:{kind:'character',name:'外婆'}});
  await f.submit();const first=f.workspace.generationDrafts[1];assert.equal(f.draft.primaryId,first.id);
  f.context.activeGenerationId=f.draft.id;
  await f.submit();assert.equal(f.draft.primaryId,first.id);
});
test('linked text and pictures are part of the request and a shared picture uploads once',async()=>{
  const sources={story:{kind:'text',label:'剧本',text:'雨夜，老宅'},card:{kind:'image',label:'外婆',file:{id:'asset-1',kind:'image',url:'/a.png'}},pic:{kind:'image',label:'外婆 2',file:{id:'asset-1',kind:'image',url:'/a.png'}}};
  const f=fixture({id:'t',status:'queued'},{links:['story','card','pic'].map(from=>({id:links.linkId(from,'canvas-gen-draft'),from,to:'canvas-gen-draft'})),describe:id=>sources[id]});
  await f.submit();
  const body=JSON.parse(f.requests.find(request=>request.url==='/api/generations').options.body);
  assert.equal(body.prompt,'雨夜，老宅\n\n人物半身照');
  assert.deepEqual(f.uploads,[['asset-1']]);assert.deepEqual(body.referenceAssetIds,['cloud-asset-1']);
});
test('a linked card without a finished picture stops the request with a clear reason',async()=>{
  const f=fixture({id:'t'},{links:[{id:links.linkId('card','canvas-gen-draft'),from:'card',to:'canvas-gen-draft'}],describe:()=>({kind:'image',label:'外婆',file:null})});
  await f.submit();assert.equal(f.requests.length,0);assert.match(f.messages[0],/「外婆」还没有生成好的画面/);
});
test('empty response or rejected request reports failure without inventing a result',async()=>{
  for(const result of [{tasks:[]},new Error('余额不足')]){
    const f=fixture(result);await f.submit();assert.equal(f.workspace.generationDrafts.length,1);assert.equal(f.draft.status,'');assert.equal(f.context.submittingDrafts.size,0);assert.equal(f.saves.length,0);assert.equal(f.messages.length,1);
    assert.equal(f.context.activeGenerationId,f.draft.id);assert.deepEqual(f.selected,[]);assert.deepEqual(f.focused,[]);
  }
});
for(const file of ['features/agent/workspace.js','drama-studio.js'])test(`${file} registers a single task and schedules polling without mistaking sessions for tasks`,()=>{
  const text=read(file),start=text.indexOf('        const tasks=Array.isArray(result.tasks)'),end=text.indexOf('\n        }',start)+'\n        }'.length;
  const calls=[],context=vm.createContext({result:{id:'generated',status:'queued'},url:'/api/generations',options:{method:'POST'},state:{tasks:[{id:'existing',status:'running'}]},scheduleTaskPoll:delay=>calls.push(delay)});
  const run=()=>vm.runInContext(`{${text.slice(start,end)}}`,context);
  run();assert.equal(context.state.tasks[0].id,'generated');assert.deepEqual(calls,[0]);
  context.result={id:'session-id',documents:[]};context.url='/api/agent/sessions';run();assert.equal(context.state.tasks.length,2);
  context.result={tasks:[{id:'generated',status:'running'},{id:'batch',status:'queued'}]};run();assert.equal(context.state.tasks.length,3);assert.equal(context.state.tasks[0].status,'running');
});
test('returning to works refreshes the gallery to recover previously unregistered tasks',()=>{
  const text=read('app.js');let loads=0,renders=0;
  const context=vm.createContext({state:{generationTab:'history'},document:{querySelector:()=>true},syncGenerationTab(){},renderTasks(){renders++;},loadTasks:async options=>{assert.equal(options.background,true);loads++;},loadGenerationHistory(){}});
  vm.runInContext(text.slice(text.indexOf('function setGenerationTab('),text.indexOf('function renderTasks()')),context);
  context.setGenerationTab('works');assert.equal(loads,1);assert.equal(renders,1);
  assert.match(text,/renderTasks\(\);\s*if\(routeChanged\)void loadTasks\(\{background:true\}\);/);
});

test('speech submits the price the user saw and keeps its audio result editable',async()=>{
  const quote={priceVersion:'speech-price-1',credits:.014};
  const f=fixture({id:'audio-task',type:'audio',status:'queued'},{quote});
  Object.assign(f.draft,{type:'audio',speechMode:'tts',speechQuote:quote});
  await f.submit();
  assert.equal(f.requests.length,2);assert.equal(f.requests[0].url,'/api/model-quote');
  assert.equal(JSON.parse(f.requests[1].options.body).expectedPriceVersion,quote.priceVersion);
  assert.equal(f.workspace.generationDrafts[1].type,'audio');assert.equal(f.draft.taskId,'');
});
test('speech blocks submission until quoted and asks for renewed confirmation after a price change',async()=>{
  const f=fixture({id:'unexpected-task'},{quote:{priceVersion:'new',credits:99.014}});
  Object.assign(f.draft,{type:'audio',speechMode:'tts'});
  await f.submit();assert.equal(f.requests.length,0);
  f.draft.speechQuote={priceVersion:'old',credits:.014};await f.submit();
  assert.equal(f.requests.length,1);assert.equal(f.workspace.generationDrafts.length,1);
  assert.match(f.messages.at(-1),/费用已更新/);assert.equal(f.context.submittingDrafts.size,0);
});

test('the composer accepts the next click while an earlier generation is still being submitted', async () => {
  const f = fixture({ id:'task-1', status:'queued' });
  const api = f.context.bridge.agentApi;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  f.context.bridge.agentApi = async (url, options) => { await gate; return api(url, options); };
  const first = f.submit();
  assert.equal(f.draft.status, 'submitting');
  const second = f.submit();
  release();
  await Promise.all([first, second]);
  assert.equal(f.requests.filter(item => item.url === '/api/generations').length, 2);
  assert.equal(f.draft.status, '');
  assert.equal(f.context.submittingDrafts.size, 0);
  assert.doesNotMatch(source, /正在开始|正在提交/);
});
