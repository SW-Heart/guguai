import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onboardingPending } from '../lib/onboarding.mjs';
import { createAccountRepository } from '../repositories/accounts.mjs';
import { createOnboardingController, ONBOARDING_STEPS, onboardingWelcomeMarkup, placeTourCard } from '../public/features/onboarding/controller.js';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('only newly created user accounts are marked for the introduction', () => {
  const docs = [];
  const repository = createAccountRepository({
    sql:() => ({ get:() => undefined, run:values => docs.push(JSON.parse(values.docJson)) }), tx:run => run(), parseUserRow:row => row,
  });
  const base = { passwordHash:'x', createdAt:'2026-12-24T00:00:00.000Z' };
  repository.insertUser({ ...base, id:'1', username:'a', role:'user' });
  repository.insertUser({ ...base, id:'2', username:'b', role:'admin' });
  assert.deepEqual(docs.map(onboardingPending), [true, false]);
  assert.equal(onboardingPending({}), false);
  assert.equal(onboardingPending({ preferences:{ autoPromptRepair:false } }), false);
});

test('introduction card stays inside the window beside, below or over its target', () => {
  const card = { width:340, height:180 }, viewport = { width:1200, height:800 };
  const inside = place => assert.ok(place.left >= 16 && place.top >= 16 && place.left + 340 <= 1184 && place.top + 180 <= 784, JSON.stringify(place));
  const left = placeTourCard({ left:10, top:740, right:70, bottom:790 }, card, viewport);
  assert.equal(left.left, 86); inside(left);
  assert.equal(placeTourCard({ left:800, top:20, right:1190, bottom:700 }, card, viewport).left, 444);
  assert.equal(placeTourCard({ left:100, top:50, right:1190, bottom:100 }, card, viewport).top, 116);
  inside(placeTourCard({ left:4, top:4, right:1196, bottom:796 }, card, viewport));
});

// A small page stand-in: menu entries are only visible while the menu is open.
function harness({ onboarding, hidden = [], trial = {} }) {
  const dialogs = [], saved = [], user = { id:'u1', preferences:{ onboarding } };
  let menuOpen = false, welcomes = 0, helps = 0;
  const node = (shown = true) => ({ style:{}, focus() {}, scrollIntoView() {}, getBoundingClientRect:() => shown ? { left:10, top:100, right:60, bottom:150, width:50, height:50 } : { width:0, height:0 } });
  const root = {
    body:{ append:dialog => dialogs.push(dialog) },
    querySelector:selector => node(!hidden.includes(selector) && (menuOpen || !ONBOARDING_STEPS.find(step => step.target === selector)?.menu)),
    createElement:() => {
      const parts = new Map(), listeners = {};
      const dialog = { listeners, setAttribute() {}, showModal() { dialog.open = true; }, close() { dialog.open = false; }, remove() { dialogs.splice(dialogs.indexOf(dialog), 1); },
        addEventListener:(type, run) => { listeners[type] = run; },
        querySelector:selector => { if (!parts.has(selector)) parts.set(selector, node()); return parts.get(selector); } };
      return dialog;
    },
  };
  const controller = createOnboardingController({
    api:async (_url, options) => saved.push(JSON.parse(options.body)), getUser:() => user, setMenuOpen:open => { menuOpen = open; },
    onWelcome:() => { welcomes += 1; }, openHelp:() => { helps += 1; }, ...trial, root,
    view:{ innerWidth:1200, innerHeight:800, addEventListener() {}, removeEventListener() {} },
  });
  return { controller, dialogs, saved, press:selector => dialogs[0].querySelector(selector).onclick(), text:selector => dialogs[0].querySelector(selector).textContent, menuOpen:() => menuOpen, welcomes:() => welcomes, helps:() => helps };
}

test('a new user is walked through every feature and the account menu opens only when introduced', () => {
  const h = harness({ onboarding:true });
  assert.equal(h.controller.openForNewUser(), true);
  assert.equal(h.welcomes(), 1);
  h.press('[data-onboarding-start]');
  for (const step of ONBOARDING_STEPS) {
    assert.equal(h.text('#onboardingTourTitle'), step.title);
    assert.equal(h.menuOpen(), Boolean(step.menu));
    assert.deepEqual(h.saved, []);
    h.press('[data-tour-next]');
  }
  assert.equal(h.dialogs.length, 0);
  assert.equal(h.menuOpen(), false);
  assert.deepEqual(h.saved, [{ preferences:{ onboarding:false } }]);
  assert.equal(h.controller.openForNewUser(), false);
});

