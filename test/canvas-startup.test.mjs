import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/features/drama/director-workspace.js',import.meta.url),'utf8');

test('selection toolbar stays hidden on an empty canvas and follows selection changes',()=>{
  const component=readFileSync(new URL('../scripts/director/reference-canvas/control/FloatingMenuContainer.tsx',import.meta.url),'utf8');
  const event='transformer:positionChange';
  const start=component.lastIndexOf('  useEffect(',component.indexOf(event));
  const end=component.indexOf('}, [api])',start)+'}, [api])'.length;
  const selected={x:80,y:100,width:180,height:110};
  const positions=[],listeners=new Map();
  let current=null,cleanup;
  const api={
    getCanvasTransformer:()=>({getPosition:()=>current}),
    getTransformer:()=>({getClientRect:()=>current??{x:0,y:0,width:0,height:0}}),
    on:(name,handler)=>listeners.set(name,handler),
    off:(name,handler)=>{if(listeners.get(name)===handler)listeners.delete(name);}
  };
  const mount=()=>vm.runInNewContext(component.slice(start,end),{
    api,setTransformerPosition:position=>positions.push(position),
    useEffect:effect=>{cleanup=effect();}
  });

  mount();
  assert.equal(positions.at(-1),null);
  listeners.get(event)(selected);
  assert.equal(positions.at(-1),selected);
  listeners.get(event)(null);
  assert.equal(positions.at(-1),null);
  cleanup();
  assert.equal(listeners.has(event),false);

  current=selected;
  mount();
  assert.equal(positions.at(-1),selected);
  cleanup();
});

test('initialization cannot save a provisional canvas and session navigation preserves shared edits',async()=>{
  const writes=[];
  const context={agentReady:false,switchingConversation:false,bridge:{agentMode:true,patch:async value=>{writes.push(value);return value;}},workspace:()=>({canvasNodes:[{id:'saved-image'}]})};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  const save=async'),source.indexOf('  const hiddenIds='))+'\nglobalThis.save=save;',context);
  await context.save();assert.equal(writes.length,0);
  context.agentReady=true;context.switchingConversation=true;
  await context.save();assert.equal(writes.length,1);
  context.switchingConversation=false;
  await context.save();assert.equal(writes.length,2);assert.equal(writes[0].directorWorkspace.canvasNodes[0].id,'saved-image');
  context.bridge.patch=async()=>{throw new Error('网络连接已断开');};
  await assert.rejects(context.save(),/网络连接已断开/);
});

test('initial viewport events do not overwrite saved positions or schedule a save',()=>{
  const handlers={},saved={viewport:{x:90,y:50,scale:.8}};let writes=0;
  const context={canvasContextMenu:null,canvas:{on:(name,handler)=>handlers[name]=handler,getState:()=>({nodes:[]})},bridge:{agentMode:true},agentReady:false,switchingConversation:false,syncing:false,resizingChat:false,
    mountEpoch:1,epoch:1,viewportFrame:0,viewportPersistTimer:0,setTimeout(){},clearTimeout(){},workspace:()=>saved,queueWorkspaceFrame(){},persistLiveCanvasState(){},liveCanvasSnapshot:s=>s,scheduleCanvasSave:()=>writes++};
  vm.createContext(context);
  const start=source.indexOf("      canvas.on('viewport:change'");
  vm.runInContext(source.slice(start,source.indexOf('\n',start)),context);
  const initial={x:0,y:0,scale:1};handlers['viewport:change'](initial);
  context.agentReady=true;context.syncing=true;handlers['viewport:change'](initial);
  context.syncing=false;context.resizingChat=true;handlers['viewport:change'](initial);
  context.resizingChat=false;context.switchingConversation=true;
  assert.equal(saved.viewport.x,90);assert.equal(writes,0);
  handlers['viewport:change']({x:110,y:70,scale:1});
  assert.equal(saved.viewport.x,110);assert.equal(writes,1);
  context.switchingConversation=false;
  context.syncing=false;handlers['viewport:change']({x:120,y:75,scale:1});
  assert.equal(saved.viewport.x,120);assert.equal(writes,2);
});

test('wheel bursts align cards once per frame and copy node state only after the gesture settles',()=>{
  const handlers={},frames=[],timers=[],saved={viewport:{x:0,y:0,scale:1}};
  let geometry=0,persisted=0,cleared=0;
  const context={canvasContextMenu:null,canvas:{on:(name,handler)=>handlers[name]=handler,getState:()=>({nodes:[]})},bridge:{},agentReady:true,syncing:false,resizingChat:false,
    mountEpoch:1,epoch:1,viewportFrame:0,viewportPersistTimer:0,workspace:()=>saved,
    queueWorkspaceFrame:fn=>(frames.push(fn),frames.length),alignCardGeometry:()=>geometry++,positionGenerationComposer(){},connector:null,
    setTimeout:fn=>(timers.push(fn),timers.length),clearTimeout:()=>cleared++,
    persistLiveCanvasState:()=>persisted++,liveCanvasSnapshot:s=>s,scheduleCanvasSave(){}};
  vm.createContext(context);
  const start=source.indexOf("      canvas.on('viewport:change'");
  vm.runInContext(source.slice(start,source.indexOf('\n',start)),context);
  for(let i=0;i<10;i++)handlers['viewport:change']({x:i,y:0,scale:1});
  assert.equal(frames.length,1,'one alignment per frame');
  assert.equal(persisted,0,'no node copy while the wheel is moving');
  assert.equal(saved.viewport.x,9);
  frames[0]();assert.equal(geometry,1);
  timers.at(-1)();assert.equal(persisted,1);
  handlers['viewport:change']({x:20,y:0,scale:1});
  assert.equal(frames.length,2,'the next frame aligns again');
});

test('panning aligns geometry only, and only document cards rebuild the project model',()=>{
  const aligned=[];
  const align=vm.runInNewContext(`${source.slice(source.indexOf('  function alignCardGeometry('),source.indexOf('  function canvasView('))};alignCardGeometry`,{
    canvas:{getState:()=>({nodes:[{id:'card',$_type:'html'},{id:'photo',$_type:'image'},{id:'edge-1',$_type:'arrow'}]})},
    nodes(){throw new Error('panning must not rebuild the project model');},
    alignCard:(...args)=>aligned.push(args),mediaNameEditor:null,
  });
  align();
  assert.equal(JSON.stringify(aligned),JSON.stringify([['card',null,true]]));
  const bind=source.slice(source.indexOf('  function bindDocumentCard('),source.indexOf('    let controller=documentCards.get(card);'));
  assert.ok(bind.indexOf("if(!card)return;")<bind.indexOf('nodes()'),'plain cards return before rebuilding nodes');
});
