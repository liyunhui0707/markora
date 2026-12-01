'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {createUpdateCheck}=require('../lib/document-update-check');
for (const [tag,expected] of [['v0.100.0','有新版本'],['v0.89.0','当前无需'],['v0.88.1','当前无需'],['v1.x','暂时无法']]) {
  test('manual update check compares '+tag,async()=>{
    const dialogs=[],links=[];
    const check=createUpdateCheck({current:'0.89.0',request:async()=>({ok:true,json:async()=>({tag_name:tag,draft:false,prerelease:false,html_url:'https://example.invalid'})}),
      show:async options=>{dialogs.push(options);return {response:1};},open:async url=>links.push(url)});
    await check();
    assert.ok(dialogs[0].message.startsWith(expected));
    assert.deepEqual(links,['https://github.com/liyunhui0707/markora/releases/latest']);
  });
}
test('offline check can be retried, coalesces clicks and never opens a browser on cancel',async()=>{
  let calls=0,fail;const dialogs=[];
  const check=createUpdateCheck({current:'0.89.0',request:()=>{calls++;return new Promise((_,reject)=>{fail=reject;});},
    show:async options=>{dialogs.push(options);return {response:0};},open:()=>assert.fail()});
  for (let i=1;i<=2;i++) {
    const waiting=check();await check();assert.equal(calls,i);fail(Error('offline'));await waiting;
  }
  assert.ok(dialogs.every(d=>d.message==='暂时无法检查更新'));
});
