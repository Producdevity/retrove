import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import {audioImports} from '../src/runtime/audio/units/audio.ts';
import {tag} from '../src/runtime/audio/files/audio-file-format.ts';
import {read32,write32} from '../src/runtime/memory/guest-memory.ts';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

function session(context={sampleRate:48000,outputLatency:0.02}){
  const mem=new Uint8Array(1<<16),view=new DataView(mem.buffer);
  const cpu={read:(p,n)=>mem.slice(p,p+n),write:(p,b)=>mem.set(b,p)};
  const calls=[];
  const audio=audioImports(cpu,{alloc:()=>4096,free(){}},async(pc,args)=>{calls.push([pc,...args]);return 0;},()=>context,pumpedThreads());
  const call=(name,...args)=>audio.funcs['_'+name](n=>args[n]??0);
  const get=(property,size=8)=>{write32(cpu,100,size);const status=call('AudioSessionGetProperty',tag(property),100,200);return {status,size:read32(cpu,100)};};
  const set=(property,size,write)=>{write?.(view);return call('AudioSessionSetProperty',tag(property),size,300);};
  audio.bindSessionObjects({string:text=>text.length+1000,route:()=>2000,emptyArray:()=>3000});
  return {audio,cpu,view,call,get,set,calls};
}

test('AudioSession needs an initialized session and refuses a second initialization',()=>{
  const {call,get}=session();
  assert.equal(get('acat',4).status,tag('!ini'));
  assert.equal(call('AudioSessionSetActive',1),tag('!ini'));
  assert.equal(call('AudioSessionInitialize',0,0,0,0),0);
  assert.equal(call('AudioSessionInitialize',0,0,0,0),tag('init'));
  assert.equal(call('AudioSessionSetActive',1),0);
  assert.equal(call('AudioSessionSetActiveWithFlags',0,1),0);
  assert.equal(call('AudioSessionSetActiveWithFlags',0,2),-50);
});

test('AudioSession reports hardware values and the preferred values apps set',()=>{
  const {call,get,set,view}=session();
  call('AudioSessionInitialize',0,0,0,0);
  assert.equal(get('chsr').status,0);assert.equal(view.getFloat64(200,true),48000);
  assert.equal(get('choc',4).status,0);assert.equal(view.getUint32(200,true),2);
  assert.equal(get('chic',4).status,0);assert.equal(view.getUint32(200,true),0);
  assert.equal(get('colt',4).status,0);assert.ok(Math.abs(view.getFloat32(200,true)-0.02)<1e-6);
  assert.equal(get('chov',4).status,0);assert.equal(view.getFloat32(200,true),1);
  assert.equal(get('othr',4).status,0);assert.equal(view.getUint32(200,true),0);
  assert.equal(set('hwsr',8,v=>v.setFloat64(300,22050,true)),0);
  assert.equal(get('hwsr').status,0);assert.equal(view.getFloat64(200,true),22050);
  assert.equal(get('chsr').status,0);assert.equal(view.getFloat64(200,true),48000);
  assert.equal(set('hwsr',8,v=>v.setFloat64(300,10,true)),-50);
  assert.equal(set('iobd',4,v=>v.setFloat32(300,0.01,true)),0);
  assert.equal(get('chbd',4).status,0);assert.ok(Math.abs(view.getFloat32(200,true)-0.01)<1e-6);
  assert.equal(set('iobd',4,v=>v.setFloat32(300,5,true)),-50);
  assert.equal(set('iobd',8),tag('!siz'));
  assert.equal(get('chsr',4).status,tag('!siz'));
  assert.equal(get('chov',0).status,tag('!siz'));
  assert.equal(set('chsr',8),tag('pty?'));
  assert.equal(get('roch').status,tag('pty?'));
});

test('AudioSession categories reset overrides and gate the options each allows',()=>{
  const {call,get,set,view}=session();
  call('AudioSessionInitialize',0,0,0,0);
  assert.equal(get('acat',4).status,0);assert.equal(view.getUint32(200,true),tag('solo'));
  assert.equal(set('cmix',4,v=>v.setUint32(300,1,true)),tag('!cat'));
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('medi'),true)),0);
  assert.equal(set('cmix',4,v=>v.setUint32(300,1,true)),0);
  assert.equal(get('cmix',4).status,0);assert.equal(view.getUint32(200,true),1);
  assert.equal(set('cspk',4,v=>v.setUint32(300,1,true)),tag('!cat'));
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('plar'),true)),0);
  assert.equal(get('cmix',4).status,0);assert.equal(view.getUint32(200,true),0);
  assert.equal(set('cspk',4,v=>v.setUint32(300,1,true)),0);
  assert.equal(set('cmix',4,v=>v.setUint32(300,2,true)),-50);
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('live'),true)),0);
  assert.equal(get('acat',4).status,0);assert.equal(view.getUint32(200,true),tag('medi'));
  assert.equal(get('cspk',4).status,0);assert.equal(view.getUint32(200,true),0);
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('zzzz'),true)),tag('!cat'));
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('ambi'),true)),0);
  assert.equal(get('cmix',4).status,0);assert.equal(view.getUint32(200,true),1);
});

