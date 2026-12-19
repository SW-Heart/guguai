import { fetchRemoteMedia, sniffMediaType } from '../lib/remote-media.mjs';

// Older records kept the Suno clip ID but not its public artwork URL.
export function sunoCoverUrl(imageUrl, clipId) {
  if (typeof imageUrl === 'string' && /^https:\/\/cdn\d*\.suno\.(?:ai|com)\/[\w/-]+\.(?:jpe?g|webp|png)$/i.test(imageUrl)) return imageUrl;
  if (typeof clipId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(clipId)) {
    return `https://cdn2.suno.ai/image_${clipId}.jpeg`;
  }
  return '';
}

// The music service rejects shorter reference audio at upload time.
export const musicReferenceMinSeconds = 6;
export const musicReferenceTooShortMessage = '参考音频至少需要 6 秒，请换一段更长的音频';

const versions = new Map([
  ['suno-v6.1', 'chirp-v6.1'],
  ['suno-v6.1-wild', 'chirp-v6.1-wild'],
]);

export function sunoPayload(request) {
  const mv = versions.get(request.modelId);
  if (!mv) throw new Error('请选择可用的音乐模型');
  const custom = request.musicMode === 'custom';
  const body = { mv, custom_mode:custom, make_instrumental:request.instrumental };
  if (!custom) return { ...body, gpt_description_prompt:request.prompt };
  body.prompt = request.instrumental ? '' : request.prompt;
  body.tags = request.style;
  if (request.title) body.title = request.title;
  if (request.exclude) body.negative_tags = request.exclude;
  const sliders = {};
  if (request.styleWeight != null) sliders.style_weight = request.styleWeight / 100;
  if (request.weirdness != null) sliders.weirdness_constraint = request.weirdness / 100;
  if (request.musicAction) {
    if (!request.musicReferenceClipId) throw new Error('参考音频暂不可用');
    if (request.musicAction === 'extend') {
      body.continue_clip_id = request.musicReferenceClipId;
      body.continue_at = request.continueAt;
    } else body.cover_clip_id = request.musicReferenceClipId;
    if (request.audioWeight != null) sliders.audio_weight = request.audioWeight / 100;
  }
  const gender = !request.instrumental && request.vocalGender;
  if (gender || Object.keys(sliders).length) {
    body.metadata = { create_mode:'custom' };
    if (gender) body.metadata.vocal_gender = gender;
    if (Object.keys(sliders).length) {
      body.metadata.control_sliders = sliders;
      body.metadata.can_control_sliders = Object.keys(sliders);
    }
  }
  return body;
}

