import test from 'node:test';
import assert from 'node:assert/strict';
import {planMarkdownPaste} from '../lib/document-plain-paste.mjs';
import {projectSource} from '../lib/document-source-map.mjs';
import capacity from '../lib/document-capacity.js';

test('long Markdown replaces an exact prose range without changing neighboring source',()=>{
  const original='# Before\r\n\r\n前😀left\r\n\r\nright后\r\n\r\n> After';
  const [left,right]=projectSource(original).spans.filter(s=>s.text.includes('left')||s.text.includes('right'));
  const text='开头\r\n\r\n## 标题\r\n\r\n'+'正文😀'.repeat(1500);
  const result=planMarkdownPaste(original,left.from+3,right.to-1,text);
  assert.equal(result.source,original.replace('left\r\n\r\nright',text));
  const tail=projectSource(result.source).spans.find(s=>s.text.endsWith('后'));
  assert.equal(result.caret,tail.to-1);
});

test('Markdown paste protects hidden syntax, structural neighbors, Unicode and capacity',()=>{
  const check=(source,from,to,text)=>assert.equal(planMarkdownPaste(source,from,to,text),null);
  check('😀abc',2,2,'x');
  check('abc',2,2,'x'.repeat(capacity.MAX_SOURCE_UNITS));
  check('**bold**',2,3,'abc');
  const source='first\n\n[hidden]: /url\n\nlast';
  const spans=projectSource(source).spans;
  check(source,spans[0].from,spans.at(-1).to,'x');
  check('before\n\nafter',3,3,'\n\n```js\n');
});
