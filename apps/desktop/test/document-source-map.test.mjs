import test from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { projectSource, mapTextEdit } from '../lib/document-source-map.mjs';

const source = '---\r\nprivate: synthetic\r\n---\r\n# 标题😀\r\n\r\nA **粗体中文** end.\r\n\r\n![pic](../assets/x.png)\r\n\r\n| x | y |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\n::: unknown\r\n';
test('headings, paragraphs and bold get exact UTF-16 source spans; unsupported blocks stay opaque', () => {
  const p = projectSource(source);
  assert.equal(p.spans.length, 4);
  assert.deepEqual(p.spans.map(s => source.slice(s.sourceFrom, s.sourceTo)), ['标题😀', 'A ', '粗体中文', ' end.']);
  assert(p.doc.content.some(n => n.type === 'codeBlock'));
  assert.equal(p.spans[0].sourceTo - p.spans[0].sourceFrom, 4);
});
for (const text of ['标题😀', 'A ', '粗体中文', ' end.']) {
  test(`range splice preserves every untouched source code unit: ${text}`, () => {
    const span = projectSource(source).spans.find(s => s.text === text);
    const r = mapTextEdit(source, { from: span.from, to: span.to, insert: '新文😀' });
    assert.equal(r.ok, true);
    assert.equal(r.source, source.slice(0, span.sourceFrom) + '新文😀' + source.slice(span.sourceTo));
    assert.equal(r.source.includes('../assets/x.png'), true);
    assert.equal(r.source.includes('private: synthetic\r\n'), true);
    assert.deepEqual(projectSource(r.source).doc, r.projection.doc);
  });
}
test('surrogate splitting, cross-block edits and structural syntax fail closed', () => {
  const spans = projectSource(source).spans;
  const h = spans[0], bold = spans[2];
  for (const change of [
    { from: h.to - 1, to: h.to, insert: 'x' },
    { from: bold.from, to: bold.to, insert: '**new**' },
    { from: h.from, to: h.to, insert: 'line\nbreak' },
  ]) assert.equal(mapTextEdit(source, change).ok, false);
  assert.equal(mapTextEdit(source,{from:h.from,to:bold.to,insert:'x'}).ok,true);
});
test('HTML, images, tables, unknown syntax and table boundaries are not editable', () => {
  for (const s of ['<script>synthetic</script>', '![p](../x.png)', '| a |\n| - |\n| b |', '::: unknown']) {
    assert.equal(projectSource(s).spans.length, 0, s);
    assert.equal(mapTextEdit(s, { from: 1, to: 2, insert: 'x' }).ok, false);
  }
});
test('invalid payloads and UTF-16 inserts are rejected without coercion', () => {
  for (const change of [null, {}, { from: 1, to: 2, insert: '\ud800' }, { from: 1, to: 2, insert: 'x', path: '/x.md' }]) {
    assert.equal(mapTextEdit('plain', change).ok, false);
  }
});
test('combining characters and ZWJ emoji keep UTF-16 source positions without normalization', () => {
  const s = '# e\u0301 👩‍💻 中文\r\n', p = projectSource(s).spans[0];
  const r = mapTextEdit(s, { from: p.from, to: p.to, insert: 'é 👨‍💻 新文' });
  assert.equal(r.ok, true); assert.equal(r.source, '# é 👨‍💻 新文\r\n');
});
test('source-size limit rejects expansion as an ordinary unsafe edit', () => {
  const s = 'a'.repeat(524286), p = projectSource(s).spans[0];
  assert.equal(mapTextEdit(s, { from: p.from + 1, to: p.from + 1, insert: 'xxxx' }).ok, false);
});

test('P1-2: trusted history restores the bold leaf while ordinary boundary typing inherits the left mark', () => {
  const bold = projectSource(source).spans.find(s => s.bold);
  const deleted = mapTextEdit(source, { from: bold.from, to: bold.from + 1, insert: '' });
  const point = { from: bold.from, to: bold.from, insert: '粗' };
  assert.equal(mapTextEdit(deleted.source, point).source, deleted.source.replace('A **', 'A 粗**')); // Normal typing is plain here.
  const leaf = { blockIndex: bold.blockIndex, childIndex: bold.childIndex, bold: true };
  const restored = mapTextEdit(deleted.source, point, leaf);
  assert.equal(restored.ok, true); assert.equal(restored.source, source);
  assert.equal(mapTextEdit(deleted.source, point, { ...leaf, bold: false }).ok, false);
  assert.equal(mapTextEdit(deleted.source, { ...point, leaf }).ok, false);
  assert.equal(mapTextEdit(deleted.source, { ...point, insert: '\ud800' }, leaf).ok, false);
});


