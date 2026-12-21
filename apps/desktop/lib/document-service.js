'use strict';
const {MAX_DOCUMENT_BYTES,MAX_SOURCE_UNITS} = require('./document-capacity');
const path=require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createDocumentModel } = require('./document-model');
const { createDocumentFileStore } = require('./document-file-store');
const { record, failure, revisionError } = require('./document-contract');

// A local main-process capability, NOT an arbitrary-path renderer IPC API.
// Future document opening must authorize paths before handing out session IDs.
function createDocumentService(options = {}) {
  // Trusted main-process construction only, never an IPC payload.
  if (!record(options, ['fs', 'unsafeExperimentalRoot', 'isolatedCreateRoot', 'persistentWriter', 'attachmentsFor', 'originalWriter'])) throw TypeError('Invalid service construction options');
  const { persistentWriter, originalWriter, attachmentsFor = () => [], ...storeOptions } = options;
  if (persistentWriter !== undefined && typeof persistentWriter !== 'function') throw TypeError('Invalid writer capability');
  const store = createDocumentFileStore(storeOptions);
  const sessions = new WeakMap();
  const unknown = () => failure('unknown-document');
  function getSaveState(document) {
    const s = sessions.get(document);
    // This is the stable persistence outcome, not an ephemeral progress flag.
    return s ? Object.freeze({ ok: true, state: s.state, committed: s.committed,
      durabilityUncertain: s.pending, replacementUnverified: s.unverified, lastCode: s.lastCode,
      dirty: document.dirty, revision: document.revision }) : unknown();
  }

  function open(filePath, options = {}) {
    if (!record(options, ['parse', 'maxBytes', 'syntheticTemporary', 'unlinkedTemporary'])
        || (options.unlinkedTemporary !== undefined && typeof options.unlinkedTemporary !== 'boolean')
        || (options.unlinkedTemporary && options.syntheticTemporary)
        || (options.syntheticTemporary !== undefined && typeof options.syntheticTemporary !== 'boolean')) return failure('invalid-options');
    try {
      if (options.syntheticTemporary) store.authorizeSynthetic(filePath);
      const snapshot = store.read(filePath, options.maxBytes);
      if (options.syntheticTemporary) store.authorizeSynthetic(filePath);
      return openSnapshot(snapshot, options);
    } catch (cause) {
      return { ok: false, status: 'error', code: cause.code || 'open-failed', error: cause.message };
    }
  }

  function openSnapshot(snapshot, options = {}) {
    const { document, acceptSaved, acceptReload } = createDocumentModel({ filePath: snapshot.requestedPath, bytes: snapshot.bytes, identity: snapshot.identity });
    sessions.set(document, { snapshot, acceptSaved, acceptReload, saving: false, state: 'not-submitted', committed: false,
      pending: false, unverified: false, lastCode: null, syntheticTemporary: options.syntheticTemporary === true,
      unlinkedTemporary: options.unlinkedTemporary === true, copy: null });
    if (!document.encoding) return { ok: false, status: 'blocked', code: 'unsupported-encoding', document };
    if (options.parse !== undefined) {
      if(document.text.length>MAX_SOURCE_UNITS)return {ok:false,status:'blocked',code:'unsupported-length',document};
      const parsed = document.parse(options.parse);
      if (!parsed.ok) return { ...parsed, document };
    }
    return { ok: true, document };
  }

  function checkExternal(document) {
    const session = sessions.get(document);
    if (!session) return unknown();
    const result = store.check(session.snapshot);
    if (result.status === 'conflict' && !session.unverified) session.state = 'conflict';
    return { ...result, saveState: getSaveState(document) };
  }

  function save(document, options = {}) {
    if (!record(options, ['serialize', 'expectedRevision'])) return failure('invalid-options');
    const session = sessions.get(document);
    if (!session) return unknown();
    const revision = revisionError(options.expectedRevision, document.revision);
    if (revision) return failure(revision);
    const { serialize } = options;
    if (session.saving) return failure('save-in-progress');
    if (unresolvedCopy(session)) return failure('unresolved-copy-state', { copyState: getCopyState(document) });
    if (session.unverified) return failure('replacement-unverified', { committed: session.committed, saveState: getSaveState(document) });
    session.saving = true;
    try {
      if (serialize !== undefined) {
        const verified = document.verifySerialization(serialize);
        if (!verified.ok) return { ...verified, committed: false };
      }
      if (document.blocked) return { ok: false, status: 'blocked', code: 'conversion-blocked', committed: false };
      const checked = store.check(session.snapshot);
      if (!checked.ok) {
        session.state = checked.status === 'conflict' ? 'conflict' : session.state;
        return { ...checked, committed: false, saveState: getSaveState(document) };
      }
      if (session.pending) return failure('durability-uncertain', { status: 'error', committed: true, saveState: getSaveState(document) });
      if (!document.dirty) return { ok: true, status: 'unchanged', committed: false, saveState: getSaveState(document) };
      const text = document.text;
      const result = store.replace(session.snapshot, document.bytesForSave());
      // A completed replacement with a directory-sync warning still happened.
      // Advance only a positively verified snapshot; never claim rollback.
      if (result.committed && result.snapshot) {
        session.snapshot = result.snapshot;
        session.acceptSaved(text, result.snapshot.identity);
      }
      session.committed = result.committed;
      session.lastCode = result.code || null;
      if (result.committed === null || (result.committed === true && !result.snapshot)) {
        session.unverified = true;
        session.state = 'replacement-unverified';
      } else if (result.committed === true) {
        session.pending = !result.ok;
        session.state = result.ok ? 'saved-confirmed' : 'durability-uncertain';
      } else session.state = result.status === 'conflict' ? 'conflict'
        : result.status === 'blocked' ? 'not-submitted' : 'failed-unchanged';
      const { snapshot: _privateSnapshot, ...publicResult } = result;
      return { ...publicResult, saveState: Object.freeze({ ...getSaveState(document), state: session.state }) };
    } catch (cause) {
      return { ok: false, status: 'error', code: cause.code || 'save-failed', error: cause.message, committed: false };
    } finally { session.saving = false; }
  }

  function getCopyState(document) {
    const s = sessions.get(document);
    return s ? Object.freeze({ ...(s.copy || { ok: true, state: 'not-created', created: false }) }) : unknown();
  }

  // Receipt authority is retained only in this main-owned service session. It
  // survives later failures, but never reconciles or upgrades an uncertain copy.
  function rememberCopy(s, result) {
    if (result.ok === true && result.state === 'created-confirmed' && result.created === true
        && typeof result.fileIdentity === 'string' && result.sha256 === result.expectedSha256) {
      s.confirmedCopy = Object.freeze({ ...result, copyId: randomUUID() });
      return s.confirmedCopy;
    }
    return Object.freeze(result);
  }
  function getConfirmedCopy(document) { return sessions.get(document)?.confirmedCopy || null; }
  function confirmedSnapshot(document, copyId) {
    const expected = getConfirmedCopy(document);
    if (!expected || typeof copyId !== 'string' || expected.copyId !== copyId) throw Error('No confirmed copy authority');
    const current = store.read(expected.filePath, MAX_DOCUMENT_BYTES);
    if (current.filePath !== expected.filePath || current.sha256 !== expected.sha256
        || current.bytes.length !== expected.byteLength
        || `${current.identity.dev}:${current.identity.ino}` !== expected.fileIdentity) throw Error('Confirmed copy changed');
    for (const a of expected.attachments || []) {
      const asset = require('./document-local-images').readImageFile(a.filePath);
      if (asset.name !== a.name || asset.sha256 !== a.sha256 || asset.fileIdentity !== a.fileIdentity) throw Error('Confirmed attachment changed');
    }
    return current;
  }
  function openConfirmedCopy(document, copyId, parse) {
    try {
      // Build the model from these verified bytes, never reopen after the check.
      return openSnapshot(confirmedSnapshot(document, copyId), { parse });
    } catch { return failure('confirmed-copy-unavailable'); }
  }
  function locateConfirmedCopy(document, copyId) {
    try { return { ok: true, filePath: confirmedSnapshot(document, copyId).filePath }; }
    catch { return failure('confirmed-copy-unavailable'); }
  }

  const unresolvedCopy = s => s.copy && !s.copy.ok && s.copy.created !== false;
  async function createPersistentCopy(document, options = {}) {
    if (!record(options, ['filePath', 'expectedRevision', 'expectedSha256', 'isAuthorized', 'mode'])
        || (options.mode !== undefined && !['save-as','export'].includes(options.mode))) return failure('invalid-options');
    const s = sessions.get(document);
    if (!s) return unknown();
    if (!s.syntheticTemporary || !persistentWriter) return failure('persistent-copy-unavailable');
    if (s.saving) return failure('save-in-progress');
    if (s.pending || s.unverified) return failure('unresolved-save-state');
    if (unresolvedCopy(s)) return failure('unresolved-copy-state', { copyState: getCopyState(document) });
    if (!Number.isSafeInteger(options.expectedRevision) || options.expectedRevision < 0) return failure('invalid-revision');
    if (options.expectedRevision !== document.revision) return failure('stale-revision');
    if (typeof options.expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(options.expectedSha256)
        || typeof options.isAuthorized !== 'function') return failure('invalid-create-request');
    if (document.blocked) return failure('conversion-blocked');
    let bytes, started = false;
    s.saving = true;
    const valid = () => sessions.get(document) === s && !document.blocked && document.revision === options.expectedRevision
      && document.bytesForSave().equals(bytes) && options.isAuthorized();
    try {
      bytes = document.bytesForSave();
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== options.expectedSha256) return failure('source-hash-mismatch');
      store.authorizeSynthetic(document.filePath);
      const checked = store.check(s.snapshot);
      if (!checked.ok) return { ...checked, state: 'not-created', created: false };
      if (!valid()) return failure('copy-authorization-expired');
      const attachments = attachmentsFor(document);
      started = true;
      const result = await persistentWriter({ filePath: options.filePath, bytes: Buffer.from(bytes), attachments, revision: options.expectedRevision, isAuthorized: valid });
      if (!valid()) {
        result.ok = false; result.code = 'copy-source-changed';
        if (result.created !== false) result.state = 'created-unverified';
      }
      s.copy = rememberCopy(s, { ...result, ...(options.mode?{purpose:options.mode}:{}), revision: options.expectedRevision, expectedSha256: sha256 });
      if(originalWriter&&s.copy.ok&&s.copy.state==='created-confirmed'&&options.mode!=='export'){
        try{
          const snapshot=confirmedSnapshot(document,s.copy.copyId);
          s.origin={snapshot,receipt:null,stopped:false};pinOriginal(s);
          if(options.mode==='save-as'){s.acceptSaved(document.text,snapshot.identity);s.state='saved-confirmed';s.committed=true;s.lastCode=null;}
        }catch{/* Keep the independently verified copy, but do not invent a file binding. */}
      }
      return getCopyState(document); // Export preserves the binding; Save As changes only its verified baseline, never history.
    } catch (cause) {
      s.copy = Object.freeze({ ok: false, state: started ? 'create-outcome-unknown' : 'not-created',
        created: started ? null : false, code: cause.code || 'persistent-copy-rejected' });
      return getCopyState(document);
    } finally { s.saving = false; }
  }
  function createIsolatedCopy(document, options = {}) {
    if (!record(options, ['name', 'expectedRevision', 'expectedSha256', 'cancelled'])) return failure('invalid-options');
    const s = sessions.get(document);
    if (!s) return unknown();
    if (!s.syntheticTemporary) return failure('synthetic-copy-required');
    if (s.saving) return failure('save-in-progress');
    if (s.pending || s.unverified) return failure('unresolved-save-state');
    if (unresolvedCopy(s)) return failure('unresolved-copy-state', { copyState: getCopyState(document) });
    if (!Number.isSafeInteger(options.expectedRevision) || options.expectedRevision < 0) return failure('invalid-revision');
    const revision = revisionError(options.expectedRevision, document.revision);
    if (revision) return failure(revision);
    if (typeof options.expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(options.expectedSha256)
        || (options.cancelled !== undefined && typeof options.cancelled !== 'boolean')) return failure('invalid-create-request');
    if (document.blocked) return failure('conversion-blocked');
    const bytes = document.bytesForSave(), sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== options.expectedSha256) return failure('source-hash-mismatch');
    if (options.cancelled) return { ok: false, code: 'create-cancelled', state: 'not-created', created: false };
    s.saving = true;
    let creationStarted = false;
    try {
      store.authorizeSynthetic(document.filePath);
      const checked = store.check(s.snapshot);
      if (!checked.ok) return { ...checked, state: 'not-created', created: false };
      if (attachmentsFor(document).length) return failure('image-persistent-export-required');
      creationStarted = true;
      const result = store.createCopy(options.name, bytes);
      // The synchronous operation has no await point. Still check for reentrant
      // trusted callbacks, rather than blessing a different source revision.
      if (sessions.get(document) !== s || document.revision !== options.expectedRevision
          || document.blocked || !document.bytesForSave().equals(bytes)) {
        result.ok = false; result.code = 'copy-source-changed';
        if (result.created !== false) result.state = 'created-unverified';
      }
      s.copy = rememberCopy(s, { ...result, revision: options.expectedRevision, expectedSha256: sha256 });
      return getCopyState(document); // Export preserves the binding; Save As changes only its verified baseline, never history.
    } catch (cause) {
      s.copy = Object.freeze({ ok: false, state: creationStarted ? 'create-outcome-unknown' : 'not-created',
        created: creationStarted ? null : false, code: cause.code || 'create-rejected' });
      return getCopyState(document);
    } finally { s.saving = false; }
  }

  function retryDurability(document, options = {}) {
    if (!record(options, [])) return failure('invalid-options');
    const s = sessions.get(document);
    if (!s) return unknown();
    if (s.saving) return failure('save-in-progress');
    if (s.unverified) return failure('replacement-unverified', { committed: s.committed });
    if (!s.pending) return failure('invalid-save-state');
    s.saving = true;
    try {
      const result = store.confirmDurability(s.snapshot);
      s.lastCode = result.code || null;
      if (result.ok) { s.pending = false; s.state = 'saved-confirmed'; }
      else s.state = result.status === 'conflict' ? 'conflict' : 'durability-uncertain';
      return { ...result, saveState: Object.freeze({ ...getSaveState(document), state: s.state }) };
    } catch {
      return failure('durability-uncertain', { committed: true, saveState: getSaveState(document) });
    } finally { s.saving = false; }
  }

  const fs=require('node:fs');
  function releasePin(s){
    if(s.pin!==undefined){fs.closeSync(s.pin);delete s.pin;}
  }
  function releaseFilePin(document){const s=sessions.get(document);if(s)releasePin(s);}
  function pinOriginal(s){
    releasePin(s);
    if(!originalWriter?.locateFile)return;
    const base=s.origin.snapshot;
    let fd;
    try{
      fd=fs.openSync(base.filePath,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      const stat=fs.fstatSync(fd,{bigint:true});
      if(String(stat.dev)===base.identity.dev && String(stat.ino)===base.identity.ino){s.pin=fd;fd=undefined;}
    }catch{/* Original save still independently checks its baseline. */}
    finally{if(fd!==undefined)fs.closeSync(fd);}
  }
  function syncFileName(document){
    const s=sessions.get(document),o=s?.origin;
    if(!o || s.pin===undefined || s.saving || o.stopped || s.unverified || s.pending)return;
    const base=o.snapshot;
    try{
      const stat=fs.lstatSync(base.filePath,{bigint:true,throwIfNoEntry:false});
      if(stat && String(stat.ino)===base.identity.ino && String(stat.dev)===base.identity.dev &&
          String(stat.ctimeNs)===base.identity.ctimeNs)return;
      const located=originalWriter.locateFile(s.pin);
      if(located===base.filePath || path.dirname(located)!==path.dirname(base.filePath) ||
          !require('./document-save-policy').copyName(path.basename(located)))return;
      const fresh=store.read(located);
      if(fresh.filePath!==located || fresh.identity.dev!==base.identity.dev || fresh.identity.ino!==base.identity.ino)return;
      // A move can coincide with a write. Carry the historical byte baseline to
      // the verified new path; only ordinary conflict/reload logic can adopt edits.
      o.snapshot=fresh.bytes.equals(base.bytes)?fresh:{...base,filePath:located,requestedPath:located};
      if(document.dirty && !fresh.bytes.equals(base.bytes)){
        s.linkedCheck={baseline:o.snapshot,observation:{state:'changed',code:'external-change',checkedAt:Date.now()}};
        o.stopped=true;
      }
      return path.basename(located);
    }catch{/* Missing, replaced and unverifiable files retain the normal conflict checks. */}
  }
  function locateMovedFile(document, selectedPath) {
    const s = sessions.get(document), origin = s?.origin, base = origin?.snapshot;
    if (!origin?.stopped || s.pin === undefined || s.saving || s.unverified || s.pending
        || unresolvedCopy(s) || document.blocked) return failure('relocate-unavailable');
    try {
      linked.inspectLinkedFile(document);
      if (linked.getLinkedFile(document)?.checked?.state !== 'missing') return failure('external-change');
      const policy = require('./document-save-policy');
      if (!policy.copyName(path.basename(selectedPath)) || originalWriter.locateFile(s.pin) !== selectedPath)
        return failure('not-moved-file');
      policy.persistentDirectory(path.dirname(selectedPath));
      const fresh = store.read(selectedPath);
      if (fresh.filePath !== selectedPath || fresh.identity.dev !== base.identity.dev || fresh.identity.ino !== base.identity.ino)
        return failure('not-moved-file');
      // Keep both versions available for the existing comparison workflow.
      const changed = !fresh.bytes.equals(base.bytes);
      origin.snapshot = changed ? {...base, requestedPath:selectedPath, filePath:selectedPath} : fresh;
      origin.stopped = changed;
      origin.receipt = null;
      s.linkedCheck = {baseline:origin.snapshot, observation:{state:changed ? 'changed' : 'unchanged',
        code:changed ? 'external-change' : null, checkedAt:Date.now()}};
      return {ok:true};
    } catch { return failure('relocate-unavailable'); }
  }
  function renameFile(document,newName){
    const s=sessions.get(document),o=s?.origin;
    if(!o || !originalWriter?.renameFile || s.pin===undefined || s.saving || o.stopped || s.unverified ||
        s.pending || unresolvedCopy(s) || document.blocked || !require('./document-save-policy').copyName(newName))return failure('rename-unavailable');
    if(syncFileName(document))return failure('external-change');
    const base=o.snapshot;
    if(path.basename(base.filePath)===newName)return {ok:true,code:'file-name-unchanged'};
    let result;
    try{
      result=originalWriter.renameFile(s.pin,base,newName);
      if(!result.ok){if(result.moved!==false)o.stopped=true;return failure(result.code);}
      const destination=path.join(path.dirname(base.filePath),newName);
      if(result.filePath!==destination || syncFileName(document)!==newName ||
          o.snapshot.filePath!==destination)throw Error();
      return {ok:true,code:'file-renamed'};
    }catch(e){if(result?.ok || e.code==='rename-unconfirmed' || !e.code)o.stopped=true;return failure(e.code||'rename-unconfirmed');}
  }
  function refreshBoundFile(document,parse,adoptImages){
    syncFileName(document);
    const s=sessions.get(document),base=s?.origin?.snapshot;
    const result=linked.refreshBoundFile(document,parse,adoptImages);
    if(s?.origin && base!==s.origin.snapshot)pinOriginal(s);
    return result;
  }

  function bindOriginal(document, original) {
    const s=sessions.get(document),from=sessions.get(original);
    if(!originalWriter||!s?.syntheticTemporary||!from||from.syntheticTemporary||from.unlinkedTemporary||document.blocked)return false;
    if(!document.bytesForSave().equals(from.snapshot.bytes))return false;
    s.origin={snapshot:from.snapshot,receipt:null,stopped:false};pinOriginal(s);return true;
  }
  function matchesBoundContents(document) {
    const base = sessions.get(document)?.origin?.snapshot;
    return !!base && document.bytesForSave().equals(base.bytes);
  }
  function getOriginalState(document) {
    const s=sessions.get(document),o=s?.origin;
    return o ? {available:true,filePath:o.snapshot.filePath,stopped:o.stopped,
      ...(require('./document-onedrive-policy').oneDriveLayout(path.dirname(o.snapshot.filePath))?{localProvider:'onedrive'}:{}),
      receipt:o.receipt?{...o.receipt}:null,lastConfirmed:o.confirmed?{...o.confirmed}:null} : null;
  }
  async function saveOriginal(document,{expectedRevision,isAuthorized,background=false,protectedIds=[]}) {
    const s=sessions.get(document),o=s?.origin;
    if(!o||!originalWriter)return failure('original-save-unavailable');
    if(s.saving||o.stopped||s.unverified||s.pending||unresolvedCopy(s))return failure('unresolved-save-state');
    if(expectedRevision!==document.revision||document.blocked||!isAuthorized())return failure('save-authorization-expired');
    const bytes=document.bytesForSave(),text=document.text; s.saving=true;
    // A background transaction owns immutable bytes. Later edits remain dirty
    // against this saved text. File/binding identity is still checked on both sides.
    const valid=()=>sessions.get(document)===s && s.origin===o && isAuthorized()
      && (background || (document.revision===expectedRevision && document.bytesForSave().equals(bytes)));
    try {
      originalWriter.reserveSlot?.(o.snapshot.filePath,protectedIds);
      const result=await store.replaceCoordinated(o.snapshot,bytes,{writer:originalWriter,revision:expectedRevision,isAuthorized:valid,attachments:attachmentsFor(document)});
      if(result.ok){try{if(!valid())throw Error();originalWriter.acknowledge(result.recordId,result);}catch{Object.assign(result,{ok:false,state:'save-unverified',code:'save-receipt-unconfirmed'});}}
      const {snapshot:_snapshot,identity:_identity,...receipt}=result;
      o.receipt={...receipt,revision:expectedRevision,filePath:o.snapshot.filePath};
      if(result.ok){o.snapshot=result.snapshot;pinOriginal(s);o.confirmed=o.receipt;s.acceptSaved(text,result.snapshot.identity);s.state='saved-confirmed';s.committed=true;s.lastCode=null;}
      else {o.stopped=result.committed!==false||result.code==='external-change';if(result.committed!==false){s.unverified=true;s.committed=result.committed;s.state='replacement-unverified';}}
      return {ok:result.ok,code:result.code};
    }catch{o.stopped=true;s.unverified=true;s.committed=null;o.receipt={ok:false,state:'save-outcome-unknown',committed:null,code:'save-outcome-unknown',filePath:o.snapshot.filePath,revision:expectedRevision};return failure('save-outcome-unknown');}
    finally{s.saving=false;}
  }
  function listSaveRecoveries(){return originalWriter?.list()||{ok:false,records:[]};}
  function offloadSaveRecovery(id,token,protectedIds){return originalWriter?.offload(id,token,protectedIds)||{ok:false,code:'save-recovery-unavailable'};}
  function locateSaveRecovery(id){return originalWriter?.locate(id);}
  function locateSaveStaging(id){return originalWriter?.locateStaging(id);}
  function close(document) {
    const session = sessions.get(document);
    if (!session) return unknown();
    if (session.saving) return { ok: false, code: 'save-in-progress' };
    if (unresolvedCopy(session)) return failure('unresolved-copy-state', { copyState: getCopyState(document) });
    if (session.pending || session.unverified) return failure('unresolved-save-state', { saveState: getSaveState(document) });
    releasePin(session);
    sessions.delete(document); // No write, conversion or destruction of retained source.
    return { ok: true };
  }

  const linked=require('./document-linked-file').createLinkedFileAccess({store,sessions,openSnapshot,closeDocument:close});
  return { ...linked, refreshBoundFile, syncFileName, locateMovedFile, renameFile, releaseFilePin, bindOriginal, matchesBoundContents, getOriginalState, saveOriginal, listSaveRecoveries, locateSaveRecovery, locateSaveStaging, offloadSaveRecovery, open, save, checkExternal, close, getSaveState, retryDurability, createIsolatedCopy, createPersistentCopy, getCopyState, getConfirmedCopy, openConfirmedCopy, locateConfirmedCopy };
}

module.exports = { createDocumentService };
