import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {tag} from '../src/runtime/audio/files/audio-file-format.ts';
import {audioQueues} from '../src/runtime/audio/queue/audio-queue.ts';
import {read32,write32} from '../src/runtime/memory/guest-memory.ts';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

const SAMPLE_TIME_VALID=1,STOPPED=-66678,BAD_PROPERTY=-66684,BAD_SIZE=-66683,EMPTY=-66686;
function memory(){
  const b=new Uint8Array(512000);let next=1024;
  const cpu={read:(p,n)=>b.slice(p,p+n),write:(p,v)=>b.set(v,p)},view=new DataView(b.buffer);
  const heap={alloc(n){const at=next;next+=Math.ceil(n/8)*8;return at;},zero(n){return this.alloc(n);},free(){}};
  return {b,cpu,heap,view,read:p=>read32(cpu,p),write:(p,n)=>write32(cpu,p,n)};
}
/** A mono 16-bit queue at 1000 Hz so frame counts equal milliseconds. */
function fixture(callback){
  const m=memory(),calls=[],starts=[],nodes=[],context={currentTime:0,state:'running',destination:{},
    createBuffer:(channels,frames)=>({duration:frames/1000,getChannelData:()=>new Float32Array(frames)}),
    createGain:()=>({gain:{value:1},connect(){},disconnect(){}}),
    createBufferSource:()=>{const node={connect(){},disconnect(){},stop(){},start(t){starts.push([node.buffer.duration,t]);}};nodes.push(node);return node;}};
  const threads=pumpedThreads(),audio=audioQueues(m.cpu,m.heap,async(pc,args)=>{calls.push([pc,...args]);return callback?.(pc,args)??0;},()=>context,threads);
  m.view.setFloat64(100,1000,true);[tag('lpcm'),12,2,1,2,1,16].forEach((v,i)=>m.write(108+4*i,v));
  const f=(name,...args)=>audio.funcs['_AudioQueue'+name](i=>args[i]??0);
  assert.equal(f('NewOutput',100,77,5,0,0,0,20),0);
  const queue=m.read(20),buffer=frames=>{
    assert.equal(f('AllocateBuffer',queue,2*frames,24),0);const at=m.read(24);
    m.write(at+8,2*frames);return at;
  };
  const stamp=at=>({time:m.view.getFloat64(at,true),flags:m.view.getUint32(at+56,true)});
  return {...m,audio,threads,calls,starts,nodes,context,f,queue,buffer,stamp};
}

test('AudioQueue enqueue with parameters trims decoded frames and reports where the buffer plays',async()=>{
  const x=fixture(),first=x.buffer(100),second=x.buffer(100);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,first,0,0,10,20,0,0,0,200),0);
  assert.deepEqual(x.stamp(200),{time:0,flags:SAMPLE_TIME_VALID});
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,second,0,0,0,0,0,0,0,200),0);
  assert.equal(x.stamp(200).time,70);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,second,0,0,0,0,0,0,0,0),-66666);
  const third=x.buffer(10);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,third,0,0,5,5,0,0,0,200),EMPTY);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,third,0,0,0,0,0,0,0,200),0);
  assert.equal(x.f('Start',x.queue,0),0);await x.threads.pump();
  x.context.currentTime=0.1;await x.threads.pump();
  assert.deepEqual(x.starts.map(([duration])=>duration),[0.07,0.1,0.01]);
});

test('AudioQueue pads silence before a buffer whose start time is later than the queued audio',async()=>{
  const x=fixture(),first=x.buffer(50),second=x.buffer(50);
  x.view.setFloat64(300,200,true);x.view.setUint32(356,SAMPLE_TIME_VALID,true);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,first,0,0,0,0,0,0,0,0),0);
  assert.equal(x.f('EnqueueBufferWithParameters',x.queue,second,0,0,0,0,0,0,300,200),0);
  assert.equal(x.stamp(200).time,200);
  x.f('Start',x.queue,0);await x.threads.pump();
  assert.deepEqual(x.starts.map(([duration])=>duration),[0.05,0.2]);
});

test('AudioQueue current time follows the audio clock and stops at Stop',async()=>{
  const x=fixture(),buffer=x.buffer(100);
  assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),STOPPED);
  x.f('EnqueueBuffer',x.queue,buffer,0,0);x.context.currentTime=5;x.f('Start',x.queue,0);
  x.context.currentTime=5.25;
  assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),0);
  assert.deepEqual(x.stamp(300),{time:250,flags:SAMPLE_TIME_VALID});
  assert.equal(x.f('GetCurrentTime',x.queue,0,0,0),-66682);
  x.f('Pause',x.queue);x.context.currentTime=9;
  assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),0);assert.equal(x.stamp(300).time,250);
  x.f('Start',x.queue,0);x.context.currentTime=9.5;
  assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),0);assert.equal(x.stamp(300).time,750);
  x.f('Stop',x.queue,1);
  assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),STOPPED);
  x.f('Start',x.queue,0);assert.equal(x.f('GetCurrentTime',x.queue,0,300,0),0);assert.equal(x.stamp(300).time,0);
});

test('AudioQueue timelines are handles the app must create before using and can dispose',()=>{
  const x=fixture();
  x.f('Start',x.queue,0);x.write(400,9);
  assert.equal(x.f('GetCurrentTime',x.queue,99,300,400),-66682);
  assert.equal(x.f('CreateTimeline',x.queue,404),0);const timeline=x.read(404);assert.notEqual(timeline,0);
  assert.equal(x.f('GetCurrentTime',x.queue,timeline,300,400),0);assert.equal(x.read(400),0);
  assert.equal(x.f('DisposeTimeline',x.queue,timeline),0);assert.equal(x.f('DisposeTimeline',x.queue,timeline),-66682);
  assert.equal(x.f('CreateTimeline',x.queue,0),-66682);
});

