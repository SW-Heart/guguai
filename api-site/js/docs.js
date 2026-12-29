// Code samples and sample responses, generated from the live model catalog.
import { isMidjourney, $, $$, escapeHtml, state } from './core.js?v=11';
import { icon } from './icons.js?v=2';

// ---------------------------------------------------------------- samples

function sampleModels() {
  const catalog = state.catalog || [];
  return {
    image:catalog.find(model => model.type === 'image')?.id || 'gpt-image-2',
    video:catalog.find(model => model.type === 'video'),
  };
}

export function samples(kind = 'all') {
  const { video } = sampleModels();
  const all = modelSamples(video || { id:'seedance-2.0', type:'video', modes:[] });
  return kind === 'all' ? all : all[kind];
}

// Each sample block remembers what it shows, so switching language updates all of them.
const sampleSources = new Map();

export function renderSampleTabs(name, source = sampleSources.get(name) || samples) {
  sampleSources.set(name, source);
  const tabs = $(`[data-sample-tabs="${name}"]`);
  const output = $(`[data-sample-output="${name}"]`);
  if (!tabs || !output) return;
  const labels = { python:'Python', node:'Node.js', curl:'cURL' };
  tabs.innerHTML = Object.entries(labels).map(([key, label]) => `<button type="button" role="tab" data-sample="${key}" aria-selected="${state.sample === key}">${label}</button>`).join('');
  output.innerHTML = highlightCode(source(state.sample));
}

export function refreshSampleTabs() {
  for (const name of sampleSources.keys()) renderSampleTabs(name);
}

// ---------------------------------------------------------------- model samples

const EXAMPLE = { image:'https://example.com/reference.png', last:'https://example.com/last-frame.png', mask:'https://example.com/mask.png', video:'https://example.com/reference.mp4', audio:'https://example.com/reference.mp3' };

/** Which calling scenarios a model supports, in the order they are shown. */
export function sampleScenarios(model) {
  if (model.type === 'music') return [
    { id:'simple', label:'描述生成' },
    { id:'custom', label:'自定义歌词' },
    { id:'instrumental', label:'纯音乐' },
    { id:'cover', label:'翻唱' },
    { id:'extend', label:'续写' },
  ];
  if (model.type === 'video') {
    const reference = model.modes?.find(mode => mode.mode === 'reference');
    const firstLast = model.modes?.find(mode => mode.mode === 'first_last');
    return [
      { id:'text', label:'文生视频' },
      ...(reference ? [{ id:'url', label:'参考素材（链接）' }, { id:'file', label:'参考图（本地文件）' }] : []),
      ...(firstLast ? [{ id:'first_last', label:'首尾帧' }] : []),
    ];
  }
  return [
    { id:'text', label:'文生图' },
    ...(model.limits?.reference_images ? [{ id:'url', label:'参考图（链接）' }, { id:'file', label:'参考图（本地文件）' }] : []),
    ...(model.edit ? [{ id:'edit', label:'改图' }] : []),
    ...(model.edit?.mask ? [{ id:'mask', label:'局部重画' }] : []),
    ...(isMidjourney(model) ? [{ id:'style', label:'风格参考' }] : []),
    ...(model.upscale ? [{ id:'upscale', label:'4K 超分' }] : []),
    ...(model.vary ? [{ id:'vary', label:'变体' }] : []),
    ...(model.pan ? [{ id:'pan', label:'平移' }] : []),
  ];
}

