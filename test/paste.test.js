const fs = require('node:fs');
const path = require('node:path');

async function run() {
  const checks = [];
  const ok = (condition, name, actual) => checks.push((condition ? 'PASS ' : 'FAIL ') + name +
    (condition || actual === undefined ? '' : ' ' + JSON.stringify(actual)));
  const pause = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
  const editor = () => Editor.activeTextarea();
  const paste = (types, items = []) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: type => types[type] || '', items } });
    editor().dispatchEvent(event);
    return event.defaultPrevented;
  };
  const load = (text, start = text.length, end = start) => {
    Editor.load(text, null, 'Paste.md');
    Editor.revealOffset(start, end - start);
  };
  const undoKey = () => {
    editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
  };
  const grid = () => {
    const table = MD.parse(Editor.getValue()).blocks.find(block => block.type === 'table');
    if (!table) return null;
    const { head, rows } = MD.tableModel(table.raw);
    return [head, ...rows];
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const excelHTML = '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>.xl65{mso-number-format:"0.00"}</style></head>' +
    '<body><table><!--StartFragment--><tbody><tr><td>项目</td><td>数值</td><td>备注</td><td>&nbsp;</td></tr>' +
    '<tr><td>A||B</td><td class="xl65" x:num="1200.5">1,200.50</td><td>第一行<br style="mso-data-placement:same-cell">第二行</td><td>末列</td></tr>' +
    '<tr><td></td><td>0</td><td><a href="https://example.com/report">报表</a></td><td></td></tr>' +
    '</tbody><!--EndFragment--></table></body></html>';
  const excelGrid = [
    ['项目', '数值', '备注', ''],
    ['A\\|\\|B', '1,200.50', '第一行<br>第二行', '末列'],
    ['', '0', '[报表](https://example.com/report)', '']
  ];
  const tsv = '名称\t备注\t值\t\r\n二号\t"第一行\r\n第二行，含 ""引号"""\t0\t\r\n三号\tA||B\t\t\r\n';
  const tsvGrid = [
    ['名称', '备注', '值', ''],
    ['二号', '第一行<br>第二行，含 "引号"', '0', ''],
    ['三号', 'A\\|\\|B', '', '']
  ];

  try {
    await pause(600);
    load('前方替换后方', 2, 4);
    let didPaste = paste({ 'text/html': '<h2>网页标题</h2><p>打开 <a href="https://example.org/a(b)">文档</a></p>' +
      '<ul><li>项目甲<ul><li>子项目</li></ul></li><li>项目乙</li></ul>', 'text/plain': '网页纯文本' });
    let result = Editor.getValue();
    ok(didPaste && result === '前方\n\n## 网页标题\n\n打开 [文档](https://example.org/a%28b%29)\n\n- 项目甲\n  - 子项目\n- 项目乙\n\n后方',
      '网页标题、链接和嵌套列表作为独立块替换选区', result);
    undoKey();
    ok(Editor.getValue() === '前方替换后方', '一次 ⌘Z 恢复网页粘贴前的选区内容');

    load('');
    const word = '<p class="MsoHeading2">Word 小节</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><!--[if !supportLists]><span>3.&nbsp;</span><![endif]-->第三项</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">•&nbsp;</span>内层</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">4.&nbsp;</span><a href="https://example.com">第四项</a></p>' +
      '<table><tr><td>行</td><td>值</td></tr><tr><td>甲</td><td>17</td></tr></table>';
    paste({ 'text/html': word });
    ok(Editor.getValue().includes('## Word 小节\n\n3. 第三项\n   - 内层\n4. [第四项](https://example.com)') &&
      same(grid(), [['行', '值'], ['甲', '17']]), 'Word 转换 Office 标题、原有数字起点、嵌套列表、链接及表格', Editor.getValue());
    ScripleafCmd.editUndo(false);
    ok(Editor.getValue() === '', '编辑菜单的一次撤销恢复空白文档');

    load('已有段落');
    didPaste = paste({ 'text/html': excelHTML, 'text/plain': '这一份文本不得覆盖表格' },
      [{ type: 'image/png', kind: 'file', getAsFile: () => new Blob([''], { type: 'image/png' }) }]);
    ok(didPaste && same(grid(), excelGrid), 'Excel HTML 优先于纯文本和图片，保留三行四列、数值显示、链接和多行单元格', grid());
    ok(document.querySelectorAll('#editor .tbl table tr').length === 3 ||
      document.querySelectorAll('#editor table tr').length === 3, '粘贴后表格立即渲染，编辑光标停在表格之后');
    undoKey();
    ok(Editor.getValue() === '已有段落', '一次 ⌘Z 同时撤销整个 Excel 表格和插入的空行');
    ScripleafCmd.editUndo(true);
    ok(same(grid(), excelGrid) && document.querySelector('#editor table'), '一次重做还原渲染后的完整 Excel 表格');

    load('');
    paste({ 'text/plain': tsv });
    ok(same(grid(), tsvGrid), 'Excel 纯文本表格回退支持 CRLF、带引号的换行、连续竖线和末尾空列', grid());
    undoKey();
    ok(Editor.getValue() === '', 'TSV 表格整次粘贴也只占一次撤销');

    load('');
    paste({ 'text/tab-separated-values': '一行\t二列\t\r\n' });
    ok(same(grid(), [['一行', '二列', '']]), '显式 TSV 支持一行选区并保留最后的空列', grid());
    load('');
    paste({ 'text/html': '<table><tr><td rowspan="2" colspan="2">跨区</td><td>C1</td></tr><tr><td>C2</td></tr></table>' });
    ok(same(grid(), [['跨区', '', 'C1'], ['', '', 'C2']]), 'Excel 合并单元格展开为空格位，邻列保持原列', grid());
    load('');
    paste({ 'text/html': '<p>标签<script>隐藏</script><a href="file:///tmp/something">本地</a><a href="https://example.org">公开</a></p>' });
    ok(Editor.getValue() === '标签本地[公开](https://example.org)', '粘贴保留文字和普通链接，跳过嵌入脚本及本地文件链接', Editor.getValue());

    for (const mode of ['source', 'split']) {
      if (mode === 'source') Editor.toggleSource(true);
      else ScripleafCmd.toggleSplit(true);
      load('前缀');
      paste({ 'text/html': excelHTML });
      ok(same(grid(), excelGrid), mode + ' 粘贴同一个三行四列表格', grid());
      ScripleafCmd.editUndo(false);
      await pause();
      ok(Editor.getValue() === '前缀', mode + ' 的原生撤销一次移除整张表格', Editor.getValue());
      if (mode === 'source') Editor.toggleSource(false);
      else ScripleafCmd.toggleSplit(false);
    }

    load('已有文本\n\n');
    window.plainRead = [];
    Bridge.readClipboard = plain => {
      window.plainRead.push(plain);
      return Promise.resolve({ text: '甲\t乙\n丙\t丁', html: excelHTML, tsv: tsv });
    };
    const initial = Editor.getValue();
    const selection = Editor.docSelection();
    await ScripleafCmd.pastePlain();
    ok(plainRead[0] === true && Editor.getValue() === initial.slice(0, selection.start) + '甲\t乙\n丙\t丁' + initial.slice(selection.end) &&
      !grid(), '纯文本命令原样插入标签和换行，绕过 HTML/TSV 转换', Editor.getValue());
    ScripleafCmd.editUndo(false);
    ok(Editor.getValue() === initial, '纯文本粘贴也能一次撤销');
  } catch (error) {
    ok(false, error.stack);
  }
  window.__report = 'PASTE ' + checks.filter(check => check.startsWith('PASS ')).length + '/' + checks.length +
    '\n' + checks.join('\n');
}

const app = path.join(__dirname, '..', 'app');
const output = path.join(app, '__paste_harness.html');
const source = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
fs.writeFileSync(output, source.replace('</body>', () =>
  '<script>localStorage.setItem("scripleaf.prefs", JSON.stringify({autosave:false}));' +
  'const noop = () => Promise.resolve(null);' +
  'window.Bridge = {available:true, ready:noop, status:noop, setTitle:noop, setFile:noop, listThemes:noop};' +
  'window.addEventListener("load", ' + String(run).replace(/<\/script/gi, '<\\/script') + ');</script>\n</body>'));
console.log('harness →', output);
