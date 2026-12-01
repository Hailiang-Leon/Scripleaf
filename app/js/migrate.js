/* migrate.js — 旧版（应用名 Typoleaf）留在 localStorage 里的数据，换成新键名
 *
 * 应用改名后 bundle id 没变，WKWebView 的 localStorage 还在，只是键名前缀从 typoleaf. 换成了 scripleaf.。
 * 必须赶在任何读偏好 / 会话的脚本之前跑；只复制、不删旧键（万一要回退到旧版）；新键已有就不覆盖。 */
(function () {
  'use strict';
  try {
    var ls = window.localStorage, old = 'typoleaf.', cur = 'scripleaf.', keys = [], i;
    for (i = 0; i < ls.length; i++) keys.push(ls.key(i));
    keys.forEach(function (k) {
      if (k.indexOf(old) !== 0) return;
      var nk = cur + k.slice(old.length);
      if (ls.getItem(nk) == null) ls.setItem(nk, ls.getItem(k));
    });
  } catch (e) {}
})();