const SCENARIO_NOTES = {
  url:'参考素材填公网可直接访问的 https 链接，链接会原样交给模型读取，请保证任务完成前一直有效；也可以填 data URL（data:image/png;base64,...）。',
  file:'用 multipart/form-data 把本地文件和其他参数一起提交；多个文件重复同一个字段即可。上传的素材只用于本次生成。',
  style:'style_reference 只决定画面风格，可以填风格图、风格编号，或两者一起放进数组；style_weight 调整强度，默认 100。要保留图中的人物或物品，请改用 image。',
  edit:'edit 为 true 时保持 image 中的人物，按描述更换衣服、动作和场景。一次算一组生成，得到 4 张新图片，按改图价格计费。最多 2 张角色图；也可以改用 multipart/form-data 上传本地文件。',
  mask:'mask 标出要重画的区域：该区域设为透明，或用黑白图把它涂成白色，宽高比例与 image 一致。prompt 描述要画的内容。image 和 mask 都可以是链接、data URL 或用 multipart/form-data 上传的文件。',
  upscale:'image_id 填已完成的图片任务 ID，index 是其中第几张（从 0 开始）；只能选查询结果中 upscalable 为 true 的图片。每次超分一张，要超分多张就分别提交。',
  vary:'image_id 填已完成的图片任务 ID，index 是其中第几张（从 0 开始）；只能选查询结果中 variable 为 true 的图片。每次得到 4 张新图片。',
  pan:'direction 是补画面的方向：left、right、up、down。只能选查询结果中 variable 为 true 的图片。每次得到 4 张新图片。',
  first_last:'input_reference 按顺序传首帧和尾帧两张图片，也可以只传首帧；可以是链接、data URL 或上传的文件。',
  custom:'prompt 填歌词，用空行分隔段落，可以用 [主歌]、[副歌] 标记段落；style 描述曲风、乐器和情绪。',
  instrumental:'纯音乐不需要歌词，用 style 描述曲风、乐器和节奏。',
  cover:'audio_url 填原音频的 https 链接，prompt 填原歌词可以只换唱法，填新歌词就是改词；留空时不会唱出原歌词。style 可以换成新的曲风，vocal_gender 可以换人声；旋律沿用原曲。',
  extend:'continue_at 是从原音频第几秒接着写，prompt 只写接下来要唱的歌词；返回的是接好的完整歌曲。',
};

const pyValue = value => Array.isArray(value) ? `[${value.map(pyValue).join(', ')}]` : typeof value === 'boolean' ? (value ? 'True' : 'False') : typeof value === 'number' ? String(value) : `"${value}"`;
const jsValue = value => Array.isArray(value) ? `[${value.map(jsValue).join(', ')}]` : ['number', 'boolean'].includes(typeof value) ? String(value) : `'${value}'`;

const MUSIC_LYRICS = '[主歌]\n路灯把雨丝拉长\n我在街角等月亮\n\n[副歌]\n把今晚唱成一首歌';
const MUSIC_EXTEND_LYRICS = '[副歌]\n雨停在天亮以前\n我把歌唱到明天';
// AI lyrics is billed per request at this fixed price.
export const LYRICS_CREDITS = 1;

function musicFields(model, scenario) {
  return scenario === 'custom'
    ? [['model', model.id], ['mode', 'custom'], ['title', '雨夜街角'], ['prompt', MUSIC_LYRICS], ['style', '城市流行，钢琴，温暖'], ['vocal_gender', 'female'], ['n', 2]]
    : scenario === 'instrumental'
      ? [['model', model.id], ['mode', 'custom'], ['instrumental', true], ['style', '轻柔钢琴与弦乐，舒缓，适合阅读'], ['n', 2]]
      : scenario === 'cover'
        ? [['model', model.id], ['audio_url', EXAMPLE.audio], ['action', 'cover'], ['prompt', MUSIC_LYRICS], ['style', '原声吉他，民谣，温暖'], ['n', 2]]
        : scenario === 'extend'
          ? [['model', model.id], ['audio_url', EXAMPLE.audio], ['action', 'extend'], ['continue_at', 60], ['prompt', MUSIC_EXTEND_LYRICS], ['n', 2]]
          : [['model', model.id], ['prompt', '雨夜城市里的一首温柔流行歌，钢琴和弦乐'], ['n', 2]];
}

