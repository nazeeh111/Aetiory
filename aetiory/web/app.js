// Original Aetiory evidence viewer. MIT. No source execution or remote services.
const MAX_BYTES=8*1024*1024, MAX_ARTIFACT=1024*1024;
const statuses=new Set(['accepted','no_effect','refused','partial']);
const guardDefinitions=[['plain_observed_equal','Plain and observed output agree','Instrumenting the program preserved its original output.'],['parent_matches_original','Paired parent matches the original','The unchanged branch reproduced the complete baseline outcome or artifact.'],['selected_changed','Selected result changed','The selected exit goal, anchored element or parsed path changed.'],['source_inputs_preserved','Source and declared inputs preserved','The experiment did not edit the original source or inputs.'],['fresh_undo_equal','Fresh unchanged replay agrees','A fresh original run reproduced the baseline bytes.'],['child_reaped','Native child finished and was reaped','The child process was collected after the experiment.']];
function string(v,n,max=100000){if(typeof v!=='string'||v.length>max)throw Error(`${n} must be bounded text.`);return v;}
function object(v,n){if(!v||typeof v!=='object'||Array.isArray(v))throw Error(`${n} must be an object.`);return v;}
function boundedValue(v,depth=0){if(depth>40)throw Error('Record nesting exceeds 40 levels.');if(v===null||typeof v==='boolean'||typeof v==='string')return;if(typeof v==='number'){if(!Number.isFinite(v))throw Error('Nonfinite numbers are unsupported.');if(Number.isInteger(v)&&!Number.isSafeInteger(v))throw Error('Record contains an integer outside the browser-safe range; inspect the original record with the native tools.');return;}if(typeof v!=='object')throw Error('Unsupported JSON value.');const values=Array.isArray(v)?v:Object.values(v);if(values.length>4096)throw Error('A record collection exceeds 4096 items.');for(const x of values)boundedValue(x,depth+1);}
export function validatePayload(payload){
 object(payload,'Experiment record');boundedValue(payload);if(payload.schema!=='experiment-view/1')throw Error('Expected experiment-view/1.');
 if(!Array.isArray(payload.experiments)||payload.experiments.length<1||payload.experiments.length>12)throw Error('Provide 1–12 experiments.');
 const ids=new Set();
 for(const e of payload.experiments){object(e,'Experiment');string(e.id,'Experiment identity',120);if(ids.has(e.id))throw Error('Experiment identities must be unique.');ids.add(e.id);string(e.title,'Title',300);string(e.summary,'Summary',2000);if(!statuses.has(e.status))throw Error('Unsupported experiment status.');if(!['recorded','imported'].includes(e.mode))throw Error('Unsupported evidence mode.');
  const s=object(e.selector,'Selector');if(!['html-id-following-element-sibling','literal-json-pointer','json-pointer','successful-exit'].includes(s.kind))throw Error('Unsupported semantic selector.');if(s.kind==='html-id-following-element-sibling'){string(s.id,'Element identity',300);if(!Number.isInteger(s.sibling)||s.sibling<0||s.sibling>16)throw Error('Element sibling must be 0–16.');}else if(s.kind==='successful-exit'){stdoutChecks(s);}else{string(s.pointer,'Parsed path',2048);if(s.pointer!==''&&!s.pointer.startsWith('/'))throw Error('Parsed path must be a JSON pointer.');}
  const a=object(e.artifacts,'Artifacts');for(const key of ['before','after']){if(a[key]===null&&key==='after')continue;const v=object(a[key],key+' artifact');string(v.text,key+' output',MAX_ARTIFACT);string(v.media_type,'Media type',100);if(v.sha256!==null&&!/^[a-fA-F0-9]{64}$/.test(v.sha256))throw Error('Artifact SHA256 must have 64 hexadecimal digits.');}
  if(e.event!==null){const ev=object(e.event,'Return event');if(!Number.isSafeInteger(ev.id)||ev.id<0)throw Error('Invalid return event identity.');string(ev.site,'Return site',100);if(!Number.isSafeInteger(ev.occurrence)||ev.occurrence<1)throw Error('Invalid return occurrence.');if(!Array.isArray(ev.ancestry)||ev.ancestry.length>96)throw Error('Invalid observed ancestry.');for(const frame of ev.ancestry){object(frame,'Call frame');string(frame.function,'Function',300);if(!Number.isSafeInteger(frame.line)||frame.line<1)throw Error('Invalid observed source line.');}for(const key of ['portable_expected','portable_replacement','args_preview'])if(ev[key]!==undefined)boundedValue(ev[key]);for(const key of ['prefix_before','value_hash'])if(ev[key]!==null&&!/^[a-fA-F0-9]{64}$/.test(ev[key]))throw Error('Invalid return identity hash.');}
  if(e.source!==null){const source=object(e.source,'Source');string(source.name,'Source name',500);string(source.text,'Source context',100000);if(!Number.isSafeInteger(source.start_line)||source.start_line<1)throw Error('Invalid source context line.');if(source.sha256!==null&&!/^[a-fA-F0-9]{64}$/.test(source.sha256))throw Error('Invalid source identity.');}
  if(!Array.isArray(e.changes)||e.changes.length>512)throw Error('At most 512 changed fields may be displayed.');for(const c of e.changes){object(c,'Changed field');string(c.path,'Changed location',2048);if(typeof c.selected!=='boolean')throw Error('Changed field needs an explicit selected flag.');boundedValue(c.before);boundedValue(c.after);if(c.before===undefined||c.after===undefined)throw Error('Changed values are required.');}
  const g=object(e.guards,'Guard receipt');for(const [name] of guardDefinitions)if(![true,false,null].includes(g[name]))throw Error('Guard results must be true, false or null.');
  for(const key of ['limitations','provenance']){if(!Array.isArray(e[key])||e[key].length>40)throw Error('Invalid '+key);for(const v of e[key])string(v,key,4000);}
 }
 return payload;
}
// JSON.parse validates syntax first. This second bounded walk associates each
// number token with its container so 1, 1.0 and nested values remain distinct.
const STREAM_BYTES = 131072;
let recordNumbers = new WeakMap();
export function parseRecord(text, boxNumbers = false) {
 if (boxNumbers && new TextEncoder().encode(text).length > STREAM_BYTES) {
  throw new RangeError('Captured stdout exceeds 128 KiB.');
 }
 const value = JSON.parse(text);
 const numbers = new WeakMap();
 const primitive = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null/y;
 let position = 0;
 function whitespace() { while (position < text.length && /\s/.test(text[position])) position++; }
 function readString() {
  const start = position++;
  while (position < text.length) {
   if (text[position] === '\\') { position += 2; continue; }
   if (text[position++] === '"') return JSON.parse(text.slice(start, position));
  }
  throw Error('Invalid string.');
 }
 // The outer record has a presentation depth bound. Stdout already has a
 // 128 KiB byte limit. Walk it iteratively so an unrelated subtree cannot
 // consume the reader's call stack or the selected value comparison budget.
 const root = [value];
 const frames = [{container: root}];
 while (frames.length) {
  const frame = frames[frames.length - 1];
  const parent = frame.container;
  let key = 0;
  whitespace();
  if (!frame.close) {
   frames.pop(); // synthetic root for a top-level numeric token
  } else {
   if (text[position] === frame.close) { position++; frames.pop(); continue; }
   if (frame.index) { position++; whitespace(); } // comma, validated by JSON.parse
   key = frame.index++;
   if (frame.keys) {
    key = readString();
    if (frame.keys.has(key)) throw new SyntaxError('Duplicate record keys are unsupported.');
    frame.keys.add(key);
    whitespace(); position++; whitespace();
   }
  }
  if (!boxNumbers && frames.length > 40) throw new RangeError('Record nesting exceeds the supported limit.');
  const next = text[position], current = parent[key];
  if (next === '"') { readString(); continue; }
  if (next === '{' || next === '[') {
   // A repeated name can shadow an earlier container in JSON.parse's result.
   if (!current || typeof current !== 'object' || Array.isArray(current) !== (next === '[')) {
    throw new SyntaxError('Duplicate record keys are unsupported.');
   }
   position++;
   frames.push({container: current, index: 0, close: next === '{' ? '}' : ']',
                keys: next === '{' ? new Set() : null});
   continue;
  }
  primitive.lastIndex = position;
  const match = primitive.exec(text);
  if (!match) throw new SyntaxError('Invalid record value.');
  position = primitive.lastIndex;
  if (typeof current !== 'number') continue;
  if (boxNumbers) {
   if (/[.eE]/.test(match[0]) && !Number.isFinite(current)) throw new SyntaxError('Nonfinite stdout value.');
   const boxed = {};
   numbers.set(boxed, match[0]); // preserve exact integer digits and float syntax
   parent[key] = boxed;
  } else {
   let tokens = numbers.get(parent);
   if (!tokens) { tokens = new Map(); numbers.set(parent, tokens); }
   tokens.set(String(key), match[0]);
  }
 }
 return {value: root[0], numbers};
}
function numberToken(parent, key, value) {
 return recordNumbers.get(parent)?.get(String(key)) ?? JSON.stringify(value);
}
function semanticValue(value, parent, key) {
 if (typeof value === 'number') {
  const token = numberToken(parent, key, value);
  return ['number', /[.eE]/.test(token) ? 'float' : 'int', value];
 }
 if (Array.isArray(value)) return ['list', value.map((item, index) => semanticValue(item, value, index))];
 if (value && typeof value === 'object') return ['object', Object.keys(value).sort().map(name => [name, semanticValue(value[name], value, name)])];
 return [typeof value, value];
}
function exactJSON(value, parent, key) {
 if (typeof value === 'number') return numberToken(parent, key, value);
 if (Array.isArray(value)) return '[' + value.map((item, index) => exactJSON(item, value, index)).join(', ') + ']';
 if (value && typeof value === 'object') return '{' + Object.keys(value).map(name => JSON.stringify(name) + ': ' + exactJSON(value[name], value, name)).join(', ') + '}';
 return JSON.stringify(value);
}
// The bounded token walk preserves numeric types even without JSON reviver context.
function pythonFloatHex(v){const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,v);const bits=view.getBigUint64(0);const sign=(bits>>63n)===1n?'-':'',exp=Number((bits>>52n)&2047n),fraction=(bits&((1n<<52n)-1n)).toString(16).padStart(13,'0');if(exp===0&&fraction==='0000000000000')return sign+'0x0.0p+0';const power=exp===0?-1022:exp-1023;return sign+'0x'+(exp===0?'0':'1')+'.'+fraction+'p'+(power>=0?'+':'')+power;}
function floatHex(text){if(typeof text!=='string'||!/^[-]?0x[01]\.[0-9a-f]+p[+-]\d+$/.test(text))throw Error('Invalid typed float goal.');const [fraction,exponent]=text.split('p');const value=Number.parseInt(fraction.replace('-','').slice(2).replace('.',''),16)*2**(Number(exponent)-4*(fraction.split('.')[1].length))*(text.startsWith('-')?-1:1);if(!Number.isFinite(value)||pythonFloatHex(value)!==text)throw Error('Noncanonical typed float.');return value;}
function typedEqual(value,expected,numbers){
 if(!Array.isArray(expected))throw Error('Invalid typed goal.');const [kind,data]=expected;
 if(kind==='none')return expected.length===1&&value===null;
 if(kind==='bool'||kind==='str')return expected.length===2&&typeof value===(kind==='bool'?'boolean':'string')&&value===data;
 if(kind==='int'||kind==='float'){if(expected.length!==2||!numbers.has(value))return false;const token=numbers.get(value);if(kind==='int'){if(typeof data!=='string'||!/^-?(0|[1-9][0-9]*)$/.test(data))throw Error('Invalid typed integer.');return /^-?(0|[1-9][0-9]*)$/.test(token)&&BigInt(token)===BigInt(data);}return /[.eE]/.test(token)&&Number(token)===floatHex(data);}
 if(kind==='list'){return expected.length===2&&Array.isArray(data)&&Array.isArray(value)&&value.length===data.length&&value.every((v,i)=>typedEqual(v,data[i],numbers));}
 if(kind==='dict'){if(expected.length!==2||!Array.isArray(data)||!value||typeof value!=='object'||Array.isArray(value)||numbers.has(value))return false;const keys=Object.keys(value);if(!data.every(pair=>Array.isArray(pair)&&pair.length===2&&Array.isArray(pair[0])&&pair[0].length===2&&pair[0][0]==='str'&&typeof pair[0][1]==='string')||new Set(data.map(pair=>pair[0][1])).size!==data.length)return false;return keys.length===data.length&&data.every(pair=>Array.isArray(pair)&&pair.length===2&&Array.isArray(pair[0])&&pair[0][0]==='str'&&Object.hasOwn(value,pair[0][1])&&typedEqual(value[pair[0][1]],pair[1],numbers));}
 throw Error('Unsupported typed JSON goal.');
}
export function validOutcome(o){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).sort().join(',')!=='exception,exit_code,kind,schema,stderr,stdout'||o.schema!=='target-outcome/1'||!['exit','exception'].includes(o.kind)||!Number.isInteger(o.exit_code)||o.exit_code<0||o.exit_code>255)return false;
 for(const stream of ['stdout','stderr'])if(typeof o[stream]!=='string'||new TextEncoder().encode(o[stream]).length>STREAM_BYTES)return false;
 if(o.kind==='exit')return o.exception===null;
 const e=o.exception;if(o.exit_code!==1||!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).sort().join(',')!=='frames,message,type'||typeof e.type!=='string'||e.type.length>4096||typeof e.message!=='string'||e.message.length>4096||!Array.isArray(e.frames)||e.frames.length>64)return false;
 return e.frames.every(f=>f&&typeof f==='object'&&!Array.isArray(f)&&Object.keys(f).sort().join(',')==='file,function,line'&&typeof f.file==='string'&&f.file.length<=4096&&typeof f.function==='string'&&f.function.length<=4096&&Number.isSafeInteger(f.line)&&f.line>=1);
}
function stdoutChecks(selector) {
 let checks;
 if (Object.hasOwn(selector, 'stdout_checks')) {
  checks = selector.stdout_checks;
  if (!Array.isArray(checks) || checks.length < 2 || checks.length > 16 ||
      Object.hasOwn(selector, 'stdout_pointer') || Object.hasOwn(selector, 'stdout_expected')) {
   throw Error('Use a single stdout goal format with up to 16 checks.');
  }
 } else {
  if (selector.stdout_pointer === null && selector.stdout_expected === null) return [];
  checks = [{pointer: selector.stdout_pointer, expected: selector.stdout_expected}];
 }
 const paths = new Set();
 for (const check of checks) {
  object(check, 'Stdout check');
  const path = string(check.pointer, 'Stdout parsed path', 2048);
  if (Object.keys(check).length !== 2 || !Array.isArray(check.expected) || paths.has(path)) {
   throw Error('Each stdout check needs a unique pointer and a typed expected value.');
  }
  paths.add(path);
 }
 return checks;
}

