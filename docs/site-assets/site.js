'use strict';

const demos = {
  live: {
    poster: 'live-preview.png',
    en: 'Move the caret into formatted text to reveal its Markdown markers.',
    zh: '将光标移到已格式化的文字中，就能看到对应的 Markdown 标记。',
  },
  split: {
    poster: 'split-view.png',
    en: 'Change a value in Markdown and watch the table update beside it.',
    zh: '修改左侧 Markdown 中的数值，右侧表格会随之更新。',
  },
  insert: {
    poster: 'quick-insert.png',
    en: 'Type @ at the start of a line, then filter the menu to insert a table.',
    zh: '在行首输入 @，筛选菜单并插入表格。',
  },
};

const locale = document.querySelector('#locale');
const demoOptions = document.querySelector('#demo-options');
const optionButtons = Array.from(demoOptions.querySelectorAll('button'));
const demoImage = document.querySelector('#demo-image');
const demoDescription = document.querySelector('#demo-description');
const playButton = document.querySelector('#demo-play');
const nav = document.querySelector('nav');
const translations = Array.from(document.querySelectorAll('[data-zh], [data-alt-zh]'), (element) => ({
  element,
  children: Array.from(element.childNodes, (node) => node.cloneNode(true)),
  alt: element.getAttribute('alt'),
  href: element.getAttribute('href'),
}));

const languageUrl = new URL(window.location.href);
let language = languageUrl.searchParams.get('lang') === 'zh' ? 'zh' : 'en';
let selectedDemo = 'live';
let isPlaying = false;

function updateDemo() {
  const demo = demos[selectedDemo];
  const source = isPlaying ? `site-assets/${selectedDemo}.gif` : `screenshots/${demo.poster}`;
  if (demoImage.getAttribute('src') !== source) demoImage.setAttribute('src', source);
  demoImage.alt = demo[language];
  demoDescription.textContent = demo[language];
  playButton.textContent = language === 'zh'
    ? (isPlaying ? '停止播放' : '播放演示')
    : (isPlaying ? 'Stop demo' : 'Play demo');
  for (const button of optionButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.demo === selectedDemo));
  }
}

function updateLanguage() {
  const chinese = language === 'zh';
  document.documentElement.lang = chinese ? 'zh-CN' : 'en';
  document.title = chinese ? 'Scripleaf — macOS Markdown 编辑器' : 'Scripleaf — Markdown editor for macOS';
  locale.textContent = chinese ? 'English' : '中文';
  locale.setAttribute('aria-label', chinese ? 'Switch to English' : '切换到简体中文');
  nav.setAttribute('aria-label', chinese ? '主导航' : 'Main navigation');
  demoOptions.setAttribute('aria-label', chinese ? '选择演示' : 'Choose a demo');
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

for (const button of optionButtons) {
  button.addEventListener('click', () => {
    if (selectedDemo === button.dataset.demo) return;
    selectedDemo = button.dataset.demo;
    isPlaying = false;
    updateDemo();
  });
}

playButton.addEventListener('click', () => {
  isPlaying = !isPlaying;
  updateDemo();
});

demoImage.addEventListener('error', () => {
  if (isPlaying) {
    isPlaying = false;
    updateDemo();
  }
});

locale.addEventListener('click', () => {
  language = language === 'zh' ? 'en' : 'zh';
  if (language === 'zh') languageUrl.searchParams.set('lang', 'zh');
  else languageUrl.searchParams.delete('lang');
  languageUrl.hash = window.location.hash;
  history.replaceState(null, '', languageUrl);
  updateLanguage();
});

playButton.removeAttribute('aria-pressed');
playButton.hidden = false;
locale.hidden = false;
updateLanguage();
