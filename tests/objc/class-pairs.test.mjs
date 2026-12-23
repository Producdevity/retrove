import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const words = (x, ...values) => { const at = x.heap.zero(values.length * 4); values.forEach((v, i) => x.write(at + i * 4, v)); return at; };
function protocol(x, name, properties, adopted = []) {
  const list = words(x, 8, properties.length, ...properties.flatMap(([key, type]) => [x.heap.string(key), x.heap.string(type)]));
  return words(x, 0, x.heap.string(name), adopted.length ? words(x, adopted.length, ...adopted) : 0, 0, 0, 0, 0, properties.length ? list : 0);
}
test('a class pair is found only once registered, inherits its parent and takes methods', async t => {
  const x = await fixture(t), name = x.heap.string('Made');
  const made = x.f('_objc_allocateClassPair', x.cls('NSObject'), name, 0);
  assert.ok(made); assert.equal(x.f('_objc_getClass', name), 0);
  assert.equal(x.f('_class_addMethod', made, x.sel('answer'), 0x5000, x.heap.string('i@:')), 1);
  x.f('_objc_registerClassPair', made);
  assert.equal(x.f('_objc_getClass', name), made); assert.equal(x.f('_class_getSuperclass', made), x.cls('NSObject'));
  assert.equal(x.f('_objc_allocateClassPair', x.cls('NSObject'), name, 0), 0);
  const object = await x.send(made, 'new');
  assert.deepEqual(await x.send(object, 'answer'), {jump:0x5000}); assert.equal(await x.send(object, 'isKindOfClass:', x.cls('NSObject')), 1);
  x.f('_objc_disposeClassPair', made); assert.equal(x.f('_objc_getClass', name), 0);
});
test('class_addProtocol makes instances conform, including to adopted protocols', async t => {
  const x = await fixture(t), base = protocol(x, 'Base', []), child = protocol(x, 'Child', [], [base]);
  const made = x.f('_objc_allocateClassPair', x.cls('NSObject'), x.heap.string('Conforming'), 0);
  assert.equal(x.f('_class_conformsToProtocol', made, base), 0);
  assert.equal(x.f('_class_addProtocol', made, child), 1); assert.equal(x.f('_class_addProtocol', made, child), 0);
  assert.equal(x.f('_class_conformsToProtocol', made, base), 1);
  assert.equal(x.f('_class_addProtocol', made, protocol(x, 'Second', [])), 1);
  assert.equal(x.f('_class_conformsToProtocol', made, child), 1);
});
test('protocol properties and adopted protocols are listed, and lookup follows adoption', async t => {
  const x = await fixture(t), text = p => readString(x.cpu, p), count = x.heap.zero(4);
  const base = protocol(x, 'Base', [['identifier', 'Ti,R']]), child = protocol(x, 'Child', [['title', 'T@,C'], ['size', 'Ti']], [base]);
  const list = x.f('_protocol_copyPropertyList', child, count);
  assert.equal(x.read(count), 2); assert.equal(x.read(list + 8), 0);
  assert.equal(text(x.f('_property_getName', x.read(list + 4))), 'size');
  assert.equal(text(x.f('_property_getAttributes', x.read(list))), 'T@,C');
  const adopted = x.f('_protocol_copyProtocolList', child, count);
  assert.equal(x.read(count), 1); assert.equal(x.read(adopted), base);
  assert.equal(x.f('_protocol_copyProtocolList', base, count), 0); assert.equal(x.read(count), 0);
  const inherited = x.f('_protocol_getProperty', child, x.heap.string('identifier'), 1, 1);
  assert.equal(text(x.f('_property_getAttributes', inherited)), 'Ti,R');
  assert.equal(x.f('_protocol_getProperty', child, x.heap.string('identifier'), 0, 1), 0);
  assert.equal(x.f('_protocol_getProperty', child, x.heap.string('missing'), 1, 1), 0);
});

test('one implementation keeps the types of each method it was added for, and a method its own', async t => {
  const x = await fixture(t, undefined, undefined, {hostGate: () => 0x5400}), made = x.f('_objc_allocateClassPair', x.cls('NSObject'), x.heap.string('Typed'), 0);
  const add = (name, imp, types) => x.f('_class_addMethod', made, x.sel(name), imp, x.heap.string(types));
  const method = name => x.f('_class_getInstanceMethod', made, x.sel(name)), types = name => readString(x.cpu, x.f('_method_getTypeEncoding', method(name)));
  add('count:', 0x5000, 'i@:i'); add('scale:', 0x5000, 'f@:f'); x.f('_objc_registerClassPair', made);
  assert.deepEqual([types('count:'), types('scale:')], ['i@:i', 'f@:f']);
  const object = await x.send(made, 'new'), returns = async name => readString(x.cpu, await x.send(await x.send(object, 'methodSignatureForSelector:', x.sel(name)), 'methodReturnType'));
  assert.deepEqual([await returns('count:'), await returns('scale:')], ['i', 'f']);
  x.f('_method_setImplementation', method('scale:'), 0x5100); assert.equal(await returns('scale:'), 'f');
  // A framework's method has the types of the one the app puts in its place.
  const root = x.f('_class_getInstanceMethod', made, x.sel('hash'));
  add('app hash', 0x5300, 'I@:'); x.f('_method_exchangeImplementations', root, method('app hash'));
  assert.equal(types('hash'), 'I@:'); assert.equal(await returns('hash'), 'I');
});
