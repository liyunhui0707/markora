import { mapTransactionTextEdit } from './document-source-map.mjs';
import { TextSelection } from '@tiptap/pm/state';

// On long articles a native DOM edit followed by PM's mutation reconciliation
// can keep the renderer busy throughout a burst. When a second edit is already
// waiting behind the in-flight one, submit a proven plain caret directly to PM.
export function insertPlainTextAtCaret(view,event,{state,blocked=false}) {
  if (event.inputType !== 'insertText' || !event.isTrusted || !event.cancelable || event.defaultPrevented
      || typeof event.data !== 'string' || event.data.length !== 1 || !/[A-Za-z0-9 ]/.test(event.data)
      || event.isComposing || event.keyCode === 229 || view.composing || !view.editable || !view.hasFocus()
      || blocked || !state || state.pending < 2 || state.source.length < 8192 || state.confirmed.readOnly || state.locked
      || state.composing || state.compositionInvalid || state.historyPending || state.recoveryRecords.length) return false;
  const selection = view.state.selection;
  if (!(selection instanceof TextSelection) || !selection.empty
      || !['paragraph','heading'].includes(selection.$from.parent.type.name)
      || (view.state.storedMarks ?? selection.$from.marks()).length) return false;
  try {
    const dom = view.dom.ownerDocument.getSelection(), ranges = event.getTargetRanges?.();
    const text = dom?.anchorNode, offset = dom?.anchorOffset;
    if (!dom?.isCollapsed || dom.rangeCount !== 1 || text?.nodeType !== 3 || !view.dom.contains(text)
        || dom.focusNode !== text || dom.focusOffset !== offset || ranges?.length !== 1) return false;
    const [target] = ranges;
    if (target.startContainer !== text || target.endContainer !== text
        || target.startOffset !== offset || target.endOffset !== offset) return false;
    const start = view.posAtDOM(text, 0), leaf = view.state.doc.nodeAt(start);
    if (view.posAtDOM(text, offset) !== selection.from || start + offset !== selection.from
        || view.nodeDOM(start) !== text || !leaf?.isText || leaf.marks.length || leaf.text !== text.data) return false;
  } catch { return false; }
  event.preventDefault();
  view.dispatch(view.state.tr.insertText(event.data).scrollIntoView());
  return true;
}

