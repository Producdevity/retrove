import {expect,test,vi} from 'vite-plus/test';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {runningApp,TICK} from './run-loop-fixture.mjs';

const INTERVAL_S=0.016;
/** Has each of the next ticks take one of `durations`, and none after those. */
const ticking=(x,durations)=>{const left=[...durations];x.onCall=async pc=>{if(pc===TICK)vi.advanceTimersByTime(left.shift()??0);};};

test('a timer that came due while its last turn ran past a refresh fires without waiting for another',async t=>{
  const x=await runningApp(t);
  await x.timer(INTERVAL_S);
  ticking(x,[35,35]);
  await x.refresh();
  expect(x.fired()).toHaveLength(3);
});
test('a timer whose turn ends before the next refresh waits for it',async t=>{
  const x=await runningApp(t);
  await x.timer(INTERVAL_S);
  ticking(x,[5,5]);
  await x.refresh();
  expect(x.fired()).toHaveLength(1);
  await x.refresh();
  expect(x.fired()).toHaveLength(2);
});
test('a late timer waits for the refresh in an app that draws with a display link',async t=>{
  const x=await runningApp(t);
  const link=await x.send(x.cls('CADisplayLink'),'displayLinkWithTarget:selector:',x.receiver,x.sel('finish:'));
  await x.send(link,'addToRunLoop:forMode:',await x.loop(),await x.str('kCFRunLoopDefaultMode'));
  await x.send(x.cls('NSTimer'),'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:',...doubleWords(INTERVAL_S),x.receiver,x.sel('tick:'),0,1);
  ticking(x,[35]);
  await x.refresh();
  expect(x.fired()).toHaveLength(1);
});
