// prefsext.test.js —— 参照 MarkText 补的偏好项（第一批）里能脱离 DOM 验证的部分
//   扩展语法逐项开关（渲染 / 导出 token / live 标记）、新建列表符号、
//   图片文件夹与相对路径、代码缩进宽度。纯 Node，不需要 WKWebView。
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MD = require(path.join(ROOT, 'app/js/md.js'));
const Inline = require(path.join(ROOT, 'app/js/inline.js'));
const Live = require(path.join(ROOT, 'app/js/live.js'));
const T = require(path.join(ROOT, 'app/js/commands.js'));
const I = require(path.join(ROOT, 'app/js/imgman.js'));
const Code = require(path.join(ROOT, 'app/js/code.js'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, actual, expect) {
  ok(name, actual === expect, 'got: ' + JSON.stringify(actual) + '  want: ' + JSON.stringify(expect));
}
function html(src) { const m = MD.parse(src); return MD.renderBlocks(m.blocks, true); }
function kinds(src) {
  const out = [];
  (function walk(ts) { ts.forEach(function (t) { out.push(t.t); if (t.kids) walk(t.kids); }); })(Inline.tokenize(src));
  return out;
}
const ALL_ON = { mark: true, supsub: true, emoji: true, wiki: true, callout: true };

console.log('扩展语法逐项开关');
{
  MD.setStrict(false);
  MD.setExt(ALL_ON);
  ok('默认：高亮渲染成 <mark>', html('a ==b== c').indexOf('<mark') >= 0);
  ok('默认：导出 token 有 mark', kinds('a ==b== c').indexOf('mark') >= 0);

  eq('setExt 有变化时返回 true', MD.setExt({ mark: false }), true);
  eq('再设同样的值返回 false', MD.setExt({ mark: false }), false);
  ok('关高亮：不再出 <mark>', html('a ==b== c').indexOf('<mark') < 0);
  ok('关高亮：字面 == 还在', html('a ==b== c').indexOf('==b==') >= 0);
  ok('关高亮：导出 token 也没有 mark', kinds('a ==b== c').indexOf('mark') < 0);
  ok('关高亮：别的扩展不受影响', html('H~2~O').indexOf('<sub') >= 0);
  MD.setExt(ALL_ON);

  MD.setExt({ supsub: false });
  ok('关上下标：没有 <sup>/<sub>', !/<su[bp]/.test(html('X^2^ H~2~O')));
  ok('关上下标：导出 token 也没有', kinds('X^2^ H~2~O').filter(k => k === 'sup' || k === 'sub').length === 0);
  ok('关上下标：删除线照常', html('~~x~~').indexOf('<del') >= 0);
  MD.setExt(ALL_ON);

  MD.setExt({ emoji: false });
  ok('关 Emoji：:smile: 保持字面', html(':smile:').indexOf(':smile:') >= 0 && html(':smile:').indexOf('😄') < 0);
  ok('关 Emoji：导出也不换字形', Inline.plain(Inline.tokenize(':smile:')).indexOf('😄') < 0);
  MD.setExt(ALL_ON);
  ok('开 Emoji：换成字形', html(':smile:').indexOf('😄') >= 0);

  MD.setExt({ wiki: false });
  ok('关 wiki：不出 wiki-link', html('看 [[笔记]]').indexOf('wiki-link') < 0);
  MD.setExt(ALL_ON);
  ok('开 wiki：出 wiki-link', html('看 [[笔记]]').indexOf('wiki-link') >= 0);

  const callout = '> [!NOTE]\n> 内容\n';
  ok('开 Callout：有 callout 样式', /callout/.test(html(callout)));
  MD.setExt({ callout: false });
  ok('关 Callout：退回普通引用', !/callout/.test(html(callout)) && html(callout).indexOf('<blockquote') >= 0);
  MD.setExt(ALL_ON);

  MD.setStrict(true);
  ok('严格模式一票否决：扩展全开也不出 <mark>', html('a ==b== c').indexOf('<mark') < 0);
  eq('严格模式下 extOn 为 false', MD.extOn('mark'), false);
  MD.setStrict(false);
  eq('退出严格模式 extOn 回到 true', MD.extOn('mark'), true);

  const src = '# 标题\n\n> [!TIP]\n> x ==y== X^2^ :smile: [[n]]\n';
  MD.setExt({ mark: false, supsub: false, emoji: false, wiki: false, callout: false });
  eq('全关：serialize(parse(src)) 仍字节无损', MD.serialize(MD.parse(src)), src);
  MD.setExt(ALL_ON);
  eq('全开：serialize(parse(src)) 仍字节无损', MD.serialize(MD.parse(src)), src);
}

console.log('\n行内实时预览：关掉的扩展不藏标记');
{
  Live.setOff([]);
  eq('默认 ==a== 是一段标记', Live.scan('==a==').length, 1);
  Live.setOff(['mark']);
  eq('关 mark 后不扫 ==a==', Live.scan('==a==').length, 0);
  eq('关 mark 后 **b** 照常', Live.scan('**b**').length, 1);
  Live.setOff(['sup', 'sub']);
  eq('关上下标后 X^2^ 不扫', Live.scan('X^2^').length, 0);
  eq('关上下标后 ==a== 恢复', Live.scan('==a==').length, 1);
  Live.setOff([]);
}

console.log('\n新建列表的符号');
{
  T.setMarkers({ bullet: '*', delim: ')' });
  eq('无序列表用 *', T.setList('a\nb', 0, 3, 'ul').v, '* a\n* b');
  eq('有序列表用 )', T.setList('a\nb', 0, 3, 'ol').v, '1) a\n2) b');
  eq('任务列表跟无序符号', T.setList('a', 0, 1, 'task').v, '* [ ] a');
  eq('marker(ol)', T.marker('ol'), '1) ');
  eq('已有的 - 列表再按一次是取消（不改成 *）', T.setList('- a\n- b', 0, 7, 'ul').v, 'a\nb');
  T.setMarkers({ bullet: 'x', delim: ':' });
  eq('非法符号被忽略', T.marker('ul') + T.marker('ol'), '* 1) ');
  T.setMarkers({ bullet: '-', delim: '.' });
  eq('恢复默认 -', T.setList('a', 0, 1, 'ul').v, '- a');
  eq('恢复默认 1.', T.marker('ol'), '1. ');
}

console.log('\n图片文件夹 / 相对路径');
{
  eq('默认 assets', I.imgDir('/u/doc/note.md', ''), '/u/doc/assets');
  I.setOptions({ dir: './${filename}.assets' });
  eq('${filename} 换成文档主名', I.imgDir('/u/doc/note.md', ''), '/u/doc/note.assets');
  eq('front matter 的 copy-to 优先', I.imgDir('/u/doc/note.md', 'pics'), '/u/doc/pics');
  eq('文档没保存时返回空串', I.imgDir('', ''), '');
  I.setOptions({ dir: '/abs/images' });
  eq('绝对目录原样用', I.imgDir('/u/doc/note.md', ''), '/abs/images');
  I.setOptions({ dir: '   ' });
  eq('空白回落 assets', I.imgDir('/u/doc/note.md', ''), '/u/doc/assets');
  eq('dirPattern 未保存文档用 untitled', I.dirPattern('${filename}-img', ''), 'untitled-img');

  const ctx = I.context('/u/doc/note.md', '');
  eq('默认写相对路径', I.newHref('/u/doc/assets/a.png', ctx), 'assets/a.png');
  I.setOptions({ relative: false });
  eq('关掉相对路径写绝对路径', I.newHref('/u/doc/assets/a.png', ctx), '/u/doc/assets/a.png');
  eq('hrefOf（改名 / 搬家用）不受影响', I.hrefOf('/u/doc/assets/a.png', ctx), 'assets/a.png');
  I.setOptions({ relative: true, insert: 'bogus' });
  eq('恢复相对路径', I.newHref('/u/doc/assets/a.png', ctx), 'assets/a.png');
}

console.log('\n代码缩进宽度');
{
  eq('默认两个空格', Code.indent('a', 0, 1), '  a');
  Code.setUnit(4);
  eq('设成 4', Code.indent('a', 0, 1), '    a');
  Code.setUnit(3);
  eq('非法值不改', Code.indent('a', 0, 1), '    a');
  Code.setUnit(2);
  eq('恢复 2', Code.indent('a', 0, 1), '  a');
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
