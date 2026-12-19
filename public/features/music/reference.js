import { changeMusicMode } from './catalog.js?v=7';

export function selectMusicReference(draft, file, action = 'cover') {
  const same = file && draft.attachments?.[0]?.id === file.id;
  if (!same) {
    draft.continueAt = null;
    draft.audioWeight = null;
  }
  draft.attachments = file ? [{id:file.id,kind:'audio',name:file.name,url:file.url || file.previewUrl,duration:file.duration}] : [];
  changeMusicMode(draft,'custom',draft.instrumental,file ? action : '');
}

export function musicTime(t) {
  return Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0');
}
export function musicCut(t,duration) {
  return Math.max(0,Math.min(Math.round(t*10),Math.floor(duration*10)))/10;
}

// Where the sound stops, in seconds: a short pause before the end still counts
// as sound, matching the check made when a continuation is submitted.
export function musicSoundEnd(samples, sampleRate) {
  const duration = samples.length / sampleRate, step = Math.max(1, Math.round(sampleRate * .05));
  for (let end = samples.length; end > 0; end -= step) {
    let peak = 0;
    for (let i = Math.max(0, end - step); i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    // About -50 dB: quieter than this is heard as silence.
    if (peak >= .0032) {
      const sound = end / sampleRate;
      return duration - sound < .5 ? duration : sound;
    }
  }
  return 0;
}

const peaks = new Map();
async function waveform(url,signal) {
  if (peaks.has(url)) return peaks.get(url);
  const response = await fetch(url,{signal});
  if (!response.ok) return;
  const bytes = await response.arrayBuffer();
  if (signal.aborted) return;
  const buffer = await new OfflineAudioContext(1,1,11025).decodeAudioData(bytes);
  const samples = buffer.getChannelData(0);
  const bars = Array.from({length:96},(_,i)=>{
    let peak=0;
    const end=Math.floor((i+1)*samples.length/96);
    for(let j=Math.floor(i*samples.length/96);j<end;j+=4) peak=Math.max(peak,Math.abs(samples[j]));
    return peak;
  });
  const result = {bars, soundEnd:musicSoundEnd(samples,buffer.sampleRate)};
  if (peaks.size >= 8) peaks.delete(peaks.keys().next().value);
  peaks.set(url,result);
  return result;
}

const positions = new WeakMap();
// Drafts whose start point was placed for the user rather than chosen.
const placedFor = new WeakMap();
export function mountMusicReference(root, draft, file, { choose, remove, refresh, changed, toast }) {
  root.querySelector('audio')?.pause();
  root._disposeMusic?.();
  root.hidden = draft.musicMode !== 'custom';
  root.className = 'music-ref';
  root.replaceChildren();
  if (root.hidden) return;
  const get = key => root.querySelector('[data-mr="'+key+'"]');
  if (!file) {
    root.innerHTML = '<button type="button" class="mr-add" data-mr="add"><span class="gugu-lucide gugu-lucide-plus" aria-hidden="true"></span>添加参考音频</button><p>请使用原创音乐，已发行歌曲及演唱其歌词的录音无法使用</p>';
    get('add').onclick = choose;
    return;
  }
  const extend = draft.musicAction === 'extend';
  root.innerHTML = `
    <div class="mr-row mr-heading">
      <button type="button" data-mr="play" aria-label="播放参考音频"><span class="gugu-lucide" aria-hidden="true"></span></button>
      <strong data-mr="title"></strong>
      <button type="button" data-mr="change">更换</button>
      <button type="button" aria-label="移除参考音频" title="移除参考音频" data-mr="remove"><span class="gugu-lucide gugu-lucide-x" aria-hidden="true"></span></button>
    </div>
    <audio preload="metadata"></audio>
    <div class="mr-wave"><canvas width="768" height="96"></canvas>
      <input type="range" data-mr="seek" step="0.1" min="0" value="0" aria-label="试听位置">
      <i></i>${extend?'<span data-mr="handle" aria-hidden="true" title="拖动调整续写起点"></span>':''}
    </div>
    <div class="mr-row mr-times"><time data-mr="now">0:00</time><time data-mr="duration">—</time></div>
    <div class="mr-switch" role="group" aria-label="参考方式">
      <button type="button" data-mr="cover" aria-pressed="${!extend}">翻唱</button>
      <button type="button" data-mr="extend" aria-pressed="${extend}">续写</button>
    </div>
    ${extend ? `<div class="mr-row mr-point">
      <label>续写起点 <input type="number" data-mr="seconds" min="0.1" step="0.1" aria-label="续写起点秒数"> 秒</label>
      <button type="button" data-mr="mark">设为当前播放位置</button></div>
      <div class="mr-row"><input type="range" data-mr="cut" min="0.1" step="0.1" aria-label="调整续写起点">
      <button type="button" data-mr="listen">试听起点附近</button></div>` : ''}
    <p data-mr="hint"></p>
    ${extend ? '<button type="button" class="mr-fit" data-mr="fit" hidden></button>' : ''}
    <div class="mr-row"><span>音频参考度</span><input data-mr="weight" type="range" min="0" max="100" aria-label="音频参考度">
    <output data-mr="value"></output><button type="button" data-mr="reset">重置</button></div>`;
  const audio = root.querySelector('audio'), seek=get('seek'), play=get('play'), hint=get('hint');
  const canvas=root.querySelector('canvas'), wave=canvas.parentElement;
  get('title').textContent = get('title').title = file.name || '参考音频';
  get('remove').onclick = remove;
  get('change').onclick = choose;
  for (const action of ['cover','extend']) get(action).onclick=()=>{
    if (action === draft.musicAction) return;
    changeMusicMode(draft,'custom',draft.instrumental,action);
    refresh();
  };
  function weight(value) {
    draft.audioWeight = value;
    get('weight').value = value ?? 50;
    get('value').textContent = value == null ? '自动' : value+'%';
    get('weight').setAttribute('aria-valuetext',get('value').textContent);
    get('reset').hidden = value == null;
  }
  weight(draft.audioWeight ?? null);
  get('weight').oninput = e=>{weight(Number(e.target.value));changed()};
  get('reset').onclick = ()=>{weight(null);changed();get('weight').focus()};
  let duration=0, bars, soundEnd=null, stopAt=0;
  const events=new AbortController();
  root._disposeMusic=()=>{
    events.abort();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    root._disposeMusic=null;
  };
  function draw(){
    if(!duration) return;
    const t=audio.currentTime;
    seek.value=t;
    get('now').textContent=musicTime(t);
    seek.setAttribute('aria-valuetext',musicTime(t));
    wave.style.setProperty('--playhead', t/duration*100+'%');
    const ctx=canvas.getContext('2d');
    const boundary=extend ? draft.continueAt : t;
    ctx.clearRect(0,0,768,96);
    for(let i=0;i<96;i++){
      const h=bars ? 3+Math.min(42,Math.sqrt(bars[i])*43) : 4;
      ctx.fillStyle=(i+.5)/96*duration<boundary?'#7061cf':'#bcb8de';
      ctx.fillRect(i*8,48-h,5,2*h);
    }
    if(extend) {
      wave.style.setProperty('--cut', boundary/duration*100+'%');
      ctx.fillStyle='#5946cb';
      ctx.fillRect(Math.min(763,768*boundary/duration),0,5,96);
    }
  }
  const soundStop=()=>Math.max(.1,Math.floor(soundEnd*10)/10);
  // A recording that ends in silence: a continuation started there comes back
  // as little more than silence, so the start point stays before it.
  const silentEnding=()=>soundEnd!==null && soundEnd>=.1 && soundEnd<duration-.5;
  function showCut(){
    const at=draft.continueAt, fit=get('fit');
    const inSilence=silentEnding() && at>soundEnd+.5;
    hint.classList.toggle('is-warning',inSilence);
    if(soundEnd!==null && soundEnd<.1) hint.textContent='这段音频几乎没有声音，请换一段音频再续写。';
    else if(inSilence) hint.textContent='这里之后已经没有声音，从这里续写可能只会得到一段空白。';
    else if(silentEnding() && placedFor.get(draft)===file.id) hint.textContent='已放在声音结束的位置（'+at+' 秒），从这里接着写。可拖动圆点或输入秒数调整。';
    else hint.textContent='保留前 '+at+' 秒，从这里接着写。';
    if(fit){
      fit.hidden=!inSilence;
      fit.textContent='移到声音结束处（'+(silentEnding()?soundStop():at)+' 秒）';
    }
  }
  function setCut(value,{placed=false}={}){
    if(!duration) return;
    draft.continueAt = Math.max(0.1,musicCut(value,duration));
    if(placed) placedFor.set(draft,file.id);
    else placedFor.delete(draft);
    get('seconds').value=get('cut').value=draft.continueAt;
    showCut();
    draw();changed();
  }
  // Until the user picks a point, it follows where the sound ends.
  function placeCut(){
    if(!extend || (draft.continueAt!=null && placedFor.get(draft)!==file.id)) return;
    setCut(silentEnding()?soundStop():duration,{placed:true});
  }
  async function start(){
    try {await audio.play()} catch(error){if(error.name!=='AbortError') toast('暂时无法试听，请检查音频文件')}
  }
  function enable(ready){
    for(const key of ['play','seek','cut','seconds','mark','listen']) if(get(key))get(key).disabled=!ready;
  }
  enable(false);
  hint.textContent = extend ? '正在读取音频时长…' : '保留原曲旋律，换一种风格演绎。歌声可能与原唱不同。';
  if(extend){
    const handle=get('handle');
    handle.onpointerdown=e=>{
      if(!duration || e.button!==0)return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{
      if(!handle.hasPointerCapture(e.pointerId))return;
      const rect=wave.getBoundingClientRect();
      if(rect.width)setCut((e.clientX-rect.left)*duration/rect.width);
    };
    get('cut').oninput=e=>setCut(Number(e.target.value));
    get('seconds').onchange=e=>setCut(Number(e.target.value)||draft.continueAt);
    get('mark').onclick=()=>setCut(audio.currentTime);
    get('fit').onclick=()=>{setCut(soundStop());get('seconds').focus()};
    get('listen').onclick=()=>{audio.currentTime=Math.max(0,draft.continueAt-3);stopAt=draft.continueAt+2;start()};
  }
  play.onclick=()=>{stopAt=0;if(audio.paused) start();else audio.pause()};
  audio.onplay=()=>{
    document.querySelectorAll('#generationGrid audio,.music-ref audio').forEach(other=>{if(other!==audio)other.pause()});
    play.classList.add('is-active');play.setAttribute('aria-label','暂停试听');
  };
  audio.onpause=()=>{play.classList.remove('is-active');play.setAttribute('aria-label','播放参考音频')};
  audio.ontimeupdate=()=>{
    if(events.signal.aborted||!root.isConnected||root.hidden) return audio.pause();
    if(stopAt && audio.currentTime>=stopAt){audio.pause();stopAt=0}
    positions.set(draft,{id:file.id,time:audio.currentTime});draw();
  };
  seek.oninput=()=>{stopAt=0;audio.currentTime=Number(seek.value);draw()};
  function unavailable(){enable(false);hint.textContent='无法试听，请更换音频或检查本地文件。'}
  audio.onerror=unavailable;
  audio.onloadedmetadata=()=>{
    if(!root.isConnected || events.signal.aborted)return;
    duration=audio.duration;
    if(!Number.isFinite(duration)||duration<0.1){duration=0;return unavailable()}
    enable(true);
    get('duration').textContent=musicTime(duration);
    seek.max=duration;
    const previous=positions.get(draft);
    if(previous?.id===file.id && previous.time<duration)audio.currentTime=previous.time;
    if(extend){
      get('seconds').max=get('cut').max=musicCut(duration,duration);
      if(draft.continueAt==null || placedFor.get(draft)===file.id) placeCut();
      else setCut(draft.continueAt);
    }
    draw();
    const local=audio.src.startsWith('gugu-media://asset/') || audio.src.startsWith(location.origin+'/api/files/') || audio.src.startsWith('blob:');
    if(duration<=1200 && local) {
      waveform(audio.src,events.signal).then(data=>{
        if(events.signal.aborted || !data) return;
        bars=data.bars;soundEnd=data.soundEnd;
        if(extend){placeCut();showCut()}
        draw();
      }).catch(()=>{}); // Seeking still works if the format only supports playback.
    }
  };
  if(file.url) audio.src=file.url;
  else unavailable();
}