function matchesPointer(value, {pointer, expected}, numbers) {
 if (pointer !== '' && !pointer.startsWith('/')) return false;
 for (const raw of pointer === '' ? [] : pointer.slice(1).split('/')) {
  if (/~(?![01])/.test(raw)) return false;
  const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
  if (Array.isArray(value) && !/^(0|[1-9][0-9]*)$/.test(key)) return false;
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return false;
  value = value[key];
 }
 return typedEqual(value, expected, numbers);
}

export function outcomeGoal(text, selector) {
 try {
  const outcome = parseRecord(text).value;
  if (!validOutcome(outcome)) return null;
  if (outcome.kind !== 'exit' || outcome.exit_code !== 0) return false;
  const checks = stdoutChecks(selector);
  if (!checks.length) return true;
  let parsed;
  try { parsed = parseRecord(outcome.stdout, true); }
  catch (error) {
   // A malformed document fails the condition. A reader limitation is unknown.
   return error instanceof SyntaxError ? false : null;
  }
  return checks.every(check => matchesPointer(parsed.value, check, parsed.numbers));
 } catch { return null; }
}
function outcomeAssessment(e){if(e.selector.kind!=='successful-exit')return true;if(!e.artifacts.after)return false;try{if(!validOutcome(JSON.parse(e.artifacts.before.text))||!validOutcome(JSON.parse(e.artifacts.after.text)))return false;const before=outcomeGoal(e.artifacts.before.text,e.selector),after=outcomeGoal(e.artifacts.after.text,e.selector);if(before===null||after===null)return null;return before===false&&after===true;}catch(error){return error instanceof SyntaxError?false:null;}}
export function receiptAssessment(e,hashes){const allGuards=guardDefinitions.every(([key])=>e.guards[key]===true);const hashesMatch=hashes.before==='match'&&hashes.after==='match';const retainedChange=e.changes.some(c=>c.selected&&JSON.stringify(semanticValue(c.before,c,'before'))!==JSON.stringify(semanticValue(c.after,c,'after')));const goal=outcomeAssessment(e);const retainedReturn=e.event!==null&&e.event.portable_expected!==undefined&&e.event.portable_replacement!==undefined;return{...(goal===null?{goalUnavailable:true}:{}),accepted:e.status==='accepted'&&allGuards&&hashesMatch&&retainedChange&&retainedReturn&&goal===true,contradictory:e.status==='accepted'&&(guardDefinitions.some(([key])=>e.guards[key]===false)||!retainedChange||!retainedReturn||goal===false),downloadAfter:['accepted','no_effect'].includes(e.status)&&hashes.after==='match'&&goal===true};}
export function valueText(v,parent=null,key=''){return typeof v==='string'?v:exactJSON(v,parent,key);}
function typedGoalText(p){const [kind,value]=p;if(kind==='none')return 'null';if(kind==='int')return value+' (integer)';if(kind==='float')return String(floatHex(value))+' (decimal)';if(kind==='list')return '['+value.map(typedGoalText).join(', ')+']';if(kind==='dict')return '{'+value.map(([k,v])=>JSON.stringify(k[1])+': '+typedGoalText(v)).join(', ')+'}';return JSON.stringify(value);}
export function selectorText(s) {
 if (s.kind === 'successful-exit') {
  const goals = stdoutChecks(s).map(c => (c.pointer || '(whole document)') + ' = ' + typedGoalText(c.expected));
  return 'Exit 0' + (goals.length ? ' · stdout ' + goals.join(' · ') : '');
 }
 return s.kind==='html-id-following-element-sibling'?(s.sibling===0?`#${s.id} (element)`:`#${s.id} → element sibling ${s.sibling}`):s.pointer||'/ (root)';}
