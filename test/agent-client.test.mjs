import test from 'node:test';
import assert from 'node:assert/strict';
import {createCreativeAgentClient} from '../public/features/agent/client.js';
import {normalizeModelPreferences} from '../public/features/agent/model-preferences.js';

test('model choices display immediately and roll back when saving fails',async()=>{
  const states=[];
  let rejectSave;
  const client=createCreativeAgentClient({projectId:'p',onState:state=>states.push(state),onError(){},api:async(url)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(url.endsWith('/settings'))return new Promise((resolve,reject)=>{rejectSave=reject;});
    return {id:'chat',settings:{model:'old',skill:''},state:'idle'};
  }});
  try{
    await client.start();
    const saving=client.settings({model:'new'});
    assert.equal(states.at(-1).settings.model,'new');
    rejectSave(new Error('保存失败'));
    await assert.rejects(saving,/保存失败/);
    assert.equal(states.at(-1).settings.model,'old');
  }finally{client.dispose();}
});

test('a delayed settings response cannot replace a different conversation',async()=>{
  const states=[];
  let resolveSave;
  const client=createCreativeAgentClient({projectId:'p',onState:state=>states.push(state),onError(){},api:async(url)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(url.endsWith('/settings'))return new Promise(resolve=>{resolveSave=resolve;});
    return {id:url.endsWith('/next')?'next':'chat',settings:{model:'old'},state:'idle'};
  }});
  try{
    await client.start();
    const saving=client.settings({model:'new'});
    assert.equal(states.at(-1).settings.model,'new');
    await client.open('next');
    resolveSave({id:'chat',settings:{model:'new'},state:'idle'});
    await saving;
    assert.equal(states.at(-1).id,'next');
    assert.equal(states.at(-1).settings.model,'old');
  }finally{client.dispose();}
});

test('startup loads session and configuration concurrently without publishing partial state',async()=>{
  const requests=[],states=[];let resolveConfig,resolveSession;
  const client=createCreativeAgentClient({projectId:'p',onState:(state,config)=>states.push({state,config}),onError(){},api:async url=>{
    requests.push(url);
    if(url==='/api/agent/config')return new Promise(resolve=>{resolveConfig=resolve;});
    if(url==='/api/agent/sessions')return new Promise(resolve=>{resolveSession=resolve;});
    if(url.includes('?'))return {sessions:[]};
    throw new Error(url);
  }});
  try{
    const pending=client.start();
    assert.deepEqual(requests,['/api/agent/config','/api/agent/sessions']);
    resolveSession({id:'saved',state:'idle',canvas:{nodes:['image','video']}});
    await Promise.resolve();await Promise.resolve();
    assert.equal(states.length,0);
    resolveConfig({configured:true});await pending;
    assert.equal(states.length,1);assert.equal(states[0].state.id,'saved');assert.equal(states[0].config.configured,true);
  }finally{client.dispose();}
});

test('home preferences initialize the first conversation and fresh conversations use the saved account defaults',async()=>{
  const bodies=[],preferences={image:{mode:'manual',modelIds:['image-a']},video:{mode:'auto',modelIds:[]}};
  const client=createCreativeAgentClient({projectId:'p',initialModelPreferences:preferences,onState(){},onError(){},api:async(url,options)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    const body=JSON.parse(options.body);bodies.push(body);return {id:`chat-${bodies.length}`,settings:{modelPreferences:preferences},state:'idle'};
  }});
  try{await client.start();await client.newConversation();assert.deepEqual(bodies[0].modelPreferences,preferences);assert.equal(bodies[1].modelPreferences,undefined);}
  finally{client.dispose();}
});

test('message retries keep their model preference snapshot and request identity',async()=>{
  const bodies=[],preferences={image:{mode:'manual',modelIds:['image-a']},video:{mode:'auto',modelIds:[]}};
  let attempts=0;
  const client=createCreativeAgentClient({projectId:'p',onState(){},onError(){},api:async(url,options)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(url.endsWith('/messages')){bodies.push(JSON.parse(options.body));if(!attempts++)throw new Error('connection lost');return {id:'chat',settings:{modelPreferences:normalizeModelPreferences()},state:'queued'};}
    return {id:'chat',settings:{modelPreferences:preferences},state:'idle'};
  }});
  try{await client.start();await assert.rejects(client.send('生成图片',[],[],preferences),/connection lost/);await client.send('生成图片',[],[],structuredClone(preferences));assert.deepEqual(bodies[0],bodies[1]);assert.deepEqual(bodies[0].modelPreferences,preferences);}
  finally{client.dispose();}
});

