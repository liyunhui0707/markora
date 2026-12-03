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

test('automatic files save composed input to its own tab after switching; file tabs follow a verified rename, refuse collisions and close individually', async ({},info)=>{
  test.setTimeout(70000);
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-')));
  await fs.mkdir(info.outputDir,{recursive:true});
  const fixture=require('../test/helpers/save-folder-fixture.cjs').createSaveFolderFixture(info.outputDir);
  const folder=fixture.dir;
  const files=['甲.md','乙.md','新名.md','外部名.md'].map(n=>path.join(folder,n));
  await fs.writeFile(files[0],'甲正文',{mode:0o600});
  await fs.writeFile(files[1],'乙正文',{mode:0o600});
  const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,cwd:root,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open',
      '--document-automatic-files','--document-drafts-test-root='+path.join(root,'drafts'),'--document-recents-test-root='+path.join(root,'recent')],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()},chromiumSandbox:true});
  try {
    const p=await app.firstWindow(),tabs=p.locator('.document-tab'),title=p.locator('#document-name');
    p.on('pageerror',e=>console.error(e.message));
    await app.evaluate(({dialog},queue)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[queue.shift()]});},[files[0],files[1],files[0]]);
    await p.locator('#empty-open').click();await expect(title).toHaveText('甲.md');
    await p.locator('#open-file').click();await expect(tabs).toHaveCount(2);
    await p.locator('#open-file').click();await expect(title).toHaveText('甲.md');await expect(tabs).toHaveCount(2);
    await title.click();await p.locator('#document-full-name').click();
    const input=p.locator('#draft-name-input');
    await input.fill('乙');await p.locator('#name-apply').click();
    await expect(p.locator('#draft-name-error')).toContainText('同名');
    expect(await fs.readFile(files[1],'utf8')).toBe('乙正文');
    await input.fill('新名');await p.locator('#name-apply').click();
    await expect(title).toHaveText('新名.md');
    expect(await fs.readFile(files[2],'utf8')).toBe('甲正文');
    await expect(fs.stat(files[0])).rejects.toMatchObject({code:'ENOENT'});
    await p.getByRole('button',{name:/乙.md/}).and(p.locator('.session-row')).click();
    await fs.rename(files[2],files[3]);
    await fs.writeFile(files[3],'外部正文');
    const other=p.locator('.session-row').filter({hasText:'外部名.md'});
    await expect(other).toBeVisible({timeout:11000});await other.click();
    await expect(title).toHaveText('外部名.md');
    await expect(p.locator('#editor .tiptap')).toContainText('外部正文');
    await p.locator('#editor .tiptap').click();await p.keyboard.press('End');await p.keyboard.insertText('保存');
    await expect.poll(()=>fs.readFile(files[3],'utf8')).toBe('外部正文保存');
    const paragraph=p.locator('#editor .tiptap p').first();
    const cdp=await p.context().newCDPSession(p);
    await paragraph.click();
    await p.keyboard.press('End');
    await expect.poll(()=>paragraph.evaluate(n=>n.closest('.tiptap').editor.state.selection.$from.parentOffset)).toBe('外部正文保存'.length);
    await cdp.send('Input.imeSetComposition',{text:'ceshi',selectionStart:5,selectionEnd:5});
    await expect(p.locator('#status')).toContainText('"composing":true');
    await cdp.send('Input.insertText',{text:'测试'});
    await p.locator('.session-row').filter({hasText:'乙.md'}).click();
    await expect(title).toHaveText('乙.md');
    await expect(paragraph).toHaveText('乙正文');
    await expect.poll(()=>fs.readFile(files[3],'utf8')).toBe('外部正文保存测试');
    expect(await fs.readFile(files[1],'utf8')).toBe('乙正文');
    await p.getByRole('button',{name:'关闭 乙.md',exact:true}).click();
    await expect(tabs).toHaveCount(1);await expect(title).toHaveText('外部名.md');
    await p.getByRole('button',{name:'关闭 外部名.md',exact:true}).click();
    await expect(p.locator('#empty-new')).toBeVisible();await expect(tabs).toHaveCount(0);
  }catch(e){console.error(e.message);throw e;}finally{
    const page=(await app.windows())[0];
    if(page && !page.isClosed())await page.keyboard.press('Escape').catch(()=>{});
    await closeDocumentApp(app,{page});
    fixture.archive({quiescent:true});
  }
});

