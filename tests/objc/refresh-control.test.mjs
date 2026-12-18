import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const frameOf = async (x, view) => {
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, view, x.sel('frame'));
  return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
};

test('a refresh control starts 60 points tall and toggles its refreshing state', async t => {
  const x = await fixture(t), control = await x.send(x.cls('UIRefreshControl'), 'new');
  assert.deepEqual(await frameOf(x, control), [0, 0, 320, 60]);
  assert.equal(await x.send(control, 'isRefreshing'), 0);
  await x.send(control, 'beginRefreshing');
  assert.equal(await x.send(control, 'isRefreshing'), 1);
  assert.equal(await x.send(await x.send(await x.send(control, 'subviews'), 'objectAtIndex:', 0), 'isAnimating'), 1);
  await x.send(control, 'endRefreshing');
  assert.equal(await x.send(control, 'isRefreshing'), 0);
});

test('a table controller places its refresh control above the table', async t => {
  const x = await fixture(t), v = guestValues(x);
  const controller = await x.send(await x.send(x.cls('UITableViewController'), 'alloc'), 'initWithStyle:', 0);
  const control = await x.send(x.cls('UIRefreshControl'), 'new');
  await x.send(controller, 'setRefreshControl:', control);
  assert.equal(await x.send(controller, 'refreshControl'), control);
  const table = await x.send(controller, 'view');
  assert.equal(await x.send(control, 'superview'), table);
  assert.deepEqual(await frameOf(x, control), [0, -60, 320, 60]);
  const title = await x.send(await x.send(x.cls('NSAttributedString'), 'alloc'), 'initWithString:', await v.str('Pull'));
  await x.send(control, 'setAttributedTitle:', title);
  assert.equal(await x.send(control, 'attributedTitle'), title);
  assert.equal(await x.send(await x.send(control, 'subviews'), 'count'), 2);
});
