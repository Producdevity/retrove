import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import { audioImports } from '../src/runtime/audio/units/audio.ts';
import { read32, write32 } from '../src/runtime/memory/guest-memory.ts';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

const RIO={type:'auou',subtype:'rioc'}, MULTI={type:'aumx',subtype:'mcmx'}, SPATIAL={type:'aumx',subtype:'3dem'};
const Property={Connection:1,Rate:2,Stream:8,Buses:11,Frames:14,LastError:22,Callback:23,Levels:3006,Metering:3007,Flags:3003,Distance:3010,Curve:3013};
const Scope={Global:0,Input:1,Output:2};
const NODE_NOT_FOUND=-10860, INVALID_CONNECTION=-10861, OUTPUT_NODE=-10862, INVALID_UNIT=-10864, UNINITIALIZED=-10867, BAD_ELEMENT=-10877;
const code=s=>[...s].reduce((n,c)=>(n<<8|c.charCodeAt(0))>>>0,0);
const near=(a,b,e=1e-3)=>assert.ok(Math.abs(a-b)<=e,`${a} is not ${b}`);

/** A guest with real memory, whose callbacks are JavaScript functions at made-up addresses. */
function guest() {
  const mem=new Uint8Array(1<<22), view=new DataView(mem.buffer);
  const cpu={read:(p,n)=>mem.slice(p,p+n),write:(p,b)=>mem.set(b,p)};
  let next=0x10000; const live=new Set();
  const heap={alloc:n=>{const p=next; next+=(n+31)&~15; live.add(p); return p;},free:p=>{assert.ok(live.delete(p),'freed twice');},zero(){}};
  const procs=new Map(), played=[];
  const ac={state:'running',currentTime:1,sampleRate:44100,destination:{},
    createBuffer:(channels,frames)=>{const out=Array.from({length:channels},()=>new Float32Array(frames)); return {copyToChannel:(d,c)=>out[c].set(d),out};},
    createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(){played.push(this.buffer.out);}})};
  const threads=pumpedThreads(),audio=audioImports(cpu,heap,async(pc,args)=>procs.get(pc)?.(...args)??0,()=>ac,threads);
  const call=(name,...args)=>audio.funcs['_'+name](n=>(args[n]??0)>>>0);
  const proc=fn=>{const at=0x4000+procs.size*4; procs.set(at,fn); return at;};
  const word=(...words)=>{const at=next; next+=(words.length*4+31)&~15; words.forEach((w,i)=>view.setUint32(at+i*4,w>>>0,true)); return at;};
  const f32=n=>{view.setFloat32(0,n,true); return view.getUint32(0,true);};
  const out=async(name,...args)=>{const at=word(0,0); assert.equal(await call(name,...args,at),0,name); return read32(cpu,at);};
  const describe=({type,subtype})=>word(code(type),code(subtype),code('appl'),0,0);
  const set=(unit,id,scope,element,...words)=>call('AudioUnitSetProperty',unit,id,scope,element,word(...words),words.length*4);
  const get=(unit,id,scope,element,count)=>{const at=word(...Array(count).fill(0)); assert.equal(call('AudioUnitGetProperty',unit,id,scope,element,at,word(count*4)),0); return Array.from({length:count},(_,i)=>view.getUint32(at+i*4,true));};
  const param=(unit,id,scope,element,value)=>call('AudioUnitSetParameter',unit,id,scope,element,f32(value),0);
  const getParam=(unit,id,scope,element)=>{const at=word(0); assert.equal(call('AudioUnitGetParameter',unit,id,scope,element,at),0); return view.getFloat32(at,true);};
  /** AudioStreamBasicDescription words for float, 16-bit or 8.24 samples. */
  const stream=(rate,channels,kind='float',planar=false)=>{
    const width=kind==='short'?2:4, flags={float:1|8,short:4|8,fixed:4|8|(24<<7)}[kind]|(planar?32:0), bytes=width*(planar?1:channels);
    view.setFloat64(0,rate,true);
    return [view.getUint32(0,true),view.getUint32(4,true),code('lpcm'),flags,bytes,1,bytes,channels,width*8,0];
  };
  /** Fills every buffer of an AudioBufferList with write(address, channelInBuffer, frame). */
  const fill=(list,frames,width,write)=>{
    for(let b=0;b<read32(cpu,list);b++){
      const at=list+4+b*12, channels=read32(cpu,at), data=read32(cpu,at+8);
      assert.equal(read32(cpu,at+4),frames*channels*width);
      for(let i=0;i<frames;i++) for(let c=0;c<channels;c++) write(data+(i*channels+c)*width,b+c,i);
    }
  };
  return {mem,view,cpu,live,ac,audio,threads,played,call,proc,word,f32,out,describe,set,get,param,getParam,stream,fill};
}

