import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const Guest={Launch:0x7000,Tick:0x7010,Finish:0x7020};
const PATIENCE_MS=1000;

/** Runs a parked call as its thread would, within a time that leaves no doubt it hangs. */
async function settled(enter) {
  const end=performance.now()+PATIENCE_MS;
  for(;;) {
    const result=await enter();
    if(!result?.again) return result;
    while(result.wait()===undefined) {
      if(performance.now()>end) throw new Error('the main run loop never woke');
      await new Promise(resolve=>setTimeout(resolve,2));
    }
  }
}

test('runs of the main loop while the application launches see timers, performs and flags',async t=>{
  const stop=new AbortController(),thread={id:1},calls=[];
  let launched=()=>{};
  const x=await fixture(t,async pc=>{if(pc===Guest.Launch)return launched();calls.push(pc);return 0;},new Map(),
    {threads:{funcs:{_pthread_self:()=>thread.id},wakesAt:()=>Infinity,idle:work=>work}},{signal:stop.signal});
  const {str}=guestValues(x),delegate=x.instance('LaunchDelegate',[['application:didFinishLaunchingWithOptions:',Guest.Launch],['tick:',Guest.Tick],['finish:',Guest.Finish]]);
  x.install({'__objc_classlist':[delegate]});
  let outcome;
  const work=async()=>{
    const receiver=await x.send(delegate,'new'),loop=await x.send(x.cls('NSRunLoop'),'mainRunLoop'),mode=await str('kCFRunLoopDefaultMode'),future=await x.send(x.cls('NSDate'),'distantFuture');
    const run=()=>x.send(loop,'runMode:beforeDate:',mode,future);
    // The loop turns with the display, so a flag another thread sets is seen.
    let flag=false,turns=0;setTimeout(()=>{flag=true;},40);
    while(!flag){assert.equal(await settled(run),1);turns++;}
    assert.ok(turns>0);
    await x.send(x.cls('NSTimer'),'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(0.02),receiver,x.sel('tick:'),0,0);
    while(!calls.includes(Guest.Tick))await settled(run);
    thread.id=2;await x.send(receiver,'performSelectorOnMainThread:withObject:waitUntilDone:',x.sel('finish:'),0,0);thread.id=1;
    assert.equal(await settled(run),1);assert.deepEqual(calls,[Guest.Tick,Guest.Finish]);
  };
  const done=new Promise(resolve=>{launched=async()=>{outcome=await work().catch(error=>error);resolve();return 1;};});
  const running=x.f('_UIApplicationMain',1,0,0,await str('LaunchDelegate')).catch(()=>{});
  t.onTestFinished(async()=>{stop.abort();await running;});
  await done;if(outcome)throw outcome;
});
