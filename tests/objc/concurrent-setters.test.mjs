import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';
import {guestValues} from './guest-values.mjs';

const COPY = 0x7000;
/** Setters that copy an object whose class is the app's, and so may take a while. */
const SETTERS = [
  ['NSCache', 'setName:'], ['NSOperation', 'setName:'], ['NSOperationQueue', 'setName:'], ['NSUndoManager', 'setRunLoopModes:'],
  ['NSMetadataQuery', 'setSortDescriptors:'], ['NSLayoutConstraint', 'setIdentifier:'], ['NSFileWrapper', 'setFileAttributes:'],
  ['NSProgress', 'setLocalizedDescription:'], ['UINavigationItem', 'setTitle:'], ['SKMutablePayment', 'setApplicationUsername:'],
];
for (const [name, setter] of SETTERS) test(`two threads in -[${name} ${setter}] release each value once`, async t => {
  const x = await fixture(t, async (pc, [self]) => {
    if (pc !== COPY) return undefined;
    await new Promise(resolve => setImmediate(resolve));
    return x.send(self, 'retain');
  });
  const slow = x.instance('Slow', [['copy', COPY]]);
  x.install({__objc_classlist: [slow]});
  const values = [];
  for (let i = 0; i < 3; i++) values.push(await x.send(slow, 'new'));
  const make = name => x.send(x.cls(name), 'new'), view = name === 'NSLayoutConstraint' && await make('UIView');
  const object = name === 'NSLayoutConstraint' ? await x.send(x.cls(name), 'constraintWithItem:attribute:relatedBy:toItem:attribute:multiplier:constant:', view, 7, 0, 0, 0, floatBits(1), 0)
    : name === 'NSFileWrapper' ? await x.send(await x.send(x.cls(name), 'alloc'), 'initDirectoryWithFileWrappers:', 0) : await make(name);
  const [first, second, third] = values;
  await x.send(object, setter, first);
  await Promise.all([x.send(object, setter, second), x.send(object, setter, third)]);
  const counts = () => Promise.all(values.map(value => x.send(value, 'retainCount')));
  assert.deepEqual((await counts()).sort(), [1, 1, 2]);
  await x.send(object, setter, 0);
  assert.deepEqual(await counts(), [1, 1, 1]);
});

const COMPARE = 0x7100;
test('a sort keeps what the app took out of the list or put in it meanwhile', async t => {
  let during;
  const x = await fixture(t, async (pc, args) => { if (pc === COMPARE) { await during?.(); return args[0] - args[1]; } return undefined; });
  const block = x.heap.zero(20);
  x.write(block + 12, COMPARE);
  const values = guestValues(x), objects = [];
  for (let i = 0; i < 4; i++) objects.push(await x.send(x.cls('NSObject'), 'new'));
  objects.sort((left, right) => right - left);
  const [d, c, b, a] = objects, counts = () => Promise.all(objects.map(object => x.send(object, 'retainCount')));
  const sorts = {
    function: list => x.send(list, 'sortUsingFunction:context:', COMPARE, 0),
    range: list => x.f('_CFArraySortValues', list, 0, 3, COMPARE, 0),
  };
  for (const [name, sort] of Object.entries(sorts)) {
    const list = await x.send(await x.send(x.cls('NSMutableArray'), 'alloc'), 'initWithArray:', await values.array([d, c, b]));
    const held = await counts();
    during = async () => { during = undefined; await x.send(list, 'removeObject:', c); await x.send(list, 'addObject:', a); };
    await sort(list);
    assert.deepEqual(await values.list(list), [b, d, a], name);
    during = async () => { during = undefined; await x.send(list, 'removeAllObjects'); };
    await sort(list);
    assert.equal(await x.send(list, 'count'), 0, name);
    assert.deepEqual(await counts(), held.map((count, index) => count - (objects[index] === a ? 0 : 1)), name);
  }
});
test('children that leave a CFTree while it is sorted are not in it afterwards', async t => {
  let during;
  const x = await fixture(t, async (pc, args) => { if (pc === COMPARE) { await during?.(); return args[0] - args[1]; } return undefined; });
  const node = () => x.f('_CFTreeCreate', 0, x.heap.zero(20)), root = await node(), children = [await node(), await node(), await node()].sort((left, right) => right - left);
  for (const child of children) await x.f('_CFTreeAppendChild', root, child);
  during = async () => { during = undefined; await x.f('_CFTreeRemove', children[1]); };
  await x.f('_CFTreeSortChildren', root, COMPARE, 0);
  assert.equal(await x.f('_CFTreeGetChildCount', root), 2);
  assert.deepEqual([await x.f('_CFTreeGetChildAtIndex', root, 0), await x.f('_CFTreeGetChildAtIndex', root, 1)], [children[2], children[0]]);
  assert.equal(await x.f('_CFTreeGetParent', children[1]), 0);
});
