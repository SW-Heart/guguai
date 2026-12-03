import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAgentRuntime } from '../lib/agent/runtime.mjs';
import { createAgentTools } from '../lib/agent/tools.mjs';
import { nextCompaction, compactionMessages, estimateInputTokens, inputBudget } from '../lib/agent/context.mjs';
import { generationReplyIssue } from '../lib/agent/generation-evidence.mjs';
import { AGENT_SCHEMA_SQL, createAgentSessionRepository } from '../repositories/agent-sessions.mjs';
import { createAgentRouteHandler } from '../server/routes/agent.mjs';
import { llmRatesFromEnv } from '../lib/billing.mjs';

const scope = { deviceId:'device-a', workspaceId:'workspace-a', desktop:true, platform:'darwin' };
const answer = (content, tool_calls) => ({ message:{role:'assistant',content,...(tool_calls?{tool_calls}:{})},usage:{inputTokens:10,outputTokens:5},model:'test-model',providerRequestId:'req' });
const call = (name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});

function fixture(settings) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES(\'user-a\');');
  db.exec(AGENT_SCHEMA_SQL);
  const repo = createAgentSessionRepository({ sql:s=>db.prepare(s),tx:fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}} });
  const session = repo.create('user-a', scope, '', settings);
  return {db,repo,session,get:()=>repo.get(session.id,'user-a',scope)};
}
function runtimeFor(f, complete, tools) {
  const billing={rates:llmRatesFromEnv(),reserve:async()=>({}),settle:async()=>{},release:async()=>{},reconcile:async()=>{}};
  const gateway={config:{model:'test-model',maxTokens:1000},contextWindow:async()=>384000,complete};
  return createAgentRuntime({repository:f.repo,gateway,tools,skills:{search:async()=>[]},billing});
}

test('a reply that submits generation may say it is generating; unbacked completion claims are still rejected', () => {
  const doc = {messages:[{role:'user',content:'帮我生成角色三视图'}],prepared:{p:{}}};
  const submit = [call('media_submit',{preparedRequestId:'p'},'submit')];
  assert.equal(generationReplyIssue({content:'好的，正在为你生成林默的三视图，用于后续镜头保持人物一致。',tool_calls:submit},doc,[]),'');
  assert.equal(generationReplyIssue({content:'正在为你生成林默的三视图。'},doc,[]),'unverified_generation_submission');
  assert.equal(generationReplyIssue({content:'三视图已生成完成。',tool_calls:submit},doc,[]),'unverified_generation_completion');
});

test('documents attached while a reply is running reach the model and do not overwrite the reply', async () => {
  const f = fixture({mode:'assistant',model:'test-model',autoGenerate:false,generationBudgetMicro:0});
  f.repo.enqueue(f.session,{clientId:'first-message',text:'你好'});
  const requests = [];
  const tools = createAgentTools({findAsset:()=>null,inspectImage:async()=>null});
  const runtime = runtimeFor(f, async request => {
    requests.push(request);
    // The client sends the next message, with a file, while this reply is still streaming.
    if (requests.length === 1) f.repo.enqueue(f.get(),{clientId:'second-message',text:'看看这份剧本\n\n附带文件：\n剧本.txt',documents:[{title:'剧本.txt',text:'第一场：雨夜重逢。'}]});
    return answer(requests.length === 1 ? '你好，有什么可以帮你？' : '剧本已阅读。');
  }, tools);
  try {
    await runtime.kick(f.session.id);
    const saved = f.get();
    assert.equal(saved.state,'completed',saved.doc.lastError);
    assert.equal(requests.length,2);
    assert.match(JSON.stringify(requests[1].messages),/第一场：雨夜重逢/);
    assert.deepEqual(saved.doc.messages.filter(m=>m.role==='assistant').map(m=>m.content),['你好，有什么可以帮你？','剧本已阅读。']);
    assert.equal(saved.doc.documents.find(d=>d.id==='upload-second-message-1')?.text,'第一场：雨夜重逢。');
    // A retried send of the same message is still accepted, and a changed file is still refused.
    f.repo.enqueue(saved,{clientId:'second-message',text:'看看这份剧本\n\n附带文件：\n剧本.txt',documents:[{title:'剧本.txt',text:'第一场：雨夜重逢。'}]});
    assert.throws(()=>f.repo.enqueue(saved,{clientId:'second-message',text:'看看这份剧本\n\n附带文件：\n剧本.txt',documents:[{title:'剧本.txt',text:'改过的稿子'}]}),/不同文件/);
  } finally { await runtime.stop(); f.db.close(); }
});

