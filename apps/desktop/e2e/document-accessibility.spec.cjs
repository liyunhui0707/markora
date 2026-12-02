const {clickWorkspaceControl, workspaceControl} = require('./helpers/document-workspace-control.cjs');
const {closeDocumentApp}=require('./helpers/document-file-actions.cjs');
const {test,expect,_electron}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');

test('keyboard workspace: named content, roving tools, modal focus and contrast preserve source',async({},info)=>{
 test.setTimeout(90000);
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-a11y-')));
 const original=path.join(root,'Keyboard article.md'),source='# Heading\n\nOrdinary paragraph.\n\n## Next heading\n\nMore text.\n\n| 主题 | 状态 |\n| --- | --- |\n| 中文内容 | 已保留 |\n';
 await fs.writeFile(original,source,{flag:'wx',mode:0o600});
 const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()};
 const app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,
  args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy',
   '--document-drafts-test-root='+path.join(root,'drafts'),'--document-recents-test-root='+path.join(root,'recents'),
   '--document-original-saves-test-root='+path.join(root,'versions')],cwd:root,env,chromiumSandbox:true});
 const exit=new Promise(resolve=>app.process().once('close',(code,signal)=>resolve({code,signal}))),faults=[],requests=[];
 const p=await app.firstWindow();p.on('pageerror',e=>faults.push(e.message));p.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
 const cdp=await p.context().newCDPSession(p);
 const evidence={root,nativeIME:'NOT VERIFIED',voiceOver:'NOT VERIFIED',passed:false};
 const snap=()=>p.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
 const idle=()=>expect.poll(()=>p.locator('#status').textContent().then(JSON.parse).then(s=>s.pending===0&&!s.historyPending&&!s.composing)).toBe(true);
 async function semantics(mode){
  const tree=await cdp.send('Accessibility.getFullAXTree');
  const nodes=tree.nodes.filter(n=>!n.ignored).map(n=>({role:n.role?.value,name:(n.name?.value||'').trim(),rawName:n.name?.value||'',level:n.properties?.find(p=>p.name==='level')?.value?.value}));
  evidence.semantics||=[];evidence.semantics.push({mode,nodes:nodes.filter(n=>['heading','columnheader','cell'].includes(n.role))});
  for(const [role,name] of [['heading','Heading'],['heading','Next heading'],['columnheader','主题'],['cell','中文内容']])expect(nodes.some(n=>n.role===role&&n.name===name),mode+' '+role+' '+name).toBe(true);
  expect(nodes.find(n=>n.role==='heading'&&n.name==='Heading').level).toBe(1);
 }
 try{
  await app.evaluate(({dialog,BrowserWindow},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showMessageBox=async()=>({response:1});dialog.showMessageBoxSync=()=>1;
   const window=BrowserWindow.getAllWindows()[0];window.setContentSize(1280,850);window.hide();},original);
  await expect(p.locator('#empty-open')).toBeEnabled();await p.locator('#empty-open').click();
  const editor=p.locator('#editor .tiptap');
  await expect(editor).toHaveAttribute('role','document');await expect(editor).toHaveAccessibleName('只读正文：Keyboard article.md');
  await expect(p.locator('#session-filter')).toBeHidden();
  await expect(p.locator('#new-temporary')).toHaveAccessibleName('新建文档');
  await (await workspaceControl(p,'show-reading-settings')).focus();await p.keyboard.press('F6');await expect(editor).toBeFocused();
  await semantics('read-only');
  await p.locator('#edit-copy').click();await idle();await expect(editor).toHaveAttribute('role','textbox');
  await expect(editor).toHaveAttribute('aria-multiline','true');await expect(editor).toHaveAttribute('aria-readonly','false');
  await semantics('editing');
  const before=await snap();
  await expect(editor).toHaveCSS('outline-style','none');
  await clickWorkspaceControl(p,'toggle-document-outline');
  await editor.focus();await p.keyboard.press('F6');await expect(p.locator('#outline-filter')).toBeFocused();
  await p.keyboard.press('F6');await expect(p.locator('#document-info > summary')).toBeFocused();
  await p.keyboard.press('Shift+F6');await expect(p.locator('#outline-filter')).toBeFocused();
  await p.keyboard.press('Shift+F6');await expect(editor).toBeFocused();
  await expect(editor).toHaveCSS('outline-style','solid');
  await p.keyboard.press('Alt+F10');
  const tools=p.locator('#format-inline-tools');await expect(tools.locator('button[tabindex="0"]')).toHaveCount(1);
  const available=await tools.locator('button:enabled').evaluateAll(ns=>ns.map(n=>n.id));
  await expect(p.locator('#'+available[0])).toBeFocused();await p.keyboard.press('End');await expect(p.locator('#'+available.at(-1))).toBeFocused();
  await p.keyboard.press('ArrowRight');await expect(p.locator('#'+available[0])).toBeFocused();
  await p.keyboard.press('Tab');await expect(editor).toBeFocused();
  await (await workspaceControl(p,'format-block')).focus();await p.keyboard.press('Tab');await expect(p.locator('#'+available[0])).toBeFocused();
  expect((await snap()).source).toBe(before.source);expect((await snap()).revision).toBe(before.revision);
  await p.keyboard.press('F6');await expect(editor).toBeFocused();await expect(editor).toHaveCSS('outline-style','solid');
  await p.keyboard.type('x');await idle();await expect(editor).toHaveCSS('outline-style','none');
  await p.keyboard.press('Meta+z');await idle();expect((await snap()).source).toBe(before.source);
  // Native dialog focus confinement and restoration, without clicking the page.
  await (await workspaceControl(p,'show-reading-settings')).focus();await p.keyboard.press('Enter');
  await expect(p.locator('#close-reading-settings')).toBeFocused();await p.keyboard.press('Shift+Tab');
  await expect(p.locator('#reset-reading-settings')).toBeFocused();await p.keyboard.press('Tab');await expect(p.locator('#close-reading-settings')).toBeFocused();
  await p.keyboard.press('F6');await expect(p.locator('#close-reading-settings')).toBeFocused();
  await p.keyboard.press('Escape');await expect(p.locator('#show-reading-settings')).toBeFocused();
  await (await workspaceControl(p,'show-details')).focus();await p.keyboard.press('Enter');
  await expect(p.locator('#close-document-details-dialog')).toBeFocused();
  await p.locator('#inspect-linked-file').focus();await p.keyboard.press('Enter');await expect(p.locator('#linked-file-status')).toContainText('一致');
  await p.keyboard.press('Tab');await expect(p.locator('#open-linked-file')).toBeFocused();await p.keyboard.press('Tab');await expect(p.locator('#reveal-linked-file')).toBeFocused();
  await p.keyboard.press('Escape');await expect(p.locator('#file-actions-toggle')).toBeFocused();expect((await snap()).source).toBe(before.source);
  // Actual rendered palette, rather than assertions about particular CSS strings.
  evidence.contrast=[];
  for(const theme of ['light','dark']){
   await clickWorkspaceControl(p,'show-reading-settings');await p.locator('#reading-theme-'+theme).click();await p.keyboard.press('Escape');
   const ratios=await p.evaluate(()=>{
    const c=getComputedStyle(document.body),rgb=h=>{h=h.trim().slice(1);if(h.length===3)h=[...h].map(x=>x+x).join('');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255);};
    const lum=h=>rgb(h).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
    const ratio=(a,b)=>{const x=lum(c.getPropertyValue(a)),y=lum(c.getPropertyValue(b));return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
    return {mutedPaper:ratio('--muted','--paper'),mutedPanel:ratio('--muted','--panel'),mutedActive:ratio('--muted','--active'),accentPaper:ratio('--accent','--paper')};
   });evidence.contrast.push({theme,...ratios});for(const value of Object.values(ratios))expect(value).toBeGreaterThanOrEqual(4.5);
  }
  // The document switcher remains keyboard accessible in a narrow window.
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(700,800));
  const title=p.locator('#document-info > summary');
  await title.focus();await p.keyboard.press('Enter');await expect(p.locator('#document-info')).toHaveAttribute('open','');
  await p.keyboard.press('Escape');await expect(title).toBeFocused();await expect(p.locator('#document-info')).not.toHaveAttribute('open','');
  // Activate a formatting command by keyboard, then undo through the real controller.
  // Prepare an exact browser selection; platform line-navigation shortcuts are not this test's subject.
  await p.locator('#editor p').first().evaluate(n=>{n.closest('.tiptap').focus();const r=document.createRange();r.selectNodeContents(n);
   const selection=getSelection();selection.removeAllRanges();selection.addRange(r);document.dispatchEvent(new Event('selectionchange'));});
  await expect.poll(()=>editor.evaluate(n=>{const {doc,selection}=n.editor.state;return doc.textBetween(selection.from,selection.to);})).toBe('Ordinary paragraph.');
  await expect(p.locator('#format-bold')).toBeEnabled();await p.keyboard.press('Alt+F10');await p.keyboard.press('Home');await expect(p.locator('#format-bold')).toBeFocused();await p.keyboard.press('Enter');await idle();
  expect((await snap()).source).toContain('**Ordinary paragraph.**');
  await p.keyboard.press('Meta+z');await idle();expect((await snap()).source).toBe(before.source);
  // Composition owns focus; navigation must not force-confirm or discard preedit.
  await p.locator('#editor p').first().click();await p.keyboard.press('End');
  await cdp.send('Input.imeSetComposition',{text:'ceshi',selectionStart:5,selectionEnd:5});
  await expect(p.locator('#status')).toContainText('"composing":true');await p.keyboard.press('F6');await expect(editor).toBeFocused();
  expect((await snap()).source).toBe(before.source);await cdp.send('Input.insertText',{text:'测试'});await idle();
  expect((await snap()).source).toContain('测试');await p.keyboard.press('Meta+z');await idle();expect((await snap()).source).toBe(before.source);
  await clickWorkspaceControl(p,'show-source');await expect(p.locator('#source-editor .cm-content')).toHaveAccessibleName('Markdown 源码编辑');
  await expect(p.locator('#source-editor .cm-editor')).toHaveCSS('outline-style','none');
  await p.locator('#select-source').focus();await p.keyboard.press('Tab');
  await expect(p.locator('#source-editor .cm-content')).toBeFocused();
  await expect(p.locator('#source-editor .cm-editor')).toHaveCSS('outline-style','solid');
  await p.keyboard.type('z');await expect(p.locator('#source-editor .cm-editor')).toHaveCSS('outline-style','none');
  await p.keyboard.press('Meta+z');
  // Hidden macOS windows may stop compositor frames; show without activation for evidence.
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].showInactive());
  await p.screenshot({path:info.outputPath('source-writing.png')});
  await p.keyboard.press('Escape');await expect(p.locator('#show-source')).toBeFocused();
  expect(await fs.readFile(original,'utf8')).toBe(source);expect(faults).toEqual([]);expect(requests).toEqual([]);
  await p.locator('#editor p').first().click();await expect(editor).toHaveCSS('outline-style','none');
  await p.screenshot({path:info.outputPath('keyboard-workspace.png')});evidence.passed=true;
 }finally{evidence.focus=await p.evaluate(()=>({active:document.activeElement?.id||document.activeElement?.className,
   dialog:document.querySelector('dialog[open]')?.id||null,windowFocused:document.hasFocus(),selectionLength:getSelection()?.toString().length})).catch(()=>null);
  console.log('accessibility-evidence:'+JSON.stringify(evidence));await closeDocumentApp(app,{page:p,evidencePath:info.outputPath('close-diagnostic.json')});evidence.exit=await exit;expect(evidence.exit).toEqual({code:0,signal:null});
  await fs.writeFile(info.outputPath('evidence.json'),JSON.stringify({...evidence,faults,requests,artifacts:'OS temporary synthetic files only; no Home fixtures'},null,2));}
});
