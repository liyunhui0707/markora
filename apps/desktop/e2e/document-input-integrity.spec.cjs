'use strict';
const {test,expect,_electron} = require('@playwright/test');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const {clickWorkspaceControl} = require('./helpers/document-workspace-control.cjs');
const {focusNativeWindow} = require('./helpers/document-native-selection.cjs');
const {stopOwnedElectron} = require('./helpers/document-owned-stop.cjs');
const {observeInput,drainInput,digest,holdRead,releaseRead,verifyBurst,draftEvidence} = require('./helpers/document-input-observer.cjs');

test('burst typing, close and restore: held vs normal read, immediate vs backed-up close', async ({},info) => {
  test.setTimeout(240000);
  const executablePath = process.env.E2E_ELECTRON_EXECUTABLE;
  if (!executablePath) throw Error('Isolated Electron required');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-input-')));
  const drafts = path.join(root,'drafts');
  await fs.mkdir(info.outputDir,{recursive:true});
  const app = await _electron.launch({executablePath, cwd:root, chromiumSandbox:true,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy',
      '--document-drafts-test-root='+drafts,'--document-recents-test-root='+path.join(root,'recents')],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}});
  const exit = new Promise(resolve => app.process().once('close',(code,signal) => resolve({code,signal})));
  const errors = [], rows = [], raw = '[link](https://example.com).';
  let page, current, expected = '写作位置：';
  const snapshot = () => page.evaluate(async () => (await window.documentDemo.snapshot({
    sessionId:document.querySelector('#documents').value})).snapshot);
  try {
    page = await app.firstWindow();
    page.on('pageerror',e => errors.push(e.message));
    await app.evaluate(({BrowserWindow,dialog}) => {
      dialog.showMessageBox = async (_win,options) => {
        if (options.buttons?.[1] !== '保留草稿并关闭') throw Error('Unexpected prompt');
        return {response:1};
      };
      BrowserWindow.getAllWindows()[0].show();
    });
    await focusNativeWindow(app,page);
    await page.locator('#empty-new').click();
    const body = page.locator('#editor .tiptap > p').last();
    await body.click();
    await page.keyboard.insertText(expected);
    await expect.poll(async () => (await snapshot())?.source).toBe(expected);
    await observeInput(app,page,raw);
    for (let i=0;i<60;i++) {
      const held = i%2 === 1, immediate = i%4 < 2;
      current = {i,held,immediate};
      await body.evaluate(node => {
        const editor = node.closest('.tiptap').editor;
        editor.view.focus();
        editor.commands.setTextSelection(editor.state.doc.content.size-1);
      });
      if (held) await holdRead(app,page);
      try { await page.keyboard.type(raw); }
      finally { if (held) await releaseRead(app); }
      expected += raw;
      current.sha256 = digest(expected);
      if (!immediate) {
        await expect.poll(async () => {
          const s = await snapshot();
          return s?.draftBackup?.state === 'backed-up' && s.revision === s.draftBackup.revision && s.source === expected;
        }).toBe(true);
      }
      await clickWorkspaceControl(page,'close-current-document');
      await expect(page.locator('#empty-new')).toBeVisible();
      const catalog = await page.evaluate(() => window.documentDemo.listDrafts());
      expect(catalog.drafts).toHaveLength(1);
      const [draft] = catalog.drafts;
      current.disk = await draftEvidence(drafts,draft.id);
      expect(current.disk.hash).toBe(current.sha256);
      await clickWorkspaceControl(page,'show-drafts');
      await page.locator('[data-draft-id="'+draft.id+'"]').getByRole('button',{name:'恢复副本'}).click();
      await expect(body).toBeVisible();
      const restored = await snapshot();
      expect(restored.source).toBe(expected);
      expect(restored).toMatchObject({canUndo:false,canRedo:false,revision:0,dirty:false});
      const {keys,receipts} = current.trace = await drainInput(app,page);
      const edits = receipts.filter(r => ['edit','format'].includes(r.operation));
      const typed = keys.filter(row => row.type === 'keydown' && row.trusted);
      verifyBurst(current.trace,expected.slice(0,-raw.length),raw);
      expect(current.disk.revision).toBe(edits.at(-1).revision);
      expect(receipts.find(r => r.operation === 'restore-draft')).toMatchObject({revision:0,sha256:current.sha256});
      expect(receipts.every(r => r.ok)).toBe(true);
      rows.push({...current,trace:undefined,keys:typed.length,edits:edits.length});
      if (i%10 === 9) console.log('input-integrity rounds:',i+1);
    }
    expect(errors).toEqual([]);
  } finally {
    if (current && rows.length < 60 && !current.trace) current.trace = await drainInput(app,page).catch(() => null);
    const stopped = await stopOwnedElectron({app,exit});
    await fs.writeFile(info.outputPath('input-integrity.json'),JSON.stringify({root,rows,current,errors,stopped},null,2));
    expect(stopped).toEqual({code:0,signal:null,forced:false});
  }
});
