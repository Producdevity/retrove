import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleWords,floatBits} from '../../src/runtime/ios/abi/scalars.ts';
import {runLoops,runningApp,RunResult,TICK} from './run-loop-fixture.mjs';

const DEFAULT='kCFRunLoopDefaultMode',CUSTOM='GameMode';
/** Runs the main loop as a game does that waits for something: until `done`, or fails. */
const waitFor=async (x,done)=>{
  const loop=await x.loop(),mode=await x.str(DEFAULT),date=await x.send(x.cls('NSDate'),'distantFuture');
  while(!done())await x.settle(()=>x.send(loop,'runMode:beforeDate:',mode,date));
};
const mainOperation=async(x,body)=>x.send(await x.send(x.cls('NSOperationQueue'),'mainQueue'),'addOperationWithBlock:',x.block(body));

test('UIKit\'s event loop performs the sources of the main run loop',async t=>{
  const x=await runningApp(t),loop=await x.loop(),seen=[];
  const source=await x.source(()=>{seen.push('source');});
  await x.f('_CFRunLoopAddSource',loop,source,await x.str('kCFRunLoopCommonModes'));
  await x.refresh();assert.deepEqual(seen,[]);
  await x.f('_CFRunLoopSourceSignal',source);await x.f('_CFRunLoopWakeUp',loop);
  await x.refresh();await x.refresh();assert.deepEqual(seen,['source']);
  // A stop does not end UIKit's own run.
  await x.f('_CFRunLoopStop',loop);await x.refresh();
  assert.equal(await x.text(await x.send(loop,'currentMode')),DEFAULT);
});

for(const [name,queue] of [['dispatch_async to the main queue',(x,body)=>x.dispatchMain(body)],['an operation of the main queue',mainOperation]]) {
  test(`${name} arrives in a run of the main loop`,async t=>{
    const x=await runningApp(t);
    await x.inApp(async()=>{let done=false;await queue(x,()=>{done=true;});await waitFor(x,()=>done);});
  });
  test(`${name} arrives while the application launches`,async t=>{
    let done=false;
    await runningApp(t,async x=>{
      await queue(x,()=>{done=true;});await waitFor(x,()=>done);
      await x.send(await x.send(x.cls('UIWindow'),'new'),'makeKeyAndVisible');
    });
    assert.ok(done);
  });
  test(`${name} waits for the one that runs, even if that runs the main loop`,async t=>{
    const x=await runningApp(t),seen=[];
    await queue(x,async()=>{
      seen.push('first');await x.dispatchMain(()=>{seen.push('block');});await mainOperation(x,()=>{seen.push('operation');});
      seen.push(await x.run(0.1));seen.push('end');
    });
    await x.refresh();await x.refresh();
    assert.deepEqual(seen.slice(0,3),['first',RunResult.TimedOut,'end']);assert.deepEqual(seen.slice(3).sort(),['block','operation']);
  });
}

test('without an application the main queue is served by the run loop too',async t=>{
  const x=await runLoops(t);let done=false;
  await x.dispatchMain(()=>{done=true;});
  assert.equal(await x.on(2,()=>x.enter(1)),RunResult.Finished);assert.equal(done,false);
  assert.equal(await x.enter(1,CUSTOM),RunResult.Finished);assert.equal(done,false);
  assert.equal(await x.enter(1,DEFAULT,1),RunResult.HandledSource);assert.equal(done,true);
});

test('delayed blocks of other queues do not wait for a block of the main queue',async t=>{
  const x=await runningApp(t);let started=0;
  const {funcs}=x.dispatch,background=funcs._dispatch_get_global_queue(()=>0);
  await x.dispatchMain(async()=>{
    const when=funcs._dispatch_time(index=>[0,0,20_000_000,0][index]);
    const [low,high]=typeof when==='bigint'?[Number(when&0xffffffffn),Number(when>>32n)]:[when,0];
    await funcs._dispatch_after(index=>[low,high,background,x.block(()=>0)][index]);
    assert.equal(x.workers.length,0);await x.run(0.1);started=x.workers.length;
  });
  await x.refresh();assert.equal(started,1);
});

