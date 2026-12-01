/* ============================================================
 * keys.js — 可自定义的快捷键表（偏好设置 → 快捷键）
 *
 * 默认键位与 Typora macOS 默认一致，和现有实现逐项对齐：
 *   - commands.js 的 KEYMAP（前端编辑命令）
 *   - native/main.swift 菜单项的 keyEquivalent
 *   - ui.js 全局 keydown 里写死的文件 / 查找类快捷键
 * test/keys.test.js 会核对前两处，改默认键时要一起改。
 *
 * 用户只改动「覆盖表」{ 命令 id: 组合键 | '' }，'' 表示取消这个命令的快捷键。
 * 没有覆盖时原有逻辑原样工作；有覆盖时由 ui.js 在捕获阶段先分发（见 table()），
 * 原生菜单的显示与兜底由 Bridge.setKeymap 同步。
 *
 * 组合键写法与 commands.js 的 comboOf 相同：修饰键按 c(⌘) a(⌥) s(⇧) t(⌃) 的顺序，
 * 后面跟 KeyboardEvent.code（物理键位，不受输入法和键盘布局影响），例如 'cs+KeyB'。
 * 纯逻辑，不碰 DOM，Node 测试直接 require。
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Keys = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 分组顺序与菜单栏一致 */
  var GROUPS = [
    ['file', '文件'], ['edit', '编辑'], ['para', '段落'], ['format', '格式'],
    ['view', '视图'], ['theme', '主题'], ['window', '窗口']
  ];

  /* [id, 中文名, 分组, 默认组合键, scope]
   * scope 'app'：在查找栏、对话框这类输入框里也生效（和原来 ui.js 的处理一致）；
   * 缺省 'edit'：只在编辑区生效（和 commands.js 的 inForeignField 一致） */
  var RAW = [
    ['new', '新建', 'file', 'c+KeyN', 'app'],
    ['new-tab', '新建标签页', 'file', 'c+KeyT', 'app'],
    ['new-window', '新建窗口', 'file', 'cs+KeyN', 'app'],
    ['open', '打开…', 'file', 'c+KeyO', 'app'],
    ['open-quickly', '快速打开…', 'file', 'cs+KeyO', 'app'],
    ['reopen-closed', '重新打开已关闭的文件', 'file', 'cs+KeyT', 'app'],
    ['save', '保存', 'file', 'c+KeyS', 'app'],
    ['save-as', '另存为…', 'file', 'cs+KeyS', 'app'],
    ['import', '导入…', 'file', 'cs+KeyI', 'app'],
    ['export-pdf', '导出 PDF…', 'file', 'cs+KeyP', 'app'],
    ['export-html', '导出 HTML…', 'file', 'cs+KeyE', 'app'],
    ['export-docx', '导出 Word 文档…', 'file', 'ca+KeyW', 'app'],
    ['export-odt', '导出 OpenDocument…', 'file', 'ca+KeyD', 'app'],
    ['print', '打印…', 'file', 'c+KeyP', 'app'],
    ['close-tab', '关闭标签页', 'file', 'c+KeyW', 'app'],

    ['copy-plain', '复制为纯文本', 'edit', ''],
    ['copy-md', '复制为 Markdown', 'edit', 'cs+KeyC'],
    ['copy-html', '复制为 HTML 代码', 'edit', ''],
    ['paste-plain', '粘贴为纯文本', 'edit', 'cs+KeyV'],
    ['select-block', '选中段落 / 块', 'edit', ''],
    ['select-line', '选中行 / 句', 'edit', 'c+KeyL'],
    ['select-scope', '选中样式范围', 'edit', 'c+KeyE'],
    ['select-word', '选中单词', 'edit', 'c+KeyD'],
    ['jump-top', '跳到顶部', 'edit', 'c+ArrowUp'],
    ['jump-selection', '跳到选区', 'edit', 'c+KeyJ'],
    ['jump-bottom', '跳到底部', 'edit', 'c+ArrowDown'],
    ['move-up', '上移段落 / 表格行', 'edit', 'a+ArrowUp'],
    ['move-down', '下移段落 / 表格行', 'edit', 'a+ArrowDown'],
    ['delete-word', '删除单词', 'edit', 'cs+KeyD'],
    ['delete-line', '删除当前行', 'edit', ''],
    ['delete-block', '删除段落 / 块', 'edit', ''],
    ['find', '查找…', 'edit', 'c+KeyF', 'app'],
    ['find-next', '查找下一个', 'edit', 'c+KeyG', 'app'],
    ['find-prev', '查找上一个', 'edit', 'cs+KeyG', 'app'],
    ['replace', '查找并替换…', 'edit', 'c+KeyH', 'app'],

    ['heading-1', '标题 1', 'para', 'c+Digit1'],
    ['heading-2', '标题 2', 'para', 'c+Digit2'],
    ['heading-3', '标题 3', 'para', 'c+Digit3'],
    ['heading-4', '标题 4', 'para', 'c+Digit4'],
    ['heading-5', '标题 5', 'para', 'c+Digit5'],
    ['heading-6', '标题 6', 'para', 'c+Digit6'],
    ['heading-0', '段落', 'para', 'c+Digit0'],
    ['heading-up', '提升标题级别', 'para', 'c+Equal'],
    ['heading-down', '降低标题级别', 'para', 'c+Minus'],
    ['table', '插入表格…', 'para', 'ca+KeyT'],
    ['table-row-above', '表格：在上方插入行', 'para', ''],
    ['table-row-below', '表格：在下方插入行', 'para', ''],
    ['table-col-before', '表格：在左侧插入列', 'para', ''],
    ['table-col-after', '表格：在右侧插入列', 'para', ''],
    ['table-row-up', '表格：上移行', 'para', ''],
    ['table-row-down', '表格：下移行', 'para', ''],
    ['table-col-left', '表格：左移列', 'para', ''],
    ['table-col-right', '表格：右移列', 'para', ''],
    ['table-delete-row', '表格：删除行', 'para', 'cs+Backspace'],
    ['table-delete-col', '表格：删除列', 'para', ''],
    ['table-copy', '表格：复制表格', 'para', ''],
    ['table-prettify', '表格：整理表格源码', 'para', ''],
    ['table-delete', '表格：删除表格', 'para', ''],
    ['math-block', '公式块', 'para', 'ca+KeyB'],
    ['code-fence', '代码块', 'para', 'ca+KeyC'],
    ['code-copy', '复制代码内容', 'para', ''],
    ['code-reindent', '自动缩进整段代码', 'para', ''],
    ['alert-note', '提示块：注意', 'para', ''],
    ['alert-tip', '提示块：提示', 'para', ''],
    ['alert-important', '提示块：重要', 'para', ''],
    ['alert-warning', '提示块：警告', 'para', ''],
    ['alert-caution', '提示块：小心', 'para', ''],
    ['quote', '引用', 'para', 'ca+KeyQ'],
    ['ol', '有序列表', 'para', 'ca+KeyO'],
    ['ul', '无序列表', 'para', 'ca+KeyU'],
    ['task', '任务列表', 'para', 'ca+KeyX'],
    ['task-toggle', '切换任务完成状态', 'para', ''],
    ['indent', '列表缩进', 'para', 'c+BracketLeft'],
    ['outdent', '列表取消缩进', 'para', 'c+BracketRight'],
    ['para-before', '在上方插入段落', 'para', ''],
    ['para-after', '在下方插入段落', 'para', ''],
    ['link-ref', '链接引用', 'para', ''],
    ['footnote', '脚注', 'para', ''],
    ['hr', '水平分割线', 'para', 'ca+Minus'],
    ['toc', '内容目录', 'para', ''],
    ['front-matter', 'YAML Front Matter', 'para', ''],

    ['strong', '加粗', 'format', 'c+KeyB'],
    ['emphasis', '斜体', 'format', 'c+KeyI'],
    ['underline', '下划线', 'format', 'c+KeyU'],
    ['code', '行内代码', 'format', 'cs+Backquote'],
    ['strike', '删除线', 'format', 'st+Backquote'],
    ['highlight', '高亮', 'format', 'cs+KeyH'],
    ['comment', '注释', 'format', 't+Minus'],
    ['link', '超链接', 'format', 'c+KeyK'],
    ['insert-image', '插入图片…', 'format', 'ct+KeyI', 'app'],
    ['clear-format', '清除格式', 'format', 'c+Backslash'],

    ['source', '源码模式', 'view', 'c+Slash', 'app'],
    ['split', '分栏：源码 + 预览', 'view', 'ca+Slash', 'app'],
    ['focus', '专注模式', 'view', 'F8', 'app'],
    ['typewriter', '打字机模式', 'view', 'F9', 'app'],
    ['readonly', '只读模式', 'view', 'ca+KeyR', 'app'],
    ['strict', '严格模式', 'view', ''],
    ['sidebar', '切换侧边栏', 'view', 'cs+KeyL', 'app'],
    ['panel-outline', '大纲', 'view', 'ct+Digit1', 'app'],
    ['panel-links', '反向链接', 'view', 'ct+Digit2', 'app'],
    ['panel-files', '文件树', 'view', 'ct+Digit3', 'app'],
    ['panel-search', '搜索', 'view', 'cs+KeyF', 'app'],
    ['zoom-reset', '实际大小', 'view', 'ct+Digit0', 'app'],
    ['zoom-in', '放大', 'view', 'ct+Equal', 'app'],
    ['zoom-out', '缩小', 'view', 'ct+Minus', 'app'],

    ['theme-github', '主题：GitHub', 'theme', '', 'app'],
    ['theme-gothic', '主题：Gothic', 'theme', '', 'app'],
    ['theme-newsprint', '主题：Newsprint', 'theme', '', 'app'],
    ['theme-night', '主题：Night', 'theme', '', 'app'],
    ['theme-pixyll', '主题：Pixyll', 'theme', '', 'app'],
    ['theme-whitey', '主题：Whitey', 'theme', '', 'app'],

    ['next-doc', '切换已打开的文档', 'window', 'c+Backquote', 'app']
  ];

  var ACTIONS = RAW.map(function (r) {
    return { id: r[0], label: r[1], group: r[2], key: r[3], scope: r[4] || 'edit' };
  });
  var BY_ID = {};
  ACTIONS.forEach(function (a) { BY_ID[a.id] = a; });

  /* 系统与固定功能占用的组合键：不让绑到别的命令上，免得复制、粘贴、退出这类按键失灵 */
  var RESERVED = {
    'c+KeyQ': '退出', 'c+KeyC': '复制', 'c+KeyV': '粘贴', 'c+KeyX': '剪切',
    'c+KeyZ': '撤销', 'cs+KeyZ': '重做', 'c+KeyA': '全选', 'c+KeyM': '最小化',
    'c+Comma': '偏好设置', 'ca+KeyF': '进入全屏幕', 'cs+KeyW': '关闭窗口',
    'cs+BracketLeft': '上一个标签页', 'cs+BracketRight': '下一个标签页',
    't+Tab': '下一个标签页', 'st+Tab': '上一个标签页'
  };

  /* ---------------- 组合键 ↔ 显示 ---------------- */

  var MOD_ORDER = 'cast';
  var KEY_SHOW = {
    Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Slash: '/',
    Backquote: '`', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Backspace: '⌫', Delete: '⌦', Enter: '↩', Tab: '⇥', Space: 'Space', Escape: 'Esc',
    Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟'
  };
  // 合成事件（没有 e.code）按 e.key 反推物理键位
  var KEY_CODE = { '=': 'Equal', '+': 'Equal', '-': 'Minus', '_': 'Minus', '[': 'BracketLeft', '{': 'BracketLeft',
    ']': 'BracketRight', '}': 'BracketRight', '\\': 'Backslash', '|': 'Backslash', '/': 'Slash', '?': 'Slash',
    '`': 'Backquote', '~': 'Backquote', ',': 'Comma', '<': 'Comma', '.': 'Period', '>': 'Period',
    ';': 'Semicolon', ':': 'Semicolon', "'": 'Quote', '"': 'Quote', ' ': 'Space' };
  var MODIFIER_CODES = /^(Meta|Alt|Shift|Control|OS|CapsLock|Fn)(Left|Right)?$/;

  function codeOf(e) {
    if (e.code) return e.code;
    var k = e.key || '';
    if (/^[a-z]$/i.test(k)) return 'Key' + k.toUpperCase();
    if (/^[0-9]$/.test(k)) return 'Digit' + k;
    return KEY_CODE[k] || k;
  }

  function comboOf(e) {
    var m = '';
    if (e.metaKey) m += 'c';
    if (e.altKey) m += 'a';
    if (e.shiftKey) m += 's';
    if (e.ctrlKey) m += 't';
    return (m ? m + '+' : '') + codeOf(e);
  }

  // 只按了修饰键（录制时要等用户按下真正的键）
  function isModifierOnly(e) {
    if (MODIFIER_CODES.test(e.code || '')) return true;
    return /^(Meta|Alt|Shift|Control|CapsLock)$/.test(e.key || '');
  }

  function split(combo) {
    var s = String(combo || '');
    var i = s.indexOf('+');
    // 键名本身不含 '+'，第一个 '+' 就是修饰键与键名的分界
    if (i < 0) return { mods: '', code: s };
    return { mods: s.slice(0, i), code: s.slice(i + 1) };
  }

  function keyLabel(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (/^F[0-9]{1,2}$/.test(code)) return code;
    return KEY_SHOW[code] || code;
  }

  // 'cs+KeyB' → '⇧⌘B'（macOS 菜单的顺序：⌃ ⌥ ⇧ ⌘）
  function display(combo) {
    if (!combo) return '';
    var p = split(combo);
    var out = '';
    if (p.mods.indexOf('t') >= 0) out += '⌃';
    if (p.mods.indexOf('a') >= 0) out += '⌥';
    if (p.mods.indexOf('s') >= 0) out += '⇧';
    if (p.mods.indexOf('c') >= 0) out += '⌘';
    return out + keyLabel(p.code);
  }

  /* 能不能当快捷键用：要有 ⌘ / ⌥ / ⌃ 之一（只有 ⇧ 会吞掉正常打字），F1–F19 例外；
   * 修饰键必须是规范顺序 */
  function valid(combo) {
    if (typeof combo !== 'string' || !combo) return false;
    var p = split(combo);
    if (!p.code || MODIFIER_CODES.test(p.code)) return false;
    if (!/^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|F[0-9]{1,2}|[A-Z][A-Za-z]+)$/.test(p.code)) return false;
    if (!/^[cast]*$/.test(p.mods)) return false;
    var canon = MOD_ORDER.split('').filter(function (m) { return p.mods.indexOf(m) >= 0; }).join('');
    if (canon !== p.mods) return false;
    if (/^F([1-9]|1[0-9])$/.test(p.code)) return true;
    return /[cat]/.test(p.mods);
  }

  function reserved(combo) { return RESERVED[combo] ? _T(RESERVED[combo]) : ''; }

  /* ---------------- 覆盖表 ---------------- */

  /* 清洗覆盖表：丢未知命令、非法 / 保留的组合、和默认值一样的项 */
  function normalize(over) {
    var out = {};
    if (!over || typeof over !== 'object') return out;
    Object.keys(over).forEach(function (id) {
      var a = BY_ID[id];
      if (!a) return;
      var v = over[id];
      if (v === '' || v === null) { if (a.key) out[id] = ''; return; }
      if (!valid(v) || RESERVED[v]) return;
      if (v === a.key) return;
      out[id] = v;
    });
    return out;
  }

  // 每个命令当前生效的组合键
  function effective(over) {
    var o = normalize(over), map = {};
    ACTIONS.forEach(function (a) {
      map[a.id] = Object.prototype.hasOwnProperty.call(o, a.id) ? o[a.id] : a.key;
    });
    return map;
  }

  // 组合键当前归哪个命令（except：排除这个命令自己）
  function owner(over, combo, except) {
    if (!combo) return '';
    var eff = effective(over);
    for (var i = 0; i < ACTIONS.length; i++) {
      var id = ACTIONS[i].id;
      if (id !== except && eff[id] === combo) return id;
    }
    return '';
  }

  /* 把 combo 绑给 id，返回 { map, displaced, error }。
   *   combo === ''   取消 id 的快捷键
   *   combo === null 恢复默认
   * 组合键已被别的命令占着时，那个命令让出来（设成 ''），displaced 里是它的 id。 */
  function assign(over, id, combo) {
    var o = normalize(over);
    var res = { map: o, displaced: '', error: '' };
    if (!BY_ID[id]) { res.error = 'unknown'; return res; }
    if (combo === null) {
      delete o[id];
      var def = BY_ID[id].key;
      var who = owner(o, def, id);
      if (def && who) { o[who] = ''; res.displaced = who; }
      res.map = normalize(o);
      return res;
    }
    if (combo === '') { o[id] = ''; res.map = normalize(o); return res; }
    if (!valid(combo)) { res.error = 'invalid'; return res; }
    if (RESERVED[combo]) { res.error = 'reserved'; return res; }
    var other = owner(o, combo, id);
    if (other) { o[other] = ''; res.displaced = other; }
    o[id] = combo;
    res.map = normalize(o);
    return res;
  }

  /* 前端分发表：没有覆盖时是空的，原有按键逻辑原样工作。
   *   run:  组合键 → 命令（用户新设的键，先于原有逻辑执行）
   *   mute: 被换下来、现在不归任何命令的默认组合键 → 原来的命令（要拦住，免得原有逻辑照常触发） */
  function table(over) {
    var o = normalize(over), run = {}, mute = {};
    var eff = effective(o);
    var used = {};
    Object.keys(eff).forEach(function (id) { if (eff[id]) used[eff[id]] = id; });
    Object.keys(o).forEach(function (id) {
      if (o[id]) run[o[id]] = id;
      var def = BY_ID[id].key;
      if (def && !used[def]) mute[def] = id;
    });
    return { run: run, mute: mute, empty: !Object.keys(o).length };
  }

  return {
    GROUPS: GROUPS,
    ACTIONS: ACTIONS,
    RESERVED: RESERVED,
    get: function (id) { return BY_ID[id] || null; },
    label: function (id) { return BY_ID[id] ? _T(BY_ID[id].label) : id; },
    comboOf: comboOf,
    isModifierOnly: isModifierOnly,
    display: display,
    valid: valid,
    reserved: reserved,
    normalize: normalize,
    effective: effective,
    owner: owner,
    assign: assign,
    table: table
  };
});
