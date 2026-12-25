import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('speech language popover style fix reaches the versioned stylesheet entry', async () => {
  for (const [file, url] of [
    ['index.html', '/styles.css?v=465'],
    ['styles.css', '/styles/speech.css?v=7'],
  ]) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});

test('canvas generation menu fix reaches both versioned workspace entries', async () => {
  const entries = [
    ['index.html', ['/app.js?v=707', '/styles.css?v=465']],
    ['app.js', ['./drama-studio.js?v=361', './features/agent/workspace.js?v=228']],
    ['drama-studio.js', ['./features/drama/director-workspace.js?v=250']],
    ['features/agent/workspace.js', ['../drama/director-workspace.js?v=250']],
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
    ['index.html', '/app.js?v=707'],
    ['index.html', '/styles.css?v=465'],
    ['app.js', './drama-studio.js?v=361'],
    ['app.js', './features/agent/workspace.js?v=228'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=250'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=250'],
    ['features/drama/director-workspace.js', '../../vendor/director/reference-canvas.js?v=44'],
    ['features/drama/director-workspace.js', './canvas-generation-references.js?v=41'],
    ['features/drama/director-workspace.js', './storyboard-drafts.js?v=41'],
    ['features/drama/storyboard-drafts.js', './canvas-generation-references.js?v=41'],
    ['features/drama/director-workspace.js', './canvas-links.js?v=7'],
    ['features/drama/director-workspace.js', './canvas-connect.js?v=3'],
    ['features/drama/director-workspace.js', './canvas-ops.js?v=37'],
    ['features/drama/director-workspace.js', '../agent/frames.js?v=4'],
    ['features/drama/director-workspace.js', './document-card.js?v=3'],
    ['features/drama/director-actions.js', './canvas-links.js?v=7'],
    ['features/drama/storyboard-drafts.js', './canvas-links.js?v=7'],
    ['features/agent/workspace.js', '../drama/director-actions.js?v=32'],
    ['features/drama/canvas-generation-references.js', './canvas-generation.js?v=49'],
    ['app.js', './features/media/controller.js?v=15'],
    ['features/drama/director-workspace.js', './director-mentions.js?v=5'],
    ['features/drama/director-workspace.js', './canvas-media-library.js?v=3'],
    ['features/drama/director-workspace.js', './director-actions.js?v=32'],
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
    ['index.html', '/app.js?v=707'],
    ['app.js', './drama-studio.js?v=361'],
    ['app.js', './features/agent/workspace.js?v=228'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=250'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=250'],
    ['features/drama/director-workspace.js', '../../vendor/director/reference-canvas.js?v=44'],
  ];
  for (const [file, url] of entries) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes(url), `${file}: missing fresh ${url}`);
  }
});

test('music controls, credit labels and pricing pages all reference their current modules', async () => {
  const entries = [
    ['index.html', '/app.js?v=707', '/styles.css?v=465'],
    ['app.js', './features/credits/presentation.js?v=12', './features/agent/workspace.js?v=228', './drama-studio.js?v=361', './features/assistant/workspace.js?v=23'],
    ['features/agent/workspace.js', './welcome.js?v=2', '../drama/director-workspace.js?v=250', '../drama/director-actions.js?v=32'],
    ['features/assistant/presentation.js', '../agent/welcome.js?v=2'],
    ['features/agent/welcome.js', '../drama/canvas-icons.js?v=2'],
    ['features/drama/generation-status.js', './canvas-icons.js?v=2'],
    ['features/drama/director-workspace.js', './canvas-icons.js?v=2', './canvas-generation.js?v=49', './canvas-links.js?v=7', '../music/catalog.js?v=7'],
    ['features/drama/director-actions.js', '../music/catalog.js?v=7'],
    ['features/drama/canvas-generation.js', '../music/catalog.js?v=7'],
    ['app.js', './features/music/catalog.js?v=7', './features/generation/presentation.js?v=7', './state/account-state.js?v=3'],
    ['price-catalog.js', './components/model-logo.js?v=26'],
    ['marketing.js', './price-catalog.js?v=17'],
    ...['home','features','pricing','help'].map(page => [page+'.html','/marketing.js?v=51']),
  ];
  for (const [file, ...urls] of entries) {
    const source = await readFile(new URL('../public/'+file, import.meta.url), 'utf8');
    for (const url of urls) assert.ok(source.includes(url), file+' must reference '+url);
  }
});

