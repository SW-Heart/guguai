// API reference and code samples, generated from the live model catalog.
import { $, escapeHtml, loadCatalog, modelSpecHtml, state } from './core.js?v=3';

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
  output.textContent = source(state.sample);
}

export function refreshSampleTabs() {
  for (const name of sampleSources.keys()) renderSampleTabs(name);
}

/**
 * Ready-to-run samples for one model: create a task, then query it with the
 * task ID until it finishes; the finished task carries the result links.
 */
export function modelSamples(model) {
  const base = state.baseUrl || `${location.origin}/v1`;
  const video = model.type === 'video';
  const mode = model.modes?.find(item => item.mode === 'text') || model.modes?.[0];
  const size = video
    ? mode?.sizes?.find(item => item.resolution === '720p')?.size || mode?.sizes?.[0]?.size || '1280x720'
    : model.parameters?.find(param => param.name === 'size')?.default;
  const seconds = String(mode?.default_seconds || mode?.seconds?.[0] || 5);
  const prompt = video ? '镜头缓慢推进，海浪拍打礁石' : '一只在雨夜霓虹街头散步的橘猫';
  const path = video ? '/videos' : '/images/generations';
  const queryPath = video ? '/videos' : '/images';
  const idExample = video ? 'video_xxx' : 'img_xxx';
  const interval = video ? 10 : 5;
  const fields = video
    ? [['model', model.id], ['prompt', prompt], ['seconds', seconds], ['size', size]]
    : [['model', model.id], ['prompt', prompt], ['n', 1], ...(size ? [['size', size]] : [])];
  const json = (quote, keyQuote = quote) => fields.map(([key, value]) => `${keyQuote}${key}${keyQuote}: ${typeof value === 'number' ? value : `${quote}${value}${quote}`}`);
  const resultPy = video ? 'print("视频链接:", task["url"])' : 'print("图片链接:", [item["url"] for item in task["data"]])';
  const resultJs = video ? "console.log('视频链接:', task.url);" : "console.log('图片链接:', task.data.map(item => item.url));";
  const resultText = video ? 'url 就是视频链接' : 'data[].url 就是图片链接';
  return {
    python:`import time
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="sk-gugu-...")

# 1. 创建任务，返回任务 ID
task = client.post("${path}", cast_to=dict, body={
    ${json('"').join(',\n    ')},
})
task_id = task["id"]  # 例如 ${idExample}

# 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 ${resultText}
while task["status"] in ("queued", "in_progress"):
    time.sleep(${interval})
    task = client.get(f"${queryPath}/{task_id}", cast_to=dict)
    print(task["status"], task["progress"])

if task["status"] == "completed":
    ${resultPy}
else:
    print("生成失败:", task["error"]["message"])`,
    node:`import OpenAI from 'openai';

const client = new OpenAI({ baseURL: '${base}', apiKey: process.env.GUGU_API_KEY });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 1. 创建任务，返回任务 ID
let task = await client.post('${path}', {
  body: { ${json("'", '').join(', ')} },
});
const taskId = task.id; // 例如 ${idExample}

// 2. 用任务 ID 查询：未完成时返回状态和进度，完成后 ${resultText}
while (['queued', 'in_progress'].includes(task.status)) {
  await sleep(${interval}_000);
  task = await client.get(\`${queryPath}/\${taskId}\`);
  console.log(task.status, task.progress);
}

if (task.status === 'completed') ${resultJs}
else console.log('生成失败:', task.error.message);`,
    curl:`# 1. 创建任务，返回 JSON 中的 id 就是任务 ID（例如 ${idExample}）
curl ${base}${path} \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{${json('"').join(', ')}}'

# 2. 用任务 ID 查询：未完成时返回 status 和 progress，
#    status 为 completed 时 ${resultText}，可直接下载
curl ${base}${queryPath}/${idExample} -H "Authorization: Bearer $GUGU_API_KEY"`,
  };
}

// ---------------------------------------------------------------- docs

function codeBlock(text) { return `<pre class="code-block">${escapeHtml(text)}</pre>`; }

