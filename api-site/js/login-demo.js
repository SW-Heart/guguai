// Code window on the home page and the login screen: types out a call, then "runs" it and prints the
// task status until the result link arrives. Purely decorative (aria-hidden).

const BASE = 'https://api.guguai.xyz/v1';
const SCENES = [
  {
    file:'create_video.py',
    code:`from openai import OpenAI
import time

client = OpenAI(
    base_url="${BASE}",
    api_key="sk-gugu-...",
)
task = client.post("/videos", cast_to=dict, body={
    "model": "seedance-2.5",
    "prompt": "镜头缓慢推进，海浪拍打礁石",
})
while task["status"] != "completed":
    time.sleep(5)
    task = client.get(f"/videos/{task['id']}", cast_to=dict)
    print(task["status"], task["progress"])
print(task["url"])`,
    progress:[0, 18, 46, 79, 100],
    result:`${BASE}/videos/video_7f3a2c91/content?token=…`,
  },
  {
    file:'create_image.py',
    code:`from openai import OpenAI
import time

client = OpenAI(
    base_url="${BASE}",
    api_key="sk-gugu-...",
)
task = client.post("/images/generations", cast_to=dict, body={
    "model": "gpt-image-2",
    "prompt": "雨夜霓虹街头散步的橘猫",
})
while task["status"] != "completed":
    time.sleep(2)
    task = client.get(f"/images/{task['id']}", cast_to=dict)
    print(task["status"], task["progress"])
print(task["data"][0]["url"])`,
    progress:[0, 52, 100],
    result:`${BASE}/images/img_6f1c0a9e/content?index=0&token=…`,
  },
];

const TOKEN = /("[^"\n]*"|f"[^"\n]*"|\b(?:from|import|while|print)\b|\b\d+\b)/g;

function tokenize(code) {
  const segments = [];
  let last = 0;
  for (const match of code.matchAll(TOKEN)) {
    if (match.index > last) segments.push(['', code.slice(last, match.index)]);
    const text = match[0];
    segments.push([text.startsWith('"') || text.startsWith('f"') ? 'tok-str' : /^\d/.test(text) ? 'tok-num' : 'tok-key', text]);
    last = match.index + text.length;
  }
  if (last < code.length) segments.push(['', code.slice(last)]);
  return segments;
}

const escape = text => text.replace(/[&<>]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' })[char]);

function codeHtml(segments, count) {
  let html = '';
  let left = count;
  for (const [className, text] of segments) {
    if (left <= 0) break;
    const part = escape(text.slice(0, left));
    html += className ? `<span class="${className}">${part}</span>` : part;
    left -= text.length;
  }
  return html;
}

function outputHtml(scene, steps, done) {
  const lines = scene.progress.slice(0, steps).map(value => {
    const status = value >= 100 ? 'completed' : value === 0 ? 'queued' : 'in_progress';
    return `<span class="term-status is-${status}">${status}</span> ${value}`;
  });
  if (done) lines.push(`<span class="term-link">${escape(scene.result)}</span>`);
  return lines.join('\n');
}

const FRAME = `<div class="auth-code-bar"><i></i><i></i><i></i><span data-demo-file>create_video.py</span></div>
  <div class="auth-code-body">
    <pre data-demo-code></pre>
    <div class="auth-term" data-demo-term hidden><div class="auth-term-prompt"><b>$</b> python <em data-demo-run>create_video.py</em><span data-demo-state>运行中</span></div><pre data-demo-output></pre></div>
  </div>`;

let run = 0;

export function stopLoginDemo() {
  run++;
}

export function startLoginDemo(selector) {
  const host = document.querySelector(selector);
  if (!host) return;
  if (!host.childElementCount) host.innerHTML = FRAME;
  const id = ++run;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const code = host.querySelector('[data-demo-code]');
  const term = host.querySelector('[data-demo-term]');
  const output = host.querySelector('[data-demo-output]');
  const file = host.querySelector('[data-demo-file]');
  const scroller = host.querySelector('.auth-code-body');
  const alive = () => id === run && !host.closest('[hidden]');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms)).then(() => {
    if (!alive()) throw new Error('stopped');
    if (document.hidden) return new Promise(resolve => document.addEventListener('visibilitychange', resolve, { once:true })).then(() => { if (!alive()) throw new Error('stopped'); });
  });
  const follow = () => { scroller.scrollTop = scroller.scrollHeight; };

  const paint = (scene, typed, steps, done, cursor) => {
    const segments = tokenize(scene.code);
    file.textContent = scene.file;
    host.querySelector('[data-demo-run]').textContent = scene.file;
    host.querySelector('[data-demo-state]').textContent = done ? '已完成' : '运行中';
    code.innerHTML = codeHtml(segments, typed) + (cursor === 'code' ? '<i class="demo-caret"></i>' : '');
    term.hidden = steps < 0;
    output.innerHTML = steps < 0 ? '' : outputHtml(scene, steps, done) + (cursor === 'term' ? '<i class="demo-caret"></i>' : '');
    follow();
  };

  if (reduced) {
    const scene = SCENES[0];
    paint(scene, scene.code.length, scene.progress.length, true, '');
    return;
  }

  (async () => {
    for (let index = 0; ; index = (index + 1) % SCENES.length) {
      const scene = SCENES[index];
      host.classList.remove('is-fading');
      scroller.scrollTop = 0;
      paint(scene, 0, -1, false, 'code');
      await wait(500);
      for (let typed = 0; typed < scene.code.length;) {
        const char = scene.code[typed];
        // Indentation and runs of spaces appear at once, like an editor.
        let step = 1;
        while (char === ' ' && scene.code[typed + step] === ' ') step++;
        typed += step;
        paint(scene, typed, -1, false, 'code');
        await wait(char === '\n' ? 140 : 18 + Math.random() * 34);
      }
      await wait(600);
      paint(scene, scene.code.length, 0, false, 'term');
      await wait(700);
      for (let steps = 1; steps <= scene.progress.length; steps++) {
        paint(scene, scene.code.length, steps, false, 'term');
        await wait(steps === scene.progress.length ? 450 : 900);
      }
      paint(scene, scene.code.length, scene.progress.length, true, 'term');
      await wait(4200);
      host.classList.add('is-fading');
      await wait(450);
    }
  })().catch(() => {});
}
