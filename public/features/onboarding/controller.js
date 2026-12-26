import { redeemableCode } from '../credits/trial.js?v=1';

// 新手介绍：告诉新用户各个功能在哪里、能做什么。只介绍，不替用户切换页面或开始创作。
export const ONBOARDING_STEPS = Object.freeze([
  { target:'#appRail [data-route="agent"]', title:'创作', text:'和 GuGu 边聊边创作。想法、图片、视频和文稿都能放在同一张画布上整理。' },
  { target:'#appRail [data-route="drama"]', title:'项目', text:'所有画布和短剧都保存在这里。短剧工作台可以安排人物、场景和分镜，逐个镜头制作。' },
  { target:'#appRail [data-route="files"]', title:'文件库', text:'生成的作品和上传的素材都在这里，可以按类型筛选，也可以搜索文件名。' },
  { target:'#appRail .rail-group', title:'快速创作', text:'已经想好要做什么时，从这里直接生成图像、视频或音乐，自己选择模型和各项设置。' },
  { target:'#appRail [data-route="assistant"]', title:'通用助手', text:'日常问答、写文案、整理资料都可以找它，对话会保留下来，方便以后继续。' },
  { target:'#modelPriceButton', title:'实时模型价格', text:'每个模型的最新价格都在这里，创作前可以先比较。' },
  { target:'#appRail .rail-credit-card', title:'积分与充值', text:'生成作品会使用积分。这里显示剩余积分，点数字可以查看明细，点“充值”可以购买积分。' },
  { target:'#feedbackButton', menu:true, title:'建议与需求', text:'点头像打开账户菜单，就能告诉我们想要的功能或遇到的问题，也能查看处理进度。' },
  { target:'#onboardingButton', menu:true, title:'新手入门', text:'以后想再看一遍功能介绍，或查看图文教程，随时从这里打开。' },
]);

const trialMarkup = `<form class="onboarding-trial" data-onboarding-trial novalidate>
      <label for="onboardingTrialCode">有活动码？可领取 Midjourney 免费体验</label>
      <div><input id="onboardingTrialCode" type="text" maxlength="40" placeholder="请输入活动码" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="onboardingTrialFeedback"><button class="secondary-button" type="submit" data-onboarding-claim>领取</button></div>
      <p id="onboardingTrialFeedback" role="alert"></p>
    </form>`;

export function onboardingWelcomeMarkup({ replay = false, trial = false } = {}) {
  return `<div class="onboarding-welcome-card">
    <span class="brand-gem" aria-hidden="true"></span>
    <h2 id="onboardingWelcomeTitle">${replay ? '认识 GuGu AI' : '欢迎来到 GuGu AI'}</h2>
    <p>用一分钟了解各个功能在哪里、能做什么。</p>
    ${trial ? trialMarkup : ''}
    <footer><button class="secondary-button" type="button" data-onboarding-skip>${replay ? '关闭' : '跳过'}</button>${replay ? '<button class="secondary-button" type="button" data-onboarding-help>查看图文教程</button>' : ''}<button class="gradient-button" type="button" data-onboarding-start>开始了解</button></footer>
  </div>`;
}

// 介绍卡依次尝试放在目标的右、左、下、上方，都放不下时贴着窗口边缘显示。
export function placeTourCard(target, card, viewport, { gap = 16, margin = 16 } = {}) {
  const clamp = (value, max) => Math.max(margin, Math.min(value, Math.max(margin, max - margin)));
  const alignedTop = clamp(target.top, viewport.height - card.height);
  const alignedLeft = clamp(target.left, viewport.width - card.width);
  if (target.right + gap + card.width + margin <= viewport.width) return { left:target.right + gap, top:alignedTop };
  if (target.left - gap - card.width >= margin) return { left:target.left - gap - card.width, top:alignedTop };
  if (target.bottom + gap + card.height + margin <= viewport.height) return { left:alignedLeft, top:target.bottom + gap };
  if (target.top - gap - card.height >= margin) return { left:alignedLeft, top:target.top - gap - card.height };
  return { left:clamp(viewport.width, viewport.width - card.width), top:clamp(viewport.height, viewport.height - card.height) };
}

