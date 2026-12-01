import {canNavigatePaused} from './document-action-intent.mjs';
import {filePresentation} from './document-file-presentation.mjs';
// Presentation only: session authority, edits, composition and writes stay in their controllers.
export function createWritingShell({ byId, context, refreshDrafts = () => {}, reading = null, sourceView = null }) {
  let enabled = false, previousSession = null;
  const characterCounts = new WeakMap();
  const metadata = new Map(), rows = new Map();
  const blocked = () => {
    const { loading, state: s } = context();
    return loading || s?.pending > 0 || s?.historyPending || s?.composing || s?.compositionInvalid;
  };
  const media = globalThis.matchMedia?.('(max-width: 760px)');
  function sidebar(open) {
    byId('writing-app').dataset.sidebar = open ? 'open' : 'closed';
    byId('toggle-session-sidebar').setAttribute('aria-expanded', String(open));
    byId('sidebar-scrim').hidden = !open || !media?.matches;
    byId('document-sidebar').inert = !open;
  }
  for (const id of ['toggle-session-sidebar', 'close-session-sidebar', 'sidebar-scrim']) {
    byId(id).onpointerdown = event => { if (blocked()) event.preventDefault(); };
    byId(id).onclick = () => {
      if (!enabled || blocked()) return;
      const open = id === 'toggle-session-sidebar' && byId('writing-app').dataset.sidebar !== 'open';
      sidebar(open);
      if (!open) byId('toggle-session-sidebar').focus();
      else (byId('session-filter-label').hidden ? byId('new-temporary') : byId('session-filter')).focus();
    };
  }
  byId('document-sidebar').addEventListener('pointerdown', event => { if (blocked()) event.preventDefault(); });
  byId('session-filter').oninput = () => syncNavigation();
  byId('empty-new').onclick = () => { if (enabled && !blocked()) byId('new-temporary').click(); };
  const panels = [['show-drafts', 'draft-dialog'], ['show-details', 'document-details-dialog']];
  for (const [buttonId, dialogId] of panels) {
    const button = byId(buttonId), dialog = byId(dialogId);
    button.onpointerdown = event => { if (blocked()) event.preventDefault(); };
    button.onclick = () => {
      if (!enabled || blocked() || button.disabled) return;
      byId('document-info').open = false;
      dialog.showModal(); button.setAttribute('aria-expanded', 'true');
      if (buttonId === 'show-drafts') void refreshDrafts();
    };
    const close = () => {
      if (dialogId === 'draft-dialog') {
        if (byId('cancel-draft-management').disabled) return;
        byId('cancel-draft-management').click();
      }
      dialog.close();
    };
    byId('close-' + dialogId).onclick = close;
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => button.setAttribute('aria-expanded', 'false'));
  }
  const confirmation = byId('copy-confirm-dialog');
  confirmation.addEventListener('cancel', event => {
    event.preventDefault();
    if (!byId('cancel-test-copy').disabled) byId('cancel-test-copy').click();
  });
  const info = byId('document-info'), doc = info.ownerDocument, title = info.querySelector('summary');
  const canDismissTitle = () => enabled && info.open && !blocked() && !doc.querySelector('dialog[open]');
  const actions = byId('file-actions');
  function dismissActions(event) {
    if (actions.open && !event.defaultPrevented && !actions.contains(event.target) && !doc.querySelector('dialog[open]')) actions.open = false;
  }
  doc.addEventListener('focusin', dismissActions);
  doc.addEventListener('pointerdown', event => {
    dismissActions(event);
    if (!event.defaultPrevented && canDismissTitle() && !info.contains(event.target)) info.open = false;
  }, true);
  doc.addEventListener('keydown', event => {
    if (event.key === 'Escape' && actions.open && !event.isComposing && event.keyCode !== 229 && !doc.querySelector('dialog[open]')) {
      actions.open = false; byId('file-actions-toggle').focus(); event.preventDefault(); return;
    }
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || !canDismissTitle()) return;
    const returnFocus = info.contains(doc.activeElement);
    event.preventDefault(); event.stopPropagation(); info.open = false;
    if (returnFocus) title.focus();
  }, true);
  title.addEventListener('pointerdown', event => { if (blocked()) event.preventDefault(); });
  title.addEventListener('click', event => { if (blocked()) event.preventDefault(); });
  function closePanels() {
    reading?.close(); sourceView?.close();
    for (const [, id] of panels) if (byId(id).open) byId(id).close();
    byId('document-info').open = false;
    if (media?.matches) sidebar(false);
  }
  function navigate(id) {
    const run=()=>{
      const select=byId('documents'),c=context();
      if(!enabled||blocked()||select.disabled||c.unavailable?.(id)||![...select.options].some(o=>o.value===id)||id===c.state?.confirmed?.sessionId)return;
      select.value=id;return select.onchange?.();
    };
    return context().run?context().run('切换文档',run):run();
  }
  function syncNavigation() {
    if (!enabled) return;
    const c = context(), confirmed = c.state?.confirmed, select = byId('documents');
    if (confirmed) metadata.set(confirmed.sessionId, { temporary: confirmed.temporary, readOnly: confirmed.readOnly,
      detail:confirmed.linkedFile?(confirmed.originalSave?.localProvider==='onedrive'?'OneDrive 文件':'文件'):filePresentation(confirmed).kind });
    const options = [...select.options], ids = new Set(options.map(o => o.value));
    for (const [id, row] of rows) if (!ids.has(id)) { row.button.remove(); rows.delete(id); metadata.delete(id); }
    const list = byId('session-list'), doc = list.ownerDocument;
    for (const option of options) {
      const id = option.value;
      if (!rows.has(id)) {
        const button = doc.createElement('button'), label = doc.createElement('strong'), detail = doc.createElement('small');
        button.type = 'button'; button.className = 'session-row'; button.dataset.sessionId = id;
        button.append(label, detail); button.onclick = () => navigate(id);
        button.onpointerdown = event => { if (blocked()) event.preventDefault(); };
        rows.set(id, { button, label, detail }); list.append(button);
      }
      const { button, label, detail } = rows.get(id), m = metadata.get(id);
      if (label.textContent !== option.textContent) label.textContent = option.textContent;
      const current = String(id === confirmed?.sessionId);
      if (button.getAttribute('aria-current') !== current) button.setAttribute('aria-current', current);
      button.disabled = !!((c.run?(c.loading||(c.state?.locked&&!canNavigatePaused(c.state))||c.state?.compositionInvalid||c.state?.historyPending):blocked()) || select.disabled || c.unavailable?.(id));
      const detailText = c.unavailable?.(id) ? '会话已不可用' : c.pendingSession === id ? '正在切换…'
        : m?.detail || (m?.temporary ? '独立草稿' : m?.readOnly ? '原文只读' : '已打开文档');
      if (detail.textContent !== detailText) detail.textContent = detailText;
      detail.hidden = !c.unavailable?.(id) && c.pendingSession !== id;
      const title = option.textContent + ' · ' + detailText;
      if (button.title !== title) button.title = title;
      button.hidden = !option.textContent.toLocaleLowerCase().includes(byId('session-filter').value.trim().toLocaleLowerCase());
    }
    byId('session-filter-label').hidden = options.length < 2 && !byId('session-filter').value;
    byId('session-count').textContent = String(options.length);
    byId('session-empty').hidden = [...rows.values()].some(r => !r.button.hidden);
    byId('session-empty').textContent = options.length ? '没有匹配的已打开文档。' : '打开一份文档，或从新的草稿开始。';
  }
  function sync() {
    if (!enabled) return;
    const s = context().state, current = s?.confirmed;
    byId('writing-status').hidden = !s;
    byId('copy-feedback').hidden=byId('copy-summary-compact').hidden&&byId('confirmed-copy-actions').hidden;
    byId('file-actions').hidden=false;
    byId('show-format-tools').hidden=!current?.temporary || !!current.readOnly;
    byId('show-format-tools').disabled=!!blocked();
    const destination=s?.confirmed?.persistentCopyEnabled?byId('file-actions-content'):byId('writing-actions');
    for(const id of ['create-test-copy','export-copy'])if(byId(id).parentElement!==destination)destination.append(byId(id));
    byId('show-drafts').disabled = !!blocked() || byId('draft-recovery-panel').hidden;
    byId('show-details').disabled = !!blocked() || !s;
    byId('empty-new').disabled = !!blocked() || byId('new-temporary').disabled;
    for (const id of ['toggle-session-sidebar', 'close-session-sidebar', 'session-filter', 'sidebar-scrim']) byId(id).disabled = !!(context().loading||s?.historyPending||s?.compositionInvalid||s?.composing);
    // A confirmed snapshot can be presented many times while later keys are in flight.
    let count = characterCounts.get(current);
    if (current && count === undefined) {
      count = current.source.replace(/\s/gu, '').length.toLocaleString();
      characterCounts.set(current, count);
    }
    byId('document-statistics').textContent = current ? count + ' 字符' : '';
    if (current?.sessionId !== previousSession) {
      byId('document-scroll').scrollTop = 0;
      byId('session-filter').value = '';
      previousSession = current?.sessionId;
    }
    byId('details-document-name').textContent = current?.label || '未打开文档';
    const file=filePresentation(current);
    byId('details-document-kind').textContent = file.kind;
    byId('details-document-location').textContent = file.location;
    byId('details-document-revision').textContent = String(current?.revision ?? '—');
    byId('details-document-count').textContent = count ?? '—';
    byId('details-backup-card').hidden = !current?.temporary;
    syncNavigation(); reading?.sync(); sourceView?.sync();
    if (!byId('test-copy-confirmation').hidden) {
      if (!confirmation.open) { closePanels(); confirmation.showModal(); }
    } else if (confirmation.open) confirmation.close();
  }
  return { sync, closePanels, configure() {
    enabled = true;
    byId('writing-app').hidden = false;
    byId('sidebar-actions').append(byId('new-temporary'), byId('open-file'));
    byId('sidebar-bottom').append(byId('show-drafts'));
    byId('header-start').append(byId('document-info'));
    byId('header-end').prepend(byId('writing-actions'));
    byId('writing-actions').append(byId('file-actions'));
    byId('writing-app').prepend(byId('document-header'));
    byId('file-actions-content').append(byId('reading-tools'), byId('show-details'), byId('close-current-document'));
    byId('writing-status').prepend(byId('reading-mode'));
    byId('reading-mode').hidden = true;
    byId('writing-toolbar').prepend(byId('format-toolbar'));
    byId('copy-feedback').append(byId('copy-summary-compact'),byId('confirmed-copy-actions'));
    byId('document-scroll').append(byId('native-open-panel'), byId('original-save-status'), byId('copy-feedback'), byId('copy-operation-alert'), byId('viewer-status'), byId('input-alerts'), byId('empty-state'), byId('editor'));
    byId('writing-footer').prepend(byId('writing-status'));
    byId('document-switcher').append(byId('documents'));
    byId('draft-dialog-content').append(byId('draft-recovery-panel'));
    byId('draft-recovery-panel').open = true;
    byId('details-writing-help').append(byId('temporary-notice'));
    byId('details-backup-content').append(byId('draft-backup-status'));
    byId('document-details-content').append(byId('linked-file-card'),byId('original-save-receipt'),byId('test-copy-panel'));
    confirmation.append(byId('test-copy-confirmation'));
    for (const id of ['composition-status', 'composition-warning', 'composition-copy-panel', 'input-pressure-panel', 'recovery-panel']) byId('input-alerts').append(byId(id));
    sidebar(!media?.matches);
    media?.addEventListener('change', () => sidebar(!media.matches));
    reading?.configure(); sourceView?.configure(); sync();
  } };
}
