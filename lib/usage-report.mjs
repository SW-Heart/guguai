import { Worker } from 'node:worker_threads';
import { database } from './db.mjs';

// The usage figures scan whole periods of generations and credit entries. They
// run in a worker thread on a read-only connection, so a long scan never holds
// up the requests of the main thread. One worker runs at a time; the same
// question asked again while it is being answered shares the answer.
const TIMEOUT_MS = 60_000;
const running = new Map();
let queue = Promise.resolve();

function runWorker(query) {
  const { file } = database().prepare('PRAGMA database_list').all().find(item => item.name === 'main');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./usage-report-worker.mjs', import.meta.url), { workerData: { file, query }, execArgv: ['--no-warnings'] });
    const timer = setTimeout(() => { settle(reject, new Error('统计用时过长，请缩短时间范围后重试')); }, TIMEOUT_MS);
    const settle = (finish, value) => { clearTimeout(timer); void worker.terminate(); finish(value); };
    worker.once('message', ({ report, error }) => error ? settle(reject, Object.assign(new Error(error.message), { code: error.code })) : settle(resolve, report));
    worker.once('error', error => settle(reject, error));
    worker.once('exit', code => settle(reject, new Error(`统计线程提前退出（${code}）`)));
  });
}

/** @param {{ range?:string, start?:string|null, end?:string|null }} query see usageDashboard */
export function usageReport({ range = '7d', start = null, end = null } = {}) {
  const query = { range, start, end };
  const key = JSON.stringify(query);
  if (running.has(key)) return running.get(key);
  const report = queue.then(() => runWorker(query)).finally(() => running.delete(key));
  running.set(key, report);
  queue = report.catch(() => {});
  return report;
}