test('a queued message shows its attached document before the reply starts', async () => {
  const f = fixture({mode:'assistant',model:'test-model',autoGenerate:false,generationBudgetMicro:0});
  f.repo.enqueue(f.session,{clientId:'queued-message',text:'看看\n\n附带文件：\n剧本.txt',documents:[{title:'剧本.txt',text:'第一场'}]});
  const route = createAgentRouteHandler({repository:f.repo,runtime:{},gateway:{config:{model:'test-model'}},skills:{},
    sendJson:(res,status,data)=>Object.assign(res,{status,data}),requireUser:()=>({id:'user-a'}),requireDesktopWorkspaceScope:()=>scope,
    findGeneration:()=>null,publicGeneration:v=>v,walletOf:()=>({balance:10})});
  const res = {};
  await route({method:'GET'},res,new URL(`http://localhost/api/agent/sessions/${f.session.id}`));
  assert.equal(res.data.messages[0].attachments[0].text,'第一场');
  f.db.close();
});

test('an image deleted from an earlier message does not block the conversation', async () => {
  const f = fixture({mode:'assistant',model:'test-model',autoGenerate:false,generationBudgetMicro:0});
  let available = true;
  const findAsset = (_user,id) => available && id === 'image-a' ? {id,kind:'image',name:'参考.png'} : null;
  const tools = createAgentTools({findAsset,inspectImage:async()=> 'data:image/png;base64,AA=='});
  const requests = [];
  const runtime = runtimeFor(f, async request => { requests.push(request); return answer('收到。'); }, tools);
  try {
    f.repo.enqueue(f.session,{clientId:'with-image',text:'看图',selection:['image-a']});
    await runtime.kick(f.session.id);
    assert.equal(f.get().state,'completed');
    available = false;
    f.repo.enqueue(f.get(),{clientId:'after-delete',text:'继续聊'});
    await runtime.kick(f.session.id);
    assert.equal(f.get().state,'completed',f.get().doc.lastError);
    assert.match(JSON.stringify(requests.at(-1).messages),/图片已删除或暂时无法查看/);
  } finally { await runtime.stop(); f.db.close(); }
});

test('a very large early message is shortened for the summary instead of blocking every later turn', () => {
  const doc = {messages:[
    {role:'user',content:`请分析附件：${'剧'.repeat(1_000_000)}`},
    {role:'assistant',content:'已阅读。'},
    {role:'user',content:'第二个问题'},{role:'assistant',content:'回答二'},
    {role:'user',content:'第三个问题'},{role:'assistant',content:'回答三'},
  ]};
  const candidate = nextCompaction(doc);
  assert.equal(candidate.through,2);
  assert.match(candidate.messages[0].content,/后续内容已省略/);
  const messages = compactionMessages('', candidate.messages);
  assert.ok(estimateInputTokens(messages) <= inputBudget(256000, 3000));
});

test('confirming in chat runs every generation of the reply instead of cancelling the rest', async () => {
  const f = fixture({model:'test-model',autoGenerate:false,generationBudgetMicro:0});
  f.repo.enqueue(f.session,{clientId:'make-two',text:'生成两张角色图'});
  const submitted = [];
  const tools = {
    definitions:()=>[], images:async()=>[],
    get:name=>({paid:name==='media_submit'}),
    execute:async(name,args,s)=>{
      if (name === 'media_prepare') {
        s.doc.prepared = Object.fromEntries(['p1','p2'].map(id=>[id,{input:{type:'image',modelId:'image-model',prompt:id},quote:{costMicro:100,credits:1}}]));
        return {ok:true};
      }
      submitted.push(args.preparedRequestId);
      s.doc.prepared[args.preparedRequestId].result = {jobIds:[`job-${args.preparedRequestId}`],status:'queued'};
      return s.doc.prepared[args.preparedRequestId].result;
    },
  };
  let round = 0, finalRequest;
  const runtime = runtimeFor(f, async request => {
    round++;
    if (round === 1) return answer('先准备两张图的请求。',[call('media_prepare',{},'prepare')]);
    if (round === 2) return answer('这次生成林默和小雨的角色图，用于后续镜头。',[call('media_submit',{preparedRequestId:'p1'},'submit-1'),call('media_submit',{preparedRequestId:'p2'},'submit-2')]);
    finalRequest = request;
    return answer('两张图都已提交。');
  }, tools);
  try {
    await runtime.kick(f.session.id);
    assert.equal(f.get().state,'waiting_approval');
    f.repo.enqueue(f.get(),{clientId:'confirm-one',text:'确认生成'});
    await runtime.kick(f.session.id);
    assert.deepEqual(submitted,['p1']);
    assert.equal(f.get().state,'waiting_approval','the second generation asks for its own confirmation');
    f.repo.enqueue(f.get(),{clientId:'confirm-two',text:'确认生成'});
    await runtime.kick(f.session.id);
    assert.deepEqual(submitted,['p1','p2']);
    assert.equal(f.get().state,'completed',f.get().doc.lastError);
    const history = finalRequest.messages.slice(2).map(m=>m.role);
    assert.deepEqual(history.slice(-5),['assistant','tool','tool','user','user'],'tool results stay right after their call');
    assert.doesNotMatch(JSON.stringify(finalRequest.messages),/用户调整了要求/);
  } finally { await runtime.stop(); f.db.close(); }
});

