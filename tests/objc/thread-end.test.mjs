import {expect, test} from 'vite-plus/test';
import {doubleFromBigInt, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {runLoops} from './run-loop-fixture.mjs';

/** What iOS keeps for each thread goes when the thread ends; the tests reuse a thread's number to see that. */
const THREAD = 2, PLAIN = 0;

test('a default allocator ends with its thread', async t => {
  const x = await runLoops(t);
  await x.on(THREAD, async () => {
    x.f('_CFAllocatorSetDefault', 0x1234); expect(x.f('_CFAllocatorGetDefault')).toBe(0x1234);
    await x.end(THREAD); expect(x.f('_CFAllocatorGetDefault')).toBe(0);
  });
});
test('a decimal behavior ends with its thread, which lets go of it', async t => {
  const x = await runLoops(t), decimal = x.cls('NSDecimalNumber'), handler = await x.send(x.cls('NSDecimalNumberHandler'), 'alloc');
  await x.send(handler, 'initWithRoundingMode:scale:raiseOnExactness:raiseOnOverflow:raiseOnUnderflow:raiseOnDivideByZero:', PLAIN, 1, 0, 0, 0, 0);
  await x.on(THREAD, async () => {
    const standard = await x.send(decimal, 'defaultBehavior');
    await x.send(decimal, 'setDefaultBehavior:', handler); expect(await x.retained(handler)).toBe(2);
    await x.end(THREAD); expect(await x.retained(handler)).toBe(1); expect(await x.send(decimal, 'defaultBehavior')).toBe(standard);
  });
});
test('the current progress ends with its thread', async t => {
  const x = await runLoops(t), progress = await x.send(x.cls('NSProgress'), 'progressWithTotalUnitCount:', 4, 0);
  await x.on(THREAD, async () => {
    await x.send(progress, 'becomeCurrentWithPendingUnitCount:', 1, 0); expect(await x.send(x.cls('NSProgress'), 'currentProgress')).toBe(progress);
    await x.end(THREAD); expect(await x.send(x.cls('NSProgress'), 'currentProgress')).toBe(0);
  });
});
test('an animation transaction ends with its thread', async t => {
  const x = await runLoops(t), transaction = x.cls('CATransaction'), duration = async () => doubleFromBigInt(await x.send(transaction, 'animationDuration'));
  await x.on(THREAD, async () => {
    const standard = await duration();
    await x.send(transaction, 'setAnimationDuration:', ...doubleWords(3)); expect(await duration()).toBe(3);
    await x.end(THREAD); expect(await duration()).toBe(standard);
  });
});