test('music reference controls, pricing and canvas links use the same current modules', async () => {
  const entries = {
    'index.html':['/styles.css?v=465','/app.js?v=707'],
    'app.js':['./features/music/reference.js?v=4','./features/music/catalog.js?v=7','./features/agent/workspace.js?v=228','./drama-studio.js?v=361'],
    'features/music/reference.js':['./catalog.js?v=7'],
    'features/agent/workspace.js':['./model-preference-picker.js?v=49','../drama/director-workspace.js?v=250','../drama/director-actions.js?v=32'],
    'features/agent/model-preference-picker.js':['../drama/canvas-generation.js?v=49'],
    'drama-studio.js':['./features/drama/director-workspace.js?v=250'],
    'features/drama/director-workspace.js':['../music/reference.js?v=4','../music/catalog.js?v=7','./canvas-links.js?v=7','./canvas-ops.js?v=37','./storyboard-drafts.js?v=41','./canvas-generation-references.js?v=41','./director-actions.js?v=32','./canvas-generation.js?v=49'],
    'features/drama/canvas-generation.js':['../music/catalog.js?v=7'],
    'features/drama/canvas-generation-references.js':['./canvas-generation.js?v=49'],
    'features/drama/director-actions.js':['../music/catalog.js?v=7','./canvas-links.js?v=7'],
    'features/drama/canvas-ops.js':['./canvas-links.js?v=7'],
    'features/drama/storyboard-drafts.js':['./canvas-links.js?v=7','./canvas-generation-references.js?v=41'],
  };
  for (const [file,refs] of Object.entries(entries)) {
    const source = await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    for(const ref of refs) assert.ok(source.includes(ref),file+' missing '+ref);
  }
});

test('AI lyrics reaches quick creation and both director canvas entries', async () => {
  const entries = {
    'index.html':['/app.js?v=707','/styles.css?v=465'],
    'app.js':['./features/music/lyrics.js?v=2','./features/credits/presentation.js?v=12','./drama-studio.js?v=361','./features/agent/workspace.js?v=228'],
    'drama-studio.js':['./features/drama/director-workspace.js?v=250'],
    'features/agent/workspace.js':['../drama/director-workspace.js?v=250'],
    'features/drama/director-workspace.js':['../music/lyrics.js?v=2'],
  };
  for (const [file, links] of Object.entries(entries)) {
    const source = await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    for (const link of links) assert.ok(source.includes(link), file+' must load '+link);
  }
});

test('canvas audio players read metadata so their length shows before playback', async () => {
  const source = await readFile(new URL('../public/features/drama/director-workspace.js', import.meta.url), 'utf8');
  assert.equal(source.match(/if\(media\.tagName!=='IMG'\)media\.preload='metadata';/g)?.length, 2);
  assert.doesNotMatch(source, /if\(media\.tagName==='VIDEO'\)media\.preload='metadata'/);
  for (const [file, url] of [
    ['index.html', '/app.js?v=707'],
    ['app.js', './drama-studio.js?v=361'],
    ['app.js', './features/agent/workspace.js?v=228'],
    ['drama-studio.js', './features/drama/director-workspace.js?v=250'],
    ['features/agent/workspace.js', '../drama/director-workspace.js?v=250'],
  ]) {
    const text = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.ok(text.includes(url), `${file}: missing fresh ${url}`);
  }
});