/** Ready-to-run music samples: create a task, then query it until the songs are ready. */
function musicSamples(model, scenario) {
  const base = state.baseUrl || `${location.origin}/v1`;
  const fields = musicFields(model, scenario);
  const py = value => typeof value === 'boolean' ? (value ? 'True' : 'False') : typeof value === 'number' ? String(value) : JSON.stringify(value);
  const js = value => typeof value === 'string' ? (value.includes('\n') ? `\`${value}\`` : `'${value}'`) : String(value);
  const python = `import time
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="sk-gugu-...")

# 1. 创建任务，返回任务 ID
task = client.post("/music", cast_to=dict, body={
${fields.map(([key, value]) => `    "${key}": ${py(value)},`).join('\n')}
})
task_id = task["id"]  # 例如 music_xxx

# 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 data[].url 就是歌曲链接
while task["status"] in ("queued", "in_progress"):
    time.sleep(10)
    task = client.get(f"/music/{task_id}", cast_to=dict)
    print(task["status"], task["progress"])

if task["status"] == "completed":
    for song in task["data"]:
        print(song["title"], song["url"])
else:
    print("生成失败:", task["error"]["message"])`;
  const node = `import OpenAI from 'openai';

const client = new OpenAI({ baseURL: '${base}', apiKey: process.env.GUGU_API_KEY });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 1. 创建任务，返回任务 ID
let task = await client.post('/music', {
  body: {
${fields.map(([key, value]) => `    ${key}: ${js(value)},`).join('\n')}
  },
});
const taskId = task.id; // 例如 music_xxx

// 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 data[].url 就是歌曲链接
while (['queued', 'in_progress'].includes(task.status)) {
  await sleep(10_000);
  task = await client.get(\`/music/\${taskId}\`);
  console.log(task.status, task.progress);
}

if (task.status === 'completed') task.data.forEach(song => console.log(song.title, song.url));
else console.log('生成失败:', task.error.message);`;
  const body = JSON.stringify(Object.fromEntries(fields), null, 2).split('\n').map((line, index) => index ? `  ${line}` : line).join('\n');
  const curl = `# 1. 创建任务，返回 JSON 中的 id 就是任务 ID（例如 music_xxx）
curl ${base}/music \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json; charset=utf-8" \\
  -d '${body}'

# 2. 用任务 ID 查询：未完成时返回 status 和 progress，
#    status 为 completed 时 data[].url 就是歌曲链接，可直接下载
curl ${base}/music/music_xxx -H "Authorization: Bearer $GUGU_API_KEY"`;
  return { python, node, curl };
}

function sampleMode(model, scenario) {
  const id = scenario === 'text' ? 'text' : scenario === 'first_last' ? 'first_last' : 'reference';
  return model.modes?.find(item => item.mode === id) || model.modes?.find(item => item.mode === 'text') || model.modes?.[0];
}

function mediaFields(model, scenario) {
  if (['upscale', 'vary', 'pan'].includes(scenario)) return [['image_id', 'img_xxx'], ['index', 0], ...(scenario === 'pan' ? [['direction', 'down']] : [])];
  const video = model.type === 'video';
  const mode = sampleMode(model, scenario);
  const size = video
    ? mode?.sizes?.find(item => item.resolution === '720p')?.size || mode?.sizes?.[0]?.size || '1280x720'
    : model.parameters?.find(param => param.name === 'size')?.default;
  const seconds = String(mode?.default_seconds || mode?.seconds?.[0] || 5);
  const withReference = !['text', 'style'].includes(scenario);
  const prompt = video
    ? (scenario === 'first_last' ? '从首帧自然过渡到尾帧，镜头平稳推进' : withReference ? '参考图中的人物在海边奔跑，镜头缓慢跟随' : '镜头缓慢推进，海浪拍打礁石')
    : scenario === 'edit' ? '图中的女孩穿着黄色雨衣，在雨中的街头奔跑'
    : scenario === 'mask' ? '红色长裙'
    : (withReference ? '保持构图不变，改成水彩画风格' : '一只在雨夜霓虹街头散步的橘猫');
  const fields = video
    ? [['model', model.id], ['prompt', prompt], ['seconds', seconds], ['size', size]]
    : [['model', model.id], ['prompt', prompt], ['n', Number(model.parameters?.find(param => param.name === 'n')?.default ?? 1)], ...(size && scenario !== 'mask' ? [['size', size]] : [])];
  if (scenario === 'url') {
    fields.push([video ? 'input_reference' : 'image', [EXAMPLE.image]]);
    if (video && mode?.references?.video > 0) fields.push(['reference_videos', [EXAMPLE.video]]);
    if (video && mode?.references?.audio > 0) fields.push(['reference_audios', [EXAMPLE.audio]]);
  }
  if (scenario === 'edit') fields.push(['image', [EXAMPLE.image]], ['edit', true]);
  if (scenario === 'mask') fields.push(['image', EXAMPLE.image], ['mask', EXAMPLE.mask]);
  if (scenario === 'style') fields.push(['style_reference', [EXAMPLE.image, '2213253170']], ['style_weight', 200]);
  if (scenario === 'first_last') fields.push(['mode', 'first_last'], ['input_reference', [EXAMPLE.image, EXAMPLE.last]]);
  return fields;
}

