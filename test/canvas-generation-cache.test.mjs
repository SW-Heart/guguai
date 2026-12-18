import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('speech language popover style fix reaches the versioned stylesheet entry', async () => {
  for (const [file, url] of [
    ['index.html', '/styles.css?v=454'],
    ['styles.css', '/styles/speech.css?v=7'],
  ]) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});

test('canvas generation menu fix reaches both versioned workspace entries', async () => {
  const entries = [
    ['index.html', ['/app.js?v=680', '/styles.css?v=454']],
    ['app.js', ['./drama-studio.js?v=343', './features/agent/workspace.js?v=208']],
    ['drama-studio.js', ['./features/drama/director-workspace.js?v=232']],
    ['features/agent/workspace.js', ['../drama/director-workspace.js?v=232']],
    ['features/drama/director-workspace.js', ['./canvas-layout.js?v=2']],
  ];
  for (const [file, urls] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    for (const url of urls) {
      const [path, version] = url.split('?v=');
      const refs = [...source.matchAll(/(?:src|href)=["']([^"']+)|(?:from\s*|import\()["']([^"']+)/g)]
        .map(match => match[1] || match[2]).filter(ref => ref.split('?v=')[0] === path);
      assert.ok(refs.length, `${file}: ${path} must remain linked`);
      assert.ok(refs.every(ref => Number(ref.split('?v=')[1]) >= Number(version)), `${file}: stale ${path}`);
    }
  }
});

test('bounded image drops reach both workspace entries through fresh cache versions', async () => {
  const entries = [
    ['index.html', '/app.js?v=680'],
    ['index.html', '/styles.css?v=454'],
    ['app.js', './drama-studio.js?v=343'],
    ['app.js', './features/agent/workspace.js?v=208'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=232'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=232'],
    ['features/drama/director-workspace.js', '../../vendor/director/reference-canvas.js?v=43'],
    ['features/drama/director-workspace.js', './canvas-generation-references.js?v=30'],
    ['features/drama/director-workspace.js', './storyboard-drafts.js?v=29'],
    ['features/drama/storyboard-drafts.js', './canvas-generation-references.js?v=30'],
    ['features/drama/director-workspace.js', './canvas-links.js?v=4'],
    ['features/drama/director-workspace.js', './canvas-connect.js?v=3'],
    ['features/drama/director-workspace.js', './canvas-ops.js?v=25'],
    ['features/drama/director-workspace.js', '../agent/frames.js?v=4'],
    ['features/drama/director-workspace.js', './document-card.js?v=3'],
    ['features/drama/director-actions.js', './canvas-links.js?v=4'],
    ['features/drama/storyboard-drafts.js', './canvas-links.js?v=4'],
    ['features/agent/workspace.js', '../drama/director-actions.js?v=26'],
    ['features/drama/canvas-generation-references.js', './canvas-generation.js?v=38'],
    ['app.js', './features/media/controller.js?v=15'],
    ['features/drama/director-workspace.js', './director-mentions.js?v=5'],
    ['features/drama/director-workspace.js', './canvas-media-library.js?v=3'],
    ['features/drama/director-workspace.js', './director-actions.js?v=26'],
    ['features/drama/director-workspace.js', './canvas-generation-editor.js?v=6'],
    ['features/drama/director-workspace.js', './document-card.js?v=3'],
    ['features/drama/canvas-generation-editor.js', './director-mentions.js?v=5'],
    ['features/drama/canvas-generation-editor.js', '../../components/prompt-editor.js?v=3'],
  ];
  for (const [file, url] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const [path, version] = url.split('?v=');
    const refs = [...source.matchAll(/(?:src|href)=["']([^"']+)|(?:from\s*|import\()["']([^"']+)/g)]
      .map(match => match[1] || match[2]).filter(ref => ref.split('?v=')[0] === path);
    assert.ok(refs.length, `${file}: ${path} must remain linked`);
    assert.ok(refs.every(ref => Number(ref.split('?v=')[1]) >= Number(version)), `${file}: stale ${path}`);
  }
});

test('connection endpoint handle fix reaches both workspace entries through fresh cache versions', async () => {
  const entries = [
    ['index.html', '/app.js?v=680'],
    ['app.js', './drama-studio.js?v=343'],
    ['app.js', './features/agent/workspace.js?v=208'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=232'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=232'],
    ['features/drama/director-workspace.js', '../../vendor/director/reference-canvas.js?v=43'],
  ];
  for (const [file, url] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});

test('music controls, credit labels and pricing pages all reference their current modules', async () => {
  const entries = [
    ['index.html', '/app.js?v=680', '/styles.css?v=454'],
    ['app.js', './features/credits/presentation.js?v=10', './features/agent/workspace.js?v=208', './drama-studio.js?v=343', './features/assistant/workspace.js?v=22'],
    ['features/agent/workspace.js', './welcome.js?v=2', '../drama/director-workspace.js?v=232', '../drama/director-actions.js?v=26'],
    ['features/assistant/presentation.js', '../agent/welcome.js?v=2'],
    ['features/agent/welcome.js', '../drama/canvas-icons.js?v=2'],
    ['features/drama/generation-status.js', './canvas-icons.js?v=2'],
    ['features/drama/director-workspace.js', './canvas-icons.js?v=2', './canvas-generation.js?v=38', './canvas-links.js?v=4', '../music/catalog.js?v=5'],
    ['features/drama/director-actions.js', '../music/catalog.js?v=5'],
    ['features/drama/canvas-generation.js', '../music/catalog.js?v=5'],
    ['app.js', './features/music/catalog.js?v=5', './features/generation/presentation.js?v=7', './state/account-state.js?v=3'],
    ['price-catalog.js', './components/model-logo.js?v=21'],
    ['marketing.js', './price-catalog.js?v=12'],
    ...['home','features','pricing','help'].map(page => [page+'.html','/marketing.js?v=45']),
  ];
  for (const [file, ...urls] of entries) {
    const source = await readFile(new URL('../public/'+file, import.meta.url), 'utf8');
    for (const url of urls) assert.ok(source.includes(url), file+' must reference '+url);
  }
});