test('writing V1: whitespace cursor slots are explicit and standard Markdown reparsing does not invent empty nodes', () => {
  for (const nl of ['\n','\r\n']) {
    const source='first'+nl+nl+nl+nl+'second'+nl;
    const p=projectSource(source),empty=p.spans.find(s=>!s.text);
    assert.ok(empty); assert.equal(p.doc.content.length,3);
    assert.equal(unified().use(remarkParse).parse(source).children.length,2); // Markdown has no semantic empty paragraph here.
    assert.equal(source.slice(empty.sourceFrom,empty.sourceTo),'');
    const typed=mapTextEdit(source,{from:empty.from,to:empty.from,insert:'新😀'});
    assert.equal(typed.ok,true);assert.equal(typed.source,'first'+nl+nl+'新😀'+nl+nl+'second'+nl);
    assert.equal(unified().use(remarkParse).parse(typed.source).children.length,3);
    const split=mapTextEdit(source,{from:empty.from,to:empty.from,insert:'\n\n'});
    assert.equal(split.source, 'first'+nl.repeat(6)+'second'+nl);
    assert.equal(mapTextEdit(split.source,split.inverse,null,split.paragraphSeparator).source,source);
  }
  assert.deepEqual(projectSource('\n\n').spans.map(s=>s.sourceFrom),[0,2]);
  assert.equal(projectSource(' \n \n').spans.length,0);
  for(const source of ['', '\r\n', '啊但是发生\n\n', '\n\n撒发撒']){
    const span=projectSource(source).spans.find(s=>!s.text);
    const split=mapTextEdit(source,{from:span.from,to:span.to,insert:'\n\n'});
    assert.equal(split.ok,true);
    assert.equal(mapTextEdit(split.source,split.inverse,null,split.paragraphSeparator).source,source);
  }
});

test('writing V1: split/join inverses protect mixed line endings and unsupported Markdown structures', () => {
  const source='# Heading\r\n\r\none\n\ntwo\n',p=projectSource(source),one=p.spans.find(s=>s.text==='one'),two=p.spans.find(s=>s.text==='two');
  const joined=mapTextEdit(source,{from:one.to,to:two.from,insert:''});
  assert.equal(joined.source,'# Heading\r\n\r\nonetwo\n');
  assert.equal(mapTextEdit(joined.source,joined.inverse,null,joined.paragraphSeparator).source,source);
  const split=mapTextEdit(source,{from:one.from+1,to:one.from+1,insert:'\n\n'});
  assert.equal(split.ok,true);
  const back=mapTextEdit(split.source,split.inverse);assert.equal(back.ok,true);assert.equal(back.source,source);
  for(const text of ['# heading','- list','> quote','<pre>code</pre>','A **bold** end.']){
    const q=projectSource(text),s=q.spans.find(s=>s.text);
    assert.equal(mapTextEdit(text,{from:s?.from||1,to:s?.from||1,insert:'\n\n'}).ok,false);
  }
});


for (const nl of ['\r\n','\n']) test(`CRLF P1: inverse uses the exact removed separator after the last newline is gone (${JSON.stringify(nl)})`, () => {
  const source='first'+nl+nl+'second',p=projectSource(source),left=p.spans[0],right=p.spans[1];
  const joined=mapTextEdit(source,{from:left.to,to:right.from,insert:''});
  assert.equal(joined.ok,true);assert.equal(joined.source,'firstsecond');
  assert.equal(joined.paragraphSeparator,nl+nl);
  for(const invalid of ['\r\n','unsafe',{},'\n\n\n']) assert.equal(mapTextEdit(joined.source,joined.inverse,null,invalid).ok,false);
  const undo=mapTextEdit(joined.source,joined.inverse,joined.leaf,joined.paragraphSeparator);
  assert.equal(undo.ok,true);assert.equal(undo.source,source);
  const redo=mapTextEdit(undo.source,undo.inverse,undo.leaf,undo.paragraphSeparator);
  assert.equal(redo.ok,true);assert.equal(redo.source,'firstsecond');
});