/** The request body a sample sends, so the response example always matches it. */
export function sampleRequest(model, scenario = 'text') {
  return Object.fromEntries(model.type === 'music' ? musicFields(model, scenario) : mediaFields(model, scenario));
}

const EXAMPLE_TASK_ID = 'xxx';
const EXAMPLE_CREATED = 1767225600;

function sampleCredits(model, quality, units) {
  const rows = model.pricing || [];
  const row = rows.find(item => String(item.quality).toLowerCase() === String(quality).toLowerCase()) || rows[0];
  return row ? Number((row.credits * (row.unit === 'second' ? units.seconds : units.count)).toFixed(4)) : 0;
}

/** The task object returned for a sample request, right after creation (queued) or once finished (completed). */
export function sampleResponse(model, scenario = 'text', status = 'completed') {
  const request = sampleRequest(model, scenario);
  const base = state.baseUrl || `${location.origin}/v1`;
  const done = status === 'completed';
  const completedAt = done ? EXAMPLE_CREATED + (model.type === 'image' ? 40 : 150) : null;
  const [prefix, path] = { image:['img', 'images'], video:['video', 'videos'], music:['music', 'music'] }[model.type];
  const id = `${prefix}_${EXAMPLE_TASK_ID}`;
  if (scenario === 'upscale') {
    const finished = done ? EXAMPLE_CREATED + 110 : null;
    return {
      id:'img_yyy', object:'image', model:'midjourney-4k', status, progress:done ? 100 : 0,
      created_at:EXAMPLE_CREATED, completed_at:finished, expires_at:done ? finished + 24 * 3600 : null,
      n:1, size:model.parameters?.find(param => param.name === 'size')?.default || '1:1', resolution:'4k', source:{ image_id:request.image_id, index:request.index },
      credits:model.upscale.credits, data:done ? [{ index:0, url:`${base}/images/img_yyy/content?index=0&token=...` }] : [], error:null,
    };
  }
  if (scenario === 'vary' || scenario === 'pan') {
    const finished = done ? EXAMPLE_CREATED + 80 : null;
    // A 1:1 picture extended downwards becomes 2:3.
    return {
      id:'img_yyy', object:'image', model:model.id, status, progress:done ? 100 : 0,
      created_at:EXAMPLE_CREATED, completed_at:finished, expires_at:done ? finished + 24 * 3600 : null,
      n:4, size:scenario === 'pan' ? '2:3' : '1:1', resolution:'1k', action:scenario, ...(request.direction ? { direction:request.direction } : {}), source:{ image_id:request.image_id, index:request.index },
      credits:sampleCredits(model, '1k', { count:1 }),
      data:done ? Array.from({ length:4 }, (_, index) => ({ index, url:`${base}/images/img_yyy/content?index=${index}&token=...`, upscalable:Boolean(model.upscale), variable:true })) : [], error:null,
    };
  }
  const head = {
    id, object:model.type, model:model.id, status, progress:done ? 100 : 0,
    created_at:EXAMPLE_CREATED, completed_at:completedAt, expires_at:done ? completedAt + 24 * 3600 : null,
  };
  const link = index => `${base}/${path}/${id}/content?${index === null ? '' : `index=${index}&`}token=...`;
  const items = extra => done ? Array.from({ length:request.n }, (_, index) => ({ index, url:link(index), ...extra?.(index) })) : [];
  if (model.type === 'video') {
    const mode = sampleMode(model, scenario);
    const size = mode?.sizes?.find(item => item.size === request.size);
    return {
      ...head, seconds:request.seconds, size:request.size, aspect_ratio:size?.aspect_ratio || '16:9', resolution:size?.resolution || '720p', mode:mode?.mode || 'text',
      credits:sampleCredits(model, size?.resolution, { seconds:Number(request.seconds), count:1 }), url:done ? link(null) : null, error:null,
    };
  }
  if (model.type === 'music') return {
    ...head, n:request.n, mode:request.mode || (request.audio_url ? 'custom' : 'simple'), instrumental:Boolean(request.instrumental),
    ...(request.action ? { action:request.action } : {}), ...(request.continue_at !== undefined ? { continue_at:request.continue_at } : {}),
    credits:sampleCredits(model, '', { count:request.n }),
    data:items(index => ({ title:request.title || '雨夜街角', duration:index % 2 ? 176.9 : 182.4, cover_url:'https://...' })), error:null,
  };
  const defaultOf = name => model.parameters?.find(param => param.name === name)?.default;
  // An edit asked of V9 is made by V8.2, which has no quality setting.
  const editing = request.edit || request.mask;
  const quality = editing && model.edit.model !== model.id ? undefined : defaultOf('quality');
  const resolution = defaultOf('resolution');
  return {
    ...head, n:request.n, size:request.size || '3:4', ...(quality ? { quality } : {}), ...(resolution ? { resolution } : {}),
    ...(done && request.style_reference ? { style_reference_applied:true } : {}),
    ...(request.edit ? { edit:true } : {}), ...(request.mask ? { mask:true } : {}),
    credits:editing ? model.edit.pricing[0].credits * request.n / 4 : sampleCredits(model, resolution || quality, { count:isMidjourney(model) ? request.n / 4 : request.n }), data:items(isMidjourney(model) ? () => ({ upscalable:Boolean(model.upscale) && !editing, variable:Boolean(model.vary) && !editing }) : undefined), error:null,
  };
}

