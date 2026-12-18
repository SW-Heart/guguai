// GuGu AI 客户端下载入口：开放平台的顶栏、登录页和概览页共用。
// 很多人注册开放平台其实是想直接创作，这里把他们引到客户端。
import { icon } from './icons.js?v=2';

const PLATFORMS = Object.freeze({
  mac:{ label:'下载 macOS 版', note:'macOS · Apple Silicon', short:'macOS 版' },
  windows:{ label:'下载 Windows 版', note:'Windows · x64', short:'Windows 版' },
});
const DISMISS_KEY = 'gugu-api-creator-card-hidden';
let websiteUrl = 'https://guguai.xyz';

const detected = String(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '');
const isPhone = /iphone|ipad|android|mobile/i.test(detected) || /iphone|ipad|android/i.test(navigator.userAgent || '');
/** The computer this page is open on, or '' when it cannot be told (or is a phone). */
export const preferredPlatform = isPhone ? '' : /mac/i.test(detected) ? 'mac' : /win/i.test(detected) ? 'windows' : '';
// The matching installer comes first; an unknown computer keeps macOS first.
const orderedPlatforms = () => (preferredPlatform === 'windows' ? ['windows', 'mac'] : ['mac', 'windows']);
const downloadHref = platform => `/downloads/${platform}`;

function optionHtml(platform, primary) {
  const item = PLATFORMS[platform];
  return `<a class="client-option${primary ? ' is-primary' : ''}" href="${downloadHref(platform)}" data-client-download="${platform}">
    ${icon('download')}<span><b>${item.label}</b><small>${item.note}</small></span></a>`;
}

function popoverHtml() {
  const [first, second] = orderedPlatforms();
  return `<div class="client-head"><img src="/favicon.svg?v=1" alt="" width="36" height="36"><div><b>GuGu AI 客户端</b><span>不用写代码，直接创作图片和视频</span></div></div>
    <div class="client-options">${optionHtml(first, Boolean(preferredPlatform))}${optionHtml(second, false)}</div>
    ${isPhone ? '<p class="client-tip">客户端需要在电脑上安装使用</p>' : ''}
    <div class="client-foot"><span>当前账号可直接登录，积分通用</span><a class="text-button" data-client-site href="${websiteUrl}/" target="_blank" rel="noopener">访问官网</a></div>`;
}

function setMenu(open) {
  const popover = document.getElementById('clientPopover');
  const button = document.getElementById('clientButton');
  if (!popover || !button) return;
  popover.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open) popover.querySelector('a')?.focus();
}
export const closeClientMenu = () => setMenu(false);

// The overview card only stands out for accounts that have not started using
// the API; developers see the one-line hint in the page description instead.
export function updateCreatorCard({ apiInUse }) {
  const card = document.getElementById('creatorCard');
  if (!card) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem(DISMISS_KEY) === '1'; } catch { /* storage may be blocked */ }
  card.hidden = apiInUse || dismissed;
}

function renderCreatorCard() {
  const card = document.getElementById('creatorCard');
  if (!card) return;
  const [first, second] = orderedPlatforms();
  card.innerHTML = `<img class="creator-logo" src="/favicon.svg?v=1" alt="" width="48" height="48">
    <div class="creator-copy"><h2>想直接生成图片和视频？</h2><p>GuGu AI 客户端不用写代码：对话写剧本、生成画面和视频，一直做到完整短片。用当前账号登录，积分直接通用。${isPhone ? '客户端需要在电脑上安装使用。' : ''}</p></div>
    <div class="creator-actions">
      <a class="primary-button" href="${downloadHref(first)}" data-client-download="${first}">${icon('download')}${PLATFORMS[first].label}</a>
      <a class="secondary-button" href="${downloadHref(second)}" data-client-download="${second}">${PLATFORMS[second].short}</a>
      <a class="text-button" data-client-site href="${websiteUrl}/" target="_blank" rel="noopener">访问官网</a>
    </div>
    <button class="icon-button creator-close" type="button" data-action="hide-creator-card" aria-label="不再显示">${icon('x')}</button>`;
}

function renderLoginHint() {
  const box = document.getElementById('loginCreator');
  if (!box) return;
  const platform = preferredPlatform || 'mac';
  box.innerHTML = `<p><b>只想生成图片和视频？</b><span>下载 GuGu AI 客户端，不用写代码就能创作</span></p>
    <div class="login-creator-actions">
      <a class="secondary-button" href="${downloadHref(platform)}" data-client-download="${platform}">${icon('download')}${preferredPlatform ? PLATFORMS[platform].label : '下载客户端'}</a>
      <a class="secondary-button" data-client-site href="${websiteUrl}/" target="_blank" rel="noopener">访问官网</a>
    </div>`;
}

function applyWebsiteUrl(url) {
  websiteUrl = url.replace(/\/+$/, '');
  document.querySelectorAll('[data-client-site]').forEach(link => link.setAttribute('href', `${websiteUrl}/`));
}

export function initClientDownload() {
  const popover = document.getElementById('clientPopover');
  if (popover) popover.innerHTML = popoverHtml();
  renderCreatorCard();
  renderLoginHint();
  document.addEventListener('click', event => {
    if (event.target.closest('#clientButton')) { setMenu(document.getElementById('clientPopover').hidden); return; }
    if (event.target.closest('[data-action="open-client-menu"]')) { setMenu(true); return; }
    if (!event.target.closest('.client-menu')) closeClientMenu();
    if (event.target.closest('[data-client-download]')) closeClientMenu();
    if (event.target.closest('[data-action="hide-creator-card"]')) {
      try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* the card just hides for now */ }
      document.getElementById('creatorCard').hidden = true;
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.getElementById('clientPopover')?.hidden !== false) return;
    closeClientMenu();
    document.getElementById('clientButton')?.focus();
  });
  // Production links point to guguai.xyz; other environments use their own website address.
  fetch('/api/public/site-links', { cache:'no-store', credentials:'same-origin' })
    .then(response => (response.ok ? response.json() : null))
    .then(data => { if (typeof data?.websiteUrl === 'string' && /^https?:\/\//.test(data.websiteUrl)) applyWebsiteUrl(data.websiteUrl); })
    .catch(() => {});
}
