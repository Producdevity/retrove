import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const TICK=0x5100,DATE=0x5200;
async function setup(t) {
  vi.useFakeTimers({toFake:['Date','performance']});
  t.onTestFinished(()=>vi.useRealTimers());
  const thread={id:1},calls=[];
  const threads={funcs:{_pthread_self:()=>thread.id}};
  const x=await fixture(t,async(pc,args)=>{calls.push([pc,thread.id,args[2]]);await x.onCall?.(pc);return 0;},new Map(),{threads});
  const target=x.instance('Target',[['tick:',TICK],['finish:',DATE]]);x.install({'__objc_classlist':[target]});
  const values=guestValues(x),on=async(id,work)=>{const before=thread.id;thread.id=id;try{return await work();}finally{thread.id=before;}};
  const receiver=await x.send(target,'new');
  const timer=(seconds,repeats=1,selector='tick:')=>x.send(x.cls('NSTimer'),'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(seconds),receiver,x.sel(selector),0,repeats);
  const loop=()=>x.send(x.cls('NSRunLoop'),'currentRunLoop');
  const until=seconds=>x.send(x.cls('NSDate'),'dateWithTimeIntervalSinceNow:',...doubleWords(seconds));
  const fired=()=>calls.filter(([pc])=>pc===TICK).map(([,id])=>id);
  return Object.assign(x,values,{thread,calls,on,receiver,timer,loop,until,fired});
}
/** Runs a parked call as its thread would: waits, then enters it again with the same arguments. */
const again=async(parked,enter)=>{assert.equal(parked.again,true);assert.notEqual(parked.wait(),undefined);return enter();};

test('a timer fires only on the run loop of the thread that scheduled it',async t=>{
  const x=await setup(t);
  await x.on(2,()=>x.timer(0.1));await x.timer(0.1);
  vi.advanceTimersByTime(200);
  await x.on(3,async()=>assert.equal(await x.send(await x.loop(),'runUntilDate:',await x.until(1)),undefined));
  assert.deepEqual(x.fired(),[]);
  await x.on(2,async()=>x.send(await x.loop(),'runUntilDate:',await x.until(1)));
  assert.deepEqual(x.fired(),[2]);
});

test('run leaves at once without sources and stays while a timer repeats',async t=>{
  const x=await setup(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),run=()=>x.send(loop,'run');
    assert.equal(await run(),undefined);
    const timer=await x.timer(0.5),parked=await run();
    assert.equal(parked.wait(),undefined);
    assert.equal(await x.text(await x.send(loop,'currentMode')),'kCFRunLoopDefaultMode');
    vi.advanceTimersByTime(500);assert.equal(parked.wait(),loop);
    let next=await run();assert.deepEqual(x.fired(),[2]);assert.equal(next.again,true);
    await x.f('_CFRunLoopStop',loop);assert.equal(next.wait(),loop);
    next=await run();assert.equal(next.again,true);
    vi.advanceTimersByTime(500);x.onCall=()=>x.send(timer,'invalidate');
    assert.equal(await again(next,run),undefined);assert.deepEqual(x.fired(),[2,2]);
    assert.equal(await x.send(loop,'currentMode'),0);
  });
});

test('runUntilDate: fires timers until the date has passed',async t=>{
  const x=await setup(t);
  await x.on(2,async()=>{
    const loop=await x.loop();await x.timer(0.4);
    const date=await x.until(1),run=()=>x.send(loop,'runUntilDate:',date);
    let parked=await run();
    vi.advanceTimersByTime(400);parked=await again(parked,run);
    vi.advanceTimersByTime(400);parked=await again(parked,run);
    assert.equal(parked.wait(),undefined);
    vi.advanceTimersByTime(200);assert.equal(await again(parked,run),undefined);
    assert.deepEqual(x.fired(),[2,2]);
    assert.equal(await x.send(loop,'runUntilDate:',0),undefined);
  });
});

test('runMode:beforeDate: keeps waiting through timers and ends with a source or the date',async t=>{
  const x=await setup(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),mode=await x.str('kCFRunLoopDefaultMode'),date=await x.until(1),run=()=>x.send(loop,'runMode:beforeDate:',mode,date);
    assert.equal(await run(),0);
    await x.timer(0.4);let parked=await run();
    vi.advanceTimersByTime(400);parked=await again(parked,run);assert.deepEqual(x.fired(),[2]);
    assert.equal(parked.wait(),undefined);
    const own=await x.send(x.cls('NSThread'),'currentThread');
    await x.on(1,()=>x.send(x.receiver,'performSelector:onThread:withObject:waitUntilDone:',x.sel('finish:'),own,0,0));
    assert.equal(await again(parked,run),1);assert.deepEqual(x.calls.at(-1).slice(0,2),[DATE,2]);
    parked=await run();vi.advanceTimersByTime(700);assert.equal(await again(parked,run),1);
  });
});