for (const breaks of [['\n', '\n'], ['\r\n', '\r\n'], ['\r\n', '\n']]) {
  test(`soft paragraph V1: rendered spaces retain exact source ranges ${JSON.stringify(breaks)}`, () => {
    const raw = 'First 中文😀' + breaks[0] + 'second e\u0301 👩‍💻' + breaks[1] + 'third.';
    const source = '---\r\nkind: synthetic\r\n---\r\n\r\n' + raw + '\r\n\r\n![x](../x.png)';
    const p = projectSource(source), [first, second, third] = p.spans;
    assert.equal(p.spans.length, 3);
    assert.deepEqual(p.doc.content[1], { type: 'paragraph', content: [{ type: 'text', text: 'First 中文😀 second e\u0301 👩‍💻 third.' }] });
    for (const span of [first, second, third]) {
      assert.equal(source.slice(span.sourceFrom, span.sourceTo), span.text);
      const change = { from: span.from + 1, to: span.from + 2, insert: '新😀' };
      const edited = mapTextEdit(source, change);
      assert.equal(edited.ok, true);
      assert.equal(edited.source, source.slice(0, span.sourceFrom + 1) + '新😀' + source.slice(span.sourceFrom + 2));
      const undo = mapTextEdit(edited.source, { from: change.from, to: change.from + 3, insert: span.text.slice(1, 2) }, edited.leaf);
      assert.equal(undo.ok, true); assert.equal(undo.source, source);
      assert.equal(mapTextEdit(undo.source, change, edited.leaf).source, edited.source);
    }
    assert.equal(second.from - first.to, 1); assert.equal(third.from - second.to, 1);
  });
}
test('soft paragraph: explicit break edits work while unsafe crossings and UTF-16 splits fail closed', () => {
  const source = 'First 😀\r\nsecond.\n\nLast.', p = projectSource(source), [a,b,last] = p.spans;
  assert.equal(p.spans.length, 3);
  for (const edit of [
    { from:a.to,to:b.from,insert:'' }, { from:a.to-1,to:b.from+1,insert:'X' },
    { from:a.from,to:a.from,insert:'\n\n' }, { from:b.to,to:last.from,insert:'' },
    { from:b.from,to:b.to,insert:'' }, { from:a.to-1,to:a.to,insert:'X' },
    { from:b.from,to:b.from,insert:'\ud800' }, { from:b.from,to:b.from,insert:'- ' },
  ]) assert.equal(mapTextEdit(source, edit).ok, (edit.from===a.to&&edit.to===b.from&&edit.insert==='')||(edit.from===a.from&&edit.to===a.from&&edit.insert==='\n\n'), JSON.stringify(edit));
  for (const at of [a.from,a.to,b.from,b.to]) assert.equal(mapTextEdit(source,{from:at,to:at,insert:'字'}).ok,true);
});
test('soft paragraph V1: no new support for hard breaks, indents, markup or transformed entities', () => {
  for (const source of ['one  \ntwo','one\\\ntwo','one\n two','one\n\ttwo','one\n**two**','one\n*two*','one\n&amp;','one\n<script>x</script>']) {
    assert.equal(projectSource(source).spans.some(s => s.text.includes('one') && s.textOffset !== undefined), false, source);
  }
});