export async function hashText(text){if(!globalThis.crypto?.subtle)return null;const bytes=new TextEncoder().encode(text);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');}
const state={payload:null,experiment:null,row:0,revision:0,hashes:{before:'unknown',after:'unknown'},imported:false};
const $=id=>document.getElementById(id), set=(id,text)=>{$(id).textContent=text??'';};
function element(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function tag(id,text,kind=''){set(id,text);$(id).className='tag '+kind;}
function error(message){set('load-status',message);$('load-status').classList.add('error');}
function save(text,name,type){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=element('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);}
function filename(e,which){const extension=e.artifacts[which].media_type==='text/html'?'html':e.artifacts[which].media_type==='application/json'?'json':'txt';return `${e.id.replace(/[^a-zA-Z0-9_-]/g,'_')}-${which}.${extension}`;}
function snapshotContent(value){return Array.isArray(value.content)?value.content:value.children;}
function snapshot(value){return value&&typeof value==='object'&&!Array.isArray(value)&&['td','span'].includes(value.tag)&&Array.isArray(snapshotContent(value));}
function snapshotSegments(value,kind='plain'){if(typeof value==='string')return[{text:value,kind}];if(!snapshot(value))return[{text:valueText(value),kind:'plain'}];const attr=Array.isArray(value.attrs)?value.attrs.find(x=>Array.isArray(x)&&x[0]==='class'):null;const next=attr&&['diff_add','diff_sub','diff_chg'].includes(attr[1])?attr[1]:kind;return snapshotContent(value).flatMap(v=>snapshotSegments(v,next));}
function renderValue(id,value,parent,key){const node=$(id);if(!snapshot(value)){node.textContent=valueText(value,parent,key);return;}node.replaceChildren();for(const part of snapshotSegments(value))node.append(element('span',part.text,'diff-segment '+part.kind));}
function renderSelection(){const e=state.experiment;const c=e.changes[state.row];if(!c){set('selection-context',e.id+' / No retained changed field');set('before-value','No retained changed value.');set('after-value','No retained changed value.');tag('selected-tag','No field retained');set('effect-note','The record contains no accepted output change.');return;}set('selection-context',e.id+' / '+(c.path||'(root)')+' / '+(c.selected?'original target':'collateral'));renderValue('before-value',c.before,c,'before');renderValue('after-value',c.after,c,'after');tag('selected-tag',c.selected?'Original target':'Collateral field',c.selected?'good':'');const assessment=receiptAssessment(e,state.hashes);set('effect-note',assessment.accepted?(c.selected?'A recorded paired return experiment changed this selected result.':'This additional output change was retained as collateral from the same recorded experiment.'):'These are recorded values. An accepted effect is not established by the currently available guard and byte checks.');for(const row of $('changes').children)row.classList.toggle('active',Number(row.dataset.index)===state.row);}
function renderReceipt(){const e=state.experiment;const assessment=receiptAssessment(e,state.hashes);const imported=state.imported||e.mode==='imported';let heading,label,kind='';if(assessment.contradictory){heading='The receipt contradicts its accepted status.';label='CONTRADICTORY RECORD';kind='bad';}else if(assessment.goalUnavailable){heading='This reader could not check the recorded outcome. Recheck the original run locally.';label='CHECK UNAVAILABLE';}else if(assessment.accepted){heading='The recorded effect has its required guards.';label=imported?'UNAUTHENTICATED IMPORT':'RECORDED ACCEPTED EFFECT';kind='good';}else{heading=e.status==='no_effect'?'No selected effect was recorded.':e.status==='refused'?'This experiment was refused.':e.status==='partial'?'This is an incomplete experiment.':'Required checks are missing or unavailable.';label=e.status.toUpperCase().replace('_',' ');}
 set('receipt-heading',heading);tag('status-label',label,kind);set('integrity-note',`Output bytes: original ${state.hashes.before}; alternate ${state.hashes.after}. Matching hashes check record consistency, not authenticity or a fresh execution.`);
 $('guards').replaceChildren();for(const [key,label,detail] of guardDefinitions){const result=e.guards[key];const li=element('li');const symbol=element('span',result===true?'✓':result===false?'×':'?', 'guard-symbol '+(result===true?'pass':result===false?'fail':''));const copy=element('div',label+' · '+(result===true?'recorded pass':result===false?'recorded fail':'not retained'));copy.append(element('small',detail));li.append(symbol,copy);$('guards').append(li);}
 $('download-before').disabled=state.hashes.before!=='match';$('download-after').disabled=!assessment.downloadAfter;renderSelection();
}
function renderOutcome(e){const panel=$('outcome-panel');if(!panel)return;panel.hidden=e.selector.kind!=='successful-exit';if(panel.hidden)return;for(const side of ['before','after']){let outcome;try{outcome=JSON.parse(e.artifacts[side]?.text??'null');}catch{outcome=null;}set('outcome-'+side,outcome?`${outcome.kind==='exception'?'Exception':'Exit'} · code ${outcome.exit_code}`:'No outcome retained');set('exception-'+side,outcome?.exception?outcome.exception.type+': '+outcome.exception.message:'No uncaught exception');set('stdout-'+side,outcome?.stdout||'(empty stdout)');set('stderr-'+side,outcome?.stderr||'(empty stderr)');}const count = stdoutChecks(e.selector).length;
 set('goal-note', count
  ? 'One exit-zero run must match ' + (count === 1 ? 'the typed stdout value.' : 'all ' + count + ' typed stdout values.')
  : 'Only exit 0 was requested. Check the application output separately.');
}
function renderCase(){const e=state.experiment;renderOutcome(e);$('case-link').hidden=state.imported||e.mode==='imported';$('case-link').href='?case='+encodeURIComponent(e.id)+'#workspace';set('case-title',e.title);set('case-summary',e.summary);tag('mode-label',state.imported||e.mode==='imported'?'IMPORTED · NOT AUTHENTICATED':'RECORDED PROOF');set('selector',selectorText(e.selector));$('changes').replaceChildren();e.changes.forEach((c,index)=>{const tr=element('tr');tr.dataset.index=String(index);const location=element('td');const b=element('button',c.path);b.type='button';b.setAttribute('aria-label','Inspect '+c.path);b.onclick=()=>{state.row=index;renderSelection();};location.append(b);tr.append(location,element('td',short(c.before,c,'before')),element('td',short(c.after,c,'after')));$('changes').append(tr);});set('change-note',e.changes.length?`${e.changes.length} retained changed field${e.changes.length===1?'':'s'}. The selected flag is the original target; other changes are collateral.`:'No changed fields retained. This is not an accepted effect.');
 const event=e.event;tag('event-id',event?`EVENT ${event.id} / OCCURRENCE ${event.occurrence}`:'No retained event');set('return-site',event?`${event.ancestry[0]?.function??'Observed return'} · ${event.site}`:'Return not available');set('expected',event?valueText(event.portable_expected,event,'portable_expected'):'Not retained');set('replacement',event?valueText(event.portable_replacement,event,'portable_replacement'):'Not retained');set('argument-note',event?.args_preview!==undefined?'Argument preview: '+valueText(event.args_preview,event,'args_preview'):'Arguments were not retained in this record. The observed return and call path are shown below.');set('value-hash',event?.value_hash??'Not retained');set('prefix-hash',event?.prefix_before??'Not retained');set('source-name',e.source?.name??'Source not retained');set('source',e.source?e.source.text.split('\n').map((line,i)=>`${String(e.source.start_line+i).padStart(5)}  ${line}`).join('\n'):'No source excerpt retained.');set('source-identity',e.source?'Whole source identity (excerpt shown): '+(e.source.sha256??'not retained'):'');
 $('ancestry').replaceChildren();for(const frame of event?.ancestry??[]){const li=element('li');li.append(element('code',frame.function),element('span',`Observed line ${frame.line}${frame.first_line?' · starts at '+frame.first_line:''}`));$('ancestry').append(li);}set('path-count',`${event?.ancestry.length??0} recorded frames`);$('limitations').replaceChildren(...e.limitations.map(x=>element('li',x)));$('provenance').replaceChildren(...e.provenance.map(x=>element('li',x)));$('output-choice').value='before';set('complete-output',e.artifacts.before.text);set('record',exactJSON(e));for(const b of $('cases').children)b.setAttribute('aria-pressed',String(b.dataset.id===e.id));renderReceipt();
}
function short(value,parent,key){let t=valueText(value,parent,key);if(snapshot(value)){const parts=snapshotSegments(value);const kinds=[...new Set(parts.map(x=>x.kind).filter(x=>x!=='plain'))].map(x=>({diff_add:'Added highlight',diff_sub:'Removed highlight',diff_chg:'Changed highlight'})[x]);t=kinds.join(', ')+' · '+parts.map(x=>x.text).join('').trim();}return t.length>160?t.slice(0,157)+'…':t;}
async function choose(id){const e=state.payload.experiments.find(x=>x.id===id);if(!e)return;const revision=++state.revision;state.experiment=e;state.row=Math.max(0,e.changes.findIndex(c=>c.selected));state.hashes={before:'checking',after:e.artifacts.after?'checking':'not retained'};renderCase();for(const side of ['before','after']){const a=e.artifacts[side];if(!a)continue;const digest=await hashText(a.text);if(revision!==state.revision)return;state.hashes[side]=!digest?'unavailable':!a.sha256?'identity not retained':digest===a.sha256.toLowerCase()?'match':'MISMATCH';}if(revision!==state.revision)return;renderReceipt();set('load-status','Evidence loaded. No source was executed. '+(state.imported?'This is an unauthenticated imported record.':'This page explores recorded paired executions.'));}
function load(parsed,imported,raw){const payload=parsed.value;validatePayload(payload);recordNumbers=parsed.numbers;state.raw=raw;state.payload=payload;state.imported=imported;$('load-status').classList.remove('error');$('cases').replaceChildren();for(const e of payload.experiments){const b=element('button',e.title,'case-button');b.type='button';b.dataset.id=e.id;b.setAttribute('aria-pressed','false');b.onclick=()=>{choose(e.id).catch(x=>error(x.message));};$('cases').append(b);}$('workspace').hidden=false;$('export-view').disabled=false;const requested=new URLSearchParams(globalThis.location?.search??'').get('case');const selected=payload.experiments.find(e=>e.id===requested)??payload.experiments[0];choose(selected.id).catch(x=>error(x.message));}
export function boot(){
 $('open-record').onclick=()=>$('import-file').click();
 $('import-file').onchange=async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>MAX_BYTES)throw Error('Experiment files are limited to 8 MiB.');const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)throw Error('UTF-8 byte order marks are unsupported.');const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);load(parseRecord(text),true,text);}catch(e){error('Import refused: '+e.message+' The prior experiment remains visible.');}finally{event.target.value='';}};
 $('export-view').onclick=()=>{if(state.payload)save(state.raw,'aetiory-experiment.json','application/json');};
 $('output-choice').onchange=()=>{const a=state.experiment?.artifacts[$('output-choice').value];set('complete-output',a?.text??'No alternate output was retained.');};
 for(const [id,side]of[['download-before','before'],['download-after','after']])$(id).onclick=()=>{if($(id).disabled||state.hashes[side]!=='match')return;const e=state.experiment;save(e.artifacts[side].text,filename(e,side),e.artifacts[side].media_type);};
 const consume=text=>{if(new TextEncoder().encode(text).length>MAX_BYTES)throw Error('Recorded data exceeds 8 MiB.');load(parseRecord(text),false,text);};
 const embedded=$('embedded-record');
 if(embedded){try{consume(embedded.textContent);}catch(e){error(e.message+' Open an experiment-view/1 JSON file to inspect local evidence.');}return;}
 fetch('demo.json',{cache:'no-cache',credentials:'omit'}).then(r=>{if(!r.ok)throw Error('Recorded data is unavailable.');const length=Number(r.headers.get('content-length'));if(length>MAX_BYTES)throw Error('Recorded data exceeds 8 MiB.');return r.text();}).then(consume).catch(e=>error(e.message+' Open an experiment-view/1 JSON file to inspect local evidence.'));
}
if(typeof document!=='undefined')boot();