test('missing files close from tabs, discard only their own draft, or keep and save as', async ({}, info) => {
  test.setTimeout(90000);
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'document-safe-create-deleted-')));
  await fs.mkdir(info.outputDir, { recursive: true });
  const folder = require('../test/helpers/save-folder-fixture.cjs').createSaveFolderFixture(info.outputDir);
  const file = name => path.join(folder.dir, name + '.md');
  const names = ['Empty', 'Saved', 'Discard', 'Keep', 'Save As'];
  for (const name of names) await fs.writeFile(file(name), name === 'Empty' ? '' : 'original', {flag:'wx',mode:0o600});
  const launch = () => _electron.launch({
    executablePath:process.env.E2E_ELECTRON_EXECUTABLE, cwd:root, chromiumSandbox:true,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open',
      '--document-automatic-files','--document-drafts-test-root='+path.join(root,'drafts'),'--document-recents-test-root='+path.join(root,'recent')],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}
  });
  const drafts = require('../lib/document-draft-store').createDraftStore(path.join(root,'drafts-files'));
  let app = await launch();
  try {
    const page = await app.firstWindow();
    const banner = page.locator('#original-save-status');
    await app.evaluate(({dialog}, {targets, destination}) => {
      dialog.showOpenDialog = async () => ({canceled:false, filePaths:[targets.shift()]});
      const copies = [null, destination];
      dialog.showSaveDialog = async () => {
        const filePath = copies.shift();
        return filePath ? {canceled:false,filePath} : {canceled:true};
      };
      dialog.showMessageBox = async (_win, options) => {
        global.closePrompt = options;
        return new Promise(resolve => {global.chooseClose = response => {
          global.closePrompt = null;
          resolve({response});
        };});
      };
    }, {targets:names.map(file),destination:file('Recovered')});
    async function choose(label, choice) {
      await page.getByRole('button',{name:'关闭 '+label+'.md',exact:true}).click();
      await expect.poll(() => app.evaluate(() => global.closePrompt?.buttons)).toEqual(['另存为…','保留草稿并关闭','放弃修改并关闭','取消']);
      const prompt = await app.evaluate(() => global.closePrompt);
      expect(prompt.defaultId).not.toBe(prompt.buttons.indexOf('放弃修改并关闭'));
      expect(prompt.cancelId).toBe(prompt.buttons.indexOf('取消'));
      await expect(page.locator('#viewer-status')).not.toContainText('close-pending');
      await expect(page.locator('#copy-operation-alert')).toBeHidden();
      await app.evaluate((_electron, index) => global.chooseClose(index), prompt.buttons.indexOf(choice));
    }
    for (const name of names) {
      await page.locator('#empty-open').click();
      await expect(page.locator('#document-name')).toHaveText(name+'.md');
      const editor = page.locator('#editor .tiptap');
      if (name === 'Saved') {
        await editor.click(); await page.keyboard.press('End'); await page.keyboard.insertText(' saved');
        await expect.poll(() => fs.readFile(file(name),'utf8')).toBe('original saved');
      }
      await fs.unlink(file(name));
      await expect(banner).toContainText('原位置已找不到此文件');
      await expect(banner.getByRole('button',{name:'另存新文件…'})).toBeVisible();
      await expect(banner.getByRole('button',{name:/核对两份内容|打开磁盘版/})).toHaveCount(0);
      if (name === 'Empty' || name === 'Saved') {
        await page.getByRole('button',{name:'关闭 '+name+'.md',exact:true}).click();
      } else {
        await editor.click(); await page.keyboard.press('End'); await page.keyboard.insertText(' local');
        await expect.poll(() => drafts.list().drafts.find(row => row.label === name+'.md')?.revision).toBeGreaterThan(0);
        if (name === 'Discard') {
          await choose(name,'取消'); await expect(editor).toHaveText('original local');
          await choose(name,'放弃修改并关闭');
        } else if (name === 'Keep') {
          await choose(name,'保留草稿并关闭');
        } else {
          await choose(name,'另存为…'); await expect(page.locator('#viewer-status')).toContainText('已取消保存');
          await expect(editor).toHaveText('original local');
          await choose(name,'另存为…');
          await expect.poll(() => fs.readFile(file('Recovered'),'utf8').catch(() => null)).toBe('original local');
        }
      }
      await expect(page.locator('#empty-open')).toBeVisible();
      await expect(fs.stat(file(name))).rejects.toMatchObject({code:'ENOENT'});
    }
    await closeDocumentApp(app,{page});
    app = await launch();
    const restarted = await app.firstWindow();
    await expect(restarted.locator('#empty-open')).toBeVisible();
    let rows;
    await expect.poll(async () => {
      const catalog = await restarted.evaluate(() => window.documentDemo.listDrafts());
      rows = catalog.drafts;
      return rows?.map(row => row.label) ?? catalog.code;
    }).toEqual(['Keep.md']);
    expect(drafts.recover(rows[0].id).bytes.toString()).toBe('original local');
    expect(drafts.list().archived.some(row => row.label === 'Discard.md')).toBe(false);
    await expect(fs.stat(file('Discard'))).rejects.toMatchObject({code:'ENOENT'});
    await closeDocumentApp(app,{page:restarted});
    app = null;
  } finally {
    if (app && app.process().exitCode === null) {
      await app.evaluate(({app}) => app.exit(1)).catch(()=>{});
      await app.close().catch(()=>{});
    }
    folder.archive({quiescent:true});
  }
});

