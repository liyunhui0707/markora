import {includeProtocolPrefixes} from './document-protocol-links.mjs';
import remarkMath from './document-math-delimiters.mjs';
import {extensionKind,metadataPreview} from './document-extension-preview.mjs';
import {projectExtended,mapExtendedText} from './document-extended-source.mjs';
import {equalProjection} from './document-projection-equal.mjs';
import {semanticPreview} from './document-semantic-preview.mjs';
import {mapBoundarySpace,ordinarySpaceChangesEmphasis} from './document-boundary-space.mjs';
import {projectComplexContainer,containerNodeAt} from './document-container-source.mjs';
import {mapContainerRange} from './document-container-edit.mjs';
import {projectWrappedQuote} from './document-prefixed-paragraph.mjs';
// Literal punctuation is safe only in exact parser text leaves; decoded escapes,
// HTML/other node kinds and full projected-document changes stay protected.
import {projectArticle,mapArticleRange} from './document-article-source.mjs';
import {mapProseRange,replaceWholeProse} from './document-prose-range.mjs';
import {mapStructuredRange} from './document-structured-range.mjs';
import {projectInlineParts} from './document-inline-tree.mjs';
import {mapSoftRange} from './document-soft-edit.mjs';
import capacity from './document-capacity.js';
const {MAX_SOURCE_UNITS} = capacity;
import {projectImage} from './document-image-source.mjs';
import {projectTable,mapTableText} from './document-table-source.mjs';
import { inlineTextNode } from './document-inline-leaf.mjs';
import { mapInlineRange } from './document-inline-source.mjs';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import {createSourceParser} from './document-source-parse.mjs';
import {copyEditedBlock} from './document-edit-projection.mjs';
import { projectSimpleList, listNodeAt } from './document-list-source.mjs';
import {projectStructuredBlock,literalBlockPrefix,mapCodeText} from './document-structured-source.mjs';

export const spanBlock = (projection, span) => span.containerPath?containerNodeAt(projection.doc.content[span.blockIndex],span.containerPath):span.tableRow!==undefined?projection.doc.content[span.blockIndex].content[span.tableRow].content[span.tableCol].content[0]:span.itemIndex === undefined ? (span.quoteIndex===undefined?projection.doc.content[span.blockIndex]:projection.doc.content[span.blockIndex].content[span.quoteIndex])
  : listNodeAt(projection.doc.content[span.blockIndex],span.itemPath??[span.itemIndex]).content[0];

// Deliberately restricted projection; NOT a serializer. Offsets are UTF-16.
// Only tokenizer-produced autolinks own source coordinates. GFM's subsequent
// regex pass also links partial spellings such as "www." without positions.
function positionedAutolinks(){
  for(const group of this.data('fromMarkdownExtensions')){
    for(const extension of [group].flat(Infinity)){
      if(extension.enter?.literalAutolink)delete extension.transforms;
    }
  }
}
const parser = unified().use(remarkParse).use(remarkGfm).use(positionedAutolinks).use(remarkMath);
const parse = createSourceParser(source => includeProtocolPrefixes(parser.parse(source),source));
// Only literal paragraph text can use the plain-text paste path without losing Markdown syntax.
export function isLiteralPasteParagraph(source) {
  const {children} = parse(source);
  const paragraph = children[0];
  return children.length === 1 && paragraph.type === 'paragraph' && paragraph.children.length === 1
    && paragraph.children[0].type === 'text' && paragraph.children[0].value === source;
}
const unsafe = () => ({ ok: false, code: 'unsafe-source-range' });
const validText = s => typeof s === 'string' && !/[\0\r\n]/.test(s)
  && s.isWellFormed();
const splits = (s, n) => n > 0 && n < s.length && /[\uD800-\uDBFF]/.test(s[n - 1]) && /[\uDC00-\uDFFF]/.test(s[n]);

// Locate one parser-owned physical inline row. Container markers, ATX closing
// hashes and link definitions are outside this range.
export function inlineRowRange(source,offset){
  function visit(node){
    if(!node.position||offset<node.position.start.offset||offset>node.position.end.offset)return null;
    if(['paragraph','heading'].includes(node.type)&&node.position.start.line===node.position.end.line){
      const first=node.children[0],last=node.children.at(-1);
      if(!first?.position||!last?.position)return null;
      const end=last.position.end.offset;
      return {start:first.position.start.offset,end:/^ +$/.test(source.slice(end,node.position.end.offset))?node.position.end.offset:end};
    }
    for(const child of node.children||[]){const range=visit(child);if(range)return range;}
    return null;
  }
  return visit(parse(source));
}

