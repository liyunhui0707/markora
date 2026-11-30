'use strict';
// Main-confirmed models only; no renderer body, path, save receipt or history input.
function createDraftBackups(store, notify = () => {}, attachmentsFor = () => [], fileStore = store) {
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
      if (result.ok) { e.confirmed = result; e.token = result.token; e.fingerprint = result.fingerprint; }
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
    const e = { store:target, id: recovery && !recovery.warning ? recovery.id : target.newId(),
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
  function settleSaved(document, label) {
    const entry = entries.get(document);
    if (!entry || entry.stopped || document.dirty) return;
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
  function release(document) { flush(document); entries.delete(document); }
  return { retry(){for(const [doc,e] of entries){if(!e.stopped&&e.result?.state==='backup-failed'&&['draft-capacity','draft-record-capacity'].includes(e.result.code)){e.pending=true;flush(doc);}}}, attach, changed, status, release, flush, verifyForClose, permitsOriginalWrite, settleSaved, rename,
    flushAll: () => { for (const doc of entries.keys()) flush(doc); },
    active: id => [...entries.values()].some(e => e.id === id) };
}
module.exports = { createDraftBackups };
