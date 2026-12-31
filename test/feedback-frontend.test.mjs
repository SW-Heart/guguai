import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FEEDBACK_CATEGORIES, feedbackContentError, feedbackHistoryMarkup } from '../public/features/feedback/controller.js';
import { FEEDBACK_CATEGORIES as SERVER_CATEGORIES, FEEDBACK_MAX_LENGTH, FEEDBACK_MIN_LENGTH } from '../lib/feedback.mjs';

test('feedback dialog categories and limits match the server', () => {
  assert.deepEqual(Object.fromEntries(FEEDBACK_CATEGORIES.map(item => [item.value, item.label])), SERVER_CATEGORIES);
  assert.match(feedbackContentError(''), /写下/);
  assert.match(feedbackContentError('a'.repeat(FEEDBACK_MIN_LENGTH - 1)), /至少/);
  assert.equal(feedbackContentError('a'.repeat(FEEDBACK_MIN_LENGTH)), '');
  assert.match(feedbackContentError('a'.repeat(FEEDBACK_MAX_LENGTH + 1)), /不能超过/);
});

test('my feedback history escapes user text and shows replies', () => {
  const html = feedbackHistoryMarkup([{ category: 'model', content: '<img src=x onerror=alert(1)>', status: 'planned', replied: true, createdAt: '2026-12-03T08:00:00.000Z' }]);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.match(html, /模型需求/);
  assert.match(html, /已采纳/);
  assert.match(html, /消息通知中查看/);
  assert.match(feedbackHistoryMarkup([]), /还没有提交过/);
});

test('feedback entry is wired into the account menu and versioned imports', async () => {
  const [html, app, admin, adminHtml] = await Promise.all(['public/index.html', 'public/app.js', 'public/guguadmin.js', 'public/guguadmin.html'].map(file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));
  const menu = html.slice(html.indexOf('id="accountMenu"'), html.indexOf('id="logoutButton"'));
  assert.ok(menu.includes('id="feedbackButton"'));
  assert.ok(menu.indexOf('id="feedbackButton"') < menu.indexOf('id="accountSettingsButton"'));
  assert.ok(html.includes('id="feedbackDialog"'));
  assert.ok(html.includes('/app.js?v=718'));
  assert.ok(html.includes('/styles.css?v=471'));
  assert.ok(app.includes("./features/feedback/controller.js?v=1"));
  assert.ok(adminHtml.includes('/guguadmin.js?v=128'));
  assert.ok(adminHtml.includes('/guguadmin.css?v=46'));
  assert.ok(adminHtml.includes('data-view="feedback"'));
  assert.ok(admin.includes('feedback: loadFeedback'));
});

test('admin sidebar shows open issue count on the issues entry', async () => {
  const [admin, adminHtml] = await Promise.all(['public/guguadmin.js', 'public/guguadmin.html'].map(file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));
  const nav = adminHtml.slice(adminHtml.indexOf('data-view="issues"'), adminHtml.indexOf('data-view="logs"'));
  assert.ok(nav.includes('class="nav-badge" data-issue-open hidden'));
  assert.ok(admin.includes("/api/admin/error-issues/open-count"));
  assert.ok(admin.includes('void refreshIssueBadge();'));
});

test('generic segmented handler does not take over feedback category buttons', async () => {
  const [html, app] = await Promise.all(['public/index.html', 'public/app.js'].map(file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));
  assert.match(html, /id="feedbackCategories" class="segmented[^"]*"(?![^>]*data-select)/);
  assert.ok(app.includes("$$('.segmented[data-select]').forEach"));
  assert.ok(!app.includes("$$('.segmented').forEach"));
});

test('a late close event from the previous admin dialog does not dismiss the reply dialog', async () => {
  const admin = await readFile(new URL('../public/guguadmin.js', import.meta.url), 'utf8');
  const source = admin.match(/\$\('#adminDialog'\)\.addEventListener\('close', (event => \{.*\})\);/)?.[1];
  assert.ok(source);
  let finished = 0;
  const onClose = new Function('adminDialogResolver', 'finishAdminDialog', `return ${source}`)(() => {}, () => { finished += 1; });
  onClose({ currentTarget: { open: true } });
  assert.equal(finished, 0);
  onClose({ currentTarget: { open: false } });
  assert.equal(finished, 1);
});
