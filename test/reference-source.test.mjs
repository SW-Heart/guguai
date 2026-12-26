import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { __test } = await import('../server.mjs');

// A generation that is only on the user's device keeps the provider's result
// link, which expires. It must never be used as a reference source.
const deliveredGeneration = {
  id: 'generation-ag-expired-link', ownerId: 'user-reference-source', kind: 'image',
  name: '生成图片.png', mimeType: 'image/png', size: 1024,
  storageName: 'generation-ag-expired-link.png',
  sourceUrl: 'https://upstream.example/expired-result.png',
  sourceGenerationId: 'ag-expired-link', remoteStatus: 'local_only', localReadyAt: '2026-11-27T02:40:00.000Z',
};

test('a provider result link is not a readable reference source', async () => {
  assert.equal(await __test.referenceAssetHasReadableSource('user-reference-source', deliveredGeneration), false);
});

test('preparing a reference never downloads the provider result link', async () => {
  const targetDir = await mkdtemp(path.join(tmpdir(), 'gugu-reference-source-'));
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url, ...rest) => { requested.push(String(url)); return originalFetch(url, ...rest); };
  try {
    await assert.rejects(
      __test.ensureLocalAsset('user-reference-source', deliveredGeneration, targetDir),
      error => error.code === 'REFERENCE_NOT_READY' && error.statusCode === 409 && /重新上传/.test(error.message),
    );
    assert.deepEqual(requested.filter(url => url.includes('upstream.example')), []);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(targetDir, { recursive: true, force: true });
  }
});

// The Assistant reads, edits and reuses generations on the server, where it
// cannot ask the desktop to upload. While the provider link still works it
// keeps one copy of its own, so these steps do not fail after a paid success.
const pngBytes = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, 1)]);
const agentGeneration = (userId, name) => ({
  ...deliveredGeneration, id: `generation-ag-${name}`, ownerId: userId, storageName: `generation-ag-${name}.png`,
  sourceUrl: `https://upstream.example/${name}.png`, sourceGenerationId: `ag-${name}`, size: pngBytes.length,
});
const userFilesDir = userId => path.join(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data'), 'users', userId);

async function withUpstream(respond, run) {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url, ...rest) => {
    if (!String(url).includes('upstream.example')) return originalFetch(url, ...rest);
    requested.push(String(url));
    return respond(String(url));
  };
  try { return await run(requested); }
  finally { globalThis.fetch = originalFetch; }
}

test('the Assistant keeps its own copy of a generation while the provider link works', async () => {
  const userId = 'user-agent-media-copy';
  const asset = agentGeneration(userId, 'agent-copy');
  try {
    await withUpstream(() => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }), async requested => {
      const file = await __test.ensureAgentMediaFile(userId, asset);
      assert.equal(path.dirname(file), path.join(userFilesDir(userId), 'files'));
      const { readFile } = await import('node:fs/promises');
      assert.deepEqual(await readFile(file), pngBytes);
      assert.deepEqual(requested, ['https://upstream.example/agent-copy.png']);
      // The copy is our own source: later reads and reference checks reuse it.
      assert.equal(await __test.ensureAgentMediaFile(userId, asset), file);
      assert.equal(await __test.ensureLocalAsset(userId, asset), file);
      assert.equal(await __test.referenceAssetHasReadableSource(userId, asset), true);
      assert.equal(requested.length, 1);
    });
  } finally {
    await rm(userFilesDir(userId), { recursive: true, force: true });
  }
});

test('the Assistant explains an expired provider link without asking to generate again', async () => {
  const userId = 'user-agent-media-expired';
  const asset = agentGeneration(userId, 'agent-expired');
  try {
    await withUpstream(() => new Response('denied', { status: 403 }), async requested => {
      await assert.rejects(
        __test.ensureAgentMediaFile(userId, asset),
        error => error.code === 'ASSET_ONLY_ON_DEVICE' && error.statusCode === 409
          && /只保存在你的电脑上/.test(error.message) && /不需要重新生成/.test(error.message),
      );
      assert.ok(requested.length >= 1);
      assert.equal(await __test.referenceAssetHasReadableSource(userId, asset), false);
    });
  } finally {
    await rm(userFilesDir(userId), { recursive: true, force: true });
  }
});

test('a generation without a provider link reports that it is only on the device', async () => {
  const asset = { ...agentGeneration('user-agent-media-nolink', 'agent-nolink'), sourceUrl: '' };
  await assert.rejects(__test.ensureAgentMediaFile('user-agent-media-nolink', asset), error => error.code === 'ASSET_ONLY_ON_DEVICE');
});

test('the Assistant tools and submissions use the copy-keeping reader', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf('const agentTools = createAgentTools('), source.indexOf('const agentRoute = createAgentRouteHandler('));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /await ensureLocalAsset\(/);
  assert.match(block, /ensureLocalAsset:ensureAgentMediaFile/);
  assert.match(block, /generate:async args => \{ await prepareAgentReferences\(args\.user\.id, args\.scope, args\.input\?\.referenceAssetIds\); return generationRoute\.submit\(\{ \.\.\.args, trial:true \}\); \}/);
  // Paid reference staging stays strict.
  const staging = source.slice(source.indexOf('async function stageImageReference('), source.indexOf('async function resolveImageRefs('));
  assert.match(staging, /ensureLocalAsset\(userId, asset, targetDir\)/);
});
