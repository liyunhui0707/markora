'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {EventEmitter}=require('node:events'),{randomUUID,createHash}=require('node:crypto');
const {createDocumentService}=require('../lib/document-service'),{createDocumentFileStore}=require('../lib/document-file-store');
const {createDocumentSessions}=require('../lib/document-session-ipc'),{createDraftStore}=require('../lib/document-draft-store'),{createNativeOpenQueue}=require('../lib/document-native-open');
const hash=b=>createHash('sha256').update(b).digest('hex'),initial=process.cwd();let projectSource,mapTextEdit;
test.before(async()=>({projectSource,mapTextEdit}=await import('../lib/document-source-map.mjs')));test.after(()=>process.chdir(initial));
function fixture({writing=true,writerAvailable=true,automaticFiles=false,confirm}={}){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'document-safe-create-writing-')));process.chdir(root);
 const file=path.join(root,'中文 文件.md'),bytes=Buffer.from('\ufefffirst.\r\n\r\nsecond.\r\n');fs.writeFileSync(file,bytes,{mode:0o600});
 const writer={calls:0,async replace({bytes,revision}){this.calls++;fs.writeFileSync(file,bytes);return {ok:true,state:'saved-confirmed',committed:true,revision,sha256:hash(bytes),identity:createDocumentFileStore().read(file).identity,recordId:randomUUID()};},acknowledge(){},list(){return {ok:true,records:[]};}};
 const service=createDocumentService({isolatedCreateRoot:root,...(writerAvailable?{originalWriter:writer}:{})}),win=new EventEmitter(),wc=new EventEmitter(),frame={url:'file:///synthetic/writing.html'},queue=createNativeOpenQueue(),recentFiles=require('../lib/document-recent-files').createRecentFiles(path.join(root,'recents'));let count=0,consent=true,chosen=file,closeRequests=0;
 Object.assign(wc,{mainFrame:frame,isDestroyed:()=>false,getURL:()=>frame.url,send(){}});Object.assign(win,{webContents:wc,isDestroyed:()=>false});
 const manager=createDocumentSessions({service,projectSource,mapTextEdit,windowFor:s=>s===wc?win:null,openForWriting:writing,automaticFiles,draftStore:createDraftStore(path.join(root,'drafts')),nativeOpens:queue,recentFiles,
  confirmClose:async(...args)=>{closeRequests++;return confirm ? confirm(...args) : true;},chooseFile:async()=>({canceled:false,filePaths:[chosen]}),confirmOriginalSave:async()=>consent,createTemporary:bytes=>{const p=path.join(root,'temp-'+(++count)+'.md');fs.writeFileSync(p,bytes,{flag:'wx',mode:0o600});return service.open(p,{syntheticTemporary:true});}});
 manager.grant(win,frame.url);const event={sender:wc,senderFrame:frame},call=payload=>manager.request(event,payload);test.after(()=>win.emit('closed'));
 return {root,file,bytes,writer,manager,queue,win,wc,frame,call,consent:v=>consent=v,choose:v=>chosen=v,closeRequests:()=>closeRequests};
}
const snapshot=(f,id)=>f.call({operation:'snapshot',sessionId:id}).snapshot;
const edit=(f,s,text)=>f.call({operation:'edit',sessionId:s.sessionId,expectedRevision:s.revision,from:1,to:1,insert:text}).snapshot;
test('open for writing uses one editable session; exact source, history, consent and save stay coordinated',async()=>{
 const f=fixture(),r=await f.call({operation:'open-file'}),s=r.snapshot;assert.equal(r.openedForWriting,true);assert.equal(s.temporary,true);assert.equal(s.readOnly,false);assert.equal(s.label,path.basename(f.file));assert.equal(s.originalSave.filePath,f.file);assert.equal(f.call({operation:'list'}).sessions.length,1);assert.deepEqual(fs.readFileSync(f.file),f.bytes);
 const changed=edit(f,s,'Local ');assert(changed.canUndo);f.manager.flushDrafts();f.consent(false);assert.equal((await f.call({operation:'save-original',sessionId:s.sessionId,expectedRevision:changed.revision})).code,'save-cancelled');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
 f.consent(true);assert.equal((await f.call({operation:'save-original',sessionId:s.sessionId,expectedRevision:changed.revision})).ok,true);assert.equal(f.writer.calls,1);assert.equal(snapshot(f,s.sessionId).dirty,false);assert.deepEqual(fs.readFileSync(f.file),Buffer.from('\ufeff'+changed.source));
 const recent=f.call({operation:'list-recents'}).entries[0];const reopened=f.call({operation:'open-recent',recentId:recent.id});assert.equal(reopened.ok,true);assert.equal(reopened.snapshot.sessionId,s.sessionId);assert(reopened.snapshot.canUndo);
});
test('reopening and Finder repeated opens reuse current writing/history, including at the session limit',async()=>{
 const f=fixture(),s=(await f.call({operation:'open-file'})).snapshot,changed=edit(f,s,'Keep ');
 const again=await f.call({operation:'open-file'});assert.equal(again.reused,true);assert.equal(again.snapshot.sessionId,s.sessionId);assert.equal(again.snapshot.source,changed.source);assert(again.snapshot.canUndo);
 for(let i=0;i<7;i++)assert(f.call({operation:'new-temporary'}).ok);assert.equal(f.call({operation:'list'}).sessions.length,8);
 f.queue.enqueue(f.file);const entry=f.queue.list().requests[0],native=f.call({operation:'open-native-file',requestId:entry.id});assert.equal(native.ok,true);assert.equal(native.openedForWriting,true);assert.equal(native.snapshot.sessionId,s.sessionId);assert.equal(native.snapshot.source,changed.source);
 const other=path.join(f.root,'other.md');fs.writeFileSync(other,'other');f.choose(other);assert.equal((await f.call({operation:'open-file'})).code,'session-limit');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});
