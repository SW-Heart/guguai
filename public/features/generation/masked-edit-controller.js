import { MASKED_EDIT_LABEL, MASKED_EDIT_MAX_EDGE, MASKED_EDIT_PROMPT_LIMIT, MASKED_EDIT_RATIOS, maskedEditRatio } from './masked-edit.js?v=1';

const uploadTimeoutMs = 120_000;
const rememberedJobs = 20;
// Results come in groups of four.
const outputCount = 4;

// The local copy is preferred; the cloud copy covers a file that was moved.
async function readPicture(asset) {
  for (const url of [...new Set([asset.url, asset.remoteUrl].filter(Boolean))]) {
    try {
      const response = await fetch(url);
      if (response.ok) return await createImageBitmap(await response.blob());
    } catch {}
  }
  throw new Error('暂时无法打开这张图片，请稍后重试');
}

function drawStroke(context, { size, erase, points }) {
  context.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  context.lineCap = context.lineJoin = 'round';
  context.lineWidth = size;
  context.strokeStyle = '#5b5ff0';
  context.beginPath();
  context.moveTo(...points[0]);
  // A single tap has to leave a dot.
  if (points.length === 1) context.lineTo(points[0][0] + 0.01, points[0][1]);
  points.slice(1).forEach(point => context.lineTo(...point));
  context.stroke();
}