export function createOnboardingController({
  api, getUser, setMenuOpen, onWelcome = () => {}, openHelp = () => {}, canClaimTrial = () => false, claimTrial = async () => {}, root = document, view = globalThis.window,
} = {}) {
  let closeCurrent = null;
  let seenBy = null;

  // 看完或跳过都只记一次，之后不再自动出现。
  function markSeen() {
    const user = getUser();
    if (!user?.preferences?.onboarding) return;
    seenBy = user.id;
    user.preferences.onboarding = false;
    void Promise.resolve(api('/api/auth/profile', { method:'PATCH', body:JSON.stringify({ preferences:{ onboarding:false } }) }))
      .catch(error => console.warn('[onboarding] 介绍状态保存失败', error.message));
  }

  function mount(className, markup, label) {
    const dialog = root.createElement('dialog');
    dialog.className = className;
    dialog.setAttribute('aria-labelledby', label);
    dialog.innerHTML = markup;
    root.body.append(dialog);
    // 页面会在点击空白处时收起账户菜单，介绍菜单里的功能时要保持展开。
    dialog.addEventListener('click', event => event.stopPropagation());
    return dialog;
  }
  function unmount(dialog) {
    if (dialog.open) dialog.close();
    dialog.remove();
    closeCurrent = null;
  }

  const visible = selector => {
    const element = root.querySelector(selector);
    const rect = element?.getBoundingClientRect();
    return rect?.width && rect.height ? element : null;
  };

  function openWelcome({ replay = false } = {}) {
    if (closeCurrent) return false;
    const trial = !replay && canClaimTrial();
    const dialog = mount('onboarding-welcome', onboardingWelcomeMarkup({ replay, trial }), 'onboardingWelcomeTitle');
    const close = () => unmount(dialog);
    const skip = () => { close(); markSeen(); };
    closeCurrent = close;
    dialog.addEventListener('cancel', event => { event.preventDefault(); skip(); });
    dialog.querySelector('[data-onboarding-skip]').onclick = skip;
    if (replay) dialog.querySelector('[data-onboarding-help]').onclick = () => { close(); openHelp(); };
    if (trial) {
      const field = dialog.querySelector('#onboardingTrialCode'), claim = dialog.querySelector('[data-onboarding-claim]'), feedback = dialog.querySelector('#onboardingTrialFeedback');
      field.oninput = () => { feedback.textContent = ''; };
      dialog.querySelector('[data-onboarding-trial]').onsubmit = async event => {
        event.preventDefault();
        if (claim.disabled) return;
        const code = redeemableCode(field.value);
        if (!code) { feedback.textContent = '请输入有效的活动码'; field.focus(); return; }
        claim.disabled = true;
        claim.textContent = '领取中…';
        try {
          await claimTrial(code);
          // 领取成功后直接去生成图片，功能介绍可以随时从账户菜单打开。
          if (closeCurrent === close) skip();
        } catch (error) {
          feedback.textContent = error.message || '领取失败，请稍后再试';
          claim.disabled = false;
          claim.textContent = '领取';
        }
      };
    }
    const begin = dialog.querySelector('[data-onboarding-start]');
    begin.onclick = () => { close(); startTour(); };
    dialog.showModal();
    begin.focus();
    return true;
  }

  function openForNewUser() {
    const user = getUser();
    if (!user?.preferences?.onboarding || user.id === seenBy || !visible(ONBOARDING_STEPS[0].target) || !openWelcome()) return false;
    onWelcome();
    return true;
  }

  function startTour() {
    setMenuOpen(true);
    const steps = ONBOARDING_STEPS.filter(step => visible(step.target));
    setMenuOpen(false);
    if (!steps.length) return;
    const dialog = mount('onboarding-tour', `<div class="onboarding-spot" aria-hidden="true"></div><section class="onboarding-tip"><div aria-live="polite"><h2 id="onboardingTourTitle"></h2><p id="onboardingTourText"></p></div><footer><span class="onboarding-count"></span><button class="secondary-button" type="button" data-tour-skip>跳过</button><button class="secondary-button" type="button" data-tour-back>上一步</button><button class="gradient-button" type="button" data-tour-next></button></footer></section>`, 'onboardingTourTitle');
    dialog.setAttribute('aria-describedby', 'onboardingTourText');
    const find = selector => dialog.querySelector(selector);
    const spot = find('.onboarding-spot'), tip = find('.onboarding-tip'), next = find('[data-tour-next]'), back = find('[data-tour-back]'), skip = find('[data-tour-skip]');
    let index = 0;
    let settleTimer = 0;

    const position = () => {
      const rect = visible(steps[index].target)?.getBoundingClientRect();
      if (!rect) return;
      const viewport = { width:view.innerWidth, height:view.innerHeight };
      const pad = 5;
      const area = {
        left:Math.max(4, rect.left - pad), top:Math.max(4, rect.top - pad),
        right:Math.min(viewport.width - 4, rect.right + pad), bottom:Math.min(viewport.height - 4, rect.bottom + pad),
      };
      Object.assign(spot.style, { left:`${area.left}px`, top:`${area.top}px`, width:`${Math.max(0, area.right - area.left)}px`, height:`${Math.max(0, area.bottom - area.top)}px` });
      const place = placeTourCard(area, tip.getBoundingClientRect(), viewport);
      Object.assign(tip.style, { left:`${place.left}px`, top:`${place.top}px` });
    };
    const show = () => {
      const step = steps[index], last = index === steps.length - 1;
      setMenuOpen(Boolean(step.menu));
      find('#onboardingTourTitle').textContent = step.title;
      find('#onboardingTourText').textContent = step.text;
      find('.onboarding-count').textContent = `${index + 1} / ${steps.length}`;
      back.hidden = index === 0;
      skip.hidden = last;
      next.textContent = last ? '完成' : '下一步';
      visible(step.target)?.scrollIntoView({ block:'nearest', inline:'nearest' });
      position();
      // 账户菜单带有展开动画，停稳后再对齐一次。
      clearTimeout(settleTimer);
      if (step.menu) settleTimer = setTimeout(position, 220);
      next.focus({ preventScroll:true });
    };
    const close = () => {
      clearTimeout(settleTimer);
      view.removeEventListener('resize', position);
      setMenuOpen(false);
      unmount(dialog);
    };
    const end = () => { close(); markSeen(); };
    closeCurrent = close;
    skip.onclick = end;
    dialog.addEventListener('cancel', event => { event.preventDefault(); end(); });
    back.onclick = () => { index -= 1; show(); };
    next.onclick = () => { if (index === steps.length - 1) end(); else { index += 1; show(); } };
    view.addEventListener('resize', position);
    dialog.showModal();
    show();
  }

  return Object.freeze({ openForNewUser, openWelcome:() => openWelcome({ replay:true }), reset:() => closeCurrent?.() });
}