for (const nl of ['\n', '\r\n', '\r']) test(`multiline paste V1: atomic source splice and exact history (${JSON.stringify(nl)})`, () => {
  const source = ['---', 'x: keep', '---', '', 'Before OLD after.', '', '```js', 'opaque()', '```'].join(nl);
  const span = projectSource(source).spans.find(s => s.text === 'Before OLD after.');
  const change = { from: span.from + 7, to: span.from + 10, insert: '第一😀\n\nSecond\n\n第三' };
  const r = mapTextEdit(source, change);
  assert.equal(r.ok, true); assert.equal(r.source, source.replace('OLD', change.insert.replaceAll('\n', nl)));
  assert.equal(r.selection.from, change.from + change.insert.length);
  assert.equal(r.paragraphSeparator, nl + nl);
  const back = mapTextEdit(r.source, r.inverse, r.leaf, r.paragraphSeparator);
  assert.equal(back.ok, true); assert.equal(back.source, source);
  const redo = mapTextEdit(back.source, change, r.leaf, r.paragraphSeparator);
  assert.equal(redo.source, r.source);
  assert.equal(mapTextEdit(r.source, r.inverse).source, source, 'ordinary range is also safe without trusted history fields');
});
test('multiline paste V1: empty slots preserve terminal newline and surrounding source', () => {
  for (const source of ['', '\n', '\n\nTail.', 'Before.\r\n\r\n']) {
    const slot = projectSource(source).spans.find(s => s.text === ''); assert.ok(slot);
    const r = mapTextEdit(source, { from: slot.from, to: slot.to, insert: 'One\n\nTwo😀' });
    assert.equal(r.ok, true, JSON.stringify(source));
    assert.equal(mapTextEdit(r.source, r.inverse, r.leaf, r.paragraphSeparator).source, source);
  }
});
test('multiline paste V1: forbidden structure and ambiguous whitespace reject atomically', () => {
  const nested='> > nested quote',nestedSpan=projectSource(nested).spans[0];
  assert.equal(mapTextEdit(nested,{from:nestedSpan.from,to:nestedSpan.from,insert:'One\n\nTwo'}).source,'> > One\n> > \n> > Twonested quote');
  assert.equal(mapTextEdit('# Heading',{from:1,to:1,insert:'One\n\nTwo'}).source,'# One\n\nTwoHeading');
  assert.equal(mapTextEdit('A &amp; tail.',{from:1,to:1,insert:'One\n\nTwo'}).source,'One\n\nTwoA &amp; tail.');
  for (const source of ['<span>literal</span>', '::: custom']) {
    const span = projectSource(source).spans[0];
    assert.equal(mapTextEdit(source, { from: span?.from || 1, to: span?.from || 1, insert: 'One\n\nTwo' }).ok, false);
  }
  for (const insert of ['One\nTwo', 'One\n\n\nTwo', '\n\nOne', 'One\n\n', 'One\n\n# Heading', 'One\n\n- list', 'One\n\n<iframe>', 'One\n\n\ud800']) {
    assert.equal(mapTextEdit('Normal.', { from: 2, to: 2, insert }).ok, false, JSON.stringify(insert));
  }
  const source = 'First.\n\nSecond.', spans = projectSource(source).spans;
  assert.equal(mapTextEdit(source, { from: spans[0].from + 1, to: spans[1].from + 1, insert: 'One\n\nTwo' }).source, 'FOne\n\nTwoecond.');
});


test('multiline paste V1: boundary matrix preserves bytes and UTF-16 with reversible range replacement', () => {
  let accepted = 0;
  for (const nl of ['\n', '\r\n', '\r']) for (const text of ['abcd', '中😀文', 'é text']) {
    const source = ['# Keep', '', text, '', 'tail.'].join(nl), span = projectSource(source).spans.find(s => s.text === text);
    for (let a = 0; a <= text.length; a++) for (let b = a; b <= text.length; b++) {
      const change = { from: span.from + a, to: span.from + b, insert: '新😀\n\nnext' }, r = mapTextEdit(source, change);
      if (!r.ok) continue;
      accepted++;
      assert.equal(r.source, source.slice(0, span.sourceFrom + a) + '新😀' + nl + nl + 'next' + source.slice(span.sourceFrom + b));
      const undo = mapTextEdit(r.source, r.inverse, r.leaf, r.paragraphSeparator);
      assert.equal(undo.ok, true); assert.equal(undo.source, source);
      assert.equal(mapTextEdit(undo.source, change, r.leaf, r.paragraphSeparator).source, r.source);
    }
  }
  assert.ok(accepted > 100);
});