test('operations of other queues start while one of the main queue runs the loop',async t=>{
  const x=await runningApp(t);let started=0;
  await mainOperation(x,async()=>{
    const queue=await x.send(x.cls('NSOperationQueue'),'new'),before=x.workers.length;
    await x.send(queue,'addOperationWithBlock:',x.block(()=>0));started=x.workers.length-before;
  });
  await x.refresh();assert.equal(started,1);
});

const link=async(x,mode)=>{
  const display=await x.send(x.cls('CADisplayLink'),'displayLinkWithTarget:selector:',x.receiver,x.sel('tick:'));
  await x.send(display,'addToRunLoop:forMode:',await x.loop(),await x.str(mode));
  return {display,count:()=>x.calls.filter(([pc,,sender])=>pc===TICK&&sender===display).length};
};

test('display links fire in runs of the main loop in their modes',async t=>{
  const x=await runningApp(t);
  await x.inApp(async()=>{
    const shown=await link(x,DEFAULT),game=await link(x,CUSTOM),both=await link(x,'kCFRunLoopCommonModes');
    await x.send(both.display,'addToRunLoop:forMode:',await x.loop(),await x.str(CUSTOM));
    await x.run(1);
    assert.ok(Math.abs(shown.count()-60)<=1,`fired ${shown.count()} times`);assert.equal(game.count(),0);assert.ok(both.count()>=59);
    const before=both.count();await x.run(1,CUSTOM);
    assert.ok(Math.abs(shown.count()-60)<=1);assert.ok(Math.abs(game.count()-60)<=1,`fired ${game.count()} times`);assert.ok(both.count()-before>=59);
    await x.send(game.display,'setPaused:',1);const still=game.count();await x.run(0.2,CUSTOM);assert.equal(game.count(),still);
    // The loop holds a link until it is in no mode any more.
    const own=await x.retained(both.display);
    await x.send(both.display,'removeFromRunLoop:forMode:',await x.loop(),await x.str(CUSTOM));assert.equal(await x.retained(both.display),own);
    await x.send(both.display,'removeFromRunLoop:forMode:',await x.loop(),await x.str('kCFRunLoopCommonModes'));assert.equal(await x.retained(both.display),own-1);
  });
});

test('a display link counts as a source and is passed over by the runs its method makes',async t=>{
  const x=await runningApp(t);
  await x.inApp(async()=>{
    const {count,display}=await link(x,CUSTOM);let inner;
    x.onCall=async pc=>{if(pc===TICK&&inner===undefined){inner=0;await x.run(0.1,CUSTOM);inner=count();}};
    assert.equal(await x.run(10,CUSTOM,1),RunResult.HandledSource);assert.equal(inner,1);
    assert.equal(await x.run(10,CUSTOM,1),RunResult.HandledSource);assert.equal(count(),2);
    await x.send(display,'invalidate');
  });
});

test('a display link that another one invalidates does not fire any more',async t=>{
  const x=await runningApp(t);
  await x.inApp(async()=>{
    const first=await link(x,DEFAULT),second=await link(x,DEFAULT);
    x.onCall=async(pc,[,,sender])=>{if(pc===TICK&&sender===first.display)await x.send(second.display,'invalidate');};
    await x.run(0.1);assert.ok(first.count()>4);assert.equal(second.count(),0);
  });
});

test('each turn of a run of the main loop has its own autorelease pool',async t=>{
  const x=await runningApp(t),objects=[];let limit=0;
  const make=async()=>{const object=await x.send(x.cls('NSObject'),'new');await x.send(object,'retain');await x.send(object,'autorelease');objects.push(object);};
  await x.inApp(async()=>{
    await make();const [outer]=objects;
    x.onCall=async pc=>{if(pc!==TICK)return;await make();const kept=(await Promise.all(objects.slice(1).map(x.retained))).filter(count=>count>1).length;limit=Math.max(limit,kept);};
    await x.timer(0.02);await x.run(1);x.onCall=undefined;
    assert.ok(objects.length>40);assert.equal(limit,1);
    assert.deepEqual(await Promise.all(objects.slice(1).map(x.retained)),objects.slice(1).map(()=>1));
    assert.equal(await x.retained(outer),2);
  });
});