test('native spelling owns one writing session, recents and dirty history even when the first open is an alias',async t=>{
 const f=fixture(),name='Résumé.md',file=path.join(f.root,name),alias=file.normalize('NFD');
 fs.writeFileSync(file,f.bytes,{flag:'wx'});
 if(!fs.existsSync(alias)||fs.statSync(file).ino!==fs.statSync(alias).ino)return t.skip('volume distinguishes Unicode spellings');
 f.choose(alias);
 const s=(await f.call({operation:'open-file'})).snapshot,local=edit(f,s,'Keep ');
 assert.equal(s.originalSave.filePath,file);
 assert.equal(s.label,name);
 f.choose(file);
 const again=await f.call({operation:'open-file'});
 assert.equal(again.code,'file-reused');
 assert.equal(again.reused,true);assert.equal(again.snapshot.sessionId,s.sessionId);
 assert.equal(again.snapshot.source,local.source);assert(again.snapshot.canUndo);
 assert.equal(f.call({operation:'list-recents'}).entries.length,1);
 for(let i=0;i<7;i++)assert(f.call({operation:'new-temporary'}).ok);
 f.queue.enqueue(alias);const request=f.queue.list().requests[0];
 const native=f.call({operation:'open-native-file',requestId:request.id});
 assert.equal(native.snapshot.sessionId,s.sessionId);assert.equal(native.snapshot.source,local.source);
 assert.deepEqual(fs.readFileSync(file),f.bytes);
});
test('a save exchanging the inode after reopening an alias keeps one usable recent entry',async t=>{
 const f=fixture(),alias=f.file.replace(/\.md$/,'.MD');
 if(!fs.existsSync(alias)||fs.statSync(alias).ino!==fs.statSync(f.file).ino)return t.skip('case-sensitive volume');
 const before=fs.statSync(f.file).ino;
 const first=(await f.call({operation:'open-file'})).snapshot,local=edit(f,first,'Updated ');
 f.choose(alias);
 assert.equal((await f.call({operation:'open-file'})).snapshot.sessionId,first.sessionId);
 const replace=f.writer.replace;
 f.writer.replace=async function(request){
   // Keep the displaced original in the fixture and create a new inode.
   fs.renameSync(f.file,path.join(f.root,'displaced.md'));
   return replace.call(this,request);
 };
 const saved=await f.call({operation:'save-original',sessionId:first.sessionId,expectedRevision:local.revision});
 assert.equal(saved.ok,true);
 assert.notEqual(fs.statSync(f.file).ino,before);
 const {entries}=f.call({operation:'list-recents'});
 assert.deepEqual(entries.map(e=>e.label),[path.basename(f.file)]);
 const reopened=await f.call({operation:'open-recent',recentId:entries[0].id});
 assert.equal(reopened.snapshot.sessionId,first.sessionId);
 assert.equal(reopened.snapshot.source,local.source);
 assert(reopened.snapshot.canUndo);
});
test('identical bytes and names in different directories never coalesce',async()=>{
 const f=fixture(),first=await f.call({operation:'open-file'});
 const dir=path.join(f.root,'second');fs.mkdirSync(dir);
 const other=path.join(dir,path.basename(f.file));fs.writeFileSync(other,f.bytes,{flag:'wx'});
 f.choose(other);const second=await f.call({operation:'open-file'});
 assert.notEqual(first.snapshot.sessionId,second.snapshot.sessionId);
 assert.equal(second.snapshot.originalSave.filePath,other);
});
test('editing a linked disk preview makes an independent copy while another writer owns the target',async()=>{
 const f=fixture({automaticFiles:true}),first=(await f.call({operation:'open-file'})).snapshot;
 const view=f.call({operation:'open-linked-file',sessionId:first.sessionId,expectedRevision:first.revision}).snapshot;
 assert.equal(view.readOnly,true);
 const copy=f.call({operation:'edit-copy',sessionId:view.sessionId,expectedRevision:view.revision,expectedSha256:view.editCopySha256}).snapshot;
 assert.equal(copy.source,first.source);
 assert.equal(copy.originalSave,null);assert.equal(copy.linkedFile,null);
 const changed=edit(f,copy,'Independent ');
 assert.equal((await f.call({operation:'save-original',sessionId:copy.sessionId,expectedRevision:changed.revision})).ok,false);
 assert.equal(f.writer.calls,0);
 const reopened=(await f.call({operation:'open-file'})).snapshot;
 assert.equal(reopened.sessionId,first.sessionId);assert.equal(reopened.source,first.source);
 assert.equal(reopened.originalSave.stopped,false);assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});