/** Mixer -> RemoteIO, opened, with one constant float callback for each level. */
async function mixerGraph(g,levels,{component=MULTI,format=g.stream(44100,2,'float',true)}={}) {
  const graph=await g.out('NewAUGraph');
  const io=await g.out('AUGraphAddNode',graph,g.describe(RIO)), mixer=await g.out('AUGraphAddNode',graph,g.describe(component));
  assert.equal(await g.call('AUGraphOpen',graph),0);
  const unit=await g.out('AUGraphNodeInfo',graph,mixer,0), ioUnit=await g.out('AUGraphNodeInfo',graph,io,0);
  assert.equal(g.set(unit,Property.Buses,Scope.Input,0,levels.length),0);
  const calls=levels.map(()=>[]);
  for(const [bus,level] of levels.entries()){
    assert.equal(g.set(unit,Property.Stream,Scope.Input,bus,...format),0);
    const render=g.proc((ref,flags,stamp,number,frames,list)=>{
      calls[bus].push({ref,number,frames,time:g.view.getFloat64(stamp,true)});
      g.fill(list,frames,4,(at,channel)=>g.view.setFloat32(at,Array.isArray(level)?level[channel]:level,true));
      return 0;
    });
    assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,mixer,bus,g.word(render,0x700+bus)),0);
  }
  assert.equal(g.set(unit,Property.Stream,Scope.Output,0,...g.stream(44100,2,'float',true)),0);
  assert.equal(await g.call('AUGraphConnectNodeInput',graph,mixer,0,io,0),0);
  return {graph,io,mixer,unit,ioUnit,calls};
}
async function start(g,graph) {
  assert.equal(await g.call('AUGraphInitialize',graph),0);
  assert.equal(await g.call('AUGraphStart',graph),0);
}
/** Runs the output until a new slice plays and returns its channels. */
async function slice(g) {
  g.ac.currentTime+=0.1; g.played.length=0;
  await g.threads.pump();
  assert.ok(g.played.length,'nothing was played');
  return g.played.at(-1);
}

test('a multichannel mixer graph plays the sum of its buses with their volume and enable',async()=>{
  const g=guest(), {graph,unit,calls}=await mixerGraph(g,[[0.5,0.25],0.125]);
  await start(g,graph);
  let [left,right]=await slice(g);
  near(left[0],0.625); near(right[left.length-1],0.375);
  assert.deepEqual(calls.map(c=>[c[0].ref,c[0].number]),[[0x700,0],[0x701,1]]);
  assert.deepEqual(calls[0].slice(0,2).map(c=>c.time),[0,calls[0][0].frames]);

  assert.equal(g.param(unit,0,Scope.Input,0,0.5),0);
  near(g.getParam(unit,0,Scope.Input,0),0.5);
  [left,right]=await slice(g);
  near(left[0],0.375); near(right[0],0.25);

  assert.equal(g.param(unit,1,Scope.Input,1,0),0);
  const before=calls[1].length;
  [left]=await slice(g);
  near(left[0],0.25);
  assert.equal(calls[1].length,before,'a disabled bus is not asked for samples');

  assert.equal(g.param(unit,0,Scope.Output,0,0.5),0);
  [left]=await slice(g);
  near(left[0],0.125);
  assert.equal(await g.call('DisposeAUGraph',graph),0);
  assert.equal(await g.call('AUGraphStop',graph),-50);
  g.audio.close();
});