test('leaving a project during startup ignores the delayed response',async()=>{
  const states=[];let resolveConfig;
  const client=createCreativeAgentClient({projectId:'p',onState:state=>states.push(state),onError(){},api:async url=>{
    if(url==='/api/agent/config')return new Promise(resolve=>{resolveConfig=resolve;});
    return {id:'old',state:'idle'};
  }});
  const pending=client.start();client.dispose();resolveConfig({configured:true});await pending;
  assert.deepEqual(states,[]);
});

test('a real startup failure is reported without publishing incomplete content',async()=>{
  const states=[];
  const client=createCreativeAgentClient({projectId:'p',onState:state=>states.push(state),onError(){},api:async url=>{
    if(url==='/api/agent/config')throw new Error('网络连接已断开');
    return {id:'saved',state:'idle'};
  }});
  try{await assert.rejects(client.start(),/网络连接已断开/);assert.deepEqual(states,[]);}
  finally{client.dispose();}
});

test('a missing saved conversation falls back after configuration loads',async()=>{
  const states=[];
  const client=createCreativeAgentClient({projectId:'p',initialSessionId:'removed',onState:state=>states.push(state),onError(){},api:async url=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.endsWith('/removed'))throw Object.assign(new Error('不存在'),{status:404});
    if(url.includes('?'))return {sessions:[]};
    return {id:'replacement',state:'idle'};
  }});
  try{await client.start();assert.equal(states.length,1);assert.equal(states[0].id,'replacement');}
  finally{client.dispose();}
});

test('reopening after a client restart loads the saved conversation',async()=>{
  const requests=[];
  const client=createCreativeAgentClient({projectId:'p',initialSessionId:'saved-chat',onState:()=>{},onError:()=>{},api:async url=>{
    requests.push(url);
    if(url==='/api/agent/config')return {configured:true};
    if(url==='/api/agent/sessions/saved-chat')return {id:'saved-chat',state:'paused',messages:[{role:'user',text:'继续聊'}]};
    if(url.startsWith('/api/agent/sessions?'))return {sessions:[{id:'saved-chat'}]};
    throw new Error(url);
  }});
  try{
    await client.start();
    assert.ok(requests.includes('/api/agent/sessions/saved-chat'));
    assert.ok(!requests.includes('/api/agent/sessions'));
  }finally{client.dispose();}
});

test('failed navigation resumes polling the conversation that remains open',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let polls=0;
  const client=createCreativeAgentClient({projectId:'p',onState(){},onError(){},api:async url=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(url==='/api/agent/sessions')return {id:'first',state:'running'};
    if(url.endsWith('/missing'))throw new Error('unavailable');
    if(url.endsWith('/first')){polls++;return {id:'first',state:'running'};}
    throw new Error(url);
  }});
  try{await client.start();await assert.rejects(client.open('missing'),/unavailable/);t.mock.timers.tick(500);await Promise.resolve();assert.equal(polls,1);}
  finally{client.dispose();}
});

test('conversation navigation discards responses from a previously open conversation',async()=>{
  const states=[];let releaseOld;
  const client=createCreativeAgentClient({projectId:'p',onState:s=>{if(s)states.push(s.id);},onError:()=>{},api:async(url,options)=>{
    if(url==='/api/agent/config')return {models:[{id:'m'}],configured:true};
    if(url.startsWith('/api/agent/sessions?'))return {sessions:[]};
    if(url==='/api/agent/sessions')return {id:'first',state:'idle',settings:{model:'m'}};
    if(url.endsWith('/old'))return new Promise(resolve=>{releaseOld=resolve;});
    if(url.endsWith('/new'))return {id:'new',state:'idle',settings:{model:'m'}};
    throw new Error(url);
  }});
  try{
    await client.start();
    const old=client.open('old');await client.open('new');releaseOld({id:'old',state:'idle'});await old;
    assert.deepEqual(states,['first','new']);
  }finally{client.dispose();}
});

