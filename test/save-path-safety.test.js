'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const I = require('../app/js/imgman.js');
function save(text, options) {
  I.setOptions(Object.assign({ relative: true, dotSlash: false, escape: false }, options));
  return I.saveImageContext(text, '/old/docs/a.md', '/new/b.md', '', {}).content;
}
test('only real inline destinations change, preserving spelling, titles, suffixes and mixed EOLs', () => {
  const source = '[abs](/fixed/a.md) [url](https://example.com/a) [anchor](#here) [query](?q=1)\r\n' +
    '`[code](code.md)` `` `[nested](nested.md)` `` \\[escaped](escape.md)\n' +
    '```md\r\n[fenced](fenced.md)\n```\r\n' +
    '    [indented](indent.md)\r\n\n' +
    '[a [b]](  <folder/a b.md?q=x#top>  \'keep title\')\r\n' +
    '[escape](a\\(b\\).md?x=1#top "keep \\"quotes\\"")\n';
  const expected = source.replace('<folder/a b.md?q=x#top>', '<../old/docs/folder/a b.md?q=x#top>')
    .replace('(a\\(b\\).md?', '(../old/docs/a\\(b\\).md?');
  assert.equal(save(source), expected);
});
test('reference-only documents rebase full, collapsed and shortcut links, preserving definitions', () => {
  const source = '[Full][ID] [Collapse][] [Shortcut]\r\n' +
    '`[Code][hidden]` \\[Escaped][escape]\n\n' +
    '[ID]: <folder/a b.md?q=x#h> \'title\'\r\n' +
    '[Collapse]: c\\(d\\).md "keep"\n[Shortcut]: s%20t.md#top\r\n' +
    '[hidden]: hidden.md\n[escape]: escape.md\r\n[unused]: unused.md\n';
  const expected = source.replace('<folder/a b.md?q=x#h>', '<../old/docs/folder/a b.md?q=x#h>')
    .replace(': c\\(d\\).md', ': ../old/docs/c\\(d\\).md')
    .replace(': s%20t.md#top', ': ../old/docs/s%20t.md#top');
  assert.equal(save(source), expected);
});
test('image rebasing preserves destination escapes, titles, suffixes and code', () => {
  const source = '---\ntypora-root-url: ./pictures\n---\n' +
    '![alt]( <a%20b.png?q=x#h>  \'same title\' =100x20)\r\n' +
    '`![code](a.png)` \\![escaped](b.png)\n' +
    '![ref][pic]\r\n[pic]: <c%20d.png?q=x#h> \'ref title\'\n';
  const expected = source.replace('<a%20b.png?q=x#h>', '<../../old/docs/pictures/a%20b.png?q=x#h>')
    .replace('<c%20d.png?q=x#h>', '<../../old/docs/pictures/c%20d.png?q=x#h>');
  assert.equal(save(source), expected);
});
test('shared image/link references retain their distinct root semantics', () => {
  const source = '---\ntypora-root-url: /shared/images\n---\n' +
    '![picture][both] [note][both]\n\n[both]: file.md#h \'keep title\'\n';
  const expected = source.replace('[note][both]', '[note](../old/docs/file.md#h \'keep title\')');
  assert.equal(save(source), expected);
});
test('container fenced code is protected, including tilde fences and embedded backticks', () => {
  const source = '> ~~~md\n> [quote](quote.md)\n> ![quote](quote.png)\n> ~~~\n\n' +
    '- ~~~md\n  [list](list.md)\n  ~~~\n\n' +
    '[live](live.md)\n';
  assert.equal(save(source), source.replace('(live.md)', '(../old/docs/live.md)'));
});
test('new wrappers enclose suffixes and handle unbalanced parentheses in source directories', () => {
  I.setOptions({ relative: true, dotSlash: false, escape: false });
  for (const dir of ['/old space/docs', '/old(paren/docs']) {
    const source = '[note](note.md?q=1#top \'title\')\r\n';
    const target = '../' + dir.slice(1) + '/note.md?q=1#top';
    assert.equal(I.saveImageContext(source, dir + '/a.md', '/new/b.md', '', {}).content,
      '[note](<' + target + '> \'title\')\r\n');
  }
});
test('same-directory saves are byte-preserving and folder links retain trailing slashes', () => {
  const same = '[note](./a.md?q#h) [dir](./folder/)\r\n';
  assert.equal(I.saveImageContext(same, '/old/docs/a.md', '/old/docs/b.md', '', {}).content, same);
  assert.equal(save('[dir](folder/#h)\n'), '[dir](../old/docs/folder/#h)\n');
  assert.equal(I.saveImageContext('[dir](..#h)', '/old/docs/a.md', '/old/b.md', '', {}).content, '[dir](.#h)');
});
test('escape parity distinguishes literal syntax from real links and images', () => {
  const source = String.raw`\[literal](literal.md) \\[real](real.md) \![literal](literal.png) \\![real](real.png)`;
  const expected = source.replace('(real.md)', '(../old/docs/real.md)')
    .replace('(real.png)', '(../old/docs/real.png)');
  assert.equal(save(source), expected);
});
test('temporary image copies never enroll ordinary links, code or suffixes as files', () => {
  I.setOptions({ relative: true, dotSlash: false, escape: false });
  const source = '[note](/scratch/note.md?q#h) ![pic](/scratch/a.png?q#h)\r\n' +
    '`![code](/scratch/code.png)`\n';
  const pending = I.saveImageContext(source, '', '/new/b.md', '/scratch', {});
  assert.deepEqual(pending.pending, ['/scratch/a.png']);
  assert.equal(pending.content, source);
  const copied = I.saveImageContext(source, '', '/new/b.md', '/scratch', {
    '/scratch/a.png': '/new/assets/a.png'
  });
  assert.deepEqual(copied.pending, []);
  assert.equal(copied.content, source.replace('(/scratch/a.png?q#h)', '(assets/a.png?q#h)'));
  assert.equal(I.saveImageContext('[note](note.md)', '', '/new/b.md', '', {}).content, '[note](note.md)');
});
test('ordinary links use document directories, never image roots or preferences', () => {
  const front = '---\ntypora-root-url: /shared/images\n---\n';
  assert.equal(save(front + '[note](note.md#top)', { relative: false, dotSlash: true, escape: true }),
    front + '[note](../old/docs/note.md#top)');
});
