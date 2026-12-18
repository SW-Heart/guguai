let activeDialog;
const attempts = new WeakMap();
const latestResults = new WeakMap();

function formatHistoryTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  const now = new Date();
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  return sameDay ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

function historyTitle(item) {
  const title = String(item?.lyrics?.[0]?.title || '').trim();
  const prompt = String(item?.prompt || '').trim();
  return title || prompt || '未命名歌词';
}

function historySubtitle(item) {
  const title = String(item?.lyrics?.[0]?.title || '').trim();
  const prompt = String(item?.prompt || '').trim();
  const parts = [];
  if (title && prompt && prompt !== title) parts.push(prompt);
  const time = formatHistoryTime(item?.createdAt);
  if (time) parts.push(time);
  return parts.join(' · ');
}

function normalizeHistoryItem(item) {
  const lyrics = Array.isArray(item?.lyrics)
    ? item.lyrics.filter(entry => typeof entry?.text === 'string' && entry.text.trim())
    : [];
  if (!lyrics.length) return null;
  return {
    id:String(item.id || ''),
    prompt:String(item.prompt || ''),
    lyrics,
    createdAt:String(item.createdAt || ''),
  };
}

export function openLyricsWriter({ draft, request, canApply, apply, hasLyrics, onBalance, continuation = false }) {
  if (activeDialog) return;
  const dialog = document.createElement('dialog');
  activeDialog = dialog;
  dialog.className = 'lyrics-writer';
  dialog.innerHTML = `
    <div class="dialog-head"><h2>AI 写词</h2>
      <button type="button" data-close aria-label="关闭"><span class="gugu-lucide gugu-lucide-x" aria-hidden="true"></span></button>
    </div>
    <div class="lyrics-writer-body">
      <label for="lyricsBrief">${continuation ? '接下来想唱些什么？' : '想写一首什么样的歌？'}</label>
      <textarea id="lyricsBrief" maxlength="500" rows="3" placeholder="描述主题、语言或情绪"></textarea>
      <p role="status" data-status hidden></p>
      <section class="lyrics-history" data-history hidden>
        <div class="lyrics-history-head"><span>最近写词</span></div>
        <div class="lyrics-history-list" data-history-list></div>
      </section>
      <fieldset data-versions hidden><legend>歌词版本</legend><div data-options></div></fieldset>
      <div data-preview hidden><strong data-title></strong><pre data-text></pre></div>
    </div>
    <div class="dialog-footer">
      <button class="secondary-button" type="button" data-generate>生成歌词 · 1 积分</button>
      <button class="gradient-button" type="button" data-apply hidden></button>
    </div>`;
  const get = name => dialog.querySelector('[data-'+name+']');
  const brief = dialog.querySelector('textarea');
  const generate = get('generate'), use = get('apply');
  const previous = attempts.get(draft);
  const latest = latestResults.get(draft);
  let drafts = [], picked = 0, pending = false;
  let history = latest ? [latest] : [];
  let selectedHistoryId = '';
  let requestId = previous?.id, lastPrompt = previous?.prompt;
  const endpoint = '/api/music/lyrics';
  function syncGenerateLabel() {
    generate.textContent = requestId && brief.value.trim() === lastPrompt
      ? '继续查看' : drafts.length ? '重新生成 · 1 积分' : '生成歌词 · 1 积分';
  }
  function status(message) {
    get('status').textContent = message;
    get('status').hidden = !message;
  }
  function select(index) {
    picked = index;
    get('title').textContent = drafts[index].title;
    get('text').textContent = drafts[index].text;
  }
  function showDrafts(items = drafts) {
    drafts = items;
    get('options').replaceChildren(...drafts.map((_, index) => {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'lyricsVersion';
      radio.checked = index === 0;
      radio.onchange = () => select(index);
      label.append(radio, document.createTextNode('版本 '+(index+1)));
      return label;
    }));
    get('versions').hidden = drafts.length < 2;
    get('preview').hidden = false;
    use.hidden = false;
    use.textContent = hasLyrics() ? '替换歌词' : '使用歌词';
    select(0);
    syncGenerateLabel();
  }
  function mergeHistory(items) {
    const seen = new Set();
    const merged = [];
    for (const raw of items) {
      const item = normalizeHistoryItem(raw);
      if (!item) continue;
      const key = item.id || `${item.createdAt}:${item.prompt}:${item.lyrics[0]?.text || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= 20) break;
    }
    history = merged;
  }
  function renderHistory() {
    const box = get('history');
    const list = get('history-list');
    if (!box || !list) return;
    box.hidden = !history.length;
    if (!history.length) {
      list.replaceChildren();
      return;
    }
    list.replaceChildren(...history.map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lyrics-history-item';
      const active = Boolean(selectedHistoryId && item.id === selectedHistoryId);
      button.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      const title = document.createElement('span');
      title.className = 'lyrics-history-title';
      title.textContent = historyTitle(item);
      button.append(title);
      const subtitleText = historySubtitle(item);
      if (subtitleText) {
        const meta = document.createElement('small');
        meta.className = 'lyrics-history-meta';
        meta.textContent = subtitleText;
        button.append(meta);
      }
      button.onclick = () => {
        if (pending) return;
        selectedHistoryId = item.id;
        status('');
        showDrafts(item.lyrics);
        renderHistory();
      };
      return button;
    }));
  }
  if (previous) {
    brief.value = previous.prompt;
  } else if (latest) {
    brief.value = latest.prompt;
    selectedHistoryId = latest.id;
    showDrafts(latest.lyrics);
  }
  renderHistory();
  syncGenerateLabel();
  get('close').onclick = () => dialog.close();
  dialog.onclose = () => {
    activeDialog = null;
    dialog.remove();
  };
  use.onclick = () => {
    if (!canApply()) return status('原歌词框已关闭，请重新打开写词');
    apply(drafts[picked].text);
    dialog.close();
  };
  generate.onclick = async () => {
    if (pending || !canApply()) return;
    const prompt = brief.value.trim();
    if (!prompt) { status('请填写写词要求'); brief.focus(); return; }
    if (lastPrompt !== prompt || !requestId) requestId = crypto.randomUUID();
    lastPrompt = prompt;
    attempts.set(draft, {id:requestId,prompt});
    pending = generate.disabled = use.disabled = brief.disabled = true;
    status('正在写词…');
    try {
      let result = await request(endpoint,{method:'POST',body:JSON.stringify({requestId,prompt})});
      if (canApply()) onBalance?.(result.balance);
      const deadline = Date.now()+240_000;
      while (!['completed','failed'].includes(result.status)) {
        if (!dialog.isConnected || !canApply()) return;
        if (Date.now()>deadline) throw new Error('等待时间较长，点击继续查看');
        await new Promise(resolve=>setTimeout(resolve,2500));
        if (!dialog.isConnected || !canApply()) return;
        result = await request(endpoint+'?requestId='+encodeURIComponent(requestId));
      }
      if (canApply()) onBalance?.(result.balance);
      if (!dialog.isConnected || !canApply()) return;
      const completedId = result.id || requestId;
      requestId = null;
      attempts.delete(draft);
      if (result.status === 'failed') {
        status(result.refunded ? '歌词生成失败，1 积分已退回。' : '歌词生成失败，请稍后查看积分明细。');
      } else {
        const entry = normalizeHistoryItem({
          id:completedId,
          prompt,
          lyrics:result.lyrics,
          createdAt:result.createdAt || new Date().toISOString(),
        });
        if (entry) {
          latestResults.set(draft, entry);
          selectedHistoryId = entry.id;
          mergeHistory([entry, ...history]);
          renderHistory();
        }
        status('');
        showDrafts(result.lyrics);
      }
    } catch (error) {
      if ([400, 401, 402, 404, 409, 503].includes(error.status)) {
        requestId = null;
        attempts.delete(draft);
      }
      status(error.message || '暂时无法生成歌词，请重试');
    } finally {
      pending = generate.disabled = use.disabled = brief.disabled = false;
      syncGenerateLabel();
    }
  };
  brief.oninput = () => syncGenerateLabel();
  document.body.append(dialog);
  dialog.showModal();
  brief.focus();
  void Promise.resolve().then(() => request(endpoint)).then(data => {
    if (!dialog.isConnected || !canApply() || !Array.isArray(data?.items)) return;
    mergeHistory([...history, ...data.items]);
    renderHistory();
  }).catch(() => {});
}