// Chromium's cross-block DOM replacement can reparse adjacent opaque blocks.
// Capture only a matching native text selection before mutation; dispatch through
// the same controller/source-map gate. No clipboard, IME or Markdown parsing here.
export function replaceParagraphRangeInput(view, event, { state, blocked = false, report = () => {} }) {
  const keyDelete = ['Backspace','Delete'].includes(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if ((!keyDelete && !['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(event.inputType))
      || event.defaultPrevented || !event.cancelable || event.isComposing || view.composing
      || event.keyCode === 229
      || !view.editable || !view.hasFocus() || !state || blocked || state.confirmed.readOnly
      || state.locked || state.historyPending || state.composing || state.compositionInvalid) return false;
  const selection = view.state.selection;
  if (!(selection instanceof TextSelection) || selection.empty) return false;
  const inItem = selection.$from.depth > 1 && selection.$from.node(selection.$from.depth - 1).type.name === 'listItem';
  const crossItems = inItem && selection.$from.depth === selection.$to.depth
    && selection.$from.node(selection.$from.depth-2) === selection.$to.node(selection.$to.depth-2)
    && selection.$from.node(selection.$from.depth-1) !== selection.$to.node(selection.$to.depth-1)
    && selection.$to.parent.type.name === 'paragraph';
  const crossProse=selection.$from.depth===1&&selection.$to.depth===1
    &&['paragraph','heading'].includes(selection.$from.parent.type.name)&&['paragraph','heading'].includes(selection.$to.parent.type.name)
    &&!selection.$from.sameParent(selection.$to);
  const crossQuote=selection.$from.depth>1&&selection.$from.depth===selection.$to.depth
    &&selection.$from.node(selection.$from.depth-1)===selection.$to.node(selection.$to.depth-1)
    &&selection.$from.node(selection.$from.depth-1).type.name==='blockquote'&&!selection.$from.sameParent(selection.$to);
  const crossItemParagraph=inItem&&selection.$from.depth===selection.$to.depth
    &&selection.$from.node(selection.$from.depth-1)===selection.$to.node(selection.$to.depth-1)
    &&selection.$to.parent.type.name==='paragraph'&&!selection.$from.sameParent(selection.$to);
  const insert = event.inputType === 'insertText' ? event.data : '';
  const wholeProse = (insert === '' || insert === ' ') && selection.$from.depth === 1 && selection.$to.depth === 1
    && selection.$from.parent.type.name === 'paragraph' && selection.$to.parent.type.name === 'paragraph'
    && selection.$from.parentOffset === 0 && selection.$to.parentOffset === selection.$to.parent.content.size;
  if (keyDelete && !wholeProse && !crossItems && !crossProse && !crossQuote && !crossItemParagraph) return false;
  if (!wholeProse && selection.$from.sameParent(selection.$to)
      && (!['paragraph','heading'].includes(selection.$from.parent.type.name)
        || (!inItem && !selection.$from.parent.content.content.some(n => n.marks.some(m => ['bold','italic','code','link'].includes(m.type.name)))))) return false;
  if (event.inputType === 'insertText' && (typeof event.data !== 'string' || !event.data)) return false;
  const rejectTarget = () => {
    event.preventDefault();
    report('未应用修改：输入范围与当前选区不一致。请重新选择可编辑文字；当前内容未改变。',true);
    return true;
  };
  let matched = false;
  try {
    const dom = view.dom.ownerDocument.getSelection();
    if (!dom || dom.rangeCount !== 1 || dom.isCollapsed
        || !view.dom.contains(dom.anchorNode) || !view.dom.contains(dom.focusNode)) return false;
    const a = view.posAtDOM(dom.anchorNode, dom.anchorOffset), b = view.posAtDOM(dom.focusNode, dom.focusOffset);
    if (Math.min(a, b) !== selection.from || Math.max(a, b) !== selection.to) return false;
    matched = true;
    // An input method/browser may target something different from the selection.
    const targets = event.getTargetRanges?.() || [];
    if (targets.length > 1 || (targets.length === 1
        && (view.posAtDOM(targets[0].startContainer, targets[0].startOffset) !== selection.from
          || view.posAtDOM(targets[0].endContainer, targets[0].endOffset) !== selection.to))) return rejectTarget();
  } catch { return matched ? rejectTarget() : false; }
  event.preventDefault();
  if (wholeProse) {
    const edit = {from:selection.from,to:selection.to,insert};
    const mapped = mapTransactionTextEdit(state.source,edit);
    if (mapped.ok && mapped.paragraphRange) {
      const {from,to,first,count} = mapped.paragraphRange;
      const nodes = mapped.projection.doc.content.slice(first,first+count)
        .map(node => view.state.schema.nodeFromJSON(node));
      const tr = view.state.tr.replaceWith(from,to,nodes);
      tr.setSelection(TextSelection.near(tr.doc.resolve(mapped.selection.from))).setStoredMarks(null);
      view.dispatch(tr.setMeta('whole-prose-edit',edit).scrollIntoView());
      return true;
    }
  }
  // PM deleteSelection may expand a whole-list selection into a paragraph. Keep
  // this operation exactly inside the selected item text, with one surviving item.
  const tr = (crossItems||crossQuote||crossItemParagraph) && event.inputType !== 'insertText'
    ? view.state.tr.delete(selection.from,selection.to).scrollIntoView()
    : view.state.tr.insertText(event.inputType === 'insertText' ? event.data : '').scrollIntoView();
  view.dispatch(tr); // Rejected ranges still produce the controller's normal refusal.
  return true;
}