test('a volume change ramps across one slice instead of clicking',async()=>{
  const g=guest(), {graph,unit}=await mixerGraph(g,[1]);
  await start(g,graph); await slice(g);
  assert.equal(g.param(unit,0,Scope.Input,0,0),0);
  g.ac.currentTime+=0.1; g.played.length=0; await g.threads.pump();
  const [left]=g.played[0];
  near(left[0],1,0.01); near(left[left.length/2],0.5,0.01); near(left.at(-1),0,0.01);
  for(let i=1;i<left.length;i++) assert.ok(Math.abs(left[i]-left[i-1])<0.01);
  g.audio.close();
});

test('pan and matrix levels route input channels and replace each other',async()=>{
  const g=guest(), mono=g.stream(44100,1), {graph,unit}=await mixerGraph(g,[0.5],{format:mono});
  await start(g,graph);
  let [left,right]=await slice(g);
  near(left[0],0.5*Math.SQRT1_2); near(right[0],left[0]);
  assert.equal(g.param(unit,2,Scope.Input,0,0.5),0);
  [left,right]=await slice(g);
  near(left.at(-1),0.1913); near(right.at(-1),0.4619);
  assert.equal(g.param(unit,2,Scope.Input,0,-1),0);
  [left,right]=await slice(g);
  near(left[0],0.5); near(right[0],0);
  assert.equal(g.set(unit,Property.Levels,Scope.Input,0,g.f32(0.25),g.f32(1)),0);
  [left,right]=await slice(g);
  near(left[0],0.125); near(right[0],0.5);
  assert.deepEqual(g.get(unit,Property.Levels,Scope.Input,0,2),[g.f32(0.25),g.f32(1)]);
  assert.equal(g.param(unit,2,Scope.Input,0,1),0);
  [left,right]=await slice(g);
  near(left[0],0); near(right[0],0.5);
  g.audio.close();
});

for(const [kind,planar] of [['short',false],['short',true],['fixed',true],['fixed',false]])
  test(`mixer buses read ${planar?'non-interleaved':'interleaved'} ${kind} samples`,async()=>{
    const g=guest(), graph=await mixerGraph(g,[0]);
    const {unit,mixer}=graph, format=g.stream(44100,2,kind,planar), scale=kind==='short'?32768:1<<24, width=kind==='short'?2:4;
    assert.equal(g.set(unit,Property.Stream,Scope.Input,0,...format),0);
    const render=g.proc((ref,flags,stamp,bus,frames,list)=>{
      g.fill(list,frames,width,(at,channel)=>g.view[width===2?'setInt16':'setInt32'](at,(channel?-0.25:0.75)*scale,true)); return 0;
    });
    assert.equal(await g.call('AUGraphSetNodeInputCallback',graph.graph,mixer,0,g.word(render,0)),0);
    await start(g,graph.graph);
    const [left,right]=await slice(g);
    near(left[5],0.75); near(right[5],-0.25);
    g.audio.close();
  });

test('a bus with another sample rate is resampled without gaps between slices',async()=>{
  const g=guest(), {graph,unit,mixer,calls}=await mixerGraph(g,[0]);
  assert.equal(g.set(unit,Property.Rate,Scope.Input,0,...g.stream(22050,1).slice(0,2)),0);
  let phase=0;
  const render=g.proc((ref,flags,stamp,bus,frames,list)=>{
    g.fill(list,frames,4,(at,channel,i)=>g.view.setFloat32(at,Math.sin((phase+i)*2*Math.PI*441/22050),true));
    phase+=frames; return 0;
  });
  assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,mixer,0,g.word(render,0)),0);
  await start(g,graph); await g.threads.pump(); g.ac.currentTime+=0.1; await g.threads.pump();
  const signal=g.played.flatMap(([left])=>[...left]);
  signal.forEach((value,i)=>near(value,Math.sin(i*2*Math.PI*441/44100),0.003));
  near(phase,signal.length/2,3);
  assert.equal(calls[0].length,0);
  g.audio.close();
});