test('the introduction can be skipped at the welcome, midway, or with Escape', () => {
  for (const skip of [
    h => h.press('[data-onboarding-skip]'),
    h => h.dialogs[0].listeners.cancel({ preventDefault() {} }),
    h => { h.press('[data-onboarding-start]'); h.press('[data-tour-next]'); h.press('[data-tour-skip]'); },
    h => { h.press('[data-onboarding-start]'); h.dialogs[0].listeners.cancel({ preventDefault() {} }); },
  ]) {
    const h = harness({ onboarding:true });
    h.controller.openForNewUser();
    skip(h);
    assert.equal(h.dialogs.length, 0);
    assert.deepEqual(h.saved, [{ preferences:{ onboarding:false } }]);
    assert.equal(h.controller.openForNewUser(), false);
  }
});

test('a new user can enter a campaign code at the welcome, correct it, and go straight to creating', async () => {
  const claimed = [];
  let problem = '这个活动的名额已领完';
  const trial = { canClaimTrial:() => true, claimTrial:async code => { claimed.push(code); if (problem) throw new Error(problem); } };
  const h = harness({ onboarding:true, trial });
  h.controller.openForNewUser();
  const part = selector => h.dialogs[0].querySelector(selector);
  const enter = code => { part('#onboardingTrialCode').value = code; return part('[data-onboarding-trial]').onsubmit({ preventDefault() {} }); };
  await enter('?');
  assert.match(part('#onboardingTrialFeedback').textContent, /有效的活动码/);
  await enter(' xhs2026 ');
  assert.equal(part('#onboardingTrialFeedback').textContent, problem);
  assert.equal(part('[data-onboarding-claim]').disabled, false);
  problem = '';
  await enter('XHS2026');
  assert.deepEqual(claimed, ['XHS2026', 'XHS2026']);
  assert.equal(h.dialogs.length, 0);
  assert.deepEqual(h.saved, [{ preferences:{ onboarding:false } }]);
  assert.match(onboardingWelcomeMarkup({ trial:true }), /活动码/);
  assert.doesNotMatch(onboardingWelcomeMarkup() + onboardingWelcomeMarkup({ replay:true }), /活动码/);
});

test('existing users only see it from the menu, where the written guide is also offered', () => {
  const h = harness({ onboarding:false });
  assert.equal(h.controller.openForNewUser(), false);
  h.controller.openWelcome();
  h.press('[data-onboarding-help]');
  assert.equal(h.helps(), 1);
  h.controller.openWelcome();
  h.press('[data-onboarding-start]');
  h.press('[data-tour-skip]');
  assert.equal(h.dialogs.length, 0);
  assert.deepEqual(h.saved, []);
});

test('missing entries are left out, a hidden sidebar postpones it, and sign-out closes it unseen', () => {
  const h = harness({ onboarding:true, hidden:['#modelPriceButton'] });
  h.controller.openForNewUser();
  h.press('[data-onboarding-start]');
  assert.equal(h.text('.onboarding-count'), `1 / ${ONBOARDING_STEPS.length - 1}`);
  h.controller.reset();
  assert.equal(h.dialogs.length, 0);
  assert.deepEqual(h.saved, []);
  const inProject = harness({ onboarding:true, hidden:[ONBOARDING_STEPS[0].target] });
  assert.equal(inProject.controller.openForNewUser(), false);
  assert.deepEqual(inProject.saved, []);
});

test('introduced entries, menu item and versioned files exist, and the guide never acts for the user', () => {
  const html = read('public/index.html'), app = read('public/app.js'), source = read('public/features/onboarding/controller.js');
  for (const step of ONBOARDING_STEPS) {
    const last = step.target.split(' ').at(-1);
    const token = last.startsWith('#') ? `id="${last.slice(1)}"` : last.startsWith('.') ? `class="${last.slice(1)}"` : last.slice(1, -1);
    assert.ok(html.includes(token), step.target);
  }
  const menu = html.slice(html.indexOf('id="accountMenu"'), html.indexOf('id="logoutButton"'));
  assert.ok(menu.includes('id="onboardingButton"') && menu.includes('id="feedbackButton"'));
  assert.ok(html.includes('/styles/onboarding.css?v=2'));
  assert.ok(html.includes('/app.js?v=715'));
  assert.ok(app.includes('./features/onboarding/controller.js?v=2'));
  assert.doesNotMatch(source, /navigate|\.click\(\)/);
  assert.doesNotMatch(onboardingWelcomeMarkup() + JSON.stringify(ONBOARDING_STEPS), /提示词|Prompt|[→↗]/);
});
