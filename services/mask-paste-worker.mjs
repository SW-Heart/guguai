import { readFile, writeFile } from 'node:fs/promises';
import { workerData } from 'node:worker_threads';
import { pasteRedrawn } from './mask-paste.mjs';

const cutOut = await readFile(workerData.cutOutFile);
for (const file of workerData.files) await writeFile(file, await pasteRedrawn(cutOut, await readFile(file)));
