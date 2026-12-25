import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createMaskedEditController } from '../public/features/generation/masked-edit-controller.js';
import { maskedEditRatio } from '../public/features/generation/masked-edit.js';
import { cutOutMask } from '../services/image-mask.mjs';

function element(extra = {}) {
  const listeners = {}, classes = new Set(['hidden']);
  return Object.assign(extra, {
    dataset:extra.dataset || {}, style:{ setProperty() {} }, value:extra.value || '', children:[],
    classList:{ add:name => classes.add(name), remove:name => classes.delete(name), toggle:(name, on) => (on ? classes.add(name) : classes.delete(name)), contains:name => classes.has(name) },
    setAttribute() {}, toggleAttribute() {}, focus() {}, setPointerCapture() {},
    replaceChildren(...items) { this.children = items; },
    addEventListener:(type, fn) => { (listeners[type] ||= []).push(fn); },
    fire:(type, event = {}) => (listeners[type] || []).forEach(fn => fn({ button:0, preventDefault() {}, ...event })),
  });
}

function setup(t, { width, height, reply = async () => ({ tasks:[], balance:1 }), precheck } = {}) {
  const shown = 100;
  const canvas = () => element(Object.assign(createCanvas(1, 1), { getBoundingClientRect:() => ({ left:0, top:0, width:shown, height:shown * height / width }) }));
  const nodes = { '#maskedEditPicture':canvas(), '#maskedEditPaint':canvas(), '#maskedEditBrushSize':element({ value:'10' }) };
  const tools = ['paint', 'erase'].map(maskTool => element({ dataset:{ maskTool } }));
  nodes['#maskedEditDialog'] = element({ open:false, showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); }, querySelectorAll:() => tools });
  const $ = id => (nodes[id] ||= element());
  const source = createCanvas(width, height), context = source.getContext('2d');
  context.fillStyle = '#3366cc'; context.fillRect(0, 0, width, height);
  const saved = { document:globalThis.document, fetch:globalThis.fetch, createImageBitmap:globalThis.createImageBitmap };
  globalThis.document = { createElement:tag => (tag === 'canvas' ? createCanvas(1, 1) : element()) };
  globalThis.fetch = async () => ({ ok:true, blob:async () => source.toBuffer('image/png') });
  globalThis.createImageBitmap = async data => Object.assign(await loadImage(data), { close() {} });
  t.after(() => Object.assign(globalThis, saved));
  const sent = [], toasts = [], created = [];
  const controller = createMaskedEditController({
    $, toast:message => toasts.push(message), creditText:String, models:() => [{ id:'midjourney', label:'V9', credits:5 }, { id:'midjourney-niji-8', label:'Niji 8 动漫', credits:5 }],
    api:async (url, options) => { sent.push({ url, ...JSON.parse(options.body) }); return reply(sent.length); },
    promptPrecheck:{ check:precheck || (async ({ prompts }) => ({ action:'submit', prompts, fields:{} })) },
    onCreated:result => created.push(result),
  });
  const paint = $('#maskedEditPaint');
  const stroke = (...points) => {
    points.forEach(([clientX, clientY], index) => paint.fire(index ? 'pointermove' : 'pointerdown', { clientX, clientY, pointerId:1 }));
    paint.fire('pointerup');
  };
  const submit = async () => { $('#submitMaskedEdit').onclick(); await new Promise(resolve => setTimeout(resolve, 60)); };
  return { $, controller, stroke, submit, sent, toasts, created, tools, problem:() => $('#maskedEditProblem').textContent };
}
const asset = { id:'asset-1', url:'gugu-media://asset/1' };
const bytes = value => Buffer.from(value.split(',')[1], 'base64');

test('shapes that can be redrawn are recognised with a small tolerance', () => {
  assert.deepEqual([[300, 400], [1232, 928], [928, 1232], [1024, 1024], [800, 1000]].map(size => maskedEditRatio(...size)), ['3:4', '4:3', '3:4', '1:1', '']);
});