/** Pretty JSON with each result item kept on one line. */
export function responseText(value) {
  const { data } = value;
  if (!data?.length) return JSON.stringify(value, null, 2);
  const lines = data.map(item => `    { ${Object.entries(item).map(([key, entry]) => `"${key}": ${JSON.stringify(entry)}`).join(', ')} }`).join(',\n');
  return JSON.stringify({ ...value, data:'@data' }, null, 2).replace('"@data"', () => `[\n${lines}\n  ]`);
}

function responseNote(model, scenario) {
  const created = `创建成功时先返回同样结构的任务：status 为 queued，${model.type === 'video' ? 'url 为 null' : 'data 为空数组'}；完成后再查询，返回如上。`;
  if (scenario === 'upscale') return `${created}结果是一张新的图片，原图保留；source 是被超分的那张图片。`;
  if (scenario === 'vary' || scenario === 'pan') return `${created}结果是 4 张新的图片，原图保留；source 是所选的那张图片。`;
  if (isMidjourney(model)) return `${created}四张图是四个独立的图片链接，不是一张四宫格拼图。n 为 8 时返回 index 0–7，按 2 组计费；其中一组失败时只返回另一组的 4 张，失败的一组退回积分。草稿模式（draft 为 true）每组返回 24 张，index 从 0 到 23。`;
  if (model.type === 'image') return `${created}n 大于 1 时，data 中每张图片一项。`;
  if (scenario === 'url' && model.id.startsWith('happywan')) return `${created}参考视频的时长也会计费，实际 credits 会高于示例。`;
  return created;
}

/**
 * Ready-to-run samples for one model and scenario: create a task (optionally
 * with reference media), then query it with the task ID until it finishes;
 * the finished task carries the result links.
 */
