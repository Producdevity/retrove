import {vi} from 'vite-plus/test';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

export const TICK=0x5100,FINISH=0x5200,EVENT=0x5300,LAUNCH=0x5400;
/** Threads whose number a test sets, a target whose calls are recorded, and a clock that waits for the test. */
export async function runLoops(t,page={}) {
  vi.useFakeTimers({toFake:['Date','performance']});
  t.onTestFinished(()=>vi.useRealTimers());
  const thread={id:1},calls=[],exits=[];
  const threads={funcs:{_pthread_self:()=>thread.id},onExit:listener=>{exits.push(listener);}};
  const x=await fixture(t,async(pc,args)=>{calls.push([pc,thread.id,args[2],args[3]]);await x.onCall?.(pc,args);return 0;},new Map(),{threads},page);
  const target=x.instance('Target',[['tick:',TICK],['finish:',FINISH],['stream:handleEvent:',EVENT],['application:didFinishLaunchingWithOptions:',LAUNCH]]);x.install({'__objc_classlist':[target]});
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

/** An application in UIKit's event loop, whose display refreshes when the test says so. */
export async function runningApp(t) {
  const stop=new AbortController();let next,failure,ended=false;
  const x=await runLoops(t,{graphics:()=>({canvas:Object.assign(new EventTarget(),{style:{}})}),signal:stop.signal});
  // The renderer has its own requests for frames, so the event loop's are told by their function.
  vi.stubGlobal('requestAnimationFrame',callback=>{if(callback.name==='finish')next=callback;return 1;});vi.stubGlobal('cancelAnimationFrame',()=>{});
  x.onCall=async pc=>{if(pc===LAUNCH)await x.send(await x.send(x.cls('UIWindow'),'new'),'makeKeyAndVisible');};
  const running=x.f('_UIApplicationMain',1,0,0,await x.str('Target')).catch(error=>{failure=error;}).finally(()=>{ended=true;});
  t.onTestFinished(async()=>{stop.abort();await running;vi.unstubAllGlobals();});
  const idle=async()=>{while(!next&&!ended)await new Promise(resolve=>setImmediate(resolve));if(ended)throw failure??new Error('the application ended');};
  /** Lets `milliseconds` pass until the next refresh and waits for the turn it starts. */
  const refresh=async(milliseconds=1000/60)=>{vi.advanceTimersByTime(milliseconds);const turn=next;next=undefined;turn(performance.now());await idle();};
  await idle();x.onCall=undefined;
  return Object.assign(x,{refresh});
}