/** models: () => [{ id, label, credits }], those that can redraw an area right now. */
export function createMaskedEditController({ $, api, toast, creditText, promptPrecheck, models, onCreated }) {
  const dialog = $('#maskedEditDialog'), stage = $('#maskedEditStage'), frame = $('#maskedEditFrame');
  const picture = $('#maskedEditPicture'), paint = $('#maskedEditPaint'), cursor = $('#maskedEditCursor');
  const promptInput = $('#maskedEditPrompt'), sizeInput = $('#maskedEditBrushSize'), submitButton = $('#submitMaskedEdit');
  const paintContext = paint.getContext('2d', { willReadFrequently:true });
  // What was painted for a job, so that trying again does not start from nothing.
  const painted = new Map();
  let session = null, erasing = false, modelId = '', busy = false;

  const brushSize = () => Math.round(Math.max(paint.width, paint.height) * Number(sizeInput.value) / 100);
  const showProblem = message => { const node = $('#maskedEditProblem'); node.textContent = message; node.classList.toggle('hidden', !message); };

  function renderTools() {
    dialog.querySelectorAll('[data-mask-tool]').forEach(button => {
      const selected = (button.dataset.maskTool === 'erase') === erasing;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    $('#undoMaskedEdit').disabled = $('#clearMaskedEdit').disabled = !session?.strokes.length;
  }

  function renderModels() {
    const available = models();
    if (!available.some(model => model.id === modelId)) modelId = available[0]?.id || '';
    $('#maskedEditModels').replaceChildren(...available.map(model => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = model.label;
      button.classList.toggle('selected', model.id === modelId);
      button.setAttribute('aria-pressed', String(model.id === modelId));
      button.onclick = () => { modelId = model.id; showProblem(''); renderModels(); };
      return button;
    }));
    renderSubmit();
  }

  function renderSubmit() {
    const model = models().find(item => item.id === modelId);
    submitButton.textContent = busy ? '正在提交…' : `生成 ${outputCount} 张${model ? ` · ${creditText(model.credits)} 积分` : ''}`;
    submitButton.disabled = busy;
    submitButton.toggleAttribute('aria-busy', busy);
  }

  function repaint() {
    paintContext.clearRect(0, 0, paint.width, paint.height);
    session.strokes.forEach(stroke => drawStroke(paintContext, stroke));
    renderTools();
  }

  function coverage() {
    const { data } = paintContext.getImageData(0, 0, paint.width, paint.height);
    let count = 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] >= 128) count++;
    return count / (data.length / 4);
  }

  function problem() {
    if (!session?.bitmap) return session?.error || '图片还没有打开，请稍等';
    if (!session.ratio) return session.error;
    const share = coverage();
    if (!share) return '请先在图片上涂出要重画的部分';
    if (share === 1) return '请留出不需要改的部分，不要涂满整张图片';
    if (!promptInput.value.trim()) return '请写下想改成什么';
    if (!modelId) return '局部重画暂时不可用，请稍后重试';
    return '';
  }

  async function open({ asset, sourceGenerationId = '', prompt = '', model = '', jobId = '' }) {
    if (busy) return toast('上一张图片正在提交，请稍等');
    const current = session = { asset, sourceGenerationId, strokes:[...(painted.get(jobId) || [])], bitmap:null, ratio:'', error:'', stroke:null, attempt:null };
    erasing = false;
    if (model) modelId = model;
    promptInput.value = prompt;
    frame.classList.add('hidden');
    $('#maskedEditLoading').classList.remove('hidden');
    showProblem('');
    renderModels();
    renderTools();
    if (!dialog.open) dialog.showModal();
    try {
      const bitmap = await readPicture(asset);
      if (session !== current) return bitmap.close();
      const scale = Math.min(1, MASKED_EDIT_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      for (const canvas of [picture, paint]) { canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale); }
      const context = picture.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, picture.width, picture.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, picture.width, picture.height);
      current.ratio = maskedEditRatio(bitmap.width, bitmap.height);
      bitmap.close();
      current.bitmap = true;
      frame.style.setProperty('--picture-ratio', String(picture.width / picture.height));
      frame.classList.remove('hidden');
      if (!current.ratio) { current.error = `这张图片的画幅暂不支持局部重画，请先裁剪为 ${MASKED_EDIT_RATIOS.join('、')} 中的一种`; showProblem(current.error); }
      repaint();
    } catch (error) {
      if (session !== current) return;
      current.error = error.message;
      showProblem(error.message);
    } finally {
      if (session === current) $('#maskedEditLoading').classList.add('hidden');
    }
  }

  function pointAt(event) {
    const box = paint.getBoundingClientRect();
    return [(event.clientX - box.left) / box.width * paint.width, (event.clientY - box.top) / box.height * paint.height];
  }

  function moveCursor(event) {
    const box = paint.getBoundingClientRect();
    const size = brushSize() / paint.width * box.width;
    cursor.style.cssText = `width:${size}px;height:${size}px;left:${event.clientX - box.left}px;top:${event.clientY - box.top}px`;
    cursor.classList.remove('hidden');
  }

  function endStroke() {
    if (!session?.stroke) return;
    session.stroke = null;
    renderTools();
  }

  function undo() {
    if (busy || !session?.strokes.length || session.stroke) return;
    session.strokes.pop();
    repaint();
  }

  // The painted area becomes the transparent part of the mask.
  function maskCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = paint.width; canvas.height = paint.height;
    const context = canvas.getContext('2d');
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'destination-out';
    context.drawImage(paint, 0, 0);
    return canvas;
  }

  function remember(jobId, strokes) {
    painted.set(jobId, strokes);
    if (painted.size > rememberedJobs) painted.delete(painted.keys().next().value);
  }

  async function submit() {
    const current = session;
    if (busy || !current) return;
    const message = problem();
    showProblem(message);
    if (message) { if (current.ratio && coverage() && !promptInput.value.trim()) promptInput.focus(); return; }
    busy = true;
    renderSubmit();
    try {
      const chosen = modelId;
      const checked = await promptPrecheck.check({ prompts:[promptInput.value.trim()], modelId:chosen, source:'image' });
      if (checked.action === 'cancel' || session !== current) return;
      promptInput.value = checked.prompts[0];
      const body = {
        modelId:chosen, prompt:checked.prompts[0], sourceAssetId:current.asset.id, sourceGenerationId:current.sourceGenerationId,
        image:picture.toDataURL('image/jpeg', 0.95), mask:maskCanvas().toDataURL('image/png'),
      };
      // Sending the same content again after a lost reply must not charge twice.
      const content = JSON.stringify(body);
      if (current.attempt?.content !== content) current.attempt = { content, requestId:crypto.randomUUID() };
      const { requestId } = current.attempt;
      const result = await api('/api/generations/masked-edit', { method:'POST', timeoutMs:uploadTimeoutMs, body:JSON.stringify({ ...body, ...checked.fields, requestId }) });
      remember(requestId, [...current.strokes]);
      onCreated(result);
      if (session === current) dialog.close();
      toast(`已开始${MASKED_EDIT_LABEL}，完成后会得到 ${outputCount} 张新图片`);
    } catch (error) {
      if (session === current) showProblem(error.message);
      else toast(error.message);
    } finally { busy = false; renderSubmit(); }
  }

  paint.addEventListener('pointerdown', event => {
    if (event.button || busy || !session?.ratio) return;
    event.preventDefault();
    paint.setPointerCapture(event.pointerId);
    session.stroke = { size:brushSize(), erase:erasing, points:[pointAt(event)] };
    session.strokes.push(session.stroke);
    drawStroke(paintContext, session.stroke);
    showProblem('');
  });
  paint.addEventListener('pointermove', event => {
    moveCursor(event);
    const stroke = session?.stroke;
    if (!stroke) return;
    // Fast movements report several positions at once.
    const events = event.getCoalescedEvents?.() || [];
    const from = stroke.points.at(-1), points = (events.length ? events : [event]).map(pointAt);
    stroke.points.push(...points);
    drawStroke(paintContext, { ...stroke, points:[from, ...points] });
  });
  paint.addEventListener('pointerup', endStroke);
  paint.addEventListener('pointercancel', endStroke);
  paint.addEventListener('lostpointercapture', endStroke);
  paint.addEventListener('pointerleave', () => cursor.classList.add('hidden'));

  dialog.querySelectorAll('[data-mask-tool]').forEach(button => { button.onclick = () => { erasing = button.dataset.maskTool === 'erase'; renderTools(); }; });
  $('#undoMaskedEdit').onclick = undo;
  $('#clearMaskedEdit').onclick = () => { if (busy || !session) return; session.strokes = []; repaint(); };
  promptInput.maxLength = MASKED_EDIT_PROMPT_LIMIT;
  promptInput.addEventListener('input', () => showProblem(session?.ratio ? '' : session?.error || ''));
  dialog.addEventListener('keydown', event => {
    if (event.target === promptInput || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return;
    event.preventDefault();
    undo();
  });
  $('#closeMaskedEdit').onclick = () => dialog.close();
  submitButton.onclick = () => { void submit(); };
  dialog.addEventListener('close', () => {
    session = null;
    cursor.classList.add('hidden');
    for (const canvas of [picture, paint]) canvas.width = canvas.height = 1;
  });
  stage.addEventListener('contextmenu', event => event.preventDefault());

  return Object.freeze({ open, close:() => { if (dialog.open) dialog.close(); } });
}
