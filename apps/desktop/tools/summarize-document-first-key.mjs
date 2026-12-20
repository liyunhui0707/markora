// Run e2e/document-first-key.spec.cjs with --repeat-each=30 --workers=1,
// then pass the fresh Playwright output directory to this script.
// Refuse incomplete runs so a failure cannot silently drop the slow samples.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const directory=process.argv[2];
assert(directory, 'Usage: node tools/summarize-document-first-key.mjs <playwright-output>');
const reports=fs.readdirSync(directory,{withFileTypes:true}).filter(entry=>
  entry.isDirectory() && entry.name.startsWith('document-first-key-'));
assert(reports.length>=30,'Need at least 30 complete repetitions');
const groups=new Map();
for (const report of reports) {
  const run=JSON.parse(fs.readFileSync(path.join(directory,report.name,'evidence.json'),'utf8'));
  assert(run.passed && run.sourceUnchanged && run.rows.length===10 && run.exits.length===10);
  assert(run.exits.every(e=>e.code===0 && e.signal===null));
  const seen=new Set();
  for (const row of run.rows) {
    const {article,units,selector,index,word,key}=row;
    const id=JSON.stringify({article,units,selector,index,word,key});
    assert(!seen.has(id),'Duplicate scenario in one run');
    seen.add(id);
    assert(row.native.visible && !row.native.minimized && row.visibility==='visible');
    assert(Number.isSafeInteger(row.observedPendingPeak) && row.observedPendingPeak>=0);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(row);
  }
}
assert.equal(groups.size,10);
function stats(times) {
  assert(times.every(x=>Number.isFinite(x)&&x>=0));
  times.sort((a,b)=>a-b);
  const n=times.length;
  const round=x=>Math.round(x*10)/10;
  return {median:round((times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2),
    p95:round(times[Math.ceil(n*0.95)-1]),max:round(times.at(-1))};
}
const samples=[...groups].map(([id,rows])=>{
  assert.equal(rows.length,reports.length);
  return {...JSON.parse(id),n:rows.length,ackMs:stats(rows.map(r=>r.ackObservationMs)),
    frameCallbackMs:stats(rows.map(r=>r.nextFrameCallbackMs)),
    observedPendingPeak:Math.max(...rows.map(r=>r.observedPendingPeak))};
});
console.log(JSON.stringify({repetitions:reports.length,samples},null,2));
