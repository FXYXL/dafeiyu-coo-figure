/** Actual kit -> actual host reader -> actual World messages. Read-only engine input. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
const engine=path.resolve(process.argv[2]||'');
if(!process.argv[2])throw Error('Pass a patched engine directory.');
const pack=path.resolve(import.meta.dirname,'..');
const kit=fs.readFileSync(path.join(pack,'runtime/kit/body.js'),'utf8');
const host=fs.readFileSync(path.join(engine,'web/body-host.js'),'utf8');
const world=fs.readFileSync(path.join(engine,'src/world.ts'),'utf8');
const text=fs.readFileSync(path.join(engine,'src/model-text.ts'),'utf8');
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i,'Missing closure: '+a);return s.slice(i,j);};
const run=(s,c={})=>{vm.createContext(c);vm.runInContext(s,c);return c;};
const strip=s=>stripTypeScriptTypes(s,{mode:'strip'}).replace(/^export /gm,'');
const readerFor=s=>s.includes('export function readTouch(d) {')
  ?run(cut(s,'export function readTouch(d) {','\n}\n').replace('export ','')+'\n}\nglobalThis.read=readTouch;').read:d=>d;
const read=readerFor(host),native=host.includes('export function readTouch(d) {');
const models=run(strip(text)+'\nglobalThis.models=MODEL_TEXT;').models;
const methods=cut(world,'  private onTouch(msg: PageMessage): void {','\n  /**');
const Probe=run(strip('class Probe {\n'+methods+'\n}\nglobalThis.Probe=Probe;'),{
  appendFileSync:()=>{},setTimeout:()=>1,clearTimeout:()=>{},TOUCH_MERGE_MS:2500,
}).Probe;
const cases=[];
for(const duration of [2,5,12,24]){
  const events=[],c={pet:{xf:{kx:1,ky:1}},S:1,T:30,ruaDown:true,rua:null,ruaLast:{x:128,y:50,t:1000},ruaVel:{x:0,y:0},ruaTravel:0,ruaHeadTime:0,ruaDeepTime:0,ruaMax:0,ruaTier:0,ruaStillAt:0,ruaMelted:false,petCool:0,press:null,lastRuaAt:0,
    now:p=>p.t,zoneAt:()=> 'head',toStage:(x,y)=>({x,y}),custom:{touchZones:()=>[{id:'head',x:128,y:50,rx:50,ry:35}]},
    Image:class{set src(v){}},onEvent:(kind,detail)=>events.push(detail)};
  run(cut(kit,'  function stepRua(p) {','  function setMode(')+'\nglobalThis.move=stepRua;globalThis.end=endRua;',c);
  for(let i=1;i<=duration*50;i++)c.move({x:128+(i%2?10:-10),y:50,t:1000+i*20});
  c.end();
  const ending=events.at(-1),tier=duration>=20?3:duration>=8?2:duration>=3?1:0;
  assert.equal(ending.kind,'rua-end');assert.equal(ending.tier,tier);assert(Math.abs(ending.seconds-duration)<.2);
  assert(events.some(e=>e.kind==='rua-start'));
  if(tier)assert(events.some(e=>e.kind==='rua-tier'));
  if(duration>=12)assert(events.some(e=>e.kind==='rua-still'));
  for(const language of ['zh','en']){
    const messages=[],probe=new Probe(),m=models[language],u='Tester';
    Object.assign(probe,{touch:null,cfg:{touch:{enabled:true}},userName:u,t:m,push:(...a)=>messages.push({text:a[2],meta:a[4].meta})});
    for(const raw of events){
      const filtered=read(raw);
      for(const key of ['tier','seconds','hx','hy','rx','ry'])if(raw[key]!==undefined)assert.equal(filtered[key],raw[key],key);
      probe.onTouch(filtered);
      const msg=messages.at(-1);
      assert.equal(msg.meta.touch.tier,raw.tier??0);assert.equal(msg.meta.touch.seconds,raw.seconds??0);
      const expected=raw.kind==='rua-start'?m.ruaStart(u):raw.kind==='rua-tier'?m.ruaTier(u,raw.tier):raw.kind==='rua-still'?m.ruaStill(u,raw.seconds):m.ruaEnd(u,raw.tier,raw.seconds);
      assert.equal(msg.text,m.touch(expected));
    }
    assert(messages.at(-1).text.includes(String(Math.round(ending.seconds))));
    cases.push({duration,language,tier,events:events.length,end:messages.at(-1)});
  }
}
if(native){
  for(const kind of ['rua-start','rua-tier','rua-still','rua-end']){
    for(const seconds of [-1,Infinity,NaN,'12',null])assert.equal(read({kind,seconds}).seconds,undefined);
    for(const tier of [-1,4,1.5,'2',Infinity])assert.equal(read({kind,tier}).tier,undefined);
    for(const key of ['hx','hy','rx','ry'])for(const value of [Infinity,NaN,'2',null])assert.equal(read({kind,[key]:value})[key],undefined);
    for(const key of ['rx','ry'])for(const value of [0,-1])assert.equal(read({kind,[key]:value})[key],undefined);
    const zero=read({kind,tier:0,seconds:0,hx:-10,hy:0,rx:30,ry:40,extra:'no'});
    assert.equal(zero.tier,0);assert.equal(zero.seconds,0);assert.equal(zero.hx,-10);assert.equal(zero.hy,0);assert.equal(zero.extra,undefined);
  }
  for(const kind of ['poke','rua-other','throw'])for(const key of ['tier','seconds','hx','hy','rx','ry'])assert.equal(read({kind,[key]:3})[key],undefined);
}
// Historical hosts do not filter touch details; patch must retain that path.
const legacy={kind:'rua-end',tier:3,seconds:24};assert.equal(readerFor('old host without reader')(legacy),legacy);
console.log(JSON.stringify({passed:true,pack,engine,nativeReader:native,cases,boundedFields:true},null,2));
