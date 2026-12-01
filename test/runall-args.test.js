#!/usr/bin/env node
// Regression test for runall.js argument validation.
const { spawnSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
function assertRejected(args, label, pattern) {
  const result = spawnSync(process.execPath, ['test/runall.js'].concat(args), {
    cwd: root,
    encoding: 'utf8'
  });
  const output = (result.stdout || '') + (result.stderr || '');
  if (result.status === 0) {
    console.error('FAIL ' + label + ' must return a non-zero status');
    console.error(output);
    process.exit(1);
  }
  if (!pattern.test(output)) {
    console.error('FAIL ' + label + ' error must identify the invalid argument');
    console.error(output);
    process.exit(1);
  }
  console.log('PASS ' + label + ' is rejected');
}

function assertAccepted(args, label, expected) {
  const result = spawnSync(process.execPath, ['test/runall.js'].concat(args), {
    cwd: root,
    encoding: 'utf8'
  });
  const output = (result.stdout || '') + (result.stderr || '');
  if (result.status !== 0 || !expected.test(output)) {
    console.error('FAIL ' + label + ' should pass through the runner');
    console.error(output);
    process.exit(1);
  }
  console.log('PASS ' + label + ' is accepted');
}

assertRejected(['definitely-not-a-suite'], 'unknown suite', /未知套件|unknown suite/i);
assertRejected(['--definitely-not-an-option'], 'unknown option', /未知选项|unknown option/i);
assertRejected(['--node-only', 'table'], 'filtered harness suite', /node-only|纯 Node|没有可运行套件/i);
assertAccepted(['save-path-safety'], 'node:test TAP summary using ℹ prefixes', /10 passed, 0 failed[\s\S]*合计 10\/10/);
console.log('4 passed, 0 failed');
