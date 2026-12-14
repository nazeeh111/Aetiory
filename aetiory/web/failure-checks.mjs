// Canonical target outcome and typed stdout checks; no native execution claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {outcomeGoal,receiptAssessment,validatePayload,hashText,selectorText} from './app.js';
let checks=0;
const outcome=(stdout='',exit_code=0,kind='exit')=>JSON.stringify({schema:'target-outcome/1',kind,exit_code,exception:kind==='exception'?{type:'ValueError',message:'fixture',frames:[]}:null,stdout,stderr:''});
const selector=(pointer=null,value=null)=>({kind:'successful-exit',stdout_pointer:pointer,stdout_expected:value});
for(const [text,goal,expected]of[
 [outcome(),selector(),true], [outcome('',2),selector(),false], [outcome('',0,'exception'),selector(),null],
 [outcome('{"param":-3000000000000.0}\n'),selector('/param',['float','-0x1.5d3ef79800000p+41']),true],
 [outcome('{"param":-3000000000000}\n'),selector('/param',['float','-0x1.5d3ef79800000p+41']),false],
 [outcome('{"n":1.0}'),selector('/n',['int','1']),false], [outcome('{"n":1}'),selector('/n',['int','1']),true],
 [outcome('{"n":9007199254740993}'),selector('/n',['int','9007199254740993']),true],
 [outcome('{"n":9007199254740992}'),selector('/n',['int','9007199254740993']),false],
 [outcome('{"n":-0.0}'),selector('/n',['float','-0x0.0p+0']),true],
 [outcome('{"n":0.0}'),selector('/n',['float','-0x0.0p+0']),true],
 [outcome('{"a/b":{"~x":[true,null,"3"]}}'),selector('/a~1b/~0x',['list',[['bool',true],['none'],['str','3']]]),true],
 [outcome('NaN'),selector('',['float','0x0.0p+0']),false],
 [outcome(''),selector('/missing',['int','1']),false],
 [outcome('{"n":"1"}'),selector('/n',['int','1']),false],
 [outcome('{}'),selector('/x~2',['none']),false],
 [outcome('{"typed":1,"keep":29}'),selector('',['dict',[[['str','typed'],['int','1']],[['str','typed'],['int','1']]]]),false],
 [outcome('{"n":1.0}'),selector('/n',['float','0x1.00p+0']),null],
]){assert.equal(outcomeGoal(text,goal),expected);checks++;}
// Use a valid legacy record shell solely to test consumer contract/gating.
const p=JSON.parse(fs.readFileSync(new URL('./demo.json',import.meta.url)));
const e=p.experiments.find(e=>e.selector.kind!=='successful-exit');e.selector=selector();e.artifacts={before:{text:outcome('',2),media_type:'application/json',sha256:null},after:{text:outcome(),media_type:'application/json',sha256:null}};
for(const a of Object.values(e.artifacts))a.sha256=await hashText(a.text);
e.changes=[{path:'Requested successful outcome',before:false,after:true,selected:true}];
validatePayload(p);assert(receiptAssessment(e,{before:'match',after:'match'}).accepted);checks++;
const originalAfter=e.artifacts.after.text;for(const mutation of [o=>o.exception={type:'ValueError',message:'bad',frames:[]},o=>delete o.stderr,o=>o.schema='wrong',o=>o.exit_code=999]){const bad=JSON.parse(originalAfter);mutation(bad);e.artifacts.after.text=JSON.stringify(bad);e.artifacts.after.sha256=await hashText(e.artifacts.after.text);assert.equal(receiptAssessment(e,{before:'match',after:'match'}).accepted,false);assert.equal(receiptAssessment(e,{before:'match',after:'match'}).downloadAfter,false);checks+=2;}e.artifacts.after.text=outcome('',3);e.artifacts.after.sha256=await hashText(e.artifacts.after.text);
assert.equal(receiptAssessment(e,{before:'match',after:'match'}).accepted,false);assert.equal(receiptAssessment(e,{before:'match',after:'match'}).downloadAfter,false);checks+=2;
const genuine=JSON.parse(fs.readFileSync(new URL('./demo.json',import.meta.url))).experiments.find(e=>e.selector.kind==='successful-exit');
const nativeParse=JSON.parse;JSON.parse=(text,reviver)=>nativeParse(text,reviver?((key,value)=>reviver(key,value)):undefined);
// A browser without reviver source context still has the bounded token walk.
try {
 assert.equal(receiptAssessment(genuine, {before:'match',after:'match'}).accepted, true);
 assert.equal(outcomeGoal(outcome('{"n":1.0}'),selector('/n',['int','1'])), false);
 assert.equal(outcomeGoal(outcome('9007199254740993'),selector('',['int','9007199254740993'])), true);
 checks += 3;
} finally { JSON.parse = nativeParse; }