export function createSunoProvider({
  apiKey = process.env.DUOMI_API_KEY,
  baseUrl = process.env.DUOMI_SUNO_API_BASE || 'https://api.wike.cc',
  fetchImpl = globalThis.fetch, download = fetchRemoteMedia,
} = {}) {
  async function call(path, body) {
    if (!apiKey) throw new Error('音乐服务暂不可用');
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/suno/${path}`, {
      method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(60_000),
      headers:{ Authorization:apiKey, ...(path.startsWith('uploads/') ? { key:apiKey } : {}), 'Content-Type':'application/json; charset=utf-8' },
      ...(body ? { body:JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`音乐服务请求失败（${response.status}）`);
    const payload = await response.json();
    if (![0, 200].includes(Number(payload?.code))) {
      const message = String(payload?.msg || payload?.message || '').slice(0, 300);
      console.warn('[music] upstream rejected', { path:path.split('?')[0], code:payload?.code ?? null, message });
      if (/audio too short/i.test(message)) throw Object.assign(new Error(musicReferenceTooShortMessage), { upstreamTerminal:true });
      throw new Error('音乐服务未能处理请求');
    }
    return payload.data;
  }

  async function submitLyrics(prompt) {
    const id = await call('submit/lyrics', { prompt });
    if (typeof id !== 'string' || !id.trim()) throw new Error('歌词生成未能开始');
    return id;
  }

  async function pollLyrics(id) {
    const row = await call('feed?task_id=' + encodeURIComponent(id));
    if (row?.task_id !== id || row.action !== 'lyrics') throw new Error('暂时无法获取歌词');
    if (['pending', 'running'].includes(row.state)) return null;
    const drafts = [row.data?.ret_a, row.data?.ret_b].flatMap(item => {
      const text = typeof item?.text === 'string' ? item.text.trim() : '';
      if (!text || item.status !== 'complete') return [];
      return [{ title:String(item.title || '').slice(0, 80), text:text.slice(0, 5000) }];
    });
    if (row.state !== 'succeeded' || !drafts.length) throw Object.assign(new Error('歌词生成失败'), { upstreamTerminal:true });
    return drafts;
  }

  async function uploadAudio(file, extension) {
    const row = await call('uploads/audio', { file, extension });
    if (typeof row?.task_id !== 'string' || !row.task_id.trim()) throw new Error('参考音频暂不可用，请换一段音频');
    return row.task_id;
  }

  async function pollUpload(id) {
    const data = await call('uploads/feed?task_id=' + encodeURIComponent(id));
    const row = Array.isArray(data)
      ? data.find(item=>item?.task_id===id) || (data.length===1 ? data[0] : null)
      : data;
    if (!row || (row.task_id && row.task_id !== id)) return { pending:true };
    const state = String(row.state || row.status || '').toLowerCase();
    if (['error','failed','cancelled'].includes(state)) return { failed:true };
    const clip = row.clip || row;
    const clipId = clip.clip_id || clip.id;
    if (['pending','running','queued','processing'].includes(state) || typeof clipId !== 'string' || !clipId.trim() || clipId === id) return { pending:true };
    return { clipId };
  }

  async function submit(request) {
    const data = await call('generate', sunoPayload(request));
    const ids = [...new Set((Array.isArray(data) ? data : [data])
      .map(row => row?.task_id).filter(id => typeof id === 'string' && id.trim()))];
    if (!ids.length) throw new Error('音乐生成未能开始');
    return ids.slice(0, 2);
  }

  async function poll(id) {
    const data = await call(`feed?task_id=${encodeURIComponent(id)}`);
    const row = Array.isArray(data)
      ? data.find(item => item?.task_id === id) || data.find(item => item?.id === id) || (data.length === 1 ? data[0] : null)
      : data;
    if (!row || (row.task_id && row.task_id !== id)) throw new Error('暂时无法获取音乐');
    const state = String(row.state || row.status).toLowerCase();
    if (['error', 'failed', 'cancelled'].includes(state)) return { failed:true };
    // Streaming previews may already have a URL while the final track is being rendered.
    if (!['succeeded', 'complete', 'completed', 'success'].includes(state)) return { pending:true };
    if (!row.audio_url) throw new Error('暂时无法获取完整音乐');
    const { buffer } = await download(row.audio_url, { maxBytes:64 * 1024 ** 2, signal:AbortSignal.timeout(60_000) });
    const sniffed = sniffMediaType(buffer);
    // The service sometimes returns the original clip: Opus audio in a plain
    // MP4 container ('isom' rather than an M4A brand). Saving checks it really holds sound.
    const mimeType = sniffed === 'video/mp4' ? 'audio/mp4' : sniffed;
    const format = ({ 'audio/mpeg':'mp3', 'audio/wav':'wav', 'audio/mp4':'m4a' })[mimeType];
    if (!format) throw new Error('音乐文件无法播放');
    const clipId = row.clip_id || row.id;
    return { data:buffer, mimeType, format, title:String(row.title || '').slice(0, 80), clipId,
      coverUrl:sunoCoverUrl(row.image_url || row.image_large_url, clipId), audioUrl:row.audio_url };
  }
  return { submit, poll, uploadAudio, pollUpload, submitLyrics, pollLyrics };
}