test('selected skill reaches the first conversation and does not carry into a fresh one',async()=>{
  const bodies=[];
  const client=createCreativeAgentClient({projectId:'p',initialSkill:'video-replication',onState:()=>{},onError:()=>{},api:async(url,options)=>{
    if(url==='/api/agent/config')return {models:[{id:'m'}],configured:true};
    if(url.startsWith('/api/agent/sessions?'))return {sessions:[]};
    bodies.push(JSON.parse(options.body));return {id:`session-${bodies.length}`,state:'idle',settings:{model:'m'}};
  }});
  try{await client.start();await client.newConversation();assert.deepEqual(bodies[0],{projectId:'p',fresh:false,skill:'video-replication'});assert.deepEqual(bodies[1],{projectId:'p',fresh:true});}finally{client.dispose();}
});

test('smart creation conversations stay in their project',async()=>{
  const requests=[];
  const client=createCreativeAgentClient({projectId:'',agentProjectId:'creative-1',onState:()=>{},onError:()=>{},api:async(url,options)=>{
    requests.push({url,body:options?.body&&JSON.parse(options.body)});
    if(url==='/api/agent/config')return {models:[{id:'m'}],configured:true};
    if(url.startsWith('/api/agent/sessions?'))return {sessions:[]};
    return {id:'session-1',state:'idle',settings:{model:'m'}};
  }});
  try{
    await client.start();
    assert.equal(requests.find(item=>item.url.includes('?')).url,'/api/agent/sessions?agentProjectId=creative-1');
    assert.equal(requests.find(item=>item.body).body.agentProjectId,'creative-1');
  }finally{client.dispose();}
});

test('a fresh project conversation reuses workspace content but clears the old transcript and activity',async()=>{
  const states=[],bodies=[];
  const canvas={directorWorkspace:{canvasNodes:[{id:'image'}]},assetIds:['image']};
  const client=createCreativeAgentClient({projectId:'',agentProjectId:'project',onState:value=>states.push(value),onError(){},api:async(url,options)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    const body=JSON.parse(options.body);bodies.push(body);
    if(!body.fresh)return {id:'first',agentProjectId:'project',settings:{model:'m',skill:'image-design'},messages:[{text:'旧消息'}],draft:'旧回复',activity:'制作中',approval:{id:'old'},canvas,documents:[{id:'doc'}],generations:[{id:'generated'}]};
    return {id:'second',agentProjectId:'project',settings:{model:'m',skill:''},messages:[],draft:'',activity:'',approval:null,workspaceUnchanged:true};
  }});
  try{
    await client.start();await client.newConversation();
    assert.equal(bodies[1].previousSessionId,'first');
    assert.equal(bodies[1].agentProjectId,'project');
    const fresh=states.at(-1);
    assert.equal(fresh.canvas,canvas);assert.equal(fresh.documents[0].id,'doc');assert.equal(fresh.generations[0].id,'generated');
    assert.deepEqual(fresh.messages,[]);assert.equal(fresh.draft,'');assert.equal(fresh.activity,'');assert.equal(fresh.approval,null);assert.equal(fresh.settings.skill,'');
    assert.equal('workspaceUnchanged' in fresh,false);
  }finally{client.dispose();}
});

function pollHarness(t,session){
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const listeners=new Map(),polls=[],states=[],errors=[];
  const page={hidden:false,addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type)};
  const server={session,fail:false};
  const client=createCreativeAgentClient({projectId:'p',page,onState:state=>states.push(state),onError:error=>errors.push(error),api:async(url,options)=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(!options)polls.push(Date.now());
    if(!options&&server.fail)throw new Error('网络连接已断开');
    return structuredClone(server.session);
  }});
  const flush=async()=>{for(let i=0;i<12;i+=1)await Promise.resolve();};
  const advance=async ms=>{for(let at=0;at<ms;at+=100){t.mock.timers.tick(100);await flush();}};
  const show=async hidden=>{page.hidden=hidden;listeners.get('visibilitychange')();await flush();};
  const touch=async()=>{listeners.get('pointermove')();await flush();};
  return {client,server,polls,states,errors,listeners,advance,show,touch};
}

test('someone using the page always gets the normal pace',async t=>{
  const h=pollHarness(t,{id:'chat',state:'idle',messages:[]});
  await h.client.start();
  for(let i=0;i<10;i+=1){await h.advance(30_000);await h.touch();}
  const gaps=h.polls.slice(1).map((at,index)=>at-h.polls[index]);
  assert.ok(Math.max(...gaps)<=1_300,`${Math.max(...gaps)}ms between checks`);
  assert.equal(h.states.length,h.polls.length+1,'every check still redraws local changes');
  h.client.dispose();
  assert.equal(h.listeners.size,0);
});

