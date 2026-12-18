import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {BlockFlag, BlockField, BlockRuntime} from '../../src/runtime/ios/threads/block-runtime.ts';

const BLOCK_BYTES = 20, DESCRIPTOR_SIZE = 4;

test('-[NSBlock copy] and copyWithZone: follow _Block_copy for global, stack and heap blocks', async t => {
  const x = await fixture(t);
  const malloc = x.cls('NSMallocBlock');
  const runtime = new BlockRuntime(x.cpu, x.heap, async () => {}, {
    blockClasses: new Map([['__NSConcreteMallocBlock', malloc]]), retainObject: p => p, releaseObject() {},
  });
  x.objc.setDispatch({copy: b => runtime.copy(b), release: b => runtime.release(b)});
  const descriptor = x.heap.zero(8);
  x.write(descriptor + DESCRIPTOR_SIZE, BLOCK_BYTES);
  const block = (cls, flags) => {
    const at = x.heap.zero(BLOCK_BYTES);
    x.write(at, x.cls(cls)); x.write(at + BlockField.Flags, flags); x.write(at + BlockField.Descriptor, descriptor);
    return at;
  };
  const global = block('NSGlobalBlock', BlockFlag.Global);
  assert.equal(await x.send(global, 'copy'), global);
  assert.equal(await x.send(global, 'copyWithZone:', 0), global);

  const stack = block('NSStackBlock', 0);
  const heap = await x.send(stack, 'copy');
  assert.notEqual(heap, stack);
  assert.equal(x.read(heap), malloc);
  assert.equal(x.read(heap + BlockField.Flags), BlockFlag.OnHeap | 1);
  assert.equal(await x.send(heap, 'copyWithZone:', 0), heap);
  assert.equal(x.read(heap + BlockField.Flags) & BlockFlag.CountMask, 2);
});
