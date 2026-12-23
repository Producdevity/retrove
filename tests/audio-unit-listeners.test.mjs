import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import { audioImports } from '../src/runtime/audio/units/audio.ts';
import { read32, write32 } from '../src/runtime/memory/guest-memory.ts';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

const RENDER=0x1000, NOTIFY=0x2000, LISTENER=0x3000;
const IS_RUNNING=2001, STREAM=8, CALLBACK=23;

function fixture() {
  const mem=new Uint8Array(1<<20);
  const cpu={read:(p,n)=>mem.slice(p,p+n),write:(p,b)=>mem.set(b,p)};
  const calls=[];
  const ac={state:'running',currentTime:1,sampleRate:44100,destination:{},
    createBuffer:(channels,frames)=>{
      const out=Array.from({length:channels},()=>new Float32Array(frames));
      return {copyToChannel:(data,c)=>out[c].set(data)};
    },
    createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(){}})};
  const guest=async (pc,args)=>{
    if (pc===NOTIFY) calls.push({pc,ref:args[0],flags:read32(cpu,args[1]),frames:args[4]});
    else if (pc===LISTENER) {
      write32(cpu,600,4); write32(cpu,604,9);
      const status=audio.funcs._AudioUnitGetProperty(n=>[args[1],IS_RUNNING,0,0,604,600][n]??0);
      calls.push({pc,ref:args[0],property:args[2],scope:args[3],running:read32(cpu,604),status});
    } else calls.push({pc,flags:read32(cpu,args[1])});
    return 0;
  };
  const threads=pumpedThreads(),audio=audioImports(cpu,{alloc:()=>4096,free:()=>{}},guest,()=>ac,threads);
  const call=(name,...args)=>audio.funcs['_'+name](n=>args[n]??0);
  assert.equal(call('AudioComponentInstanceNew',call('AudioComponentFindNext',0,64),32),0);
  const u=read32(cpu,32);
  write32(cpu,288,RENDER); write32(cpu,292,7);
  assert.equal(call('AudioUnitSetProperty',u,CALLBACK,1,0,288,8),0);
  return {cpu,call,u,audio,threads,calls};
}

test('AudioUnit property listeners see IsRunning change on start and stop',async()=>{
  const {cpu,call,u,audio,calls}=fixture();
  assert.equal(call('AudioUnitAddPropertyListener',u,IS_RUNNING,LISTENER,0x44),0);
  assert.equal(call('AudioUnitInitialize',u),0);
  assert.equal(await call('AudioOutputUnitStart',u),0);
  assert.equal(call('AudioOutputUnitStart',u),0, 'no change, no listener call');
  assert.equal(await call('AudioOutputUnitStop',u),0);
  assert.deepEqual(calls,[
    {pc:LISTENER,ref:0x44,property:IS_RUNNING,scope:0,running:1,status:0},
    {pc:LISTENER,ref:0x44,property:IS_RUNNING,scope:0,running:0,status:0},
  ]);
  write32(cpu,600,4);
  assert.equal(call('AudioUnitGetProperty',u,IS_RUNNING,0,0,604,600),0);
  assert.equal(read32(cpu,604),0);
  assert.equal(call('AudioUnitRemovePropertyListenerWithUserData',u,IS_RUNNING,LISTENER,0x44),0);
  assert.equal(call('AudioOutputUnitStart',u),0);
  assert.equal(calls.length,2);
  audio.close();
});

test('AudioUnitGetPropertyInfo reports sizes and that IsRunning is read-only',()=>{
  const {cpu,call,u,audio}=fixture();
  assert.equal(call('AudioUnitGetPropertyInfo',u,STREAM,1,0,700,704),0);
  assert.deepEqual([read32(cpu,700),read32(cpu,704)],[40,1]);
  assert.equal(call('AudioUnitGetPropertyInfo',u,IS_RUNNING,0,0,700,704),0);
  assert.deepEqual([read32(cpu,700),read32(cpu,704)],[4,0]);
  assert.equal(call('AudioUnitGetPropertyInfo',u,0x7777,0,0,700,0),-10879);
  write32(cpu,708,1);
  assert.equal(call('AudioUnitSetProperty',u,IS_RUNNING,0,0,708,4),-10865);
  assert.equal(call('AudioUnitGetParameter',u,0,0,0,712),-10878);
  assert.equal(call('AudioUnitReset',u,0,0),0);
  audio.close();
});

test('render notifies run before and after each RemoteIO render with the action flags',async()=>{
  const {call,u,audio,threads,calls}=fixture();
  assert.equal(call('AudioUnitAddRenderNotify',u,NOTIFY,0x55),0);
  assert.equal(call('AudioUnitInitialize',u),0);
  assert.equal(call('AudioOutputUnitStart',u),0);
  await threads.pump();
  assert.ok(calls.length>=3);
  assert.deepEqual(calls.slice(0,3).map(c=>[c.pc,c.flags]),[[NOTIFY,4],[RENDER,0],[NOTIFY,8]]);
  assert.equal(calls[0].ref,0x55);
  assert.equal(calls[0].frames,calls[2].frames);
  assert.equal(call('AudioUnitRemoveRenderNotify',u,NOTIFY,0x55),0);
  const before=calls.length;
  await threads.pump();
  assert.ok(calls.slice(before).every(c=>c.pc===RENDER));
  audio.close();
});