test('an untouched idle conversation rests, then refreshes on the first movement',async t=>{
  const h=pollHarness(t,{id:'chat',state:'idle',messages:[]});
  await h.client.start();
  await h.advance(65_000);
  const before=h.polls.length;
  await h.advance(60_000);
  assert.ok(h.polls.length-before<=13,`${h.polls.length-before} checks in a resting minute`);
  h.server.session={id:'chat',state:'idle',messages:[{id:'m1'}]};
  await h.touch();
  assert.equal(h.states.at(-1).messages.length,1);
  const count=h.polls.length;
  await h.touch();await h.touch();
  assert.equal(h.polls.length,count,'more movement does not add requests');
  await h.advance(1_300);
  assert.equal(h.polls.length,count+1);
  h.client.dispose();
});

test('a working conversation keeps its quick updates without redundant redraws',async t=>{
  const h=pollHarness(t,{id:'chat',state:'running',draft:'一'});
  await h.client.start();
  await h.advance(3_000);
  assert.ok(h.polls.length>=5);
  assert.ok(h.states.length<h.polls.length);
  h.server.session={id:'chat',state:'running',draft:'一二'};
  await h.advance(600);
  assert.equal(h.states.at(-1).draft,'一二');
  h.client.dispose();
});

test('pending generations are still followed closely after the reply ends',async t=>{
  const h=pollHarness(t,{id:'chat',state:'idle',generations:[{id:'g',status:'running'}]});
  await h.client.start();
  await h.advance(300_000);
  h.server.session={id:'chat',state:'idle',generations:[{id:'g',status:'completed'}]};
  await h.advance(1_300);
  assert.equal(h.states.at(-1).generations[0].status,'completed');
  h.client.dispose();
});

test('a hidden idle conversation stops checking and catches up when shown',async t=>{
  const h=pollHarness(t,{id:'chat',state:'idle',messages:[]});
  await h.client.start();
  await h.show(true);
  await h.advance(5_000);
  const paused=h.polls.length;
  await h.advance(60_000);
  assert.equal(h.polls.length,paused);
  h.server.session={id:'chat',state:'idle',messages:[{id:'m1'}]};
  await h.show(false);
  assert.equal(h.states.at(-1).messages.length,1);
  h.client.dispose();
});

test('a hidden conversation that is still working keeps checking until it finishes',async t=>{
  const h=pollHarness(t,{id:'chat',state:'running'});
  await h.client.start();
  await h.show(true);
  await h.advance(4_100);
  assert.ok(h.polls.length>=2);
  h.server.session={id:'chat',state:'idle'};
  await h.advance(2_100);
  assert.equal(h.states.at(-1).state,'idle');
  h.client.dispose();
});

test('recovering from a connection error publishes again and retries promptly',async t=>{
  const h=pollHarness(t,{id:'chat',state:'idle'});
  await h.client.start();
  await h.advance(30_000);
  h.server.fail=true;
  await h.advance(1_300);
  assert.ok(h.errors.length>=1);
  h.server.fail=false;
  const before=h.states.length;
  await h.advance(1_300);
  assert.equal(h.states.length,before+1);
  h.client.dispose();
});

test('returning to the window while another conversation opens cannot discard it',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  let wake,resolveNext;const states=[];
  const client=createCreativeAgentClient({projectId:'p',page:{hidden:false,addEventListener:(type,fn)=>{if(type==='visibilitychange')wake=fn;},removeEventListener(){}},onState:state=>states.push(state),onError(){},api:async url=>{
    if(url==='/api/agent/config')return {configured:true};
    if(url.includes('?'))return {sessions:[]};
    if(url.endsWith('/next'))return new Promise(resolve=>{resolveNext=resolve;});
    return {id:'chat',state:'idle'};
  }});
  await client.start();
  const opening=client.open('next');
  wake();
  for(let i=0;i<12;i+=1)await Promise.resolve();
  resolveNext({id:'next',state:'idle'});
  await opening;
  assert.equal(states.at(-1).id,'next');
  client.dispose();
});
