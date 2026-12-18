import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

test('Foundation locks contend across guest threads and resume the original waiter',async t=>{
  let thread=1;
  const x=await fixture(t,()=>{},new Map(),{threads:{funcs:{_pthread_self:()=>thread}}});
  const lock=await x.send(x.cls('NSLock'),'new');
  assert.equal(await x.send(lock,'tryLock'),1);
  assert.equal(await x.send(lock,'tryLock'),0);
  thread=2;
  assert.equal(await x.send(lock,'tryLock'),0);
  const waiting=await x.send(lock,'lock');
  assert.equal(waiting.wait(),undefined);
  await assert.rejects(x.send(lock,'unlock'),/lock operation failed/);
  thread=1;await x.send(lock,'unlock');
  assert.equal(waiting.wait(),0);
  await assert.rejects(x.send(lock,'unlock'),/lock operation failed/);
  thread=2;await x.send(lock,'unlock');await x.send(lock,'release');
});
test('recursive Foundation locks require balanced unlocks',async t=>{
  let thread=1;
  const x=await fixture(t,()=>{},new Map(),{threads:{funcs:{_pthread_self:()=>thread}}});
  const lock=await x.send(x.cls('NSRecursiveLock'),'new');
  assert.equal(await x.send(lock,'tryLock'),1);assert.equal(await x.send(lock,'tryLock'),1);
  await x.send(lock,'unlock');thread=2;assert.equal(await x.send(lock,'tryLock'),0);
  thread=1;await x.send(lock,'unlock');thread=2;assert.equal(await x.send(lock,'tryLock'),1);
  await x.send(lock,'unlock');await x.send(lock,'release');
});
test('Foundation timed locks report expiration when contended',async t=>{
  let thread=1;
  const x=await fixture(t,()=>{},new Map(),{threads:{funcs:{_pthread_self:()=>thread}}});
  const lock=await x.send(x.cls('NSLock'),'new');await x.send(lock,'lock');thread=2;
  const past=await x.send(x.cls('NSDate'),'distantPast');
  assert.equal(await x.send(lock,'lockBeforeDate:',past),0);
  thread=1;await x.send(lock,'unlock');await x.send(lock,'release');
});
const withThreads = async t => {
  const state = {thread: 1};
  const x = await fixture(t, () => {}, new Map(), {threads: {funcs: {_pthread_self: () => state.thread}}});
  return {x, state};
};
test('a condition wakes a waiter that releases the lock while it waits', async t => {
  const {x, state} = await withThreads(t);
  const condition = await x.send(x.cls('NSCondition'), 'new');
  await x.send(condition, 'lock');
  const waiting = await x.send(condition, 'wait');
  assert.equal(waiting.wait(), undefined);
  state.thread = 2;
  await x.send(condition, 'lock');
  await x.send(condition, 'signal');
  state.thread = 1;
  assert.equal(waiting.wait(), undefined);
  state.thread = 2;
  await x.send(condition, 'unlock');
  state.thread = 1;
  assert.equal(waiting.wait(), 1);
  await x.send(condition, 'unlock');
  await x.send(condition, 'release');
});
test('a condition broadcast reaches every waiter and a timed wait expires', async t => {
  const {x, state} = await withThreads(t);
  const condition = await x.send(x.cls('NSCondition'), 'new');
  const waiters = [];
  for (const thread of [1, 2]) {
    state.thread = thread;
    await x.send(condition, 'lock');
    waiters.push([thread, await x.send(condition, 'wait')]);
  }
  state.thread = 3;
  await x.send(condition, 'lock');
  await x.send(condition, 'broadcast');
  await x.send(condition, 'unlock');
  for (const [thread, waiting] of waiters) {
    state.thread = thread;
    assert.equal(waiting.wait(), 1);
    await x.send(condition, 'unlock');
  }
  state.thread = 1;
  await x.send(condition, 'lock');
  const past = await x.send(x.cls('NSDate'), 'distantPast');
  const timed = await x.send(condition, 'waitUntilDate:', past);
  assert.equal(timed.wait(), 0);
  await x.send(condition, 'unlock');
  await x.send(condition, 'release');
});
test('a condition lock grants access only for its condition', async t => {
  const {x, state} = await withThreads(t);
  const lock = await x.send(await x.send(x.cls('NSConditionLock'), 'alloc'), 'initWithCondition:', 1);
  assert.equal(await x.send(lock, 'condition'), 1);
  assert.equal(await x.send(lock, 'tryLockWhenCondition:', 2), 0);
  assert.equal(await x.send(lock, 'tryLockWhenCondition:', 1), 1);
  state.thread = 2;
  const waiting = await x.send(lock, 'lockWhenCondition:', 3);
  assert.equal(waiting.wait(), undefined);
  state.thread = 1;
  await x.send(lock, 'unlockWithCondition:', 3);
  assert.equal(await x.send(lock, 'condition'), 3);
  state.thread = 2;
  assert.equal(waiting.wait(), 0);
  const past = await x.send(x.cls('NSDate'), 'distantPast');
  state.thread = 1;
  assert.equal(await x.send(lock, 'lockWhenCondition:beforeDate:', 3, past), 0);
  assert.equal(await x.send(lock, 'lockBeforeDate:', past), 0);
  state.thread = 2;
  await x.send(lock, 'unlock');
  state.thread = 1;
  assert.equal(await x.send(lock, 'tryLock'), 1);
  await x.send(lock, 'unlock');
  await x.send(lock, 'release');
});
