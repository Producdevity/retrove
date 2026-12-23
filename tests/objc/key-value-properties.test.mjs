import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Ivar = {score: 4, _name: 8, _origin: 12, ready: 20};
/** An app class with instance variables and no accessors. */
async function hero(t) {
  const x = await fixture(t), v = guestValues(x), cls = x.instance('Hero', []);
  const fields = [['score', 'i'], ['_name', '@"NSString"'], ['_origin', '{CGPoint=ff}'], ['ready', 'c']];
  const data = x.read(cls + 16), list = x.heap.zero(8 + fields.length * 20);
  x.write(data + 8, 24); x.write(data + 28, list); x.write(list, 20); x.write(list + 4, fields.length);
  fields.forEach(([name, type], index) => {
    const at = list + 8 + index * 20, offset = x.heap.zero(4);
    x.write(offset, Ivar[name]); x.write(at, offset); x.write(at + 4, x.heap.string(name)); x.write(at + 8, x.heap.string(type));
  });
  x.install({__objc_classlist: [cls]});
  const self = await x.send(cls, 'new');
  const get = async (key, object = self) => x.send(object, 'valueForKey:', await v.str(key));
  const set = async (key, value, object = self) => x.send(object, 'setValue:forKeyPath:', value, await v.str(key));
  const float = async value => x.send(x.cls('NSNumber'), 'numberWithFloat:', floatBits(value));
  const double = async object => doubleFromBigInt(await x.send(object, 'doubleValue'));
  return {...x, ...v, self, get, set, float, double};
}
test('key-value coding reads and writes scalar, object and structure variables', async t => {
  const x = await hero(t), {self} = x;
  await x.set('score', await x.number(41));
  assert.equal(x.read(self + Ivar.score), 41);
  assert.equal(await x.send(await x.get('score'), 'intValue'), 41);
  const name = await x.str('Ada');
  await x.set('name', name);
  assert.equal(await x.get('name'), name);
  await x.set('ready', await x.number(1));
  assert.equal(await x.send(await x.get('ready'), 'boolValue'), 1);
  await x.set('origin', await x.send(x.cls('NSValue'), 'valueWithCGPoint:', floatBits(3), floatBits(4)));
  assert.deepEqual([x.read(self + Ivar._origin), x.read(self + Ivar._origin + 4)].map(floatFromBits), [3, 4]);
  const at = x.heap.zero(8);
  await x.send(await x.get('origin'), 'getValue:', at);
  assert.equal(floatFromBits(x.read(at + 4)), 4);
});
test('a scalar variable refuses nil and objects without a number', async t => {
  const x = await hero(t);
  await assert.rejects(x.set('score', 0), /setNilValueForKey/);
  await x.set('score', await x.str('7 lives'));
  assert.equal(x.read(x.self + Ivar.score), 7);
  await assert.rejects(x.set('score', await x.array([])), /NSInvalidArgumentException.*scalar key score/);
  await assert.rejects(x.get('wings'), /NSUnknownKeyException/);
});
test('views and layers take their scalar and structure properties by key', async t => {
  const x = await hero(t), view = await x.send(await x.send(x.cls('UIView'), 'alloc'), 'init');
  await x.set('alpha', await x.float(0.5), view);
  assert.equal(floatFromBits(await x.send(view, 'alpha')), 0.5);
  assert.equal(await x.double(await x.get('alpha', view)), 0.5);
  await x.set('hidden', await x.number(1), view);
  assert.equal(await x.send(view, 'isHidden'), 1);
  await x.set('layer.cornerRadius', await x.float(8), view);
  assert.equal(await x.double(await x.get('cornerRadius', await x.send(view, 'layer'))), 8);
  const rect = [1, 2, 30, 40];
  await x.set('frame', await x.send(x.cls('NSValue'), 'valueWithCGRect:', ...rect.map(floatBits)), view);
  const at = x.heap.zero(16);
  await x.send(await x.get('frame', view), 'getValue:', at);
  assert.deepEqual(rect.map((_, index) => floatFromBits(x.read(at + index * 4))), rect);
});
test('mutableArrayValueForKey: writes changes back to the property', async t => {
  const x = await hero(t), [a, b] = await Promise.all(['a', 'b'].map(x.str));
  await x.set('name', await x.array([a]));
  const list = await x.send(x.self, 'mutableArrayValueForKey:', await x.str('name'));
  await x.send(list, 'addObject:', b);
  assert.deepEqual(await x.texts(await x.get('name')), ['a', 'b']);
  await x.send(list, 'removeObjectAtIndex:', 0);
  assert.deepEqual(await x.texts(await x.get('name')), ['b']);
  assert.deepEqual(await x.texts(list), ['b']);
});
test('mutableArrayValueForKey: uses the indexed accessors a class offers', async t => {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([pc, args[2], args[3]]); return 0; }), v = guestValues(x);
  const cls = x.instance('Party', [['members', 0x7200], ['insertObject:inMembersAtIndex:', 0x7210], ['removeObjectFromMembersAtIndex:', 0x7220]]);
  const methods = x.read(x.read(cls + 16) + 20);
  x.write(methods + 12, x.heap.string('@8@0:4'));
  x.install({__objc_classlist: [cls]});
  const self = await x.send(cls, 'new'), member = await v.str('m');
  const list = await x.send(self, 'mutableArrayValueForKey:', await v.str('members'));
  calls.length = 0;
  await x.send(list, 'addObject:', member); await x.send(list, 'removeAllObjects');
  assert.deepEqual(calls.map(([pc]) => pc), [0x7210, 0x7220]);
  assert.deepEqual(calls[0].slice(1), [member, 0]);
});