const combined = {kind: 'successful-exit', stdout_checks: [
 {pointer: '/records', expected: ['int', '9']},
 {pointer: '/totals/0', expected: ['int', '3370']},
]};
for (const [raw, match] of [
 ['{"records":9,"totals":[3370],"extra":null}',true],
 ['{"records":9.0,"totals":[3370]}',false],
 ['{"records":9,"totals":[3370.0]}',false],
 ['{"records":9}',false],
 ['{"records":8,"records":9,"totals":[3370]}',false],
 ['{"records":9,"totals":[3370],"extra":1e400}',false],
]) {
 assert.equal(outcomeGoal(outcome(raw), combined), match);
 checks++;
}
// The selected scalar is shallow even when its document contains deep trees.
const hashes = {before: 'match', after: 'match'};
for (const depth of [99, 100, 101, 500]) {
 const tree = '['.repeat(depth) + '0' + ']'.repeat(depth);
 const correct = '{"tree":' + tree + ',"records":9,"totals":[3370]}';
 const wrong = '{"records":9.0,"totals":[3370],"tree":' + tree + '}';
 assert.equal(outcomeGoal(outcome(correct), combined), true);
 assert.equal(outcomeGoal(outcome(wrong), combined), false);
 assert.equal(outcomeGoal(outcome(correct), selector('/tree' + '/0'.repeat(depth), ['int', '0'])), true);
 const pair = structuredClone(genuine);
 pair.selector = combined;
 pair.artifacts.before.text = outcome(wrong);
 pair.artifacts.after.text = outcome(correct);
 assert.equal(receiptAssessment(pair, hashes).accepted, true);
 [pair.artifacts.before, pair.artifacts.after] = [pair.artifacts.after, pair.artifacts.before];
 assert.equal(receiptAssessment(pair, hashes).contradictory, true);
 checks += 5;
}
// Unavailable parsing on either side must never turn into a false predicate
// (including a false original that would wrongly justify acceptance).
for (const side of ['before', 'after']) {
 const before = '{"records":8,"totals":[3370]}', after = '{"records":9,"totals":[3370]}';
 const pair = structuredClone(genuine);
 pair.selector = combined;
 pair.artifacts.before.text = outcome(before);
 pair.artifacts.after.text = outcome(after);
 const unavailable = side === 'before' ? before : after;
 try {
  JSON.parse = (text, ...rest) => {
   if (text === unavailable) throw new RangeError('Test reader limit');
   return nativeParse(text, ...rest);
  };
  assert.equal(outcomeGoal(outcome(unavailable), combined), null);
  assert.deepEqual(receiptAssessment(pair, hashes), {
   accepted:false, contradictory:false, downloadAfter:false, goalUnavailable:true,
  });
  checks += 2;
 } finally { JSON.parse = nativeParse; }
}

assert.match(selectorText(combined), /records = 9 .*totals\/0 = 3370/);
assert.equal(outcomeGoal(outcome('9'),selector('',['int','9'])),true);
assert.equal(outcomeGoal(outcome('9.0'),selector('',['int','9'])),false);
assert.throws(() => selectorText({...combined, stdout_checks:[combined.stdout_checks[0],combined.stdout_checks[0]]}));
assert.throws(() => selectorText({...combined, stdout_pointer:null, stdout_expected:null}));
checks += 5;
if(process.argv[2]){const real=JSON.parse(fs.readFileSync(process.argv[2]));validatePayload(real);for(const r of real.experiments.filter(x=>x.selector.kind==='successful-exit')){for(const side of ['before','after'])assert.equal(await hashText(r.artifacts[side].text),r.artifacts[side].sha256);assert.equal(receiptAssessment(r,{before:'match',after:'match'}).accepted,true);checks+=3;}}
for(const url of [new URL('./demo.json',import.meta.url),new URL('./recorded-proof.html',import.meta.url),new URL('../../docs/demo.json',import.meta.url),new URL('../../docs/failure-evidence.json',import.meta.url)]){assert(!/(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+\//.test(fs.readFileSync(url,'utf8')));checks++;}
const publishedRecord=JSON.parse(fs.readFileSync(new URL('./demo.json',import.meta.url)));
assert.deepEqual(JSON.parse(fs.readFileSync(new URL('../../docs/demo.json',import.meta.url))),publishedRecord);checks++;
const portableHtml=fs.readFileSync(new URL('./recorded-proof.html',import.meta.url),'utf8');
const embedded=portableHtml.match(/<script id="embedded-record" type="application\/json">([^]*?)<\/script>/);
assert(embedded);assert.deepEqual(JSON.parse(embedded[1]),publishedRecord);checks+=2;
const publicCsv=JSON.parse(fs.readFileSync(new URL('./demo.json',import.meta.url))).experiments.find(e=>e.id==='__main__-1');
assert.equal(await hashText(publicCsv.artifacts.before.text),publicCsv.artifacts.before.sha256);checks++;
assert.deepEqual(JSON.parse(publicCsv.artifacts.before.text).exception,publicCsv.changes.find(c=>c.path==='/exception').before);checks++;
assert.equal(receiptAssessment(publicCsv,{before:'match',after:'match'}).accepted,true);checks++;
console.log(`${checks} failure viewer controls passed, including exact integer/float distinction, negative zero, unsafe integer tokens and actual exit-goal gating.`);
