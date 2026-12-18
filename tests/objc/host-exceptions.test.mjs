import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function thrower(t) {
  const thrown = [];
  const cxx = {objcType: () => 0, throwObjC: async exception => { thrown.push(exception); return 0; }};
  const x = await fixture(t, () => {}, new Map(), {cxx});
  const v = guestValues(x);
  const describe = async () => {
    const exception = thrown.at(-1);
    return [await v.text(await x.send(exception, 'name')), await v.text(await x.send(exception, 'reason'))];
  };
  return {x, v, thrown, describe};
}

test('out-of-range NSData and NSMutableData access raises a guest NSRangeException', async t => {
  const {x, v, thrown, describe} = await thrower(t);
  const data = await x.send(x.cls('NSMutableData'), 'dataWithLength:', 4);
  await x.send(data, 'subdataWithRange:', 2, 8);
  assert.equal(thrown.length, 1);
  assert.deepEqual(await describe(), ['NSRangeException', '*** -[NSData subdataWithRange:]: range {2, 8} exceeds data length 4']);
  await x.send(data, 'replaceBytesInRange:withBytes:', 3, 4, x.heap.zero(4));
  assert.equal((await describe())[0], 'NSRangeException');
  assert.equal(thrown.length, 2);
  assert.equal(x.read(data + 8), 4);
});

test('key-value coding failures and ordered set misuse raise guest exceptions', async t => {
  const {x, v, thrown, describe} = await thrower(t);
  const object = await x.send(await x.send(x.cls('NSObject'), 'alloc'), 'init');
  await x.send(object, 'valueForKey:', await v.str('missing'));
  assert.equal((await describe())[0], 'NSUndefinedKeyException');
  assert.match((await describe())[1], /not key value coding-compliant for the key missing/);
  const set = await x.send(x.cls('NSMutableOrderedSet'), 'orderedSetWithCapacity:', 0);
  await x.send(set, 'insertObject:atIndex:', await v.str('a'), 5);
  assert.deepEqual((await describe()).slice(0, 1), ['NSRangeException']);
  await x.send(set, 'addObject:', 0);
  assert.equal((await describe())[0], 'NSInvalidArgumentException');
  assert.equal(thrown.length, 3);
});

test('collection and string misuse deep in host helpers raises guest exceptions', async t => {
  const {x, v, thrown, describe} = await thrower(t);
  const array = await x.send(x.cls('NSMutableArray'), 'array');
  await x.send(array, 'addObject:', await v.str('a'));
  await x.send(array, 'replaceObjectAtIndex:withObject:', 5, await v.str('b'));
  assert.equal((await describe())[0], 'NSRangeException');
  const indexes = await x.send(x.cls('NSIndexSet'), 'indexSetWithIndex:', 0);
  await x.send(array, 'insertObjects:atIndexes:', await x.send(x.cls('NSArray'), 'array'), indexes);
  assert.equal((await describe())[0], 'NSInvalidArgumentException');
  const text = await x.send(x.cls('NSMutableString'), 'stringWithString:', await v.str('abc'));
  await x.send(text, 'deleteCharactersInRange:', 2, 5);
  assert.equal((await describe())[0], 'NSRangeException');
  assert.equal(thrown.length, 3);
});
