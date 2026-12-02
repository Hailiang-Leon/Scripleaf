'use strict';

const macDownloads = document.querySelectorAll('[data-macos-download]');

async function updateMacDownloads() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch('https://api.github.com/repos/Hailiang-Leon/Scripleaf/releases/latest', {
      cache: 'no-cache',
      signal: controller.signal,
    });
    if (!response.ok) return;
    const release = await response.json();
    const asset = release.assets.find(({ name, browser_download_url: url }) =>
      /^Scripleaf-.+-macos-arm64\.zip$/.test(name) &&
      url.startsWith('https://github.com/Hailiang-Leon/Scripleaf/releases/download/')
    );
    if (asset) {
      for (const link of macDownloads) link.href = asset.browser_download_url;
    }
  } catch {
    // Keep the known ZIP links when the release API cannot be reached.
  } finally {
    window.clearTimeout(timeout);
  }
}

const latestDownload = updateMacDownloads();
for (const link of macDownloads) {
  link.addEventListener('click', async (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    await latestDownload;
    window.location.assign(link.href);
  });
}

const demos = [
  {
    id: 'live',
    name: { en: 'Inline live preview', zh: '行内实时预览' },
    poster: 'live-preview.png',
    en: 'Move the caret into formatted text to reveal its Markdown markers.',
    zh: '将光标移到已格式化的文字中，就能看到对应的 Markdown 标记。',
  },
  {
    id: 'split',
    name: { en: 'Source and preview', zh: '源码与预览分栏' },
    poster: 'split-view.png',
    en: 'Change a value in Markdown and watch the table update beside it.',
    zh: '修改左侧 Markdown 中的数值，右侧表格会随之更新。',
  },
  {
    id: 'insert',
    name: { en: 'Quick insert', zh: '快捷插入' },
    poster: 'quick-insert.png',
    en: 'Type @ at the start of a line, then filter the menu to insert a table.',
    zh: '在行首输入 @，筛选菜单并插入表格。',
  },
];

const locale = document.querySelector('#locale');
const demoWindow = document.querySelector('#demo-window');
const demoImage = document.querySelector('#demo-image');
const demoCaption = document.querySelector('#demo-caption');
const demoName = document.querySelector('#demo-name');
const demoPosition = document.querySelector('#demo-position');
const demoDescription = document.querySelector('#demo-description');
const playButton = document.querySelector('#demo-play');
const nav = document.querySelector('nav');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const translations = Array.from(document.querySelectorAll('[data-zh], [data-alt-zh]'), (element) => ({
  element,
  children: Array.from(element.childNodes, (node) => node.cloneNode(true)),
  alt: element.getAttribute('alt'),
  href: element.getAttribute('href'),
}));

const languageUrl = new URL(window.location.href);
let language = languageUrl.searchParams.get('lang') === 'zh' ? 'zh' : 'en';
let selectedDemo = 0;
let playbackPreference;
let inView = false;
let timer;
let outgoingImage;
const unavailableAnimations = new Set();

function playbackEnabled() {
  return playbackPreference ?? !motion.matches;
}

function playbackActive() {
  return playbackEnabled() && inView && !document.hidden;
}

function updateDemo() {
  const demo = demos[selectedDemo];
  const animated = playbackActive() && !unavailableAnimations.has(demo.id);
  const source = animated ? `site-assets/${demo.id}.gif` : `screenshots/${demo.poster}`;
  if (demoImage.getAttribute('src') !== source) demoImage.setAttribute('src', source);
  demoImage.alt = demo[language];
  demoCaption.setAttribute('aria-live', playbackActive() ? 'off' : 'polite');
  demoName.textContent = demo.name[language];
  demoPosition.textContent = `${selectedDemo + 1} / ${demos.length}`;
  demoDescription.textContent = demo[language];
  playButton.textContent = language === 'zh'
    ? (playbackEnabled() ? '暂停' : '播放')
    : (playbackEnabled() ? 'Pause' : 'Play');
}

function refreshPlayback() {
  window.clearTimeout(timer);
  updateDemo();
  if (playbackActive()) timer = window.setTimeout(() => moveDemo(1), 5600);
}

function moveDemo(step) {
  outgoingImage?.remove();
  demoImage.getAnimations().forEach((animation) => animation.cancel());
  const slide = inView && !motion.matches && demoImage.complete && demoImage.naturalWidth;
  if (slide) {
    const previous = demoImage.cloneNode();
    previous.removeAttribute('id');
    previous.setAttribute('aria-hidden', 'true');
    demoWindow.append(previous);
    outgoingImage = previous;
    const options = { duration: 440, easing: 'ease-in-out' };
    previous.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${step * 100}%)` }], options)
      .onfinish = () => previous.remove();
    demoImage.animate([{ transform: `translateX(${-step * 100}%)` }, { transform: 'translateX(0)' }], options);
  }
  selectedDemo = (selectedDemo + step + demos.length) % demos.length;
  refreshPlayback();
}

function updateLanguage() {
  const chinese = language === 'zh';
  document.documentElement.lang = chinese ? 'zh-CN' : 'en';
  document.title = chinese ? 'Scripleaf — macOS Markdown 编辑器' : 'Scripleaf — Markdown editor for macOS';
  locale.textContent = chinese ? 'English' : '中文';
  locale.setAttribute('aria-label', chinese ? 'Switch to English' : '切换到简体中文');
  nav.setAttribute('aria-label', chinese ? '主导航' : 'Main navigation');
  for (const { element, children, alt, href } of translations) {
    const { zh, altZh, hrefZh } = element.dataset;
    if (zh) {
      if (chinese) element.textContent = zh;
      else element.replaceChildren(...children.map((node) => node.cloneNode(true)));
    }
    if (altZh) element.setAttribute('alt', chinese ? altZh : alt);
    if (hrefZh) element.setAttribute('href', chinese ? hrefZh : href);
  }
  updateDemo();
}

document.querySelector('#demo-previous').addEventListener('click', () => moveDemo(-1));
document.querySelector('#demo-next').addEventListener('click', () => moveDemo(1));
playButton.addEventListener('click', () => {
  playbackPreference = !playbackEnabled();
  refreshPlayback();
});

demoImage.addEventListener('error', () => {
  if (demoImage.getAttribute('src').endsWith('.gif')) {
    unavailableAnimations.add(demos[selectedDemo].id);
    updateDemo();
  }
});

const visibility = new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  refreshPlayback();
}, { threshold: 0.18 });
visibility.observe(demoWindow);
document.addEventListener('visibilitychange', refreshPlayback);
motion.addEventListener('change', refreshPlayback);

locale.addEventListener('click', () => {
  language = language === 'zh' ? 'en' : 'zh';
  if (language === 'zh') languageUrl.searchParams.set('lang', 'zh');
  else languageUrl.searchParams.delete('lang');
  languageUrl.hash = window.location.hash;
  history.replaceState(null, '', languageUrl);
  updateLanguage();
});

document.querySelector('#demo-controls').hidden = false;
demoPosition.hidden = false;
locale.hidden = false;
updateLanguage();
