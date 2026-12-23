import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Sections: 0x7000, Items: 0x7010, Cell: 0x7020, Selected: 0x7030, Deselected: 0x7040, Refuse: 0x7050, Prepare: 0x7060, Finalize: 0x7070, Done: 0x7081};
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
    if (pc === Pc.Done || pc === Pc.Done - 1) events.push(['done', args[1], args[2]]);
    if (pc === Pc.Finalize) events.push(['finalize']);
    if (pc === Pc.Prepare) for (const item of await v.list(args[2])) {
      const at = async selector => { const path = await x.send(item, selector); return path ? [await x.send(path, 'section'), await x.send(path, 'item')] : null; };
      events.push([await x.send(item, 'updateAction'), await at('indexPathBeforeUpdate'), await at('indexPathAfterUpdate')]);
    }
    return 0;
  });
  const v = guestValues(x);
  const source = x.instance('Source', [
    ['numberOfSectionsInCollectionView:', Pc.Sections], ['collectionView:numberOfItemsInSection:', Pc.Items],
    ['collectionView:cellForItemAtIndexPath:', Pc.Cell],
    ['collectionView:didSelectItemAtIndexPath:', Pc.Selected], ['collectionView:didDeselectItemAtIndexPath:', Pc.Deselected],
  ]);
  const refusing = x.instance('Refusing', [['collectionView:shouldSelectItemAtIndexPath:', Pc.Refuse]]);
  const told = x.instance('ToldLayout', [['prepareForCollectionViewUpdates:', Pc.Prepare], ['finalizeCollectionViewUpdates', Pc.Finalize]], [], x.cls('UICollectionViewFlowLayout'));
  x.install({__objc_classlist: [source, refusing, told]});
  x.objc.setDispatch({copy: async value => value, release: async () => {}, pollMain: async () => {}});
  const layout = await x.send(told, 'new');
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

test('a layout is told which items an update inserts, deletes, moves and reloads', async t => {
  const config = {size: [100, 50]}, {x, v, view, path, events} = await setup(t, config);
  await x.send(view, 'layoutIfNeeded');
  config.items = 9;
  await x.send(view, 'insertItemsAtIndexPaths:', await v.array([await path(2)]));
  config.items = 8;
  await x.send(view, 'deleteItemsAtIndexPaths:', await v.array([await path(1)]));
  await x.send(view, 'moveItemAtIndexPath:toIndexPath:', await path(0), await path(3));
  await x.send(view, 'reloadItemsAtIndexPaths:', await v.array([await path(4)]));
  assert.deepEqual(events, [
    [0, null, [0, 2]], ['finalize'], [1, [0, 1], null], ['finalize'],
    [3, [0, 0], [0, 3]], ['finalize'], [2, [0, 4], [0, 4]], ['finalize'],
  ]);
});
test('an interactive transition moves elements between two layouts until it is finished', async t => {
  const {x, view, layout, path, rect, events} = await setup(t, {size: [100, 50]});
  await x.send(view, 'layoutIfNeeded');
  const next = await x.send(x.cls('UICollectionViewFlowLayout'), 'new');
  await x.send(next, 'setItemSize:', ...bits([300, 150]));
  const block = x.heap.zero(20);
  x.write(block + 12, Pc.Done);
  const moving = await x.send(view, 'startInteractiveTransitionToCollectionViewLayout:completion:', next, block);
  assert.equal(await x.send(view, 'collectionViewLayout'), moving);
  assert.equal(await x.send(moving, 'currentLayout'), layout);
  await x.send(moving, 'setTransitionProgress:', floatBits(0.5));
  await x.send(view, 'layoutIfNeeded');
  const frame = async owner => rect(await x.send(owner, 'layoutAttributesForItemAtIndexPath:', await path(1)), 'frame');
  const [from, to] = [await frame(layout), await frame(next)];
  assert.deepEqual(await frame(moving), from.map((value, index) => (value + to[index]) / 2));
  await x.send(view, 'finishInteractiveTransition');
  assert.equal(await x.send(view, 'collectionViewLayout'), next);
  assert.deepEqual(events, [['done', 1, 1]]);
  await assert.rejects(x.send(view, 'cancelInteractiveTransition'), /not in an interactive transition/);
});
