// Styled dropdowns. The native <select> stays in the form as the source of
// truth (value, change events, form.reset); this only replaces how it looks
// and how it is picked.
import { icon } from './icons.js?v=1';

const SEARCH_THRESHOLD = 8;
const controls = new Map();

const visibleOptions = select => [...select.options].filter(option => !option.hidden && !option.disabled);

function closeAll(except = null) {
  for (const control of controls.values()) if (control !== except) control.close();
}

function enhance(select) {
  if (controls.has(select)) return;
  const wrap = document.createElement('div');
  wrap.className = `dropdown${select.dataset.size === 'field' ? ' is-field' : ''}`;
  select.replaceWith(wrap);
  select.classList.add('dropdown-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  const label = select.getAttribute('aria-label') || '';
  const listId = `dropdown-${controls.size + 1}`;
  wrap.innerHTML = `<button class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="${listId}" aria-label="${label}">
      <span class="dropdown-value"></span>${icon('chevronDown', { className:'dropdown-chevron' })}
    </button>
    <div class="dropdown-panel" hidden>
      <label class="dropdown-search" hidden>${icon('search')}<input type="text" placeholder="搜索" autocomplete="off" aria-label="搜索${label}"></label>
      <ul class="dropdown-list" role="listbox" id="${listId}" aria-label="${label}" tabindex="-1"></ul>
      <p class="dropdown-empty" hidden>没有匹配的选项</p>
    </div>`;
  wrap.prepend(select);
  const trigger = wrap.querySelector('.dropdown-trigger');
  const panel = wrap.querySelector('.dropdown-panel');
  const search = wrap.querySelector('.dropdown-search');
  const input = search.querySelector('input');
  const list = wrap.querySelector('.dropdown-list');
  const empty = wrap.querySelector('.dropdown-empty');
  let active = -1;

  const sync = () => {
    const option = select.selectedOptions[0];
    trigger.querySelector('.dropdown-value').textContent = option ? option.textContent : '';
    trigger.classList.toggle('has-value', Boolean(select.value));
  };
  const items = () => [...list.querySelectorAll('[role="option"]')];
  const highlight = index => {
    const all = items();
    if (!all.length) { active = -1; return; }
    active = (index + all.length) % all.length;
    all.forEach((item, position) => item.classList.toggle('is-active', position === active));
    all[active].scrollIntoView({ block:'nearest' });
    list.setAttribute('aria-activedescendant', all[active].id);
  };
  const renderList = () => {
    const query = input.value.trim().toLowerCase();
    const options = visibleOptions(select).filter(option => !query || option.textContent.toLowerCase().includes(query));
    list.innerHTML = options.map((option, index) => `<li role="option" id="${listId}-${index}" data-value="${option.value.replace(/"/g, '&quot;')}" aria-selected="${option.selected}">
        <span></span>${icon('check', { className:'dropdown-check' })}</li>`).join('');
    items().forEach((item, index) => { item.querySelector('span').textContent = options[index].textContent; });
    empty.hidden = options.length > 0;
    highlight(Math.max(0, options.findIndex(option => option.selected)));
  };
  const control = {
    open() {
      closeAll(control);
      if (!panel.hidden) return;
      search.hidden = visibleOptions(select).length <= SEARCH_THRESHOLD;
      input.value = '';
      panel.hidden = false;
      wrap.classList.add('is-open');
      // Open upwards when there is no room below (e.g. near the bottom of a dialog).
      const room = window.innerHeight - trigger.getBoundingClientRect().bottom;
      wrap.classList.toggle('opens-up', room < 280 && trigger.getBoundingClientRect().top > room);
      trigger.setAttribute('aria-expanded', 'true');
      renderList();
      (search.hidden ? list : input).focus({ preventScroll:true });
    },
    close({ focus = false } = {}) {
      if (panel.hidden) return;
      panel.hidden = true;
      wrap.classList.remove('is-open', 'opens-up');
      trigger.setAttribute('aria-expanded', 'false');
      if (focus) trigger.focus();
    },
    choose(value) {
      const changed = select.value !== value;
      select.value = value;
      sync();
      control.close({ focus:true });
      if (changed) select.dispatchEvent(new Event('change', { bubbles:true }));
    },
    sync,
  };
  controls.set(select, control);

  trigger.addEventListener('click', () => (panel.hidden ? control.open() : control.close()));
  trigger.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); control.open(); }
  });
  list.addEventListener('click', event => {
    const item = event.target.closest('[role="option"]');
    if (item) control.choose(item.dataset.value);
  });
  list.addEventListener('pointermove', event => {
    const item = event.target.closest('[role="option"]');
    if (item) highlight(items().indexOf(item));
  });
  input.addEventListener('input', renderList);
  panel.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); highlight(active + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); highlight(active - 1); }
    else if (event.key === 'Enter') { event.preventDefault(); const item = items()[active]; if (item) control.choose(item.dataset.value); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); control.close({ focus:true }); }
    else if (event.key === 'Tab') control.close();
  });
  select.addEventListener('change', sync);
  select.form?.addEventListener('reset', () => setTimeout(sync));
  // Options are refilled when keys or models load.
  new MutationObserver(sync).observe(select, { childList:true, subtree:true, characterData:true });
  sync();
}

/** Replaces every <select> under root with a styled dropdown. */
export function enhanceSelects(root = document) {
  root.querySelectorAll('select').forEach(enhance);
}

/** Call after setting select.value from code. */
export function syncSelects(root = document) {
  root.querySelectorAll('select').forEach(select => controls.get(select)?.sync());
}

document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.dropdown')) closeAll();
});
window.addEventListener('resize', () => closeAll());
