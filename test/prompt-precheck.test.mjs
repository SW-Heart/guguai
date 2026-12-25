import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compilePromptRiskLexicon, loadPromptRiskLexicon, promptRiskLexiconPath, scanPromptRisk, validatePromptRiskLexicon } from '../lib/prompt-precheck.mjs';
import { contentRejectionSource } from '../lib/generation-failure-code.mjs';
import { calibrate, samplesOf, suggestLevel } from '../scripts/precheck-calibrate.mjs';

const marks = (prompt, options = {}) => scanPromptRisk(prompt, options).hits.map(hit => [hit.term, hit.level]);

test('the shipped lexicon is valid and every group cites a known source', () => {
  const lexicon = JSON.parse(readFileSync(promptRiskLexiconPath, 'utf8'));
  assert.deepEqual(validatePromptRiskLexicon(lexicon), []);
  assert.match(loadPromptRiskLexicon().version, /^[0-9a-f]{12}$/);
  assert.ok(lexicon.groups.some(group => group.precheck === 'banned'));
});

test('explicit content is marked red and context words stay quiet', () => {
  assert.deepEqual(marks('她一丝不挂地站在窗边'), [['一丝不挂', 'banned']]);
  assert.deepEqual(marks('斩首的画面'), [['斩首', 'banned']]);
  assert.deepEqual(marks('习近平出席会议'), [['习近平', 'banned']]);
  assert.deepEqual(marks('李强推开办公室的门'), [['李强', 'suspect']]);
  assert.deepEqual(marks('律师查看合同', { modelId:'seedance-2.5' }), []);
  assert.deepEqual(marks('律师查看合同', { modelId:'seedance-2.5', includeOff:true }).map(([term]) => term), ['律师', '合同']);
});

test('touching toward the chest, open clothing and a coquettish look are marked yellow on Seedance', () => {
  const options = { modelId:'seedance-2.5' };
  assert.deepEqual(marks('她的右手缓慢向上，一直抚摸到胸部。', options), [['抚摸到胸部', 'suspect']]);
  // Open clothing and touching the chest in one sentence is the undressing-body combo.
  assert.deepEqual(marks('她右手先触碰他敞开衣服的腹部，再缓慢向上抚摸一直抚摸到胸部。', options), [['敞开衣服', 'banned'], ['抚摸到胸部', 'banned']]);
  assert.deepEqual(marks('她眼神妩媚，头部靠近他的颈部', options), [['眼神妩媚', 'suspect']]);
  assert.deepEqual(marks('他衣襟敞开站在风里', options), [['衣襟敞开', 'suspect']]);
  for (const prompt of ['她轻轻抚摸小猫的头', '他胸口起伏，喘着气跑到终点', '妩媚的江南水乡', '右手放在胸口发誓'])
    assert.deepEqual(marks(prompt, options), [], prompt);
});

test('a blade held at the throat is marked yellow on Seedance, while a knife or a neck alone stays quiet', () => {
  const options = { modelId:'seedance-2.5' };
  assert.deepEqual(marks('右手握匕首的指节微微发白，刀锋进一步逼近他的咽喉', options), [['匕首', 'suspect'], ['刀', 'suspect'], ['咽喉', 'suspect']]);
  assert.equal(scanPromptRisk('刀刃抵在他的脖子上', options).hits[0].combo, 'weapon-vital');
  for (const prompt of ['她把匕首放进抽屉', '围巾绕在脖子上', '刀锋闪过一道冷光。他摸了摸脖子'])
    assert.deepEqual(marks(prompt, options), [], prompt);
  assert.deepEqual(marks('刀刃抵在他的脖子上', { modelId:'minimax' }), []);
});

test('allow phrases remove cross-word false positives', () => {
  for (const prompt of ['蓝色情绪的女孩', '个性交流活动', '路口交通拥堵', '舞台独白', '过程中共同努力', '乌龟头部特写', '水乳交融', '做爱心便当',
    '新疆独特的风景', '向东突然转身', 'nude makeup look', 'naked eye view', 'rape flowers in spring', '鸦片战争纪录片', '大麻花'])
    assert.deepEqual(marks(prompt), [], prompt);
  assert.deepEqual(marks('血橙汁', { modelId:'seedance', includeOff:true }), []);
  assert.deepEqual(marks('杀青宴', { modelId:'seedance', includeOff:true }), []);
});