export function modelSamples(model, scenario = 'text') {
  if (model.type === 'music') return musicSamples(model, scenario);
  const base = state.baseUrl || `${location.origin}/v1`;
  const video = model.type === 'video';
  const withReference = !['text', 'style'].includes(scenario);
  const followUp = { upscale:'提交 4K 超分', vary:'提交变体', pan:'提交平移' }[scenario];
  const path = video ? '/videos' : followUp ? `/images/${scenario}` : withReference ? '/images/edits' : '/images/generations';
  const queryPath = video ? '/videos' : '/images';
  const idExample = video ? 'video_xxx' : followUp ? 'img_yyy' : 'img_xxx';
  const interval = video || followUp ? 10 : 5;
  const fields = mediaFields(model, scenario);
  const imageField = video ? 'input_reference' : 'image';
  const resultText = video ? 'url 就是视频链接' : 'data[].url 就是图片链接';
  const resultPy = video ? 'print("视频链接:", task["url"])' : 'print("图片链接:", [item["url"] for item in task["data"]])';
  const resultJs = video ? "console.log('视频链接:', task.url);" : "console.log('图片链接:', task.data.map(item => item.url));";
  const upload = scenario === 'file';
  const step1 = upload ? '1. 创建任务：用 multipart/form-data 上传本地图片，返回任务 ID' : followUp ? `1. 选一张已生成的图片${followUp}，返回新的任务 ID` : '1. 创建任务，返回任务 ID';

  const pyCreate = upload
    ? `with open("reference.png", "rb") as image:
    task = httpx.post(
        "${base}${path}",
        headers={"Authorization": "Bearer sk-gugu-..."},
        data={${fields.map(([key, value]) => `"${key}": "${value}"`).join(', ')}},
        files=[("${imageField}", ("reference.png", image, "image/png"))],
        timeout=120,
    ).json()`
    : `task = client.post("${path}", cast_to=dict, body={
${fields.map(([key, value]) => `    "${key}": ${pyValue(value)},`).join('\n')}
})`;
  const python = `import time
${upload ? 'import httpx\n' : ''}from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="sk-gugu-...")

# ${step1}
${pyCreate}
task_id = task["id"]  # 例如 ${idExample}

# 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 ${resultText}
while task["status"] in ("queued", "in_progress"):
    time.sleep(${interval})
    task = client.get(f"${queryPath}/{task_id}", cast_to=dict)
    print(task["status"], task["progress"])

if task["status"] == "completed":
    ${resultPy}
else:
    print("生成失败:", task["error"]["message"])`;

  const nodeCreate = upload
    ? `const form = new FormData();
${fields.map(([key, value]) => `form.append('${key}', '${value}');`).join('\n')}
form.append('${imageField}', new Blob([await fs.readFile('reference.png')], { type: 'image/png' }), 'reference.png');
let task = await fetch('${base}${path}', {
  method: 'POST',
  headers: { Authorization: \`Bearer \${process.env.GUGU_API_KEY}\` },
  body: form,
}).then(response => response.json());`
    : `let task = await client.post('${path}', {
  body: {
${fields.map(([key, value]) => `    ${key}: ${jsValue(value)},`).join('\n')}
  },
});`;
  const node = `${upload ? "import fs from 'node:fs/promises';\n" : ''}import OpenAI from 'openai';

const client = new OpenAI({ baseURL: '${base}', apiKey: process.env.GUGU_API_KEY });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ${step1}
${nodeCreate}
const taskId = task.id; // 例如 ${idExample}

// 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 ${resultText}
while (['queued', 'in_progress'].includes(task.status)) {
  await sleep(${interval}_000);
  task = await client.get(\`${queryPath}/\${taskId}\`);
  console.log(task.status, task.progress);
}

if (task.status === 'completed') ${resultJs}
else console.log('生成失败:', task.error.message);`;

  const curlCreate = upload
    ? `curl ${base}${path} \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
${fields.map(([key, value]) => `  -F "${key}=${value}" \\`).join('\n')}
  -F "${imageField}=@reference.png"`
    : `curl ${base}${path} \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json; charset=utf-8" \\
  -d '{
${fields.map(([key, value]) => `    "${key}": ${JSON.stringify(value).replace(/","/g, '", "')}`).join(',\n')}
  }'`;
  const curl = `# ${step1.replace('返回任务 ID', '返回 JSON 中的 id 就是任务 ID').replace('返回新的任务 ID', '返回 JSON 中的 id 就是新的任务 ID')}（例如 ${idExample}）
${curlCreate}

# 2. 用任务 ID 查询：未完成时返回 status 和 progress，
#    status 为 completed 时 ${resultText}，可直接下载
curl ${base}${queryPath}/${idExample} -H "Authorization: Bearer $GUGU_API_KEY"`;
  return { python, node, curl };
}

