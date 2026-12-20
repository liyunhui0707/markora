import {blockRange,renderBlockPreview,followPreviewJump} from './document-block-workspace.mjs';
import {dismissPassivePanels} from './document-window-panels.mjs';
import {applyBoundarySpace} from './document-boundary-space-input.mjs';
import {createImagePaste} from './document-image-paste.mjs';
import {dropImage} from './document-image-drop.mjs';
import {createFileComparisonView} from './document-file-comparison-view.mjs';
import {createPresentationScheduler} from './document-presentation-scheduler.mjs';
import {createActionIntent,canNavigatePaused} from './document-action-intent.mjs';
import {filePresentation,fileWindowTitle} from './document-file-presentation.mjs';
import {createLinkedFileView} from './document-linked-file-view.mjs';
import {createAccessibilityView} from './document-accessibility-view.mjs';
import { createNativeOpenView } from './document-native-open-view.mjs';
import { createInputPressureView } from './document-input-pressure-view.mjs';
import {createImagePreviews} from './document-image-preview.mjs';
import {createImageView} from './document-image-view.mjs';
import {createTableView} from './document-table-view.mjs';
import { createNameView } from './document-name-view.mjs';
import { createCloseView } from './document-close-view.mjs';
import { createFindPlugin, createFindView } from './document-find-view.mjs';
import { createSourceEditor } from './document-source-editor.mjs';
import { createSourceView } from './document-source-view.mjs';
import { createReadingView } from './document-reading-view.mjs';
import { createFormatView } from './document-format-view.mjs';
import { Editor, Extension, getSchema } from '@tiptap/core';
import { documentEditorExtensions } from './document-editor-extensions.mjs';
import { Plugin, TextSelection, NodeSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { projectSource } from './document-source-map.mjs';
import { createCopyActionsView } from './document-copy-actions-view.mjs';
import { createOriginalSaveView } from './document-original-save-view.mjs';
import { createTestCopyView } from './document-test-copy-view.mjs';
import { createEditController } from './document-edit-controller.mjs';
import { pastePlainText } from './document-plain-paste.mjs';
import { insertPlainTextAtCaret, replaceParagraphRangeInput } from './document-paragraph-input.mjs';
import { createWritingShell } from './document-writing-shell.mjs';
import { createRecentView } from './document-recent-view.mjs';
import { createDraftView } from './document-draft-view.mjs';
import { syncNativeBackspaceSelection, syncNativeListSelection } from './document-native-selection.mjs';

import { applyBlockShortcut, applyInlineTyping, applyStructuredKey, applyTaskToggle } from './document-block-input.mjs';
import { createLinkView } from './document-link-view.mjs';
import { createLocalLinkFeedback } from './document-local-link-view.mjs';

const api = window.documentDemo, byId = id => document.getElementById(id);
let controller = null, editor = null, resetting = false, loading = false, selected = null, closingWindow=false;
let automaticFiles = false;
let switching = false, switchEpoch = 0, pendingSession = null, failedSession = null, navigationError = '';
const drafts = new Map(), lifecycles = new Map();
// PM cannot focus a temporarily non-editable view. Commit the handoff only
// after the file action has released its fence and rendered the new session.
let writerFocus = null;
function focusOpenedWriter(trigger) {
  if (!controller || !editor || !readOnlyWindow || readOnlyDocument() || activeInvalid()) return;
  if (fileIntent.waiting()) { writerFocus = {controller,trigger}; return; }
  if (loading || switching || closingWindow || !editor.isEditable || editor.view.composing
      || controller.state().composing || document.querySelector('dialog[open]')) return;
  if (document.activeElement === trigger || document.activeElement === document.body) editor.view.focus();
}
function renderFileIntent() {
  if (controller) render(controller.state());
  if (fileIntent.waiting() || !writerFocus) return;
  const request = writerFocus;
  writerFocus = null;
  if (request.controller === controller) focusOpenedWriter(request.trigger);
}
const fileIntent=createActionIntent({context:()=>({controller,state:controller?.state(),loading,invalid:activeInvalid(),nativeComposing:editor?.view.composing}),changed:renderFileIntent,report:message=>{byId('workflow-status').textContent=message;}});
const formatView = createFormatView({byId,context:()=>({controller,editor,state:controller?.state(),loading,invalid:activeInvalid()}),report:viewerStatus});
const tableView=createTableView({byId,context:()=>({controller,editor,state:controller?.state(),loading,invalid:activeInvalid()}),report:viewerStatus});
const imagePreviews=createImagePreviews({api,context:()=>({state:controller?.state(),loading})});
const imagePaste=createImagePaste({api,context:()=>({controller,editor,state:controller?.state(),selected,loading,invalid:activeInvalid()}),busy:value=>{loading=value;if(controller)render(controller.state());},report:viewerStatus});
const imageView=createImageView({api,byId,context:()=>({controller,editor,state:controller?.state(),loading,invalid:activeInvalid()}),report:viewerStatus});
const linkView = createLinkView({byId,context:()=>({controller,editor,state:controller?.state(),loading,invalid:activeInvalid()}),report:viewerStatus});
const linkFeedback = createLocalLinkFeedback(byId('local-link-status'), payload => api.visitLocalLink(payload));
const readingView = createReadingView({ byId, context: () => ({ editor, state: controller?.state(), loading, invalid: activeInvalid() }) });
const sourceView = createSourceView({ byId, renderPreview:(box,fragment,context)=>renderBlockPreview(box,fragment,editor.schema,context), createEditor:createSourceEditor, saveFile:()=>fileIntent.run('保存',saveFile),run:(label,action)=>fileIntent.run(label,action), context: () => ({ controller, editor, state: controller?.state(), loading, invalid: activeInvalid(),
  sourceSelection:()=>{const at=editor.state.selection.from,span=projectSource(controller.state().source).spans.find(s=>at>=s.from&&at<=s.to);return span?span.sourceFrom+at-span.from:0;},
  restoreSelection:at=>{const source=controller.state().source,span=projectSource(source).spans.find(s=>at>=s.sourceFrom&&at<=s.sourceTo);if(span)resetSource(source,{from:span.from+at-span.sourceFrom,to:span.from+at-span.sourceFrom});}
}) });
function openCurrentBlock(position=editor?.state.selection.from){
  if(!editor||!controller||position==null)return false;
  const index=editor.state.doc.resolve(position).index(0);
  return sourceView.openRegion(blockRange(controller.state().source,index));
}
byId('edit-block-source').onclick=()=>{
  byId('file-actions').open=false;
  if(!openCurrentBlock())viewerStatus('此处无法单独打开，可使用文档源码。',true,true);
};
const accessibility = createAccessibilityView({byId,context:()=>({editor,state:controller?.state(),loading})});
const writingShell = createWritingShell({ byId, reading: readingView, sourceView, context: () => ({ state: controller?.state(), loading, selected, pendingSession, unavailable: id => lifecycles.has(id),run:(label,action)=>fileIntent.run(label,action,{navigation:true}) }), refreshDrafts: () => draftView.refresh() });
const findView = createFindView({ byId, context: () => ({ controller, editor, state: controller?.state(), loading, invalid: activeInvalid() }) });
let typingTimer = null;
const draftView = createDraftView({ api, byId, restore: id => openDocument(true, false, id), context: () => ({ typing: typingTimer !== null, hasSession:id=>[...byId('documents').options].some(o=>o.value===id), state: controller?.state(), loading, invalid: activeInvalid() }) });
const recentView = createRecentView({ api, byId, context: () => ({ state: controller?.state(), loading, invalid: activeInvalid() }), open: id => openDocument(false, false, null, null, id) });
const nameView = createNameView({ api, byId,
  context: () => ({ controller, editor, state: controller?.state(), loading, invalid: activeInvalid(), nativeComposing: editor?.view.composing }),
  busy: value => { loading = value; }, rerender: () => { if (controller) render(controller.state()); },
  changed: (id, label) => {
    const option = [...byId('documents').options].find(o => o.value === id); if (option) option.textContent = label;
    void draftView.refresh(); void recentView.refresh();
  }
});
const nativeOpenView = createNativeOpenView({ api, byId,
  canOpen: () => {
    const s = controller?.state();
    return readOnlyWindow && !loading && !switching && !activeInvalid() && !editor?.view.composing
      && !document.querySelector('dialog[open]') && !s?.pending && !s?.composing && !s?.compositionInvalid
      && !s?.locked && !s?.historyPending && !s?.recoveryRecords.length;
  },
  open: id => openDocument(false, false, null, null, null, id),
});
let readOnlyWindow = false;
const readOnlyDocument = () => controller?.state().confirmed.readOnly === true
  || (readOnlyWindow && controller?.state().confirmed.temporary !== true);
let compositionView = null, copyPanelOpen = false, copyMessage = '', copyEpoch = 0;
function renderCompositionCopies(s) {
  byId('composition-warning').hidden = !(s.compositionInvalid || ['unsafe-composition', 'composition-invalid'].includes(s.code));
  byId('composition-copy-panel').hidden = !copyPanelOpen;
  if (!copyPanelOpen) return;
  byId('composition-markdown').textContent = compositionView?.source ?? '';
  byId('composition-dom').textContent = compositionView?.visibleText ?? '';
  byId('composition-dom-note').textContent = compositionView?.visibleText == null
    ? 'DOM text was unavailable. Native IME preedit may not have been captured.'
    : 'Partial DOM plain text only; it may be incomplete and is not lossless Markdown.';
  byId('copy-composition-markdown').disabled = !compositionView;
  byId('copy-composition-dom').disabled = compositionView?.visibleText == null;
  byId('composition-copy-status').textContent = copyMessage;
}
function viewCompositionCopies() {
  if (!controller) return;
  let visibleText = null;
  try { visibleText = editor.view.dom.textContent; } catch { /* Preserve Markdown even if DOM cannot be read. */ }
  const result = controller.retainCompositionCopy(visibleText);
  ++copyEpoch; copyPanelOpen = true;
  if (result.ok) { compositionView = result.record; copyMessage = `Copy record ${result.record.id} retained in memory only.`; }
  else {
    copyMessage = result.code === 'recovery-capacity'
      ? 'Recovery capacity reached. Cannot retain new input. No earlier record was removed; any displayed copy is an earlier record.'
      : `Cannot retain a new copy: ${result.code}. No earlier record was removed.`;
  }
  renderCompositionCopies(controller.state());
}
async function copyComposition(kind) {
  if (!compositionView) return;
  const text = kind === 'Markdown' ? compositionView.source : compositionView.visibleText;
  if (text == null) return;
  const epoch = ++copyEpoch, active = controller, record = compositionView;
  try {
    await navigator.clipboard.writeText(text);
    if (epoch !== copyEpoch || active !== controller || record !== compositionView || !copyPanelOpen) return;
    copyMessage = `Copied ${kind === 'Markdown' ? 'local Markdown' : 'partial DOM text'}.`;
  } catch {
    if (epoch !== copyEpoch || active !== controller || record !== compositionView || !copyPanelOpen) return;
    copyMessage = 'Copy failed. Select the unchanged text below and copy it manually; no input was discarded.';
  }
  renderCompositionCopies(controller.state());
}
const activeInvalid = () => lifecycles.has(selected);
const inputPressure = createInputPressureView({ byId, context: () => ({ controller, state: controller?.state(), invalid: activeInvalid(), loading }), focus: () => editor?.view.focus() });
const copyActionsView = createCopyActionsView({ api, byId,
  context: () => ({ controller, selected, loading, invalid: activeInvalid() }),
  open: request => openDocument(false, false, null, request),
  busy: value => { loading = value; }, rerender: () => { if (controller) render(controller.state()); },
});
const testCopyView = createTestCopyView({ api, byId,
  context: () => ({ controller, selected, loading, closing: lifecycleCode(selected) === 'close-pending', coordinate:true, invalid: activeInvalid() }),
  busy: value => { loading = value; }, rerender: () => { if (controller) render(controller.state()); },
  focus: () => { if (editor?.isEditable) editor.view.focus(); },
});
const linkedFileView=createLinkedFileView({api,byId,context:()=>({controller,selected,loading,invalid:activeInvalid()}),
  busy:value=>{loading=value;},rerender:()=>{if(controller)render(controller.state());},
  open:request=>openDocument(false,false,null,null,null,null,request)});
const comparisonView=createFileComparisonView({api,byId,context:()=>({controller,selected,loading,invalid:activeInvalid()}),
  busy:value=>{loading=value;},rerender:()=>{if(controller)render(controller.state());},
  open:request=>openDocument(false,false,null,null,null,null,null,request),focus:()=>{if(editor?.isEditable)editor.view.focus();}});
const originalSaveView = createOriginalSaveView({api,byId,adoptReload:adoptDiskVersion,
  context:()=>({controller,selected,loading,coordinate:true,invalid:activeInvalid()}),busy:value=>{loading=value;},
  rerender:()=>{if(controller)render(controller.state());},focus:()=>{if(editor?.isEditable)editor.view.focus();}});
const closeView = createCloseView({ api, byId,run:(label,action)=>fileIntent.run(label,action),
  context: () => ({ controller, selected, loading, invalid: activeInvalid(), nativeComposing: editor?.view.composing }),
  busy: value => { loading = value; }, report: viewerStatus, closed: finishDocumentClose,
  rerender: () => { if (controller) render(controller.state()); else { writingShell.sync(); recentView.sync(); closeView.sync(); nativeOpenView.sync(); show(); } },
});
const lifecycleCode = id => lifecycles.get(id) === 'invalidated' ? 'unknown-session' : lifecycles.get(id);
function show(code) {
  const s = controller?.state(), current = s?.confirmed;
  byId('status').textContent = JSON.stringify({ code: code || navigationError || (switching ? 'switch-pending' : s?.code),
    editingCode: s?.code, navigationError: navigationError || null,
    lifecycle: lifecycles.get(selected) || 'open', historyPending: s?.historyPending, loading, switching,
    activeSessionId: selected, pendingSessionId: pendingSession, revision: current?.revision, dirty: current?.dirty,
    saveState: current?.saveState, pending: s?.pending, composing: s?.composing, locked: activeInvalid() || s?.locked,
    canUndo: current?.canUndo, canRedo: current?.canRedo });
}
function render(s) {
  linkFeedback.sync(loading || switching || activeInvalid() || s.locked || s.pending ? null : s.confirmed);
  if (typingTimer !== null && !routineInput(s)) endTyping();
  presentation.clear();
  if(!s.composing&&!editor?.view.composing&&byId('workflow-status').textContent.startsWith('请先完成当前选词'))byId('workflow-status').textContent='';
  drafts.set(selected, s.recoveryRecords);
  const records = s.recoveryRecords.filter(r => r.reason !== 'edit-queue-full');
  byId('documents').value = selected;
  if(byId('source').textContent!==s.confirmed.source)byId('source').textContent=s.confirmed.source;
  byId('recovery').textContent = records.map(r => `Record ${r.id}: ${r.reason}; base revision ${r.baseRevision}; ${r.mainMatchesDraft ? 'snapshot matches' : 'not reapplied'}\n${r.source}${'visibleText' in r ? `\nPartial DOM text (possibly incomplete):\n${r.visibleText ?? '[unavailable]'}` : ''}`).join('\n\n----\n\n');
  byId('recovery-panel').hidden = records.length === 0;
  byId('recovery-status').textContent = `${records.length} retained record(s). Confirmed Markdown is shown separately above.`;
  const recoveryId = byId('recovery-record').value;
  byId('recovery-record').replaceChildren(...records.map(r => {
    const o = document.createElement('option'); o.value = String(r.id); o.textContent = `Record ${r.id}: ${r.reason}`; return o;
  }));
  if (records.some(r => String(r.id) === recoveryId)) byId('recovery-record').value = recoveryId;
  const busy = loading || s.pending > 0 || s.composing || s.historyPending;
  for (const id of ['documents', 'reload', 'check', 'save']) byId(id).disabled = busy;
  byId('documents').disabled=loading||s.historyPending||(s.locked&&!canNavigatePaused(s))||activeInvalid()||s.compositionInvalid;
  for (const id of ['reload', 'check', 'save']) byId(id).disabled ||= activeInvalid();
  byId('undo').disabled = busy || activeInvalid() || s.locked || !s.confirmed.canUndo;
  byId('redo').disabled = busy || activeInvalid() || s.locked || !s.confirmed.canRedo;
  byId('discard-recovery').disabled = busy || records.length === 0;
  const editable = !readOnlyDocument() && !activeInvalid() && !s.locked && !s.historyPending && !loading && !fileIntent.waiting();
  if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
  for(const button of editor?.view.dom.querySelectorAll('.document-task-toggle')||[]) {
    button.disabled=!editable||s.composing||s.compositionInvalid||s.recoveryRecords.length>0;
    button.setAttribute('aria-disabled',String(button.disabled));
  }
  if (readOnlyWindow) {
    for (const id of ['open-file', 'empty-open', 'new-temporary']) byId(id).disabled = loading||s.historyPending||(s.locked&&!canNavigatePaused(s))||activeInvalid()||s.compositionInvalid;
    const current = s.confirmed, temporary = current.temporary === true;
    byId('edit-copy').hidden = current.readOnly !== true || current.editCopyEnabled !== true;
    byId('edit-copy').disabled = busy || activeInvalid() || s.locked || s.recoveryRecords.length > 0;
    byId('local-save-copy').hidden = !automaticFiles || byId('edit-copy').hidden;
    byId('local-save-copy').disabled = byId('edit-copy').disabled;
    const option=[...byId('documents').options].find(item=>item.value===current.sessionId);
    if(option && option.textContent!==current.label)option.textContent=current.label;
    for(const id of ['document-name','document-full-name']){
      const label=byId(id);
      if(label.textContent!==current.label)label.textContent=current.label;
    }
    const location=temporary ? (current.originalSave?.available ? '保存目标：'+current.originalSave.filePath : '独立编辑副本 · 尚未关联文件') : current.location;
    if(byId('document-location').textContent!==location)byId('document-location').textContent=location;
    const title=byId('document-info').querySelector('summary');
    if(title.title!==current.label){title.title=current.label;title.setAttribute('aria-label',current.label+'，文件信息');}
    updateFileBadge(s);
    byId('readonly-badge').title = temporary ? '本地备份与另存文件是不同状态，请查看旁边的备份提示。' : '原文只读；编辑副本可通过保存按钮写回支持的本地文件。';
    byId('temporary-notice').hidden = !temporary;
    byId('documents').hidden = true;
    document.title = fileWindowTitle(current);
    if (navigationError === 'close-pending' || (s.inputPaused && !navigationError && !activeInvalid())) viewerStatus('');
    else if (navigationError || activeInvalid() || s.locked) viewerStatus('Editing unavailable: ' + (navigationError || lifecycleCode(selected) || s.code) + '. Retained input copies remain in this window.', true);
    else if (['unsafe-source-range','unsafe-format-range'].includes(s.code)) viewerStatus('此处暂不支持可视化修改。内容已保留，可在源码中编辑。', true, true);
    else if (s.code === 'memory-edited') viewerStatus(current.automaticSave ? '正文修改会自动保存。' : current.originalSave?.available ? '修改保留在草稿中，点击保存后写回文件。' : '修改保留在当前草稿中，原文件未改写。');
  }
  byId('composition-status').hidden = !s.composing || readOnlyWindow;
  inputPressure.sync(); draftView.render(s); testCopyView.render(s); originalSaveView.render(s); linkedFileView.render();comparisonView.render(); copyActionsView.render(); renderCompositionCopies(s); writingShell.sync(); recentView.sync(); nameView.sync(); formatView.sync();tableView.sync(); linkView.sync();imageView.sync(); imagePreviews.sync(); findView.sync(); closeView.sync(); nativeOpenView.sync(); accessibility.sync(); show();
}
function endTyping() {
  if (typingTimer === null) return;
  clearTimeout(typingTimer);
  typingTimer = null;
  document.body.removeAttribute('data-typing');
  for (const button of document.querySelectorAll('[data-typing-enabled]')) button.removeAttribute('data-typing-enabled');
}
function routineInput(s) {
  return !loading && !activeInvalid() && !s.locked && !s.inputPaused && !s.historyPending
    && !s.composing && !s.compositionInvalid && !s.recoveryRecords.length
    && !s.confirmed.originalSave?.stopped && !s.confirmed.autoSaveError
    && ['edit-queued', 'memory-edited'].includes(s.code);
}
function updateFileBadge(s) {
  const badge = byId('readonly-badge');
  const label = typingTimer !== null && routineInput(s) ? '正在编辑' : filePresentation(s.confirmed,s).label;
  if (badge.textContent !== label) badge.textContent = label;
}
const presentation = createPresentationScheduler({render,fast:s=>{
  linkFeedback.sync(null); // Pending edits can precede the full render by one frame.
  updateFileBadge(s);
  const summary = byId('backup-summary');
  if (typingTimer !== null && summary.dataset.tone !== 'error') summary.hidden = true;
  show();
}});
function presentEdit(s) {
  if (!routineInput(s)) endTyping();
  else if (s.pending) {
    if (typingTimer === null) {
      for (const button of document.querySelectorAll(':is(#document-header, #writing-toolbar) button:enabled')) {
        button.setAttribute('data-typing-enabled', '');
      }
      document.body.setAttribute('data-typing','');
    }
    clearTimeout(typingTimer);
    // A short acknowledgement is visually quiet. A stalled edit must still
    // show its real pending state once incoming keystrokes stop.
    typingTimer = setTimeout(()=>{
      endTyping();
      if (controller) {
        const latest = controller.state();
        updateFileBadge(latest);
        draftView.render(latest);
      }
    }, 1000);
  }
  presentation.update(s);
}
function resetSource(source, selection) {
  if (!editor) return;
  const old = selection || { from: editor.state.selection.from, to: editor.state.selection.to };
  resetting = true;
  try {
    editor.commands.setContent(projectSource(source).doc, { emitUpdate: false, errorOnInvalidContent: true });
    const doc = editor.state.doc, clamp = n => Math.max(1, Math.min(n, doc.content.size - 1));
    const from = clamp(old.from), to = clamp(old.to);
    const imageAt=Number.isInteger(old.from)&&old.from>=0&&old.from<doc.content.size&&doc.nodeAt(old.from)?.type.name==='documentImage'&&old.to===old.from+1;
    const next = imageAt ? NodeSelection.create(doc,old.from) : doc.resolve(from).parent.inlineContent && doc.resolve(to).parent.inlineContent
      ? TextSelection.create(doc, from, to) : TextSelection.near(doc.resolve(from));
    editor.view.dispatch(editor.state.tr.setSelection(next));
  } finally { resetting = false; }
}
async function pasteDocument(text, caret) {
  const active = controller;
  const applied = await active.applySource(text).catch(() => false);
  if (active !== controller || activeInvalid()) return;
  if (!applied) {
    viewerStatus('长文粘贴未确认。请先检查当前草稿，再决定是否重新粘贴。', true);
    return;
  }
  const view = editor.view;
  view.dispatch(view.state.tr.setSelection(caret === undefined ? TextSelection.atEnd(view.state.doc) : TextSelection.near(view.state.doc.resolve(caret), -1)).scrollIntoView());
  viewerStatus('已粘贴 Markdown，可撤销。');
}
async function history(operation) {
  const active = controller;
  if (!active || readOnlyDocument() || activeInvalid() || loading) return;
  await active.history(operation);
  if (controller === active && !activeInvalid() && !active.state().locked) editor.view.focus();
}
function protectOpaqueBlocks(state) {
  const decorations = [];
  // projectSource represents unsupported syntax verbatim as codeBlock nodes.
  // Do not let native IME start editing them only to lose its end event when
  // the source-range gate rejects/redraws that mutation. The gate remains final.
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock' && node.attrs.sourceEditable && [null, 'text'].includes(node.attrs.language)
        && node.textContent.startsWith('/') && node.textContent.split('\n').every(line => /^\/[^/\s]/.test(line))) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'document-path-list' }));
    }
    if (node.type.name === 'codeBlock' && !node.attrs.sourceEditable) decorations.push(Decoration.node(pos, pos + node.nodeSize,
      { contenteditable: 'false', 'aria-readonly': 'true', title: '此 Markdown 块暂不支持编辑，原文已保留。' }));
  });
  return DecorationSet.create(state.doc, decorations);
}
function visitDocumentLink(view, event, keyboard = false) {
  const link = event.target.closest?.('.document-source-link[data-local-link]');
  if (!event.isTrusted || !link || (!keyboard && (event.button !== 0 || (!readOnlyDocument() && !event.metaKey)))
      || event.shiftKey || event.altKey || event.ctrlKey) return false;
  if (!keyboard && !event.metaKey && !view.dom.ownerDocument.getSelection()?.isCollapsed) return false;
  event.preventDefault();
  const state = controller?.state();
  if (!state || loading || switching || activeInvalid() || view.composing || state.pending || state.composing
      || state.locked || state.historyPending || state.compositionInvalid || state.source !== state.confirmed.source) return true;
  const {sessionId, revision} = state.confirmed;
  const position = view.posAtDOM(link, 0);
  void linkFeedback.request({sessionId, expectedRevision:revision, position});
  return true;
}
function finishCompositionForPointer(view, event) {
  const s = controller?.state();
  if (event.button !== 0 || !s?.composing || loading || activeInvalid() || readOnlyDocument()) return false;
  if (s.compositionInvalid && !controller.retainCompositionCopy(view.dom.textContent).ok) {
    event.preventDefault(); viewerStatus('Cannot protect more input copies. Composition remains blocked; no earlier record was removed.', true);
    return true;
  }
  // PM's mousedown clears its own composing flag without necessarily ending the
  // browser IME. Ask the browser to finish before PM moves the selection. Only
  // the actual compositionend path may commit/clear controller or preload state.
  view.dom.blur();
  return false; // Keep the normal pointer selection/focus behavior.
}
const readingPositions = new Map();
function install(snapshot, selection) {
  linkFeedback.clear();
  endTyping();
  presentation.clear();
  if (lifecycles.has(snapshot.sessionId)) throw Error('Blocked session');
  projectSource(snapshot.source); // Validate before changing the active identity.
  if (readOnlyWindow && editor && selected && selected !== snapshot.sessionId) {
    const {from, to} = editor.state.selection;
    readingPositions.set(selected, {revision:controller.state().confirmed.revision, from, to, top:byId('document-scroll').scrollTop});
  }
  const position = readingPositions.get(snapshot.sessionId);
  const resume = !selection && position?.revision === snapshot.revision ? position : null;
  selection ??= resume || {from:1, to:1};
  controller?.dispose(); selected = snapshot.sessionId;
  compositionView = null; copyPanelOpen = false; copyMessage = ''; ++copyEpoch;
  controller = createEditController(snapshot, {
    send: (operation, data) => operation==='source-edit'?api.sourceEdit(data):api[operation](data), onChange: presentEdit, onReset: resetSource,
    recoveryRecords: drafts.get(selected) || [],
  });
  if (!editor) {
    const gate = Extension.create({ name: 'verifiedSourceRange', addProseMirrorPlugins() {
      return [createFindPlugin(), new Plugin({ props: { decorations: protectOpaqueBlocks }, filterTransaction(tr) {
        if (!resetting && tr.docChanged && (activeInvalid() || loading || readOnlyDocument())) { show(readOnlyDocument() ? 'read-only-document' : activeInvalid() ? 'session-invalidated' : 'document-loading'); return false; }
        return resetting || !tr.docChanged || controller.prepare(tr);
      } })];
    }, addKeyboardShortcuts() {
      return { 'Mod-z': () => { void history('undo'); return true; },
        'Mod-Shift-z': () => { void history('redo'); return true; } };
    } });
    editor = new Editor({ element: byId('editor'), content: projectSource(snapshot.source).doc, enableInputRules: false, enablePasteRules: false,
      extensions: [...documentEditorExtensions((view,position)=>applyTaskToggle(view,position,{controller,loading,invalid:activeInvalid()}),imagePreviews.nodeView), gate],
      editorProps: { attributes: { tabindex: '0' },
        handleDoubleClickOn:(_view,_pos,node,nodePos,event)=>['documentPreview','inlineDocumentPreview'].includes(node.type.name)&&!event.target.closest('button')&&openCurrentBlock(nodePos),
        handleDOMEvents: {
        click: (view,event)=>{
          if (visitDocumentLink(view, event)) return true;
          const button=event.target.closest?.('[data-preview-jump]');
          if(!button)return false;
          event.preventDefault();followPreviewJump(button,view.dom,viewerStatus);return true;
        },
        keydown: (view, event) => {
          if (event.key === 'Enter' && !event.repeat && !event.isComposing && visitDocumentLink(view, event, true)) return true;
          const jump=event.target.closest?.('button[data-preview-jump]');
          if(jump&&['Enter',' '].includes(event.key)&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey
              &&!event.isComposing&&!view.composing&&!controller?.state().composing){
            event.preventDefault();
            if(!event.repeat)jump.click();
            return true;
          }
          if(event.key==='Enter'&&event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&openCurrentBlock()){
            event.preventDefault();return true;
          }
          syncNativeListSelection(view,event,{state:controller?.state(),blocked:activeInvalid()||loading||readOnlyDocument()});
          if (imageView.key(view,event)) return true;
          if (tableView.key(view,event)) return true;
          if (applyStructuredKey(view,event,{controller,loading,invalid:activeInvalid(),report:viewerStatus})) return true;
          if (applyBlockShortcut(view,event,{controller,loading,invalid:activeInvalid()})) return true;
          syncNativeBackspaceSelection(view, event, { state: controller?.state(), blocked: activeInvalid() || loading || readOnlyDocument() });
          if (replaceParagraphRangeInput(view, event, { state: controller?.state(),
            blocked: activeInvalid() || loading || readOnlyDocument(), report: viewerStatus })) return true;
          if (linkView.key(view,event)) return true;
          if (formatView.key(view, event)) return true;
          return false; // Existing Tiptap Backspace command and source gate perform the edit.
        },
        mousedown: (view,event)=>{
          if(finishCompositionForPointer(view,event))return true;
          // ProseMirror uses Cmd-mousedown for node selection. Keep the link and
          // its position stable through mouseup when the gesture requests a preview.
          if (event.button === 0 && event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey
              && event.target.closest?.('.document-source-link[data-local-link]') && !view.composing) {
            event.preventDefault(); return true;
          }
          // Selecting the enclosing PM atom on mouseup can replace the button
          // between mousedown and click. Navigation owns this pointer gesture.
          if(event.button===0&&event.target.closest?.('button[data-preview-jump]')&&!view.composing&&!controller?.state().composing){
            event.preventDefault();return true;
          }
          return false;
        },
        paste: (view, event) => imagePaste.paste(event)||pastePlainText(view, event, { state: controller?.state(), pasteDocument,
          blocked: activeInvalid() || loading || readOnlyDocument(), report: viewerStatus }),
        drop: (view, event) => dropImage(view,event,{paste:imagePaste,state:controller?.state(),blocked:activeInvalid()||loading||readOnlyDocument(),report:viewerStatus}),
        compositionstart: () => { if (activeInvalid()) return true; controller.beginComposition(); return false; },
        compositionend: () => {
          const active = controller;
          // Run after ProseMirror's end handler and its queued DOM mutation flush.
          queueMicrotask(() => queueMicrotask(() => { if (controller === active) active.endComposition(); }));
          return false;
        },
        beforeinput: (_view, event) => {
          // Chromium may report insertParagraph/isComposing=false while IME is still active.
          // Suppress that structural default, not the key/candidate or composition lifecycle.
          if (event.inputType === 'insertParagraph' && (event.isComposing || _view.composing || controller?.state().composing)) {
            event.preventDefault(); return true;
          }
          const inputContext = {state:controller?.state(),blocked:activeInvalid()||loading||readOnlyDocument(),report:viewerStatus};
          if (applyInlineTyping(_view,event,inputContext) || applyBoundarySpace(_view,event,inputContext) || insertPlainTextAtCaret(_view,event,inputContext)
              || replaceParagraphRangeInput(_view,event,inputContext)) return true;
          if (!['historyUndo', 'historyRedo'].includes(event.inputType)) return false;
          event.preventDefault(); void history(event.inputType === 'historyUndo' ? 'undo' : 'redo'); return true;
        },
      } }, // Before ProseMirror's default clipboard/HTML parsing, not handlePaste.
      onTransaction: () => queueMicrotask(() => findView.sync()),
      onSelectionUpdate: () => {formatView.sync();tableView.sync();linkView.sync();imageView.sync();},
      onUpdate: ({ transaction }) => { if (!resetting) controller.accept(transaction); } });
  } else resetSource(snapshot.source, selection);
  render(controller.state());
  if (resume) byId('document-scroll').scrollTop = resume.top;
}
async function load() {
  const id = byId('documents').value, s = controller?.state(), trigger = document.activeElement;
  if ((loading && !switching) || s?.pending || s?.composing || s?.historyPending) {
    byId('documents').value = selected || ''; writingShell.sync(); recentView.sync(); show('document-busy'); return;
  }
  const epoch = ++switchEpoch;
  loading = true; switching = true; pendingSession = id; failedSession = null; navigationError = '';
  if (controller) render(controller.state());
  try {
    const r = await api.snapshot({ sessionId: id });
    if (epoch !== switchEpoch) return;
    if (!lifecycles.has(id) && r.ok && r.snapshot?.sessionId === id) { install(r.snapshot); if (readOnlyWindow) { writingShell.closePanels(); viewerStatus('已切换文档。'); } }
    else { failedSession = id; navigationError = 'switch-failed:' + (lifecycleCode(id) || r.code || 'invalid-snapshot'); }
  } catch { if (epoch === switchEpoch) navigationError = 'switch-failed:ipc-failed'; }
  finally {
    if (epoch === switchEpoch) {
      loading = false; switching = false; pendingSession = null;
      byId('documents').value = selected || '';
      if (controller) render(controller.state()); else { writingShell.sync(); recentView.sync(); show(); }
      if (id === selected && !navigationError) focusOpenedWriter(trigger);
    }
  }
}
byId('connect').onclick = async () => {
  const r = await api.list(); if (!r.ok) { show(r.code); return; }
  byId('documents').replaceChildren(...r.sessions.map(s => { const o = document.createElement('option'); o.value = s.sessionId; o.textContent = s.label; return o; }));
  byId('connect').disabled = true; await load();
};
byId('documents').onchange = load; byId('reload').onclick = () => { if (!activeInvalid() && !loading) return controller?.reload(); };
byId('undo').onclick = () => history('undo'); byId('redo').onclick = () => history('redo');
byId('discard-recovery').onclick = () => controller?.discardRecovery(Number(byId('recovery-record').value));
// Capture before pointer focus changes can end/flush the native composition.
byId('view-composition-copy').onpointerdown = event => {
  if (event.button === 0) { event.preventDefault(); viewCompositionCopies(); }
};
byId('view-composition-copy').onclick = event => { if (event.detail === 0) viewCompositionCopies(); };
byId('cancel-composition-copy').onclick = () => {
  ++copyEpoch; copyPanelOpen = false; renderCompositionCopies(controller.state());
};
byId('copy-composition-markdown').onclick = () => copyComposition('Markdown');
byId('copy-composition-dom').onclick = () => copyComposition('DOM');
for (const operation of ['check', 'save']) byId(operation).onclick = async () => {
  if (!controller || activeInvalid()) return;
  const active = controller, s = active.state();
  if (s.pending || s.composing || s.historyPending || loading) return;
  loading = true; render(s);
  try {
    const r = await api[operation]({ sessionId: selected, ...(operation === 'save' ? { expectedRevision: s.confirmed.revision } : {}) });
    if (active === controller) active.refresh(r);
  } catch { show('ipc-failed'); }
  finally { loading = false; if (active === controller) render(active.state()); }
};
api.onLifecycle(({ sessionId, state }) => {
  // Only a matched, authoritative user-close refusal can release its pending fence.
  if (state === 'open') {
    lifecycles.delete(sessionId);
    if (selected === sessionId) navigationError = '';
    if (controller) render(controller.state());
    return;
  }
  lifecycles.set(sessionId, state);
  if (pendingSession === sessionId) {
    ++switchEpoch; loading = false; switching = false; pendingSession = null;
    failedSession = sessionId;
  }
  if (failedSession === sessionId) navigationError = 'switch-failed:' + lifecycleCode(sessionId);
  else if (selected === sessionId) navigationError = state === 'invalidated' ? 'session-invalidated' : state;
  if (controller) render(controller.state()); else { writingShell.sync(); recentView.sync(); show(); }
});
async function finishDocumentClose(id) {
  linkFeedback.clear();
  endTyping();
  presentation.clear();
  const options = [...byId('documents').options], index = options.findIndex(o => o.value === id);
  const next = options[index + 1] || options[index - 1];
  // Called only after the matched main-owned close receipt. Release presentation
  // caches; preload/main lifecycle fences and persisted recovery records remain.
  const copyId=controller?.state().confirmed.confirmedCopy?.copyId;
  draftView.release(id);testCopyView.release(id);originalSaveView.release(id);linkedFileView.release(id);comparisonView.release(id);copyActionsView.release(copyId);
  options[index]?.remove(); drafts.delete(id); readingPositions.delete(id);
  controller?.dispose(); controller = null; selected = null;
  editor?.destroy(); editor = null; byId('editor').replaceChildren();
  findView.reset(); writingShell.closePanels();
  compositionView = null; copyPanelOpen = false; copyMessage = ''; ++copyEpoch;
  navigationError = ''; failedSession = null; pendingSession = null;
  for (const name of ['document-info', 'edit-copy', 'local-save-copy', 'create-test-copy', 'temporary-notice', 'writing-status',
    'linked-file-card', 'original-save-status', 'save-original', 'copy-summary-compact', 'copy-operation-alert', 'confirmed-copy-actions', 'composition-warning',
    'composition-status', 'composition-copy-panel', 'input-pressure-panel', 'recovery-panel']) byId(name).hidden = true;
  for (const name of ['source', 'recovery', 'viewer-status', 'test-copy-result', 'test-copy-summary', 'test-copy-operation',
    'linked-file-path','linked-file-status','linked-file-checked','original-save-receipt', 'draft-backup-status', 'copy-action-status', 'input-pressure-source', 'save-version-list']) byId(name).textContent = '';
  viewerStatus('');
  document.body.dataset.documentState = 'empty'; document.title = 'Markora'; byId('empty-state').hidden = false;
  for (const name of ['open-file', 'empty-open', 'new-temporary', 'documents']) byId(name).disabled = false;
  loading = false; inputPressure.sync(); nameView.sync(); formatView.sync();tableView.sync(); linkView.sync();imageView.sync(); findView.sync(); copyActionsView.render(); writingShell.sync(); recentView.sync();
  if (next) {
    byId('documents').value = next.value; await load();
    if (controller) { byId('document-info').hidden = false; byId('empty-state').hidden = true; document.body.dataset.documentState = 'open'; }
  } else byId('empty-new').focus();
  void draftView.refresh(); void recentView.refresh();
}
function viewerStatus(message, notice = false, sourceAction = false) {
  const node=byId('viewer-status');
  let text=byId('viewer-status-message');
  // Close/navigation teardown may clear the entire live region.
  if(!text){text=document.createElement('span');text.id='viewer-status-message';node.append(text);}
  if(text.textContent!==message)text.textContent=message;
  let action=byId('viewer-edit-source');
  if(!action){action=document.createElement('button');action.id='viewer-edit-source';action.type='button';action.textContent='源码编辑';node.append(action);}
  action.hidden=!sourceAction;action.onclick=()=>byId('show-source').click();
  byId('viewer-status').toggleAttribute('data-notice', notice);
}
async function openDocument(temporary = false, editingCopy = false, draftId = null, confirmedCopy = null, recentId = null, nativeRequestId = null, linkedRequest = null, comparedRequest = null) {
  const state = controller?.state(), trigger = document.activeElement;
  if (!readOnlyWindow || closingWindow || loading || state?.pending || state?.composing || state?.compositionInvalid || state?.historyPending) return;
  const original = state?.confirmed;
  if (confirmedCopy && (activeInvalid() || state.locked || state.compositionInvalid || state.recoveryRecords.length
      || state.source !== original.source || confirmedCopy.sessionId !== selected
      || confirmedCopy.expectedRevision !== original.revision || confirmedCopy.copyId !== original.confirmedCopy?.copyId)) return;
  if(linkedRequest&&(activeInvalid()||state.locked||state.recoveryRecords.length||state.source!==original.source
      ||linkedRequest.sessionId!==selected||linkedRequest.expectedRevision!==original.revision||!original.linkedFile))return;
  if(comparedRequest&&(activeInvalid()||state.locked||state.recoveryRecords.length||state.source!==original.source||comparedRequest.sessionId!==selected||comparedRequest.expectedRevision!==original.revision))return;
  if (editingCopy && (!original?.readOnly || !original.editCopyEnabled || activeInvalid() || state.locked
      || state.recoveryRecords.length || state.source !== original.source)) return;
  loading = true; const epoch = ++switchEpoch;
  for (const id of ['open-file', 'empty-open', 'new-temporary']) byId(id).disabled = true;
  if (controller) render(controller.state()); else writingShell.sync(); recentView.sync();
  let candidate = null, reused = false;
  try {
    const r = await (comparedRequest ? api.editComparedFile({sessionId:comparedRequest.sessionId,expectedRevision:comparedRequest.expectedRevision,comparisonToken:comparedRequest.comparisonToken}) : linkedRequest ? api.openLinkedFile(linkedRequest) : nativeRequestId ? api.openNativeFile(nativeRequestId) : recentId ? api.openRecent(recentId) : confirmedCopy ? api.openConfirmedCopy(confirmedCopy) : draftId ? api.restoreDraft(draftId) : editingCopy ? api.editCopy({ sessionId: original.sessionId, expectedRevision: original.revision, expectedSha256: original.editCopySha256 }) : temporary === 'file' ? api.newFile() : temporary ? api.newTemporary() : api.openFile());
    if (epoch !== switchEpoch) return;
    if ((confirmedCopy && lifecycles.has(confirmedCopy.sessionId)) || (linkedRequest && lifecycles.has(linkedRequest.sessionId)) || (comparedRequest&&lifecycles.has(comparedRequest.sessionId))) throw Error('Source session invalidated');
    if (!r.ok) {
      if (['create-cancelled', 'open-cancelled'].includes(r.code)) return r;
      const messages = { 'EEXIST':'文件名已存在，请选择其他名称。', 'recent-file-unavailable': '最近文档已变化、被移动或无法验证，请通过「打开…」重新选择。', 'recents-unavailable': '最近列表暂不可用，请通过「打开…」选择文件。', 'confirmed-copy-unavailable': '文件已移动、被修改或无法验证，请通过「打开…」重新选择检查。', 'copy-action-unknown': '打开结果尚未确认，请勿重复操作；当前草稿与文件回执仍保留。', 'draft-already-open': '该草稿已在当前窗口打开。', 'draft-unreadable': '草稿无法验证，原记录已保留。', 'draft-read-failed': '草稿读取失败，原记录已保留。', 'draft-unavailable': '草稿已不可用。', 'file-unavailable': '所选文件已不存在。',
        'read-failed': '无法读取所选文件。', 'unsupported-encoding': '目前仅支持 UTF-8 Markdown。',
        'unsupported-size': '文件超过 2 MiB 上限，无法打开。', 'parse-failed': '无法解析此文档。', 'unsupported-length': '正文超过 524,288 个 UTF-16 单元。',
        'unsupported-path': '请选择一个受支持的 .md 文件。', 'unsupported-file': '请选择普通文件，符号链接暂不支持。',
        'edit-copy-outcome-unknown': '副本创建结果未知，请勿重复创建；原文件仍为只读。',
        'temporary-create-failed': '无法创建独立编辑副本。', 'copy-session-invalidated': '原文会话已不可用。',
        'source-hash-mismatch': '无法验证已打开的内容。', 'stale-revision': '已打开的文档修订发生变化。',
        'file-already-open':'磁盘版本已在可写标签中打开，请切换到该标签。',
        'comparison-stale':'磁盘或当前写作已变化，请重新核对。', 'comparison-outcome-unknown':'核对操作结果尚未确认，请保留当前文档并查看已打开文档。', 'external-change': '文件在读取期间发生变化。', 'session-limit': '当前窗口已达到八份文档上限。' };
      viewerStatus((messages[r.code] || '无法打开所选文件。') + ' 当前文档未改变。', true);
      return r;
    }
    if(comparedRequest&&(r.sessionId!==comparedRequest.sessionId||r.requestRevision!==comparedRequest.expectedRevision||r.comparisonToken!==comparedRequest.comparisonToken||r.snapshot?.source!==comparedRequest.source))throw Error('Comparison mismatch');
    if(linkedRequest&&(r.sessionId!==linkedRequest.sessionId||r.requestRevision!==linkedRequest.expectedRevision))throw Error('Linked request mismatch');
    reused = r.reused === true;
    candidate = r.snapshot;
    if (!candidate || (nativeRequestId && r.requestId !== nativeRequestId) || (recentId && r.recentId !== recentId) || (temporary||r.openedForWriting===true ? candidate.temporary !== true || candidate.readOnly !== false : candidate.readOnly !== true || typeof candidate.location !== 'string')
        || lifecycles.has(candidate.sessionId) || typeof candidate.label !== 'string') throw Error('Invalid read-only snapshot');
    if (editingCopy && (candidate.sessionId === original.sessionId || candidate.source !== original.source || candidate.bom !== original.bom
        || candidate.revision !== 0 || candidate.canUndo || candidate.canRedo || lifecycles.has(original.sessionId))) throw Error('Invalid copy snapshot');
    const projection = projectSource(candidate.source);
    const schema = editor?.schema || getSchema([...documentEditorExtensions()]);
    schema.nodeFromJSON(projection.doc).check(); // Validate before changing active identity/content.
    const previous = controller?.state().confirmed;
    navigationError = '';
    const option = document.createElement('option'); option.value = candidate.sessionId; option.textContent = candidate.label;
    if (![...byId('documents').options].some(o => o.value === candidate.sessionId)) byId('documents').append(option);
    if (!(reused && previous?.sessionId === candidate.sessionId && previous.revision === candidate.revision && previous.source === candidate.source)) install(candidate);
    else controller.refresh(r);
    byId('document-info').hidden = false; writingShell.closePanels();
    byId('empty-state').hidden = true; document.body.dataset.documentState = 'open'; window.scrollTo(0, 0);
    if (!automaticFiles && !comparedRequest && !linkedRequest && !nativeRequestId && !editingCopy && previous?.readOnly && previous.sessionId !== candidate.sessionId) {
      try {
        const closed = await api.close({ sessionId: previous.sessionId, expectedRevision: previous.revision });
        if (closed.ok) {
          readingPositions.delete(previous.sessionId);
          [...byId('documents').options].find(o => o.value === previous.sessionId)?.remove();
        }
      }
      catch { /* Old authority cannot grant write access; main will revoke it on close. */ }
    }
    viewerStatus(comparedRequest?'已单独打开磁盘新版，可直接编辑；原来的修改和撤销历史保留。':candidate.automaticSave?'已关联文件，正文修改会自动保存。':r.openedForWriting===true?'已打开，可直接写作。保存后更新原文件。':linkedRequest?'已单独打开磁盘版，原文与草稿保留。需要编辑此版本，请创建编辑副本。':draftId ? (r.recovered?.warning ? '已恢复较早的可验证草稿，较新记录无法确认且已保留。撤销历史从此处重新开始；当前为独立草稿。' : '已恢复本地草稿为独立副本。撤销历史从此处重新开始；当前为独立草稿。') : editingCopy ? '已创建独立编辑副本，原文件保持只读；磁盘上的后续变化不会自动导入。' : temporary ? '草稿已就绪。另存新文件后才能在 Finder 中找到。' : (automaticFiles ? '当前文件只读。可另存到本机继续写作，或先创建编辑副本。' : '原文只读；点击「编辑副本」开始修改。'));
    if(candidate.automaticSave)queueFileCheck();
    return { ok: true, sessionId:candidate.sessionId };
  } catch {
    if (!reused && candidate && selected !== candidate.sessionId) {
      try { await api.close({ sessionId: candidate.sessionId, expectedRevision: candidate.revision }); } catch { /* main revokes on window close */ }
    }
    viewerStatus('Unable to display the selected file. 当前文档未改变。', true);
    return { ok: false, code: 'display-failed' };
  } finally {
    loading = false; for (const id of ['open-file', 'empty-open', 'new-temporary']) byId(id).disabled = false;
    if (controller) render(controller.state()); else writingShell.sync(); recentView.sync();
    void recentView.refresh();
    if (candidate?.temporary && candidate.sessionId === selected) focusOpenedWriter(trigger);
  }
}
const openReadOnly = () => { dismissPassivePanels(byId);if (!document.querySelector('dialog[open]') && !linkView.isOpen() && !imageView.isOpen() && !nameView.isOpen() && !sourceView.isOpen()) return openDocument(false); };
byId('new-temporary').onclick = () => openDocument(true);
byId('edit-copy').onclick = () => openDocument(true, true);
byId('open-file').onclick = openReadOnly;
byId('empty-open').onclick = openReadOnly;
api.onOpenRequest(openReadOnly);
async function saveFile(){
  if(controller?.state().confirmed.originalSave?.available)return originalSaveView.save();
  return testCopyView.create('save-as');
}
byId('local-save-copy').onclick=async()=>{
  const copy=await openDocument(true,true);
  if(copy?.ok && selected===copy.sessionId) {
    return fileIntent.run('另存',()=>testCopyView.create('save-as'));
  }
};
const saveCurrent=()=>{
  if(sourceView.isOpen())return sourceView.save();
  dismissPassivePanels(byId);
  if(document.querySelector('dialog[open]'))return false;
  return fileIntent.run('保存',saveFile);
};
byId('save-original').onclick=saveCurrent;
byId('create-test-copy').onclick=()=>{byId('file-actions').open=false;return fileIntent.run('另存',()=>testCopyView.create('save-as'));};
byId('export-copy').onclick=()=>{byId('file-actions').open=false;return fileIntent.run('导出',()=>testCopyView.create('export'));};
byId('new-temporary').onclick=()=>fileIntent.run('新建',()=>openDocument(automaticFiles?'file':true),{navigation:true});
byId('open-file').onclick=()=>fileIntent.run('打开文档',openReadOnly,{navigation:true});
byId('empty-open').onclick=byId('open-file').onclick;
byId('file-actions-toggle').onpointerdown=event=>{if(editor?.view.composing||controller?.state().composing)event.preventDefault();};
byId('file-actions-toggle').onclick = event => {
  // Disclosure only. Each command keeps its own edit and file guards.
  if (editor?.view.composing || controller?.state().composing) event.preventDefault();
};
api.onFileAction?.(action=>{
  if(closingWindow)return;
  if(action==='save')return void saveCurrent();
  if(['undo','redo'].includes(action)){
    if(sourceView.isOpen()){byId('source-'+action).click();return;}
    if(document.activeElement?.matches('input,textarea')){document.execCommand(action);return;}
  }
  if(action==='close'&&sourceView.isOpen()){sourceView.close();return;}
  if(action==='close'&&dismissPassivePanels(byId))return;
  if(['new','open','save-as','export'].includes(action))dismissPassivePanels(byId);
  if(document.querySelector('dialog[open]'))return;
  if(action==='recents')byId('show-recents').click();
  if(action==='draft')void fileIntent.run('临时草稿',()=>openDocument(true),{navigation:true});
  if(action==='new')void byId('new-temporary').onclick();
  if(action==='open')void byId('open-file').onclick();
  if(action==='save-as'||action==='export')void fileIntent.run(action==='export'?'导出':'另存',()=>testCopyView.create(action));
  if(action==='close')void byId('close-current-document').onclick();
  if(action==='undo'||action==='redo')void history(action);
});
api.onWindowCloseRequest?.(async()=>{
  if(closingWindow)return;
  closingWindow=true;
  try{
    if(fileIntent.waiting() && !await fileIntent.settled())return;
    if(sourceView.isOpen()){sourceView.close();if(sourceView.isOpen())return;}
    dismissPassivePanels(byId);
    if(document.querySelector('dialog[open]')){viewerStatus('请先完成或取消当前对话框，再关闭窗口。',true);return;}
    while(controller){if(!await fileIntent.run('关闭文档',()=>closeView.close()))return;}
    const result=await api.finishWindowClose();if(!result?.ok)viewerStatus('还有未完成的文档操作，窗口保持打开。',true);
  }finally{closingWindow=false;}
});
api.onSaveRequest(saveCurrent);
window.addEventListener('keydown', event => {
  if(readOnlyWindow&&(event.metaKey||event.ctrlKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='s'&&!sourceView.isOpen()){event.preventDefault();saveCurrent();return;}
  if (readOnlyWindow && (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'o') {
    event.preventDefault(); void fileIntent.run('打开文档',openReadOnly,{navigation:true});
  }
});
// File notifications contain no paths or editor writes. Reconcile synchronously only
// at a settled input boundary so a keystroke cannot race adoption of a disk version.
let checkTimer;
function checkCurrentFile() {
  clearTimeout(checkTimer);
  const s=controller?.state();
  if(!s?.confirmed.automaticSave)return;
  if(loading || switching || closingWindow || activeInvalid() || fileIntent.waiting()
      || s.locked || s.pending || s.historyPending || s.composing || editor?.view.composing
      || s.compositionInvalid || s.recoveryRecords.length || s.source!==s.confirmed.source
      || sourceView.isOpen() || document.querySelector('dialog[open]')){
    return;
  }
  const result=api.reconcileFile({sessionId:selected,expectedRevision:s.confirmed.revision});
  const next=result?.snapshot;
  if(!result.ok || next?.sessionId!==selected)return;
  for(const {id,label} of result.labels||[]){
    const option=[...byId('documents').options].find(o=>o.value===id);
    if(option && option.textContent!==label)option.textContent=label;
  }
  writingShell.sync();
  if(next.revision===s.confirmed.revision && next.source===s.source)controller.refresh(result);
  else if(next.revision===s.confirmed.revision+1 && !next.dirty){
    adoptDiskVersion(next);
  }
}
function adoptDiskVersion(next){
  const scroller=byId('document-scroll'),top=scroller.scrollTop;
  install(next,{from:editor.state.selection.from,to:editor.state.selection.to});
  scroller.scrollTop=top;
}
function queueFileCheck(){clearTimeout(checkTimer);checkTimer=setTimeout(checkCurrentFile,60);}
api.onFileUpdate?.(id=>{queueFileCheck();});
window.addEventListener('focus',queueFileCheck);
api.onReady(data => {
  automaticFiles=data?.automaticFiles===true;
  if(automaticFiles){
    byId('new-temporary').setAttribute('aria-label', '新建 Markdown');
    byId('new-temporary').title = '新建 Markdown（⌘N）';
    setInterval(checkCurrentFile,5000);
  }
  readOnlyWindow = data?.readOnlyWindow === true;
  if (readOnlyWindow) draftView.configure(data);
  if (readOnlyWindow) {
    const recovery = byId('startup-recovery');
    recovery.hidden = data.interruptedDrafts !== true;
    recovery.onclick = () => {
      byId('show-drafts').click();
      if (byId('draft-dialog').open) recovery.hidden = true;
    };
    byId('brand-version').textContent = data.versionLabel;
    document.body.dataset.documentViewer = 'true'; document.body.dataset.documentState = 'empty';
    byId('document-header').hidden = false; byId('empty-state').hidden = false; byId('empty-open').disabled = false;
    byId('writing-actions').hidden = false; byId('new-temporary').disabled = false;
    byId('documents').hidden = true; byId('documents').setAttribute('aria-label', '切换已打开文档');
    writingShell.configure(); findView.configure(); closeView.configure(); recentView.configure(data);
    byId('open-file').disabled = false; document.title = 'Markora';
    nativeOpenView.configure(); accessibility.configure();
  } else byId('connect').disabled = false;
});
