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
