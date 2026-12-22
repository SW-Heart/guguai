// Homepage film player, product film chapters and the copy-link button for phones.
export function initWorkPlayer({ document: doc }) {
  const player = doc.querySelector('[data-player]');
  const openers = [...doc.querySelectorAll('[data-work-open]')];
  if (!player || !openers.length) return;
  const video = player.querySelector('[data-player-video]');
  const title = player.querySelector('[data-player-title]');
  openers.forEach(opener => opener.addEventListener('click', () => {
    title.textContent = opener.dataset.title;
    video.poster = opener.dataset.poster;
    video.src = opener.dataset.src;
    player.showModal();
    video.play()?.catch?.(() => {});
  }));
  player.querySelector('[data-player-close]').addEventListener('click', () => player.close());
  player.addEventListener('click', event => { if (event.target === player) player.close(); });
  // Dropping the source also stops the download of a film nobody is watching.
  player.addEventListener('close', () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
}

export function initProductFilm({ document: doc }) {
  const section = doc.querySelector('[data-product-film]');
  const video = section?.querySelector('[data-film-video]');
  if (!video) return;
  const button = section.querySelector('[data-film-play]');
  const chapters = [...section.querySelectorAll('[data-film-chapter]')];
  const starts = chapters.map(chapter => Number(chapter.dataset.start) || 0);
  const render = () => {
    const time = Number(video.currentTime) || 0;
    const current = starts.reduce((found, start, index) => time >= start ? index : found, 0);
    chapters.forEach((chapter, index) => {
      const active = index === current;
      const end = starts[index + 1] ?? (Number(video.duration) || 0);
      const progress = active && end > starts[index] ? (time - starts[index]) / (end - starts[index]) : index < current ? 1 : 0;
      chapter.classList.toggle('is-active', active);
      if (active) chapter.setAttribute('aria-current', 'true');
      else chapter.removeAttribute('aria-current');
      chapter.style?.setProperty('--progress', String(Math.max(0, Math.min(1, progress))));
    });
  };
  const play = () => {
    button.hidden = true;
    video.controls = true;
    video.play()?.catch?.(() => {});
  };
  button.addEventListener('click', play);
  chapters.forEach((chapter, index) => chapter.addEventListener('click', () => {
    video.currentTime = starts[index];
    play();
    render();
  }));
  video.addEventListener('timeupdate', render);
  render();
}

export function initCopyLink({ document: doc, window: win }) {
  const platform = String(win.navigator.userAgent || '');
  if (!/iphone|ipad|android|mobile/i.test(platform)) return;
  doc.querySelectorAll('[data-copy-link]').forEach(button => {
    const label = button.querySelector('[data-copy-label]');
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        await win.navigator.clipboard.writeText('https://guguai.xyz/');
        label.textContent = '已复制，去电脑浏览器打开';
      } catch {
        label.textContent = '请在电脑打开 guguai.xyz';
      }
    });
  });
}