for (const nl of ['\n', '\r\n']) test(`literal brackets: exact text editing and structural refusal (${JSON.stringify(nl)})`, () => {
  const original = ['---', 'kind: synthetic', '---', '', 'First 中文😀.', 'second line.', '', '```md', '[opaque](target)', '```'].join(nl);
  let current = original;
  const changes = [];
  for (const insert of ['[', ' ', ']']) {
    const span = projectSource(current).spans.find(s => s.text.startsWith('First'));
    assert.ok(span);
    const at = span.to - 1; // Keep the soft line's final punctuation; trailing-space edits are a separate restriction.
    const r = mapTextEdit(current, { from: at, to: at, insert });
    assert.equal(r.ok, true, insert);
    changes.push({ from: at, to: at + insert.length, insert: '', leaf: r.leaf });
    current = r.source;
  }
  assert.equal(current, original.replace('First 中文😀.', 'First 中文😀[ ].'));
  for (const { leaf, ...change } of changes.reverse()) current = mapTextEdit(current, change, leaf).source;
  assert.equal(current, original);
  for (const text of ['[ ]', '[label]', 'before ] after', '# [title]']) assert.ok(projectSource(text).spans.length, text);
  for (const text of ['[**label &amp;**](https://example.invalid)', '[label]\n\n[label]: /target', '![x](file.png)', '- [ ] task\n  &amp;']) {
    assert.equal(projectSource(text).spans.length, 0, text);
  }
  assert.equal(mapTextEdit('[label]', { from: 8, to: 8, insert: '(target)' }).ok, false);
  // A definition elsewhere must not silently turn text into a reference link.
  const referenced = '[label\n\n[label]: /target';
  assert.equal(mapTextEdit(referenced, { from: 7, to: 7, insert: ']' }).ok, false);
});

test('typed margin spaces in mixed paragraphs remain visible until the next word',()=>{
  for(const original of ['A **bold** tail.','[label](<../guide.md>) tail.']){
    let source=original;
    for(const char of ' next word'){
      const s=projectSource(source).spans.at(-1),r=mapTextEdit(source,{from:s.to,to:s.to,insert:char});
      assert.equal(r.ok,true,JSON.stringify(source+char));source=r.source;
    }
    assert.equal(source,original+' next word');
  }
  for(const original of ['**Bold**','*Italic*','`Code`','[Link](target)']){
    const source=original+' ',s=projectSource(source).spans.at(-1);assert.equal(s.text,' ');
    const r=mapTextEdit(source,{from:s.to,to:s.to,insert:'next'});assert.equal(r.ok,true);assert.equal(r.source,source+'next');
  }
});

test('repeated parsing shares no mutable projection state across text/history/structured callers',()=>{
 const source='# Heading\n\n- Item **bold**\n  - Nested\n\n> Quote\n\n| A | B |\n| - | - |\n| x | y |\n\n```js\nx\n```\n';
 const expected=projectSource(source),mutated=projectSource(source);
 mutated.doc.content.length=0;mutated.spans[0].text='corrupted';mutated.blocks.length=0;
 assert.deepEqual(projectSource(source),expected);
 projectSource('different');assert.deepEqual(projectSource(source),expected);
 for(const other of ['evict 1','evict 2','evict 3'])projectSource(other);
 assert.deepEqual(projectSource(source),expected);
});


test('line margins remain exact across mixed newline kinds and intervening protected blocks',()=>{
 for(const nl of ['\n','\r','\r\n']){
  const source=['  First 中文😀  ', '', '# Heading', '', '```', 'protected', '```', '', '  Middle  ', '', '<div>opaque</div>', '', '  Last  '].join(nl);
  const projection=projectSource(source);
  for(const text of ['  First 中文😀  ','  Middle  ','  Last  ']){
   const span=projection.spans.find(s=>s.text===text);assert.ok(span,text);
   assert.equal(source.slice(span.sourceFrom,span.sourceTo),text);
   const edit=mapTextEdit(source,{from:span.from+2,to:span.from+2,insert:'新'});
   assert.equal(edit.ok,true);assert.equal(edit.source,source.replace(text,'  新'+text.slice(2)));
  }
 }
 const mixed='  First  \n\n# Title\r\n\r\n  Second  \r\r  Third  \n\nTail';
 assert.deepEqual(projectSource(mixed).spans.map(s=>s.text),['  First  ','Title','  Second  ','  Third  ','Tail']);
 const soft='start\nsecond\n\n  after  ';
 assert.deepEqual(projectSource(soft).spans.map(s=>s.text),['start','second','  after  ']);
});

test('plain hard-break articles are editable without changing their Markdown break bytes',()=>{
 const source='one  \ntwo',p=projectSource(source);assert(p.blocks[0].article);assert(p.doc.content[0].content.some(n=>n.type==='hardBreak'));const r=mapTextEdit(source,{from:1,to:2,insert:'x'});assert(r.ok);assert.equal(r.source,'xne  \ntwo');
});