test('declining one kind of media or asking for a price does not block what the user asked for', async () => {
  const { productionBlocked } = await import('../lib/agent/runtime.mjs');
  const said = text => [{role:'user',content:text}];
  assert.equal(productionBlocked(said('先不要生成视频，先出三视图'),'media_submit','image'),false);
  assert.equal(productionBlocked(said('先不要生成视频，先出三视图'),'media_submit','video'),true);
  assert.equal(productionBlocked(said('别自动生成，先给我报价'),'media_prepare','image'),false);
  assert.equal(productionBlocked(said('别自动生成，先给我报价'),'media_submit','image'),true);
  assert.equal(productionBlocked(said('设计三个角色并生成图片'),'media_submit','image'),false);
  assert.equal(productionBlocked(said('构思一下角色，生成什么样的图好看'),'media_submit','image'),true);
  assert.equal(productionBlocked(said('不要生成，只讨论'),'project_edit',null),true);
  assert.equal(productionBlocked(said('只讨论这段视频的画面方案，不要制作。'),'video_edit','video'),true);
});

test('an unrelated earlier reply does not count as a shown storyboard plan', async () => {
  const { storyboardNeedsApproval } = await import('../lib/agent/runtime.mjs');
  const request = {role:'user',content:'把这一章改编成短剧分镜'};
  assert.equal(storyboardNeedsApproval([request,{role:'assistant',content:'好的，我先读一下。'},{role:'user',content:'可以'}]),true);
  assert.equal(storyboardNeedsApproval([request,{role:'assistant',content:'分两集，共 6 个生成段，确认后排到画布。'},{role:'user',content:'可以'}]),false);
});

test('a long tool-heavy turn shortens older tool results instead of stopping', async () => {
  const f = fixture({model:'test-model',autoGenerate:false,generationBudgetMicro:0});
  f.repo.enqueue(f.session,{clientId:'many-reads',text:'逐段检查素材'});
  const claimed = f.repo.claim(f.session.id);
  claimed.doc.messages = [{role:'user',content:'逐段检查素材'}];
  for (let index = 0; index < 10; index++) {
    claimed.doc.messages.push({role:'assistant',content:`检查第 ${index + 1} 段。`,tool_calls:[call('workspace_read',{},`read-${index}`)]});
    claimed.doc.messages.push({role:'tool',tool_call_id:`read-${index}`,content:`${index}`.repeat(9000)});
  }
  claimed.doc.lastInput = f.repo.inputs(claimed).at(-1).seq;
  f.repo.save(claimed,'queued'); f.repo.release(claimed);
  let request;
  const billing={rates:llmRatesFromEnv(),reserve:async()=>({}),settle:async()=>{},release:async()=>{},reconcile:async()=>{}};
  const gateway={config:{model:'test-model',maxTokens:1000},contextWindow:async()=>32768,complete:async value=>{request=value;return answer('十段都检查完了。');}};
  const runtime = createAgentRuntime({repository:f.repo,gateway,tools:{definitions:()=>[],images:async()=>[],get:()=>({}),execute:async()=>({})},skills:{search:async()=>[]},billing});
  try {
    await runtime.kick(f.session.id);
    assert.equal(f.get().state,'completed',f.get().doc.lastError);
    const results = request.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content).preview.length);
    assert.ok(results.slice(0,7).every(length=>length<6000),'older results are shortened');
    assert.deepEqual(results.slice(-3),[6000,6000,6000],'the latest results keep the normal preview');
    assert.equal(f.get().doc.messages[2].content.length,9000,'the saved transcript is unchanged');
  } finally { await runtime.stop(); f.db.close(); }
});
