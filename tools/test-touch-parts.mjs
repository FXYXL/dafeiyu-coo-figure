/** Run actual kit/host/World closures in isolation. Never writes an installed Coo. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';

const engine=path.resolve(process.argv[2]||'');
if(!process.argv[2])throw Error('Pass a patched engine directory (read-only).');
const pack=path.resolve(import.meta.dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(pack,'figure.json'),'utf8'));
const kit=fs.readFileSync(path.join(pack,'runtime/kit/body.js'),'utf8');
const host=fs.readFileSync(path.join(engine,'web/body-host.js'),'utf8');
const world=fs.readFileSync(path.join(engine,'src/world.ts'),'utf8');
const text=fs.readFileSync(path.join(engine,'src/model-text.ts'),'utf8');
const checks=[];
function closure(source,begin,end){const a=source.indexOf(begin),b=source.indexOf(end,a+begin.length);assert(a>=0&&b>a,'Missing closure '+begin);return source.slice(a,b);}
function evaluate(source,context={}){vm.createContext(context);vm.runInContext(source,context);return context;}
const plain=x=>JSON.parse(JSON.stringify(x));
const typescript=source=>stripTypeScriptTypes(source,{mode:'strip'}).replace(/^export /gm,'');
const native=world.includes('manifest.parts.some(');
const models=evaluate(typescript(text)+'\nglobalThis.models=MODEL_TEXT;').models;
const sanitize=host.includes('export function readTouch(d) {')
  ? evaluate(closure(host,'export function readTouch(d) {','\n}\n').replace('export ','')+'\n}\nglobalThis.read=readTouch;').read
  : d=>d;
const expected=['head','face','hand','chest','belly','skirt','legs','tail','body'];
assert.deepEqual(manifest.parts.map(p=>p.id),expected);
assert(manifest.parts.every(p=>p.name.zh&&p.name.en));
// Use the official parser's actual field validation, not a copy of its regular expression.
const packs=fs.readFileSync(path.join(engine,'src/packs.ts'),'utf8');
if(packs.includes('function readParts(')){
  const names=closure(packs,'function readParts(','\n}\n')+'\n}';
  const partId=packs.match(/^const PART_ID = .+;$/m)?.[0];assert(partId);
  const parser=evaluate(typescript(partId+'\n'+names)+'\nglobalThis.read=readParts;',{
    namesOf:x=>x&&typeof x==='object'&&Object.values(x).every(v=>typeof v==='string')?x:undefined,
  }).read;
  const t={partsNotArray:'not-array',badPart:i=>'bad-'+i};
  assert.deepEqual(plain(parser(manifest.parts,t)),manifest.parts);
  assert.equal(typeof parser([...manifest.parts,manifest.parts[0]],t),'string');
  assert.equal(typeof parser([{id:'head'}],t),'string');
}
checks.push('nine localized part declarations accepted; duplicate/missing names rejected');

// Real pointerUp and zoneAt, with only stage/DOM dependencies substituted.
const zoneSource=closure(kit,'  function zoneAt(p) {','\n  /**');
const upSource=closure(kit,'  function pointerUp(p) {','\n  /**');
function tap(zone,{mode='idle',x=80,rua=false,held=100}={}){
  const events=[],reactions=[],sounds=[];
  const pet={mode,sqv:0,nextAt:0,xf:{kx:1,ky:1}};
  const c={pet,press:{t:0},ruaDown:rua,T:2,Image:class {set src(v){}},
    custom:{touchZones:()=>zone?[{id:zone,x,y:80,rx:10,ry:10}]:[],poke:(...args)=>reactions.push(args)},
    S:1,now:p=>p.t,toStage:(x,y)=>({x,y}),endRua:()=>events.push({kind:'rua-end'}),
    setMode:m=>{pet.mode=m;},play:(...args)=>sounds.push(args),onEvent:(kind,detail)=>events.push({kind,...detail}),
  };
  evaluate(zoneSource+'\n'+upSource+'\nglobalThis.up=pointerUp;',c);
  c.up({x,y:80,t:held});
  return {events:plain(events),reactions:plain(reactions),sounds:plain(sounds)};
}
const inputs=new Map();
for(const zone of expected){
  const result=tap(zone==='body'?null:zone);
  assert.deepEqual(result.reactions,[[zone,1]]);
  assert.equal(result.events.length,1);
  assert.deepEqual(result.events[0],{kind:'poke',part:zone,zone,side:1});
  inputs.set(zone,plain(sanitize(result.events[0])));
  assert.equal(inputs.get(zone).part,zone);
}
assert.deepEqual(tap('face',{x:180}).reactions,[['face',-1]]);
assert.deepEqual(tap('head',{held:500}).events,[]);
assert.deepEqual(tap('head',{mode:'dizzy'}).events,[]);
assert.deepEqual(tap('head',{rua:true}).events,[{kind:'rua-end'}]);
const sleeping=tap('tail',{mode:'sleep'});assert.equal(sleeping.events[0].woke,true);
assert.equal(sleeping.events[0].part,'tail');assert.deepEqual(sleeping.reactions,[['tail',1]]);
assert.equal(tap('head',{mode:'sit'}).events[0].woke,false);
checks.push('actual pointer release preserves all zones, fallback, reactions, left/right, sleep/sit wake and rua routing');
checks.push('all official parts survive actual host touch sanitizer');

const methods=closure(world,'  private onTouch(msg: PageMessage): void {','\n  /**');
const context=evaluate(typescript('class TouchProbe {\n'+methods+'\n}\nglobalThis.Probe=TouchProbe;'),{
  appendFileSync:()=>{},setTimeout:()=>1,clearTimeout:()=>{},TOUCH_MERGE_MS:2500,
  touchWakes:()=>false,pct:n=>n+'%',modelName:(names,id,lang)=>names[lang]??names.en??names.zh??id,
});
function deliver(language,messages,parts=manifest.parts){
  const outputs=[],probe=new context.Probe();
  Object.assign(probe,{cfg:{touch:{enabled:true}},language,userName:'Tester',t:models[language],
    currentPack:()=>({manifest:{parts}}),push:(...args)=>outputs.push({text:args[2],meta:args[4].meta}),
  });
  for(const msg of messages)probe.onTouch(msg);
  probe.flushTouch();return plain(outputs);
}
for(const language of ['zh','en']){
  for(const part of manifest.parts){
    const output=deliver(language,[inputs.get(part.id)]);
    assert.equal(output.length,1);
    if(native){
      assert.equal(output[0].meta.touch.part,part.id);
      assert.equal(output[0].text,models[language].touch(models[language].poked('Tester',1),part.name[language]));
    }else assert.equal(output[0].text,models[language].touch(models[language].poked('Tester',1,part.id)));
  }
  const repeated=deliver(language,[inputs.get('head'),inputs.get('head')]);
  assert.equal(repeated.length,1);assert.equal(repeated[0].meta.touch.count,2);
  if(native){
    const switched=deliver(language,[inputs.get('head'),inputs.get('tail')]);
    assert.equal(switched.length,2);
    assert.deepEqual(switched.map(x=>[x.meta.touch.part,x.meta.touch.count]),[['head',1],['tail',1]]);
    const invalid=deliver(language,[{...inputs.get('tail'),part:'untrusted'}]);
    assert.equal(invalid[0].meta.touch.part,undefined);
    assert.equal(invalid[0].text,models[language].touch(models[language].poked('Tester',1,'tail')));
    // Other packs that never declared parts retain zone text and do not gain trusted parts.
    const undeclared=deliver(language,[inputs.get('tail')],[]);
    assert.equal(undeclared[0].meta.touch.part,undefined);
    assert.equal(undeclared[0].text,models[language].touch(models[language].poked('Tester',1,'tail')));
  }
  const wake=deliver(language,[sanitize(sleeping.events[0])]);
  assert.equal(wake[0].meta.touch.woke,true);
  assert.equal(wake[0].text,models[language].touch(models[language].pokedAwake('Tester'),native?manifest.parts.find(p=>p.id==='tail').name[language]:undefined));
  const rua=deliver(language,[{kind:'rua-start',tier:0,seconds:0}]);
  assert.equal(rua[0].meta.touch.kind,'rua-start');assert.equal(rua[0].meta.touch.part,undefined);
}
checks.push('Chinese/English texts name the correct part exactly once; sleeping wake and rua remain intact');
checks.push('same-part taps merge; native parts separate cross-part taps; unknown/undeclared parts use legacy zone text');
console.log(JSON.stringify({passed:true,pack,engine,nativeParts:native,checks},null,2));