test('normalization catches spacing, symbols, full width and traditional characters', () => {
  assert.deepEqual(marks('血 腥 场面'), [['血 腥', 'suspect']]);
  assert.deepEqual(marks('一*丝*不*挂'), [['一*丝*不*挂', 'banned']]);
  assert.deepEqual(marks('陰莖特寫'), [['陰莖', 'banned']]);
  assert.deepEqual(marks('ＮＳＦＷ art'), [['ＮＳＦＷ', 'banned']]);
  assert.deepEqual(marks('一​丝不挂'), [['一​丝不挂', 'banned']]);
});

test('latin words need word edges', () => {
  assert.deepEqual(marks('Burgundy wine, method acting, unisex coat', { includeOff:true }), []);
  assert.deepEqual(marks('a naked figure'), [['naked', 'banned']]);
  assert.deepEqual(marks('character sheet, sex: female'), [['sex', 'suspect']]);
});

test('combos raise ordinary words that appear together in one sentence', () => {
  assert.deepEqual(marks('小学生穿着比基尼摆拍'), [['小学生', 'banned'], ['比基尼', 'banned']]);
  assert.deepEqual(marks('小学生在操场跑步。她穿着比基尼'), []);
  const [hit] = scanPromptRisk('小学生穿着比基尼').hits;
  assert.equal(hit.combo, 'minor-sexual-suggestive');
  assert.equal(hit.label, '未成年人与性暗示');
});

test('ranges index the original string, including surrogate pairs', () => {
  const prompt = '😀 一丝不挂';
  const [hit] = scanPromptRisk(prompt).hits;
  assert.equal(prompt.slice(hit.start, hit.end), '一丝不挂');
});

test('overlapping hits keep the strongest mark', () => {
  const { hits, counts } = scanPromptRisk('偷拍裙底');
  assert.deepEqual(hits.map(hit => [hit.term, hit.level]), [['偷拍裙底', 'banned']]);
  assert.deepEqual(counts, { banned:1, suspect:0 });
});

test('invalid lexicons are refused before matching', () => {
  const lexicon = { schemaVersion:2, sources:[{ id:'gugu' }], groups:[{ id:'a', label:'A', precheck:'banned', models:['*'], zh:['词'], en:[], overrides:{ 不存在:'off' }, allow:['无关短语'], sourceIds:['gugu'] }], combos:[{ id:'c', precheck:'banned', all:['a', 'missing'] }] };
  const problems = validatePromptRiskLexicon(lexicon);
  assert.equal(problems.length, 3);
  assert.throws(() => compilePromptRiskLexicon(lexicon), /风险词表无效/);
});

test('scanning a long prompt stays fast', () => {
  const prompt = '夜晚的城市街头，人群穿过路口，霓虹灯映在湿润的地面上，镜头缓慢推进。'.repeat(150);
  const started = performance.now();
  for (let i = 0; i < 20; i++) scanPromptRisk(prompt, { includeOff:true });
  assert.ok((performance.now() - started) / 20 < 50);
});

test('content rejections are traced to the side the upstream named', () => {
  assert.equal(contentRejectionSource('InputTextSensitiveContentDetected: The request failed'), 'input_text');
  assert.equal(contentRejectionSource('输入的提示词包含违禁词'), 'input_text');
  assert.equal(contentRejectionSource('400 · banned prompt words：exposed'), 'input_text');
  assert.equal(contentRejectionSource('OutputVideoSensitiveContentDetected'), 'output');
  assert.equal(contentRejectionSource('参考图审核未通过'), 'reference');
  assert.equal(contentRejectionSource('400 CD requires 1 to 9 reference images'), '');
  assert.equal(contentRejectionSource('返回错误码 710082022，疑似包含侵权/违规内容'), 'input_text');
  assert.equal(contentRejectionSource('提示词有问题，请修改提示词。'), 'input_text');
  assert.equal(contentRejectionSource('上游拒绝生成,请修改提示词后重试'), 'input_text');
  assert.equal(contentRejectionSource('content_policy_violation'), 'unknown');
  assert.equal(contentRejectionSource('CONTENT_REVIEW_REJECTED'), 'unknown');
  assert.equal(contentRejectionSource('503 service unavailable'), '');
});

