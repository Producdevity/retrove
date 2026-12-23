import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Speed: 0x7000, Name: 0x7010, Visit: 0x7020};

/** A guest class whose setters record their arguments, with their type encodings. */
async function guestClass(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => {
    calls.push([pc, args[2]]);
    return 0;
  });
  const cls = x.instance('Car', [['setSpeed:', Guest.Speed], ['setName:', Guest.Name], ['visit', Guest.Visit]]);
  const list = x.read(x.read(cls + 16) + 20);
  for (const [index, types] of ['v12@0:4f8', 'v12@0:4@8', 'v8@0:4'].entries())
    x.write(list + 8 + index * 12 + 4, x.heap.string(types));
  x.install({__objc_classlist: [cls]});
  return {x, v: guestValues(x), calls, car: await x.send(cls, 'new')};
}

test('setValue:forKey: unboxes numbers for scalar setters and passes objects as they are', async t => {
  const {x, v, calls, car} = await guestClass(t);
  const name = await v.str('Coupe'), speed = await x.send(x.cls('NSNumber'), 'numberWithInt:', 3);
  await x.send(car, 'setValue:forKey:', speed, await v.str('speed'));
  await x.send(car, 'setValue:forKeyPath:', name, await v.str('name'));
  assert.deepEqual(calls, [[Guest.Speed, floatBits(3)], [Guest.Name, name]]);
  await x.send(car, 'setValue:forKey:', name, await v.str('speed'));
  assert.deepEqual(calls.at(-1), [Guest.Speed, 0], 'the floatValue of a text');
  await assert.rejects(async () => x.send(car, 'setValue:forKey:', await v.array([name]), await v.str('speed')), /NSInvalidArgumentException.*scalar key speed/);
  await assert.rejects(async () => x.send(car, 'setValue:forKey:', name, await v.str('wheels')), /NSUnknownKeyException/);
});
test('sets message every member and threads report an empty call stack', async t => {
  const {x, calls, car} = await guestClass(t);
  const set = await x.send(x.cls('NSSet'), 'setWithObject:', car);
  await x.send(set, 'makeObjectsPerformSelector:', x.sel('visit'));
  assert.equal(calls.at(-1)[0], Guest.Visit);
  assert.equal(await x.send(await x.send(x.cls('NSThread'), 'callStackSymbols'), 'count'), 0);
});
test('ordered sets replace, append and remove ranges without duplicates', async t => {
  const x = await fixture(t), v = guestValues(x);
  const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map(v.str));
  const set = await x.send(await x.send(x.cls('NSMutableOrderedSet'), 'alloc'), 'initWithArray:copyItems:', await v.array([a, b, c]), 1);
  assert.deepEqual(await v.texts(set), ['a', 'b', 'c']);
  await x.send(set, 'replaceObjectAtIndex:withObject:', 1, d);
  await x.send(set, 'setObject:atIndexedSubscript:', b, 3);
  await x.send(set, 'setObject:atIndex:', a, 3);
  assert.deepEqual(await v.texts(set), ['a', 'd', 'c', 'b']);
  await x.send(set, 'removeObjectsInRange:', 1, 2);
  assert.deepEqual(await v.texts(set), ['a', 'b']);
  await assert.rejects(() => x.send(set, 'removeObjectsInRange:', 1, 5), /NSRangeException/);
});
test('URLs, number formatters and date components parse what they are given', async t => {
  const x = await fixture(t), v = guestValues(x);
  const url = async text => x.send(await x.send(x.cls('NSURL'), 'alloc'), 'initWithString:', await v.str(text));
  assert.deepEqual(await v.texts(await x.send(await url('https://example.com/a/b.png'), 'pathComponents')), ['/', 'a', 'b.png']);
  assert.equal(await url('not a url'), 0);
  const formatter = await x.send(x.cls('NSNumberFormatter'), 'new'), out = x.heap.zero(4), range = x.heap.zero(8);
  await x.send(formatter, 'setNumberStyle:', 1);
  const parse = async text => {
    x.write(range, 0);
    x.write(range + 4, text.length);
    return x.send(formatter, 'getObjectValue:forString:range:error:', out, await v.str(text), range, 0);
  };
  assert.equal(await parse('1,234'), 1);
  assert.deepEqual([await x.send(x.read(out), 'intValue'), x.read(range + 4)], [1234, 5]);
  assert.equal(await parse('none'), 0);
  const parts = await x.send(x.cls('NSDateComponents'), 'new');
  for (const [selector, value] of [['setYear:', 2013], ['setMonth:', 12], ['setDay:', 25]]) await x.send(parts, selector, value);
  assert.equal(await x.send(parts, 'date'), 0);
  await x.send(parts, 'setTimeZone:', await x.send(x.cls('NSTimeZone'), 'timeZoneWithName:', await v.str('UTC')));
  const seconds = doubleFromBigInt(await x.send(await x.send(parts, 'date'), 'timeIntervalSince1970'));
  assert.equal(seconds, Date.UTC(2013, 11, 25) / 1000);
});
test('a bundle path names resources inside one of its directories', async t => {
  const x = await fixture(t, () => 0, new Map([['Payload/Test.app/levels/one.xml', new Uint8Array()]])), v = guestValues(x);
  const find = async (name, folder) =>
    x.send(x.cls('NSBundle'), 'pathForResource:ofType:inDirectory:', await v.str(name), await v.str('xml'), await v.str(folder));
  assert.equal(await v.text(await find('one', '/Payload/Test.app/levels')), '/Payload/Test.app/levels/one.xml');
  assert.equal(await find('two', '/Payload/Test.app/levels'), 0);
});
test('objects describe themselves', async t => {
  const x = await fixture(t), v = guestValues(x);
  const object = await x.send(x.cls('NSObject'), 'new');
  assert.equal(await v.text(await x.send(object, 'description')), `<NSObject: 0x${object.toString(16)}>`);
  assert.equal(await v.text(await x.send(await v.array([await v.str('a')]), 'description')), '(\n    a\n)');
});
test('number formatters reject values outside their range and can produce decimal numbers', async t => {
  const x = await fixture(t), v = guestValues(x);
  const formatter = await x.send(x.cls('NSNumberFormatter'), 'new');
  const number = value => x.send(x.cls('NSNumber'), 'numberWithInt:', value);
  await x.send(formatter, 'setMinimum:', await number(0));
  await x.send(formatter, 'setMaximum:', await number(10));
  assert.equal(await x.send(await x.send(formatter, 'numberFromString:', await v.str('7')), 'intValue'), 7);
  assert.equal(await x.send(formatter, 'numberFromString:', await v.str('11')), 0);
  await x.send(formatter, 'setGeneratesDecimalNumbers:', 1);
  const decimal = await x.send(formatter, 'numberFromString:', await v.str('3'));
  assert.equal(await x.send(decimal, 'isKindOfClass:', x.cls('NSDecimalNumber')), 1);
  assert.equal(await x.send(formatter, 'formatterBehavior'), 1040);
  assert.equal(await x.send(await x.send(formatter, 'nilSymbol'), 'length'), 0);
});
