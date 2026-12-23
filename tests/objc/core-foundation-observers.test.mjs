import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const FIRST = 0x42000100, SECOND = 0x42000110, THIRD = 0x42000120, BLOCK = 0x42000200, TIMER_BLOCK = 0x42000210, PERFORMED = 0x42000220;
const ENTRY = 1, BEFORE_TIMERS = 2, BEFORE_SOURCES = 4, BEFORE_WAITING = 32, AFTER_WAITING = 64, EXIT = 128, ALL = 0x0fffffff;
const FINISHED = 1, STOPPED = 2, TIMED_OUT = 3;
async function setup(t) {
  const calls = [];
  const base = await fixture(t, (pc, args) => { calls.push([pc, ...args]); return args[0]; });
  const x = {...base, ...guestValues(base), data: name => base.objc.resolveData(name)};
  x.objc.setDispatch({copy: async block => block, release: async () => {}});
  const loop = await x.f('_CFRunLoopGetCurrent');
  const mode = await x.str('kCFRunLoopDefaultMode');
  const observer = (activities, repeats, order, callout, info = 0) => {
    const context = x.heap.zero(20);
    x.write(context + 4, info);
    return x.f('_CFRunLoopObserverCreate', 0, activities, repeats, order, callout, context);
  };
  const block = (invoke) => { const at = x.heap.zero(20); x.write(at + 12, invoke); return at; };
  const source = async () => {
    const created = await x.f('_CFRunLoopSourceCreate', 0, 0, x.heap.zero(40));
    await x.f('_CFRunLoopAddSource', loop, created, mode);
    return created;
  };
  const activities = (pc) => calls.filter(([at]) => at === pc).map(([, , activity]) => activity);
  const run = async (seconds = 0) => {
    const result = await x.f('_CFRunLoopRunInMode', mode, ...doubleWords(seconds), 0);
    return typeof result === 'object' ? result : {again: false, result};
  };
  return {...x, calls, loop, mode, observer, block, source, activities, run};
}

test('CFRunLoopObserver reports its properties and context', async t => {
  const x = await setup(t), context = x.heap.zero(20);
  x.write(context + 4, 0x77);
  const observer = await x.f('_CFRunLoopObserverCreate', 0, BEFORE_SOURCES | EXIT, 1, 5, FIRST, context);
  assert.equal(await x.f('_CFGetTypeID', observer), await x.f('_CFRunLoopObserverGetTypeID'));
  assert.equal(await x.f('_CFRunLoopObserverGetActivities', observer), BEFORE_SOURCES | EXIT);
  assert.equal(await x.f('_CFRunLoopObserverDoesRepeat', observer), 1);
  assert.equal(await x.f('_CFRunLoopObserverGetOrder', observer), 5);
  assert.equal(await x.f('_CFRunLoopObserverIsValid', observer), 1);
  const out = x.heap.zero(20);
  await x.f('_CFRunLoopObserverGetContext', observer, out);
  assert.equal(x.read(out + 4), 0x77);
  assert.equal(await x.f('_CFRunLoopObserverCreate', 0, ALL, 0, 0, 0, 0), 0);
  await x.f('_CFRunLoopObserverInvalidate', observer);
  assert.equal(await x.f('_CFRunLoopObserverIsValid', observer), 0);
});

test('CFRunLoopObserver registration is per mode, common modes cover the default mode', async t => {
  const x = await setup(t), custom = await x.str('GameMode'), common = x.data('_kCFRunLoopCommonModes');
  const observer = await x.observer(ALL, 1, 0, FIRST);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, x.mode), 0);
  await x.f('_CFRunLoopAddObserver', x.loop, observer, x.mode);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, x.mode), 1);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, custom), 0);
  await x.f('_CFRunLoopRemoveObserver', x.loop, observer, x.mode);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, x.mode), 0);
  await x.f('_CFRunLoopAddObserver', x.loop, observer, await x.read(common));
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, x.mode), 1);
  await x.f('_CFRunLoopAddCommonMode', x.loop, custom);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, observer, custom), 1);
});