test('the 3D mixer pans by azimuth, attenuates by distance and applies gain in decibels',async()=>{
  const g=guest(), {graph,unit}=await mixerGraph(g,[0.5],{component:SPATIAL,format:g.stream(44100,1)});
  await start(g,graph);
  let [left,right]=await slice(g);
  near(left[0],0.5*Math.SQRT1_2); near(right[0],left[0]);
  const params=async(...pairs)=>{for(const [id,value] of pairs) assert.equal(g.param(unit,id,Scope.Input,0,value),0); return slice(g);};
  [left,right]=await params([2,1],[0,90]);
  near(left[0],0); near(right[0],0.5);
  [left,right]=await params([0,-90]);
  near(left[0],0.5); near(right[0],0);
  assert.equal(g.set(unit,Property.Distance,Scope.Input,0,g.f32(1),g.f32(11),g.f32(20)),0);
  assert.equal(g.set(unit,Property.Curve,Scope.Input,0,3),0);
  [left]=await params([2,6]);
  near(left[0],0.5*(1-0.9/2));
  [left]=await params([2,1],[3,-20]);
  near(left[0],0.05);
  assert.equal(g.param(unit,5,Scope.Input,0,0),0);
  [left]=await slice(g);
  near(left[0],0);
  assert.equal(g.param(unit,8,Scope.Input,0,50),-10878,'there is no reverb');
  g.audio.close();
});

test('the 3D mixer playback rate changes how fast a bus is read',async()=>{
  const g=guest(), {graph,unit,calls}=await mixerGraph(g,[0.5],{component:SPATIAL,format:g.stream(44100,1)});
  assert.equal(g.param(unit,4,Scope.Input,0,2),0);
  await start(g,graph); await g.threads.pump();
  const pulled=calls[0].reduce((n,c)=>n+c.frames,0), played=g.played.reduce((n,c)=>n+c[0].length,0);
  near(pulled,played*2,2);
  assert.ok(calls[0].every(c=>c.frames<=1156),'slices stay within MaximumFramesPerSlice');
  g.audio.close();
});

test('mixers chain into each other and a running graph changes only on AUGraphUpdate',async()=>{
  const g=guest(), {graph,mixer,io,calls}=await mixerGraph(g,[0.5]);
  const second=await g.out('AUGraphAddNode',graph,g.describe(MULTI));
  assert.equal(await g.call('AUGraphDisconnectNodeInput',graph,io,0),0);
  assert.equal(await g.call('AUGraphConnectNodeInput',graph,mixer,0,second,3),0);
  assert.equal(await g.call('AUGraphConnectNodeInput',graph,second,0,io,0),0);
  await start(g,graph);
  near((await slice(g))[0][0],0.5);

  const extra=g.proc((ref,flags,stamp,bus,frames,list)=>{g.fill(list,frames,4,at=>g.view.setInt32(at,1<<22,true)); return 0;});
  assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,second,0,g.word(extra,0)),0);
  near((await slice(g))[0][0],0.5);
  const updated=g.word(0);
  assert.equal(await g.call('AUGraphUpdate',graph,updated),0);
  assert.equal(g.mem[updated],1);
  near((await slice(g))[0][0],0.75);

  assert.equal(await g.call('AUGraphRemoveNode',graph,io),OUTPUT_NODE);
  assert.equal(await g.call('AUGraphRemoveNode',graph,mixer),0);
  assert.equal(await g.call('AUGraphUpdate',graph,0),0);
  const before=calls[0].length;
  near((await slice(g))[0][0],0.25);
  assert.equal(calls[0].length,before);
  assert.equal(await g.out('AUGraphGetNodeCount',graph),2);
  g.audio.close();
});

