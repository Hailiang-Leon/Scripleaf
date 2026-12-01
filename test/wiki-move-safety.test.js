// Wiki rename safety: resolve the pre-move workspace, not just possible paths.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const W = require('../app/js/workbench.js');
const note = (path, content = '') => ({ path, content });

const cases = [
  { name: 'same-directory match wins over root', from: '/ws/client/Plan.md',
    others: ['/ws/Plan.md'], target: 'Plan', expected: 'New' },
  { name: 'root shadows a nested fallback', from: '/ws/research/Plan.md',
    others: ['/ws/Plan.md'], target: 'Plan', expected: null },
  { name: 'same-directory nested path shadows root-relative title', from: '/ws/research/Plan.md',
    others: ['/ws/client/research/Plan.md'], target: 'research/Plan', expected: null },
  { name: 'root-relative path is used after same-directory miss', from: '/ws/research/Plan.md',
    others: ['/ws/client/Plan.md'], target: 'research/Plan', expected: 'research/New' },
  { name: 'tree fallback uses first suffix match, not any same-name note', from: '/ws/z/Plan.md',
    others: ['/ws/a/Plan.md'], target: 'Plan', expected: null },
  { name: 'tree fallback selects renamed note if it is first', from: '/ws/a/Plan.md',
    others: ['/ws/z/Plan.md'], target: 'Plan', expected: 'New', first: true },
  { name: 'tree exact title wins before earlier suffix match', from: '/ws/research/Plan.md',
    others: ['/ws/archive/research/Plan.md'], target: 'RESEARCH/PLAN', expected: 'research/New' },
  { name: 'tree suffix matches a nested partial path', from: '/ws/archive/research/Plan.markdown',
    others: [], target: './research/Plan', expected: 'research/New' },
  { name: 'explicit non-md extension can resolve through the tree', from: '/ws/research/Plan.txt',
    others: [], target: 'plan.TXT', expected: 'New' },
  { name: 'absolute path resolves only the named note', from: '/ws/research/Plan.md',
    others: ['/ws/client/Plan.md'], target: '/ws/research/Plan.md', expected: 'research/New' },
  { name: 'relative parent path resolves the old note', from: '/ws/research/Plan.md',
    others: ['/ws/client/Plan.md'], target: '../research/Plan', expected: 'research/New' },
  { name: 'heading-only references never target a different file', from: '/ws/research/Plan.md',
    others: [], target: '', expected: null },
  { name: 'missing reference is not renamed', from: '/ws/research/Plan.md',
    others: [], target: 'Missing', expected: null }
];
for (const c of cases) {
  for (const state of ['before', 'after', 'omitted']) {
    test(`${c.name} (${state} move inventory)`, () => {
      const indexPath = '/ws/client/Index.md';
      const original = `[[${c.target}#Heading|Alias|extra]]`;
      const moved = note(state === 'before' ? c.from : '/ws/research/New.md');
      const records = c.others.map(p => note(p));
      if (state !== 'omitted') c.first ? records.unshift(moved) : records.push(moved);
      const notes = [note(indexPath, original), ...records];
      const result = W.rewriteRefsForMove(notes, c.from, '/ws/research/New.md', '/ws');
      // An omitted target is appended, so a competing suffix retains its precedence.
      const expected = state === 'omitted' && c.first ? null : c.expected;
      assert.deepEqual(result, expected === null ? { changed: [], totalCount: 0 } : {
        changed: [{ path: indexPath, content: `[[${expected}#Heading|Alias|extra]]`, count: 1 }], totalCount: 1
      });
    });
  }
}

test('backlinks respect same-directory shadowing and tree fallback', () => {
  const notes = [note('/ws/client/Index.md', '[[Plan]]'), note('/ws/client/Plan.md'),
    note('/ws/research/Plan.md'), note('/ws/else/Index.md', '[[Plan]]')];
  assert.deepEqual(W.scanBacklinks(notes, '/ws/research/Plan.md', '/ws'), []);
  const onlyNested = notes.filter(n => n.path !== '/ws/client/Plan.md');
  assert.deepEqual(W.scanBacklinks(onlyNested, '/ws/research/Plan.md', '/ws').map(n => n.path),
    ['/ws/client/Index.md', '/ws/else/Index.md']);
});

test('code examples stay unchanged while multiple real aliases and anchors are retained', () => {
  const text = '[[Plan#A|one]] [[Plan#B|two]]\n`[[Plan]]`\n```md\n[[Plan]]\n```\n\\[[Plan]]';
  const result = W.rewriteRefsForMove([note('/ws/Index.md', text), note('/ws/Plan.md')],
    '/ws/Plan.md', '/ws/New.md', '/ws');
  assert.equal(result.totalCount, 2);
  assert.equal(result.changed[0].content, text.replace('Plan#A', 'New#A').replace('Plan#B', 'New#B'));
});

test('tree fallback reconstructs old name after notes already contain the destination', () => {
  const notes = [note('/ws/client/Index.md', '[[pLaN#heading|Alias|extra]]'),
    { ...note('/ws/research/Experiment.md'), name: 'Experiment.md', rel: 'research/Experiment.md' }];
  const before = JSON.stringify(notes);
  const result = W.rewriteRefsForMove(notes, '/ws/research/Plan.md', '/ws/research/Experiment.md', '/ws');
  assert.deepEqual(result, { changed: [{ path: '/ws/client/Index.md',
    content: '[[Experiment#heading|Alias|extra]]', count: 1 }], totalCount: 1 });
  assert.equal(JSON.stringify(notes), before, 'input records are not mutated');
});

test('same-directory note shadows the renamed root note', () => {
  const notes = [note('/ws/client/Index.md', '[[Plan#heading|Alias]]'),
    note('/ws/client/Plan.md'), note('/ws/Plan.md')];
  assert.deepEqual(W.rewriteRefsForMove(notes, '/ws/Plan.md', '/ws/New.md', '/ws'),
    { changed: [], totalCount: 0 });
});