test('automatic files save only to the explicitly located moved document',async ({},info)=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-relocate-')));
  await fs.mkdir(info.outputDir,{recursive:true});
  const fixture=require('../test/helpers/save-folder-fixture.cjs').createSaveFolderFixture(info.outputDir);
  const dir=fixture.dir;
  await fs.mkdir(path.join(dir,'moved'),{recursive:true});
  const old=path.join(dir,'Note.md'), moved=path.join(dir,'moved','Renamed.md'), wrong=path.join(dir,'Renamed.md');
  await fs.writeFile(old,'原文',{mode:0o600});
  await fs.writeFile(wrong,'原文',{mode:0o600});
  const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,cwd:root,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open',
      '--document-automatic-files','--document-drafts-test-root='+path.join(root,'drafts'),'--document-recents-test-root='+path.join(root,'recent')],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()},chromiumSandbox:true});
  try {
    const page=await app.firstWindow(), editor=page.locator('#editor .tiptap'), banner=page.locator('#original-save-status');
    await app.evaluate(({dialog},files)=>{
      dialog.showOpenDialog=async()=>{const file=files.shift();return {canceled:!file,filePaths:file?[file]:[]};};
    },[old,null,wrong,moved,old]);
    await page.locator('#empty-open').click();
    await expect(editor).toHaveText('原文');
    const session=await page.locator('#documents').inputValue();
    await fs.rename(old,moved);
    const locate=banner.getByRole('button',{name:'定位文件…'});
    await locate.click();
    await expect(locate).toBeEnabled();
    await locate.click();
    await expect(banner).toContainText('请选择原来移走的那份');
    await locate.click();
    await expect(page.locator('#document-name')).toHaveText('Renamed.md');
    await editor.click();await page.keyboard.press('End');await page.keyboard.insertText('继续');
    await expect.poll(()=>fs.readFile(moved,'utf8')).toBe('原文继续');
    expect(await page.locator('#documents').inputValue()).toBe(session);
    await expect(fs.stat(old)).rejects.toMatchObject({code:'ENOENT'});
    expect(await fs.readFile(wrong,'utf8')).toBe('原文');
    await fs.rename(moved,old);
    await expect(locate).toBeVisible();
    await editor.click();await page.keyboard.press('End');await page.keyboard.insertText('本地');
    await fs.writeFile(old,'磁盘修改');
    await locate.click();
    await expect(banner.getByRole('button',{name:'核对两份内容'})).toBeVisible();
    await expect(editor).toHaveText('原文继续本地');
    expect(await fs.readFile(old,'utf8')).toBe('磁盘修改');
  } finally {
    await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
    await app.close();
    fixture.archive({quiescent:true});
  }
});