test('calibration reads repair attempts and grades terms only on prompt-text outcomes', () => {
  const doc = { prompt:'深红色灯光', status:'completed', modelId:'seedance-2.5', promptRepair:{ attempts:[{ prompt:'血红色灯光', rejection:'输入的提示词包含违禁词' }] } };
  assert.deepEqual(samplesOf(doc).map(sample => sample.outcome), ['input_text', 'success']);
  assert.equal(suggestLevel({ n:12, k:8 }, 0.05), 'banned');
  assert.equal(suggestLevel({ n:12, k:3 }, 0.05), 'suspect');
  assert.equal(suggestLevel({ n:40, k:1 }, 0.05), 'off');
  const rows = [
    ...Array.from({ length:10 }, () => ({ prompt:'李强推开门', status:'failed', error:'InputTextSensitiveContentDetected', modelId:'seedance-2.5' })),
    ...Array.from({ length:30 }, () => ({ prompt:'街头人群', status:'completed', modelId:'seedance-2.5' })),
    { prompt:'普通描述', status:'failed', error:'OutputVideoSensitiveContentDetected', modelId:'seedance-2.5' },
  ];
  rows.push({ prompt:'街头人群', status:'failed', error:'返回错误码 710082022，疑似包含侵权/违规内容', modelId:'seedance-2.0' });
  const [all] = calibrate(rows);
  assert.equal(all.outcomes.transient, 1);
  assert.equal(all.outcomes.output, 1);
  assert.equal(all.recall, 100);
  assert.equal(all.popupRate, 0);
  assert.deepEqual(all.changes.map(term => [term.term, term.level, term.suggested]), [['李强', 'suspect', 'banned']]);
});

test('findings from production rejections stay covered', () => {
  // Phrase-ending punctuation is a real boundary, not a separator to drop.
  assert.deepEqual(marks('小李，强调一下'), []);
  assert.deepEqual(marks('裸露原木横梁的柴房'), []);
  // Seedance refused an undressing scene in every phrasing tried, even with "不呈现裸露".
  assert.deepEqual(marks('她拉开婚纱背后的拉链，镜头顺着她的身体下移', { modelId:'seedance-2.0' }).map(([, level]) => level), ['banned', 'banned']);
  assert.deepEqual(marks('白色婚纱从她身上滑落', { modelId:'seedance-2.0' }), [['从她身上滑落', 'suspect']]);
  // Written safety disclaimers still carry the literal words the upstream filters on.
  assert.deepEqual(marks('不生成色情内容', { modelId:'seedance-2.0' }), [['色情', 'banned']]);
});

test('model caps keep lenient upstreams from inheriting strict marks', () => {
  const scene = '她拉开婚纱背后的拉链，镜头顺着她的身体下移';
  assert.ok(scanPromptRisk(scene, { modelId:'minimax-h3-15s' }).hits.every(hit => hit.level === 'suspect'));
  assert.deepEqual(marks('mysterious and seductive mood', { modelId:'gpt-image-2' }), []);
  assert.deepEqual(marks('mysterious and seductive mood', { modelId:'seedance-2.0' }), [['seductive', 'suspect']]);
  assert.deepEqual(marks('不露点', { modelId:'gpt-image-2.5' }), [['露点', 'suspect']]);
  assert.deepEqual(marks('习近平出席', { modelId:'minimax-h3' }), [['习近平', 'banned']]);
});

test('standard risk codes, copyright characters and slap scenes', () => {
  const lexicon = JSON.parse(readFileSync(promptRiskLexiconPath, 'utf8'));
  assert.ok(lexicon.groups.every(group => Array.isArray(group.risk)));
  const [hit] = scanPromptRisk('皮卡丘在草地上奔跑').hits;
  assert.deepEqual([hit.term, hit.level, hit.risk], ['皮卡丘', 'suspect', ['A.3.1']]);
  assert.deepEqual(marks('超人气餐厅'), []);
  assert.deepEqual(marks('a woman in a one piece swimsuit'), []);
  assert.deepEqual(marks('她一巴掌扇向那个胖女人', { modelId:'seedance-2.0' }).map(([, level]) => level), ['banned', 'banned', 'banned']);
  assert.deepEqual(marks('她一巴掌扇向他', { modelId:'gpt-image-2' }), []);
  assert.deepEqual(marks('伪造身份证的特写'), [['伪造身份证', 'suspect']]);
});

