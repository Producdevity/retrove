import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const CALLOUT = 0x42000000, RELEASE = 0x42000010, INFO = 0x1234;
async function setup(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([pc, ...args]); return args[0]; });
  return {...x, ...guestValues(x), calls, data: name => x.objc.resolveData(name)};
}

test('CFRunLoop lists its modes and reports the sources registered in them', async t => {
  const x = await setup(t), loop = await x.f('_CFRunLoopGetCurrent');
  const modeNames = async () => x.texts(await x.f('_CFRunLoopCopyAllModes', loop));
  assert.deepEqual(await modeNames(), ['kCFRunLoopDefaultMode']);
  const context = x.heap.zero(40), source = await x.f('_CFRunLoopSourceCreate', 0, 0, context);
  const custom = await x.str('GameMode');
  assert.equal(await x.f('_CFRunLoopContainsSource', loop, source, custom), 0);
  await x.f('_CFRunLoopAddSource', loop, source, custom);
  assert.equal(await x.f('_CFRunLoopContainsSource', loop, source, custom), 1);
  assert.deepEqual((await modeNames()).toSorted(), ['GameMode', 'kCFRunLoopDefaultMode']);
  await x.f('_CFRunLoopRemoveSource', loop, source, custom);
  assert.equal(await x.f('_CFRunLoopContainsSource', loop, source, custom), 0);
  assert.equal(await x.f('_CFRunLoopIsWaiting', loop), 0);
});

test('CFRunLoopTimer fires its callout with the timer and info, then releases the info', async t => {
  const x = await setup(t), context = x.heap.zero(20);
  x.write(context + 4, INFO); x.write(context + 12, RELEASE);
  const timer = await x.f('_CFRunLoopTimerCreate', 0, 0, ...doubleWords(0), ...doubleWords(0), 0, 0, CALLOUT, context);
  assert.notEqual(timer, 0);
  assert.equal(await x.f('_CFRunLoopTimerIsValid', timer), 1);
  assert.equal(await x.f('_CFGetTypeID', timer), await x.f('_CFRunLoopTimerGetTypeID'));
  await x.send(timer, 'fire');
  assert.deepEqual(x.calls.filter(([pc]) => pc === CALLOUT).map(([, ...rest]) => rest.slice(0, 2)), [[timer, INFO]]);
  assert.equal(await x.f('_CFRunLoopTimerIsValid', timer), 0);
  assert.equal(await x.f('_CFRunLoopTimerCreate', 0, 0, ...doubleWords(0), ...doubleWords(0), 0, 0, 0, 0), 0);
});

test('CFRunLoopTimer repeats and reschedules from the interval and next fire date', async t => {
  const x = await setup(t), context = x.heap.zero(20);
  const timer = await x.f('_CFRunLoopTimerCreate', 0, 0, ...doubleWords(0), ...doubleWords(2.5), 0, 0, CALLOUT, context);
  assert.equal(doubleFromBigInt(await x.f('_CFRunLoopTimerGetInterval', timer)), 2.5);
  await x.send(timer, 'fire');
  await x.send(timer, 'fire');
  assert.equal(x.calls.filter(([pc]) => pc === CALLOUT).length, 2);
  assert.equal(await x.f('_CFRunLoopTimerIsValid', timer), 1);
  await x.f('_CFRunLoopTimerSetNextFireDate', timer, 0, ...doubleWords(5));
  const next = doubleFromBigInt(await x.f('_CFRunLoopTimerGetNextFireDate', timer));
  assert.ok(Math.abs(next - 5) < 1);
  await x.f('_CFRunLoopTimerInvalidate', timer);
  assert.equal(await x.f('_CFRunLoopTimerIsValid', timer), 0);
});
