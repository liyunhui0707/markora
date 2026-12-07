const {test,expect,_electron}=require('@playwright/test');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {settleNativeCaret}=require('./helpers/document-native-selection.cjs');

for(const chapters of [0,700]) test(`typing chrome stays steady with ${chapters} chapters`,async({},info)=>{
  const cwd=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-chrome-')));
  const file=path.join(cwd,'Typing.md');
  const paragraph='**bold *both* tail** '+('Synthetic paragraph 中文 🌿. ').repeat(24);
  const source='Opening paragraph.'+'\n\n'+Array.from({length:chapters},(_,i)=>'## Chapter '+i+'\n\n'+paragraph+'\n\n').join('')+'结尾。';
  await fs.writeFile(file,source,{flag:'wx'});
  const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,
    args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-drafts-test-root='+path.join(cwd,'drafts'),'--document-recents-test-root='+path.join(cwd,'recent')],
    cwd,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:os.tmpdir(),LANG:'en_US.UTF-8'},chromiumSandbox:true});
  try {
    const page=await app.firstWindow();
    await app.evaluate(({dialog,BrowserWindow},file)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
      dialog.showMessageBox=async()=>({response:1});
      dialog.showMessageBoxSync=()=>1;
      // Sample a visible window without intercepting the user's physical keyboard.
      const win=BrowserWindow.getAllWindows()[0];
      win.setFocusable(false);
      win.showInactive();
    },file);
    const devtools=await page.context().newCDPSession(page);
    await devtools.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    await page.locator('#empty-open').click();await page.locator('#edit-copy').click();
    const body=page.locator('#editor .tiptap'),target=body.locator(':scope > p').nth(chapters?350:0);
    await target.click();await settleNativeCaret(target);await target.evaluate(n=>{const range=document.createRange();range.selectNodeContents(n);range.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(range);document.dispatchEvent(new Event('selectionchange'));});
    await expect.poll(()=>target.evaluate(n=>{const s=n.closest('.tiptap').editor.state.selection;return s.empty&&s.$from.parentOffset===s.$from.parent.content.size;})).toBe(true);
    await expect(page.locator('#backup-summary')).toContainText('已备份');
    if(chapters){
      await page.locator('#file-actions-toggle').click();
      await page.locator('#show-format-tools').click();
      await body.evaluate(el=>el.editor.view.focus());
      await expect(page.locator('#writing-toolbar')).toBeVisible();
    }
    await page.evaluate(()=>{
      const id=s=>document.getElementById(s), labels=[],frames=[];
      let rewrites=0;
      const observer=new MutationObserver(items=>{rewrites+=items.length;});
      observer.observe(id('session-list'),{childList:true,subtree:true});
      const output=new MutationObserver(()=>{
        const value=id('readonly-badge').textContent+'|'+(id('backup-summary').hidden?'':id('backup-summary').textContent);
        if(value!==labels.at(-1))labels.push(value);
      });
      output.observe(id('writing-status'),{childList:true,subtree:true,attributes:true});
      let frame, samples = 0;
      function sample(){
        samples++;
        const height=id('writing-toolbar').getBoundingClientRect().height;
        const v=[getComputedStyle(id('new-temporary')).opacity,getComputedStyle(id('open-file')).opacity,
          height,height ? getComputedStyle(id('insert-table')).opacity : 'hidden'].join('/');
        if(v!==frames.at(-1))frames.push(v);
        frame=requestAnimationFrame(sample);
      }
      sample();
      window.finishTypingProbe=()=>{cancelAnimationFrame(frame);observer.disconnect();output.disconnect();return {rewrites,labels,frames,samples};};
    });
    const input = ' abcdefghijklmnop';
    for (const character of input) {
      await page.keyboard.insertText(character);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const evidence=await page.evaluate(()=>window.finishTypingProbe());
    console.log('typing-chrome',chapters,JSON.stringify(evidence));
    await info.attach('chrome-observations',{body:JSON.stringify(evidence),contentType:'application/json'});
    await expect(target).toContainText(input);
    expect(evidence.rewrites,'unchanged session names and details').toBe(0);
    expect(evidence.samples,'native window sampled across frames').toBeGreaterThan(2);
    expect(evidence.frames,'visible title bar actions and collapsed-caret toolbar').toHaveLength(1);
    expect(evidence.labels).toContain('正在编辑|');
    expect(evidence.labels.length,'routine typing status changes').toBeLessThanOrEqual(2);
    await expect(page.locator('#backup-summary')).toContainText('已备份');
    await expect(page.locator('body')).not.toHaveAttribute('data-typing','');
    const snapshot=await page.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
    const marker=chapters?'## Chapter 349\n\n'+paragraph:'Opening paragraph.';
    expect(snapshot.source).toBe(source.replace(marker,marker+input));
    expect(await fs.readFile(file,'utf8')).toBe(source);
    if(chapters){
      await page.keyboard.press('Escape');
      await expect(page.locator('#writing-toolbar')).toBeHidden();
      await page.keyboard.press('Shift+ArrowLeft');
      await expect.poll(()=>body.evaluate(el=>el.editor.state.selection.empty)).toBe(false);
      await expect(page.locator('#writing-toolbar')).toBeHidden();
      await page.keyboard.press('Alt+F10');
      await expect(page.locator('#format-bold')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#writing-toolbar')).toBeHidden();
    }
  }finally{await app.close();}
});
