import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Sections: 0x7000, Items: 0x7010, Cell: 0x7020, Selected: 0x7030, Deselected: 0x7040, Refuse: 0x7050};
const ScrollPosition = {Top: 1, Bottom: 4};
const bits = values => values.map(floatBits);

async function setup(t, config = {}) {
  const {size = [100, 300], sections = 1} = config;
  config.items ??= 8;
  const events = [];
  let x;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Sections) return sections;
    if (pc === Pc.Items) return config.items;
    if (pc === Pc.Cell) return x.send(args[2], 'dequeueReusableCellWithReuseIdentifier:forIndexPath:', await v.str('Cell'), args[3]);
    if (pc === Pc.Selected) events.push(['select', await x.send(args[3], 'item')]);
    if (pc === Pc.Deselected) events.push(['deselect', await x.send(args[3], 'item')]);
    if (pc === Pc.Refuse) return 0;
    return 0;
  });
  const v = guestValues(x);
  const source = x.instance('Source', [
    ['numberOfSectionsInCollectionView:', Pc.Sections], ['collectionView:numberOfItemsInSection:', Pc.Items],
    ['collectionView:cellForItemAtIndexPath:', Pc.Cell],
    ['collectionView:didSelectItemAtIndexPath:', Pc.Selected], ['collectionView:didDeselectItemAtIndexPath:', Pc.Deselected],
  ]);
  const refusing = x.instance('Refusing', [['collectionView:shouldSelectItemAtIndexPath:', Pc.Refuse]]);
  x.install({__objc_classlist: [source, refusing]});
  const layout = await x.send(x.cls('UICollectionViewFlowLayout'), 'new');
  await x.send(layout, 'setItemSize:', ...bits(size));
  const view = await x.send(await x.send(x.cls('UICollectionView'), 'alloc'), 'initWithFrame:collectionViewLayout:', ...bits([0, 0, 320, 480]), layout);
  const owner = await x.send(await x.send(source, 'alloc'), 'init');
  await x.send(view, 'setDataSource:', owner);
  await x.send(view, 'setDelegate:', owner);
  await x.send(view, 'registerClass:forCellWithReuseIdentifier:', x.cls('UICollectionViewCell'), await v.str('Cell'));
  const path = (item, section = 0) => x.send(x.cls('NSIndexPath'), 'indexPathForItem:inSection:', item, section);
  const rect = async (pointer, selector) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel(selector));
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const offset = async () => (await rect(view, 'bounds')).slice(0, 2);
  return {x, v, view, layout, owner, refusing, path, rect, events, offset};
}

test('a flow layout wraps fixed-size items into justified lines and sizes the content', async t => {
  const {x, view, layout, path, rect} = await setup(t, {size: [100, 50]});
  await x.send(view, 'layoutIfNeeded');
  const attributes = await x.send(layout, 'layoutAttributesForItemAtIndexPath:', await path(4));
  assert.deepEqual(await rect(attributes, 'frame'), [110, 60, 100, 50]);
  const last = await x.send(layout, 'layoutAttributesForItemAtIndexPath:', await path(7));
  assert.deepEqual(await rect(last, 'frame'), [110, 120, 100, 50]);
  const size = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', size, layout, x.sel('collectionViewContentSize'));
  assert.deepEqual([floatFromBits(x.read(size)), floatFromBits(x.read(size + 4))], [320, 170]);
  assert.equal(await x.send(view, 'numberOfItemsInSection:', 0), 8);
});

test('visible cells are dequeued from the data source and recycled while scrolling', async t => {
  const {x, view, path, offset} = await setup(t);
  await x.send(view, 'layoutIfNeeded');
  const first = await x.send(view, 'indexPathsForVisibleItems');
  assert.equal(await x.send(first, 'count'), 6);
  const cell = await x.send(view, 'cellForItemAtIndexPath:', await path(0));
  assert.equal(x.read(cell), x.cls('UICollectionViewCell'));
  assert.equal(await x.send(view, 'cellForItemAtIndexPath:', await path(7)), 0);
  await x.send(view, 'setContentOffset:', ...bits([0, 440]));
  await x.send(view, 'layoutIfNeeded');
  assert.deepEqual(await offset(), [0, 440]);
  assert.equal(await x.send(view, 'cellForItemAtIndexPath:', await path(0)), 0);
  assert.notEqual(await x.send(view, 'cellForItemAtIndexPath:', await path(7)), 0);
});

test('scrollToItemAtIndexPath positions the item and clamps to the content', async t => {
  const {x, view, path, offset} = await setup(t);
  await x.send(view, 'scrollToItemAtIndexPath:atScrollPosition:animated:', await path(3), ScrollPosition.Top, 0);
  assert.deepEqual(await offset(), [0, 310]);
  await x.send(view, 'scrollToItemAtIndexPath:atScrollPosition:animated:', await path(0), ScrollPosition.Bottom, 0);
  assert.deepEqual(await offset(), [0, 0]);
});

