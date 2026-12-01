'use strict';
const assert = require('assert');
const EOL = require('../app/js/eol.js');

// Far above the former six-million-cell cutoff; compare every byte, not
// merely normalized text or the endpoints of the changed region.
const rows = Array.from({ length: 20000 }, (_, i) => 'line-' + i);
const endings = rows.map((_, i) => ['\r\n', '\n', '\r'][i % 3]);
const raw = rows.map((line, i) => line + endings[i]).join('');
const edited = rows.slice();
edited.splice(17000, 0, 'insert-late');
edited.splice(1000, 0, 'insert-early');
const expected = rows.map((line, i) =>
  (i === 1000 ? 'insert-early\r\n' : i === 17000 ? 'insert-late\r\n' : '') + line + endings[i]).join('');
assert.strictEqual(EOL.forSave(edited.join('\n') + '\n', 'keep', raw, 'lf') === expected, true,
  'separate insertions preserve all interior mixed endings in large files');
console.log('✓ large-file separate insertions preserve mixed endings');

assert.strictEqual(EOL.forSave('alpha\nCHANGED\nkeep\nother\nTAIL\n', 'keep',
  'alpha\r\nbeta\rkeep\nother\r\ntail\r', 'lf'),
  'alpha\r\nCHANGED\rkeep\nother\r\nTAIL\r',
  'separate replacements inherit their own original terminators');
console.log('✓ replacements retain their original terminators');

assert.strictEqual(EOL.forSave('head\ndup\nCHANGED\ndup\ntail\n', 'keep',
  'head\r\ndup\nremove\rchange\r\ndup\rtail\n', 'lf'),
  'head\r\ndup\nCHANGED\rdup\rtail\n',
  'duplicate anchors survive deletion; ambiguous replacement gap pairs in order');
assert.strictEqual(EOL.forSave('a\nx\ny\nb\n', 'keep', 'a\r\nold\rb\n', 'lf'),
  'a\r\nx\ry\r\nb\n', 'replacement inherits CR; surplus insertion uses fallback');
assert.strictEqual(EOL.forSave('a\nb', 'keep', 'a\r\nb\r', 'lf'), 'a\r\nb');
assert.strictEqual(EOL.forSave('a\nb\n', 'keep', 'a\r\nb', 'lf'), 'a\r\nb\r\n');
console.log('✓ deletion, duplicate lines, replacement growth and final newline');

// Baselines are deliberately compact for uniform files and lossless for
// mixed files. Verify both the representation and the subsequent save.
for (const source of ['', 'plain', 'a\nb\n', 'a\r\nb\r\n', 'a\rb\r', raw]) {
  const baseline = EOL.baseline(source);
  const breaks = source.match(/\r\n|\r|\n/g) || [];
  assert.strictEqual(baseline, breaks.every(e => e === breaks[0]) ? breaks[0] || '' : source);
  assert.strictEqual(EOL.forSave(EOL.toLF(source), 'keep', baseline, 'crlf'), source);
}
assert.strictEqual(EOL.forSave('a\nb\n', 'keep', null, 'crlf'), 'a\r\nb\r\n');
assert.strictEqual(EOL.forSave('a\nb\n', 'keep', '\r', 'lf'), 'a\rb\r');
assert.strictEqual(EOL.forSave('a\nb\n', 'lf', raw, 'crlf'), 'a\nb\n');
assert.strictEqual(EOL.forSave('a\nb\n', 'crlf', raw, 'lf'), 'a\r\nb\r\n');
assert.strictEqual(EOL.forSave(EOL.toLF(expected), 'keep', EOL.baseline(expected), 'lf'), expected,
  'refreshing the mixed baseline after saving is idempotent');
console.log('✓ compact/mixed baselines, explicit modes and repeat saves');

// Large separated replacement/deletion, including repeated rows. All
// unaffected row endings are checked by constructing the byte-level oracle.
const changed = rows.slice();
changed[200] = 'updated-200';
changed.splice(15000, 1);
const changedRaw = rows.map((line, i) => i === 15000 ? '' :
  (i === 200 ? 'updated-200' : line) + endings[i]).join('');
assert.strictEqual(EOL.forSave(changed.join('\n') + '\n', 'keep', raw, 'lf') === changedRaw, true);
const repeated = Array.from({ length: 12000 }, (_, i) => i % 4 === 0 ? 'duplicate' : 'row-' + i);
const repeatedRaw = repeated.map((line, i) => line + endings[i]).join('');
const repeatEdit = repeated.slice();
repeatEdit.splice(10000, 1);
repeatEdit.splice(1000, 0, 'new-row');
const repeatExpected = repeated.map((line, i) => (i === 1000 ? 'new-row\r\n' : '') +
  (i === 10000 ? '' : line + endings[i])).join('');
assert.strictEqual(EOL.forSave(repeatEdit.join('\n') + '\n', 'keep', repeatedRaw, 'lf') === repeatExpected, true);
console.log('✓ large replacement/deletion and repeated-line insert/delete');
