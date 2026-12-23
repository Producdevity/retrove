import {vi} from 'vite-plus/test';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {canvas} from './touch-app.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {dispatchImports} from '../../src/runtime/ios/threads/dispatch.ts';
import {BlockField,BlockFlag} from '../../src/runtime/ios/threads/block-runtime.ts';

export const TICK=0x5100,FINISH=0x5200,EVENT=0x5300,LAUNCH=0x5400;
const BODIES=0x6000;
export const RunResult={Finished:1,Stopped:2,TimedOut:3,HandledSource:4};
/** `system` gives the functions of the system library a test needs. Threads whose number a test sets, a target whose calls are recorded, and a clock that waits for the test. */
export async function runLoops(t,{system,...page}={}) {
  vi.useFakeTimers({toFake:['Date','performance']});
  t.onTestFinished(()=>vi.useRealTimers());
  const thread={id:1},calls=[],exits=[],bodies=new Map(),workers=[];
  const spawnDetached=(...worker)=>workers.push(worker);
  const threads={funcs:{_pthread_self:()=>thread.id,_pthread_main_np:()=>Number(thread.id===1)},stackBottom:0,wakesAt:()=>Infinity,idle:work=>work,spawnDetached,onExit:listener=>{exits.push(listener);}};
  const call=async(pc,args)=>{const body=bodies.get(pc);if(body)return await body(...args)??0;calls.push([pc,thread.id,args[2],args[3]]);await x.onCall?.(pc,args);return 0;};
  /** The address of a guest function that runs `body` with its arguments. */
  const guest=body=>{const pc=BODIES+bodies.size*16;bodies.set(pc,body);return pc;};
  const hostGate=(_,body)=>guest((...args)=>body(index=>args[index]??0)),service=async(_,mainTurn)=>{if(mainTurn)await x.objc.pumpMainQueue();};
  const options=(cpu,heap)=>({threads,hostGate,...system&&{sys:{funcs:system(cpu,heap)}}});
  const x=await fixture(t,call,new Map(),options,{service,...page});
  const dispatch=dispatchImports(x.cpu,x.heap,threads,call,x.objc);x.objc.setDispatch(dispatch);
  const target=x.instance('Target',[['tick:',TICK],['finish:',FINISH],['stream:handleEvent:',EVENT],['application:didFinishLaunchingWithOptions:',LAUNCH]]);x.install({'__objc_classlist':[target]});
  const receiver=await x.send(target,'new');
  const timer=(seconds,repeats=1,selector='tick:')=>x.send(x.cls('NSTimer'),'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(seconds),receiver,x.sel(selector),0,repeats);
  const unscheduled=(seconds,repeats=1)=>x.send(x.cls('NSTimer'),'timerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(seconds),receiver,x.sel('tick:'),0,repeats);
  const block=body=>{const at=x.heap.zero(20);x.write(at+BlockField.Flags,BlockFlag.Global);x.write(at+BlockField.Invoke,guest(body));return at;};
  const values=guestValues(x);
  /** Runs a call that waits as its thread would: it is entered again once its wait ends. */
  const settle=async(enter,limit=500)=>{
    for(let result=await enter();;result=await enter()){
      if(!result?.again)return result;
      while(result.wait()===undefined){if(limit--<=0)throw new Error('the run loop never woke');vi.advanceTimersByTime(4);await new Promise(resolve=>setImmediate(resolve));}
    }
  };
  const run=async(seconds,mode='kCFRunLoopDefaultMode',once=0)=>{const name=await values.str(mode);return ()=>x.f('_CFRunLoopRunInMode',name,...doubleWords(seconds),once);};
  return Object.assign(x,values,{
    thread,calls,receiver,timer,unscheduled,guest,block,workers,settle,
    /** One entry of CFRunLoopRunInMode, which may have to wait. */
    enter:async(...args)=>(await run(...args))(),
    /** The result of CFRunLoopRunInMode. */
    run:async(...args)=>settle(await run(...args)),
    /** dispatch_async to the main queue, and dispatch_after to any. */
    dispatchMain:body=>dispatch.funcs._dispatch_async(index=>[dispatch.data.get('__dispatch_main_q'),block(body)][index]??0),
    dispatch,
    /** A CFRunLoopSource with a perform function, and what else its context is to call. */
    source:async(perform,{order=0,retain,release,schedule,cancel}={})=>{
      const at=x.heap.zero(40),set=(index,body)=>{if(body)x.write(at+index*4,guest(body));};
      set(2,retain);set(3,release);set(7,schedule);set(8,cancel);set(9,perform);
      return x.f('_CFRunLoopSourceCreate',0,order,at);
    },
    on:async(id,work)=>{const before=thread.id;thread.id=id;try{return await work();}finally{thread.id=before;}},
    end:async id=>{for(const listener of exits)await listener(id);},
    loop:()=>x.send(x.cls('NSRunLoop'),'currentRunLoop'),
    until:seconds=>x.send(x.cls('NSDate'),'dateWithTimeIntervalSinceNow:',...doubleWords(seconds)),
    fired:()=>calls.filter(([pc])=>pc===TICK).map(([,id])=>id),
    retained:object=>x.send(object,'retainCount'),
  });
}

const keyWindow=async x=>x.send(await x.send(x.cls('UIWindow'),'new'),'makeKeyAndVisible');
/** An application in UIKit's event loop, whose display refreshes when the test says so. */
export async function runningApp(t,launch=keyWindow) {
  const stop=new AbortController(),screen=canvas();let next,failure,ended=false;
  const x=await runLoops(t,{graphics:()=>({canvas:screen}),signal:stop.signal});
  // The renderer has its own requests for frames, so the event loop's are told by their function.
  vi.stubGlobal('requestAnimationFrame',callback=>{if(callback.name==='finish')next=callback;return 1;});vi.stubGlobal('cancelAnimationFrame',()=>{});
  x.onCall=async pc=>{if(pc===LAUNCH)await launch(x);};
  const running=x.f('_UIApplicationMain',1,0,0,await x.str('Target')).catch(error=>{failure=error;}).finally(()=>{ended=true;});
  t.onTestFinished(async()=>{stop.abort();await running;vi.unstubAllGlobals();});
  const idle=async()=>{while(!next&&!ended)await new Promise(resolve=>setImmediate(resolve));if(ended)throw failure??new Error('the application ended');};
  /** Lets `milliseconds` pass until the next refresh and waits for the turn it starts. */
  const refresh=async(milliseconds=1000/60)=>{vi.advanceTimersByTime(milliseconds);const turn=next;next=undefined;turn(performance.now());await idle();};
  await idle();x.onCall=undefined;
  /** Runs `work` in a method the event loop calls, for as many refreshes as it takes. */
  const inApp=async work=>{
    let result,ran=false;
    x.onCall=async pc=>{if(pc!==FINISH||ran)return;ran=true;result=await work();};
    await x.timer(0.001,0,'finish:');await refresh();x.onCall=undefined;
    if(!ran)throw new Error('the event loop did not call the timer');
    return result;
  };
  return Object.assign(x,{refresh,inApp,screen});
}
