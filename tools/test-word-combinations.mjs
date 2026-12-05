/** Production combination arbitration and writer, with controlled layer producers/model I/O. */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../backends/live2d.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const cut=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+a.length);assert(i>=0&&j>i,'Missing production closure: '+a);return source.slice(i,j);};
const actual=[cut('  let wordCombination = null;','  function actWord('),
  cut('  function sampleKeys(', '\n  function lifeGate('),
  cut('  function envelope(', '\n  // ---------- Layer：一段表演（clip）----------'),
  cut('  function startLayerClip(', '\n  /** 撤掉一条表演'),
  cut('  function ruaProtectionActive(', '\n  // word-combinations-integration-v1')].join('\n');
const values=new Map(),layers=[],clipList=[];
const ids=['LeanInput','key7','ParamMouthForm','AngleY','PositionY','EyeSmile','ParamEyeLOpen','ParamEyeROpen'];
const context={layers,clipList,clockT:1,frameDt:1,LID_TAU:.15,useChannels:true,ruaSessionNow:false,ruaMeltHold:0,
  resolveId:x=>x,ANGLE_TO_POS:{AngleY:'PositionY'},paramActs:{hand:{hand:true}},
  paramIndex:new Map(ids.map(id=>[id,id])),virtualParams:new Map(),overlay:new Map(),
  lidMul:{L:1,R:1},lidAdd:{L:0,R:0},POSE_IDS:new Set(['LeanInput']),
  poseTransitionEnabled:()=>false,isPoseClip:()=>false,composePose:()=>false,
  isLidParam:id=>id==='ParamEyeLOpen'||id==='ParamEyeROpen',
  VIRTUAL_KEYS:new Set(),vtsOut:(id,v)=>v,clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),
  lifeGate:()=>1,setParamByName:(id,v)=>values.set(id,v),addParam:(id,v)=>values.set(id,(values.get(id)||0)+v),
  model:{_model:{getParameterValueByIndex:id=>values.get(id)||0,setParameterValueByIndex:(id,v)=>values.set(id,v)}},
  globalThis:{},queueMicrotask,console};
vm.createContext(context);
vm.runInContext(actual+'\nglobalThis.api={installWordCombinations,endWordCombination,startLayerClip,writeLayers,ruaProtectionActive};',context);
const api=context.globalThis.api;
let locked=false;
const body={do(word){
  if(locked||api.ruaProtectionActive())return true;
  if(word==='emotion')api.startLayerClip({tag:'emo:test',dur:3,sets:{LeanInput:6,key7:1,ParamMouthForm:1}});
  else if(word==='eyes')api.startLayerClip({tag:'emo:eyes',dur:3,sets:{EyeOpen:-1}});
  else if(word==='gesture')api.startLayerClip({tag:'emo:hand',dur:3,sets:{},gesture:{on:'hand',off:'down'}});
  else if(word==='nod')api.startLayerClip({tag:'idle:nod',dur:3,sets:{AngleY:-10}});
  else if(word==='lean'||word==='back'){
    for(let i=layers.length-1;i>=0;i--)if(!layers[i].clip&&layers[i].id==='LeanInput')layers.splice(i,1);
    layers.push({id:'LeanInput',kind:'set',src:word,t0:0,from:0,to:word==='lean'?-30:9,dur:2.4,in:0,out:0});
  }else if(word==='eye-left')layers.push({id:'ParamEyeLOpen',src:word,kind:'set',t0:0,from:0,to:0,dur:3,in:0,out:0});
  else if(word==='hand')layers.push({id:'Movement2',src:'hand',hand:true,kind:'set',t0:0,from:0,to:1,dur:3,in:0,out:0});
  else if(word==='head')layers.push({id:'AngleY',src:word,kind:'set',t0:0,from:0,to:12,dur:3,in:0,out:0});
  return true;
}};
api.installWordCombinations(body);
const reset=()=>{layers.length=0;clipList.length=0;values.clear();api.endWordCombination();locked=false;context.ruaSessionNow=false;};
const draw=()=>{for(const g of clipList)g.w=1;api.writeLayers(1,false);return values.get('LeanInput');};
const checks=[];
for(const words of [['emotion','lean'],['lean','emotion']]){
  reset();words.forEach(w=>body.do(w));assert.equal(draw(),-30);assert.equal(values.get('key7'),1);assert.equal(values.get('ParamMouthForm'),1);
}
checks.push('real writer preserves emotion face and explicit lean in either order');
for(const words of [['emotion','lean','back'],['emotion','back','lean']]){
  reset();words.forEach(w=>body.do(w));assert.equal(draw(),words.at(-1)==='lean'?-30:9);
}
checks.push('last opposite explicit pose wins');
reset();body.do('lean');await Promise.resolve();body.do('emotion');assert.equal(draw(),6);
reset();body.do('lean');api.endWordCombination();body.do('emotion');assert.equal(draw(),6);
checks.push('microtask and explicit beat/speech boundary end batch');
reset();body.do('emotion');body.do('lean');layers.splice(layers.findIndex(c=>!c.clip),1);assert.equal(draw(),undefined);
checks.push('expired transient cannot revive older default pose');
for(const words of [['eyes','eye-left'],['eye-left','eyes']]){
  reset();words.forEach(w=>body.do(w));draw();assert.equal(context.lidAdd.L,0);assert.equal(context.lidAdd.R,-1);
}
checks.push('actual EyeOpen writer yields only explicitly controlled eye');
for(const words of [['gesture','hand'],['hand','gesture']]){
  reset();words.forEach(w=>body.do(w));assert(clipList[0].wordHandOverride&&clipList[0].handOff);
}
checks.push('explicit hand disables default clip gesture and its later release');
for(const words of [['nod','head'],['head','nod']]){
  reset();words.forEach(w=>body.do(w));draw();assert.equal(values.get('AngleY'),12);
}
checks.push('explicit channel overrides movement clip in either order');
reset();body.do('lean',{idle:true});body.do('emotion');assert.equal(draw(),6);
checks.push('idle producer never contributes to manual combination');
reset();context.ruaSessionNow=true;body.do('emotion');body.do('lean');assert.equal(layers.length,0);
reset();api.startLayerClip({mood:'lost',dur:3,sets:{LeanInput:-5}});body.do('lean');assert(!clipList[0].wordOverrides);assert.equal(draw(),-5);
checks.push('actual rua session and mood protection remain intact');
console.log(JSON.stringify({passed:true,checks},null,2));
