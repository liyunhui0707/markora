'use strict';
// Close one main-owned session. Only an explicit native Save choice invokes the
// existing main-owned writer; renderer closure supplies no path/discard authority.
async function closeDocumentSession({ id, session: s, revision, authorized, service, backups, confirm, save, saveAs, refreshClean, autoSave = false, invalidate, snapshot }) {
  const reply = result => authorized()
    ? { ...result, ...(!result.ok && snapshot ? { snapshot: snapshot() } : {}), sessionId: id, requestRevision: revision, closed: result.ok === true }
    : { ok: false, code: 'close-outcome-unknown' };
  const fail = code => reply({ ok: false, code });
  if (s.closing) return fail('close-in-progress');
  if (s.copying) return fail('copy-in-progress');
  if (!Number.isSafeInteger(revision) || revision < 0) return fail('invalid-revision');
  if (s.document.revision !== revision) return fail('stale-revision');
  if (!s.readOnly && !s.temporary) return fail('close-unavailable');
  s.closing = true;
  try {
    const state = service.getSaveState(s.document), copy = service.getCopyState(s.document);
    if (!state.ok || state.durabilityUncertain || state.replacementUnverified
        || (copy.created !== false && !copy.ok)) return fail('unresolved-save-state');
    let unchangedFile = false;
    let origin = service.getOriginalState?.(s.document);
    if (origin?.available || s.fileDocument) {
      if (refreshClean && !origin?.stopped) {
        const refreshed = refreshClean();
        unchangedFile = refreshed.ok && !s.document.dirty;
      } else {
        service.inspectLinkedFile(s.document);
        unchangedFile = !origin?.stopped && !s.document.dirty
          && service.getLinkedFile(s.document)?.checked?.state === 'unchanged';
      }
      origin = service.getOriginalState?.(s.document);
    }
    const diskState = service.getLinkedFile?.(s.document)?.checked?.state;
    const missing = s.fileDocument && origin?.available && origin.stopped
      && diskState === 'missing';
    let discard = missing && service.matchesBoundContents(s.document);
    const emptyDraft=!origin&&!s.fileDocument&&!s.document.revision&&!s.document.text.length;
    if (s.temporary&&!unchangedFile&&!emptyDraft&&!discard) {
      if (typeof confirm !== 'function') return fail('close-unavailable');
      const mode = missing ? 'missing' : (origin?.stopped || diskState === 'unavailable') ? 'stopped' : 'normal';
      const accepted = autoSave && mode === 'normal' && origin?.available && s.document.dirty ? 'save' : await confirm(s.win, s.label, mode);
      if (!authorized()) return { ok: false, code: 'close-outcome-unknown' };
      if (accepted === 'discard' && missing) {
        service.inspectLinkedFile(s.document);
        if (service.getLinkedFile(s.document)?.checked?.state !== 'missing') return fail('external-change');
        discard = true;
      } else if (accepted !== true && accepted !== 'keep-draft'
          && !(accepted === 'save' && mode === 'normal')
          && !(accepted === 'save-as' && mode !== 'normal')) return fail('close-cancelled');
      if (s.document.revision !== revision) return fail('stale-revision');
      if(accepted==='save' || accepted==='save-as'){
        const write = accepted === 'save-as' ? saveAs : save;
        if(typeof write!=='function')return fail('close-save-unavailable');
        const saved=await write();
        if(!authorized())return {ok:false,code:'close-outcome-unknown'};
        if(!saved?.ok)return fail(saved?.code||'close-save-failed');
        if(s.document.revision!==revision)return fail('stale-revision');
        const target = service.getOriginalState?.(s.document);
        if (!target?.available || target.stopped || s.document.dirty) return fail('close-save-unverified');
        if (accepted === 'save-as' && (saved.copy?.state !== 'created-confirmed'
            || saved.copy.filePath !== target.filePath)) return fail('close-save-unverified');
        service.inspectLinkedFile(s.document);
        if(service.getLinkedFile(s.document)?.checked?.state!=='unchanged')return fail('external-change');
      }
      if ((accepted === true || accepted === 'keep-draft') && (missing || s.document.text.length || s.document.revision) && !backups?.verifyForClose(s.document)) return fail('close-backup-unverified');
    }
    if (discard && !backups?.discardSession(s.document)) return fail('close-discard-unverified');
    if (unchangedFile && s.automatic) backups?.settleSaved?.(s.document, s.label);
    const result = service.close(s.document);
    if (!result.ok) return fail(result.code);
    const receipt = reply({ ok: true });
    invalidate(id, s); // Authority is revoked before the successful reply reaches preload.
    return receipt;
  } catch { return fail('close-failed'); }
  finally { s.closing = false; }
}
module.exports = { closeDocumentSession };
