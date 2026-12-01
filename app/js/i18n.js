/* i18n.js — 界面语言：简体中文 / English
 *
 * 界面文字的原文就是中文，源码里写成 _T('中文')。英文时到 SCRIPLEAF_LANG_EN 里查表，
 * 查不到就原样返回中文，所以漏翻的字符串只会显示中文，不会出错。
 *
 * 语言在启动时定下来，切换后需要重启（原生菜单也要重建）。偏好存在：
 *   - localStorage 'scripleaf.lang'：'system' | 'zh' | 'en'（前端启动时同步读取）
 *   - 原生 UserDefaults 'ScripleafLanguage'：同样的值，菜单和对话框用（经 Bridge.setLanguage 同步）
 *
 * 必须在其它 app/js 之前加载。各模块开头的
 *   var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
 * 让 Node 测试直接 require 单个模块时也能用（不翻译）。
 */
var ScripleafI18n = (function () {
  'use strict';

  var KEY = 'scripleaf.lang';
  var EN = (typeof SCRIPLEAF_LANG_EN !== 'undefined') ? SCRIPLEAF_LANG_EN : {};

  function readPref() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'zh' || v === 'en' ? v : 'system';
    } catch (e) { return 'system'; }
  }

  function systemLang() {
    var list = (typeof navigator !== 'undefined' && (navigator.languages || [navigator.language])) || [];
    var first = String(list[0] || 'zh');
    return /^zh/i.test(first) ? 'zh' : 'en';
  }

  function resolve(p) {
    if (p === 'zh' || p === 'en') return p;
    // 集成测试页（app/__xxx_harness.html）的断言写的是中文界面，固定中文
    if (typeof location !== 'undefined' && /\/__[^/]*\.html$/.test(location.pathname || '')) return 'zh';
    return systemLang();
  }

  var pref = readPref();
  var lang = resolve(pref);

  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }

  // 查表：先精确，再去掉首尾空白（保留原来的首尾空白），再折叠中间空白
  function lookup(s) {
    if (Object.prototype.hasOwnProperty.call(EN, s)) return EN[s];
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    var core = m[2];
    if (!core) return null;
    if (Object.prototype.hasOwnProperty.call(EN, core)) return m[1] + EN[core] + m[3];
    var n = norm(core);
    if (Object.prototype.hasOwnProperty.call(EN, n)) return m[1] + EN[n] + m[3];
    return null;
  }

  var CJK = /[一-鿿　-〿＀-￯]/;
  var TEXT_SEG = /(^|>)([^<>]+)(?=<|$)/g;
  var ATTR_SEG = /\b(title|placeholder|aria-label|label|alt)="([^"<>]*)/g;

  // 带标签的字符串（innerHTML 片段）：分别翻译标签之间的文字和几个提示类属性
  function translateHtml(s) {
    return s
      .replace(TEXT_SEG, function (all, lead, text) {
        if (!CJK.test(text)) return all;
        var v = lookup(text);
        return v == null ? all : lead + v;
      })
      .replace(ATTR_SEG, function (all, name, val) {
        if (!CJK.test(val)) return all;
        var v = lookup(val);
        return v == null ? all : name + '="' + v.replace(/"/g, '&quot;');
      });
  }

  function t(s) {
    if (lang === 'zh' || s == null) return s;
    s = String(s);
    if (!CJK.test(s)) return s;
    var v = lookup(s);
    if (v != null) return v;
    if (s.indexOf('<') >= 0) return translateHtml(s);
    return s;
  }

  var ATTRS = ['title', 'placeholder', 'aria-label', 'label', 'alt'];

  // 翻译静态 DOM（index.html 里写死的中文）。编辑区内容是用户文档，跳过。
  function translateDom(root) {
    if (lang === 'zh' || !root || typeof document === 'undefined') return;
    var skip = function (el) {
      return el.closest && el.closest('[data-i18n-skip], #editor, #source-area, script, style, textarea');
    };
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      if (!CJK.test(n.nodeValue)) return;
      if (n.parentElement && skip(n.parentElement)) return;
      var v = lookup(n.nodeValue);
      if (v != null) n.nodeValue = v;
    });
    var els = root.querySelectorAll ? root.querySelectorAll('*') : [];
    Array.prototype.forEach.call(els, function (el) {
      if (el.closest('[data-i18n-skip]')) return;
      ATTRS.forEach(function (a) {
        var val = el.getAttribute(a);
        if (!val || !CJK.test(val)) return;
        var v = lookup(val);
        if (v != null) el.setAttribute(a, v);
      });
    });
  }

  function setPref(p) {
    p = p === 'zh' || p === 'en' ? p : 'system';
    try { localStorage.setItem(KEY, p); } catch (e) {}
    pref = p;
    return resolve(p) !== lang;    // true = 需要重启才能生效
  }

  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    if (document.body) translateDom(document.body);
  }

  return {
    lang: lang,
    pref: function () { return pref; },
    setPref: setPref,
    t: t,
    translateDom: translateDom
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ScripleafI18n;
