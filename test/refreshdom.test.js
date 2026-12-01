const fs = require('node:fs');
const path = require('node:path');

async function testRefresh() {
  const checks = [];
  const $ = id => document.getElementById(id);
  const ok = (value, label) => checks.push((value ? 'PASS ' : 'FAIL ') + label);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const countWords = MD.countWords;
  const heading = () => document.querySelector('#outline .outline-item');
  let counts = 0;
  function insert(text) { document.execCommand('insertText', false, text); }

  try {
    await sleep(550);
    MD.countWords = text => { counts++; return countWords(text); };
    Editor.load('# 原标题\n\n正文', '/ws/test.md', 'test.md');
    const prior = heading();
    Editor.enterEdit(1, 2);
    window.nativeRefresh.length = 0;
    counts = 0;
    insert('新');
    insert('字');
    insert('句');
    ok(counts === 0 && heading() === prior, '正文输入先完成，字数稍后更新，大纲保留原有节点');
    ok(window.nativeRefresh.map(entry => entry[0]).join(',') === 'title,document,status' &&
      window.nativeRefresh[2][1] === true, '第一笔编辑立即通知已修改状态，后续输入没有重复桥接');
    await sleep(220);
    ok(counts === 1 && parseInt($('sb-count').textContent, 10) === countWords(Editor.getValue()).words,
      '连续输入合并成一次字数更新');

    Editor.enterEdit(0, Editor.getRaw(0).length);
    insert('改');
    ok(heading() !== prior && heading().textContent.includes('原标题改'), '正在改的标题立即更新大纲');
    $('sb-count').click();
    ok(+$('wc-words').textContent === countWords(Editor.getValue()).words, '打开统计面板立即得到当前字数');
    $('sb-count').click();

    Editor.load('另一篇', '/ws/other.md', 'other.md');
    ok(!heading() && parseInt($('sb-count').textContent, 10) === 3, '切换文稿立即显示新文稿的字数和大纲');
    ok(window.nativeRefresh.some(entry => entry[0] === 'status' && entry[2] === '/ws/other.md'),
      '文稿路径变化仍同步给原生');
  } catch (error) {
    checks.push('FAIL ' + error.stack);
  } finally {
    MD.countWords = countWords;
  }
  window.__report = 'REFRESH ' + checks.filter(check => check.startsWith('PASS ')).length +
    '/' + checks.length + '\n' + checks.join('\n');
}

const app = path.join(__dirname, '..', 'app');
const source = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const output = path.join(app, '__refresh_harness.html');
fs.writeFileSync(output, source.replace('</body>', () =>
  '<script>localStorage.setItem("scripleaf.prefs", JSON.stringify({autosave:false}));' +
  'window.nativeRefresh = []; const noop = () => Promise.resolve(null);' +
  'const record = name => (...args) => { nativeRefresh.push([name, ...args]); return noop(); };' +
  'window.Bridge = {available:true,ready:noop,listThemes:noop,setFile:noop,' +
  'status:record("status"),setTitle:record("title"),docState:record("document")};' +
  'window.addEventListener("load", ' + testRefresh + ');</script>\n</body>'));
console.log('harness →', output);
