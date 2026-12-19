import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const line = name => app.split('\n').find(row => row.startsWith(`function ${name}(`));

function helpers(tasks) {
  const context = {
    esc: value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    taskForAsset: file => tasks[file.id] || null,
  };
  vm.runInNewContext(['musicCoverForAsset', 'musicCoverImage', 'audioFileMarkup', 'audioCoverMarkup'].map(line).filter(Boolean).join('\n'), context);
  return context;
}

test('generated music shows its cover in the file library, picker and preview', () => {
  const cover = 'https://cdn.example.com/song.jpeg';
  const h = helpers({ song:{ musicMode:'custom', musicCoverUrl:cover } });
  const song = { id:'song', kind:'audio' };
  assert.match(h.audioFileMarkup(song), /class="audio-file-mark has-cover"/);
  assert.match(h.audioFileMarkup(song), new RegExp(`<img data-album-cover src="${cover}"`));
  assert.match(h.audioCoverMarkup(song), new RegExp(`<img data-album-cover src="${cover}"`));
  assert.match(app, /file\.kind === 'audio' \? `<div class="asset-audio-preview">\$\{musicCoverImage\(musicCoverForAsset\(file\)\)\}<audio /);
  assert.match(css, /\.asset-audio-preview > img\[data-album-cover\]/);
});

test('imported audio and music without a cover keep the music mark', () => {
  const h = helpers({ plain:{ musicMode:'custom' } });
  for (const file of [{ id:'imported', kind:'audio' }, { id:'plain', kind:'audio' }]) {
    assert.equal(h.musicCoverForAsset(file), '');
    assert.equal(h.audioFileMarkup(file), '<span class="audio-file-mark">♫</span>');
  }
  assert.equal(h.musicCoverForAsset({ id:'image', kind:'image' }), '');
});

test('a cover arriving later refreshes the library card', () => {
  assert.match(line('fileRenderSignature'), /\|cover:\$\{musicCoverForAsset\(file\)\}/);
});
