/* platform.js — 平台判断与「命令键」归一
 *
 * macOS 上「命令键」只能是 ⌘（metaKey）。⌃ 在系统文本框里是 Emacs 式的编辑键
 * （⌃F 右移、⌃N 下移、⌃P 上移、⌃D 右删、⌃H 退格、⌃T 交换字符……），
 * 绝不能当 ⌘ 劫持。别的平台（以及浏览器里跑的测试页）才把 ⌃ 当命令键。
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Platform = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var nav = (root && root.navigator) || {};
  var isMac = /Mac|iPhone|iPad/.test(String(nav.platform || nav.userAgent || ''));

  // 这次按键是不是「命令键」组合（⌘；非 macOS 还接受 ⌃）
  function isCmd(e, mac) {
    var m = mac === undefined ? isMac : !!mac;
    return !!(e && (e.metaKey || (!m && e.ctrlKey)));
  }

  return { isMac: isMac, isCmd: isCmd };
});