test('the painted area, and only that, is sent as the part to redraw', async t => {
  const ui = setup(t, { width:1800, height:2400 });
  await ui.controller.open({ asset, sourceGenerationId:'work-1' });
  assert.equal(ui.$('#maskedEditPaint').height, 1536, 'a large picture is reduced before it is sent');
  assert.equal(ui.$('#submitMaskedEdit').textContent, '生成 4 张 · 5 积分');
  await ui.submit();
  assert.match(ui.problem(), /涂出/);
  ui.stroke([30, 30], [50, 30]);
  await ui.submit();
  assert.match(ui.problem(), /想改成什么/);
  ui.$('#maskedEditPrompt').value = '红色长裙';
  await ui.submit();
  assert.equal(ui.sent.length, 1);
  const [{ url, image, mask, prompt, modelId, sourceAssetId, sourceGenerationId }] = ui.sent;
  assert.deepEqual({ url, prompt, modelId, sourceAssetId, sourceGenerationId }, { url:'/api/generations/masked-edit', prompt:'红色长裙', modelId:'midjourney', sourceAssetId:'asset-1', sourceGenerationId:'work-1' });
  const cut = await cutOutMask(bytes(image), bytes(mask));
  assert.deepEqual([cut.width, cut.height, cut.ratio], [1152, 1536, '3:4']);
  const context = createCanvas(cut.width, cut.height).getContext('2d');
  context.drawImage(await loadImage(cut.buffer), 0, 0);
  const alpha = (x, y) => context.getImageData(Math.round(x * 11.52), Math.round(y * 11.52), 1, 1).data[3];
  assert.deepEqual([alpha(40, 30), alpha(40, 60), alpha(90, 30)], [0, 255, 255]);
  assert.equal(ui.$('#maskedEditDialog').open, false);
  assert.equal(ui.created.length, 1);
});

test('erasing, undoing and clearing change what is painted', async t => {
  const ui = setup(t, { width:400, height:400 });
  await ui.controller.open({ asset });
  const alpha = () => ui.$('#maskedEditPaint').getContext('2d').getImageData(200, 200, 1, 1).data[3];
  ui.stroke([50, 50]);
  assert.equal(alpha(), 255, 'a single tap leaves a dot');
  ui.tools[1].onclick();
  ui.stroke([40, 50], [60, 50]);
  assert.equal(alpha(), 0);
  ui.$('#undoMaskedEdit').onclick();
  assert.equal(alpha(), 255);
  ui.$('#clearMaskedEdit').onclick();
  assert.equal(alpha(), 0);
  assert.equal(ui.$('#undoMaskedEdit').disabled, true);
});

test('an unsupported shape is explained at once and cannot be sent', async t => {
  const ui = setup(t, { width:800, height:1000 });
  await ui.controller.open({ asset, prompt:'红色长裙' });
  assert.match(ui.problem(), /画幅暂不支持/);
  ui.stroke([30, 30]);
  await ui.submit();
  assert.equal(ui.sent.length, 0);
});

test('a lost reply keeps the painting and repeats the same request; other content makes a new one', async t => {
  const ui = setup(t, { width:400, height:400, reply:async count => { if (count < 4) throw new Error('请求超时'); return { tasks:[], balance:1 }; } });
  await ui.controller.open({ asset, prompt:'红色长裙' });
  ui.stroke([30, 30]);
  await ui.submit(); await ui.submit();
  assert.equal(ui.problem(), '请求超时');
  ui.$('#maskedEditPrompt').value = '蓝色长裙';
  await ui.submit(); await ui.submit();
  const [first, second, third, fourth] = ui.sent.map(item => item.requestId);
  assert.equal(first, second); assert.notEqual(second, third); assert.equal(third, fourth);
  await ui.controller.open({ asset, jobId:fourth });
  assert.equal(ui.$('#undoMaskedEdit').disabled, false, 'trying that job again brings the painting back');
});

test('cancelling the description check sends nothing and keeps the dialog open', async t => {
  const ui = setup(t, { width:400, height:400, precheck:async () => ({ action:'cancel' }) });
  await ui.controller.open({ asset, prompt:'红色长裙' });
  ui.stroke([30, 30]);
  await ui.submit();
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.$('#maskedEditDialog').open, true);
});
