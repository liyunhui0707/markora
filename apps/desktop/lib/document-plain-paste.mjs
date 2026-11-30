import { Slice, Fragment } from '@tiptap/pm/model';
import {isLiteralPasteParagraph, projectSource} from './document-source-map.mjs';
import {mapFormatEdit} from './document-format-edit.mjs';
import {TextSelection} from '@tiptap/pm/state';
import {equalProjection} from './document-projection-equal.mjs';
import capacity from './document-capacity.js';

// A large paste uses the source-edit history operation only where the complete
// replaced range consists of literal top-level paragraphs and their blank gaps.
export function planMarkdownPaste(source, from, to, text) {
  const before = projectSource(source);
  const start = before.spans.find(span => from >= span.from && from <= span.to);
  const end = before.spans.find(span => to >= span.from && to <= span.to);
  if (!start || !end || from > to) return null;
  const first = start.blockIndex, last = end.blockIndex;
  for (let i = first; i <= last; i++) {
    const block = before.blocks[i], node = before.doc.content[i];
    const content = node.content;
    if (node.type !== 'paragraph' || content?.length !== 1 || content[0].type !== 'text'
        || content[0].marks?.length || source.slice(block.sourceFrom, block.sourceTo) !== content[0].text) return null;
    if (i > first && !/^(?:\r\n|\r|\n)+$/.test(source.slice(before.blocks[i-1].sourceTo, block.sourceFrom))) return null;
  }
  const a = start.sourceFrom + from - start.from, b = end.sourceFrom + to - end.from;
  if (source.length - (b-a) + text.length > capacity.MAX_SOURCE_UNITS) return null;
  const candidate = source.slice(0,a) + text + source.slice(b);
  if (!candidate.isWellFormed()) return null;
  const prefix = source.slice(before.blocks[first].sourceFrom,a);
  const suffix = source.slice(b,before.blocks[last].sourceTo);
  const after = projectSource(candidate);
  const local = projectSource(prefix + text + suffix);
  const expected = [...before.doc.content.slice(0,first), ...local.doc.content, ...before.doc.content.slice(last+1)];
  if (!equalProjection(after.doc.content,expected)) return null;
  const at = a + text.length;
  const exactSpans = after.spans.filter(span => span.text === candidate.slice(span.sourceFrom,span.sourceTo));
  const covers = (left,right) => left === right || exactSpans.some(span => span.sourceFrom <= left && span.sourceTo >= right);
  if (!covers(a-prefix.length,a) || !covers(at,at+suffix.length)) return null;
  const endpoint = exactSpans.find(span => span.sourceFrom <= at && span.sourceTo >= at);
  const caret = endpoint ? endpoint.from + at - endpoint.sourceFrom : after.blocks[first+local.doc.content.length-1].to;
  return {source:candidate,caret};
}

