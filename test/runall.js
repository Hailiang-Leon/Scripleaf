#!/usr/bin/env node
// runall.js —— 全量回归：纯 Node 套件直接跑，harness 套件跑完再交给 build/shot 出报告
// 用法: node test/runall.js [套件名...]
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOT = path.join(ROOT, 'build', 'shot');
const env = { ...process.env, SCRIPLEAF_APP: process.env.SCRIPLEAF_APP || path.join(ROOT, 'build', 'Scripleaf.app') };

// [套件, shot 等待秒数(0=纯 Node)]
const SUITES = [
  ['parser', 0], ['syntax2', 0], ['workbench', 0], ['imgman', 0], ['export', 0], ['exportopts', 0],
  ['import', 0], ['cli', 0], ['odt', 0], ['textfmt', 0], ['infmt', 0], ['epub', 0], ['reveal', 0],
  ['strict', 0], ['strictparse', 0], ['flow', 0], ['fsundo', 0], ['yaml', 0], ['exportyaml', 0],
  ['xcmd', 0], ['code', 0], ['highlight', 0], ['srcmode', 0], ['caret', 0], ['spell', 0], ['typography', 0], ['tabs', 0], ['live', 0], ['dropfile', 0], ['pdfbook', 0], ['htmltheme', 0], ['prefsext', 0], ['keys', 0], ['prefsb2', 0], ['mathdelim', 0], ['moveblock', 0], ['imgupload', 0], ['chem', 0], ['quickinsert', 0], ['treenav', 0], ['sbresize', 0], ['reviewfix', 0], ['crossdrag', 0], ['migrate', 0], ['bugfix5', 0],
  ['nativefiles', 0], ['media-safety', 0], ['media-permission-ui', 0], ['eol-safety', 0], ['save-path-safety', 0], ['wiki-move-safety', 0], ['commands', 0], ['runall-args', 0], ['table', 12], ['doc', 12], ['split', 12], ['math', 14], ['exportui', 22],
  ['find', 14], ['prefs', 14], ['prefsadvanced', 12], ['imgedit', 16], ['mermaid', 34], ['flowdom', 12], ['fsundodom', 16], ['xcmddom', 16],
  ['codemod', 16], ['dropdom', 14], ['srcmodedom', 22], ['htmlthemedom', 10],
  ['caredom', 16], ['spelldom', 22], ['typodom', 22], ['tabsdom', 30], ['fileflowsdom', 14], ['livedom', 20],
  ['html', 14], ['importweb', 16], ['paste', 16], ['refreshdom', 12], ['note', 14],
  ['edit2', 20], ['features5', 24]
];

const argv = process.argv.slice(2);
const nodeOnly = argv.indexOf('--node-only') >= 0;   // CI 用：只跑不依赖 WKWebView 的纯 Node 套件
const unknownOptions = argv.filter(function (a) {
  return a.charAt(0) === '-' && a !== '--node-only';
});
if (unknownOptions.length) {
  console.error('未知选项: ' + unknownOptions.join(', '));
  console.error('可用选项: --node-only');
  process.exit(2);
}
const only = argv.filter(function (a) { return a.charAt(0) !== '-'; });
const knownNames = SUITES.map(function (s) { return s[0]; });
const unknown = only.filter(function (name) { return knownNames.indexOf(name) < 0; });
if (unknown.length) {
  console.error('未知套件: ' + unknown.join(', '));
  console.error('可用套件: ' + knownNames.join(', '));
  process.exit(2);
}
const list = (only.length ? SUITES.filter(function (s) { return only.indexOf(s[0]) >= 0; }) : SUITES)
  .filter(function (s) { return !nodeOnly || s[1] === 0; });
if (!list.length) {
  console.error('没有可运行套件: --node-only 过滤掉了所有指定套件');
  process.exit(2);
}

let totalPass = 0, totalCatch = 0, bad = [];

