import {vi} from 'vite-plus/test';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

export const TICK=0x5100,FINISH=0x5200,EVENT=0x5300;
/** Threads whose number a test sets, a target whose calls are recorded, and a clock that waits for the test. */
export async function runLoops(t) {
  vi.useFakeTimers({toFake:['Date','performance']});
  t.onTestFinished(()=>vi.useRealTimers());
  const thread={id:1},calls=[],exits=[];
  const threads={funcs:{_pthread_self:()=>thread.id},onExit:listener=>{exits.push(listener);}};
  const x=await fixture(t,async(pc,args)=>{calls.push([pc,thread.id,args[2],args[3]]);await x.onCall?.(pc,args);return 0;},new Map(),{threads});
  const target=x.instance('Target',[['tick:',TICK],['finish:',FINISH],['stream:handleEvent:',EVENT]]);x.install({'__objc_classlist':[target]});
  const receiver=await x.send(target,'new');
  const timer=(seconds,repeats=1,selector='tick:')=>x.send(x.cls('NSTimer'),'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(seconds),receiver,x.sel(selector),0,repeats);
  const unscheduled=(seconds,repeats=1)=>x.send(x.cls('NSTimer'),'timerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(seconds),receiver,x.sel('tick:'),0,repeats);
  return Object.assign(x,guestValues(x),{
    thread,calls,receiver,timer,unscheduled,
    on:async(id,work)=>{const before=thread.id;thread.id=id;try{return await work();}finally{thread.id=before;}},
    end:async id=>{for(const listener of exits)await listener(id);},
    loop:()=>x.send(x.cls('NSRunLoop'),'currentRunLoop'),
    until:seconds=>x.send(x.cls('NSDate'),'dateWithTimeIntervalSinceNow:',...doubleWords(seconds)),
    fired:()=>calls.filter(([pc])=>pc===TICK).map(([,id])=>id),
    retained:object=>x.send(object,'retainCount'),
  });
}