// Read only text/plain from the user-initiated paste event. Never parse clipboard HTML.
// The existing PM filter/controller/IPC remain the edit and history authority.
export function pastePlainText(view, event, { state, blocked = false, report, pasteDocument }) {
  event.preventDefault();
  const reject = message => { report(message, true); return true; };
  if (!state || blocked || !view.editable || state.confirmed.readOnly || state.locked
      || state.historyPending || state.pending || state.source !== state.confirmed.source) {
    return reject('未粘贴：文档只读、正在处理操作或尚未同步。当前文字未改变。');
  }
  if (view.composing || state.composing || state.compositionInvalid) {
    return reject('未粘贴：请先完成或取消输入法组合。当前文字未改变。');
  }
  let text;
  try {
    const data = event.clipboardData;
    if (!data || data.files?.length || !Array.from(data.types || []).includes('text/plain')) {
      return reject('未粘贴：剪贴板没有可用的纯文本或单张 PNG/JPEG 图片。文件路径暂不支持。');
    }
    text = data.getData('text/plain');
  } catch { return reject('未粘贴：无法读取剪贴板文字。当前文字未改变。'); }
  if (typeof text === 'string' && text.length > capacity.MAX_SOURCE_UNITS) {
    return reject('未粘贴：这段文字超过整篇文档的容量上限。没有截断内容。');
  }
  if (typeof text !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u2028\u2029]/u.test(text) || !text.isWellFormed()) {
    return reject('未粘贴：文字包含不支持的字符。没有截断内容。');
  }
  if (!text) return true; // An empty clipboard must not delete the current selection.
  const emptyDraft = state.source === '' && state.confirmed.temporary === true && !state.recoveryRecords?.length;
  if (emptyDraft && (text.length > 4096 || text.includes('\t') || !isLiteralPasteParagraph(text))) {
    void pasteDocument(text);
    return true;
  }
  const selection=view.state.selection;
  const markdownPaste=text.length > 4096 || text.includes('\t') || (/[\r\n]/.test(text) && !isLiteralPasteParagraph(text));
  if (markdownPaste && selection.$from.depth===1 && selection.$to.depth===1
      && state.confirmed.temporary && !state.recoveryRecords?.length) {
    const mapped=planMarkdownPaste(state.source,selection.from,selection.to,text);
    if (mapped && view.state.doc.eq(view.state.schema.nodeFromJSON(projectSource(state.source).doc))) {
      void pasteDocument(mapped.source,mapped.caret);
      return true;
    }
  }
  if (text.length > 4096) {
    report('未粘贴：请在普通段落中粘贴这段长文，或打开源码在目标位置粘贴。', true, true);
    return true;
  }
  const inCode=selection.$from.sameParent(selection.$to)&&selection.$from.parent.type.name==='codeBlock'&&selection.$from.parent.attrs.sourceEditable===true;
  if(!inCode&&typeof text==='string'&&text.includes('\t')&&selection.$from.depth>=2
      &&['tableCell','tableHeader'].includes(selection.$from.node(-1).type.name)){
    const command={action:'table-paste',from:selection.from,to:selection.to,insert:text};
    const mapped=!state.recoveryRecords?.length&&mapFormatEdit(state.source,command);
    if(!mapped?.ok)return reject('未粘贴。请在单元格内放置光标，并确认矩形数据能放入现有普通文本单元格。');
    if(mapped.source===state.source)return true;
    const content=view.state.schema.nodeFromJSON(mapped.projection.doc).content;
    const tr=view.state.tr.replaceWith(0,view.state.doc.content.size,content);
    tr.setSelection(TextSelection.create(tr.doc,mapped.selection.from)).setMeta('document-block-shortcut',command);
    view.dispatch(tr.scrollIntoView());
    if(!view.state.doc.eq(tr.doc))return reject('未能确认表格修改，已保留当前内容。');
    return true;
  }
  if (!inCode && text.includes('\t')) {
    return reject('未粘贴：普通正文中暂不支持制表符。可在源码中粘贴。');
  }
  let tr;
  if(inCode)tr=view.state.tr.insertText(text.replace(/\r\n|\r/g,'\n')).scrollIntoView();
  else if (/[\r\n]/.test(text)) {
    // Plain clipboard newline(s) become paragraph boundaries, not raw HTML or
    // a whole-document Markdown serialization. Ambiguous empty lines are refused.
    const normalized = text.replace(/\r\n|\r/g, '\n');
    const lines = normalized.split(/\n\n?/);
    const canonical = lines.join('\n\n');
    if (lines.some(line => !line.trim()) || lines.length > 32 || canonical.length > 4096) {
      if (emptyDraft) {
        void pasteDocument(text);
        return true;
      }
      return reject('未粘贴：暂不支持开头或结尾空行、连续独立空段落、超过 32 段或过长文本。没有截断内容。');
    }
    const schema = view.state.schema;
    const at=selection.$from,containerParagraph=projectSource(state.source).blocks.some(b=>b?.containerRows?.some(r=>r.kind==='list'&&selection.from>=r.from&&selection.from<=r.to));
    const inItem=!containerParagraph&&at.depth>1&&at.node(at.depth-1).type.name==='listItem';
    const paragraphs=lines.map(line => schema.nodes.paragraph.create(null, schema.text(line)));
    const content=inItem?paragraphs.map(p=>schema.nodes.listItem.create({checked:at.node(at.depth-1).attrs.checked===null?null:false},p)):paragraphs;
    const slice = new Slice(Fragment.fromArray(content),inItem?2:1,inItem?2:1);
    tr = view.state.tr.replaceSelection(slice).scrollIntoView();
  } else tr = view.state.tr.insertText(text).scrollIntoView();
  view.dispatch(tr); // No direct model mutation or bypass of verifiedSourceRange.
  if (!view.state.doc.eq(tr.doc)) {
    return reject('未粘贴：此选区暂不支持可视化修改，当前文字未改变。普通段落与标题、同项列表段落和同级引用可编辑；跨层级、复杂子树及表格边界请使用源码。');
  }
  return true;
}
