// Exercise the real editor with a bridge that lets the test control when saves finish.
const fs = require('node:fs');
const path = require('node:path');

function mockBridge() {
  localStorage.setItem('scripleaf.prefs', JSON.stringify({ autosave: false, live: false }));
  localStorage.setItem('scripleaf.session', JSON.stringify({ v: 1, paths: ['/ws/a.md'], active: '/ws/a.md' }));
  localStorage.setItem('scripleaf.draft.session-a', JSON.stringify({
    id: 'session-a', path: '/ws/a.md', name: 'a.md', content: '# 草稿正文', ts: Date.now(), baseRevision: 'disk-a'
  }));
  window.writeRequests = [];
  window.confirmRequests = [];
  window.confirmAnswer = true;
  window.diskFiles = {};
  window.movedAway = new Set();
  const noop = () => Promise.resolve(null);
  const hold = request => new Promise(resolve => window.writeRequests.push({ ...request, resolve }));
  window.Bridge = {
    available: true,
    ready: () => Promise.resolve(null),
    setTitle: noop,
    status: noop,
    setFile: noop,
    listThemes: noop,
    readFile: path => Promise.resolve({
      path, name: path.split('/').pop(), content: '# 磁盘 ' + path, revision: path === '/ws/a.md' ? 'disk-a' : path,
      ...window.diskFiles[path]
    }),
    save: (path, content, requireExisting, expectedRevision) => {
      if (window.movedAway.has(path) && expectedRevision !== '') {
        return Promise.resolve({ conflict: true, revision: '' });
      }
      if (window.checkRevision && path === '/ws/unchanged-stat.md') {
        window.versionAttempts.push(expectedRevision);
        if (window.externalRevision !== expectedRevision) {
          return Promise.resolve({ conflict: true, revision: window.externalRevision });
        }
      }
      return hold({ path, content, requireExisting, expectedRevision });
    },
    saveAs: (name, content, sourcePath, otherPaths) => hold({ name, content, sourcePath, otherPaths }),
    importFile: () => Promise.resolve({ name: 'import.md', ext: 'md', base64: btoa('# Imported') }),
    confirm: message => {
      window.confirmRequests.push(message);
      return Promise.resolve(window.confirmAnswer);
    }
  };
}