test('only a proven missing leaf after an alias open is classified as missing, even at first refresh',t=>{
 const {root,bytes}=fixture(),name=path.join(root,'Résultat.md'),alias=name.normalize('NFD');
 fs.writeFileSync(name,bytes,{flag:'wx'});
 if(!fs.existsSync(alias)||fs.statSync(name).ino!==fs.statSync(alias).ino)return t.skip('volume distinguishes Unicode spellings');
 const store=createDocumentFileStore(),base=store.read(alias);
 fs.renameSync(name,name+'.retained');
 let cause;
 try{store.read(alias);}catch(e){cause=e;}
 assert.equal(cause.code,'ENOENT');
 assert.equal(store.missingAtBoundPath(base,cause),true);
 assert.equal(store.missingAtBoundPath(base,{code:'ENOENT',path:alias+'.other'}),false);
 assert.equal(store.missingAtBoundPath(base,{code:'EACCES',path:name}),false);
 fs.writeFileSync(name,'Replacement',{flag:'wx'});
 assert.equal(store.missingAtBoundPath(base,cause),false);
});
test('automatic reopen prefers the active writer over a retained conflict and a second comparison cannot fork it',async()=>{
 const f=fixture({automaticFiles:true}),old=(await f.call({operation:'open-file'})).snapshot;
 const local=edit(f,old,'Local ');fs.writeFileSync(f.file,'Disk');
 const q={sessionId:old.sessionId,expectedRevision:local.revision};
 const compare=()=>f.call({operation:'compare-linked-file',...q}).comparison.token;
 const fork=()=>f.call({operation:'edit-compared-file',...q,comparisonToken:compare()});
 const latest=fork().snapshot;
 assert.equal((await f.call({operation:'open-file'})).snapshot.sessionId,latest.sessionId);
 assert.equal(fork().code,'file-already-open');
 assert.equal(f.call({operation:'list'}).sessions.length,2);
 assert.equal(snapshot(f,old.sessionId).source,local.source);
 assert.equal(snapshot(f,old.sessionId).originalSave.stopped,true);
 assert.equal(fs.readFileSync(f.file,'utf8'),'Disk');
});
test('comparison preserves local edits and opens a separately bound editable disk version after confirmation',async()=>{
 const f=fixture(),s=(await f.call({operation:'open-file'})).snapshot,local=edit(f,s,'Local '),disk='# 外部\n\nDisk version.';fs.writeFileSync(f.file,disk);
 const q={sessionId:s.sessionId,expectedRevision:local.revision},compared=f.call({operation:'compare-linked-file',...q});assert.equal(compared.ok,true);assert.equal(compared.comparison.source,disk);assert.equal(compared.snapshot.source,local.source);assert(compared.snapshot.canUndo);assert.equal(compared.snapshot.originalSave.stopped,true);
 const opened=f.call({operation:'edit-compared-file',...q,comparisonToken:compared.comparison.token});assert(opened.ok);assert.equal(opened.openedForWriting,true);assert.notEqual(opened.snapshot.sessionId,s.sessionId);assert.equal(opened.snapshot.source,disk);assert.equal(opened.snapshot.revision,0);assert.equal(opened.snapshot.canUndo,false);assert.equal(opened.snapshot.originalSave.stopped,false);assert.equal(opened.snapshot.originalSave.filePath,f.file);assert.equal(opened.snapshot.linkedFile.baselineSha256,hash(disk));
 assert.equal(snapshot(f,s.sessionId).source,local.source);assert(snapshot(f,s.sessionId).canUndo);assert.equal(fs.readFileSync(f.file,'utf8'),disk);assert.equal(f.call({operation:'edit-compared-file',...q,comparisonToken:compared.comparison.token}).ok,false);
});
test('comparison token is revision-bound and fresh-disk-bound; stale, forged and revoked requests create no sessions',async()=>{
 const f=fixture(),s=(await f.call({operation:'open-file'})).snapshot,q={sessionId:s.sessionId,expectedRevision:0};
 const first=f.call({operation:'compare-linked-file',...q});assert(first.ok);const second=f.call({operation:'compare-linked-file',...q});assert(second.ok);
 assert.equal(f.call({operation:'edit-compared-file',...q,comparisonToken:first.comparison.token}).ok,false);
 fs.writeFileSync(f.file,'changed again');assert.equal(f.call({operation:'edit-compared-file',...q,comparisonToken:second.comparison.token}).code,'comparison-stale');assert.equal(f.call({operation:'list'}).sessions.length,1);
 for(const extra of [{filePath:f.file},{source:'overwrite'},{comparisonToken:'../file'}])assert.equal(f.call({operation:'edit-compared-file',...q,comparisonToken:randomUUID(),...extra}).ok,false);
 const c=f.call({operation:'compare-linked-file',...q}),changed=edit(f,s,'pending ');assert.equal(f.call({operation:'edit-compared-file',sessionId:s.sessionId,expectedRevision:changed.revision,comparisonToken:c.comparison.token}).code,'comparison-stale');
 const latest=f.call({operation:'compare-linked-file',sessionId:s.sessionId,expectedRevision:changed.revision});f.wc.emit('did-start-loading');assert.equal(f.call({operation:'edit-compared-file',sessionId:s.sessionId,expectedRevision:changed.revision,comparisonToken:latest.comparison.token}).code,'unauthorized-sender');assert.equal(fs.readFileSync(f.file,'utf8'),'changed again');
});
test('explicit read-only configuration and unavailable binding retain a readable original without partial sessions',async()=>{
 for(const options of [{writing:false},{writerAvailable:false}]){const f=fixture(options),r=await f.call({operation:'open-file'});assert(r.ok);assert.equal(r.snapshot.readOnly,true);assert.equal(f.call({operation:'list'}).sessions.length,1);assert.deepEqual(fs.readFileSync(f.file),f.bytes);}
});