test('node and interaction queries describe the graph, and invalid edits are refused',async()=>{
  const g=guest(), {graph,io,mixer,unit}=await mixerGraph(g,[0.5,0.5]);
  assert.equal(await g.call('AUGraphAddNode',graph,g.describe(RIO),g.word(0)),OUTPUT_NODE);
  assert.equal(await g.call('AUGraphAddNode',graph,g.describe({type:'aufx',subtype:'rvb2'}),g.word(0)),INVALID_UNIT);
  assert.equal(await g.call('AUGraphRemoveNode',graph,99),NODE_NOT_FOUND);
  assert.equal(await g.call('AUGraphConnectNodeInput',graph,io,0,mixer,0),INVALID_CONNECTION);
  assert.equal(await g.call('AUGraphConnectNodeInput',graph,mixer,0,mixer,0),INVALID_CONNECTION);
  assert.equal(await g.call('AUGraphDisconnectNodeInput',graph,mixer,1),0);
  assert.equal(await g.call('AUGraphDisconnectNodeInput',graph,mixer,1),INVALID_CONNECTION);
  assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,mixer,2,g.word(0x4000,0)),BAD_ELEMENT);
  assert.equal(await g.out('AUGraphGetNumberOfInteractions',graph),2);
  assert.equal(await g.out('AUGraphCountNodeInteractions',graph,io),1);
  assert.equal(await g.out('AUGraphGetIndNode',graph,1),mixer);
  const at=g.word(...Array(10).fill(0)), count=g.word(8);
  assert.equal(await g.call('AUGraphGetNodeInteractions',graph,mixer,count,at),0);
  assert.equal(read32(g.cpu,count),2);
  const words=Array.from({length:10},(_,i)=>read32(g.cpu,at+i*4));
  assert.deepEqual(words,[2,mixer,0,0x4000,0x700,1,mixer,0,io,0]);
  assert.equal(await g.call('AUGraphGetInteractionInfo',graph,1,at),0);
  assert.equal(read32(g.cpu,at),1);
  const description=g.word(0,0,0,0,0);
  assert.equal(await g.call('AUGraphNodeInfo',graph,mixer,description,0),0);
  assert.deepEqual([0,4,8].map(i=>read32(g.cpu,description+i)),['aumx','mcmx','appl'].map(code));
  assert.equal(g.call('AudioComponentInstanceGetComponent',unit),code('mcmx'));
  assert.equal(await g.call('AUGraphClearConnections',graph),0);
  assert.equal(await g.out('AUGraphGetNumberOfInteractions',graph),0);
  g.audio.close();
});

test('graph state follows open, initialize, start, stop and close, and frees its memory',async()=>{
  const g=guest();
  const graph=await g.out('NewAUGraph'), io=await g.out('AUGraphAddNode',graph,g.describe(RIO));
  const state=async()=>{
    const flags=[]; for(const name of ['Open','Initialized','Running']) flags.push(await g.out('AUGraphIs'+name,graph)); return flags;
  };
  assert.equal(await g.out('AUGraphNodeInfo',graph,io,0),0,'a closed graph has no audio units');
  assert.equal(await g.call('AUGraphInitialize',graph),UNINITIALIZED);
  const rendered=[]; const render=g.proc((ref,flags,stamp,bus,frames)=>{rendered.push(frames); return 0;});
  assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,io,0,g.word(render,0)),0);
  assert.equal(await g.call('AUGraphOpen',graph),0);
  assert.deepEqual(await state(),[1,0,0]);
  assert.equal(await g.call('AUGraphStart',graph),UNINITIALIZED);
  assert.equal(g.live.size,0);
  await start(g,graph);
  assert.deepEqual(await state(),[1,1,1]);
  await slice(g); assert.ok(rendered.length);
  assert.ok(g.view.getFloat32((()=>{const at=g.word(0); g.call('AUGraphGetMaxCPULoad',graph,at); return at;})(),true)>0);
  assert.equal(await g.call('AUGraphStop',graph),0);
  assert.deepEqual(await state(),[1,1,0]);
  const count=rendered.length; g.ac.currentTime+=1; await g.threads.pump(); assert.equal(rendered.length,count);
  assert.equal(await g.call('AUGraphUninitialize',graph),0);
  assert.equal(await g.call('AUGraphClose',graph),0);
  assert.deepEqual(await state(),[0,0,0]);
  assert.equal(g.live.size,0,'closing frees all render memory');
  assert.equal(await g.call('DisposeAUGraph',graph),0);
  g.audio.close();
});

