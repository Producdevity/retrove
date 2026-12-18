import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

const bytes = (x, ...values) => { const at = x.heap.alloc(values.length); x.cpu.write(at, Uint8Array.from(values)); return at; };
const release = async (x, object) => { const selector = x.sel('release'); await x.f('_objc_msgSend', object, selector); };
test('NSData copies ranges out and refuses ranges past the end', async t => {
  const x = await fixture(t), data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', bytes(x, 1, 2, 3, 4, 5), 5);
  const part = await x.send(data, 'subdataWithRange:', 1, 3), out = x.heap.zero(8);
  assert.deepEqual([...x.cpu.read(await x.send(part, 'bytes'), await x.send(part, 'length'))], [2, 3, 4]);
  await x.send(data, 'getBytes:range:', out, 3, 2); assert.deepEqual([...x.cpu.read(out, 3)], [4, 5, 0]);
  await x.send(data, 'getBytes:length:', out, 99); assert.deepEqual([...x.cpu.read(out, 6)], [1, 2, 3, 4, 5, 0]);
  await assert.rejects(async () => x.send(data, 'subdataWithRange:', 4, 2), /NSRangeException.*exceeds data length/);
});
test('NSData without a copy uses the guest buffer and frees it only when it owns it', async t => {
  const x = await fixture(t), alloc = () => x.send(x.cls('NSData'), 'alloc');
  const owned = bytes(x, 7, 8), borrowed = bytes(x, 9);
  const first = await x.send(await alloc(), 'initWithBytesNoCopy:length:', owned, 2);
  const second = await x.send(await alloc(), 'initWithBytesNoCopy:length:freeWhenDone:', borrowed, 1, 0);
  assert.equal(await x.send(first, 'bytes'), owned); assert.equal(await x.send(second, 'bytes'), borrowed);
  await release(x, first); await release(x, second);
  assert.equal(x.heap.live.has(owned), false); assert.ok(x.heap.live.has(borrowed));
  const autoreleased = await x.send(x.cls('NSData'), 'dataWithBytesNoCopy:length:', bytes(x, 1), 1);
  assert.equal(await x.send(autoreleased, 'length'), 1);
});
