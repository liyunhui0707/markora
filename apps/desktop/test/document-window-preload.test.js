'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
function fixture(){
 const dom=new EventEmitter(),ipc=new EventEmitter(),calls=[],timers=[];let api;
 ipc.invoke=(channel,data)=>{calls.push({channel,data});return Promise.resolve({ok:true});};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../lib/document-demo-preload.js'),'utf8'),{
  document:{addEventListener:(n,f)=>dom.on(n,f)},setTimeout:f=>{timers.push(f);return f;},clearTimeout:()=>{},
  require:()=>({ipcRenderer:ipc,contextBridge:{exposeInMainWorld:(_n,v)=>api=v}}),
 });return {api,dom,ipc,calls,timers};
}
test('native finish waits for background catalog IPC to settle instead of losing a single close request',async()=>{
 const h=fixture();let release;h.ipc.invoke=(channel,data)=>{h.calls.push({channel,data});return data?.operation==='list-recents'?new Promise(r=>release=r):Promise.resolve({ok:true});};
 const recent=h.api.listRecents(),finish=h.api.finishWindowClose();
 await Promise.resolve();assert.equal(h.calls.length,1);release({ok:true,entries:[]});await recent;
 assert.equal((await finish).ok,true);assert.equal(h.calls.at(-1).channel,'document-demo:finish-window-close');assert.equal(h.calls.at(-1).data,undefined);
});
test('a composition or unknown result arriving during the wait still forbids native finish',async()=>{
 for(const kind of ['composition','unknown']){
  const h=fixture();let release;h.ipc.invoke=(_channel,data)=>data?.operation==='list-recents'?new Promise(r=>release=r):assert.fail('No native close after a protected result');
  const recent=h.api.listRecents(),finish=h.api.finishWindowClose();
  if(kind==='composition')h.dom.emit('compositionstart');release(kind==='unknown'?null:{ok:true,entries:[]});await recent;
  assert.equal((await finish).ok,false);
 }
});
test('catalog timeout leaves the window open and a late response never replays closing',async()=>{
 const h=fixture();let release;h.ipc.invoke=(_channel,data)=>data?.operation==='list-recents'?new Promise(r=>release=r):assert.fail('No late close');
 const recent=h.api.listRecents(),finish=h.api.finishWindowClose();
 assert.equal(h.timers.length,1);h.timers[0]();assert.equal((await finish).ok,false);release({ok:true,entries:[]});await recent;
});

test('the next document close waits for catalog refresh started by closing the previous document',async()=>{
 const h=fixture();let release;
 h.ipc.invoke=(channel,data)=>{h.calls.push({channel,data});return data?.operation==='list-recents'?new Promise(r=>release=r):Promise.resolve({ok:true,sessionId:data.sessionId,requestRevision:data.expectedRevision,closed:true});};
 const recent=h.api.listRecents(),close=h.api.closeDocument({sessionId:'second-read-only-document',expectedRevision:0});
 await Promise.resolve();assert.equal(h.calls.length,1);release({ok:true,entries:[]});await recent;
 const r=await close;assert.equal(r.ok,true);assert.equal(r.closed,true);assert.equal(h.calls.at(-1).data.operation,'close-document');
});

test('waiting document close rechecks composition, unknown replies and invalidation before fencing the session',async()=>{
 for(const kind of ['composition','unknown','invalidated']){
  const h=fixture();let release;h.ipc.invoke=(_channel,data)=>data?.operation==='list-recents'?new Promise(r=>release=r):assert.fail('A protected close must not reach main');
  const recent=h.api.listRecents(),close=h.api.closeDocument({sessionId:'second',expectedRevision:0});
  if(kind==='composition')h.dom.emit('compositionstart');
  if(kind==='invalidated')h.ipc.emit('document-demo:invalidated',{}, {sessionId:'second'});
  release(kind==='unknown'?null:{ok:true,entries:[]});await recent;assert.equal((await close).ok,false);
 }
});
test('timed-out document close stays open and never replays after a late catalog reply',async()=>{
 const h=fixture();let release;h.ipc.invoke=(_channel,data)=>data?.operation==='list-recents'?new Promise(r=>release=r):assert.fail('No late document close');
 const recent=h.api.listRecents(),close=h.api.closeDocument({sessionId:'second',expectedRevision:0});h.timers[0]();assert.equal((await close).code,'document-busy');release({ok:true,entries:[]});await recent;
});

test('Save As after opening a copy waits for the catalog and respects composition and timeouts',async()=>{
 for(const scenario of ['ready','composition','timeout']){
  const h=fixture();let release;
  h.ipc.invoke=(channel,data)=>{
   h.calls.push({channel,data});
   return data.operation==='list-recents'?new Promise(resolve=>{release=resolve;}):Promise.resolve({ok:false,code:'create-cancelled'});
  };
  const catalog=h.api.listRecents();
  const save=h.api.createPersistentCopy({sessionId:'copy',expectedRevision:0,mode:'save-as'});
  assert.equal(h.calls.length,1);
  if(scenario==='composition')h.dom.emit('compositionstart');
  if(scenario==='timeout')h.timers[0]();
  release({ok:true,entries:[]});await catalog;await save;
  assert.equal(h.calls.filter(call=>call.data.operation==='create-persistent-copy').length,scenario==='ready'?1:0);
 }
});

test('inline typing waits for a read, rechecks protection and sends at most once',async()=>{
 for(const scenario of ['snapshot','list-recents','composition','invalidated','timeout','unknown','edit']){
  const h=fixture(),sessionId='writing';let release;
  h.ipc.invoke=(channel,data)=>{
   h.calls.push({channel,data});
   return data.operation==='format'?Promise.resolve({ok:true}):new Promise(resolve=>{release=resolve;});
  };
  const read=scenario==='edit'?h.api.edit({sessionId}):scenario==='list-recents'||scenario==='unknown'?h.api.listRecents():h.api.snapshot({sessionId});
  const command={sessionId,expectedRevision:3,action:'autolink-input',from:7,to:7,insert:'.'};
  const format=h.api.format(command);
  assert.equal(h.calls.length,1);
  if(scenario==='composition')h.dom.emit('compositionstart');
  if(scenario==='invalidated')h.ipc.emit('document-demo:invalidated',{}, {sessionId});
  if(scenario==='timeout')h.timers[0]();
  release(scenario==='unknown'?null:{ok:true,entries:[]});await read;
  const accepted=['snapshot','list-recents'].includes(scenario);
  assert.equal((await format).ok,accepted,scenario);
  assert.equal(h.calls.length,accepted?2:1,scenario);
  if(accepted)assert.deepEqual({...h.calls[1].data},{...command,operation:'format'});
 }
});

test('Finder opening waits for a background read and checks composition before dispatch', async () => {
  for (const composing of [false, true]) {
    const h = fixture();
    const operations = [];
    let finishRead;
    h.ipc.invoke = (_channel, data) => {
      operations.push(data.operation);
      if (data.operation === 'list-recents') return new Promise(resolve => { finishRead = resolve; });
      return Promise.resolve({ok:false, code:'file-unavailable', requestId:data.requestId});
    };
    const reading = h.api.listRecents();
    const opening = h.api.openNativeFile('fixture-request');
    assert.deepEqual(operations, ['list-recents']);
    if (composing) h.dom.emit('compositionstart');
    finishRead({ok:true, entries:[]});
    await reading;
    const result = await opening;
    assert.equal(result.code, composing ? 'composition-active' : 'file-unavailable');
    assert.deepEqual(operations, composing ? ['list-recents'] : ['list-recents', 'open-native-file']);
  }
});