// A sample block with scenario tabs (text / reference link / local file / ...)
// on top of the language tabs. Used in the model dialog and the API reference.
const widgets = new Map();

export function sampleWidgetHtml(name, model, { response = false } = {}) {
  const scenarios = sampleScenarios(model);
  // The first example is written in, so it reads without scripts; mounting adds the switches.
  const first = scenarios[0]?.id || 'text';
  return `<div class="sample-widget">
    ${scenarios.length > 1 ? `<div class="segmented scenario-tabs" role="tablist" aria-label="调用场景" data-scenario-tabs="${escapeHtml(name)}">${scenarios.map((item, index) => `<button type="button" role="tab" data-scenario="${item.id}" aria-selected="${index === 0}">${escapeHtml(item.label)}</button>`).join('')}</div>` : ''}
    <div class="code-card">
      <div class="code-card-head">
        <div class="segmented dark" role="tablist" aria-label="示例语言" data-sample-tabs="${escapeHtml(name)}"></div>
        <div class="code-card-actions"><button class="code-key-button" type="button" data-action="create-key">${icon('key')}创建密钥</button><button class="icon-button on-dark" type="button" data-copy-sample aria-label="复制示例代码">${icon('copy')}</button></div>
      </div>
      <pre class="code-block" data-sample-output="${escapeHtml(name)}">${highlightCode(modelSamples(model, first).python)}</pre>
    </div>
    <p class="sample-note" data-sample-note="${escapeHtml(name)}" hidden></p>
    ${response ? `<h4>返回示例</h4>
    <pre class="code-block" data-sample-response="${escapeHtml(name)}">${highlightCode(responseText(sampleResponse(model, first)))}</pre>
    <p class="sample-note" data-response-note="${escapeHtml(name)}"></p>` : ''}
  </div>`;
}

export function setSampleScenario(name, scenario) {
  const widget = widgets.get(name);
  if (!widget) return;
  widget.scenario = scenario;
  $$(`[data-scenario-tabs="${name}"] [data-scenario]`).forEach(button => button.setAttribute('aria-selected', String(button.dataset.scenario === scenario)));
  const note = $(`[data-sample-note="${name}"]`);
  if (note) { note.textContent = SCENARIO_NOTES[scenario] || ''; note.hidden = !SCENARIO_NOTES[scenario]; }
  const response = $(`[data-sample-response="${name}"]`);
  if (response) {
    response.innerHTML = highlightCode(responseText(sampleResponse(widget.model, scenario)));
    $(`[data-response-note="${name}"]`).textContent = responseNote(widget.model, scenario);
  }
  const samplesFor = modelSamples(widget.model, scenario);
  renderSampleTabs(name, language => samplesFor[language]);
}

export function mountSampleWidget(name, model) {
  const first = sampleScenarios(model)[0]?.id || 'text';
  widgets.set(name, { model, scenario:first });
  setSampleScenario(name, first);
}

// ---------------------------------------------------------------- code blocks

const CODE_TOKENS = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|((?:^|(?<=\s))(?:#|\/\/).*$)|\b(import|from|while|if|else|for|in|print|const|let|await|new|return|async|function|throw|curl|true|false|null|True|False|None|not|with|open|as)\b|\b(\d+(?:\.\d+)?)\b/gm;

/** Colors strings, comments, keywords and numbers; every piece of text is escaped. */
export function highlightCode(text) {
  let html = '', last = 0;
  for (const match of String(text).matchAll(CODE_TOKENS)) {
    const kind = match[1] ? 'string' : match[2] ? 'comment' : match[3] ? 'keyword' : 'number';
    html += `${escapeHtml(text.slice(last, match.index))}<span class="tok-${kind}">${escapeHtml(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(last));
}

export function codeBlock(text) {
  return `<div class="code-plain"><pre class="code-block">${highlightCode(text)}</pre><button class="icon-button on-dark" type="button" data-copy-code aria-label="复制代码">${icon('copy')}</button></div>`;
}
