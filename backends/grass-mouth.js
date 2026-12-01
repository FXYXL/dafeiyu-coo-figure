/** Mouth-held foxtail geometry and temporary upper-arm depth; lifetime is owned by layers[]. */
export function createGrassMouthController(M) {
  const core=M._model,draw=core.drawables,ids=Array.from(core.parameters.ids);
  const grass=['ArtMesh217','ArtMesh216'].map(id=>Array.from(draw.ids).indexOf(id));
  const lips=['ArtMesh90','ArtMesh192'].map(id=>Array.from(draw.ids).indexOf(id)).filter(i=>i>=0);
  // Only the delivering upper arm and its shoulder trim move in front of the chest.
  const frontArmIds=['ArtMesh626','ArtMesh715','ArtMesh621','ArtMesh622','ArtMesh623','ArtMesh625','ArtMesh444','ArtMesh445','ArtMesh446','ArtMesh447','ArtMesh448','ArtMesh449','ArtMesh450','ArtMesh462','ArtMesh624','ArtMesh609'];
  const frontArm=new Set(frontArmIds.map(id=>Array.from(draw.ids).indexOf(id)).filter(i=>i>=0));
  const chest=new Set(['ArtMesh413','ArtMesh415','ArtMesh416','ArtMesh422','ArtMesh423','ArtMesh424','ArtMesh425','ArtMesh426','ArtMesh428','ArtMesh599','ArtMesh601','ArtMesh460'].map(id=>Array.from(draw.ids).indexOf(id)).filter(i=>i>=0));
  const flags=globalThis.Live2DCubismCore.Utils;
  const bitFor=fn=>{for(let bit=1;bit<256;bit*=2)if(fn(bit))return bit;throw Error('Grass prototype: unsupported drawable flags');};
  const visibleBit=bitFor(bit=>flags.hasIsVisibleBit(bit)),verticesBit=bitFor(bit=>flags.hasVertexPositionsDidChangeBit(bit));
  const config={scale:.85,angle:18,side:1,sway:true};
  const debug={active:false,weight:0,anchor:null,phase:'off',grassIds:grass.map(i=>draw.ids[i])};
  const read=id=>{const i=ids.indexOf(id);if(i<0)throw Error('Missing grass parameter: '+id);return core.parameters.values[i];};
  const smooth=u=>{u=Math.max(0,Math.min(1,u));return u*u*(3-2*u);};
  const mean=ps=>[ps.reduce((s,p)=>s+p[0],0)/ps.length,ps.reduce((s,p)=>s+p[1],0)/ps.length];
  let canonical=null,attachment=null;
  function mouthFrame() {
    const points=[];
    for(const d of lips)if(M.getDrawableOpacity(d)>.01){const v=M.getDrawableVertices(d);for(let i=0;i<v.length;i+=2)points.push([v[i],v[i+1]]);}
    if(!points.length)return null;
    const lo=Math.min(...points.map(p=>p[0])),hi=Math.max(...points.map(p=>p[0]));
    const left=mean(points.filter(p=>p[0]<lo+(hi-lo)*.1)),right=mean(points.filter(p=>p[0]>hi-(hi-lo)*.1));
    return {left,right,width:Math.hypot(right[0]-left[0],right[1]-left[1]),angle:Math.atan2(right[1]-left[1],right[0]-left[0])};
  }
  function meshFrame(rootIndices) {
    const meshes=grass.map(d=>({d,vertices:Float32Array.from(draw.vertexPositions[d])}));
    const stem=meshes[0].vertices,tip=meshes[1].vertices;
    if(!rootIndices){const ys=Array.from(stem).filter((_,i)=>i%2),lo=Math.min(...ys),hi=Math.max(...ys);rootIndices=[];for(let i=0;i<stem.length;i+=2)if(stem[i+1]<lo+(hi-lo)*.06)rootIndices.push(i);}
    const root=mean(rootIndices.map(i=>[stem[i],stem[i+1]])),tipPoints=[];
    for(let i=0;i<tip.length;i+=2)tipPoints.push([tip[i],tip[i+1]]);
    const center=mean(tipPoints),length=Math.hypot(center[0]-root[0],center[1]-root[1]);
    const angle=Math.atan2(center[1]-root[1],center[0]-root[0]),ax=Math.cos(angle),ay=Math.sin(angle);
    for(const mesh of meshes){mesh.local=[];for(let i=0;i<mesh.vertices.length;i+=2){const x=mesh.vertices[i]-root[0],y=mesh.vertices[i+1]-root[1];mesh.local.push(x*ax+y*ay,-x*ay+y*ax);}}
    return {meshes,root,length,angle,rootIndices};
  }
  function captureCanonical() {
    if(grass.some(i=>i<0))throw Error('Grass prototype: authored grass mesh missing');
    const values=core.parameters.values,saved=Float32Array.from(values),set=(id,v)=>{const i=ids.indexOf(id);if(i>=0)values[i]=v;};
    try{
      for(const id of ['Param45','Param46','Param47','Param48','Param49'])set(id,0);
      for(const [id,v]of Object.entries({Movement1:1,Movement2:0,Movement3:0,Clothes2:0,Param36:.04,Param39:.2,Param41:-.732,Param42:0}))set(id,v);
      M.update();return {...meshFrame(),mouthWidth:mouthFrame()?.width??.024};
    }finally{values.set(saved);M.update();}
  }
  function beforeDraw(weight,t,transfer) {
    weight=Math.max(0,Math.min(1,weight||0));
    debug.weight=weight;debug.active=false;debug.transfer=transfer?{...transfer}:null;
    debug.phase=transfer?(transfer.age<transfer.raise?'raise':'approach'):(weight>.001?'hold':'off');
    if(weight<=.001){attachment=null;return ()=>{};}
    const mouth=mouthFrame();if(!mouth)return ()=>{};
    canonical??=captureCanonical();
    const native=meshFrame(canonical.rootIndices);
    if(transfer&&transfer.age<transfer.bite-.22){debug.anchor=native.root;return ()=>{};}
    debug.active=true;
    const saved=grass.map(d=>({d,vertices:Float32Array.from(draw.vertexPositions[d]),opacity:draw.opacities[d],flags:draw.dynamicFlags[d]}));
    const corner=config.side>0?mouth.right:mouth.left;
    const contact=transfer?smooth((transfer.age-(transfer.bite-.22))/.22):1;
    if(transfer&&transfer.age<transfer.bite){
      debug.phase='contact';debug.contactGap=Math.hypot(corner[0]-native.root[0],corner[1]-native.root[1]);
      const dx=(corner[0]-Math.cos(native.angle)*.002-native.root[0])*contact,dy=(corner[1]-Math.sin(native.angle)*.002-native.root[1])*contact;
      for(const mesh of native.meshes){const v=draw.vertexPositions[mesh.d];for(let i=0;i<v.length;i+=2){v[i]=mesh.vertices[i]+dx;v[i+1]=mesh.vertices[i+1]+dy;}}
      debug.anchor=[native.root[0]+dx,native.root[1]+dy];
    }else{
      if(transfer&&!attachment)attachment={...native,angleOffset:native.angle-mouth.angle};
      const settle=transfer?smooth((transfer.age-transfer.bite)/.85):1;
      const flutter=config.sway?(Math.sin(t*2.9)*.035+Math.sin(t*4.1)*.015)*settle:0;
      const target=(config.side>0?0:Math.PI)+(config.angle*Math.PI/180+flutter)*(config.side>0?1:-1);
      const offset=attachment?.angleOffset??target,delta=Math.atan2(Math.sin(target-offset),Math.cos(target-offset));
      const angle=mouth.angle+offset+delta*settle,ax=Math.cos(angle),ay=Math.sin(angle);
      const size=config.scale*Math.max(.6,Math.min(1.7,mouth.width/Math.max(.001,canonical.mouthWidth)))*.68;
      const x=corner[0]-ax*.002,y=corner[1]-ay*.002;
      for(let m=0;m<canonical.meshes.length;m++){
        const mesh=canonical.meshes[m],v=draw.vertexPositions[mesh.d],old=attachment?.meshes[m].local??mesh.local;
        for(let j=0;j<mesh.local.length;j+=2){
          const along=old[j]*(1-settle)+mesh.local[j]*size*settle,across=old[j+1]*(1-settle)+mesh.local[j+1]*size*settle;
          const bend=config.sway?Math.sin(t*3.4-mesh.local[j]*7)*.009*Math.pow(Math.max(0,mesh.local[j]/canonical.length),2)*settle:0;
          v[j]=x+ax*along-ay*(across+bend);v[j+1]=y+ay*along+ax*(across+bend);
        }
      }
      debug.anchor=[x,y];debug.size=size;debug.angle=angle;
      debug.phase=transfer?(transfer.age<transfer.bite+.18?'bite':transfer.age<transfer.total-.35?'release':'recover'):'hold';
    }
    debug.talkOpen=read('JawOpen');debug.hand=read('Movement1');
    for(const d of grass){draw.opacities[d]=weight;draw.dynamicFlags[d]|=verticesBit|visibleBit;}
    return ()=>{for(const s of saved){draw.vertexPositions[s.d].set(s.vertices);draw.opacities[s.d]=s.opacity;draw.dynamicFlags[s.d]=s.flags;}};
  }
  function beforeArmDraw(transfer){
    debug.armDepthActive=false;
    if(!transfer||read('Movement1')<.5||core.renderOrders.length!==draw.count)return ()=>{};
    const orders=core.renderOrders,saved=Int32Array.from(orders);
    const sorted=Array.from(saved,(_,i)=>i).sort((a,b)=>saved[a]-saved[b]);
    const moving=sorted.filter(i=>frontArm.has(i)),rest=sorted.filter(i=>!frontArm.has(i));
    const after=rest.reduce((last,i,n)=>chest.has(i)?n:last,-1);
    if(after<0||!moving.length)return ()=>{};
    rest.splice(after+1,0,...moving);
    for(let rank=0;rank<rest.length;rank++)orders[rest[rank]]=rank;
    debug.armDepthActive=true;
    return ()=>orders.set(saved);
  }
  return {config,debug,read,beforeDraw,beforeArmDraw,reset(){attachment=null;}};
}
