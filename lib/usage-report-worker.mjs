import { parentPort, workerData } from 'node:worker_threads';
import { closeDatabase, openReadOnlyDatabase } from './db.mjs';
import { usageDashboard } from './usage-dashboard.mjs';

let message;
try {
  openReadOnlyDatabase(workerData.file);
  message = { report: usageDashboard(workerData.query) };
} catch (error) {
  message = { error: { message: error.message, code: error.code } };
}
closeDatabase({ checkpoint: false });
parentPort.postMessage(message);
