import {canNavigatePaused} from './document-action-intent.mjs';
import {filePresentation} from './document-file-presentation.mjs';
// Keep the end of long filenames distinguishable in narrow tabs. Splitting
// only at grapheme boundaries preserves emoji and combining characters.
const segmenter = new Intl.Segmenter(undefined,{granularity:'grapheme'});
function tabLabel(label, name) {
  if (label.dataset.tabName === name && label.textContent === name) return;
  label.dataset.tabName = name;
  label.textContent = name;
  const stem = name.replace(/\.md$/i,'');
  if (stem.length < 8) return;
  const parts = Array.from(segmenter.segment(stem));
  if (parts.length < 8) return;
  const split = parts.at(-3).index;
  const start = label.ownerDocument.createElement('span'), end = label.ownerDocument.createElement('span');
  start.textContent = name.slice(0,split);
  end.textContent = name.slice(split);
  label.textContent = '';
  label.append(start,end);
}
// Presentation only: session authority, edits, composition and writes stay in their controllers.
export function createWritingShell({ byId, context, refreshDrafts = () => {}, reading = null, sourceView = null }) {
  let enabled = false, previousSession = null;
  const characterCounts = new WeakMap();
  const metadata = new Map(), rows = new Map();
  const blocked = () => {
    const { loading, state: s } = context();
    return loading || s?.pending > 0 || s?.historyPending || s?.composing || s?.compositionInvalid;
  };

  byId('empty-new').onclick = () => { if (enabled && !blocked()) byId('new-temporary').click(); };
  const panels = [['show-drafts', 'draft-dialog'], ['show-details', 'document-details-dialog']];
  for (const [buttonId, dialogId] of panels) {
    const button = byId(buttonId), dialog = byId(dialogId);
    button.onpointerdown = event => { if (blocked()) event.preventDefault(); };
    button.onclick = () => {
      if (!enabled || blocked() || button.disabled) return;
      byId('document-info').open = false;
      actions.open = false;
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
    dialog.addEventListener('close', () => {
      button.setAttribute('aria-expanded', 'false');
      // A successful restore may already have focused its new editor.
      if (!actions.open && !doc.querySelector('dialog[open]') &&
          (!doc.activeElement || doc.activeElement===doc.body || dialog.contains(doc.activeElement)))
        byId('file-actions-toggle').focus();
    });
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
  function positionInfo(){
    if(!info.open || !title.getBoundingClientRect)return;
    const left=Math.max(8,Math.min(title.getBoundingClientRect().left,doc.documentElement.clientWidth-352));
    info.style.setProperty('--panel-left',left+'px');
  }
  info.addEventListener('toggle',positionInfo);
  doc.defaultView?.addEventListener('resize',positionInfo);
  byId('session-list').addEventListener('scroll',positionInfo);
  function closePanels() {
    reading?.close(); sourceView?.close();
    for (const [, id] of panels) if (byId(id).open) byId(id).close();
    byId('document-info').open = false;
    actions.open = false;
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
    for (const [id, row] of rows) if (!ids.has(id)) { if (info.parentElement===row.container) byId('header-start').append(info); row.container.remove(); rows.delete(id); metadata.delete(id); }
    const list = byId('session-list'), doc = list.ownerDocument;
    for (const option of options) {
      const id = option.value;
      if (!rows.has(id)) {
        const button = doc.createElement('button'), label = doc.createElement('strong'), detail = doc.createElement('small');
        button.type = 'button'; button.className = 'session-row'; button.dataset.sessionId = id;
        button.append(label, detail);
        // Only the active tab's summary discloses file details.
        button.onclick = () => navigate(id);
        button.onpointerdown = event => { if (blocked()) event.preventDefault(); };
        const container = doc.createElement('div'), close = doc.createElement('button');
        container.className = 'document-tab'; close.className = 'tab-close'; close.type = 'button'; close.textContent = '×';
        close.onpointerdown = button.onpointerdown;
        close.onclick = async () => {
          if (close.disabled || blocked()) return;
          const previous=context().state?.confirmed?.sessionId;
          if(previous!==id)await navigate(id);
          const action=byId('close-current-document');
          if(context().state?.confirmed?.sessionId!==id || blocked() || action.disabled)return;
          const closed=await action.onclick();
          if(closed && previous!==id && previous!==context().state?.confirmed?.sessionId)await navigate(previous);
        };
        container.append(button, close); list.append(container);
        rows.set(id, { container, button, label, detail, close });
      }
      const { button, label, detail } = rows.get(id), m = metadata.get(id);
      tabLabel(label,option.textContent);
      const current = String(id === confirmed?.sessionId);
      if(current==='true')tabLabel(byId('document-name'),option.textContent);
      if (button.getAttribute('aria-current') !== current) button.setAttribute('aria-current', current);
      button.disabled = !!((c.run?(c.loading||(c.state?.locked&&!canNavigatePaused(c.state))||c.state?.composing||c.state?.compositionInvalid||c.state?.historyPending):blocked()) || select.disabled || c.unavailable?.(id));
      const detailText = c.unavailable?.(id) ? '会话已不可用' : c.pendingSession === id ? '正在切换…'
        : m?.detail || (m?.temporary ? '独立草稿' : m?.readOnly ? '原文只读' : '已打开文档');
      if (detail.textContent !== detailText) detail.textContent = detailText;
      detail.hidden = !c.unavailable?.(id) && c.pendingSession !== id;
      const title = option.textContent + ' · ' + detailText;
      if (button.title !== title) button.title = title;
      const {container,close} = rows.get(id);
      close.disabled = button.disabled || (current==='true' && !!c.state?.locked);
      const closeLabel='关闭 '+option.textContent;
      if(close.title!==closeLabel){ close.title=closeLabel;close.setAttribute('aria-label',closeLabel); }
      button.hidden = current==='true';
      if(current==='true' && info.parentElement!==container){
        container.prepend(info);
        container.scrollIntoView?.({block:'nearest',inline:'nearest'});
      }
    }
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
    byId('welcome-drafts').disabled = byId('show-drafts').disabled;
    // A confirmed snapshot can be presented many times while later keys are in flight.
    let count = characterCounts.get(current);
    if (current && count === undefined) {
      count = current.source.replace(/\s/gu, '').length.toLocaleString();
      characterCounts.set(current, count);
    }
    byId('document-statistics').textContent = current ? count + ' 字符' : '';
    if (current?.sessionId !== previousSession) {
      byId('document-scroll').scrollTop = 0;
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
    byId('welcome-drafts').onclick = () => byId('show-drafts').click();
    byId('welcome-recents').onclick = () => byId('show-recents').click();
    byId('writing-app').hidden = false;
    byId('titlebar-actions').append(byId('new-temporary'), byId('open-file'));
    byId('file-actions-content').prepend(byId('save-original'),byId('show-drafts'));
    byId('header-start').append(byId('session-list'), byId('titlebar-actions'));
    byId('header-end').prepend(byId('writing-actions'));
    byId('writing-actions').append(byId('file-actions'));
    byId('writing-app').prepend(byId('document-header'));
    byId('file-actions-content').append(byId('reading-tools'), byId('show-details'), byId('close-current-document'));
    byId('writing-status').prepend(byId('reading-mode'));
    byId('reading-mode').hidden = true;
    byId('writing-toolbar').prepend(byId('format-toolbar'));
    byId('copy-feedback').append(byId('copy-summary-compact'),byId('confirmed-copy-actions'));
    byId('document-scroll').append(byId('startup-recovery'), byId('native-open-panel'), byId('original-save-status'), byId('copy-feedback'), byId('copy-operation-alert'), byId('viewer-status'), byId('input-alerts'), byId('empty-state'), byId('editor'));
    byId('writing-footer').prepend(byId('writing-status'));
    byId('document-switcher').append(byId('documents'));
    byId('draft-dialog-content').append(byId('draft-recovery-panel'));
    byId('draft-recovery-panel').open = true;
    byId('details-writing-help').append(byId('temporary-notice'));
    byId('details-backup-content').append(byId('draft-backup-status'));
    byId('document-details-content').append(byId('linked-file-card'),byId('original-save-receipt'),byId('test-copy-panel'));
    confirmation.append(byId('test-copy-confirmation'));
    for (const id of ['composition-status', 'composition-warning', 'composition-copy-panel', 'input-pressure-panel', 'recovery-panel']) byId('input-alerts').append(byId(id));
    reading?.configure(); sourceView?.configure(); sync();
  } };
}
