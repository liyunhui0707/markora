const {test,expect,_electron}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {closeDocumentApp}=require('./helpers/document-file-actions.cjs');

test('narrow title bar distinguishes file suffixes, switches without a popup and wraps long paths',async({},info)=>{
  if(!process.env.E2E_ELECTRON_EXECUTABLE)throw Error('Explicit isolated Electron required');
  const cwd=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-tabs-')));
  const vault=path.join(cwd,'a'.repeat(96));
  await fs.mkdir(vault);
  const names=Array.from({length:8},(_,i)=>'交付总览-文档样例-版本0'+(i+1)+'.md');
  for(const name of names)await fs.writeFile(path.join(vault,name),name,{flag:'wx',mode:0o600});
  const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,cwd,chromiumSandbox:true,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open',
      '--document-automatic-files','--document-drafts-test-root='+cwd+'/drafts','--document-recents-test-root='+cwd+'/recents',
      '--document-original-saves-test-root='+cwd+'/versions'],
    env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}});
  const page=await app.firstWindow(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await app.evaluate(({dialog,BrowserWindow},files)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[files.shift()]});
      dialog.showMessageBox=async()=>({response:1});
      const win=BrowserWindow.getAllWindows()[0];
      win.setContentSize(496,450);
      win.show();
    },names.map(name=>path.join(vault,name)));
    const tabs=page.locator('.document-tab'), active=page.locator('#document-name');
    for(const [i,name] of names.entries()){
      await page.locator(i?'#open-file':'#empty-open').click();
      await expect(active).toHaveText(name);
      await expect(tabs).toHaveCount(i+1);
      await expect(tabs.nth(i).locator('.tab-close')).toHaveAccessibleName('关闭 '+name);
    }
    await expect(active).toBeInViewport({ratio:1});
    await expect(active.locator('span').last()).toHaveText('本08.md');
    expect(await active.locator('span').last().evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('tabs.png')});
    await tabs.first().locator('.session-row').click();
    await expect(active).toHaveText(names[0]);
    await expect(active).toBeInViewport({ratio:1});
    await expect(page.locator('#document-info')).toHaveJSProperty('open',false);
    await expect(page.locator('#editor .tiptap')).toHaveText(names[0]);
    await page.locator('#document-info summary').click();
    await expect(page.locator('#document-location')).toContainText(path.join(vault,names[0]));
    expect(await page.locator('.document-info-panel').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('path.png')});
    await page.locator('#document-info summary').click();
    await tabs.first().locator('.tab-close').click();
    await expect(tabs).toHaveCount(7);
    await expect(active).not.toHaveText(names[0]);
    expect(errors).toEqual([]);
  } finally {await closeDocumentApp(app,{page});}
});