test('failed comparison retires the previous token and marks a missing file without changing writing',async()=>{
 const f=fixture(),s=(await f.call({operation:'open-file'})).snapshot,q={sessionId:s.sessionId,expectedRevision:0};const first=f.call({operation:'compare-linked-file',...q});
 fs.renameSync(f.file,f.file+'.retained');const failed=f.call({operation:'compare-linked-file',...q});assert.equal(failed.code,'file-unavailable');assert.equal(failed.snapshot.linkedFile.checked.state,'missing');assert.equal(failed.snapshot.originalSave.stopped,true);
 fs.renameSync(f.file+'.retained',f.file);assert.equal(f.call({operation:'edit-compared-file',...q,comparisonToken:first.comparison.token}).code,'comparison-stale');assert.equal(f.call({operation:'list'}).sessions.length,1);assert.equal(snapshot(f,s.sessionId).source,s.source);
});

 test('viewing an unchanged file creates no recovery record and closes without a draft confirmation',async()=>{
  const f=fixture(),s=(await f.call({operation:'open-file'})).snapshot;f.manager.flushDrafts();assert.equal(f.call({operation:'list-drafts'}).drafts.length,0);
  assert.equal(s.draftBackup.state,'file-unmodified');const closed=await f.call({operation:'close-document',sessionId:s.sessionId,expectedRevision:0});assert.equal(closed.ok,true);assert.equal(f.closeRequests(),0);assert.deepEqual(fs.readFileSync(f.file),f.bytes);
  const next=(await f.call({operation:'open-file'})).snapshot,changed=edit(f,next,'Changed ');f.manager.flushDrafts();assert.equal(f.call({operation:'list-drafts'}).drafts.length,1);assert.equal((await f.call({operation:'close-document',sessionId:next.sessionId,expectedRevision:changed.revision})).ok,true);assert.equal(f.closeRequests(),1);
 });

