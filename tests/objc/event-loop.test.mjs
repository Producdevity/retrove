import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {runningApp} from './run-loop-fixture.mjs';

/** Milliseconds between the refreshes of a display, each a little early or late as in a browser. */
const jittered=(period,index)=>period+[0.4,-0.3,0.2,-0.5,0.3,-0.1][index%6];

for(const [hertz,rate] of [[60,60],[60,30],[120,60]])
  test(`a repeating timer of 1/${rate} s keeps its rate on a ${hertz} Hz display`,async t=>{
    const x=await runningApp(t);
    await x.refresh(5);await x.timer(1/rate);await x.refresh(1000/hertz-5);
    for(let index=0;index<hertz*2;index++)await x.refresh(jittered(1000/hertz,index));
    assert.ok(Math.abs(x.fired().length-rate*2)<=1,`fired ${x.fired().length} times in two seconds`);
  });

test('a timer that is due right at the refresh keeps its rate',async t=>{
  const x=await runningApp(t);
  await x.timer(1/60);
  for(let index=0;index<120;index++)await x.refresh(jittered(1000/60,index));
  assert.ok(Math.abs(x.fired().length-120)<=2,`fired ${x.fired().length} times in 120 refreshes`);
});

test('a late timer fires once and then goes on with its schedule',async t=>{
  const x=await runningApp(t);
  const timer=await x.timer(0.1);
  await x.refresh(1050);assert.equal(x.fired().length,1);
  await x.refresh(10);assert.equal(x.fired().length,1);
  await x.refresh(40);assert.equal(x.fired().length,2);
  await x.refresh(100);assert.equal(x.fired().length,3);
  // Its method may take longer than the time to the next one, which then waits for the next turn.
  x.onCall=()=>vi.advanceTimersByTime(150);
  await x.refresh(100);assert.equal(x.fired().length,4);x.onCall=undefined;
  await x.refresh(1);assert.equal(x.fired().length,5);await x.refresh(1);assert.equal(x.fired().length,5);
  await x.send(timer,'invalidate');
});

test('fire calls the method and leaves the schedule of a repeating timer alone',async t=>{
  const x=await runningApp(t),timer=await x.timer(0.1);
  await x.refresh(60);await x.send(timer,'fire');assert.equal(x.fired().length,1);
  await x.refresh(40);assert.equal(x.fired().length,2);
  // A date set by the method counts.
  x.onCall=async()=>{await x.send(timer,'setFireDate:',await x.send(x.cls('NSDate'),'dateWithTimeIntervalSinceNow:',...doubleWords(0.5)));};
  await x.refresh(100);x.onCall=undefined;assert.equal(x.fired().length,3);
  await x.refresh(400);assert.equal(x.fired().length,3);await x.refresh(100);assert.equal(x.fired().length,4);
});
