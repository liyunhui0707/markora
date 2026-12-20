'use strict';
const {test,expect,_electron} = require('@playwright/test');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const {focusNativeWindow} = require('./helpers/document-native-selection.cjs');
const {stopOwnedElectron} = require('./helpers/document-owned-stop.cjs');

test('ready writer receives the first burst after new, tab switch and save', async ({},info) => {
  const executablePath = process.env.E2E_ELECTRON_EXECUTABLE;
  if (!executablePath) throw Error('Isolated Electron required');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-first-input-')));
  const vault=info.outputPath('vault'), targets=['A.md','B.md'].map(name=>path.join(vault,name));
  await fs.mkdir(vault,{recursive:true,mode:0o700});
  const app = await _electron.launch({executablePath,cwd:root,chromiumSandbox:true,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy',
      '--document-writing-open','--document-automatic-files','--document-drafts-test-root='+path.join(root,'drafts'),
      '--document-recents-test-root='+path.join(root,'recents'),'--document-original-saves-test-root='+path.join(root,'versions')],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}});
  const exit = new Promise(resolve => app.process().once('close',(code,signal) => resolve({code,signal})));
  const stages = [],errors=[];
  try {
    const page = await app.firstWindow();
    page.on('pageerror',e=>errors.push(e.message));
    await app.evaluate(({BrowserWindow,dialog},targets) => {
      const first=targets[0];
      dialog.showOpenDialog = async () => ({canceled:false,filePaths:[first]});
      dialog.showSaveDialog = async () => ({canceled:false,filePath:targets.shift()});
      dialog.showMessageBox = async () => ({response:1});
      BrowserWindow.getAllWindows()[0].show();
    },targets);
    await focusNativeWindow(app,page);
    const editor=page.locator('#editor .tiptap');
    const snapshot=()=>page.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
    const idle=()=>expect.poll(()=>page.locator('#status').textContent().then(JSON.parse)
      .then(s=>!s.pending&&!s.loading&&!s.switching&&!s.locked)).toBe(true);
    async function burst(stage,index,keys) {
      await expect.poll(async()=>(await snapshot())?.originalSave?.filePath).toBe(targets[index]);
      await expect(editor).toBeEditable();
      const before=await snapshot();
      const active=await editor.evaluate(node=>({body:node===document.activeElement,focused:document.hasFocus(),
        target:document.activeElement.id || document.activeElement.tagName,pm:node.editor.state.selection.toJSON()}));
      await page.keyboard.type(keys);
      await idle();
      const after=await snapshot();
      stages.push({stage,active,keys,before:before.source,after:after.source});
      expect.soft(active.body,stage+' focus').toBe(true);
      expect.soft(after.source,stage+' typing').toBe(before.source+keys);
    }
    await page.locator('#empty-new').click();
    await burst('new',0,'first');
    await page.locator('#new-temporary').click();
    await burst('second',1,'second');
    await page.locator('#session-list button[data-session-id]').first().click();
    await burst('switch',0,'quickly');
    await editor.click();
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.press('Meta+s');
    await burst('save',0,'isaved');
    await page.locator('#session-list button[data-session-id]').nth(1).click();
    await burst('return',1,'next');
    await page.locator('#open-file').click();
    await burst('reopen',0,'again');
    await expect(page.locator('#documents option')).toHaveCount(2);
    await expect.poll(()=>Promise.all(targets.map(file=>fs.readFile(file,'utf8'))))
      .toEqual(['firstquicklyisavedagain','secondnext']);
    expect(errors).toEqual([]);
  } finally {
    const stopped=await stopOwnedElectron({app,exit});
    await fs.writeFile(info.outputPath('first-input.json'),JSON.stringify({root,stages,errors,stopped},null,2));
    expect(stopped).toEqual({code:0,signal:null,forced:false});
  }
});