test('AudioSession modes must fit the category and routes describe the built-in speaker',()=>{
  const {call,get,set,view}=session();
  call('AudioSessionInitialize',0,0,0,0);
  assert.equal(set('mode',4,v=>v.setUint32(300,tag('vcct'),true)),tag('!cat'));
  call('AudioSessionSetProperty',tag('acat'),4,300);
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('plar'),true)),0);
  assert.equal(set('mode',4,v=>v.setUint32(300,tag('vcct'),true)),0);
  assert.equal(set('acat',4,v=>v.setUint32(300,tag('solo'),true)),0);
  assert.equal(get('mode',4).status,0);assert.equal(view.getUint32(200,true),tag('dflt'));
  assert.equal(get('rout',4).status,0);assert.equal(view.getUint32(200,true),1007);
  assert.equal(get('crar',4).status,0);assert.equal(view.getUint32(200,true),2000);
  assert.equal(get('srcs',4).status,0);assert.equal(view.getUint32(200,true),3000);
  assert.equal(set('ovrd',4,v=>v.setUint32(300,tag('spkr'),true)),0);
  assert.equal(set('ovrd',4,v=>v.setUint32(300,7,true)),-50);
  assert.equal(get('ovrd',4).status,tag('pty?'));
  assert.equal(get('type',4).status,tag('pty?'));
});

test('AudioSession property sizes and listeners follow the header',()=>{
  const {call,calls,audio}=session();
  assert.equal(call('AudioSessionGetPropertySize',tag('chsr'),400),tag('!ini'));
  call('AudioSessionInitialize',0,0,0,0);
  assert.equal(call('AudioSessionGetPropertySize',tag('chsr'),400),0);
  assert.equal(call('AudioSessionGetPropertySize',tag('iobd'),400),0);
  assert.equal(call('AudioSessionGetPropertySize',tag('crar'),400),0);
  assert.equal(call('AudioSessionGetPropertySize',tag('ovrd'),400),tag('pty?'));
  assert.equal(call('AudioSessionAddPropertyListener',tag('acat'),10,1),tag('pty?'));
  assert.equal(call('AudioSessionAddPropertyListener',tag('choc'),10,1),0);
  assert.equal(call('AudioSessionAddPropertyListener',tag('roch'),10,1),0);
  assert.equal(call('AudioSessionAddPropertyListener',tag('roch'),11,2),0);
  assert.equal(call('AudioSessionRemovePropertyListenerWithUserData',tag('roch'),10,1),0);
  assert.equal(call('AudioSessionRemovePropertyListener',tag('roch')),0);
  assert.equal(call('AudioSessionRemovePropertyListener',tag('acat')),tag('pty?'));
  assert.equal(calls.length,0);audio.close();
});

test('AudioSession reports the interruption type only while an end-of-interruption callback runs',async()=>{
  const listeners=new Map(),context={state:'running',sampleRate:44100,addEventListener:(n,f)=>listeners.set(n,f),removeEventListener(){}};
  const f=session(context);
  f.audio.bindSessionObjects({string:()=>1,route:()=>1,emptyArray:()=>1});
  const interrupted=[];
  const host={audioSessionNotification:async(...a)=>interrupted.push(a),audioReasonDictionary:()=>0};
  f.call('AudioSessionInitialize',0,0,77,5);
  context.state='interrupted';listeners.get('statechange')();
  await f.audio.pumpSession(host);
  context.state='running';listeners.get('statechange')();
  await f.audio.pumpSession(host);
  assert.deepEqual(f.calls.map(c=>c.slice(0,3)),[[77,5,1],[77,5,0]]);
  assert.deepEqual(interrupted.map(a=>a[0]),['AVAudioSessionInterruptionNotification','AVAudioSessionInterruptionNotification']);
  f.audio.close();
});