list.forEach(function (entry) {
  const name = entry[0], wait = entry[1];
  const file = path.join(ROOT, 'test', name + '.test.js');
  if (!fs.existsSync(file)) { bad.push(name + ': 文件不存在'); return; }

  const r = spawnSync(process.execPath, [file], { cwd: ROOT, encoding: 'utf8', env });
  const out = (r.stdout || '') + (r.stderr || '');

  if (wait === 0) {
    // 结果行：「N passed, M failed」，后面允许跟「（K 项跳过）」；
    // 用 node:test 的套件认 TAP 汇总（# pass / # fail）；只打 ✓ 行、失败就抛异常的脚本按 ✓ 计数
    let m = out.match(/(\d+) passed, (\d+) failed(?:[ \t]*[（(][^\n]*[）)])?[ \t]*$/m);
    if (!m) {
      const tp = /^# pass (\d+)$/m.exec(out) || /^ℹ pass (\d+)$/m.exec(out);
      const tf = /^# fail (\d+)$/m.exec(out) || /^ℹ fail (\d+)$/m.exec(out);
      if (tp && tf) m = [null, tp[1], tf[1]];
      else if (r.status === 0 && /✓/.test(out) && !/✗/.test(out)) m = [null, String((out.match(/✓/g) || []).length), '0'];
    }
    if (m) {
      totalPass += +m[1]; totalCatch += +m[1] + +m[2];
      if (r.status !== 0 || +m[2]) {
        bad.push(name + ': ' + m[2] + ' 失败');
        console.log(out.trim());
      }
      console.log(pad(name) + m[1] + ' passed, ' + m[2] + ' failed');
    } else {
      bad.push(name + ': 没找到结果行');
      console.log(pad(name) + '?? ' + out.trim().split('\n').slice(-2).join(' | '));
    }
    return;
  }

  // harness 型：从输出里拿 html 路径（有的套件打印相对路径，如 "wrote app/__mmd_harness.html"）
  const hm = out.match(/([^\s:：>]+\.html)/);
  if (r.status !== 0 || !hm) {
    bad.push(name + ': 没生成 harness');
    console.log(pad(name) + '?? 没生成 harness ' + out.trim());
    return;
  }
  let harness = hm[1];
  if (!path.isAbsolute(harness) || !fs.existsSync(harness)) {
    const rel = path.join(ROOT, harness.replace(/^\.?\/*/, ''));
    if (fs.existsSync(rel)) harness = rel;
  }
  if (!fs.existsSync(harness)) {
    bad.push(name + ': harness 路径不存在 ' + harness);
    console.log(pad(name) + '?? harness 路径不存在 ' + harness);
    return;
  }
  if (!fs.existsSync(SHOT)) { bad.push('build/shot 不存在，先 swiftc 编译'); return; }

  const s = spawnSync(SHOT, [harness, '', '1280', '900', '', String(wait), '--report'],
    { cwd: ROOT, encoding: 'utf8', timeout: (wait + 40) * 1000 });
  const report = (s.stdout || '').trim();
  const rm = report.match(/^[A-Z][A-Z0-9]* (\d+)\/(\d+)([^\n]*)/);
  if (s.status === 0 && rm && +rm[2] > 0) {
    totalPass += +rm[1]; totalCatch += +rm[2];
    const miss = +rm[2] - +rm[1];
    if (miss || /FAIL|失败|异常|\[错误/.test(rm[3]) || /^\s*(?:\d+\.\s*)?(?:FAIL|THROW|WATCHDOG)\b/m.test(report)) {
      bad.push(name + ': ' + rm[0].trim());
      console.log(report);
    }
    console.log(pad(name) + rm[1] + '/' + rm[2] + (rm[3] ? '  ' + rm[3].trim() : ''));
  } else {
    bad.push(name + ': shot 无报告');
    console.log(pad(name) + '?? shot 无报告 ' +
      (report || (s.stderr || '').trim().split('\n').slice(-2).join(' | ') || s.error?.message || ''));
  }
});

function pad(s) { return (s + '                 ').slice(0, 14); }

console.log('\n合计 ' + totalPass + '/' + totalCatch +
  (bad.length ? '\n⚠️  ' + bad.join('\n    ') : '  ✅ 全绿'));
process.exit(bad.length ? 1 : 0);
