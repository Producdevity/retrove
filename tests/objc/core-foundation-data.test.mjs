import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const DEALLOCATE = 0x42000000, INFO = 0x1234;
const BACKWARDS = 1, ANCHORED = 2, NOT_FOUND = 0xffffffff;
const setup = async t => {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([pc, ...args]); return 0; });
  const v = guestValues(x);
  const buffer = values => { const at = x.heap.alloc(values.length); x.cpu.write(at, Uint8Array.from(values)); return at; };
  const data = values => x.f('_CFDataCreate', 0, buffer(values), values.length);
  const constant = name => x.read(x.objc.resolveData(name));
  return {...x, ...v, calls, buffer, data, constant};
};

test('CFDataFind searches a range forwards, backwards and at its ends', async t => {
  const x = await setup(t), data = await x.data([1, 2, 3, 1, 2, 3, 1, 2]), wanted = await x.data([1, 2]);
  const find = async (location, length, flags, pattern = wanted) => {
    const result = x.heap.zero(8);
    await x.f('_CFDataFind', result, data, pattern, location, length, flags);
    return [x.read(result), x.read(result + 4)];
  };
  assert.deepEqual(await find(0, 8, 0), [0, 2]);
  assert.deepEqual(await find(1, 7, 0), [3, 2]);
  assert.deepEqual(await find(0, 8, BACKWARDS), [6, 2]);
  assert.deepEqual(await find(0, 7, BACKWARDS), [3, 2]);
  assert.deepEqual(await find(1, 7, ANCHORED), [NOT_FOUND, 0]);
  assert.deepEqual(await find(3, 5, ANCHORED), [3, 2]);
  assert.deepEqual(await find(0, 8, ANCHORED | BACKWARDS), [6, 2]);
  assert.deepEqual(await find(0, 7, ANCHORED | BACKWARDS), [NOT_FOUND, 0]);
  assert.deepEqual(await find(0, 1, 0), [NOT_FOUND, 0]);
  assert.deepEqual(await find(0, 8, 0, await x.data([3, 2])), [NOT_FOUND, 0]);
  assert.deepEqual(await find(0, 8, 0, await x.data([])), [NOT_FOUND, 0]);
});

test('CFDataCreateWithBytesNoCopy uses the buffer and gives it back through its deallocator', async t => {
  const x = await setup(t), bytes = x.buffer([5, 6, 7]);
  const context = x.heap.zero(36);
  x.write(context + 4, INFO); x.write(context + 28, DEALLOCATE);
  const allocator = await x.f('_CFAllocatorCreate', 0, context);
  const data = await x.f('_CFDataCreateWithBytesNoCopy', 0, bytes, 3, allocator);
  await x.f('_CFRelease', allocator);
  assert.equal(await x.f('_CFGetTypeID', data), await x.f('_CFDataGetTypeID'));
  assert.equal(await x.f('_CFDataGetBytePtr', data), bytes);
  assert.equal(await x.f('_CFDataGetLength', data), 3);
  assert.deepEqual(x.calls, []);
  await x.f('_CFRelease', data);
  assert.deepEqual(x.calls.map(call => call.slice(0, 3)), [[DEALLOCATE, bytes, INFO]]);

  const kept = await x.f('_CFDataCreateWithBytesNoCopy', 0, bytes, 3, x.constant('_kCFAllocatorNull'));
  await x.f('_CFRelease', kept);
  assert.equal(x.heap.live.has(bytes), true);
  const adopted = await x.f('_CFDataCreateWithBytesNoCopy', 0, bytes, 3, 0);
  await x.f('_CFRelease', adopted);
  assert.equal(x.heap.live.has(bytes), false);
});