export async function renderDocs() {
  const body = $('#docsBody');
  const toc = $('#docsToc');
  let catalog;
  try { catalog = await loadCatalog(); }
  catch (error) { body.innerHTML = `<h1 id="docs-title">接口文档</h1><p class="empty-state">文档读取失败：${escapeHtml(error.message)}</p>`; return; }
  const base = state.baseUrl;
  const image = catalog.find(model => model.type === 'image');
  const video = catalog.find(model => model.type === 'video');
  const videoMode = video?.modes?.find(mode => mode.mode === 'text') || video?.modes?.[0];
  const videoSize = videoMode?.sizes?.find(item => item.resolution === '720p')?.size || videoMode?.sizes?.[0]?.size || '1280x720';
  const videoSeconds = String(videoMode?.default_seconds || videoMode?.seconds?.[0] || 5);
  const sections = [
    ['auth', '认证与接口地址'], ['endpoints', '接口一览'], ['images', '图片生成'], ['videos', '视频生成'],
    ['tasks', '任务状态'], ['download', '下载结果'], ['errors', '错误处理'], ['billing', '计费'], ['limits', '频率限制与重试'], ['models', '模型参数'],
  ];
  toc.innerHTML = `<b>目录</b>${sections.map(([id, title]) => `<a href="#${id}">${title}</a>`).join('')}<div class="toc-models">${catalog.map(model => `<a href="#doc-${escapeHtml(model.id)}">${escapeHtml(model.name)}</a>`).join('')}</div>`;
  body.innerHTML = `
    <h1 id="docs-title">接口文档</h1>
    <p>接口路径与参数格式兼容 OpenAI，可以直接使用 OpenAI 官方 SDK，或任何支持自定义接口地址的工具。图片和视频都是异步任务：先创建任务，再查询结果。</p>

    <h2 id="auth">认证与接口地址</h2>
    <p>接口地址：</p>${codeBlock(base)}
    <p>在 <a href="/keys" data-route="/keys">API 密钥</a> 页面创建密钥，并在每个请求的请求头中携带：</p>${codeBlock('Authorization: Bearer sk-gugu-...')}
    <p>密钥等同于账号的支付凭证，请只在服务端使用，不要写进网页、App 安装包或公开仓库。</p>

    <h2 id="endpoints">接口一览</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">方法与路径</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>GET /v1/models</code></td><td>列出当前可调用的模型</td></tr>
      <tr><td><code>GET /v1/models/{model}</code></td><td>查看单个模型的参数、生成方式和价格</td></tr>
      <tr><td><code>POST /v1/images/generations</code></td><td>创建图片任务</td></tr>
      <tr><td><code>POST /v1/images/edits</code></td><td>使用参考图创建图片任务</td></tr>
      <tr><td><code>GET /v1/images/{id}</code></td><td>查询图片任务</td></tr>
      <tr><td><code>GET /v1/images/{id}/content?index=0</code></td><td>下载第 index 张图片</td></tr>
      <tr><td><code>GET /v1/images</code></td><td>列出图片任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/images/{id}</code></td><td>删除已结束的图片任务及其结果</td></tr>
      <tr><td><code>POST /v1/videos</code></td><td>创建视频任务</td></tr>
      <tr><td><code>GET /v1/videos/{id}</code></td><td>查询视频任务</td></tr>
      <tr><td><code>GET /v1/videos/{id}/content</code></td><td>下载视频文件</td></tr>
      <tr><td><code>GET /v1/videos</code></td><td>列出视频任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/videos/{id}</code></td><td>删除已结束的视频任务及其结果</td></tr>
    </tbody></table></div>

    <h2 id="images">图片生成</h2>
    <p>请求体为 JSON。<code>/v1/images/edits</code> 同时支持 multipart/form-data 上传文件，字段名为 <code>image</code> 或 <code>image[]</code>；JSON 请求中 <code>image</code> 可以是图片的 https 链接、data URL 或它们组成的数组。</p>
    ${codeBlock(`curl ${base}/images/generations \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${image?.id || 'gpt-image-2'}",
    "prompt": "一只在雨夜霓虹街头散步的橘猫",
    "n": 1
  }'`)}
    <p>创建成功会立即返回任务，此时还没有图片：</p>
    ${codeBlock(`{
  "id": "img_6f1c0a9e2b7d4c3a8e5f1b2c3d4e5f60",
  "object": "image",
  "model": "${image?.id || 'gpt-image-2'}",
  "status": "queued",
  "progress": 0,
  "created_at": 1767225600,
  "completed_at": null,
  "expires_at": null,
  "n": 1,
  "size": "1024x1024",
  "credits": 1,
  "data": [],
  "error": null
}`)}
    <p>生成完成后查询任务，<code>data</code> 中给出每张图片的链接，打开即可下载，无需携带密钥：</p>
    ${codeBlock(`{
  "id": "img_6f1c0a9e2b7d4c3a8e5f1b2c3d4e5f60",
  "object": "image",
  "status": "completed",
  "progress": 100,
  "data": [
    { "index": 0, "url": "${base}/images/img_6f1c0a9e2b7d4c3a8e5f1b2c3d4e5f60/content?index=0&token=..." }
  ],
  "error": null
}`)}

    <h2 id="videos">视频生成</h2>
    <p>与 OpenAI Videos 接口一致。<code>size</code> 决定画幅和清晰度，也可以分别传 <code>aspect_ratio</code> 和 <code>resolution</code>；可选值见下方各模型参数。</p>
    ${codeBlock(`curl ${base}/videos \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${video?.id || 'seedance-2.0'}",
    "prompt": "镜头缓慢推进，海浪拍打礁石",
    "seconds": "${videoSeconds}",
    "size": "${videoSize}"
  }'`)}
    ${codeBlock(`{
  "id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
  "object": "video",
  "model": "${video?.id || 'seedance-2.0'}",
  "status": "in_progress",
  "progress": 35,
  "created_at": 1767225600,
  "completed_at": null,
  "expires_at": null,
  "seconds": "${videoSeconds}",
  "size": "${videoSize}",
  "aspect_ratio": "${videoMode?.sizes?.find(item => item.size === videoSize)?.aspect_ratio || '16:9'}",
  "resolution": "${videoMode?.sizes?.find(item => item.size === videoSize)?.resolution || '720p'}",
  "mode": "text",
  "credits": 15,
  "url": null,
  "error": null
}`)}
    <p>生成完成后查询任务，<code>url</code> 就是视频链接，打开即可下载，无需携带密钥：</p>
    ${codeBlock(`{
  "id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
  "object": "video",
  "status": "completed",
  "progress": 100,
  "url": "${base}/videos/video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d/content?token=...",
  "error": null
}`)}
    <p>参考素材：</p>
    <ul>
      <li><code>input_reference</code>：参考图片，可以是上传的文件、https 链接、data URL，或它们组成的数组。首尾帧模式（<code>mode: "first_last"</code>）下按顺序作为首帧和尾帧。</li>
      <li><code>reference_videos</code>、<code>reference_audios</code>：参考视频和音频的链接数组，仅部分模型支持。</li>
      <li>有参考素材时默认使用 <code>reference</code> 方式生成；没有时为 <code>text</code>。</li>
      <li>图片不超过 20 MB，视频和音频不超过 25 MB；单次请求体不超过 50 MB，较大的素材请使用链接。</li>
    </ul>

    <h2 id="tasks">任务状态</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">status</th><th scope="col">含义</th></tr></thead><tbody>
      <tr><td><code>queued</code></td><td>已提交，等待开始</td></tr>
      <tr><td><code>in_progress</code></td><td>生成中，<code>progress</code> 为大致进度（0–100）</td></tr>
      <tr><td><code>completed</code></td><td>已完成，视频的 <code>url</code>、图片的 <code>data[].url</code> 为结果链接</td></tr>
      <tr><td><code>failed</code></td><td>生成失败，<code>error</code> 中有原因，本次扣除的积分会自动退回</td></tr>
    </tbody></table></div>
    <p>建议图片每 5 秒、视频每 10 秒查询一次。多张图片中只有部分失败时，任务仍为 <code>completed</code>，失败的部分不计费，<code>error</code> 中会说明。</p>

    <h2 id="download">下载结果</h2>
    <p>任务完成后，查询结果中的链接可以直接打开或下载，不需要携带密钥。链接 24 小时内有效，过期后重新查询任务即可获得新链接。</p>
    ${codeBlock(`curl -L "<查询结果中的 url>" -o output.mp4`)}
    <p>链接可能会跳转到文件存储地址，请让客户端跟随跳转（curl 使用 <code>-L</code>）。生成结果保存 6 天，<code>expires_at</code> 为到期时间，请及时下载保存。</p>
    <p>使用 OpenAI SDK 时，也可以携带密钥调用 <code>GET /v1/videos/{id}/content</code> 或 <code>GET /v1/images/{id}/content?index=0</code> 下载，例如 Python 的 <code>client.videos.download_content(id)</code>。</p>

    <h2 id="errors">错误处理</h2>
    <p>出错时返回对应的 HTTP 状态码，响应体格式与 OpenAI 相同：</p>
    ${codeBlock(`{
  "error": {
    "message": "积分不足，本次需要 15 积分，当前可用 3 积分",
    "type": "insufficient_quota",
    "param": null,
    "code": "insufficient_quota"
  }
}`)}
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">状态码</th><th scope="col">code</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td>400</td><td><code>invalid_parameter</code> · <code>invalid_reference</code></td><td>参数不正确或参考素材无法读取，<code>param</code> 指出具体参数</td></tr>
      <tr><td>401</td><td><code>missing_api_key</code> · <code>invalid_api_key</code> · <code>api_key_disabled</code> · <code>api_key_expired</code></td><td>密钥缺失、无效、已停用或已过期</td></tr>
      <tr><td>403</td><td><code>account_disabled</code></td><td>账号已停用</td></tr>
      <tr><td>404</td><td><code>model_not_found</code> · <code>not_found</code></td><td>模型或任务不存在</td></tr>
      <tr><td>409</td><td><code>task_in_progress</code> · <code>task_not_completed</code> · <code>idempotency_key_reused</code></td><td>任务状态不允许当前操作，或幂等键被用于不同请求</td></tr>
      <tr><td>410</td><td><code>content_expired</code></td><td>结果已超过保存期限</td></tr>
      <tr><td>429</td><td><code>insufficient_quota</code></td><td>积分不足，请 <a href="/billing" data-route="/billing">充值</a></td></tr>
      <tr><td>429</td><td><code>key_quota_exceeded</code></td><td>已达到该密钥的额度上限</td></tr>
      <tr><td>429</td><td><code>rate_limit_exceeded</code></td><td>请求过于频繁，按响应头 <code>Retry-After</code> 等待后重试</td></tr>
      <tr><td>503</td><td><code>model_unavailable</code></td><td>模型暂时不可用，请稍后重试或换用其他模型</td></tr>
      <tr><td>500</td><td><code>server_error</code></td><td>服务暂时异常，请稍后重试</td></tr>
    </tbody></table></div>
    <p>每个响应都带有 <code>X-Request-Id</code> 响应头，联系客服时提供它可以更快定位问题。</p>

    <h2 id="billing">计费</h2>
    <ul>
      <li>价格与 GuGu AI 官网、客户端一致，1 积分 = ¥0.1。各模型价格见 <a href="#models">模型参数</a>，也可以在 <a href="/models" data-route="/models">模型</a> 页面查看。</li>
      <li>创建任务时按所选参数扣除积分，任务对象的 <code>credits</code> 为本次实际扣除的积分；生成失败会自动退回。</li>
      <li>查询任务、下载结果和查看模型不收费。</li>
    </ul>

    <h2 id="limits">频率限制与重试</h2>
    <ul>
      <li>每个密钥每分钟最多 300 次请求，其中创建任务最多 60 次。</li>
      <li>创建任务时可以带上请求头 <code>Idempotency-Key</code>（1–200 个字符）。网络超时后用同一个值重试，不会重复创建任务、也不会重复扣费。</li>
    </ul>

    <h2 id="models">模型参数</h2>
    <p>模型、可选参数和价格会随服务状态更新，以本页和 <code>GET /v1/models/{model}</code> 的返回为准。</p>
    ${catalog.map(model => `<section class="doc-model" id="doc-${escapeHtml(model.id)}"><h3>${escapeHtml(model.name)} <code>${escapeHtml(model.id)}</code></h3>${modelSpecHtml(model)}</section>`).join('')}
  `;
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