test('Finder reuse checks all live versions before refusing a retained stale document',async()=>{
 const f=fixture(),old=(await f.call({operation:'open-file'})).snapshot;edit(f,old,'Local ');fs.writeFileSync(f.file,'New disk');
 const q={sessionId:old.sessionId,expectedRevision:snapshot(f,old.sessionId).revision},compared=f.call({operation:'compare-linked-file',...q});
 const latest=f.call({operation:'edit-compared-file',...q,comparisonToken:compared.comparison.token}).snapshot;assert(latest);
 f.queue.enqueue(f.file);const request=f.queue.list().requests[0],opened=f.call({operation:'open-native-file',requestId:request.id});
 assert.equal(opened.ok,true);assert.equal(opened.reused,true);assert.equal(opened.snapshot.sessionId,latest.sessionId);assert.equal(f.call({operation:'list'}).sessions.length,2);
 assert(snapshot(f,old.sessionId).source.startsWith('Local '));assert.equal(fs.readFileSync(f.file,'utf8'),'New disk');
});

test('restoring the file while the discard prompt is open preserves both versions',async()=>{
 let answer;
 const f=fixture({confirm:(_win,_label,mode)=>{
   assert.equal(mode,'missing');return new Promise(resolve=>{answer=resolve;});
 }});
 const opened=(await f.call({operation:'open-file'})).snapshot;
 const local=edit(f,opened,'Keep ');f.manager.flushDrafts();
 fs.renameSync(f.file,f.file+'.moved');
 const pending=f.call({operation:'close-document',sessionId:local.sessionId,expectedRevision:local.revision});
 fs.writeFileSync(f.file,'restored while waiting',{flag:'wx'});answer('discard');
 assert.equal((await pending).code,'external-change');
 assert.equal(snapshot(f,local.sessionId).source,local.source);
 assert.equal(f.call({operation:'list-drafts'}).drafts.length,1);
 assert.equal(fs.readFileSync(f.file,'utf8'),'restored while waiting');
});

test('a missing directory cannot authorize silent close or discard',async()=>{
 const f=fixture({confirm:(_win,_label,mode)=>{assert.equal(mode,'stopped');return false;}});
 const parent=path.join(f.root,'nested');fs.mkdirSync(parent);
 const target=path.join(parent,'moved.md');fs.writeFileSync(target,'original');f.choose(target);
 const opened=(await f.call({operation:'open-file'})).snapshot;
 fs.renameSync(parent,parent+'-elsewhere');
 const req={sessionId:opened.sessionId,expectedRevision:0};
 // Reconcile as the automatic file watcher would, including the stopped flag.
 f.call({operation:'inspect-linked-file',...req});
 const checked=snapshot(f,opened.sessionId);
 assert.equal(checked.linkedFile.checked.state,'unavailable');
 const closed=await f.call({operation:'close-document',...req});
 assert.equal(closed.closed,false);assert.equal(snapshot(f,opened.sessionId).source,'original');
});
