import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {runLoops} from './run-loop-fixture.mjs';
import {doubleFromBigInt, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Move: 0x7300, Sum: 0x7310};
/** A target whose move:to: takes an object and an integer, and whose total returns an integer. */
async function mover(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => {
    calls.push([pc, ...args.slice(2, 4)]);
    return pc === Guest.Sum ? 7 : 0;
  });
  const cls = x.instance('Mover', [['move:to:', Guest.Move, 'v16@0:4@8i12'], ['total', Guest.Sum, 'i8@0:4']]);
  x.install({__objc_classlist: [cls]});
  return {...x, ...guestValues(x), calls, target: await x.send(cls, 'new')};
}
test('prepareWithInvocationTarget: records a message with all its arguments for undo', async t => {
  const x = await mover(t), manager = await x.send(x.cls('NSUndoManager'), 'new'), piece = await x.str('piece');
  const proxy = await x.send(manager, 'prepareWithInvocationTarget:', x.target);
  assert.notEqual(proxy, x.target);
  await x.send(proxy, 'move:to:', piece, 5);
  assert.deepEqual(x.calls, []);
  assert.equal(await x.send(manager, 'canUndo'), 1);
  await x.send(manager, 'undo');
  assert.deepEqual(x.calls, [[Guest.Move, piece, 5]]);
});
test('an operation runs the invocation it was made with and boxes its result', async t => {
  const x = await mover(t);
  const signature = await x.send(x.target, 'methodSignatureForSelector:', x.sel('total'));
  const invocation = await x.send(x.cls('NSInvocation'), 'invocationWithMethodSignature:', signature);
  await x.send(invocation, 'setTarget:', x.target); await x.send(invocation, 'setSelector:', x.sel('total'));
  const operation = await x.send(await x.send(x.cls('NSInvocationOperation'), 'alloc'), 'initWithInvocation:', invocation);
  assert.equal(await x.send(operation, 'invocation'), invocation);
  await x.send(operation, 'start');
  assert.deepEqual(x.calls.map(([pc]) => pc), [Guest.Sum]);
  const at = x.heap.zero(4);
  await x.send(await x.send(operation, 'result'), 'getValue:', at);
  assert.equal(x.read(at), 7);
});
test('invokeUsingIMP: calls the given implementation', async t => {
  const x = await mover(t);
  const signature = await x.send(x.target, 'methodSignatureForSelector:', x.sel('total'));
  const invocation = await x.send(x.cls('NSInvocation'), 'invocationWithMethodSignature:', signature);
  await x.send(invocation, 'setTarget:', x.target); await x.send(invocation, 'setSelector:', x.sel('total'));
  await x.send(invocation, 'invokeUsingIMP:', 0x7320);
  assert.equal(x.calls.at(-1)[0], 0x7320);
});
test('operations and timers keep thread priority and tolerance', async t => {
  const x = await runLoops(t), operation = await x.send(x.cls('NSOperation'), 'new');
  assert.equal(doubleFromBigInt(await x.send(operation, 'threadPriority')), 0.5);
  await x.send(operation, 'setThreadPriority:', ...doubleWords(0.9));
  assert.equal(doubleFromBigInt(await x.send(operation, 'threadPriority')), 0.9);
  const timer = await x.unscheduled(1);
  assert.equal(doubleFromBigInt(await x.send(timer, 'tolerance')), 0);
  await x.send(timer, 'setTolerance:', ...doubleWords(0.25));
  assert.equal(doubleFromBigInt(await x.send(timer, 'tolerance')), 0.25);
});
test('a Mach port schedules itself, keeps its delegate and name, and sends nothing', async t => {
  const x = await fixture(t), v = guestValues(x), loop = await x.send(x.cls('NSRunLoop'), 'currentRunLoop');
  const port = await x.send(x.cls('NSMachPort'), 'portWithMachPort:', 0x1203), mode = await v.str('kCFRunLoopDefaultMode');
  assert.equal(await x.send(port, 'machPort'), 0x1203);
  const delegate = await x.send(x.cls('NSObject'), 'new');
  await x.send(port, 'setDelegate:', delegate);
  assert.equal(await x.send(port, 'delegate'), delegate);
  await x.send(port, 'scheduleInRunLoop:forMode:', loop, mode);
  await x.send(port, 'removeFromRunLoop:forMode:', loop, mode);
  const now = await x.send(x.cls('NSDate'), 'date');
  assert.equal(await x.send(port, 'sendBeforeDate:components:from:reserved:', now, 0, 0, 0), 0);
});