async function testFileFlows() {
  const checks = [];
  function ok(check, description) {
    checks.push((check ? 'PASS ' : 'FAIL ') + description);
  }
  const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(check) {
    for (let i = 0; i < 150; i++) {
      if (check()) return;
      await delay(20);
    }
    throw new Error('condition timed out');
  }
  function edit(content) {
    Editor.enterEdit(0, 0);
    const textarea = document.querySelector('#editor .src');
    textarea.value = content;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    Editor.exitEdit();
  }
  const tabs = () => ScripleafCmd.tabInfo().list;
  const a = () => tabs().find(tab => tab.name === 'a.md');
  const drafts = () => Workbench.listDrafts();
  const dialog = document.getElementById('draft-recovery');

  try {
    await waitFor(() => dialog.open);
    document.getElementById('draft-restore').click();
    await waitFor(() => !dialog.open && Editor.isDirty());
    ok(Editor.getValue() === '# 草稿正文' && Editor.getPath() === '/ws/a.md' && tabs().length === 1,
      '会话已打开同一路径时，用真实草稿替换磁盘正文');
    edit('# 手动保存的版本');
    const firstSave = ScripleafCmd.save();
    await waitFor(() => window.writeRequests.length === 1);
    const first = window.writeRequests.shift();
    ok(first.path === '/ws/a.md' && first.content === '# 手动保存的版本', '手动保存捕获原标签与正文');
    edit('# 保存期间的新修改');
    await ScripleafCmd.openPath('/ws/b.md');
    ok((await drafts()).some(draft => draft.content === '# 保存期间的新修改'), '切页时立即保留未保存草稿');
    first.resolve({ path: first.path });
    await firstSave;
    ok(Editor.getPath() === '/ws/b.md' && Editor.getValue() === '# 磁盘 /ws/b.md', '保存回执不改前台 B');
    ok(a().dirty && a().path === '/ws/a.md', '保存旧版本后，后台 A 仍有未保存修改');
    ScripleafCmd.switchTab(a().id);
    ok(Editor.getValue() === '# 保存期间的新修改', '切回 A 时保留新修改');
    const secondSave = ScripleafCmd.save();
    await waitFor(() => window.writeRequests.length === 1);
    const second = window.writeRequests.shift();
    second.resolve({ path: second.path });
    await secondSave;
    ok(!Editor.isDirty() && !(await drafts()).length, '保存最新版本后清除对应草稿和未保存状态');

    const autosave = document.getElementById('prefs-autosave');
    autosave.checked = true;
    autosave.dispatchEvent(new Event('change'));
    Editor.setAutosaveDelay(200);
    edit('# 自动保存');
    await waitFor(() => window.writeRequests.length === 1);
    const automatic = window.writeRequests.shift();
    await ScripleafCmd.openPath('/ws/b.md');
    automatic.resolve({ path: automatic.path });
    await waitFor(() => !a().dirty);
    ok(automatic.path === '/ws/a.md' && Editor.getPath() === '/ws/b.md', '自动保存完成后只更新原标签');
    autosave.checked = false;
    autosave.dispatchEvent(new Event('change'));

    ScripleafCmd.switchTab(a().id);
    const saveAs = ScripleafCmd.saveAs();
    await waitFor(() => window.writeRequests.length === 1);
    const alternate = window.writeRequests.shift();
    await ScripleafCmd.openPath('/ws/b.md');
    alternate.resolve({ path: '/ws/alternate.md' });
    await saveAs;
    ok(alternate.sourcePath === '/ws/a.md' && alternate.otherPaths.includes('/ws/b.md'),
      '另存为传递原文件与已打开的目标冲突列表');
    const renamed = tabs().find(tab => tab.path === '/ws/alternate.md');
    ok(!!renamed && !renamed.dirty && Editor.getPath() === '/ws/b.md', '另存为只重定向发起操作的标签');
    ScripleafCmd.switchTab(renamed.id);
    ok(Editor.getValue() === '# 自动保存', '另存为后的后台正文保持完整');

    await ScripleafCmd.importFile();
    ok(Editor.isDirty() && !Editor.getPath() && Editor.getValue() === '# Imported', '无附件导入保留未保存状态');
    ok((await drafts()).some(draft => draft.content === '# Imported'), '无附件导入可以从草稿恢复');
    const prompts = window.confirmRequests.length;
    window.confirmAnswer = false;
    ok(!(await ScripleafCmd.closeTab()) && window.confirmRequests.length === prompts + 1 &&
      Editor.getValue() === '# Imported', '关闭导入结果时提示保存保护，取消后正文仍在');
    ScripleafCmd.newTab();
    edit('第二份草稿');
    ScripleafCmd.newTab();
    edit('第三份草稿');
    const interrupted = await drafts();
    ok(interrupted.length === 3 && new Set(interrupted.map(d => d.id)).size === 3 &&
      interrupted.some(d => d.content === '第三份草稿'), '三个标签的草稿独立，最后一次输入无需等待定时器 ' +
        JSON.stringify(interrupted.map(d => d.content)));
    window.confirmAnswer = true;
    await ScripleafCmd.closeTab();
    const remaining = await drafts();
    ok(remaining.length === 2 && interrupted.filter(d => d.content !== '第三份草稿')
      .every(d => remaining.some(current => current.id === d.id)), '关闭并放弃第三份只移除该标签的草稿');

    await Workbench.saveDraft({ id: 'previous-1', content: '上次第一份', name: '旧稿一.md', path: '', ts: Date.now() });
    await Workbench.saveDraft({ id: 'previous-2', content: '上次第二份', name: '旧稿二.md', path: '', ts: Date.now() });
    const list = document.getElementById('draft-list');
    function selectDraft(id) {
      list.value = id;
      list.dispatchEvent(new Event('change'));
    }
    await ScripleafCmd.recoverDrafts();
    ok(dialog.open && list.options.length === 2, '恢复窗口显示上次留下的草稿，排除当前正在编辑的草稿');
    selectDraft('previous-1');
    ok(document.getElementById('draft-preview').textContent === '上次第一份', '选择草稿会显示对应正文');
    dialog.close();
    await ScripleafCmd.recoverDrafts();
    ok(list.options.length === 2, '稍后处理保留两份记录');
    selectDraft('previous-1');
    document.getElementById('draft-restore').click();
    await waitFor(() => list.options.length === 1);
    ok(Editor.getValue() === '上次第一份' && Editor.isDirty() &&
      (await drafts()).some(d => d.id === 'previous-1'), '恢复后保留原草稿记录，直到保存文档');
    document.getElementById('draft-discard').click();
    await waitFor(() => !dialog.open);
    ok(!(await drafts()).some(d => d.id === 'previous-2') && Editor.getValue() === '上次第一份',
      '单独丢弃另一篇，保留已经恢复的正文');

    const movedAway = window.movedAway;
    Bridge.fsStat = path => movedAway.has(path) ? Promise.reject(new Error('moved')) : Promise.resolve({ mtime: 1, size: 10 });
    await ScripleafCmd.openPath('/ws/move.md');
    const movedId = tabs().find(tab => tab.path === '/ws/move.md').id;
    autosave.checked = true;
    autosave.dispatchEvent(new Event('change'));
    edit('![原图](assets/pic.png)');
    movedAway.add('/ws/move.md');
    await ScripleafCmd.openPath('/ws/b.md');
    ScripleafCmd.nativeRetarget(movedId, '/ws/move.md', '/ws/sub/moved.md');
    await delay(250);
    ok(!window.writeRequests.length, 'A 已移动时，切页触发的自动保存不会重建旧文件');
    autosave.checked = false;
    autosave.dispatchEvent(new Event('change'));
    ok(Editor.getPath() === '/ws/b.md' && Editor.getValue() === '# 磁盘 /ws/b.md',
      'A 移动回执在 B 活动时到达，B 的路径和正文保持正确');
    ScripleafCmd.switchTab(movedId);
    ok(Editor.getPath() === '/ws/sub/moved.md' && Editor.getValue() === '![原图](../assets/pic.png)' &&
      (await drafts()).some(d => d.path === '/ws/sub/moved.md' && d.baseRevision === '/ws/move.md'),
      '切回 A 时得到移动后的路径、正确的图片引用和更新的草稿路径');
    ScripleafCmd.nativeRetarget(movedId, '/ws/move.md', '/ws/stale.md');
    ok(Editor.getPath() === '/ws/sub/moved.md', '忽略与当前路径不符的过期移动回执');

    window.diskFiles['/ws/external.md'] = { content: '磁盘上的新内容', revision: 'new-external-version' };
    await ScripleafCmd.openPath('/ws/external.md');
    await Workbench.saveDraft({
      id: 'external-draft', path: '/ws/external.md', name: 'external.md', content: '崩溃前未保存的内容',
      baseRevision: 'old-external-version', ts: Date.now()
    });
    await ScripleafCmd.recoverDrafts();
    selectDraft('external-draft');
    document.getElementById('draft-restore').click();
    await waitFor(() => !dialog.open && Editor.getValue() === '崩溃前未保存的内容');
    ok(!Editor.getPath() && Editor.isDirty() && !window.writeRequests.length,
      '磁盘版本较新时，草稿恢复到未绑定原文件的独立副本');
    await ScripleafCmd.openPath('/ws/external.md');
    ok(Editor.getValue() === '磁盘上的新内容' && !Editor.isDirty(),
      '原文件和原标签均保留外部写入的新内容');

    localStorage.setItem('scripleaf.draft', JSON.stringify({
      path: '/ws/external.md', name: 'external.md', content: '旧格式草稿无版本', ts: Date.now()
    }));
    await ScripleafCmd.recoverDrafts();
    selectDraft('legacy');
    document.getElementById('draft-restore').click();
    await waitFor(() => !dialog.open && Editor.getValue() === '旧格式草稿无版本');
    ok(!Editor.getPath() && !(await drafts()).some(d => d.id === 'legacy'),
      '没有版本记录的历史草稿也保守地恢复为独立副本');

    const conflictPath = '/ws/unchanged-stat.md';
    window.diskFiles[conflictPath] = { content: '# 原始', revision: 'original', mtime: 1234, size: 12 };
    await ScripleafCmd.openPath(conflictPath);
    window.checkRevision = true;
    window.externalRevision = 'external';
    window.versionAttempts = [];
    edit('# 本地修改');
    const beforeConflict = window.confirmRequests.length;
    window.confirmAnswer = false;
    await ScripleafCmd.save();
    ok(window.versionAttempts[0] === 'original' && window.confirmRequests.length === beforeConflict + 1 &&
      !window.writeRequests.length && Editor.isDirty(), '大小和修改时间相同的外部写入仍会提示冲突，取消后保持未保存状态');

    autosave.checked = true;
    autosave.dispatchEvent(new Event('change'));
    edit('# 本地自动保存');
    await waitFor(() => window.versionAttempts.length === 2);
    ok(!window.writeRequests.length && window.confirmRequests.length === beforeConflict + 1 && Editor.isDirty(),
      '自动保存遇到内容冲突时停止写入并保留草稿');
    autosave.checked = false;
    autosave.dispatchEvent(new Event('change'));

    let approvals = 0;
    window.Bridge.confirm = () => {
      approvals++;
      if (approvals === 1) window.externalRevision = 'external-again';
      return Promise.resolve(true);
    };
    const overwrite = ScripleafCmd.save();
    await waitFor(() => window.writeRequests.length === 1);
    const verified = window.writeRequests.shift();
    verified.resolve({ path: conflictPath, revision: 'saved' });
    await overwrite;
    ok(approvals === 2 && window.versionAttempts.slice(-3).join(',') === 'original,external,external-again' &&
      verified.expectedRevision === 'external-again' && !Editor.isDirty(), '确认后磁盘再变时重新确认最新版本再写入');

    const quitA = '/ws/quit-a.md', quitB = '/ws/quit-b.md';
    const backend = [];
    window.Bridge.writeDraft = draft => {
      if (draft.path !== quitA) return Promise.resolve();
      return new Promise((resolve, reject) => backend.push({ draft, resolve, reject }));
    };
    await ScripleafCmd.openPath(quitA);
    edit('后台标签的最新修改');
    await ScripleafCmd.openPath(quitB);
    await waitFor(() => backend.length === 1);
    backend[0].reject(new Error('simulated background failure'));
    await delay(20);
    const failedQuit = ScripleafCmd.flushRecovery(false);
    await waitFor(() => backend.length === 2);
    backend[1].reject(new Error('simulated retry failure'));
    ok((await failedQuit) === false && !Editor.isDirty() && window.__appDirty,
      '后台草稿之前失败时退出会重试，仍然失败就不报告成功');

    let stalledFinished = false;
    const stalled = ScripleafCmd.flushRecovery(false).then(result => { stalledFinished = true; return result; });
    await waitFor(() => backend.length === 3);
    await delay(20);
    ok(!stalledFinished && backend[2].draft.content === '后台标签的最新修改',
      '等待后台标签写盘确认，挂起的请求不会报告成功');
    const retryQuit = ScripleafCmd.flushRecovery(true);
    await waitFor(() => backend.length === 4);
    ok(backend[3].draft.id === backend[2].draft.id &&
      backend[3].draft.content === backend[2].draft.content && !stalledFinished,
      '超时后重试重发同一后台草稿，不复用挂起的回执');
    backend[3].resolve();
    ok((await retryQuit) === true && Editor.getPath() === quitB && !stalledFinished,
      '后台草稿确认写盘后才允许退出，并保持 B 为当前标签');
    backend[2].resolve();
    await stalled;

    await ScripleafCmd.openPath(quitA);
    edit('等待退出的第一个版本');
    const latestQuit = ScripleafCmd.flushRecovery(false);
    await waitFor(() => backend.length === 5);
    edit('等待退出期间的最新版本');
    await ScripleafCmd.openPath(quitB);
    await waitFor(() => backend.length === 6);
    let latestFinished = false;
    latestQuit.then(() => { latestFinished = true; });
    backend[4].resolve();
    await delay(30);
    ok(!latestFinished && backend[5].draft.content === '等待退出期间的最新版本',
      '退出过程中有新修改时继续等待最新版，而不是只等待最初的快照');
    backend[5].resolve();
    ok((await latestQuit) === true, '最新版确认写盘后退出检查通过');


  } catch (error) {
    checks.push('FAIL ' + error.message);
  }
  const pass = checks.filter(check => check.startsWith('PASS ')).length;
  window.__report = 'FILEFLOWS ' + pass + '/' + checks.length + '\n' + checks.join('\n');
}

const app = path.join(__dirname, '..', 'app');
const source = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const output = path.join(app, '__fileflows_harness.html');
fs.writeFileSync(output, source.replace('</body>', () =>
  '<script>(' + mockBridge + ')(); window.addEventListener("load", ' + testFileFlows + ');</script>\n</body>'));
console.log('harness →', output);
