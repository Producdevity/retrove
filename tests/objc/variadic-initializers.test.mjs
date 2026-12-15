import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

test('initWithObjects: and initWithObjectsAndKeys: retain their arguments', async t => {
  const x = await fixture(t), make = name => x.send(x.cls(name), 'alloc');
  const [a, b] = [await x.send(x.cls('NSObject'), 'new'), await x.send(x.cls('NSObject'), 'new')];
  const array = await x.send(await make('NSArray'), 'initWithObjects:', a, b);
  assert.equal(await x.send(array, 'count'), 2); assert.equal(await x.send(array, 'objectAtIndex:', 1), b);
  assert.equal(await x.send(a, 'retainCount'), 2);
  const key = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('k'));
  const dictionary = await x.send(await make('NSDictionary'), 'initWithObjectsAndKeys:', a, key);
  assert.equal(await x.send(dictionary, 'objectForKey:', key), a); assert.equal(await x.send(dictionary, 'count'), 1);
});
test('removeObjectsInRange: releases only that range and refuses a longer one', async t => {
  const x = await fixture(t), objects = [];
  const array = await x.send(x.cls('NSMutableArray'), 'new');
  for (let i = 0; i < 4; i++) { const o = await x.send(x.cls('NSObject'), 'new'); objects.push(o); await x.send(array, 'addObject:', o); await x.send(o, 'release'); }
  await x.send(array, 'removeObjectsInRange:', 1, 2);
  assert.deepEqual(objects.map(o => x.heap.live.has(o)), [true, false, false, true]);
  assert.equal(await x.send(array, 'objectAtIndex:', 1), objects[3]);
  await assert.rejects(async () => x.send(array, 'removeObjectsInRange:', 1, 2));
});
test('sortedArrayUsingFunction:context: orders by the guest comparator and passes its context', async t => {
  const calls = [];
  const x = await fixture(t, (pc, [left, right, context]) => { calls.push([pc, context]); return left > right ? 1 : -1; });
  const objects = []; for (let i = 0; i < 3; i++) objects.push(await x.send(x.cls('NSObject'), 'new'));
  const ascending = [...objects].sort((l, r) => l - r);
  const array = await x.send(x.cls('NSMutableArray'), 'arrayWithObjects:', ascending[2], ascending[0], ascending[1]);
  const list = async from => [await x.send(from, 'objectAtIndex:', 0), await x.send(from, 'objectAtIndex:', 1), await x.send(from, 'objectAtIndex:', 2)];
  assert.deepEqual(await list(await x.send(array, 'sortedArrayUsingFunction:context:', 0x7000, 42)), ascending);
  assert.equal(await x.send(array, 'objectAtIndex:', 0), ascending[2]);
  assert.ok(calls.every(([pc, context]) => pc === 0x7000 && context === 42));
  await x.send(array, 'sortUsingFunction:context:', 0x7000, 0);
  assert.deepEqual(await list(array), ascending);
});
test('doesNotRecognizeSelector: raises with the receiver and selector', async t => {
  const x = await fixture(t), object = await x.send(x.cls('NSObject'), 'new');
  await assert.rejects(async () => x.send(object, 'doesNotRecognizeSelector:', x.sel('missing:')), /-\[NSObject missing:\]/);
  await assert.rejects(async () => x.send(x.cls('NSObject'), 'doesNotRecognizeSelector:', x.sel('other')), /\+\[NSObject other\]/);
});
