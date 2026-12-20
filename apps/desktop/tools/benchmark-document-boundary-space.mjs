// node tools/benchmark-document-boundary-space.mjs
// Observe source planning in isolation. No Electron rendering, IPC or IME.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {mapTextEdit,projectSource} from '../lib/document-source-map.mjs';
import fixtures from '../e2e/helpers/document-first-key.cjs';

const {mixed:source}=fixtures;
const projection=projectSource(source), cases=[];
const warmup=2, samples=9;
for (const word of ['Opening paragraph.','word0','quote0','word280','quote280']) {
  const span=projection.spans.find(s=>s.text===word);
  for (const insert of ['x',' ']) {
    const boundary=insert===' '&&span.bold;
    let expected=source.slice(0,span.sourceTo)+insert+source.slice(span.sourceTo);
    if (boundary) {
      const edge='**'+word+'**';
      expected=word.startsWith('word')
        ? source.replace(edge+'\n  ',edge+'  ')
        : source.replace(edge+'  \n',edge+' \\\n');
    }
    assert.notEqual(expected,source);
    cases.push({word,insert,boundary,expected,change:{from:span.to,to:span.to,insert},ms:[]});
  }
}

// Interleave distinct targets. Only the input is warm in the two-entry cache.
for (let i=-warmup;i<samples;i++) for (const row of cases) {
  const start=performance.now();
  const result=mapTextEdit(source,row.change);
  const ms=performance.now()-start;
  assert.equal(result.ok,true);
  assert.equal(!!result.boundarySpace,row.boundary);
  assert.equal(result.source,row.expected);
  if (i>=0) row.ms.push(+ms.toFixed(2));
}
const rows=cases.map(({word,insert,ms})=>({
  word,insert,medianMs:ms.toSorted((a,b)=>a-b)[Math.floor(samples/2)],ms
}));
console.log(JSON.stringify({node:process.version,units:source.length,warmup,samples,rows},null,2));
