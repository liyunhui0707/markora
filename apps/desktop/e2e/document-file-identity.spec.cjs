const {test,expect,_electron}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {closeDocumentApp}=require('./helpers/document-file-actions.cjs');

test('APFS aliases opened first or during typing keep one writer and one automatic save target',async({},info)=>{
  const cwd=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-identity-')));
  const vault=info.outputPath('files');
  await fs.mkdir(vault,{recursive:true});
  const file=path.join(vault,'Résumé.md'), aliases=[file.normalize('NFD'),path.join(vault,'résumé.md')];
  await fs.writeFile(file,'\ufeff初稿\r\n',{flag:'wx',mode:0o600});
  const {ino}=await fs.stat(file,{bigint:true}),existing=[];
  for(const alias of aliases){
    const stat=await fs.stat(alias,{bigint:true}).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(stat?.ino===ino)existing.push(alias);
  }
  test.skip(!existing.length,'Volume distinguishes both spellings');
  const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,cwd,chromiumSandbox:true,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open',
      '--document-automatic-files','--document-drafts-test-root='+cwd+'/drafts','--document-recents-test-root='+cwd+'/recents',
      '--document-original-saves-test-root='+cwd+'/versions'],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}});
  const page=await app.firstWindow(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const snap=()=>page.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
  try {
    await app.evaluate(({dialog,BrowserWindow},files)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[files.shift()]});
      dialog.showMessageBox=async()=>({response:1});
      BrowserWindow.getAllWindows()[0].show();
    },[...existing,file,existing[0],file]);
    await page.locator('#empty-open').click();
    await expect(page.locator('#document-name')).toHaveText('Résumé.md');
    const first=await snap();
    expect(first.originalSave.filePath).toBe(file);
    let text='初稿';
    for(const [i,name] of [...existing,file].entries()){
      const editor=page.locator('#editor .tiptap');
      await editor.focus();
      await page.keyboard.press('Meta+ArrowDown');
      await expect.poll(()=>editor.evaluate(n=>[n.editor.state.selection.empty,
        n.editor.state.selection.$from.parentOffset])).toEqual([true,text.length]);
      const add='文字'+i;
      await page.keyboard.insertText(add);
      text+=add;
      await page.locator('#open-file').click();
      await expect.poll(async()=> (await snap())?.source).toBe(text+'\r\n');
      await expect(page.locator('.document-tab'),name).toHaveCount(1);
      expect(await snap()).toMatchObject({sessionId:first.sessionId,canUndo:true,originalSave:{filePath:file,stopped:false}});
    }
    await expect.poll(async()=>{
      const state=await snap();
      return {disk:await fs.readFile(file,'utf8'),error:state.autoSaveError,stopped:state.originalSave.stopped};
    }).toEqual({disk:'\ufeff'+text+'\r\n',error:null,stopped:false});
    await expect.poll(async()=> (await snap()).dirty).toBe(false);
    expect((await snap()).autoSaveError).toBeNull();
    const recentNames=()=>page.evaluate(async()=>(await window.documentDemo.listRecents()).entries.map(e=>e.label));
    await expect.poll(recentNames).toEqual(['Résumé.md']);
    // Background file checks can replace both successful status codes quickly.
    await page.evaluate(()=>{
      const status=document.querySelector('#status');
      window.fileStates=[];
      new MutationObserver(()=>window.fileStates.push(JSON.parse(status.textContent).editingCode))
        .observe(status,{childList:true,characterData:true,subtree:true});
    });
    await page.locator('#open-file').click();
    await expect(page.locator('.document-tab')).toHaveCount(1);
    expect((await snap()).sessionId).toBe(first.sessionId);
    await page.locator('#document-info summary').click();
    await page.locator('#document-full-name').click();
    await page.locator('#draft-name-input').fill('Café');
    await page.locator('#name-apply').click();
    await expect(page.locator('#document-name')).toHaveText('Café.md');
    const receipt=await page.evaluate(()=>window.fileStates);
    expect(receipt).not.toContain('sync-unknown');
    expect(receipt).toContain('file-reused');
    expect(receipt).toContain('file-renamed');
    await expect.poll(recentNames).toEqual(['Café.md']);
    const renamed=path.join(vault,'Café.md');
    expect((await snap()).originalSave.filePath).toBe(renamed);
    expect(await fs.readFile(renamed,'utf8')).toBe('\ufeff'+text+'\r\n');
    await expect(fs.stat(file)).rejects.toHaveProperty('code','ENOENT');
    await page.locator('.document-tab .tab-close').click();
    await expect(page.locator('.document-tab')).toHaveCount(0);
    await page.locator('#welcome-recents').click();
    await expect(page.locator('#recent-list button strong')).toHaveText(['Café.md']);
    await page.locator('#recent-list button').click();
    await expect(page.locator('.document-tab')).toHaveCount(1);
    const reopened=await snap();
    expect(reopened.sessionId).not.toBe(first.sessionId);
    expect(reopened).toMatchObject({source:text+'\r\n',dirty:false,originalSave:{filePath:renamed,stopped:false}});
    expect(errors).toEqual([]);
    await fs.writeFile(info.outputPath('identity.json'),JSON.stringify({spellings:existing.length+1,text,oneWriter:true,confirmed:true}));
  } finally {await closeDocumentApp(app,{page,evidencePath:info.outputPath('quit.json')});}
});
