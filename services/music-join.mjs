import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { processMedia } from './agent-video-analysis.mjs';

// The continuation is a separate track. Join at the chosen sample without
// submitting a second billable job or changing the original recording.
export async function joinMusic(dir, original, continuation, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('请重新选择续写起点');
  const tail = path.join(dir,'continuation.audio');
  const output = path.join(dir,'complete.mp3');
  await writeFile(tail,continuation.data);
  const format = 'aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS';
  await processMedia(['-i',original,'-i',tail,'-filter_complex',
    `[0:a]atrim=end=${seconds},${format}[head];[1:a]${format}[tail];[head][tail]concat=n=2:v=0:a=1[out]`,
    '-map','[out]','-c:a','libmp3lame','-b:a','192k',output],90_000);
  return {data:await readFile(output),format:'mp3',mimeType:'audio/mpeg'};
}

// Songs the service returns in another format are stored as MP3 like the rest.
export async function encodeMusicMp3(dir, audio) {
  const source = path.join(dir,'song.audio');
  const output = path.join(dir,'song.mp3');
  await writeFile(source,audio.data);
  await processMedia(['-i',source,'-vn','-c:a','libmp3lame','-b:a','192k',output],90_000);
  return {...audio,data:await readFile(output),format:'mp3',mimeType:'audio/mpeg'};
}

// Where the sound stops: a recording often ends in silence, and a
// continuation started inside it comes back as little more than silence.
export async function musicSoundEnd(file, durationSeconds) {
  const log = await processMedia(['-i',file,'-vn','-af','silencedetect=noise=-50dB:d=0.5','-f','null','-'],60_000);
  const starts = [...log.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map(match => Number(match[1]));
  const ends = [...log.matchAll(/silence_end:\s*([\d.]+)/g)].map(match => Number(match[1]));
  const lastStart = starts.at(-1), lastEnd = ends.at(-1);
  if (!Number.isFinite(lastStart)) return durationSeconds;
  // ffmpeg closes a trailing silence at the end of the file, or leaves it open.
  const trailing = !Number.isFinite(lastEnd) || lastEnd < lastStart || lastEnd >= durationSeconds - 0.3;
  return trailing ? Math.max(0, lastStart) : durationSeconds;
}