test('observers fire in activity order within a run loop turn, ordered by their order', async t => {
  const x = await setup(t), ordered = [];
  await x.source();
  const late = await x.observer(ALL, 1, 10, SECOND), early = await x.observer(ALL, 1, -5, FIRST);
  for (const observer of [late, early]) await x.f('_CFRunLoopAddObserver', x.loop, observer, x.mode);
  const {result} = await x.run(0);
  assert.equal(result, TIMED_OUT);
  const sequence = x.calls.map(([pc, , activity]) => `${pc === FIRST ? 'early' : 'late'}:${activity}`);
  assert.deepEqual(sequence, [
    `early:${ENTRY}`, `late:${ENTRY}`, `early:${BEFORE_TIMERS}`, `late:${BEFORE_TIMERS}`,
    `early:${BEFORE_SOURCES}`, `late:${BEFORE_SOURCES}`, `early:${EXIT}`, `late:${EXIT}`,
  ]);
  assert.equal(ordered.length, 0);
});

test('a waiting run loop reports BeforeWaiting and AfterWaiting around the sleep', async t => {
  const x = await setup(t);
  await x.source();
  const observer = await x.observer(ALL, 1, 0, FIRST);
  await x.f('_CFRunLoopAddObserver', x.loop, observer, x.mode);
  const first = await x.run(60);
  assert.equal(first.again, true);
  assert.deepEqual(x.activities(FIRST), [ENTRY, BEFORE_TIMERS, BEFORE_SOURCES, BEFORE_WAITING]);
  assert.equal(await x.f('_CFRunLoopIsWaiting', x.loop), 1);
  assert.equal(first.wait(), undefined);
  await x.f('_CFRunLoopStop', x.loop);
  assert.notEqual(first.wait(), undefined);
  const second = await x.run(60);
  assert.equal(second.result, STOPPED);
  assert.deepEqual(x.activities(FIRST).slice(4), [AFTER_WAITING, EXIT]);
  assert.equal(await x.f('_CFRunLoopIsWaiting', x.loop), 0);
});

test('a non-repeating observer fires once and is invalidated', async t => {
  const x = await setup(t);
  await x.source();
  const once = await x.observer(BEFORE_SOURCES | EXIT, 0, 0, FIRST);
  await x.f('_CFRunLoopAddObserver', x.loop, once, x.mode);
  await x.run(0);
  await x.run(0);
  assert.deepEqual(x.activities(FIRST), [BEFORE_SOURCES]);
  assert.equal(await x.f('_CFRunLoopObserverIsValid', once), 0);
  assert.equal(await x.f('_CFRunLoopContainsObserver', x.loop, once, x.mode), 0);
});

test('a removed or invalidated observer no longer fires', async t => {
  const x = await setup(t);
  await x.source();
  const removed = await x.observer(EXIT, 1, 0, FIRST), invalid = await x.observer(EXIT, 1, 0, SECOND);
  for (const observer of [removed, invalid]) await x.f('_CFRunLoopAddObserver', x.loop, observer, x.mode);
  await x.f('_CFRunLoopRemoveObserver', x.loop, removed, x.mode);
  await x.f('_CFRunLoopObserverInvalidate', invalid);
  await x.run(0);
  assert.deepEqual(x.calls, []);
});

test('a block observer receives the observer and the activity', async t => {
  const x = await setup(t);
  await x.source();
  const handler = x.block(BLOCK);
  const observer = await x.f('_CFRunLoopObserverCreateWithHandler', 0, BEFORE_SOURCES, 1, 0, handler);
  assert.notEqual(observer, 0);
  assert.equal(await x.f('_CFRunLoopObserverCreateWithHandler', 0, ALL, 1, 0, 0), 0);
  await x.f('_CFRunLoopAddObserver', x.loop, observer, x.mode);
  await x.run(0);
  assert.deepEqual(x.calls, [[BLOCK, handler, observer, BEFORE_SOURCES]]);
});

test('CFRunLoopPerformBlock runs the block once in the next turn of its mode', async t => {
  const x = await setup(t), other = await x.str('OtherMode');
  await x.source();
  await x.f('_CFRunLoopPerformBlock', x.loop, other, x.block(TIMER_BLOCK));
  const performed = x.block(PERFORMED);
  await x.f('_CFRunLoopPerformBlock', x.loop, x.mode, performed);
  await x.run(0);
  await x.run(0);
  assert.deepEqual(x.calls, [[PERFORMED, performed]]);
});

