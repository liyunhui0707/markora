const {clickWorkspaceControl} = require('./helpers/document-workspace-control.cjs');
const {focusNativeWindow,settleNativeCaret}=require('./helpers/document-native-selection.cjs');
const {test,expect,_electron}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createSaveFolderFixture}=require('../test/helpers/save-folder-fixture.cjs');
const {createResourceProbe}=require('./helpers/document-resource-probe.cjs');
const {stopOwnedElectron}=require('./helpers/document-owned-stop.cjs');
const {observeInput,drainInput,draftEvidence,digest}=require('./helpers/document-input-observer.cjs');
test('daily candidate workflow: long mixed article, Space boundaries, input, source, native save, conflict and recovery',async({},info)=>{
 test.setTimeout(240000);const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-daily-candidate-')));await fs.mkdir(info.outputDir,{recursive:true});const fixture=createSaveFolderFixture(info.outputDir),file=path.join(fixture.dir,'Daily article.md'),target=path.join(fixture.dir,'Retained local.md');
 const prose='Common article 中文😀 **bold *both* tail** [link](../guide.md "keep") and `code`. '.repeat(6);
 const source='# Stable candidate\n\nOpening paragraph.\n\n'+Array.from({length:300},(_,i)=>'## Part '+i+'\n\n'+prose+'\n\n'+(i%20===0?'- [X] List **word'+i+'**\n  continued text [link](target "keep")\n- [ ] Next\n\n> Quote **quote'+i+'**  \n> continued text\n\n':'')).join('')+'| 名称 | 值 |\n| --- | --- |\n| 中文内容 | 保留 |\n';await fs.writeFile(file,'\ufeff'+source,{flag:'wx',mode:0o600});
 let app,page,exit,passed=false,probe;const samples=[],exits=[],faults=[],network=[];let expected=source,idleObservations=[];
 const snapshot=()=>page.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
 const check=()=>expect.poll(async()=>(await snapshot())?.source).toBe(expected);
 const backup=()=>expect.poll(async()=>{const s=await snapshot();return s?.draftBackup?.state==='backed-up'&&s.draftBackup.revision===s.revision;}).toBe(true);
 async function launch(){const cwd=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'document-safe-create-daily-session-')));
  app=await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,args:[path.resolve(__dirname,'../main.js'),'--document-readonly','--document-persistent-copy','--document-writing-open','--document-drafts-test-root='+path.join(root,'drafts'),'--document-recents-test-root='+path.join(root,'recents'),'--document-original-saves-test-root='+path.join(root,'versions')],cwd,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()},chromiumSandbox:true});exit=new Promise(r=>app.process().once('close',(code,signal)=>r({code,signal})));page=await app.firstWindow();const cdp=await page.context().newCDPSession(page);probe=createResourceProbe({app,page,cdp});
  page.on('pageerror',e=>faults.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url());});
  await app.evaluate(({dialog,BrowserWindow},{file,target,hidden})=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showSaveDialog=async()=>({canceled:false,filePath:target});dialog.showMessageBox=async()=>({response:1});dialog.showMessageBoxSync=()=>1;const w=BrowserWindow.getAllWindows()[0];w.setContentSize(1280,850);if(hidden)w.hide();else w.showInactive();},{file,target,hidden:process.env.DOCUMENT_DAILY_CANDIDATE_HIDDEN==='1'});await expect(page.locator('#empty-open')).toBeEnabled();await focusNativeWindow(app,page,process.env.DOCUMENT_DAILY_CANDIDATE_HIDDEN==='1');return cdp;
 }
 async function stop(requireNormal=true){
  if(!app)return;
  const result=await stopOwnedElectron({app,exit});
  app=null;exits.push(result);
  if(requireNormal)expect(result).toEqual({code:0,signal:null,forced:false});
 }
 async function caret(node){await node.click();await page.locator('#editor .tiptap').focus();await settleNativeCaret(node);const at=await node.evaluate(n=>{const r=document.createRange();r.selectNodeContents(n);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);return n.closest('.tiptap').editor.view.posAtDOM(s.anchorNode,s.anchorOffset);});await expect.poll(()=>node.evaluate(n=>{const v=n.closest('.tiptap').editor.view;return v.hasFocus()&&v.state.selection.empty&&v.state.selection.from;})).toBe(at);}
 try{
  const cdp=await launch();await page.locator('#empty-open').click();const opened=await snapshot();expect(opened.originalSave.filePath).toBe(file);
  for(const [selector,word]of [['#editor .tiptap > p','Opening paragraph.'],['#editor li strong','word0'],['#editor blockquote strong','quote0']]){
   const node=page.locator(selector).filter({hasText:word}).first();await caret(node);
   await check();const before=await snapshot();await cdp.send('Input.imeSetComposition',{text:'ceshi',selectionStart:5,selectionEnd:5});await expect(page.locator('#status')).toContainText('\"composing\":true');expect((await snapshot()).source).toBe(expected);await cdp.send('Input.insertText',{text:'测试😀'});await expect.poll(()=>page.locator('#status').textContent().then(JSON.parse).then(s=>!s.composing&&!s.pending&&!s.historyPending&&!s.locked)).toBe(true);expect((await snapshot()).revision).toBe(before.revision+1);await clickWorkspaceControl(page,'format-undo');await check();
   await caret(node);await cdp.send('Input.imeSetComposition',{text:'cancel',selectionStart:6,selectionEnd:6});await cdp.send('Input.imeSetComposition',{text:'',selectionStart:0,selectionEnd:0});await expect.poll(()=>page.locator('#status').textContent().then(JSON.parse).then(s=>!s.composing&&!s.pending&&!s.locked)).toBe(true);await check();
   const text=(' abcdefghijklmnop').repeat(4),start=Date.now();await page.keyboard.type(text,{delay:20});const sent=Date.now();idleObservations=[];await expect.poll(async()=>{const s=JSON.parse(await page.locator('#status').textContent());if(idleObservations.length<32)idleObservations.push({elapsedMs:Date.now()-sent,code:s.code,pending:s.pending,locked:s.locked,historyPending:s.historyPending,revision:s.revision,composing:s.composing});return !s.pending&&!s.locked&&!s.historyPending;}).toBe(true);const confirmed=Date.now();
   expected=word==='Opening paragraph.'?expected.replace(word,word+text):expected.replace('**'+word+'**'+(word==='word0'?'\n  ': '  \n> '),'**'+word+'**'+text+(word==='word0'?' ':'\\\n> '));expect((await snapshot()).source).toBe(expected);samples.push({word,units:text.length,typingMs:sent-start,settleMs:confirmed-sent,status:JSON.parse(await page.locator('#status').textContent())});console.log('mixed-latency:'+JSON.stringify(samples.at(-1)));
  }
  await backup();const hidden=process.env.DOCUMENT_DAILY_CANDIDATE_HIDDEN==='1',resource=hidden?{measured:false,reason:'Functional-only hidden native window; not resource acceptance'}:await probe.sample();
  const ax=await cdp.send('Accessibility.getFullAXTree'),named=(role,name)=>ax.nodes.some(n=>!n.ignored&&n.role?.value===role&&n.name?.value?.trim()===name);expect(named('heading','Stable candidate')).toBe(true);expect(named('cell','中文内容')).toBe(true);
  await clickWorkspaceControl(page,'show-source');const cm=page.locator('#source-editor .cm-content');await cm.focus();await page.keyboard.press('Meta+ArrowDown');await expect(page.locator('#source-editor .cm-line').last()).toHaveText('');await page.keyboard.press('Enter');await page.keyboard.press('Enter');await page.keyboard.insertText('源码验收段落。');await page.locator('#apply-source').click();expected+='\n\n源码验收段落。';await check();
  await clickWorkspaceControl(page,'format-undo');expected=expected.slice(0,-'\n\n源码验收段落。'.length);await check();await clickWorkspaceControl(page,'format-redo');expected+='\n\n源码验收段落。';await check();await backup();
  await clickWorkspaceControl(page,'save-original');await expect.poll(async()=>(await snapshot())?.dirty).toBe(false);expect(await fs.readFile(file,'utf8')).toBe('\ufeff'+expected);
  const disk='# Outside edit\n\nSynthetic external change.';await fs.writeFile(file,disk);await caret(page.locator('#editor .tiptap > p').first());await page.keyboard.insertText(' 本地保留');expected=expected.replace('Opening paragraph.'+(' abcdefghijklmnop').repeat(4),'Opening paragraph.'+(' abcdefghijklmnop').repeat(4)+' 本地保留');await check();await clickWorkspaceControl(page,'save-original');await expect.poll(async()=>(await snapshot())?.originalSave?.stopped).toBe(true);
  await page.locator('#original-save-status').getByRole('button',{name:'核对两份内容',exact:true}).click();await expect(page.locator('#comparison-current')).toHaveValue(expected);await expect(page.locator('#comparison-disk')).toHaveValue(disk);await page.locator('#export-compared-current').click();await expect.poll(async()=>(await snapshot())?.confirmedCopy?.filePath).toBe(target);expect(await fs.readFile(target,'utf8')).toBe('\ufeff'+expected);expect(await fs.readFile(file,'utf8')).toBe(disk);await backup();
  const beforeStop=await snapshot(),draft=(await page.evaluate(()=>window.documentDemo.listDrafts())).drafts.find(d=>d.label===beforeStop.label);
  expect(draft).toBeTruthy();
  const evidence={expected:digest(expected),expectedBytes:digest('\ufeff'+expected),beforeStop:digest(beforeStop.source),revision:beforeStop.revision};
  let observing=false;
  try {
   expect(beforeStop.source).toBe(expected);
   await stop();
   evidence.onDisk=await draftEvidence(path.join(root,'drafts'),draft.id);
   expect(evidence.onDisk).toMatchObject({revision:beforeStop.revision,hash:evidence.expectedBytes});
   await launch();await observeInput(app,page,'q');observing=true;
   await clickWorkspaceControl(page,'show-drafts');
   await page.evaluate(()=>{window.draftClosed=new Promise(resolve=>
     document.querySelector('#draft-dialog').addEventListener('close',()=>resolve(true),{once:true}));});
   await page.locator(`[data-draft-id="${draft.id}"]`).getByRole('button',{name:'恢复副本'}).click();
   await check();
   expect(await snapshot()).toMatchObject({originalSave:null,canUndo:false,canRedo:false,revision:0,dirty:false});
   // A queued dialog-close callback must not steal focus from the restored body.
   await page.evaluate(()=>window.draftClosed);
   await expect(page.locator('#editor .tiptap')).toBeFocused();
  } finally {
   if(observing)evidence.trace=await drainInput(app,page);
   await fs.writeFile(info.outputPath('restore-receipts.json'),JSON.stringify(evidence,null,2));
  }
  expect(evidence.trace.receipts).toEqual([expect.objectContaining({operation:'restore-draft',ok:true,revision:0,sha256:evidence.expected})]);
  await caret(page.locator('#editor .tiptap > p').first());await page.keyboard.insertText(' 恢复后继续');expected=expected.replace('Opening paragraph.'+(' abcdefghijklmnop').repeat(4)+' 本地保留','Opening paragraph.'+(' abcdefghijklmnop').repeat(4)+' 本地保留 恢复后继续');await check();await backup();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].showInactive());await page.screenshot({path:info.outputPath('daily-candidate.png')});expect(faults).toEqual([]);expect(network).toEqual([]);await fs.writeFile(info.outputPath('resource.json'),JSON.stringify(resource,null,2));passed=true;
 }catch(error){if(page&&!page.isClosed()){const status=await page.locator('#status').textContent(),warning=await page.locator('#viewer-status').textContent(),actual=await snapshot();let firstDifference=0;while(firstDifference<Math.min(expected.length,actual?.source?.length||0)&&expected[firstDifference]===actual.source[firstDifference])firstDifference++;console.error('daily-failure-observation:'+JSON.stringify({status:JSON.parse(status),warning,idleObservations,expectedUnits:expected.length,actualUnits:actual?.source?.length,firstDifference,context:actual?.source?.slice(Math.max(0,firstDifference-30),firstDifference+70)}));await fs.writeFile(info.outputPath('failure.json'),JSON.stringify({expected,actual,status,warning,idleObservations},null,2));}throw error;}
 finally{
  try{await stop(passed);}
  catch(error){passed=false;throw error;}
  finally{
   const archive=app?null:fixture.archive({quiescent:true});
   await fs.writeFile(info.outputPath('evidence.json'),JSON.stringify({passed,root,sourceUnits:source.length,samples,exits,archive,faults,network,inputDriver:'CDP; not physical IME',voiceOver:'AX semantics only; not spoken feedback',hiddenFunctionalWindow:process.env.DOCUMENT_DAILY_CANDIDATE_HIDDEN==='1'},null,2));
  }
 }
});
