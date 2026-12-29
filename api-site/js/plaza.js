// Model cards of the plaza, drawn the same way by the browser and the server.
import { escapeHtml, formatNumber, lowestPrice, modelFacts, modelLogoHtml, modelModeText, typeLabel } from './core.js?v=11';
import { icon } from './icons.js?v=2';

export function modelCard(model) {
  const price = lowestPrice(model);
  const facts = modelFacts(model);
  return `<article class="model-card" data-type="${model.type}">
    <header class="model-card-head">
      ${modelLogoHtml(model)}
      <div class="model-card-title"><h2>${escapeHtml(model.name)}</h2><span>${escapeHtml(typeLabel(model.type))} · ${escapeHtml(modelModeText(model))}</span></div>
    </header>
    <p class="model-card-desc">${escapeHtml(model.description || `${typeLabel(model.type)}生成模型`)}</p>
    <dl class="model-facts">${facts.map(fact => `<div>${icon(fact.icon)}<dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd></div>`).join('')}</dl>
    <footer class="model-card-foot">
      <div class="model-price">${price ? `<b>${formatNumber(price.credits, 4)}</b><span>积分 / ${escapeHtml(price.unit)}${price.from ? ' 起' : ''}</span>` : '<span>暂无价格</span>'}</div>
      <button class="model-id" type="button" data-copy="${escapeHtml(model.id)}" aria-label="复制模型 ID ${escapeHtml(model.id)}" title="复制模型 ID"><code>${escapeHtml(model.id)}</code>${icon('copy')}</button>
    </footer>
    <a class="model-card-link" href="/docs/models/${escapeHtml(model.id)}" data-model-open="${escapeHtml(model.id)}">查看 ${escapeHtml(model.name)} 的价格与调用示例</a>
  </article>`;
}
