const fs = require('node:fs');
const path = require('node:path');

const existingPrefs = {
  eolMode: 'crlf', eolNew: 'crlf', keepEncoding: false,
  imgInsert: 'path', imgDir: 'my-assets', imgRel: false, imgEscape: true,
  imgUpload: 'cmd', imgUploadCmd: 'existing-upload-command',
  exportDir: 'doc', afterExport: 'reveal', imgExportWidth: 1024, imgExportQuality: 0.85,
  exportCmds: [{ name: '现有命令', ext: 'txt', cmd: 'existing-converter "{src}" "{out}"' }]
};

async function checkAdvancedPrefs() {
  const $ = id => document.getElementById(id);
  const summary = pane => $('prefs-' + pane + '-advanced-status').textContent;
  const section = pane => $('prefs-' + pane + '-advanced');
  const prefs = () => JSON.parse(localStorage.getItem('scripleaf.prefs') || '{}');
  const go = pane => document.querySelector('#prefs-nav [data-pane="' + pane + '"]').click();
  const toggle = pane => section(pane).querySelector('summary').click();
  const visible = id => $(id).getClientRects().length > 0;
  const change = (id, value) => {
    const control = $(id);
    if (control.type === 'checkbox') control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const checks = [];
  const ok = (value, label) => checks.push((value ? 'PASS ' : 'FAIL ') + label);

  try {
    await new Promise(resolve => setTimeout(resolve, 550));
    ScripleafCmd.preferences();

    go('files');
    ok(!section('files').open && !visible('prefs-eol') && visible('prefs-treesort'),
      '文件页常用排序可见，换行与编码默认折叠');
    ok(summary('files').includes('CRLF') && summary('files').includes('保存为 UTF-8'), '文件摘要反映旧设置');
    toggle('files');
    ok(section('files').open && visible('prefs-eol') && $('prefs-eol').value === 'crlf' &&
      $('prefs-eol-new').value === 'crlf' && !$('prefs-keepenc').checked, '展开文件页可读到全部旧值');
    change('prefs-eol', 'keep');
    change('prefs-eol-new', 'lf');
    change('prefs-keepenc', true);
    toggle('files');
    ok(!section('files').open && summary('files').includes('保留原换行符') &&
      summary('files').includes('新文件使用 LF') && summary('files').includes('保留原编码') ,
      '修改文件高级设置后，折叠摘要同步');

    go('image');
    ok(!section('image').open && visible('prefs-imgdir') && $('prefs-imgdir').value === 'my-assets' &&
      $('prefs-imginsert').value === 'path' && !visible('prefs-imgupload'), '图片页保留基本插入选项，高级项默认折叠');
    ok(summary('image').includes('绝对路径') && summary('image').includes('使用自定义上传命令') &&
      !summary('image').includes('existing-upload-command'), '图片摘要反映现有路径与上传方式，命令文本保留在展开区域');
    toggle('image');
    ok(section('image').open && visible('prefs-imgupload-cmd') && !$('prefs-imgrel').checked &&
      $('prefs-img-escape').checked && $('prefs-imgupload-cmd').value === 'existing-upload-command',
      '展开图片页可读到旧路径策略和上传命令');
    change('prefs-imgrel', true);
    change('prefs-img-dotslash', true);
    change('prefs-imgupload-cmd', 'updated-upload-command');
    change('prefs-imgupload', 'off');
    toggle('image');
    ok(summary('image').includes('相对路径') && summary('image').includes('带 ./ 前缀') &&
      summary('image').includes('图片上传已关闭') && prefs().imgUploadCmd === 'updated-upload-command',
      '关闭图片上传后，已修改的上传命令仍保存');

    go('export');
    ok(!section('export').open && visible('prefs-export-dir') && visible('prefs-after-export') &&
      visible('prefs-pdfopts') && !visible('prefs-imgexp-width') &&
      $('prefs-export-dir').value === 'doc' && $('prefs-after-export').value === 'reveal',
      '导出位置和导出后行为仍在第一层，图片和命令选项默认折叠');
    ok(summary('export').includes('1024 px') && summary('export').includes('85%') &&
      summary('export').includes('自定义导出命令 1 条'), '导出摘要显示已有宽度、画质与命令数');
    toggle('export');
    const command = document.querySelector('#xcmd-list .xcmd-cmd');
    ok(section('export').open && visible('prefs-imgexp-width') && $('prefs-imgexp-width').value === '1024' &&
      $('prefs-imgexp-quality').value === '0.85' && command.value.includes('existing-converter'),
      '展开导出页可读到原有图片设置和自定义命令');
    change('prefs-imgexp-width', '640');
    change('prefs-imgexp-quality', '0.92');
    command.value = 'updated-converter "{src}" "{out}"';
    command.dispatchEvent(new Event('input', { bubbles: true }));
    $('xcmd-add').click();
    ok(summary('export').includes('640 px') && summary('export').includes('92%') &&
      summary('export').includes('自定义导出命令 2 条'), '修改图片选项和添加命令后摘要随之更新');
    $('xcmd-list').lastElementChild.querySelector('.xcmd-del').click();
    ok(summary('export').includes('自定义导出命令 1 条') &&
      prefs().exportCmds[0].cmd === 'updated-converter "{src}" "{out}"', '删除新增命令时保留原命令的改动');

    $('prefs-close').click();
    ScripleafCmd.preferences();
    ok(['files', 'image', 'export'].every(pane => !section(pane).open), '重新打开偏好时三页都默认折叠');
    go('files'); toggle('files');
    ok($('prefs-eol').value === 'keep' && $('prefs-eol-new').value === 'lf' && $('prefs-keepenc').checked, '重开后文件设置保留');
    go('image'); toggle('image');
    ok($('prefs-imgrel').checked && $('prefs-img-dotslash').checked && $('prefs-imgupload').value === 'off' &&
      $('prefs-imgupload-cmd').value === 'updated-upload-command', '重开后图片设置保留');
    go('export'); toggle('export');
    ok($('prefs-imgexp-width').value === '640' && $('prefs-imgexp-quality').value === '0.92' &&
      document.querySelector('#xcmd-list .xcmd-cmd').value === 'updated-converter "{src}" "{out}"',
      '重开后导出设置保留');
  } catch (error) {
    checks.push('FAIL ' + error.stack);
  }
  window.__report = 'PREFSADVANCED ' + checks.filter(check => check.startsWith('PASS ')).length +
    '/' + checks.length + '\n' + checks.join('\n');
}

const app = path.join(__dirname, '..', 'app');
const output = path.join(app, '__prefs_advanced_harness.html');
const source = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
fs.writeFileSync(output, source.replace('</body>', () =>
  '<script>localStorage.setItem("scripleaf.prefs",' + JSON.stringify(JSON.stringify(existingPrefs)) + ');' +
  'window.addEventListener("load", ' + checkAdvancedPrefs + ');</script>\n</body>'));
console.log('harness →', output);
