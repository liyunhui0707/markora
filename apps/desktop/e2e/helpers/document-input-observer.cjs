'use strict';

// Diagnostics for an owned Electron window and synthetic fixtures only. Keep the
// trusted event order and mutation receipts, never the body or raw key stream.
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises'), path = require('node:path');
const assert = require('node:assert/strict');
const digest = value => createHash('sha256').update(value).digest('hex');

async function observeInput(app, page, fixtureKeys = '') {
  await page.evaluate(keys => {
    const trace = window.inputObservations = [];
    for (const type of ['keydown','beforeinput','input','compositionstart','compositionend','focusin','focusout']) {
      document.addEventListener(type, event => {
        const root = event.target.closest?.('#editor .tiptap');
        if (!root || trace.length >= 512) return;
        const key = type === 'keydown' ? event.key : event.data;
        const selection = getSelection(), pm = root.editor?.view?.state?.selection;
        const row = {t:Date.now(), type, trusted:event.isTrusted, focused:document.hasFocus(),
          composing:event.isComposing, inputType:event.inputType,
          keyIndex:key?.length === 1 ? keys.indexOf(key) : null,
          dom:[selection?.anchorOffset,selection?.focusOffset], pm:[pm?.from,pm?.to]};
        trace.push({row,event});
      }, true);
    }
  },fixtureKeys);
  await app.evaluate(({ipcMain}) => {
    const channel = 'document-demo:request', original = ipcMain._invokeHandlers.get(channel);
    const trace = globalThis.inputReceipts = [];
    const {createHash} = process.getBuiltinModule('crypto');
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, payload) => {
      const reply = await original(event, payload);
      const {operation,expectedRevision,action} = payload;
      if (['restore-draft','edit','format','source-edit','undo','redo','close-document'].includes(operation)
          && trace.length < 512) {
        const s = reply?.snapshot;
        trace.push({t:Date.now(),operation,action,expectedRevision,ok:reply?.ok,code:reply?.code,
          revision:s?.revision,backup:s?.draftBackup,canUndo:s?.canUndo,
          sha256:s && createHash('sha256').update(s.source).digest('hex')});
      }
      if (operation === 'snapshot' && globalThis.holdTypingRead) {
        globalThis.holdTypingRead = false;
        await new Promise(resolve => { globalThis.releaseTypingRead = resolve; });
      }
      return reply;
    });
  });
}

async function drainInput(app, page) {
  // Inspect cancellation after all handlers, including the PM input plugin.
  const keys = await page.evaluate(() => window.inputObservations.splice(0)
    .map(({row,event}) => ({...row,cancelled:event.defaultPrevented})));
  const receipts = await app.evaluate(() => globalThis.inputReceipts.splice(0));
  return {keys,receipts};
}

async function holdRead(app,page) {
  await app.evaluate(() => { globalThis.holdTypingRead = true; });
  await page.evaluate(() => { void window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value}); });
  const {expect} = require('@playwright/test');
  await expect.poll(() => app.evaluate(() => typeof globalThis.releaseTypingRead)).toBe('function');
}

async function releaseRead(app) {
  await app.evaluate(() => { globalThis.releaseTypingRead(); delete globalThis.releaseTypingRead; });
}

function verifyBurst({keys,receipts},base,raw) {
  const edits = receipts.filter(r => ['edit','format'].includes(r.operation));
  for (const kind of ['keydown','beforeinput']) {
    const rows = keys.filter(row => row.type === kind && row.trusted);
    assert.deepEqual(rows.map(row => row.keyIndex),Array.from(raw,key => raw.indexOf(key)),kind);
  }
  assert.equal(edits.length,raw.length);
  edits.forEach((row,i) => {
    assert.equal(row.ok,true);
    assert.equal(row.expectedRevision,edits[0].expectedRevision+i);
    assert.equal(row.revision,row.expectedRevision+1);
    assert.equal(row.sha256,digest(base+raw.slice(0,i+1)),'main source at key '+(i+1));
  });
}

async function draftEvidence(drafts,id) {
  assert.match(id,/^[a-f0-9-]{36}$/);
  const latest = (await fs.readdir(drafts)).filter(name => name.startsWith(id+'.') && name.endsWith('.json'))
    .sort((a,b) => Number(b.split('.')[1])-Number(a.split('.')[1]))[0];
  const {record,sha256} = JSON.parse(await fs.readFile(path.join(drafts,latest),'utf8'));
  assert.equal(record.id,id);
  assert.equal(digest(JSON.stringify(record)),sha256);
  assert.equal(digest(Buffer.from(record.body,'base64')),record.contentHash);
  return {generation:record.generation,revision:record.revision,hash:record.contentHash};
}

module.exports = {observeInput, drainInput, digest, holdRead, releaseRead, verifyBurst, draftEvidence};