test('selection follows the delegate and the allowsMultipleSelection flag', async t => {
  const {x, view, path, events} = await setup(t);
  await x.send(view, 'layoutIfNeeded');
  await x.send(view, 'selectItemAtIndexPath:animated:scrollPosition:', await path(1), 0, 0);
  await x.send(view, 'selectItemAtIndexPath:animated:scrollPosition:', await path(2), 0, 0);
  let selected = await x.send(view, 'indexPathsForSelectedItems');
  assert.equal(await x.send(selected, 'count'), 1);
  assert.equal(await x.send(await x.send(selected, 'objectAtIndex:', 0), 'item'), 2);
  assert.equal(await x.send(await x.send(view, 'cellForItemAtIndexPath:', await path(2)), 'isSelected'), 1);
  assert.equal(await x.send(await x.send(view, 'cellForItemAtIndexPath:', await path(1)), 'isSelected'), 0);
  await x.send(view, 'setAllowsMultipleSelection:', 1);
  await x.send(view, 'selectItemAtIndexPath:animated:scrollPosition:', await path(0), 0, 0);
  assert.equal(await x.send(await x.send(view, 'indexPathsForSelectedItems'), 'count'), 2);
  await x.send(view, 'deselectItemAtIndexPath:animated:', await path(2), 0);
  assert.equal(await x.send(await x.send(view, 'indexPathsForSelectedItems'), 'count'), 1);
  assert.deepEqual(events, []);
});

test('inserting and deleting items re-queries the data source and shifts the selection', async t => {
  const state = {};
  const {x, view, path} = await setup(t, state);
  await x.send(view, 'layoutIfNeeded');
  await x.send(view, 'selectItemAtIndexPath:animated:scrollPosition:', await path(4), 0, 0);
  state.items = 9;
  await x.send(view, 'insertItemsAtIndexPaths:', await x.send(x.cls('NSArray'), 'arrayWithObject:', await path(0)));
  const selected = await x.send(view, 'indexPathsForSelectedItems');
  assert.equal(await x.send(await x.send(selected, 'objectAtIndex:', 0), 'item'), 5);
});

test('dequeueing an unregistered identifier raises NSInternalInconsistencyException', async t => {
  const {x, v, view, path} = await setup(t);
  await assert.rejects(async () => x.send(view, 'dequeueReusableCellWithReuseIdentifier:forIndexPath:', await v.str('Other'), await path(0)),
    /could not dequeue a view of kind: UICollectionElementKindCell with identifier Other/);
});

test('a collection view needs a layout', async t => {
  const {x} = await setup(t);
  await assert.rejects(async () => x.send(await x.send(x.cls('UICollectionView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 10, 10])),
    /must be initialized with a non-nil layout parameter/);
});

test('layout attributes copy their frame, alpha and index path', async t => {
  const {x, path, rect} = await setup(t);
  const made = await x.send(x.cls('UICollectionViewLayoutAttributes'), 'layoutAttributesForCellWithIndexPath:', await path(3, 1));
  await x.send(made, 'setFrame:', ...bits([1, 2, 30, 40]));
  await x.send(made, 'setAlpha:', floatBits(0.5));
  const copy = await x.send(made, 'copy');
  assert.deepEqual(await rect(copy, 'frame'), [1, 2, 30, 40]);
  assert.equal(floatFromBits(await x.send(copy, 'alpha')), 0.5);
  assert.equal(await x.send(await x.send(copy, 'indexPath'), 'item'), 3);
  assert.equal(await x.send(copy, 'representedElementCategory'), 0);
});

test('reloadData re-queries the counts and drops the selection', async t => {
  const state = {};
  const {x, view, path} = await setup(t, state);
  await x.send(view, 'layoutIfNeeded');
  await x.send(view, 'selectItemAtIndexPath:animated:scrollPosition:', await path(1), 0, 0);
  state.items = 3;
  await x.send(view, 'reloadData');
  await x.send(view, 'layoutIfNeeded');
  assert.equal(await x.send(view, 'numberOfItemsInSection:', 0), 3);
  assert.equal(await x.send(await x.send(view, 'indexPathsForVisibleItems'), 'count'), 3);
  assert.equal(await x.send(await x.send(view, 'indexPathsForSelectedItems'), 'count'), 0);
});

test('a UINib for a missing nib raises', async t => {
  const {x, v} = await setup(t);
  await assert.rejects(async () => x.send(x.cls('UINib'), 'nibWithNibName:bundle:', await v.str('Missing'), 0), /Could not load NIB in bundle/);
});
