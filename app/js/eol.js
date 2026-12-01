/* ============================================================
 * eol.js — 换行符（偏好设置 → 文件 → 换行符）
 *
 * 编辑器内部一律用 \n。读进来时把 \r\n / \r 折成 \n，并记下这个文件原来用的是哪种；
 * 写回去时按偏好还原：
 *   mode 'keep'  保持文件原来的换行符（新文件用 def）
 *   mode 'lf'    一律存成 LF
 *   mode 'crlf'  一律存成 CRLF
 * 只在 bridge.js 的读写入口用，编辑器、解析器都不用管 \r。纯函数，Node 测试直接 require。
 * ============================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TLEol = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 以多数为准：CRLF 比单独的 LF 多（或一样多且至少有一个）就当 CRLF 文件
  function sniff(text) {
    var s = String(text == null ? '' : text);
    var crlf = (s.match(/\r\n/g) || []).length;
    if (!crlf) return /\r/.test(s) && !/\n/.test(s) ? 'cr' : 'lf';
    var lf = (s.match(/\n/g) || []).length - crlf;
    return crlf >= lf ? 'crlf' : 'lf';
  }

  function toLF(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  }

  function apply(text, style) {
    var s = toLF(text);
    return style === 'crlf' ? s.replace(/\n/g, '\r\n') : style === 'cr' ? s.replace(/\n/g, '\r') : s;
  }

  function choose(mode, known, def) {
    if (mode === 'lf' || mode === 'crlf') return mode;
    if (known === 'lf' || known === 'crlf' || known === 'cr') return known;
    return def === 'crlf' ? 'crlf' : 'lf';
  }

  function baseline(raw) {
    var endings = raw.match(/\r\n|\r|\n/g) || [];
    return endings.every(function (ending) { return ending === endings[0]; }) ? endings[0] || '' : raw;
  }

  // Myers' bidirectional middle-snake search. Only two linear-sized
  // frontiers are retained, never an N*M matrix or a history per edit.
  function middle(a, b, a0, a1, b0, b1) {
    var n = a1 - a0, m = b1 - b0;
    var limit = Math.ceil((n + m) / 2), offset = limit + 1;
    var forward = new Int32Array(2 * limit + 3);
    var reverse = new Int32Array(2 * limit + 3);
    forward.fill(-1); reverse.fill(-1);
    forward[offset + 1] = reverse[offset + 1] = 0;
    var delta = n - m, odd = delta % 2 !== 0;
    var fStart = 0, fEnd = 0, rStart = 0, rEnd = 0;
    for (var d = 0; d <= limit; d++) {
      for (var k = -d + fStart; k <= d - fEnd; k += 2) {
        var slot = offset + k;
        var x = k === -d || k !== d && forward[slot - 1] < forward[slot + 1]
          ? forward[slot + 1] : forward[slot - 1] + 1;
        var y = x - k;
        while (x < n && y < m && a[a0 + x] === b[b0 + y]) { x++; y++; }
        forward[slot] = x;
        if (x > n) fEnd += 2;
        else if (y > m) fStart += 2;
        else if (odd) {
          var opposite = offset + delta - k;
          if (opposite >= 0 && opposite < reverse.length && reverse[opposite] !== -1 &&
              x >= n - reverse[opposite]) return [a0 + x, b0 + y];
        }
      }
      for (var r = -d + rStart; r <= d - rEnd; r += 2) {
        var rs = offset + r;
        var rx = r === -d || r !== d && reverse[rs - 1] < reverse[rs + 1]
          ? reverse[rs + 1] : reverse[rs - 1] + 1;
        var ry = rx - r;
        while (rx < n && ry < m && a[a1 - rx - 1] === b[b1 - ry - 1]) { rx++; ry++; }
        reverse[rs] = rx;
        if (rx > n) rEnd += 2;
        else if (ry > m) rStart += 2;
        else if (!odd) {
          var fs = offset + delta - r;
          if (fs >= 0 && fs < forward.length && forward[fs] !== -1 &&
              forward[fs] >= n - rx) {
            var fx = forward[fs];
            return [a0 + fx, b0 + fx - (delta - r)];
          }
        }
      }
    }
    return null;
  }

  function alignLines(previous, next) {
    var map = new Array(next.length);
    // Use an explicit work stack: many edits must not overflow the JS stack.
    var pending = [[0, previous.length, 0, next.length]];
    while (pending.length) {
      var range = pending.pop();
      var a0 = range[0], a1 = range[1], b0 = range[2], b1 = range[3];
      while (a0 < a1 && b0 < b1 && previous[a0] === next[b0]) map[b0++] = a0++;
      while (a0 < a1 && b0 < b1 && previous[a1 - 1] === next[b1 - 1]) map[--b1] = --a1;
      if (a0 === a1 || b0 === b1) continue;
      var split = middle(previous, next, a0, a1, b0, b1);
      if (split && !(split[0] === a0 && split[1] === b0) &&
          !(split[0] === a1 && split[1] === b1)) {
        pending.push([split[0], a1, split[1], b1], [a0, split[0], b0, split[1]]);
      }
    }
    return map;
  }

  function forSave(text, mode, original, def) {
    var fallback = choose(mode, original == null ? null : sniff(original), def);
    if (mode !== 'keep' || original == null || original.length <= 2 && !/[^\r\n]/.test(original)) {
      return apply(text, fallback);
    }
    var previous = toLF(original).split('\n');
    var endings = original.match(/\r\n|\r|\n/g) || [];
    var next = toLF(text).split('\n');
    var defaultEnding = apply('\n', fallback);
    var newCount = next.length;
    var map = alignLines(previous, next);
    // Between unchanged anchors, pair deleted/inserted lines in order as
    // replacements. Only surplus inserted lines use the fallback ending.
    // Never use these inferred pairs as anchors for subsequent gaps.
    var oldStart = 0, newStart = 0;
    for (var anchor = 0; anchor <= newCount; anchor++) {
      if (anchor < newCount && map[anchor] == null) continue;
      var oldEnd = anchor === newCount ? previous.length : map[anchor];
      var pairs = Math.min(oldEnd - oldStart, anchor - newStart);
      for (var p = 0; p < pairs; p++) map[newStart + p] = oldStart + p;
      oldStart = oldEnd + 1;
      newStart = anchor + 1;
    }
    return next.map(function (line, i) {
      if (i === newCount - 1) return line;
      var ending = map[i] == null ? null : endings[map[i]];
      return line + (ending || defaultEnding);
    }).join('');
  }

  return { sniff: sniff, toLF: toLF, apply: apply, choose: choose, forSave: forSave, baseline: baseline };
});
