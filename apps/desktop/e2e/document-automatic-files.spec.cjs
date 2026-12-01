const { test, expect, _electron, chromium } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {closeDocumentApp} = require('./helpers/document-file-actions.cjs');

test('automatic files save, reload external replacements, preserve conflicts and flush on quit', async ({}, info) => {
  test.setTimeout(100000);
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'document-safe-create-')));
  const {createDraftStore}=require('../lib/document-draft-store');
  const legacy=createDraftStore(path.join(cwd,'drafts'));
  for(let i=0;i<32;i++){
    expect(legacy.save({id:legacy.newId(),label:'Prior '+i,bytes:Buffer.from('retained'),revision:0}).ok).toBe(true);
  }
  const vault = info.outputPath('vault');
  await fs.mkdir(vault, {recursive:true,mode:0o700});
  const file = path.join(vault, 'Shared.md'), copy = path.join(vault, 'Retained.md');
  const app = await _electron.launch({
    executablePath:process.env.E2E_ELECTRON_EXECUTABLE,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy',
      '--document-writing-open','--document-automatic-files',
      '--document-drafts-test-root='+path.join(cwd,'drafts'),'--document-recents-test-root='+path.join(cwd,'recents')],
    cwd, env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()},
    chromiumSandbox:true
  });
  let closed=false,peer,peerProcess;
  const p=await app.firstWindow();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  try {
    await app.evaluate(({dialog},targets)=>{
      global.saveTargets=[null,...targets];
      dialog.showSaveDialog=async()=>{
        const filePath=global.saveTargets.shift();
        return filePath ? {canceled:false,filePath} : {canceled:true};
      };
      dialog.showMessageBox=async()=>{throw Error('Unexpected close or save confirmation');};
    },[file,copy]);
    await p.locator('#empty-new').click();
    await expect(p.locator('#empty-new')).toBeEnabled();
    await expect(p.locator('#viewer-status')).not.toHaveAttribute('data-notice','');
    await expect(p.locator('#documents option')).toHaveCount(0);
    await p.locator('#empty-new').click();
    const editor=p.locator('#editor .tiptap');
    await expect(editor).toBeVisible();
    expect(await fs.readFile(file,'utf8')).toBe('');
    await p.keyboard.press('Meta+s');
    await expect(p.locator('#readonly-badge')).toHaveText('正文已保存');
    expect((await p.evaluate(()=>window.documentDemo.listSaveRecoveries())).records).toHaveLength(0);
    await app.evaluate(({shell})=>{shell.showItemInFolder=file=>{global.revealedFile=file;};});
    await p.locator('#document-info summary').click();
    await p.locator('#title-reveal-file').click();
    await expect.poll(()=>app.evaluate(()=>global.revealedFile)).toBe(file);
    await editor.click();
    await p.keyboard.insertText('local writing');
    await expect.poll(()=>fs.readFile(file,'utf8')).toBe('local writing');
    await expect(p.locator('#readonly-badge')).toHaveText('正文已保存');

    // Optional acceptance with the installed Obsidian. Use only the new test vault.
    if(process.env.E2E_OBSIDIAN_EXECUTABLE){
      const profile=path.join(cwd,'obsidian-profile');
      await fs.mkdir(profile,{mode:0o700});
      await fs.mkdir(path.join(vault,'.obsidian'),{mode:0o700});
      await fs.writeFile(path.join(profile,'obsidian.json'),JSON.stringify({
        vaults:{'a73b321323a4c391':{path:vault,ts:Date.now(),open:true}},
        updateDisabled:true
      }));
      // Distributed Electron apps may disable Node inspection. Control only the
      // renderer endpoint created by this fresh profile on an ephemeral loopback port.
      peerProcess=require('node:child_process').spawn(process.env.E2E_OBSIDIAN_EXECUTABLE,
        ['--user-data-dir='+profile,'--disable-background-networking','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0'],
        {stdio:'ignore'});
      const portFile=path.join(profile,'DevToolsActivePort');
      await expect.poll(()=>fs.readFile(portFile,'utf8').catch(()=>''),{message:'isolated Obsidian renderer endpoint'}).toMatch(/^\d+\n/);
      const [port,endpoint]=(await fs.readFile(portFile,'utf8')).trim().split('\n');
      expect(endpoint).toMatch(/^\/devtools\/browser\/[a-f0-9-]+$/);
      peer=await chromium.connectOverCDP('ws://127.0.0.1:'+Number(port)+endpoint);
      let other;
      await expect.poll(async()=>{
        for(const page of peer.contexts().flatMap(context=>context.pages())){
          if(await page.evaluate(root=>window.app?.vault?.adapter?.basePath===root && window.app.workspace?.layoutReady===true,vault).catch(()=>false)){
            other=page;return true;
          }
        }
        return false;
      },{timeout:20000,message:'Obsidian opened the dedicated test vault'}).toBe(true);
      await other.evaluate(async()=>{
        await new Promise(resolve=>app.workspace.onLayoutReady(resolve));
        const note=app.vault.getAbstractFileByPath('Shared.md');
        await app.workspace.getLeaf(false).openFile(note);
      });
      const peerBody=other.locator('.workspace-leaf.mod-active .cm-content').first();
      await expect(peerBody).toContainText('local writing');
      await peerBody.click();
      await other.keyboard.press('End');
      await other.keyboard.insertText(' from Obsidian');
      await expect(editor).toContainText('from Obsidian');
      await editor.locator('p').first().click();
      await p.keyboard.press('End');
      await p.keyboard.insertText(' from Markora');
      await expect(peerBody).toContainText('from Markora');
      await peer.close();
      peer=null;
    }

    // Editors may publish by renaming a complete sibling over the original inode.
    const replacement=path.join(vault,'replacement.md');
    await fs.writeFile(replacement,'\ufeffExternal\r\n\r\n中文');
    // Request Save in the same main turn that replaces the file, before the
    // debounced watcher has published a reload. The clean file needs no write.
    await app.evaluate(async ({BrowserWindow},paths)=>{
      process.getBuiltinModule('node:fs').renameSync(paths.replacement,paths.file);
      await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("document.getElementById('save-original').click()");
    },{replacement,file});
    await expect(editor).toContainText('External');
    expect(await fs.readFile(file,'utf8')).toBe('\ufeffExternal\r\n\r\n中文');
    await expect(p.locator('#original-save-status')).toBeHidden();
    await expect(editor).toContainText('中文');
    await editor.locator('p').first().click();
    await p.keyboard.press('End');
    await p.keyboard.insertText(' retained');
    await fs.writeFile(file,'Other writer');
    await expect(p.locator('#original-save-status')).toContainText('暂停');
    await expect(editor).toContainText('retained');
    const recovery=createDraftStore(path.join(cwd,'drafts-files'));
    await expect.poll(()=>{
      const item=recovery.list().drafts.find(row=>row.label==='Shared.md');
      return item && recovery.recover(item.id).bytes.toString('utf8');
    }).toContain('retained');
    await p.locator('#original-save-status').getByRole('button',{name:'另存新文件…'}).click();
    await expect.poll(()=>fs.readFile(copy,'utf8').catch(()=>null)).toContain('retained');
    expect(await fs.readFile(copy,'utf8')).toContain('\r\n');
    expect(await fs.readFile(file,'utf8')).toBe('Other writer');
    await expect(p.locator('#original-save-status')).toBeHidden();
    await expect(editor).toHaveAttribute('contenteditable','true');
    await editor.locator('p').last().click();
    await p.keyboard.press('End');
    await p.keyboard.insertText(' final');
    await expect(editor).toContainText(' final');
    await closeDocumentApp(app,{page:p,evidencePath:info.outputPath('quit.json')});
    closed=true;
    expect(await fs.readFile(copy,'utf8')).toContain(' final');
    expect(await fs.readFile(file,'utf8')).toBe('Other writer');
    expect(legacy.list().drafts).toHaveLength(32);
    expect(createDraftStore(path.join(cwd,'drafts-files')).list().drafts).toHaveLength(0);
    expect(errors).toEqual([]);
  } finally {
    if(peer)await peer.close();
    if(peerProcess && peerProcess.exitCode===null)peerProcess.kill('SIGTERM');
    if(!closed)await app.close();
  }
});
