'use strict';
// Advisory list of verified backups still held by editing sessions. It has no
// document paths or content and never grants permission to restore or save.
function createRecoveryIndex(store) {
  const id = 'be07461d-36d8-48d5-b729-a911e84b9c12';
  const saved = store.recover(id);
  if ((!saved.ok && saved.code !== 'draft-unavailable') || saved.warning) throw Error('Recovery index unavailable');
  const values = saved.ok ? JSON.parse(saved.bytes.toString('utf8')) : [];
  if (!Array.isArray(values) || values.length > 64 || values.some(key => typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key))) throw Error('Invalid recovery index');
  const ids = new Set(values);
  let previous = saved, stopped = false;
  function persist() {
    if (stopped) return;
    try {
      const result = store.save({id, label:'Open recovery records', token:previous.token, fingerprint:previous.fingerprint ?? previous.identity,
        revision:(previous.revision || 0) + 1, bytes:Buffer.from(JSON.stringify([...ids]))});
      if (result.ok) previous = result;
      else stopped = true;
    } catch { stopped = true; }
  }
  function track(key, open) {
    if (ids.has(key) === open) return;
    if (open) ids.add(key); else ids.delete(key);
    persist();
  }
  function beginSession() {
    if (ids.size) { ids.clear(); persist(); }
  }
  return {track, previousIds:values, beginSession};
}
// Main-confirmed models only; no renderer body, path, save receipt or history input.
function createDraftBackups(store, notify = () => {}, attachmentsFor = () => [], fileStore = store, recoveryIndex = null) {
  const entries = new Map();
  function status(document) {
    const e = entries.get(document); if (!e) return null;
    return { sequence: e.sequence, state: e.pending ? 'backup-pending' : (e.deferredInitial?'file-unmodified':e.result?.state || 'not-backed-up'),
      revision: e.confirmed?.revision ?? null, code: e.result?.code || null };
  }
  function flush(document) {
    const e = entries.get(document); if (!e || !e.pending) return;
    clearTimeout(e.timer); e.timer = null; e.pending = false; e.sequence++;
    try {
      const result = e.store.save({ id: e.id, token: e.token, fingerprint: e.fingerprint, label: e.label, revision: document.revision, bytes: document.bytesForSave(), attachments: attachmentsFor(document) });
      e.result = result;
      if (result.ok) { e.confirmed = result; e.token = result.token; e.fingerprint = result.fingerprint; recoveryIndex?.track(e.id, document.dirty); }
      else e.stopped = result.state === 'draft-unverified' || ['draft-conflict', 'EEXIST'].includes(result.code);
    } catch { e.result = { state: 'backup-failed', code: 'draft-unavailable' }; }
    notify(document, status(document));
  }
  function changed(document) {
    const e = entries.get(document); if (!e || e.stopped) return;
    if (e.confirmed?.revision === document.revision) return;
    e.deferredInitial=false;e.pending = true; e.sequence++;
    if (!e.timer) e.timer = setTimeout(() => flush(document), 800);
  }
  function attach(document, label, recovery, deferInitial = false) {
    const target = recovery?.store || (deferInitial ? fileStore : store);
    const e = { store:target, resumed:!!recovery && !recovery.warning, id: recovery && !recovery.warning ? recovery.id : target.newId(),
      token: recovery && !recovery.warning ? recovery.token : null, fingerprint: recovery && !recovery.warning ? recovery.identity : null, label, deferredInitial:deferInitial&&!recovery, sequence: 0, pending: false, timer: null };
    entries.set(document, e); if (!e.deferredInitial&&(document.text.length || recovery)) changed(document);
  }
  function rename(document, label) {
    const e = entries.get(document);
    if (!e || e.stopped) return { ok: false, code: 'draft-name-unavailable' };
    const pending = e.pending;
    flush(document);
    if (e.stopped || (pending && !e.result?.ok)) return { ok: false, code: 'draft-name-unavailable' };
    e.deferredInitial=false;e.sequence++;
    try {
      e.result = e.store.save({ id: e.id, token: e.token, fingerprint: e.fingerprint,
        label, revision: document.revision, bytes: document.bytesForSave(), attachments: attachmentsFor(document) });
      if (e.result.ok) {
        e.label = label; e.confirmed = e.result; e.token = e.result.token; e.fingerprint = e.result.fingerprint;
      } else e.stopped = e.result.state === 'draft-unverified' || ['draft-conflict', 'EEXIST'].includes(e.result.code);
    } catch { e.stopped = true; e.result = { ok: false, state: 'draft-unverified', code: 'draft-name-unknown' }; }
    notify(document, status(document));
    return { ok: e.result.ok === true, code: e.result.ok ? 'draft-renamed' : 'draft-name-unconfirmed' };
  }
  function verifyForClose(document) {
    const e = entries.get(document); if (!e) return false;
    if(e.deferredInitial)changed(document);
    flush(document);
    if (e.pending || !e.result?.ok || e.confirmed?.revision !== document.revision) return false;
    try {
      const recovered = e.store.recover(e.id);
      if (recovered.ok && !recovered.warning && recovered.token === e.token
        && recovered.identity === e.fingerprint && recovered.revision === document.revision
        && recovered.label === e.label && recovered.bytes.equals(document.bytesForSave())
        && JSON.stringify(recovered.attachments || []) === JSON.stringify(attachmentsFor(document))) return true;
    } catch { /* Preserve the live document and every uncertain disk record. */ }
    e.result = { ok: false, state: 'draft-unverified', code: 'draft-verification-failed' };
    e.stopped = true; e.sequence++; notify(document, status(document));
    return false;
  }
  function permitsOriginalWrite(document) {
    if (verifyForClose(document)) return true;
    const result = entries.get(document)?.result;
    // The coordinated writer independently persists baseline and draft before exchange.
    return result?.state === 'backup-failed'
      && ['draft-capacity', 'draft-record-capacity'].includes(result.code);
  }
  function fileNameChanged(document,label){
    const entry=entries.get(document);
    if(entry && !entry.stopped){entry.label=label;if(document.dirty)changed(document);}
  }
  function settleSaved(document, label) {
    const entry = entries.get(document);
    if (!entry || entry.stopped || document.dirty) return;
    recoveryIndex?.track(entry.id, false);
    if (entry.token) {
      if (!verifyForClose(document)) return;
      const row = entry.store.list().drafts.find(row => row.id === entry.id);
      if (!row?.manageToken || row.warning || !entry.store.manage(entry.id, 'offload', row.manageToken).ok) return;
    }
    clearTimeout(entry.timer);
    attach(document, label, null, true);
    entries.get(document).sequence = entry.sequence + 1;
    notify(document, status(document));
  }
  function discardSession(document) {
    const entry = entries.get(document);
    if (!entry || entry.resumed || entry.stopped || !entry.store.discardSession(entry.id, entry.token, entry.fingerprint)) return false;
    clearTimeout(entry.timer);
    recoveryIndex?.track(entry.id, false);
    entries.delete(document); // release() must not flush a pending edit back to disk.
    return true;
  }
  function release(document, clean = false) {
    flush(document);
    const entry = entries.get(document);
    if (clean && entry) recoveryIndex?.track(entry.id, false);
    entries.delete(document);
  }
  return {fileNameChanged, retry(){for(const [doc,e] of entries){if(!e.stopped&&e.result?.state==='backup-failed'&&['draft-capacity','draft-record-capacity'].includes(e.result.code)){e.pending=true;flush(doc);}}}, attach, changed, status, discardSession, release, flush, verifyForClose, permitsOriginalWrite, settleSaved, rename,
    flushAll: () => { for (const doc of entries.keys()) flush(doc); },
    active: id => [...entries.values()].some(e => e.id === id) };
}
module.exports = { createDraftBackups, createRecoveryIndex };
