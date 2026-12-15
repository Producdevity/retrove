import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const boxed = [
  ['CGPoint', 2, '{CGPoint=ff}'], ['CGSize', 2, '{CGSize=ff}'], ['CGRect', 4, '{CGRect={CGPoint=ff}{CGSize=ff}}'],
  ['CGAffineTransform', 6, '{CGAffineTransform=ffffff}'], ['CATransform3D', 16, '{CATransform3D=ffffffffffffffff}'],
];
test('NSValue boxes geometry structures and returns every word', async t => {
  const x = await fixture(t), out = x.heap.zero(80);
  const words = p => count => Array.from({length:count}, (_, i) => x.read(p + i * 4));
  for (const [name, count, encoding] of boxed) {
    const fields = Array.from({length:count}, (_, i) => floatBits(i + 0.5));
    const value = await x.send(x.cls('NSValue'), `valueWith${name}:`, ...fields);
    x.cpu.write(out, new Uint8Array(80));
    await x.f('_objc_msgSend_stret', out, value, x.sel(`${name}Value`));
    assert.deepEqual(words(out)(count), fields, name);
    assert.equal(x.read(out + count * 4), 0, name);
    await x.send(value, 'getValue:', out);
    assert.deepEqual(words(out)(count), fields, name);
    assert.equal(readString(x.cpu, await x.send(value, 'objCType')), encoding);
    const same = await x.send(x.cls('NSValue'), `valueWith${name}:`, ...fields);
    const other = await x.send(x.cls('NSValue'), `valueWith${name}:`, ...fields.slice(0, -1), 1);
    assert.equal(await x.send(value, 'isEqualToValue:', same), 1);
    assert.equal(await x.send(value, 'isEqualToValue:', other), 0);
  }
  const point = await x.send(x.cls('NSValue'), 'valueWithCGPoint:', 1, 2), size = await x.send(x.cls('NSValue'), 'valueWithCGSize:', 1, 2);
  assert.equal(await x.send(point, 'isEqualToValue:', size), 0);
});
