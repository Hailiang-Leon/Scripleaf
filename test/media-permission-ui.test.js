// Exercise the real image menu; only native folder selection and the DOM are stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ImgMan = require('../app/js/imgman.js');
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (error) { failed++; console.log('✗ ' + name + ': ' + error.message); }
}
function setup(selected, readOnly, href) {
  const raw = '![fixture](' + (href || '../private/image.png') + ')';
  const actions = [], events = [], messages = [], selections = [];
  let html = '', src = href || '../private/image.png';
  const menu = {
    classList: { add() {}, remove() {} }, style: {}, offsetHeight: 200,
    setAttribute() {},
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; },
    querySelectorAll() {
      actions.length = 0;
      return Array.from(html.matchAll(/<button[^>]*data-k="(\d+)"[^>]*>([^<]*)<\/button>/g), match => {
        const action = { label: match[2], click: null };
        actions.push(action);
        return { getAttribute() { return match[1]; }, addEventListener(type, fn) { action.click = fn; } };
      });
    }
  };
  const image = {
    getAttribute(name) { return name === 'data-s' ? '0' : (name === 'src' ? src : null); },
    removeAttribute(name) { if (name === 'src') { events.push('remove'); src = null; } },
    setAttribute(name, value) { if (name === 'src') { events.push('retry'); src = value; } },
    closest() { return { getAttribute() { return '0'; } }; }
  };
  global.document = { addEventListener() {}, getElementById() { return menu; }, querySelectorAll() { return [image]; } };
  global.window = { innerWidth: 1200, innerHeight: 900 };
  ImgMan.init({
    getRaw() { return raw; }, getText() { return raw; },
    documentTarget() { return { path: '/docs/note.md' }; },
    isReadOnly() { return !!readOnly; },
    mapRaw() { throw new Error('Authorization must not edit Markdown or undo history'); },
    toast(message) { messages.push(message); },
    Bridge: { chooseFolder(purpose) { selections.push(purpose); return Promise.resolve(selected); } }
  });
  ImgMan.menuFor(image, 100, 100);
  return { actions, events, messages, selections, image, raw };
}
async function clickPermission(fixture) {
  const action = fixture.actions.find(item => item.label === '允许访问图片文件夹…');
  assert.ok(action, 'missing explicit image-folder permission action');
  action.click();
  await new Promise(resolve => setImmediate(resolve));
}
(async () => {
  await test('the real bridge forwards the permission purpose and has no automatic grant API', async () => {
    let payload;
    const window = { webkit: { messageHandlers: { bridge: { postMessage(message) { payload = message; } } } } };
    const context = vm.createContext({ window, Promise });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/js/bridge.js'), 'utf8'), context);
    const pending = context.Bridge.chooseFolder('media');
    assert.equal(payload.method, 'chooseFolder');
    assert.equal(payload.params.purpose, 'media');
    assert.equal(context.Bridge.allowMedia, undefined);
    window.__bridgeResolve(payload.id, true, null);
    await pending;
  });
  await test('image access changes only after the user selects a folder', async () => {
    const f = setup('/private/pictures', false);
    assert.equal(f.selections.length, 0);
    assert.equal(f.events.length, 0);
    await clickPermission(f);
    assert.deepEqual(f.selections, ['media']);
    assert.deepEqual(f.events, ['remove', 'retry']);
    assert.equal(f.image.getAttribute('src'), '../private/image.png');
  });
  await test('cancelling folder selection does not retry images or report success', async () => {
    const f = setup(null, false);
    await clickPermission(f);
    assert.equal(f.events.length, 0);
    assert.equal(f.messages.length, 0);
  });
  await test('read-only documents can authorize images without editing their contents', async () => {
    const f = setup('/private/pictures', true);
    await clickPermission(f);
    assert.deepEqual(f.events, ['remove', 'retry']);
  });
  await test('remote images cannot trigger local-folder authorization', async () => {
    const f = setup('/private/pictures', false, 'https://example.com/image.png');
    await clickPermission(f);
    assert.equal(f.selections.length, 0);
  });
  await test('file URL references retain a manual authorization path', async () => {
    const f = setup('/private/pictures', false, 'file:///private/pictures/image.png');
    await clickPermission(f);
    assert.deepEqual(f.selections, ['media']);
  });
  await test('authorizing local images does not reload remote or embedded images', async () => {
    const f = setup('/private/pictures', false);
    const unchanged = src => ({ getAttribute() { return src; }, removeAttribute() { throw new Error('non-local image was reloaded'); } });
    global.document.querySelectorAll = () => [f.image, unchanged('https://example.com/a.png'), unchanged('data:image/png;base64,AA==')];
    await clickPermission(f);
    assert.deepEqual(f.events, ['remove', 'retry']);
    assert.ok(!f.messages.some(message => message.indexOf('图片授权失败') === 0));
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  delete global.document; delete global.window;
});
