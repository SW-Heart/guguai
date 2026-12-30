// Guide pages of the API reference: everything that is not specific to one model.
import { escapeHtml, isMidjourney, state } from './core.js?v=11';
import { LYRICS_CREDITS, codeBlock, responseText, sampleResponse, sampleWidgetHtml } from './docs.js?v=25';

/** Each page: id, nav group, title, one-line summary, its endpoints, content and the sample blocks to fill in. */
export function guidePages(catalog) {
  const base = state.baseUrl;
  // Midjourney returns groups of four, so the general image example uses a per-image model.
  const image = catalog.find(model => model.id === 'gpt-image-2') || catalog.find(model => model.type === 'image' && !isMidjourney(model)) || catalog.find(model => model.type === 'image');
  const video = catalog.find(model => model.type === 'video');
  const upscalable = catalog.find(model => model.upscale);
  const variable = catalog.find(model => model.vary);
  const editable = catalog.find(model => model.edit);
  const music = catalog.find(model => model.type === 'music');
  const pages = [];
  pages.push({ id:'auth', group:'入门', title:'认证与请求格式', summary:'接口地址、密钥、请求体格式和中文编码。', endpoints:[], samples:[], html:`
    <h2 id="auth">认证与接口地址</h2>
    <p>接口地址：</p>${codeBlock(base)}
    <p>在 <a href="/keys" data-route="/keys">API 密钥</a> 页面创建密钥，并在每个请求的请求头中携带：</p>${codeBlock('Authorization: Bearer sk-gugu-...')}
    <p>密钥等同于账号的支付凭证，请只在服务端使用，不要写进网页、App 安装包或公开仓库。</p>

    <h2 id="request">请求格式</h2>
    <ul>
      <li>创建任务的请求体用 JSON（<code>Content-Type: application/json; charset=utf-8</code>）；需要上传本地文件时改用 <code>multipart/form-data</code>，其他参数作为普通表单字段一起提交。</li>
      <li>数组参数（如多张参考图）在 JSON 中写成数组；在表单中重复同一个字段名即可，字段名也可以写成 <code>image[]</code> 这类带 <code>[]</code> 的形式。</li>
      <li>表单字段都是文本：数字直接写数字，布尔值写 <code>true</code> 或 <code>false</code>。</li>
      <li><code>model</code> 必填，取值为 <a href="#models">全部模型</a> 中的模型 ID；图片模型只能用于图片接口，视频${music ? '、音乐' : ''}同理。</li>
      <li>各参数的可选值以 <a href="#models">模型文档</a> 为准，请按文档原样填写。</li>
      <li>所有时间字段（<code>created_at</code>、<code>completed_at</code>、<code>expires_at</code>）都是 Unix 时间戳，单位为秒。</li>
    </ul>
    <h3 id="encoding">中文内容请用 UTF-8 发送</h3>
    <p>请求体必须使用 UTF-8 编码。如果编码不对，<code>prompt</code>、<code>style</code>、<code>title</code> 等参数里的中文会在发出前变成 <code>?</code>，生成结果会和你写的内容不一致，而且照常计费。</p>
    <p>Windows PowerShell 默认不会用 UTF-8 发送请求，请先把请求体转换成 UTF-8 字节；脚本文件也请保存为 UTF-8 编码：</p>
    ${codeBlock(`$body = @{ model = "${music?.id || image?.id || 'gpt-image-2'}"; prompt = "${music ? '雨夜城市里的一首温柔流行歌' : '一只在雨夜霓虹街头散步的橘猫'}" } | ConvertTo-Json
$request = @{
  Method      = "Post"
  Uri         = "${base}/${music ? 'music' : 'images/generations'}"
  Headers     = @{ Authorization = "Bearer $env:GUGU_API_KEY" }
  ContentType = "application/json; charset=utf-8"
  Body        = [System.Text.Encoding]::UTF8.GetBytes($body)
}
Invoke-RestMethod @request`)}
  ` });

  pages.push({ id:'endpoints', group:'入门', title:'接口一览', summary:'全部接口的方法、路径和用途。', endpoints:[], samples:[], html:`
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">方法与路径</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>GET /v1/models</code></td><td>列出当前可调用的模型</td></tr>
      <tr><td><code>GET /v1/models/{model}</code></td><td>查看单个模型的参数、生成方式和价格</td></tr>
      <tr><td><code>POST /v1/images/generations</code></td><td>创建图片任务</td></tr>
      <tr><td><code>POST /v1/images/edits</code></td><td>使用参考图创建图片任务</td></tr>
      ${upscalable ? `<tr><td><code>POST /v1/images/upscale</code></td><td>Midjourney 图片 4K 超分，见 <a href="/docs/models/${upscalable.id}#upscale" data-route="/docs/models/${upscalable.id}#upscale">${escapeHtml(upscalable.name)}</a></td></tr>` : ''}
      ${editable ? `<tr><td><code>POST /v1/images/edits</code>，<code>edit: true</code></td><td>Midjourney 改图，保持图中的人物，见 <a href="/docs/models/${editable.id}#edit" data-route="/docs/models/${editable.id}#edit">${escapeHtml(editable.name)}</a></td></tr>
      <tr><td><code>POST /v1/images/edits</code>，<code>mask</code></td><td>Midjourney 局部重画，只改标出的区域，见 <a href="/docs/models/${editable.id}#mask" data-route="/docs/models/${editable.id}#mask">${escapeHtml(editable.name)}</a></td></tr>` : ''}
      ${variable ? `<tr><td><code>POST /v1/images/vary</code>、<code>POST /v1/images/pan</code></td><td>Midjourney 图片的变体与平移，见 <a href="/docs/models/${variable.id}#vary-pan" data-route="/docs/models/${variable.id}#vary-pan">${escapeHtml(variable.name)}</a></td></tr>` : ''}
      <tr><td><code>GET /v1/images/{id}</code></td><td>查询图片任务</td></tr>
      <tr><td><code>GET /v1/images/{id}/content?index=0</code></td><td>下载第 index 张图片</td></tr>
      <tr><td><code>GET /v1/images</code></td><td>列出图片任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/images/{id}</code></td><td>删除已结束的图片任务及其结果</td></tr>
      <tr><td><code>POST /v1/videos</code></td><td>创建视频任务</td></tr>
      <tr><td><code>GET /v1/videos/{id}</code></td><td>查询视频任务</td></tr>
      <tr><td><code>GET /v1/videos/{id}/content</code></td><td>下载视频文件</td></tr>
      <tr><td><code>GET /v1/videos</code></td><td>列出视频任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/videos/{id}</code></td><td>删除已结束的视频任务及其结果</td></tr>
      ${music ? `<tr><td><code>POST /v1/music</code></td><td>创建音乐任务</td></tr>
      <tr><td><code>GET /v1/music/{id}</code></td><td>查询音乐任务</td></tr>
      <tr><td><code>GET /v1/music/{id}/content?index=0</code></td><td>下载第 index 首歌曲</td></tr>
      <tr><td><code>GET /v1/music</code></td><td>列出音乐任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/music/{id}</code></td><td>删除已结束的音乐任务及其结果</td></tr>
      <tr><td><code>POST /v1/music/lyrics</code></td><td>创建 AI 写词任务</td></tr>
      <tr><td><code>GET /v1/music/lyrics/{id}</code></td><td>查询写词任务，完成后直接返回歌词</td></tr>
      <tr><td><code>GET /v1/music/lyrics</code></td><td>列出写词任务，支持 <code>limit</code>、<code>after</code>、<code>order</code></td></tr>
      <tr><td><code>DELETE /v1/music/lyrics/{id}</code></td><td>删除已结束的写词任务</td></tr>` : ''}
    </tbody></table></div>
  ` });

  pages.push({ id:'images', group:'接口', title:'图片生成', summary:'用文字或参考图生成图片。每次请求创建一个任务，可以一次生成多张。', endpoints:['POST /v1/images/generations', 'POST /v1/images/edits', 'GET /v1/images/{id}'], samples:[['doc-images', image]], html:`
    <h2 id="image-params">参数</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>model</code></td><td>必填，图片模型 ID</td></tr>
      <tr><td><code>prompt</code></td><td>必填，画面描述，最多 5000 个字符</td></tr>
      <tr><td><code>n</code></td><td>生成张数，默认 1，最多 10，每张单独计费；Midjourney 只能为 4 或 8，默认 4，每 4 张为一组计费；草稿模式每组 24 张，可传 24 或 48</td></tr>
      <tr><td><code>size</code></td><td>画幅比例（如 <code>16:9</code>）或具体尺寸，每个模型支持的全部取值见 <a href="#models">模型文档</a></td></tr>
      <tr><td><code>quality</code></td><td>清晰度或画面质量，取值因模型而异，如 <code>1k</code>、<code>2k</code>、<code>4k</code>；Midjourney V9 的 <code>quality</code> 是画面质量，V8.2 和 Niji 8 没有这个参数，清晰度都用 <code>resolution</code> 设置</td></tr>
      <tr><td><code>image</code></td><td>参考图，仅 <code>/v1/images/edits</code> 使用且必填，最多 7 张，见 <a href="#references">参考素材</a></td></tr>
      ${editable ? `<tr><td><code>edit</code></td><td>为 <code>true</code> 时改图：保持 <code>image</code> 中的人物，更换衣服、动作和场景，仅 Midjourney 可用，见 <a href="/docs/models/${editable.id}#edit" data-route="/docs/models/${editable.id}#edit">改图</a></td></tr>
      <tr><td><code>mask</code></td><td>局部重画的遮罩图，只重画标出的区域，仅 Midjourney 可用，见 <a href="/docs/models/${editable.id}#mask" data-route="/docs/models/${editable.id}#mask">局部重画</a></td></tr>` : ''}
      <tr><td><code>style_reference</code> · <code>style_weight</code></td><td>风格参考与强度，仅 Midjourney 可用，见 <a href="#style-reference">风格参考</a></td></tr>
    </tbody></table></div>
    <h2 id="style-reference">风格参考</h2>
    <p>Midjourney V9、V8.2 和 Niji 8 支持用 <code>style_reference</code> 指定画风，对应 Midjourney 的 <code>--sref</code>。它只影响色彩、笔触和氛围，不会照搬图中的内容；两个图片接口都可以使用。</p>
    <ul>
      <li>风格图：https 图片链接、data URL 或上传的文件，最多 4 张，不占用 <code>image</code> 的 7 张名额。</li>
      <li>风格编号：如 <code>"2213253170"</code>，最多 4 个，可以和风格图放在同一个数组里。</li>
      <li><code>style_weight</code>：风格参考强度，0–1000，默认 100，对应 <code>--sw</code>。</li>
    </ul>
    <p>使用了风格参考的任务完成后会返回 <code>style_reference_applied</code>。少数情况下为 <code>false</code>，表示图片已生成，但没有应用风格参考。</p>
    <h2 id="image-upload">上传参考图</h2>
    <p><code>/v1/images/edits</code> 同时支持 multipart/form-data 上传文件，字段名为 <code>image</code> 或 <code>image[]</code>；JSON 请求中 <code>image</code> 可以是图片的 https 链接、data URL 或它们组成的数组。</p>
    ${image ? `<h2 id="image-example">请求示例</h2>
    ${sampleWidgetHtml('doc-images', image)}
    <h2 id="image-response">返回结果</h2>
    <p>创建成功会立即返回任务，此时还没有图片：</p>
    ${codeBlock(responseText(sampleResponse(image, 'text', 'queued')))}
    <p>生成完成后查询任务，<code>data</code> 中给出每张图片的链接，打开即可下载，无需携带密钥：</p>
    ${codeBlock(responseText(sampleResponse(image)))}` : ''}
    <p>每个模型的调用示例和返回示例见 <a href="#models">模型文档</a>。</p>
  ` });

  pages.push({ id:'videos', group:'接口', title:'视频生成', summary:'与 OpenAI Videos 接口一致，一次请求生成一个视频。', endpoints:['POST /v1/videos', 'GET /v1/videos/{id}'], samples:[['doc-videos', video]], html:`
    <h2 id="video-params">参数</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>model</code></td><td>必填，视频模型 ID</td></tr>
      <tr><td><code>prompt</code></td><td>必填，视频画面描述，最多 10000 个字符</td></tr>
      <tr><td><code>seconds</code></td><td>时长（秒），字符串或整数均可。可选范围因模型、生成方式和清晰度而异；不传时使用各模型的默认时长</td></tr>
      <tr><td><code>size</code></td><td>画幅和清晰度的组合写法，如 <code>1280x720</code> 表示 16:9、720p。模型按画幅和清晰度生成，输出视频的实际像素以生成结果为准；每个模型的对照表见 <a href="#models">模型文档</a></td></tr>
      <tr><td><code>aspect_ratio</code> · <code>resolution</code></td><td>不传 <code>size</code> 时可分别指定画幅（如 <code>16:9</code>）和清晰度（如 <code>720p</code>）；都不传时优先 16:9、720p，模型不支持时使用它的第一项</td></tr>
      <tr><td><code>mode</code></td><td>生成方式：<code>text</code> 文生视频，<code>reference</code> 参考素材生成${catalog.some(model => model.modes?.some(mode => mode.mode === 'first_last')) ? '，<code>first_last</code> 首尾帧' : ''}。不传时自动判断：有参考素材为 <code>reference</code>（只支持首尾帧的模型为 <code>first_last</code>），否则为 <code>text</code></td></tr>
      <tr><td><code>input_reference</code> · <code>reference_videos</code> · <code>reference_audios</code></td><td>参考图片、视频、音频，见 <a href="#references">参考素材</a>；各模型的数量上限见模型文档中的生成方式</td></tr>
    </tbody></table></div>
    ${video ? `<h2 id="video-example">请求示例</h2>
    ${sampleWidgetHtml('doc-videos', video)}` : ''}
    <h2 id="video-response">返回结果</h2>
    ${video ? `<p>创建成功会立即返回任务，此时还没有视频：</p>
    ${codeBlock(responseText(sampleResponse(video, 'text', 'queued')))}
    <p>生成完成后查询任务，<code>url</code> 就是视频链接，打开即可下载，无需携带密钥：</p>
    ${codeBlock(responseText(sampleResponse(video)))}` : ''}
    <p>需要参考图、参考视频或参考音频时，见 <a href="#references">参考素材</a>。</p>
  ` });

  if (music) pages.push({ id:'music', group:'接口', title:'音乐生成', summary:'写歌、纯音乐、翻唱和续写。', endpoints:['POST /v1/music', 'GET /v1/music/{id}'], samples:[['doc-music', music]], html:`
    <h2 id="music-modes">创作方式</h2>
    <p>一次请求生成 <code>n</code> 首歌（2–10 的偶数，默认 2），每首单独计费。有两种创作方式，也可以用已有的音频 <a href="#music-audio">翻唱或续写</a>：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">mode</th><th scope="col">需要提供</th><th scope="col">适合</th></tr></thead><tbody>
      <tr><td><code>simple</code>（默认）</td><td><code>prompt</code>：一句音乐描述，最多 500 字</td><td>只有想法，歌词和曲风交给模型</td></tr>
      <tr><td><code>custom</code></td><td><code>prompt</code>：歌词，最多 5000 字；<code>style</code>：曲风，可选，最多 1000 字，不填由模型决定</td><td>已经写好歌词，或想精确控制曲风、歌名和人声</td></tr>
    </tbody></table></div>
    <p>设置 <code>instrumental: true</code> 生成纯音乐。custom 模式下的纯音乐必须提供 <code>style</code>，不传 <code>prompt</code>。</p>
    ${codeBlock(`curl ${base}/music \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json; charset=utf-8" \\
  -d '{
    "model": "${music.id}",
    "prompt": "雨夜城市里的一首温柔流行歌，钢琴和弦乐",
    "n": 2
  }'`)}
    <h2 id="music-response">返回结果</h2>
    <p>生成完成后查询任务，<code>data</code> 中给出每首歌的链接、歌名、时长（秒）和封面图，打开链接即可下载，无需携带密钥：</p>
    ${codeBlock(`{
  "id": "music_3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f",
  "object": "music",
  "model": "${music.id}",
  "status": "completed",
  "progress": 100,
  "n": 2,
  "mode": "simple",
  "instrumental": false,
  "credits": ${Number(music.pricing?.[0]?.credits || 0) * 2},
  "data": [
    { "index": 0, "url": "${base}/music/music_3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f/content?index=0&token=...", "title": "雨夜街角", "duration": 182.4, "cover_url": "https://..." },
    { "index": 1, "url": "${base}/music/music_3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f/content?index=1&token=...", "title": "雨夜街角", "duration": 176.9, "cover_url": "https://..." }
  ],
  "error": null
}`)}
    <p>音乐通常需要 1–3 分钟，建议每 10 秒查询一次。同一任务中只有部分歌曲失败时，任务仍为 <code>completed</code>，失败的歌曲不计费，<code>error</code> 中会说明。</p>
    <h2 id="music-example">请求示例</h2>
    ${sampleWidgetHtml('doc-music', music)}

    <h2 id="music-audio">翻唱与续写</h2>
    <p>在 <code>POST /v1/music</code> 中加上 <code>audio_url</code> 和 <code>action</code>，就能用一段已有的音频翻唱或续写。提供 <code>audio_url</code> 时 <code>mode</code> 默认为 <code>custom</code>，其他 custom 参数（<code>title</code>、<code>style</code>、<code>exclude_style</code>、<code>vocal_gender</code>、<code>style_weight</code>、<code>weirdness</code>、<code>instrumental</code>）照常可用，价格与普通生成相同。</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">action</th><th scope="col">需要提供</th><th scope="col">结果</th></tr></thead><tbody>
      <tr><td class="nowrap"><code>cover</code> 翻唱</td><td><code>audio_url</code>；<code>prompt</code>：要唱的歌词，可选，保持原词请传入原歌词；<code>style</code>：新曲风，可选</td><td>沿用原曲旋律，按新的歌词和曲风重新演绎</td></tr>
      <tr><td class="nowrap"><code>extend</code> 续写</td><td><code>audio_url</code>；<code>continue_at</code>：从原音频第几秒接着写；<code>prompt</code>：接下来要唱的歌词</td><td>保留原音频 <code>continue_at</code> 之前的部分，接上新写的内容，返回完整歌曲</td></tr>
    </tbody></table></div>
    <p>新增的参数：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td class="nowrap"><code>audio_url</code></td><td>原音频的 https 链接，需要能被公网直接访问；MP3、WAV、M4A、OGG 或 FLAC，不超过 50 MB</td></tr>
      <tr><td class="nowrap"><code>action</code></td><td><code>cover</code> 翻唱或 <code>extend</code> 续写，提供 <code>audio_url</code> 时必填</td></tr>
      <tr><td class="nowrap"><code>continue_at</code></td><td>续写起点，单位为秒，可以带小数；需大于 0 且不超过音频时长。仅续写时使用，且必填</td></tr>
      <tr><td class="nowrap"><code>audio_weight</code></td><td>0–100，可选，贴近原音频的程度，越高越像原曲</td></tr>
    </tbody></table></div>
    <p>创建任务时会先读取这段音频：链接打不开、格式不支持或 <code>continue_at</code> 超过音频时长，会直接返回 400，不创建任务也不扣费。读取成功后链接就不再使用，不需要在生成期间保持有效。</p>
    ${codeBlock(`curl ${base}/music \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json; charset=utf-8" \\
  -d '{
    "model": "${music.id}",
    "audio_url": "https://example.com/my-song.mp3",
    "action": "extend",
    "continue_at": 60,
    "prompt": "[副歌]\\n雨停在天亮以前\\n我把歌唱到明天",
    "n": 2
  }'`)}
    <p>任务对象与普通音乐任务相同，另外带有 <code>action</code>，续写时还有 <code>continue_at</code>。上方示例中的“翻唱”“续写”页签给出了三种写法的完整代码。</p>
  ` });

  if (music) pages.push({ id:'lyrics', group:'接口', title:'AI 写词', summary:'用一句话描述，得到完整歌词。', endpoints:['POST /v1/music/lyrics', 'GET /v1/music/lyrics/{id}'], samples:[], html:`
    <h2 id="lyrics-params">参数</h2>
    <p>用一句话描述想要的歌，模型会写出完整歌词，通常一次给出 2 份可选。每次 ${LYRICS_CREDITS} 积分，失败自动退回。写好的歌词可以直接作为 custom 模式的 <code>prompt</code> 生成歌曲。</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">必填</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td class="nowrap"><code>prompt</code></td><td>是</td><td>写词要求，1–500 字，例如主题、情绪、风格和想写进去的画面</td></tr>
    </tbody></table></div>
    <h2 id="lyrics-example">请求示例</h2>
    ${codeBlock(`# 1. 创建写词任务，返回 JSON 中的 id 就是任务 ID（例如 lyrics_xxx）
curl ${base}/music/lyrics \\
  -H "Authorization: Bearer $GUGU_API_KEY" \\
  -H "Content-Type: application/json; charset=utf-8" \\
  -d '{ "prompt": "写一首关于雨夜晚归的城市民谣，温柔一点" }'

# 2. 用任务 ID 查询，status 为 completed 时 data 中就是歌词
curl ${base}/music/lyrics/lyrics_xxx -H "Authorization: Bearer $GUGU_API_KEY"`)}
    <h2 id="lyrics-response">返回结果</h2>
    <p>写词通常在 30 秒内完成，建议每 3 秒查询一次。完成后的任务对象：</p>
    ${codeBlock(`{
  "id": "lyrics_7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a",
  "object": "music.lyrics",
  "status": "completed",
  "progress": 100,
  "created_at": 1765000000,
  "completed_at": 1765000018,
  "prompt": "写一首关于雨夜晚归的城市民谣，温柔一点",
  "credits": ${LYRICS_CREDITS},
  "data": [
    { "index": 0, "title": "雨夜", "text": "[主歌]\\n路灯照着晚归的人\\n..." },
    { "index": 1, "title": "微光", "text": "[主歌]\\n一行灯火等我回家\\n..." }
  ],
  "error": null
}`)}
    <p>歌词直接放在 <code>data[].text</code> 中返回，不需要单独下载；<code>title</code> 是建议的歌名。用 Python 调用：</p>
    ${codeBlock(`import time
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="sk-gugu-...")

task = client.post("/music/lyrics", cast_to=dict, body={"prompt": "写一首关于雨夜晚归的城市民谣，温柔一点"})
while task["status"] in ("queued", "in_progress"):
    time.sleep(3)
    task = client.get(f"/music/lyrics/{task['id']}", cast_to=dict)

if task["status"] == "completed":
    for draft in task["data"]:
        print(draft["title"], draft["text"], sep="\\n")
else:
    print("写词失败:", task["error"]["message"])`)}
  ` });

  pages.push({ id:'models-api', group:'接口', title:'查询模型', summary:'在程序里读取可用模型、参数和价格。', endpoints:['GET /v1/models', 'GET /v1/models/{model}'], samples:[], html:`
    <h2 id="model-list">模型列表</h2>
    <p><code>GET /v1/models</code> 返回当前可调用的模型列表，与 OpenAI 格式一致，额外的 <code>type</code> 标明模型类别（<code>image</code>、<code>video</code>${music ? '、<code>music</code>' : ''}）：</p>
    ${codeBlock(`{
  "object": "list",
  "data": [
    { "id": "${image?.id || 'gpt-image-2'}", "object": "model", "created": 1767225600, "owned_by": "gugu-ai", "type": "image", "name": "${image?.name || 'GPT-Image-2'}" }${video ? `,
    { "id": "${video.id}", "object": "model", "created": 1767225600, "owned_by": "gugu-ai", "type": "video", "name": "${video.name}" }` : ''}
  ]
}`)}
    <h2 id="model-detail">单个模型</h2>
    <p><code>GET /v1/models/{model}</code> 返回单个模型的完整说明，内容与 <a href="#models">模型文档</a> 一致，适合在程序中读取可选值：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">字段</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>parameters</code></td><td>每个参数的 <code>name</code>、<code>type</code>、<code>required</code>、<code>default</code>、<code>values</code>（可选值）或 <code>min</code> / <code>max</code>（取值范围）、<code>description</code></td></tr>
      <tr><td><code>size_table</code></td><td>图片模型的全部尺寸：每行一个画幅 <code>aspect_ratio</code>，<code>sizes</code> 按清晰度给出对应尺寸；只接受画幅比例的模型没有此字段</td></tr>
      <tr><td><code>modes</code></td><td>视频模型每种生成方式的时长 <code>seconds</code>、按清晰度区分的时长 <code>seconds_by_resolution</code>、画幅、清晰度、<code>sizes</code> 对照和参考素材上限 <code>references</code>${music ? '；音乐模型为各创作方式的说明' : ''}</td></tr>
      <tr><td><code>pricing</code></td><td>价格：<code>quality</code> 规格、<code>credits</code> 积分、<code>yuan</code> 人民币、<code>unit</code> 计费方式（<code>request</code> 按张或按次，<code>second</code> 按秒${music ? '，<code>song</code> 按首' : ''}）</td></tr>
      <tr><td><code>limits</code></td><td>数量上限，如图片模型的参考图张数 <code>reference_images</code></td></tr>
    </tbody></table></div>
  ` });

  pages.push({ id:'references', group:'通用说明', title:'参考素材', summary:'图片、视频和音频参考素材的传入方式与限制。', endpoints:[], samples:[['doc-references', video]], html:`
    <h2 id="reference-ways">传入方式</h2>
    <p>参考素材和其他参数放在同一个创建请求里提交，不需要单独上传接口。每个素材可以用下面三种方式之一传入，同一个请求里也可以混用：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">方式</th><th scope="col">写法</th><th scope="col">适合</th></tr></thead><tbody>
      <tr><td>公网链接</td><td>JSON 中填 <code>https://</code> 链接，原样交给模型读取</td><td>素材已在对象存储或 CDN 上，推荐，最快</td></tr>
      <tr><td>上传本地文件</td><td>请求改用 <code>multipart/form-data</code>，文件放在对应字段里，多个文件重复同一字段</td><td>素材在本地，不想先上传到别处</td></tr>
      <tr><td>data URL</td><td>JSON 中填 <code>data:image/png;base64,...</code></td><td>素材较小，已经在内存里</td></tr>
    </tbody></table></div>
    <h2 id="reference-fields">对应参数</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">用于</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>image</code></td><td><code>POST /v1/images/edits</code></td><td>参考图，单张或数组，数量上限见各模型参数${editable ? `；Midjourney 改图（<code>edit: true</code>）时为角色图，最多 ${editable.edit.images} 张` : ''}</td></tr>
      <tr><td><code>style_reference</code></td><td><code>POST /v1/images/generations</code> · <code>edits</code></td><td>风格参考图或风格编号，单个或数组，仅 Midjourney 可用</td></tr>
      <tr><td><code>input_reference</code></td><td><code>POST /v1/videos</code></td><td>参考图片，单张或数组；首尾帧模式（<code>mode: "first_last"</code>）下按顺序作为首帧和尾帧</td></tr>
      <tr><td><code>reference_videos</code></td><td><code>POST /v1/videos</code></td><td>参考视频，单个或数组，仅部分模型支持</td></tr>
      <tr><td><code>reference_audios</code></td><td><code>POST /v1/videos</code></td><td>参考音频，单个或数组，仅部分模型支持</td></tr>
      ${music ? '<tr><td><code>audio_url</code></td><td><code>POST /v1/music</code></td><td>翻唱或续写的原音频，只支持 https 链接，见 <a href="#music-audio">翻唱与续写</a></td></tr>' : ''}
    </tbody></table></div>
    <h2 id="reference-limits">要求与限制</h2>
    <ul>
      <li>链接只支持 https，需要能被公网直接访问（不能要求登录或带特殊请求头），并直接返回文件本身。带有效期的签名链接请保证在任务完成前不过期。</li>
      <li>链接不会经过我们中转，如果模型读取失败，任务会失败并自动退回积分，<code>error</code> 中会说明原因。</li>
      <li>按参考视频时长计费的模型（如 HappyWan）需要读取参考视频的实际时长，这类参考视频会在提交时先下载校验。</li>
      <li>图片支持 PNG、JPEG、WebP。使用链接时，单张需小于 10 MB：链接由模型直接读取，我们不会检查大小，也不会压缩，超过时任务可能失败。</li>
      <li>图片通过上传文件或 data URL 传入时，单张不超过 20 MB；达到 10 MB 会自动压缩后再用于生成，压缩后透明背景变为白色。</li>
      <li>视频支持 MP4、WebM、MOV，音频支持 MP3、WAV、M4A、OGG、FLAC，单个不超过 25 MB。</li>
      <li>整个请求体不超过 50 MB，素材较大时请使用链接。</li>
      <li>有参考素材时默认按参考素材方式生成，不需要传 <code>mode</code>。</li>
      <li>上传的文件和 data URL 只用于本次生成，24 小时内删除。</li>
    </ul>
    <h2 id="reference-example">完整示例</h2>
    <p>以 <code>${escapeHtml(video?.id || 'seedance-2.0')}</code> 为例，三种场景的完整写法（每个模型的示例见 <a href="#models">模型文档</a>）：</p>
    ${video ? sampleWidgetHtml('doc-references', video) : ''}
  ` });

  pages.push({ id:'tasks', group:'通用说明', title:'任务与结果', summary:'查询进度、列出任务、下载和删除结果。', endpoints:[], samples:[], html:`
    <h2 id="tasks">任务状态</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">status</th><th scope="col">含义</th></tr></thead><tbody>
      <tr><td><code>queued</code></td><td>已提交，等待开始</td></tr>
      <tr><td><code>in_progress</code></td><td>生成中，<code>progress</code> 为大致进度（0–100）</td></tr>
      <tr><td><code>completed</code></td><td>已完成，视频的 <code>url</code>、图片${music ? '和音乐' : ''}的 <code>data[].url</code> 为结果链接</td></tr>
      <tr><td><code>failed</code></td><td>生成失败，<code>error</code> 中有原因，本次扣除的积分会自动退回</td></tr>
    </tbody></table></div>
    <p>建议图片每 5 秒、视频${music ? '和音乐' : ''}每 10 秒查询一次。多张图片${music ? '或多首歌曲' : ''}中只有部分失败时，任务仍为 <code>completed</code>，失败的部分不计费，<code>error</code> 中会说明。</p>
    <h2 id="task-fields">任务对象的字段</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">字段</th><th scope="col">适用</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>id</code></td><td>全部</td><td>任务 ID，图片以 <code>img_</code>、视频以 <code>video_</code>${music ? '、音乐以 <code>music_</code>、写词以 <code>lyrics_</code>' : ''} 开头</td></tr>
      <tr><td><code>object</code></td><td>全部</td><td><code>image</code>、<code>video</code>${music ? '、<code>music</code> 或 <code>music.lyrics</code>' : ''}</td></tr>
      <tr><td><code>model</code></td><td>全部</td><td>使用的模型 ID</td></tr>
      <tr><td><code>status</code> · <code>progress</code></td><td>全部</td><td>任务状态和大致进度（0–100）</td></tr>
      <tr><td><code>created_at</code></td><td>全部</td><td>创建时间</td></tr>
      <tr><td><code>completed_at</code></td><td>全部</td><td>完成时间，未完成时为 <code>null</code></td></tr>
      <tr><td><code>expires_at</code></td><td>全部</td><td>结果到期时间（完成后 24 小时），到期后无法下载</td></tr>
      <tr><td><code>credits</code></td><td>全部</td><td>本次实际扣除的积分，失败退回的部分不计入</td></tr>
      <tr><td><code>error</code></td><td>全部</td><td>失败或部分失败时为 <code>{ "code", "message" }</code>，否则为 <code>null</code></td></tr>
      <tr><td><code>n</code></td><td>图片${music ? '、音乐' : ''}</td><td>本次生成的数量</td></tr>
      <tr><td><code>size</code> · <code>quality</code></td><td>图片</td><td>实际使用的尺寸（或画幅）和清晰度；Midjourney V9 的 <code>quality</code> 为画面质量，另有 <code>resolution</code> 表示清晰度</td></tr>
      ${editable ? '<tr><td><code>edit</code></td><td>图片</td><td>改图任务为 <code>true</code>，其他任务没有这个字段</td></tr><tr><td><code>mask</code></td><td>图片</td><td>局部重画任务为 <code>true</code>，其他任务没有这个字段</td></tr>' : ''}
      <tr><td><code>data</code></td><td>图片${music ? '、音乐' : ''}</td><td>已生成的结果，每项含 <code>index</code>（第几项，从 0 开始）和 <code>url</code>${music ? '；音乐另有 <code>title</code>、<code>duration</code>（秒）和 <code>cover_url</code>' : ''}。失败的项不会出现</td></tr>
      <tr><td><code>seconds</code> · <code>size</code> · <code>aspect_ratio</code> · <code>resolution</code> · <code>mode</code></td><td>视频</td><td>本次使用的时长、size 写法、画幅、清晰度和生成方式</td></tr>
      <tr><td><code>url</code></td><td>视频</td><td>视频链接，完成前为 <code>null</code></td></tr>
      ${music ? `<tr><td><code>mode</code> · <code>instrumental</code></td><td>音乐</td><td>创作方式，是否为纯音乐</td></tr>
      <tr><td><code>action</code> · <code>continue_at</code></td><td>音乐</td><td>翻唱或续写时出现：<code>cover</code> 或 <code>extend</code>，续写起点（秒）</td></tr>
      <tr><td><code>prompt</code> · <code>data</code></td><td>写词</td><td>写词要求；生成的歌词，每项含 <code>index</code>、<code>title</code> 和 <code>text</code>。写词任务没有 <code>expires_at</code></td></tr>` : ''}
    </tbody></table></div>

    <h2 id="list">任务列表与删除</h2>
    <p><code>GET /v1/images</code>、<code>GET /v1/videos</code>${music ? '、<code>GET /v1/music</code>、<code>GET /v1/music/lyrics</code>' : ''} 按创建时间列出当前账号的任务（包括其他密钥创建的任务），支持以下查询参数：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">参数</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td><code>limit</code></td><td>每页数量，1–100，默认 20</td></tr>
      <tr><td><code>order</code></td><td><code>desc</code>（默认，最新在前）或 <code>asc</code></td></tr>
      <tr><td><code>after</code></td><td>上一页最后一个任务的 ID（即 <code>last_id</code>），从它之后继续列出</td></tr>
    </tbody></table></div>
    ${codeBlock(`{
  "object": "list",
  "data": [ { "id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d", "object": "video", "status": "completed", ... } ],
  "first_id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
  "last_id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
  "has_more": false
}`)}
    <p><code>has_more</code> 为 <code>true</code> 时，把 <code>last_id</code> 作为 <code>after</code> 再次请求即可取下一页。</p>
    <p><code>DELETE /v1/images/{id}</code>、<code>DELETE /v1/videos/{id}</code>${music ? '、<code>DELETE /v1/music/{id}</code>、<code>DELETE /v1/music/lyrics/{id}</code>' : ''} 删除已结束（完成或失败）的任务及其结果，删除后无法恢复；生成中的任务不能删除，会返回 409 <code>task_in_progress</code>。</p>
    ${codeBlock(`{ "id": "video_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d", "object": "video.deleted", "deleted": true }`)}

    <h2 id="download">下载结果</h2>
    <p>任务完成后，查询结果中的链接可以直接打开或下载，不需要携带密钥。生成结果保存 24 小时，到期时间见 <code>expires_at</code>，到期后文件和链接都会失效，请及时下载保存。</p>
    ${codeBlock(`curl -L "<查询结果中的 url>" -o output.mp4`)}
    <p>链接可能会跳转到文件存储地址，请让客户端跟随跳转（curl 使用 <code>-L</code>）。链接失效时返回 403 <code>invalid_link</code>，重新查询任务即可拿到新链接；结果超过保存期限时返回 410 <code>content_expired</code>。</p>
    <p>使用 OpenAI SDK 时，也可以携带密钥调用 <code>GET /v1/videos/{id}/content</code>、<code>GET /v1/images/{id}/content?index=0</code>${music ? ' 或 <code>GET /v1/music/{id}/content?index=0</code>' : ''} 下载，例如 Python 的 <code>client.videos.download_content(id)</code>。</p>
  ` });

  pages.push({ id:'errors', group:'通用说明', title:'错误处理', summary:'状态码、错误码和对应的处理办法。', endpoints:[], samples:[], html:`
    <h2 id="error-format">返回格式</h2>
    <p>出错时返回对应的 HTTP 状态码，响应体格式与 OpenAI 相同：</p>
    ${codeBlock(`{
  "error": {
    "message": "积分不足，本次需要 15 积分，当前可用 3 积分",
    "type": "insufficient_quota",
    "param": null,
    "code": "insufficient_quota"
  }
}`)}
    <h2 id="error-codes">请求错误</h2>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">状态码</th><th scope="col">code</th><th scope="col">说明</th></tr></thead><tbody>
      <tr><td>400</td><td><code>invalid_parameter</code> · <code>invalid_reference</code></td><td>参数不正确或参考素材无法读取，<code>param</code> 指出具体参数，<code>message</code> 会列出可选值</td></tr>
      <tr><td>400</td><td><code>invalid_body</code></td><td>请求体不是合法的 JSON 对象或 multipart 表单</td></tr>
      <tr><td>400</td><td><code>invalid_model_for_endpoint</code></td><td>模型与接口不匹配，例如用视频模型调用图片接口</td></tr>
      <tr><td>401</td><td><code>missing_api_key</code> · <code>invalid_api_key</code> · <code>api_key_disabled</code> · <code>api_key_expired</code></td><td>密钥缺失、无效、已停用或已过期</td></tr>
      <tr><td>403</td><td><code>account_disabled</code></td><td>账号已停用</td></tr>
      <tr><td>403</td><td><code>invalid_link</code></td><td>下载链接无效或已过期，请重新查询任务获取新链接</td></tr>
      <tr><td>404</td><td><code>model_not_found</code> · <code>not_found</code> · <code>unknown_endpoint</code></td><td>模型、任务或接口路径不存在</td></tr>
      <tr><td>405</td><td><code>method_not_allowed</code></td><td>接口不支持该请求方法</td></tr>
      <tr><td>409</td><td><code>task_in_progress</code></td><td>任务仍在生成中，完成后才能删除</td></tr>
      <tr><td>409</td><td><code>task_not_completed</code></td><td>任务尚未完成或已失败，没有可下载的内容</td></tr>
      <tr><td>409</td><td><code>idempotency_key_reused</code></td><td>同一个 <code>Idempotency-Key</code> 被用于内容不同的请求</td></tr>
      <tr><td>410</td><td><code>content_expired</code></td><td>结果已超过保存期限</td></tr>
      <tr><td>413</td><td><code>request_too_large</code></td><td>请求体超过 50 MB，较大的素材请改用链接</td></tr>
      <tr><td>429</td><td><code>insufficient_quota</code></td><td>积分不足，请 <a href="/billing" data-route="/billing">充值</a></td></tr>
      <tr><td>429</td><td><code>key_quota_exceeded</code></td><td>已达到该密钥的额度上限</td></tr>
      <tr><td>429</td><td><code>rate_limit_exceeded</code></td><td>请求过于频繁，按响应头 <code>Retry-After</code> 等待后重试</td></tr>
      <tr><td>503</td><td><code>model_unavailable</code></td><td>模型暂时不可用，请稍后重试或换用其他模型</td></tr>
      <tr><td>500</td><td><code>server_error</code></td><td>服务暂时异常，请稍后重试</td></tr>
    </tbody></table></div>
    <p><code>type</code> 与 OpenAI 一致：参数和请求问题为 <code>invalid_request_error</code>，403 为 <code>permission_error</code>，积分或额度不足为 <code>insufficient_quota</code>，频率限制为 <code>rate_limit_error</code>，服务问题为 <code>server_error</code>。建议按 <code>code</code> 判断错误，<code>message</code> 可直接展示给用户。</p>
    <h2 id="task-errors">生成失败</h2>
    <p>任务创建成功后在生成过程中失败的，不会以 HTTP 错误返回，而是任务 <code>status</code> 变为 <code>failed</code>，<code>error</code> 中给出原因，常见的有：</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">error.code</th><th scope="col">说明</th><th scope="col">建议</th></tr></thead><tbody>
      <tr><td><code>CONTENT_REJECTED</code></td><td>画面描述或参考素材未通过内容安全检查</td><td>修改描述或更换素材后重试</td></tr>
      <tr><td><code>UNSUPPORTED_PARAMETER</code></td><td>描述中手写的参数或个人风格编号不适用于当前模型</td><td>修改或删除后重试</td></tr>
      <tr><td><code>PROMPT_LINK_UNAVAILABLE</code></td><td>描述中的图片链接无法打开</td><td>改用参考图参数传入图片，并删除描述中的链接</td></tr>
      <tr><td><code>PORTRAIT_RESTRICTED</code></td><td>该模型不接受这张真人参考图</td><td>更换素材或模型</td></tr>
      <tr><td><code>INVALID_REFERENCE</code> · <code>REFERENCE_UNAVAILABLE</code></td><td>参考素材格式不支持或无法读取</td><td>检查链接是否仍有效、格式和大小是否符合要求</td></tr>
      <tr><td><code>PROMPT_TOO_LONG</code></td><td>画面描述超出模型限制</td><td>缩短描述后重试</td></tr>
      <tr><td><code>TIMEOUT</code> · <code>RATE_LIMITED</code> · <code>SERVICE_UNAVAILABLE</code></td><td>生成超时或模型暂时繁忙</td><td>稍后重试，或换用其他模型</td></tr>
      <tr><td><code>partial_failure</code></td><td>多张图片${music ? '或多首歌曲' : ''}中有部分失败，任务仍为 <code>completed</code></td><td>失败部分已退回积分，可按需再生成</td></tr>
    </tbody></table></div>
    <p><code>message</code> 中始终包含具体原因和建议，失败部分的积分会自动退回。</p>
    <p>每个响应都带有 <code>X-Request-Id</code> 响应头，联系客服时提供它可以更快定位问题。</p>
  ` });

  pages.push({ id:'billing', group:'通用说明', title:'计费与频率限制', summary:'扣费规则、请求频率和安全重试。', endpoints:[], samples:[], html:`
    <h2 id="billing">计费</h2>
    <ul>
      <li>价格与 GuGu AI 官网、客户端一致，1 积分 = ¥0.1。各模型价格见 <a href="#models">模型文档</a>，也可以在 <a href="/models" data-route="/models">模型广场</a> 查看。</li>
      <li>创建任务时按所选参数扣除积分，任务对象的 <code>credits</code> 为本次实际扣除的积分；生成失败会自动退回。</li>
      <li>图片按张计费，<code>n</code> 张即 n 倍；Midjourney 按组计费，每组 4 张，草稿模式每组 24 张、价格相同，2K 高清的单价更高${editable ? `；改图每组 ${editable.edit.pricing.map(row => `${row.resolution === '2k' ? '2K' : '标准'} ${row.credits} 积分`).join('、')}` : ''}${upscalable ? `；4K 超分每张 ${upscalable.upscale.credits} 积分` : ''}。${music ? `音乐按首计费，翻唱和续写价格相同；AI 写词每次 ${LYRICS_CREDITS} 积分。` : ''}</li>
      <li>视频有两种计费方式，见各模型价格表的“计费方式”：按秒计费为单价 × <code>seconds</code>；按次计费为每个视频固定价格，与时长无关。</li>
      <li>积分不足时创建请求返回 429 <code>insufficient_quota</code>，不会创建任务。也可以在 <a href="/keys" data-route="/keys">API 密钥</a> 页面给单个密钥设置额度上限。</li>
      <li>可以在 <a href="/billing" data-route="/billing">充值</a> 页面开启余额提醒，可用积分低于设定值时会发邮件通知你。</li>
      <li>查询任务、下载结果和查看模型不收费。</li>
    </ul>

    <h2 id="limits">频率限制与重试</h2>
    <ul>
      <li>每个密钥每分钟最多 3000 次请求，其中创建任务最多 300 次。</li>
      <li>超过限制时返回 429 <code>rate_limit_exceeded</code>，响应头 <code>Retry-After</code> 为需要等待的秒数。</li>
      <li>创建任务时可以带上请求头 <code>Idempotency-Key</code>（1–200 个字符）。网络超时后用同一个值和相同的参数重试，会直接返回第一次创建的任务，不会重复创建、也不会重复扣费；同一个值换了参数会返回 409 <code>idempotency_key_reused</code>。</li>
      <li>遇到 429 <code>rate_limit_exceeded</code>、500 或 503 时可以稍后重试；400 类错误需要先按 <code>message</code> 修改请求。</li>
    </ul>
  ` });
  return pages;
}
