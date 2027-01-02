// Run before restarting the server:
//
//   node --env-file=.env scripts/deploy-hold.mjs [--timeout=600]   wait until a restart interrupts nothing
//   node --env-file=.env scripts/deploy-hold.mjs --release         give up the deployment
//
// New generations wait in the queue meanwhile, and once the last one is drawn so
// do results not yet being saved. Exit code 0 means restart now;
// the restarted server lifts the hold itself. On any other exit code the hold
// is already lifted and the server must not be restarted.
import { resolveDataDir } from '../lib/db.mjs';
import { clearGenerationHold, setGenerationHold } from '../services/generation-hold.mjs';

const dataDir = resolveDataDir();
const RESTART_WINDOW_MS = 10 * 60_000;

async function readMetrics() {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 4317}/metrics`, { signal:AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`读取服务状态失败：HTTP ${response.status}`);
  const text = await response.text();
  const read = name => { const match = text.match(new RegExp(`^gugu_${name} (\\d+)$`, 'm')); return match ? Number(match[1]) : null; };
  return { held:read('generationHold'), unfinished:read('generationsLostByRestart'), saving:read('generationsBeingSaved') ?? 0 };
}

async function waitUntilSafe(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  if ((await readMetrics()).held === null) throw new Error('正在运行的版本不支持部署避让');
  setGenerationHold(dataDir, timeoutMs + RESTART_WINDOW_MS);
  let shown = '', savesHeld = false;
  while (true) {
    const { held, unfinished, saving } = await readMetrics();
    if (held !== 1) throw new Error('服务没有暂停新的生成，请核对 DATA_DIR');
    if (unfinished === 0 && !savesHeld) {
      setGenerationHold(dataDir, timeoutMs + RESTART_WINDOW_MS, Date.now(), { saves:true });
      savesHeld = true;
      continue; // Count again: a save may have begun just before.
    }
    if (unfinished === 0 && saving === 0) return;
    if (Date.now() >= deadline) throw new Error(unfinished ? `等待超时，仍有 ${unfinished} 个任务在生成` : `等待超时，仍有 ${saving} 个任务在保存结果`);
    const waiting = unfinished ? `等待 ${unfinished} 个任务生成完成` : `等待 ${saving} 个任务保存结果`;
    if (shown !== waiting) console.log(waiting);
    shown = waiting;
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
}

if (process.argv.includes('--release')) {
  clearGenerationHold(dataDir);
  console.log('已恢复新的生成');
} else {
  const seconds = Number(process.argv.find(arg => arg.startsWith('--timeout='))?.slice('--timeout='.length) ?? 600);
  if (!(seconds > 0)) throw new Error('--timeout 必须是大于 0 的秒数');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { clearGenerationHold(dataDir); process.exit(1); });
  try {
    await waitUntilSafe(seconds * 1_000);
    setGenerationHold(dataDir, RESTART_WINDOW_MS, Date.now(), { saves:true });
    console.log('可以重启：没有会被打断的任务，请在 10 分钟内完成重启');
  } catch (error) {
    clearGenerationHold(dataDir);
    console.error(`不要重启：${error.message}。已恢复新的生成`);
    process.exitCode = 1;
  }
}
