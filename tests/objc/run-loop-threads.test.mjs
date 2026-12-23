import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {EVENT,FINISH,runLoops,TICK} from './run-loop-fixture.mjs';

const DEFAULT='kCFRunLoopDefaultMode';

test('CFRunLoopStop ends runMode:beforeDate:, from a timer as well as from another thread',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),future=await x.send(x.cls('NSDate'),'distantFuture'),run=()=>x.send(loop,'runMode:beforeDate:',mode,future);
    await x.timer(0.5);x.onCall=()=>x.f('_CFRunLoopStop',loop);
    const parked=await run();assert.equal(parked.wait(),undefined);
    vi.advanceTimersByTime(500);assert.equal(parked.wait(),loop);
    assert.equal(await run(),1);assert.deepEqual(x.fired(),[2]);
    x.onCall=undefined;const next=await run();assert.equal(next.wait(),undefined);
    await x.on(3,()=>x.f('_CFRunLoopStop',loop));assert.equal(next.wait(),loop);assert.equal(await run(),1);
    assert.equal((await run()).wait(),undefined);
  });
});

test('a timer that fires is passed over by the runs its method makes',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),past=await x.until(-1),turn=()=>x.send(loop,'runMode:beforeDate:',mode,past);
    let depth=0;
    x.onCall=async()=>{if(depth)return;depth++;vi.advanceTimersByTime(300);assert.equal(await turn(),1);depth--;};
    await x.timer(0.1,0);vi.advanceTimersByTime(100);await turn();assert.deepEqual(x.fired(),[2]);
    assert.equal(await turn(),0);
    const repeating=await x.timer(0.1);vi.advanceTimersByTime(100);await turn();assert.deepEqual(x.fired(),[2,2]);
    x.onCall=undefined;await turn();assert.deepEqual(x.fired(),[2,2,2]);
    await x.send(repeating,'invalidate');
  });
});

test('timers fire only in the modes they were added for, a mode of the game included',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),custom=await x.str('GameMode'),common=await x.str('kCFRunLoopCommonModes'),date=await x.until(10);
    const run=async name=>x.send(loop,'runMode:beforeDate:',await x.str(name),date);
    const timer=await x.unscheduled(0.1);await x.send(loop,'addTimer:forMode:',timer,custom);
    assert.equal(await run(DEFAULT),0);
    const parked=await run('GameMode');assert.equal(parked.wait(),undefined);
    vi.advanceTimersByTime(100);assert.equal(parked.wait(),loop);
    assert.equal((await run('GameMode')).again,true);assert.deepEqual(x.fired(),[2]);
    await x.send(timer,'invalidate');assert.equal(await run('GameMode'),1);assert.equal(await run('GameMode'),0);
    const shared=await x.unscheduled(0.1);await x.send(loop,'addTimer:forMode:',shared,common);
    vi.advanceTimersByTime(100);assert.equal((await run('UITrackingRunLoopMode')).again,true);assert.deepEqual(x.fired(),[2,2]);
    assert.equal(await run('GameMode'),0);
    await x.f('_CFRunLoopAddCommonMode',loop,custom);
    vi.advanceTimersByTime(100);assert.equal((await run('GameMode')).again,true);assert.deepEqual(x.fired(),[2,2,2]);
  });
});

test('performs wait for a run in one of their modes',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),modes=await x.array([await x.str('GameMode')]),past=await x.until(-1);
    const run=async name=>x.send(loop,'runMode:beforeDate:',await x.str(name),past);
    await x.send(x.receiver,'performSelector:withObject:afterDelay:inModes:',x.sel('tick:'),0,...doubleWords(0),modes);
    const own=await x.send(x.cls('NSThread'),'currentThread');
    await x.on(1,()=>x.send(x.receiver,'performSelector:onThread:withObject:waitUntilDone:modes:',x.sel('finish:'),own,0,0,modes));
    assert.equal(await run(DEFAULT),0);assert.deepEqual(x.calls,[]);
    assert.equal(await run('GameMode'),1);assert.deepEqual(x.calls.map(([pc])=>pc).sort(),[TICK,FINISH]);
  });
});

test('the end of a thread lets go of its timers and delayed performs',async t=>{
  const x=await runLoops(t),before=await x.retained(x.receiver);
  const timer=await x.on(2,async()=>{
    const timer=await x.unscheduled(1);await x.send(await x.loop(),'addTimer:forMode:',timer,await x.str(DEFAULT));
    await x.send(x.receiver,'performSelector:withObject:afterDelay:',x.sel('tick:'),0,...doubleWords(1));
    return timer;
  });
  await x.send(timer,'retain');const held=await x.retained(timer);
  assert.equal(await x.retained(x.receiver),before+2);
  const survivor=await x.on(3,()=>x.timer(1)),others=await x.retained(survivor);
  await x.end(2);
  // The run loop lets go of it, and so does the thread, which autoreleased it.
  assert.equal(await x.retained(timer),held-2);assert.equal(await x.retained(x.receiver),before+2);
  assert.equal(await x.retained(survivor),others);assert.equal(await x.send(timer,'isValid'),1);
});

test('stream events arrive on the run loop and in the mode the stream is scheduled in',async t=>{
  const x=await runLoops(t),events=()=>x.calls.filter(([pc])=>pc===EVENT).map(([,id,,event])=>[id,event]);
  const bytes=x.heap.zero(4),data=await x.send(x.cls('NSData'),'dataWithBytes:length:',bytes,3),stream=await x.send(x.cls('NSInputStream'),'inputStreamWithData:',data),mode=await x.str('GameMode'),past=await x.until(-1),buffer=x.heap.zero(8);
  const loop=await x.on(2,()=>x.loop()),run=async(id,name)=>x.on(id,async()=>x.send(await x.loop(),'runMode:beforeDate:',await x.str(name),past));
  await x.send(stream,'setDelegate:',x.receiver);await x.send(stream,'scheduleInRunLoop:forMode:',loop,mode);await x.send(stream,'open');
  await run(1,DEFAULT);await run(1,'GameMode');assert.equal(await run(2,DEFAULT),0);assert.deepEqual(events(),[]);
  assert.equal(await run(2,'GameMode'),1);await run(2,'GameMode');assert.deepEqual(events(),[[2,1],[2,2]]);
  assert.equal(await x.send(stream,'read:maxLength:',buffer,8),3);await run(1,'GameMode');assert.equal(events().length,2);
  assert.equal(await x.send(stream,'streamStatus'),5);await run(2,'GameMode');assert.deepEqual(events().at(-1),[2,16]);
  assert.equal(await x.send(stream,'read:maxLength:',buffer,8),0);assert.equal(events().length,3);
  await x.send(stream,'removeFromRunLoop:forMode:',loop,mode);assert.equal(await run(2,'GameMode'),0);
});