test('CFRunLoopPerformBlock keeps a block whose copy waits while the loop turns', async t => {
  const x = await setup(t), performed = x.block(PERFORMED), first = x.block(TIMER_BLOCK);
  await x.source();
  await x.f('_CFRunLoopPerformBlock', x.loop, x.mode, first);
  x.objc.setDispatch({copy: async block => { await x.run(0); return block; }, release: async () => {}});
  await x.f('_CFRunLoopPerformBlock', x.loop, x.mode, performed);
  await x.run(0);
  assert.deepEqual(x.calls, [[TIMER_BLOCK, first], [PERFORMED, performed]]);
});

test('CFRunLoopTimer tracks its modes, order, tolerance and repeat flag', async t => {
  const x = await setup(t), context = x.heap.zero(20);
  x.write(context + 4, 0x55);
  const timer = await x.f('_CFRunLoopTimerCreate', 0, ...doubleWords(Date.now() / 1000 - 978307200 + 30), ...doubleWords(2), 0, 3, FIRST, context);
  assert.equal(await x.f('_CFRunLoopTimerDoesRepeat', timer), 1);
  assert.equal(await x.f('_CFRunLoopTimerGetOrder', timer), 3);
  assert.equal(doubleFromBigInt(await x.f('_CFRunLoopTimerGetTolerance', timer)), 0);
  await x.f('_CFRunLoopTimerSetTolerance', timer, ...doubleWords(0.25));
  assert.equal(doubleFromBigInt(await x.f('_CFRunLoopTimerGetTolerance', timer)), 0.25);
  const out = x.heap.zero(20);
  await x.f('_CFRunLoopTimerGetContext', timer, out);
  assert.equal(x.read(out + 4), 0x55);
  const custom = await x.str('GameMode');
  assert.equal(await x.f('_CFRunLoopContainsTimer', x.loop, timer, custom), 0);
  await x.f('_CFRunLoopAddTimer', x.loop, timer, custom);
  assert.equal(await x.f('_CFRunLoopContainsTimer', x.loop, timer, custom), 1);
  assert.equal(await x.f('_CFRunLoopContainsTimer', x.loop, timer, x.mode), 0);
  const next = doubleFromBigInt(await x.f('_CFRunLoopGetNextTimerFireDate', x.loop, custom));
  assert.ok(Math.abs(next - (Date.now() / 1000 - 978307200 + 30)) < 5);
  assert.equal(doubleFromBigInt(await x.f('_CFRunLoopGetNextTimerFireDate', x.loop, x.mode)), 0);
  await x.f('_CFRunLoopRemoveTimer', x.loop, timer, custom);
  assert.equal(await x.f('_CFRunLoopContainsTimer', x.loop, timer, custom), 0);
});

test('CFRunLoopTimerCreateWithHandler calls its block with the timer', async t => {
  const x = await setup(t), handler = x.block(TIMER_BLOCK);
  const timer = await x.f('_CFRunLoopTimerCreateWithHandler', 0, ...doubleWords(0), ...doubleWords(0), 0, 0, handler);
  assert.notEqual(timer, 0);
  assert.equal(await x.f('_CFRunLoopTimerDoesRepeat', timer), 0);
  await x.send(timer, 'fire');
  assert.deepEqual(x.calls, [[TIMER_BLOCK, handler, timer]]);
  assert.equal(await x.f('_CFRunLoopTimerIsValid', timer), 0);
});

test('CFRunLoopSource reports its order, validity and context', async t => {
  const x = await setup(t), context = x.heap.zero(40);
  x.write(context + 4, 0x66);
  const source = await x.f('_CFRunLoopSourceCreate', 0, 7, context);
  assert.equal(await x.f('_CFRunLoopSourceGetOrder', source), 7);
  assert.equal(await x.f('_CFRunLoopSourceIsValid', source), 1);
  const out = x.heap.zero(40);
  await x.f('_CFRunLoopSourceGetContext', source, out);
  assert.equal(x.read(out + 4), 0x66);
  await x.f('_CFRunLoopSourceInvalidate', source);
  assert.equal(await x.f('_CFRunLoopSourceIsValid', source), 0);
});