export function projectSource(source, spliceHint) {
  if (typeof source !== 'string' || source.length > MAX_SOURCE_UNITS) throw Error('Unsupported source');
  const frame=source.startsWith('---') && source.match(/^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---(?=\r\n|\n|\r|$)/);
  // A blank line immediately after the first rule explicitly starts prose.
  // Permit leading YAML comments, then require a mapping key on the next line.
  const fm=frame && /^(?:#[^\r\n]*(?:\r\n|\r|\n))*[^\s#][^\r\n]*?:(?:[ \t]|(?=\r|\n|$))/.test(frame[1]) ? frame[0].length : 0;
  const tree = parse(fm?source.slice(0,fm).replace(/[^\r\n]/g,' ')+source.slice(fm):source,fm?undefined:spliceHint), content = [], spans = [], blocks = [], extended=[], regions=[];
  const definitions=new Map();
  const definitionNodes=[...tree.children].reverse();
  while(definitionNodes.length){const n=definitionNodes.pop();
    if(n.type==='definition'&&!definitions.has(n.identifier.toLowerCase()))definitions.set(n.identifier.toLowerCase(),n);
    if(n.children)for(let i=n.children.length-1;i>=0;i--)definitionNodes.push(n.children[i]);
  }
  const lines = text => { const tokens = text.match(/\r\n|\n|\r/g) || []; return tokens.join('') === text ? tokens : []; };
  let position = 0, previousEnd = fm;
  // Nodes are visited in source order. Scan line boundaries once; two backward
  // searches per paragraph become quadratic when one newline kind is absent.
  const newline = /[\r\n]/g;
  let boundary = newline.exec(source), lineStart = 0;
  function lineBounds(start, end) {
    while (boundary && boundary.index < start) {
      lineStart = boundary.index + 1; boundary = newline.exec(source);
    }
    const from = lineStart;
    while (boundary && boundary.index < end) {
      lineStart = boundary.index + 1; boundary = newline.exec(source);
    }
    return [from, boundary?.index ?? source.length];
  }
  // Editing positions point into actual newline bytes between Markdown blocks.
  function whitespaceParagraph(at, text = '') {
    spans.push({ text, sourceFrom: at, sourceTo: at + text.length, bold: false,
      from: position + 1, to: position + 1 + text.length, blockIndex: content.length, childIndex: 0 });
    blocks.push({from:position,to:position+2+text.length,sourceFrom:at,sourceTo:at+text.length});
    content.push({ type: 'paragraph', content: text ? [{type:'text', text}] : [] }); position += 2 + text.length;
  }
  function blankSlots(end, trailing = false) {
    const raw = source.slice(previousEnd,end);
    if (!raw || /[^ \r\n]/.test(raw)) return;
    // An all-padding file with adjacent space-only lines has no distinct
    // paragraph target. Keep its original source-only treatment.
    if (trailing && !content.length && / (?:\r\n|[\r\n]) /.test(raw)) return;
    // Each entry locates a physical line, including CRLF as a single break.
    const starts = [0];
    for (const match of raw.matchAll(/\r\n|[\r\n]/g)) starts.push(match.index + match[0].length);
    let budget = 32, firstLine = 0;
    function appendEmptySlots(lastLine, final) {
      const leading = !content.length && !fm;
      const count = Math.min(budget, Math.floor((lastLine-firstLine)/2) - (leading || final ? 0 : 1));
      for (let i=0; i<count; i++) {
        whitespaceParagraph(previousEnd + starts[firstLine + 2*(leading ? i : i+1)]);
        budget--;
      }
    }
    // CommonMark omits whitespace-only lines. A short literal Space on its
    // own paragraph line needs a text span so the next keystroke follows it.
    // Spaces on intervening separator lines and indentation stay untouched.
    if (raw.includes(' ')) {
      const last = starts.length-1;
      for (let i=0; i<=last && budget; i++) {
        const at = starts[i];
        if (raw[at] !== ' ' || (i-firstLine < 2 && previousEnd+at !== 0)
            || (last-i < 2 && !trailing)) continue;
        let length=0;
        while (raw[at+length] === ' ') length++;
        if (length > 3) continue;
        appendEmptySlots(i,false);
        if (!budget) return;
        whitespaceParagraph(previousEnd+at,raw.slice(at,at+length)); budget--;
        firstLine=i;
      }
    }
    appendEmptySlots(starts.length-1,trailing);
  }
  function opaque(text,start) {
    if (!text) return;
    regions.push({kind:'source',start,end:start+text.length,index:content.length,position});
    blocks.push(null);
    content.push({ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text }] });
    position += text.length + 2;
  }
  function appendPreview(preview,kind,start,end){
    regions.push({kind,start,end,index:content.length,position});
    blocks.push(null);content.push(preview);position++;
  }
  if (fm) appendPreview({type:'documentPreview',attrs:{kind:'metadata',tree:metadataPreview(source.slice(0,fm))}},'metadata',0,fm);
  for (let node of tree.children) {
    let start = node.position.start.offset, end = node.position.end.offset;
    if (start < fm) { if (end > fm) { opaque(source.slice(fm, end),fm); previousEnd = end; } continue; }
    const kind=extensionKind(node,source.slice(start,end));
    if(kind&&kind!=='alert'&&['paragraph','heading','table','list','blockquote'].includes(node.type)){
      const extra=projectExtended(node,source,position,definitions);
      if(extra){
        const {doc,size,...mapping}=extra;
        regions.push({kind,start,end,index:content.length,position});
        extended.push({...mapping,index:content.length});blocks.push(null);content.push(doc);
        position+=size;previousEnd=end;continue;
      }
    }
    if(kind){
      const preview=semanticPreview(node,definitions,source);
      if(preview){appendPreview(preview,kind,start,end);previousEnd=end;continue;}
    }
    if(node.type==='definition'){previousEnd=end;continue;}
    // An empty fence prefix can sit before the original file's final newline.
    // Keep that newline outside the cursor span, as for an ordinary paragraph.
    const terminalPrefix = node.type === 'code' && !node.value && end === source.length
      && source.slice(start,end).match(/^(```[A-Za-z0-9_+-]{0,32})(\r\n|\n|\r)$/);
    if (terminalPrefix) {
      end -= terminalPrefix[2].length;
      node = {...node, position:{start:node.position.start,
        end:{...node.position.start,offset:end,column:node.position.start.column+terminalPrefix[1].length}}};
    }
    // A bare shortcut prefix stays visible until Space. This is a projection
    // choice only: source bytes are unchanged, including on read-only opens.
    const pending = source.slice(start, end);
    if (/^(?:#{1,6}|[-+*]|\d{1,9}[.)])$/.test(pending)||literalBlockPrefix(pending)) node = {
      type: 'paragraph', position: node.position,
      children: [{type:'text',value:pending,position:node.position}],
    };
    let structured=projectComplexContainer(node,source,position,content.length)||projectArticle(node,source,position,content.length)||projectWrappedQuote(node,source,position,content.length)||projectStructuredBlock(node,source,position,content.length)||projectTable(node,source,position,content.length)||projectImage(node,source,position);
    if(structured){
      const before = position;
      blankSlots(start);
      if(position !== before){
        structured=projectComplexContainer(node,source,position,content.length)||projectArticle(node,source,position,content.length)||projectWrappedQuote(node,source,position,content.length)||projectStructuredBlock(node,source,position,content.length)||projectTable(node,source,position,content.length)||projectImage(node,source,position);
      }
      blocks.push(structured.block);content.push(structured.doc);spans.push(...structured.spans);
      position+=structured.size;previousEnd=structured.block.sourceTo;continue;
    }
    const list = projectSimpleList(node, source, position, content.length);
    if (list) {
      const before = position;
      blankSlots(start);
      const shift = position - before;
      if (shift) {
        for (const span of list.spans) { span.from += shift; span.to += shift; span.blockIndex=content.length; }
        for (const item of list.items) { item.from += shift; item.to += shift; }
      }
      blocks.push({from:position,to:position+list.size,sourceFrom:start,sourceTo:end,items:list.items});
      content.push(list.doc); spans.push(...list.spans); position += list.size; previousEnd=end; continue;
    }
    const raw = source.slice(start, end), parts = [];
    // Literal brackets and simple inline link labels require exact source leaves.
    // References and nested/normalized labels remain protected.
    let supported = ['paragraph', 'heading'].includes(node.type) && node.position.start.line === node.position.end.line
      && !/^(?:[:!]| {4}|\t)/.test(raw);
    if (node.type === 'heading' && !/^#{1,6}[ \t]+/.test(raw)) supported = false;
    // Plain soft-wrapped paragraphs share one PM text node. Source line breaks
    // render as spaces with NO editable span; each source line keeps its own range.
    const soft = node.type === 'paragraph' && node.position.start.line !== node.position.end.line
      && node.children?.length === 1 && node.children[0].type === 'text' && node.children[0].value === raw
      && !/^(?:[:!]| {4}|\t)/m.test(raw);
    if (soft) {
      let textOffset = 0;
      for (const match of raw.matchAll(/[^\r\n]+/g)) {
        if (!validText(match[0])) break;
        parts.push({ text: match[0], sourceFrom: start + match.index, sourceTo: start + match.index + match[0].length,
          bold: false, textOffset });
        textOffset += match[0].length + 1;
      }
      supported = parts.length >= 2 && parts.map(p => p.text).join(' ') === raw.replace(/\r\n|\n|\r/g, ' ');
    } else if(literalBlockPrefix(pending)){
      parts.push({text:pending,sourceFrom:start,sourceTo:end,bold:false});
    } else for (const child of node.children || []) {
      const chunk=projectInlineParts(child,source);
      if(!chunk){supported=false;break;}
      parts.push(...chunk);
    }
    if (supported && node.type === 'heading' && !parts.length && /^#{1,6} $/.test(raw)) {
      parts.push({text:'',sourceFrom:end,sourceTo:end,bold:false});
    }
    if (supported && !soft && ['heading','paragraph'].includes(node.type) && node.children?.length) {
      // remark trims margin spaces. Keep them in the editable projection
      // so a word-separating Space can be acknowledged before the next letter.
      // Closing ATX markers are not whitespace and remain untouched source bytes.
      const from = node.children.at(-1).position.end.offset, suffix = source.slice(from, end);
      if (/^ +$/.test(suffix)) {
        const last = parts.at(-1);
        if (!last.bold && !last.italic && !last.code && !last.link) {
          last.text += suffix; last.sourceTo = end;
        } else parts.push({text:suffix,sourceFrom:from,sourceTo:end,bold:false});
      }
    }
    if (supported && node.type === 'paragraph' && parts.length === 1 && !parts[0].bold && !parts[0].italic && !parts[0].code && !parts[0].link) {
      // Keep plain-line margin spaces: remark omits them, but a split must not.
      const [a, b] = lineBounds(start, end);
      if (/^ *$/.test(source.slice(a, parts[0].sourceFrom)) && /^ *$/.test(source.slice(parts[0].sourceTo, b))) {
        start = a; end = b; parts[0] = { ...parts[0], sourceFrom: a, sourceTo: b, text: source.slice(a, b) };
      }
    }
    blankSlots(start);
    previousEnd = end;
    if (!supported || !parts.length) {
      const extra=projectExtended(node,source,position,definitions);
      if(extra){
        const {doc,size,...mapping}=extra;
        extended.push({...mapping,index:content.length});blocks.push(null);content.push(doc);position+=size;continue;
      }
      const preview=semanticPreview(node,definitions,source);
      if(preview){appendPreview(preview,preview.attrs.kind,start,end);}else opaque(raw,start);
      continue;
    }
    const blockIndex = content.length;
    const block = { type: node.type, ...(node.type === 'heading' ? { attrs: { level: node.depth } } : {}), content: [] };
    let offset = 0;
    if (soft) {
      block.content.push({ type: 'text', text: parts.map(p => p.text).join(' ') });
      for (const part of parts) spans.push({ ...part, from: position + 1 + part.textOffset,
        to: position + 1 + part.textOffset + part.text.length, blockIndex, childIndex: 0 });
      offset = block.content[0].text.length;
    } else for (const [childIndex, part] of parts.entries()) {
      spans.push({ ...part, from: position + 1 + offset, to: position + 1 + offset + part.text.length, blockIndex, childIndex });
      if (part.text) block.content.push(inlineTextNode(part));
      offset += part.text.length;
    }
    blocks.push({from:position,to:position+offset+2,sourceFrom:start,sourceTo:end});
    content.push(block); position += offset + 2;
  }
  if (!content.length && (source === '' || lines(source).length)) whitespaceParagraph(0);
  blankSlots(source.length,true);
  if (!content.length) content.push({ type: 'paragraph', content: [] });
  return { doc: { type: 'doc', content }, spans, blocks, ...(extended.length?{extended}:{}), ...(regions.length?{regions}:{}) };
}

function paragraphEdit(source, projection, change, verify = true, paragraphSeparator = null) {
  const { from, to, insert } = change;
  // Ordinary typing is not a paragraph split/join. Refuse this candidate before
  // filtering spans or cloning the whole document; normal edit validation follows.
  if (!(insert === '\n\n' && from === to) && !(insert === '' && to === from + 2)) return null;
  const plain = span => {
    const block = projection.doc.content[span.blockIndex];
    return block.type === 'paragraph' && span.textOffset === undefined && !span.bold && !span.italic && !span.code && !span.link && (block.content || []).length <= 1;
  };
  const spans = projection.spans.filter(plain), expected = structuredClone(projection.doc);
  // A trusted history separator survives even when a join removes every newline.
  const delimiter = paragraphSeparator ?? (source.match(/\r\n|\n|\r/)?.[0] || '\n').repeat(2);
  let a, b, text, inverse, selection;
  if (insert === '\n\n' && from === to) {
    const span = spans.find(s => from >= s.from && from <= s.to);
    if (!span || splits(span.text, from - span.from)) return null;
    const offset = from - span.from, left = span.text.slice(0, offset), right = span.text.slice(offset);
    const paragraph = value => ({ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] });
    expected.content.splice(span.blockIndex, 1, paragraph(left), paragraph(right));
    a = b = span.sourceFrom + offset; text = delimiter;
    inverse = { from, to: from + 2, insert: '' }; selection = from + 2;
  } else if (insert === '' && to === from + 2) {
    const left = spans.find(s => s.to === from), right = spans.find(s => s.from === to);
    if (!left || !right || right.blockIndex !== left.blockIndex + 1) return null;
    const gap = source.slice(left.sourceTo,right.sourceFrom);
    if (!['\n\n','\r\n\r\n','\r\r'].includes(gap) || (paragraphSeparator !== null && gap !== paragraphSeparator)) return null;
    const merged = left.text + right.text;
    expected.content.splice(left.blockIndex, 2, { type: 'paragraph', content: merged ? [{ type: 'text', text: merged }] : [] });
    a = left.sourceTo; b = right.sourceFrom; text = '';
    paragraphSeparator = source.slice(a, b); // Capture the actual pre-operation bytes, never infer them from the joined result.
    inverse = { from, to: from, insert: '\n\n' }; selection = from;
  } else return null;
  paragraphSeparator ??= text;
  const next = source.slice(0, a) + text + source.slice(b);
  if (next.length > MAX_SOURCE_UNITS) return unsafe();
  const nextProjection = projectSource(next);
  if (!equalProjection(expected,nextProjection.doc)) return unsafe();
  if (verify) {
    const back = paragraphEdit(next, nextProjection, inverse, false, paragraphSeparator);
    if (!back?.ok || back.source !== source) return unsafe();
  }
  return { ok: true, source: next, change: { from: a, to: b, insert: text }, projection: nextProjection,
    leaf: null, structural: true, inverse, paragraphSeparator, selection: { from: selection, to: selection } };
}

// Atomic replacement across adjacent plain paragraphs (including multiline paste).
// Exact source gaps, full projection equality and a byte-exact inverse are required.
function paragraphReplace(source, projection, change, separator, verify = true) {
  const { from, to, insert } = change, multiline = insert.includes('\n');
  if (!multiline && from === to && separator === null) return null;
  const parts = insert.split('\n\n');
  if (parts.length > 32 || parts.some(p => !validText(p))
      // Only main-owned inverses may reinsert empty selection edges. Renderer
      // multiline input still requires nonempty paragraphs.
      || (multiline && (parts.length < 2 || (separator === null && parts.some(p => !p.trim()))))) return null;
  const spans = projection.spans.filter(s => projection.doc.content[s.blockIndex].type === 'paragraph'
    && s.textOffset === undefined && !s.bold && !s.italic && !s.code && !s.link && (projection.doc.content[s.blockIndex].content || []).length <= 1);
  const left = spans.find(s => from >= s.from && from <= s.to), right = spans.find(s => to >= s.from && to <= s.to);
  if (!left || !right || left.blockIndex > right.blockIndex
      || (!multiline && left === right)
      || splits(left.text, from - left.from) || splits(right.text, to - right.from)) return null;
  const range = spans.filter(s => s.blockIndex >= left.blockIndex && s.blockIndex <= right.blockIndex);
  const delimiter = separator ?? (source.match(/\r\n|\n|\r/)?.[0] || '\n').repeat(2);
  if (range.length > 32 || range.length !== right.blockIndex - left.blockIndex + 1
      || range.some((s, i) => i && source.slice(range[i - 1].sourceTo, s.sourceFrom) !== delimiter)) return null;
  const a = left.sourceFrom + from - left.from, b = right.sourceFrom + to - right.from;
  const removed = source.slice(a, b), oldParts = range.map((s, i) => s.text.slice(i ? 0 : from - s.from, i === range.length - 1 ? to - s.from : undefined));
  const inverseInsert = oldParts.join('\n\n');
  if (removed.length > 4096 || inverseInsert.length > 4096) return unsafe();
  const texts = [...parts]; texts[0] = left.text.slice(0, from - left.from) + texts[0];
  texts[texts.length - 1] += right.text.slice(to - right.from);
  const expected = structuredClone(projection.doc);
  expected.content.splice(left.blockIndex, range.length, ...texts.map(text => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })));
  const text = parts.join(delimiter), next = source.slice(0, a) + text + source.slice(b);
  if (text.length > 4096 || next.length > MAX_SOURCE_UNITS) return unsafe();
  const nextProjection = projectSource(next);
  if (!equalProjection(expected,nextProjection.doc)) return unsafe();
  const inverse = { from, to: from + insert.length, insert: inverseInsert };
  if (verify) {
    const back = paragraphReplace(next, nextProjection, inverse, delimiter, false);
    if (!back?.ok || back.source !== source) return unsafe();
  }
  return { ok: true, source: next, change: { from: a, to: b, insert: text }, projection: nextProjection,
    structural: true, leaf: null, inverse, paragraphSeparator: delimiter,
    selection: { from: from + insert.length, to: from + insert.length } };
}

function mapTextEditCore(source, change, leaf, paragraphSeparator, beforeProjection) {
  if (!change || Object.getPrototypeOf(change) !== Object.prototype
      || Object.keys(change).some(k => !['from', 'to', 'insert'].includes(k))) return unsafe();
  const { from, to, insert } = change;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > to || typeof insert !== 'string' || insert.length > 4096) return unsafe();
  const projection = beforeProjection();
  if(leaf===null && paragraphSeparator===null && projection.extended){
    const mapped=mapExtendedText(source,projection,change,projectSource);if(mapped)return mapped;
  }
  if(leaf===null&&paragraphSeparator===null&&ordinarySpaceChangesEmphasis(source,projection,change))return unsafe();
  if(leaf===null&&paragraphSeparator===null){const container=mapContainerRange(source,projection,change,projectSource);if(container)return container;}
  if(leaf===null&&paragraphSeparator===null){const structured=mapStructuredRange(source,projection,change,projectSource);if(structured)return structured;}
  if(leaf===null&&paragraphSeparator===null){const prose=mapProseRange(source,projection,change,projectSource);if(prose)return prose;}
  if(leaf===null&&paragraphSeparator===null){const article=mapArticleRange(source,projection,change,projectSource);if(article)return article;}
  // Only trusted history supplies this identity. IPC edit payloads cannot.
  if (leaf !== null && (!leaf || Object.getPrototypeOf(leaf) !== Object.prototype
      || Object.keys(leaf).length !== 3 || Object.keys(leaf).some(k => !['blockIndex', 'childIndex', 'bold'].includes(k))
      || !Number.isSafeInteger(leaf.blockIndex) || leaf.blockIndex < 0
      || !Number.isSafeInteger(leaf.childIndex) || leaf.childIndex < 0 || typeof leaf.bold !== 'boolean')) return unsafe();
  // Internal history only; renderer payloads still allow no separator/leaf fields.
  if (paragraphSeparator !== null && (leaf !== null || !['\n\n', '\r\n\r\n', '\r\r'].includes(paragraphSeparator))) return unsafe();
  if(leaf===null&&paragraphSeparator===null){const table=mapTableText(source,projection,change,projectSource);if(table)return table;}
  if (leaf===null&&paragraphSeparator===null){const code=mapCodeText(source,projection,change,projectSource);if(code)return code;}
  if (leaf === null) {
    const soft=mapSoftRange(source,projection,change,projectSource);if(soft)return soft;
    const paragraph = paragraphEdit(source, projection, change, true, paragraphSeparator);
    if (paragraph) return paragraph;
    const paste = paragraphReplace(source, projection, change, paragraphSeparator);
    if (paste) return paste;
    if (paragraphSeparator !== null) return unsafe();
  }
  if (!validText(insert)) return unsafe();
  const matches = projection.spans.filter(s => from >= s.from && to <= s.to && (!leaf
    || (s.blockIndex === leaf.blockIndex && s.childIndex === leaf.childIndex && s.bold === leaf.bold)));
  if (leaf === null && (matches.length !== 1 || (!insert && from < to && matches[0].from === from && matches[0].to === to))) {
    const inline = mapInlineRange(source, projection, change, projectSource);
    if (inline) return inline;
  }
  if (matches.length !== 1) return unsafe(); // ambiguous insertion between marks
  const span = matches[0], a = from - span.from, b = to - span.from;
  if (splits(span.text, a) || splits(span.text, b)) return unsafe();
  const text = span.text.slice(0, a) + insert + span.text.slice(b);
  if (!text && (span.textOffset !== undefined || !['paragraph','heading'].includes(spanBlock(projection, span).type)
      || span.bold || span.italic || span.code || span.link || spanBlock(projection, span).content.length > 1)) return unsafe();
  const sourceFrom = span.sourceFrom + a, sourceTo = span.sourceFrom + b;
  const next = source.slice(0, sourceFrom) + insert + source.slice(sourceTo);
  if (next.length > MAX_SOURCE_UNITS) return unsafe();
  const nextProjection = projectSource(next,{before:source,from:sourceFrom,to:sourceTo,insert});
  const expected = copyEditedBlock(projection.doc,span.blockIndex);
  if (span.textOffset !== undefined) {
    const node = expected.content[span.blockIndex].content[span.childIndex], at = span.textOffset;
    node.text = node.text.slice(0, at) + text + node.text.slice(at + span.text.length);
  } else if (!span.text || !text) spanBlock({doc:expected}, span).content = text ? [{ type: 'text', text }] : [];
  else spanBlock({doc:expected}, span).content[span.inlineIndex ?? span.childIndex].text = text;
  if (!text && !nextProjection.spans.some(s => s.blockIndex === span.blockIndex && !s.text)) return unsafe();
  if (!equalProjection(expected,nextProjection.doc)) return unsafe();
  return { ok: true, source: next, change: { from: sourceFrom, to: sourceTo, insert }, projection: nextProjection,
    leaf: { blockIndex: span.blockIndex, childIndex: span.childIndex, bold: span.bold } };
}

function textEditResult(source,change,leaf=null,paragraphSeparator=null){
 let before;
 const result=mapTextEditCore(source,change,leaf,paragraphSeparator,()=>before??=projectSource(source));
 if (!result.ok && before && leaf === null && paragraphSeparator === null && change.from < change.to
     && (change.insert === '' || change.insert === ' ')) {
   return {result:replaceWholeProse(source,before,change,projectSource) || result,before};
 }
 if(result.ok||!before||leaf!==null||paragraphSeparator!==null||!change||change.from!==change.to||typeof change.insert!=='string'||!/^ +$/.test(change.insert))return {result,before};
 return {result:mapBoundarySpace(source,before,change,projectSource)||result,before};
}

export function mapTextEdit(source,change,leaf=null,paragraphSeparator=null){
 return textEditResult(source,change,leaf,paragraphSeparator).result;
}

// The controller can compare tr.before with the complete projection already
// constructed in this call. It is neither an IPC field nor a cross-edit cache.
export function mapTransactionTextEdit(source,change){
 const {result,before}=textEditResult(source,change);
 return result.ok?{...result,beforeDoc:before.doc}:result;
}
