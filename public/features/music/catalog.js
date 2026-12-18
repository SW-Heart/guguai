export const musicQuantityMax = 10;
export const validMusicQuantity = value => Number.isInteger(value) && value >= 2 && value <= musicQuantityMax && value % 2 === 0;

export const musicModels = [
  { id:'suno-v6.1', label:'Suno v6.1', description:'更贴合描述' },
  { id:'suno-v6.1-wild', label:'Suno v6.1 Wild', description:'旋律更多变' },
];

export function musicSettings(item = {}) {
  const percent = value => Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
  return {
    quantity:validMusicQuantity(item.quantity) ? item.quantity : 2,
    musicMode:item.musicMode === 'custom' ? 'custom' : 'simple',
    instrumental:item.instrumental === true,
    title:String(item.title || '').slice(0, 80),
    style:String(item.style || '').slice(0, 1000),
    exclude:String(item.exclude || '').slice(0, 1000),
    vocalGender:['f', 'm'].includes(item.vocalGender) ? item.vocalGender : '',
    styleWeight:percent(item.styleWeight), weirdness:percent(item.weirdness),
    musicAction:['cover','extend'].includes(item.musicAction) ? item.musicAction : '',
    continueAt:Number.isFinite(item.continueAt) ? item.continueAt : null,
    audioWeight:percent(item.audioWeight),
    extendText:String(item.extendText || '').slice(0,5000),
    descriptionText:String(item.descriptionText || '').slice(0, 500),
    lyricsText:String(item.lyricsText || '').slice(0, 5000),
  };
}

export function newMusicDraft() {
  return { ...musicSettings({ musicMode:'custom' }), modelId:musicModels[0].id, prompt:'' };
}

export function changeMusicMode(draft, mode, instrumental, action = draft.musicAction) {
  const field = () => draft.musicMode === 'simple' ? 'descriptionText' : draft.instrumental ? 'style' : draft.musicAction === 'extend' ? 'extendText' : 'lyricsText';
  draft[field()] = draft.prompt;
  draft.musicMode = mode;
  draft.musicAction = action;
  draft.instrumental = instrumental;
  draft.prompt = draft[field()] || '';
  draft.promptSegments = [];
}

export function musicPayload(draft) {
  const prompt = draft.prompt.trim();
  const instrumental = draft.instrumental;
  const quantity = draft.quantity === undefined ? 2 : draft.quantity;
  if (!validMusicQuantity(quantity)) throw new Error(`请选择 2 到 ${musicQuantityMax} 之间的偶数首歌曲`);
  const basic = { type:'audio', quantity, modelId:draft.modelId, musicMode:draft.musicMode, instrumental, prompt };
  if (draft.musicMode === 'custom' && (draft.musicAction || draft.attachments?.length)) {
    const [file] = draft.attachments || [];
    if (!file?.id || file.kind !== 'audio' || draft.attachments.length !== 1) throw new Error('请选择一段参考音频');
    if (!['cover','extend'].includes(draft.musicAction)) throw new Error('请选择翻唱或续写');
    basic.referenceAssetIds = [file.id];
    basic.musicAction = draft.musicAction;
    if (draft.audioWeight != null) basic.audioWeight = draft.audioWeight;
    if (draft.musicAction === 'extend') {
      const at = draft.continueAt;
      if (!Number.isFinite(at) || at <= 0 || (file.duration > 0 && at > file.duration)) throw new Error('请在音频时长内选择续写起点');
      basic.continueAt = at;
    }
  }
  if (draft.musicMode === 'simple') {
    if (!prompt || prompt.length > 500) throw new Error('请填写音乐描述，最多 500 字');
    return basic;
  }
  // Lyrics carry a song; its style is optional and the model picks one when left empty.
  const style = instrumental ? prompt : draft.style.trim();
  if ((instrumental && !style) || style.length > 1000) throw new Error('请描述想要的曲风，最多 1000 字');
  // A cover may leave the lyrics empty and only change the voice or style.
  const lyricsOptional = draft.musicAction === 'cover' && Boolean(draft.attachments?.length);
  if (!instrumental && ((!prompt && !lyricsOptional) || prompt.length > 5000)) throw new Error('请填写歌词，最多 5000 字');
  return { ...basic, title:draft.title.trim(), style, exclude:draft.exclude.trim(),
    vocalGender:instrumental ? '' : draft.vocalGender, styleWeight:draft.styleWeight, weirdness:draft.weirdness };
}

export function musicPromptField(draft) {
  if (draft.musicMode === 'simple') return { label:'音乐描述', limit:500, placeholder:'描述想要的音乐，例如雨夜的城市，轻柔钢琴与弦乐…' };
  if (draft.instrumental) return { label:'音乐风格', limit:1000, placeholder:'描述曲风、乐器和节奏，例如木吉他与钢琴，舒缓温暖…' };
  if (draft.musicAction === 'extend') return { label:'续写歌词', limit:5000, placeholder:'只写接下来要唱的歌词…' };
  if (draft.musicAction === 'cover') return { label:'歌词（选填）', limit:5000, placeholder:'想保持原歌词，请粘贴原歌词；不填写时不会唱出原歌词…' };
  return { label:'歌词', limit:5000, placeholder:'写下歌词，用空行分隔主歌和副歌…' };
}

export function musicTags(text) {
  return text.split(/[,，、\n]/).map(tag => tag.trim()).filter(Boolean);
}

export function toggleMusicTag(text, tag) {
  if (!musicTags(text).includes(tag)) return [text.trimEnd(),tag].filter(Boolean).join('，');
  const parts = text.split(/([,，、\n])/);
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    if (parts[i].trim() === tag) parts.splice(Math.max(0, i - 1), 2);
  }
  return parts.join('');
}
