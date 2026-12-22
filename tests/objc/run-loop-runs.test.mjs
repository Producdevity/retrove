import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {runLoops,RunResult} from './run-loop-fixture.mjs';

const DEFAULT='kCFRunLoopDefaultMode',CUSTOM='GameMode';

test('a stop without a run is ignored',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop();
    await x.timer(0.5);await x.f('_CFRunLoopStop',loop);
    assert.equal((await x.enter(10)).wait(),undefined);
    await x.f('_CFRunLoopStop',loop);assert.equal(await x.enter(10),RunResult.Stopped);
    const mode=await x.str(DEFAULT),date=await x.until(10);await x.f('_CFRunLoopStop',loop);
    assert.equal((await x.send(loop,'runMode:beforeDate:',mode,date)).wait(),undefined);
  });
});

test('a stop ends with its run, whatever that run returns',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),stop=()=>x.f('_CFRunLoopStop',loop);
    // A timer that was the last thing in the mode.
    x.onCall=stop;await x.timer(0.1,0);
    assert.equal(await x.run(10),RunResult.Stopped);x.onCall=undefined;
    await x.timer(0.5);assert.equal((await x.enter(10)).wait(),undefined);await stop();await x.enter(10);
    // CFRunLoop looks for a handled source before it looks for a stop.
    const source=await x.source(stop);await x.f('_CFRunLoopAddSource',loop,source,mode);
    await x.f('_CFRunLoopSourceSignal',source);
    assert.equal(await x.enter(10,DEFAULT,1),RunResult.HandledSource);
    assert.equal((await x.enter(10,DEFAULT,1)).wait(),undefined);
  });
});

test('a stop before a nested run ends the run around it',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),results=[];
    await x.send(loop,'addTimer:forMode:',await x.unscheduled(10),await x.str(CUSTOM));
    x.onCall=async()=>{
      await x.f('_CFRunLoopStop',loop);
      results.push(await x.run(0.1,CUSTOM));
      assert.equal(await x.text(await x.send(loop,'currentMode')),DEFAULT);
    };
    await x.timer(0.1);
    assert.equal(await x.run(10),RunResult.Stopped);assert.deepEqual(results,[RunResult.TimedOut]);
    assert.equal(await x.send(loop,'currentMode'),0);
  });
});

test('a run loop holds the sources added to it',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),common=await x.str('kCFRunLoopCommonModes'),seen=[];
    const make=async (name,body)=>{const source=await x.source(async()=>{seen.push(name);await body?.();},{release:async()=>{seen.push(`${name} released`);},cancel:async()=>{seen.push(`${name} cancelled`);}});await x.f('_CFRunLoopAddSource',loop,source,mode);await x.f('_CFRelease',source);return source;};
    const source=await make('first');await x.f('_CFRunLoopSourceSignal',source);
    assert.equal(await x.enter(0),RunResult.TimedOut);assert.deepEqual(seen,['first']);
    await x.f('_CFRunLoopAddSource',loop,source,common);
    await x.f('_CFRunLoopRemoveSource',loop,source,mode);assert.deepEqual(seen,['first','first cancelled']);
    await x.f('_CFRunLoopRemoveSource',loop,source,common);
    assert.deepEqual(seen,['first','first cancelled','first cancelled','first released']);
    assert.equal(await x.enter(0),RunResult.Finished);
    // One that invalidates itself lives until its function returns.
    const own=await make('own',async()=>{await x.f('_CFRunLoopSourceInvalidate',own);assert.ok(!seen.includes('own released'));});
    await x.f('_CFRunLoopSourceSignal',own);await x.enter(0);assert.deepEqual(seen.slice(-3),['own','own cancelled','own released']);
  });
});

test('a run that is to end after a source handles only one',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),seen=[];
    for(const order of [2,1]){const source=await x.source(async()=>{seen.push(order);},{order});await x.f('_CFRunLoopAddSource',loop,source,mode);await x.f('_CFRunLoopSourceSignal',source);}
    assert.equal(await x.enter(10,DEFAULT,1),RunResult.HandledSource);assert.deepEqual(seen,[1]);
    assert.equal(await x.enter(10,DEFAULT,1),RunResult.HandledSource);assert.deepEqual(seen,[1,2]);
  });
});

test('the end of a thread takes everything off its run loop',async t=>{
  const x=await runLoops(t),cancelled=[],port=await x.send(x.cls('NSPort'),'port'),before=await x.retained(port);
  const held=await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT);
    const source=await x.source(undefined,{cancel:async(_,from)=>{cancelled.push(from);}}),observer=await x.f('_CFRunLoopObserverCreate',0,1,1,0,x.guest(()=>0),0);
    const counts=async()=>Promise.all([source,observer].map(x.retained));
    const own=await counts();
    await x.f('_CFRunLoopAddSource',loop,source,mode);await x.f('_CFRunLoopAddObserver',loop,observer,mode);await x.send(loop,'addPort:forMode:',port,mode);
    assert.deepEqual(await counts(),own.map(count=>count+1));assert.equal(await x.retained(port),before+1);
    return {loop,own,counts};
  });
  await x.end(2);
  assert.deepEqual(cancelled,[held.loop]);assert.deepEqual(await held.counts(),held.own);assert.equal(await x.retained(port),before);
});

test('a worker that waits performs the blocks it is woken for',async t=>{
  const x=await runLoops(t),ran=[];
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str(DEFAULT),date=await x.until(10),run=()=>x.send(loop,'runMode:beforeDate:',mode,date);
    await x.send(loop,'addPort:forMode:',await x.send(x.cls('NSPort'),'port'),mode);
    const parked=await run();assert.equal(parked.wait(),undefined);
    await x.on(1,async()=>{await x.f('_CFRunLoopPerformBlock',loop,mode,x.block(()=>{ran.push(x.thread.id);}));assert.equal(parked.wait(),undefined);await x.f('_CFRunLoopWakeUp',loop);});
    assert.equal(parked.wait(),loop);
    // A block is no source, so the run goes on.
    const next=await run();assert.deepEqual(ran,[2]);assert.equal(next.wait(),undefined);
  });
});

test('a queued block is something to run for, once',async t=>{
  const x=await runLoops(t);let ran=0;
  await x.on(2,async()=>{
    await x.f('_CFRunLoopPerformBlock',await x.loop(),await x.str(DEFAULT),x.block(()=>{ran++;}));
    assert.equal(await x.run(10),RunResult.Finished);assert.equal(ran,1);
  });
});

test('a port in the common modes keeps a run in each of them waiting',async t=>{
  const x=await runLoops(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),date=await x.until(1),run=async name=>x.send(loop,'runMode:beforeDate:',await x.str(name),date);
    await x.send(loop,'addPort:forMode:',await x.send(x.cls('NSPort'),'port'),await x.str('kCFRunLoopCommonModes'));
    assert.equal(await run(CUSTOM),0);
    for(const mode of [DEFAULT,'UITrackingRunLoopMode']){const parked=await run(mode);assert.equal(parked.wait(),undefined);await x.f('_CFRunLoopStop',loop);assert.equal(await run(mode),1);}
    vi.advanceTimersByTime(2000);assert.equal(await run(DEFAULT),1);
  });
});