test('AudioQueue reset flushes the queued buffers and calls back for each of them once',async()=>{
  const x=fixture(),first=x.buffer(100),second=x.buffer(100);
  x.f('EnqueueBuffer',x.queue,first,0,0);x.f('EnqueueBuffer',x.queue,second,0,0);
  x.f('Start',x.queue,0);await x.threads.pump();
  assert.equal(await x.f('Reset',x.queue),0);
  assert.deepEqual(x.calls.map(([pc,user,queue,buffer])=>[pc,user,queue,buffer]),[[77,5,x.queue,first],[77,5,x.queue,second]]);
  write32(x.cpu,24,4);assert.equal(x.f('GetProperty',x.queue,tag('aqrn'),28,24),0);assert.equal(x.read(28),1);
  assert.equal(x.f('EnqueueBuffer',x.queue,first,0,0),0);
  await x.threads.pump();assert.equal(x.calls.length,2);
  assert.equal(await x.f('Reset',x.queue),0);assert.equal(x.calls.length,3);
  assert.equal(await x.f('Reset',999),-66682);
});

test('AudioQueue prime reports the frames it has ready, capped by the request',()=>{
  const x=fixture(),first=x.buffer(100),second=x.buffer(50);
  x.f('EnqueueBuffer',x.queue,first,0,0);x.f('EnqueueBuffer',x.queue,second,0,0);
  assert.equal(x.f('Prime',x.queue,0,300),0);assert.equal(x.read(300),150);
  assert.equal(x.f('Prime',x.queue,120,300),0);assert.equal(x.read(300),120);
  assert.equal(x.f('Prime',x.queue,500,300),0);assert.equal(x.read(300),150);
  assert.equal(x.f('Prime',x.queue,0,0),0);assert.equal(x.f('Prime',999,0,0),-66682);
});

test('AudioQueue properties report their size and the format the queue was created with',()=>{
  const x=fixture(),sizeOf=property=>x.f('GetPropertySize',x.queue,tag(property),500);
  assert.equal(sizeOf('aqrn'),0);assert.equal(x.read(500),4);
  assert.equal(sizeOf('aqft'),0);assert.equal(x.read(500),40);
  assert.equal(sizeOf('aqmc'),BAD_PROPERTY);assert.equal(sizeOf('aqmv'),BAD_PROPERTY);
  x.write(24,40);assert.equal(x.f('GetProperty',x.queue,tag('aqft'),600,24),0);assert.equal(x.read(24),40);
  assert.equal(x.view.getFloat64(600,true),1000);assert.equal(x.read(608),tag('lpcm'));
  assert.equal([28,32].map(i=>x.read(600+i)).join(),'1,16');
  x.write(24,39);assert.equal(x.f('GetProperty',x.queue,tag('aqft'),600,24),BAD_SIZE);
  x.b.set([1,2,3],700);assert.equal(x.f('SetProperty',x.queue,tag('aqmc'),700,3),0);
  assert.equal(sizeOf('aqmc'),0);assert.equal(x.read(500),3);
  x.write(24,3);assert.equal(x.f('GetProperty',x.queue,tag('aqmc'),800,24),0);assert.deepEqual([...x.b.slice(800,803)],[1,2,3]);
  assert.equal(x.f('GetPropertySize',999,tag('aqrn'),500),-66682);
});

test('a buffer callback that disposes of the queue is the last one',async()=>{
  let x;const calls=[];
  x=fixture(async(pc,args)=>{calls.push(args[2]);x.f('Dispose',x.queue,1);return 0;});
  const first=x.buffer(100),second=x.buffer(100);
  for(const buffer of [first,second])assert.equal(x.f('EnqueueBuffer',x.queue,buffer,0,0),0);
  await x.f('Reset',x.queue);
  assert.deepEqual(calls,[first]);
});

test('AudioQueue goes on with the other queues while the callback of one waits',async()=>{
  let answer;const waiting=new Promise(resolve=>{answer=resolve;}),x=fixture((pc,[user])=>user===5?waiting:0);
  assert.equal(x.f('NewOutput',100,77,6,0,0,0,20),0);const other=x.read(20),buffer=x.buffer(10);
  assert.equal(x.f('AllocateBuffer',other,20,24),0);const second=x.read(24);x.write(second+8,20);
  x.f('EnqueueBuffer',x.queue,buffer,0,0);x.f('Start',x.queue,0);await x.threads.pump();
  x.nodes[0].onended();const held=x.threads.pump();
  x.f('EnqueueBuffer',other,second,0,0);x.f('Start',other,0);await x.threads.pump();
  assert.equal(x.starts.length,2);
  answer(0);await held;assert.equal(x.threads.pump()instanceof Promise,true);
});

test('AudioQueue does not hand back a buffer that was enqueued again while another callback waited',async()=>{
  let answer;const waiting=new Promise(resolve=>{answer=resolve;}),x=fixture(()=>waiting),first=x.buffer(10),second=x.buffer(10);
  for(const buffer of [first,second])x.f('EnqueueBuffer',x.queue,buffer,0,0);
  x.f('Start',x.queue,0);await x.threads.pump();
  for(const node of x.nodes)node.onended();
  const held=x.threads.pump();
  x.f('Stop',x.queue,1);assert.equal(x.f('EnqueueBuffer',x.queue,second,0,0),0);
  answer(0);await held;
  assert.deepEqual(x.calls.map(call=>call[3]),[first]);
  assert.equal(x.f('EnqueueBuffer',x.queue,second,0,0),-66666);
});