test('delayed and ordered performs belong to the loop that got them and can be cancelled',async t=>{
  const x=await setup(t);
  await x.on(2,async()=>{
    const loop=await x.loop(),one=await x.str('one'),two=await x.str('two'),modes=await x.array([await x.str('kCFRunLoopDefaultMode')]);
    const ordered=value=>x.send(loop,'performSelector:target:argument:order:modes:',x.sel('tick:'),x.receiver,value,0,modes);
    const run=async()=>x.send(loop,'runUntilDate:',await x.until(-1));
    const args=()=>x.calls.splice(0).map(([,,argument])=>argument);
    await x.send(x.receiver,'performSelector:withObject:afterDelay:',x.sel('tick:'),one,...doubleWords(0));
    await ordered(two);await run();assert.deepEqual(args(),[one,two]);
    await ordered(one);await ordered(two);
    await x.send(loop,'cancelPerformSelector:target:argument:',x.sel('tick:'),x.receiver,await x.str('one'));
    await run();assert.deepEqual(args(),[two]);
    await x.send(x.receiver,'performSelector:withObject:afterDelay:',x.sel('tick:'),one,...doubleWords(0));await ordered(two);
    await x.send(loop,'cancelPerformSelectorsWithTarget:',x.receiver);await run();assert.deepEqual(args(),[one]);
    await ordered(two);await x.send(x.cls('NSObject'),'cancelPreviousPerformRequestsWithTarget:',x.receiver);await run();assert.deepEqual(args(),[two]);
  });
});

test('formatters raise for what a subclass must define and default the rest',async t=>{
  const x=await setup(t),formatter=await x.send(x.cls('NSFormatter'),'new'),value=await x.str('abc');
  for(const [selector,...args] of [['stringForObjectValue:',value],['editingStringForObjectValue:',value],['getObjectValue:forString:errorDescription:',0,value,0]])
    await assert.rejects(async()=>x.send(formatter,selector,...args),/only defined for abstract class/);
  assert.equal(await x.send(formatter,'attributedStringForObjectValue:withDefaultAttributes:',value,0),0);
  assert.equal(await x.send(formatter,'isPartialStringValid:newEditingString:errorDescription:',value,0,0),1);
  const partial=x.heap.zero(4),range=x.heap.zero(8);x.write(partial,value);
  assert.equal(await x.send(formatter,'isPartialStringValid:proposedSelectedRange:originalString:originalSelectedRange:errorDescription:',partial,range,value,0,0,0),1);
  assert.equal(x.read(partial),value);
});

test('CFStringNormalize, CFShow and CFSocketIsValid answer as CoreFoundation does',async t=>{
  const x=await fixture(t),{str,text}=guestValues(x),string=await x.send(await x.send(x.cls('NSMutableString'),'alloc'),'initWithString:',await str('é\uFB01'));
  const after=async form=>{await x.f('_CFStringNormalize',string,form);return text(string);};
  assert.equal(await after(0),'e\u0301\uFB01');assert.equal(await after(2),'é\uFB01');
  assert.equal(await after(1),'e\u0301fi');assert.equal(await after(3),'éfi');
  assert.equal(await x.f('_CFSocketIsValid',0),0);
});

test('a run loop passes a timer over while another thread is still in its method',async t=>{
  const x=await setup(t),timer=await x.timer(0.1),ends=[],running=[];
  x.onCall=()=>new Promise(end=>ends.push(end));
  for(const id of [2,3]){
    const count=ends.length;running.push(x.on(id,()=>x.send(timer,'fire')));
    while(ends.length===count)await new Promise(resolve=>setImmediate(resolve));
  }
  x.onCall=undefined;ends[0]();await running[0];
  vi.advanceTimersByTime(200);
  await x.on(1,async()=>x.send(await x.loop(),'runUntilDate:',await x.until(0)));
  assert.deepEqual(x.fired(),[2,3]);
  ends[1]();await running[1];
  await x.on(1,async()=>x.send(await x.loop(),'runUntilDate:',await x.until(0)));
  assert.equal(x.fired().length,3);
});