/** A mouse has one identifier for all it does, a screen a new one for each touch. */
for(const [device,next] of [['mouse',id=>id],['screen',id=>id+1]])test(`touches of a ${device} arrive in a run that a touch handler makes, and in one within that`,async t=>{
  let handle,names;const seen=[],BEGAN=0,ENDED=1;
  const x=await runningApp(t,async app=>{
    names=[app.guest((self,_,touches)=>handle(BEGAN,touches)),app.guest((self,_,touches)=>handle(ENDED,touches))];
    const view=app.instance('TouchView',[['touchesBegan:withEvent:',names[BEGAN]],['touchesEnded:withEvent:',names[ENDED]]],[],app.cls('UIView'));
    app.install({'__objc_classlist':[view]});
    const frame=[0,0,320,480].map(floatBits),window=await app.send(await app.send(app.cls('UIWindow'),'alloc'),'initWithFrame:',...frame);
    await app.send(window,'addSubview:',await app.send(await app.send(view,'alloc'),'initWithFrame:',...frame));
    await app.send(window,'makeKeyAndVisible');
  });
  let depth=0,ended=0,id=1;
  const tap=()=>{id=next(id);x.screen.touch('pointerdown',50,50,id);x.screen.touch('pointerup',50,50,id);};
  handle=async kind=>{
    if(kind===BEGAN){seen.push(`began ${depth}`);return;}
    seen.push(`ended ${depth}`);
    if(depth<2){const before=ended;depth++;tap();await waitFor(x,()=>ended>before);depth--;}
    ended++;
  };
  tap();for(let index=0;index<4;index++)await x.refresh();
  assert.deepEqual(seen,['began 0','ended 0','began 1','ended 1','began 2','ended 2']);
  tap();depth=2;for(let index=0;index<4;index++)await x.refresh();assert.equal(seen.length,8);
});

test('the completions of animations that end together arrive in a run that one of them makes',async t=>{
  const x=await runningApp(t),seen=[];
  const animate=body=>x.send(x.cls('UIView'),'animateWithDuration:animations:completion:',...doubleWords(0.05),x.block(()=>0),x.block(body));
  await animate(async()=>{seen.push('first');await waitFor(x,()=>seen.includes('second'));seen.push('end');});
  await animate(()=>{seen.push('second');});await x.refresh(60);await x.refresh(60);
  assert.deepEqual(seen,['first','second','end']);
});

test('a run a game makes tells it of accelerations and of the device orientation',async t=>{
  const events=new EventTarget();vi.stubGlobal('window',events);vi.stubGlobal('navigator',{userAgent:'Android'});vi.stubGlobal('screen',{orientation:{type:'landscape-primary'}});
  const x=await runningApp(t),seen=[];
  const listener=x.instance('MotionListener',[['accelerometer:didAccelerate:',x.guest(()=>{seen.push('acceleration');})],['turned:',x.guest(()=>{seen.push('orientation');})]]);
  x.install({'__objc_classlist':[listener]});
  const delegate=await x.send(listener,'new'),center=await x.send(x.cls('NSNotificationCenter'),'defaultCenter');
  await x.inApp(async()=>{
    await x.send(center,'addObserver:selector:name:object:',delegate,x.sel('turned:'),await x.str('UIDeviceOrientationDidChangeNotification'),0);
    await x.send(await x.send(x.cls('UIDevice'),'currentDevice'),'beginGeneratingDeviceOrientationNotifications');
    await x.send(await x.send(x.cls('UIAccelerometer'),'sharedAccelerometer'),'setDelegate:',delegate);
    events.dispatchEvent(Object.assign(new Event('devicemotion'),{accelerationIncludingGravity:{x:0,y:0,z:9.80665}}));
    await x.run(0.1);assert.deepEqual(seen.toSorted(),['acceleration','orientation']);
    await x.run(0.1);assert.equal(seen.length,2);
  });
});
