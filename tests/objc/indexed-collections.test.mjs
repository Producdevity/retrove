import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

test('NSMutableArray replaces and appends by index and releases what it replaces', async t => {
  const x = await fixture(t), make = () => x.send(x.cls('NSObject'), 'new');
  const array = await x.send(x.cls('NSMutableArray'), 'new'), [first, second, third] = [await make(), await make(), await make()];
  await x.send(array, 'setObject:atIndexedSubscript:', first, 0);
  await x.send(array, 'setObject:atIndex:', second, 1);
  assert.equal(await x.send(first, 'retainCount'), 2);
  await x.send(array, 'setObject:atIndexedSubscript:', third, 0);
  assert.equal(await x.send(first, 'retainCount'), 1);
  assert.equal(await x.send(array, 'count'), 2);
  assert.equal(await x.send(array, 'objectAtIndexedSubscript:', 0), third);
  assert.equal(await x.send(array, 'objectAtIndexedSubscript:', 1), second);
  await x.send(array, 'setObject:atIndexedSubscript:', third, 0);
  assert.equal(await x.send(third, 'retainCount'), 2);
  await assert.rejects(async () => x.send(array, 'setObject:atIndexedSubscript:', first, 3));
  await assert.rejects(async () => x.send(array, 'setObject:atIndexedSubscript:', 0, 0));
});
test('NSSet setWithObjects: reads a nil-terminated list and keeps equal objects once', async t => {
  const x = await fixture(t), string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  const set = await x.send(x.cls('NSSet'), 'setWithObjects:', await string('a'), await string('b'), await string('a'), 0, await string('c'));
  assert.equal(await x.send(set, 'count'), 2);
  assert.equal(await x.send(set, 'containsObject:', await string('b')), 1);
  assert.equal(await x.send(set, 'containsObject:', await string('c')), 0);
});
