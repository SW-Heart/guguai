import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uploadFileWithRetry } from '../services/reference-upload.mjs';

async function withFile(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'upload-retry-'));
  const file = path.join(dir, 'result.png');
  await fs.writeFile(file, 'picture-bytes');
  try { return await run(file); } finally { await fs.rm(dir, { recursive:true, force:true }); }
}
async function readBody(body) {
  const chunks = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}
const dropped = code => Object.assign(new Error(`write ${code}`), { code });

for (const code of ['ECONNRESET', 'EPIPE']) test(`a dropped upload (${code}) is resent whole from a fresh file stream`, () => withFile(async file => {
  const bodies = [], retries = [];
  const client = { async send(command) {
    bodies.push(await readBody(command.input.Body));
    assert.equal(command.input.ContentLength, 13);
    if (bodies.length === 1) throw dropped(code);
  } };
  const attempts = await uploadFileWithRetry({ client, bucket:'media', key:'a.png', sourceFile:file, mimeType:'image/png', sleep:async () => {}, onRetry:entry => retries.push(entry.attempt) });
  assert.equal(attempts, 2);
  assert.deepEqual(bodies, ['picture-bytes', 'picture-bytes']);
  assert.deepEqual(retries, [1]);
}));

test('a rejected upload is not resent and a lasting outage still surfaces', () => withFile(async file => {
  let sends = 0;
  const options = { bucket:'media', key:'a.png', sourceFile:file, mimeType:'image/png', sleep:async () => {} };
  const denied = Object.assign(new Error('Access Denied'), { $metadata:{ httpStatusCode:403 } });
  await assert.rejects(uploadFileWithRetry({ ...options, client:{ async send() { sends++; throw denied; } } }), /Access Denied/);
  assert.equal(sends, 1);
  sends = 0;
  await assert.rejects(uploadFileWithRetry({ ...options, client:{ async send() { sends++; throw dropped('ECONNRESET'); } } }), /ECONNRESET/);
  assert.equal(sends, 4);
}));

test('generated files are uploaded with the retrying helper', async () => {
  const server = await fs.readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const start = server.indexOf('async function putObject(');
  assert.match(server.slice(start, server.indexOf('async function putR2ReferenceObject(', start)), /uploadFileWithRetry\(\{\s*client:r2,/);
});