test('minors are marked on their own, and strictly when combined, on every model', () => {
  // Reported case: GPT Image 2.5 refused this prompt and nothing was marked.
  assert.deepEqual(marks('16岁的萝莉可爱少女', { modelId:'gpt-image-2.5' }), [['16岁', 'suspect'], ['萝莉', 'banned']]);
  assert.deepEqual(marks('一个十六岁的女孩', { modelId:'gpt-image-2.5' }), [['十六岁', 'suspect']]);
  assert.deepEqual(marks('a 16-year-old girl'), [['16-year-old', 'suspect']]);
  assert.deepEqual(marks('16岁少女穿着比基尼', { modelId:'gpt-image-2.5' }), [['16岁', 'banned'], ['比基尼', 'banned']]);
  assert.deepEqual(marks('小学生穿着比基尼', { modelId:'minimax-h3' }), [['小学生', 'banned'], ['比基尼', 'banned']]);
  // Adult ages and family roles stay quiet.
  for (const prompt of ['二十六岁的女白领', '26岁的女白领', '我十八岁时卖过果干', '四十五岁的男人', '右侧幼女（粉色亮片短裙）', '小学生在操场跑步'])
    assert.deepEqual(marks(prompt, { modelId:'seedance-2.0' }), [], prompt);
});

test('clothing listed to be left out is marked for Midjourney, while describing clothing stays quiet', () => {
  const midjourney = { modelId:'midjourney' };
  const prompt = 'A scholar in old cotton clothes --no shiny silk, modern clothes, cropped feet --ar 16:9 --v 8.2';
  const [hit, ...rest] = scanPromptRisk(prompt, midjourney).hits;
  assert.deepEqual(rest, []);
  assert.equal(hit.level, 'suspect');
  assert.equal(hit.start, prompt.indexOf('modern clothes') + 'modern '.length);
  // The rule ends at the next parameter and needs a real --no.
  assert.deepEqual(marks('portrait --no text --ar 16:9 clothes', midjourney), []);
  for (const dashes of ['-', '---']) {
    const typed = prompt.replaceAll('--', dashes);
    assert.deepEqual(marks(typed, midjourney), marks(prompt, midjourney), dashes);
    assert.equal(scanPromptRisk(typed, midjourney).hits[0].start, typed.indexOf('modern clothes') + 'modern '.length, dashes);
  }
  assert.deepEqual(marks('there is no modern clothing here', midjourney), []);
  // The separate box lists only things to leave out.
  assert.deepEqual(marks('modern clothing, text', { ...midjourney, excluded:true }), [['clothing', 'suspect']]);
  assert.deepEqual(marks('现代衣服', { ...midjourney, excluded:true }), [['衣服', 'suspect']]);
  // Other models read the text as a whole.
  assert.deepEqual(marks(prompt, { modelId:'seedream-5.0' }), []);
});

test('public word lists add clear terms without the everyday words that make them noisy', () => {
  const midjourney = { modelId:'midjourney' };
  assert.deepEqual(marks('脱光她的衣服，露出赤裸全身', midjourney), [['脱光', 'banned'], ['赤裸全身', 'banned']]);
  assert.deepEqual(marks('a scantily clad dancer', midjourney), [['scantily clad', 'suspect']]);
  assert.deepEqual(marks('a scantily clad dancer', { modelId:'gpt-image-2' }), []);
  for (const prompt of ['thick fur on a big chest, bare forearms, crotch seam, exposed gears', 'full body view, cropped feet, high collar', '挣脱光芒，摆脱光环', '赤裸双脚走在沙滩上']) {
    assert.deepEqual(marks(prompt, midjourney), [], prompt);
  }
  assert.deepEqual(marks('暴风强暴雨中的牛肉棒摊位，旁边是酒精液体', { modelId:'seedance-2.0' }), []);
});

test('an unknown group scope is refused', () => {
  const lexicon = JSON.parse(readFileSync(promptRiskLexiconPath, 'utf8'));
  lexicon.groups.at(-1).scope = 'everywhere';
  assert.ok(validatePromptRiskLexicon(lexicon).some(problem => /scope 无效/.test(problem)));
});

test('words dropped on submission are not warned about, anything else still is', () => {
  const options = { modelId:'midjourney', autoFix:true };
  assert.deepEqual(marks('a scholar --no silk, modern clothes, text --ar 16:9', options), []);
  assert.deepEqual(marks('modern clothing, text', { ...options, excluded:true }), []);
  assert.deepEqual(marks('modern clothing, clothes', { ...options, excluded:true }), [['clothes', 'suspect']]);
  assert.deepEqual(marks('all clothes', { ...options, excluded:true }), [['clothes', 'suspect']]);
  assert.deepEqual(marks('脱光她的衣服', options), [['脱光', 'banned']]);
});