test('graph render notifies wrap each slice and may change what plays',async()=>{
  const g=guest(), {graph}=await mixerGraph(g,[0.5]), seen=[];
  const notify=g.proc((ref,flags,stamp,bus,frames,list)=>{
    const action=read32(g.cpu,flags); seen.push([ref,action]);
    if(action&8) g.view.setInt16(read32(g.cpu,list+12),-16384,true), g.view.setFloat32(read32(g.cpu,list+12),-1,true);
    return 0;
  });
  assert.equal(await g.call('AUGraphAddRenderNotify',graph,notify,9),0);
  await start(g,graph);
  const [left]=await slice(g);
  near(left[0],-1); near(left[1],0.5);
  assert.deepEqual(seen.slice(0,2),[[9,4],[9,8]]);
  assert.equal(await g.call('AUGraphRemoveRenderNotify',graph,notify,9),0);
  near((await slice(g))[0][0],0.5);
  g.audio.close();
});

test('a failing bus callback silences the output and is reported as the last render error',async()=>{
  const g=guest(), {graph,mixer,ioUnit}=await mixerGraph(g,[0.5]);
  const bad=g.proc(()=>-77);
  assert.equal(await g.call('AUGraphSetNodeInputCallback',graph,mixer,0,g.word(bad,0)),0);
  await start(g,graph);
  near((await slice(g))[0][0],0);
  assert.equal(g.get(ioUnit,Property.LastError,Scope.Global,0,1)[0]|0,-77);
  assert.equal(g.get(ioUnit,Property.LastError,Scope.Global,0,1)[0],0);
  g.audio.close();
});

test('a guest callback may stop and dispose its own graph',async()=>{
  const g=guest(), made=await mixerGraph(g,[0]); let closed;
  const render=g.proc(async()=>{closed??=await g.call('DisposeAUGraph',made.graph); return 0;});
  assert.equal(await g.call('AUGraphSetNodeInputCallback',made.graph,made.mixer,0,g.word(render,0)),0);
  await start(g,made.graph);
  g.ac.currentTime+=0.1; await g.threads.pump();
  assert.equal(closed,0); assert.equal(g.played.length,0); assert.equal(g.live.size,0);
  g.audio.close();
});

test('AudioUnitRender fills a guest buffer list from a mixer, as a RemoteIO callback does',async()=>{
  const g=guest();
  const component=g.call('AudioComponentFindNext',0,g.describe(MULTI)); assert.ok(component);
  const at=g.word(0); assert.equal(g.call('AudioComponentInstanceNew',component,at),0); const unit=read32(g.cpu,at);
  const render=g.proc((ref,flags,stamp,bus,frames,list)=>{g.fill(list,frames,4,(p,c)=>g.view.setFloat32(p,c?-0.5:0.5,true)); return 0;});
  assert.equal(g.set(unit,Property.Stream,Scope.Input,2,...g.stream(44100,2)),0);
  assert.equal(g.set(unit,Property.Stream,Scope.Output,0,...g.stream(44100,2,'short')),0);
  assert.equal(g.set(unit,Property.Callback,Scope.Input,2,render,0),0);
  assert.equal(g.set(unit,Property.Metering,Scope.Input,2,1),0);
  const data=g.word(...Array(64).fill(0)), list=g.word(1,2,256,data), flags=g.word(0), stamp=g.word(...Array(16).fill(0));
  assert.equal(await g.call('AudioUnitRender',unit,flags,stamp,0,64,list),UNINITIALIZED);
  assert.equal(g.call('AudioUnitInitialize',unit),0);
  assert.equal(await g.call('AudioUnitRender',unit,flags,stamp,0,64,list),0);
  assert.deepEqual([g.view.getInt16(data,true),g.view.getInt16(data+254,true)],[16384,-16384]);
  near(g.getParam(unit,1000,Scope.Input,2),-6.02,0.01);
  write32(g.cpu,list+12,0);
  assert.equal(await g.call('AudioUnitRender',unit,flags,stamp,0,64,list),0);
  assert.equal(g.view.getInt16(read32(g.cpu,list+12),true),16384,'the mixer lends its own buffer');
  assert.equal(await g.call('AudioUnitRender',unit,flags,stamp,0,4096,list),-10874);
  assert.equal(g.call('AudioComponentInstanceDispose',unit),0);
  g.audio.close();
});
