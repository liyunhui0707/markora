import test from 'node:test';
import assert from 'node:assert/strict';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import {createSourceParser} from '../lib/document-source-parse.mjs';
import {projectSource,mapTextEdit} from '../lib/document-source-map.mjs';

const cold=unified().use(remarkParse).use(remarkGfm);
const padding='## Section\r\n\r\n'+'段落 😀 '.repeat(1500)+'\n\n';
const tail='| A | B |\n| - | - |\n| x | y |\n\n[known]: /target\n\n[known]\r';
const cases=[
  ['- [X] List **word**\n  continued [link](guide "keep")\n- [ ] Next','**\n  ','**  '],
  ['10) First\n11) List **word**\n    continued','**\n    ','**  '],
  ['> Quote **word**  \n> continued text','**  \n','** \\\n'],
  ['> 中文 *word*\n> 继续写','*\n> ','*  '],
  ['- List **word**\\\n  continued text','**\\\n','** \\\n']
];
for (const [body,old,spaced] of cases) test('bounded Space reparses one owned container and matches cold offsets: '+body.split('\n')[0],()=>{
  for(const nl of ['\n','\r','\r\n']) for(const atEnd of [false,true]){
    const block=body.replaceAll('\n',nl),edited=body.replace(old,spaced).replaceAll('\n',nl);
    const wrap=text=>atEnd?padding+text:'# Begin\n\n'+text+'\r\n\r\n'+padding+tail;
    const source=wrap(block),next=wrap(edited);
    const calls=[],parse=createSourceParser(text=>{calls.push(text);return cold.parse(text);});
    const original=parse(source);
    const span=projectSource(source).spans.find(s=>s.text==='word');
    const mapped=mapTextEdit(source,{from:span.to,to:span.to,insert:' '});
    assert(mapped.ok&&mapped.boundarySpace);
    assert.equal(mapped.source,next);
    const inverse=mapped.inverseSource;
    assert.equal(next.slice(0,inverse.from)+inverse.insert+next.slice(inverse.to),source);
    const tree=parse(next,atEnd?{before:source,...mapped.change}:undefined);
    assert.deepEqual(tree,cold.parse(next));
    assert.deepEqual(calls.slice(1),[block,edited],'never send the full article to the parser for this first Space');
    assert.equal(parse(source),original);
    assert.deepEqual(original,cold.parse(source));
    assert(Object.isFrozen(tree.children.at(-1).position.end));
  }
});

test('other newline edits, ambiguous prefixes, references and neighboring changes still parse in full',()=>{
  for(const [before,after] of [
    ['- text\n  more','- text  more'],
    ['- **word**\n  more','- **word** more'],
    ['> **word**\n> more','> **word**  more!'],
    ['> **word**\nmore','> **word**  more'],
    ['1. **word**\n  lazy','1. **word**  lazy'],
    ['> **word**\n> [known]','> **word**  [known]'],
    ['> **word**\n> hello [known]','> **word**  hello [known]'],
    ['> **word**  \n> more','> **word** \\\n> other'],
    ['- **word**\n  more\n# Heading','- **word**  more\n# Heading'],
    ['- **word**\n  more\n- Next','- **word**  more\n- Other'],
    ['- **word**\n  more\n- Next','- **word**  more\n+ Next'],
    ['> **word**\n> '+padding,'> **word**  '+padding],
  ]){
    const calls=[],parse=createSourceParser(text=>{calls.push(text);return cold.parse(text);});
    parse(padding+before);
    const next=padding+after;
    assert.deepEqual(parse(next,{before:padding+before,from:0,to:0,insert:' '}),cold.parse(next));
    assert.equal(calls.at(-1),next);
  }
});
