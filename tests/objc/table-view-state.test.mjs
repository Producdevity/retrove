import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Rows: 0x7000, Cell: 0x7010, Will: 0x7020, Did: 0x7030, Header: 0x7040, Select: 0x7050, Deselect: 0x7060, Style: 0x7070, Nib: 0x7080};
const bits = values => values.map(floatBits);
const State = {Default: 0, ShowingEditControl: 1};
const Accessory = {Checkmark: 3};

async function setup(t, config = {}) {
  const events = [];
  let x;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Rows) return config.rows ?? 8;
    if (pc === Pc.Cell) return x.send(args[2], 'dequeueReusableCellWithIdentifier:forIndexPath:', await v.str('Cell'), args[3]);
    if (pc === Pc.Will) events.push(['will', args[2]]);
    if (pc === Pc.Did) events.push(['did', args[2]]);
    if (pc === Pc.Header) return x.send(args[2], 'dequeueReusableHeaderFooterViewWithIdentifier:', await v.str('Header'));
    if (pc === Pc.Select) events.push(['select', await x.send(args[3], 'row')]);
    if (pc === Pc.Deselect) events.push(['deselect', await x.send(args[3], 'row')]);
    if (pc === Pc.Style) return config.style ?? 1;
    if (pc === Pc.Nib) return v.array(await config.nib());
    return 0;
  });
  const v = guestValues(x);
  const source = x.instance('TableSource', [
    ['tableView:numberOfRowsInSection:', Pc.Rows], ['tableView:cellForRowAtIndexPath:', Pc.Cell],
    ['tableView:viewForHeaderInSection:', Pc.Header],
    ['tableView:didSelectRowAtIndexPath:', Pc.Select], ['tableView:didDeselectRowAtIndexPath:', Pc.Deselect],
    ['tableView:editingStyleForRowAtIndexPath:', Pc.Style],
  ]);
  const cellClass = x.instance('GuestCell', [['willTransitionToState:', Pc.Will], ['didTransitionToState:', Pc.Did]], [], x.cls('UITableViewCell'));
  const nibClass = x.instance('GuestNib', [['instantiateWithOwner:options:', Pc.Nib]]);
  x.install({__objc_classlist: [source, cellClass, nibClass]});
  const table = await x.send(await x.send(x.cls('UITableView'), 'alloc'), 'initWithFrame:style:', ...bits([0, 0, 320, 200]), 0);
  const owner = await x.send(await x.send(source, 'alloc'), 'init');
  await x.send(table, 'setDataSource:', owner);
  await x.send(table, 'setDelegate:', owner);
  await x.send(table, 'registerClass:forCellReuseIdentifier:', cellClass, await v.str('Cell'));
  const path = row => x.send(x.cls('NSIndexPath'), 'indexPathForRow:inSection:', row, 0);
  const rect = async (pointer, selector, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel(selector), ...args);
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const nib = () => x.send(nibClass, 'new');
  return {x, v, table, owner, cellClass, path, rect, events, nib};
}

test('registered classes are instantiated for dequeueing and unregistered identifiers raise', async t => {
  const {x, v, table, path, cellClass} = await setup(t);
  await x.send(table, 'layoutIfNeeded');
  const cell = await x.send(table, 'cellForRowAtIndexPath:', await path(0));
  assert.equal(x.read(cell), cellClass);
  assert.equal(await v.text(await x.send(cell, 'reuseIdentifier')), 'Cell');
  assert.equal(await x.send(table, 'dequeueReusableCellWithIdentifier:', await v.str('Other')), 0);
  await assert.rejects(async () => x.send(table, 'dequeueReusableCellWithIdentifier:forIndexPath:', await v.str('Other'), await path(0)),
    /unable to dequeue a cell with identifier Other/);
  await x.send(table, 'registerClass:forCellReuseIdentifier:', 0, await v.str('Cell'));
  assert.equal(await x.send(table, 'dequeueReusableCellWithIdentifier:', await v.str('Nothing')), 0);
});

test('multiple selection keeps several rows and a tap-free deselect removes one', async t => {
  const {x, table, path} = await setup(t);
  await x.send(table, 'layoutIfNeeded');
  assert.equal(await x.send(table, 'indexPathsForSelectedRows'), 0);
  await x.send(table, 'selectRowAtIndexPath:animated:scrollPosition:', await path(2), 0, 0);
  await x.send(table, 'selectRowAtIndexPath:animated:scrollPosition:', await path(1), 0, 0);
  assert.equal(await x.send(await x.send(table, 'indexPathsForSelectedRows'), 'count'), 1);
  await x.send(table, 'setAllowsMultipleSelection:', 1);
  assert.equal(await x.send(table, 'allowsMultipleSelection'), 1);
  await x.send(table, 'selectRowAtIndexPath:animated:scrollPosition:', await path(2), 0, 0);
  const selected = await x.send(table, 'indexPathsForSelectedRows');
  assert.equal(await x.send(selected, 'count'), 2);
  assert.equal(await x.send(await x.send(table, 'indexPathForSelectedRow'), 'row'), 1);
  const cell = await x.send(table, 'cellForRowAtIndexPath:', await path(2));
  assert.equal(await x.send(cell, 'isSelected'), 1);
  await x.send(table, 'deselectRowAtIndexPath:animated:', await path(1), 0);
  assert.equal(await x.send(await x.send(table, 'indexPathsForSelectedRows'), 'count'), 1);
});

test('editing moves visible cells through their transition hooks', async t => {
  const {x, table, path, events} = await setup(t);
  await x.send(table, 'layoutIfNeeded');
  const cell = await x.send(table, 'cellForRowAtIndexPath:', await path(0));
  assert.equal(await x.send(cell, 'isEditing'), 0);
  assert.equal(await x.send(cell, 'editingStyle'), 0);
  await x.send(table, 'setEditing:animated:', 1, 0);
  assert.equal(await x.send(table, 'isEditing'), 1);
  assert.equal(await x.send(cell, 'isEditing'), 1);
  assert.equal(await x.send(cell, 'editingStyle'), 1);
  const visible = events.length / 2;
  assert.ok(visible >= 1);
  assert.deepEqual(events, Array.from({length: visible}, () => [['will', State.ShowingEditControl], ['did', State.ShowingEditControl]]).flat());
  events.length = 0;
  await x.send(table, 'setEditing:', 0);
  assert.deepEqual(events, Array.from({length: visible}, () => [['will', State.Default], ['did', State.Default]]).flat());
  assert.equal(await x.send(cell, 'showingDeleteConfirmation'), 0);
});

test('cells keep editing, indentation and separator properties', async t => {
  const {x, table, path, rect} = await setup(t);
  await x.send(table, 'layoutIfNeeded');
  const cell = await x.send(table, 'cellForRowAtIndexPath:', await path(0));
  assert.equal(await x.send(cell, 'indentationLevel'), 0);
  assert.equal(floatFromBits(await x.send(cell, 'indentationWidth')), 10);
  await x.send(cell, 'setIndentationLevel:', 2);
  await x.send(cell, 'setIndentationWidth:', floatBits(12));
  assert.equal(await x.send(cell, 'indentationLevel'), 2);
  assert.equal(floatFromBits(await x.send(cell, 'indentationWidth')), 12);
  assert.equal(await x.send(cell, 'shouldIndentWhileEditing'), 1);
  assert.equal(await x.send(cell, 'showsReorderControl'), 0);
  await x.send(cell, 'setShowsReorderControl:', 1);
  assert.equal(await x.send(cell, 'showsReorderControl'), 1);
  await x.send(cell, 'setEditingAccessoryType:', Accessory.Checkmark);
  assert.equal(await x.send(cell, 'editingAccessoryType'), Accessory.Checkmark);
  await x.send(cell, 'setSeparatorInset:', ...bits([0, 30, 0, 5]));
  assert.deepEqual(await rect(cell, 'separatorInset'), [0, 30, 0, 5]);
});

test('table properties round trip and the background view sits behind the cells', async t => {
  const {x, v, table, rect} = await setup(t);
  assert.equal(floatFromBits(await x.send(table, 'sectionHeaderHeight')), 22);
  await x.send(table, 'setSectionHeaderHeight:', floatBits(30));
  assert.equal(floatFromBits(await x.send(table, 'sectionHeaderHeight')), 30);
  await x.send(table, 'setEstimatedRowHeight:', floatBits(55));
  assert.equal(floatFromBits(await x.send(table, 'estimatedRowHeight')), 55);
  assert.deepEqual(await rect(table, 'separatorInset'), [0, 15, 0, 0]);
  await x.send(table, 'setSeparatorInset:', ...bits([1, 2, 3, 4]));
  assert.deepEqual(await rect(table, 'separatorInset'), [1, 2, 3, 4]);
  await x.send(table, 'setSectionIndexMinimumDisplayRowCount:', 12);
  assert.equal(await x.send(table, 'sectionIndexMinimumDisplayRowCount'), 12);
  const color = await x.send(x.cls('UIColor'), 'redColor');
  await x.send(table, 'setSectionIndexColor:', color);
  assert.equal(await x.send(table, 'sectionIndexColor'), color);
  const background = await x.send(await x.send(x.cls('UIView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 10, 10]));
  await x.send(table, 'setBackgroundView:', background);
  assert.equal(await x.send(table, 'backgroundView'), background);
  assert.equal(await x.send(await x.send(table, 'subviews'), 'objectAtIndex:', 0), background);
  assert.ok(v);
});

test('header and footer views are registered, dequeued and queried by section', async t => {
  const {x, v, table, rect} = await setup(t);
  await x.send(table, 'registerClass:forHeaderFooterViewReuseIdentifier:', x.cls('UITableViewHeaderFooterView'), await v.str('Header'));
  await x.send(table, 'layoutIfNeeded');
  const header = await x.send(table, 'headerViewForSection:', 0);
  assert.ok(header);
  assert.equal(x.read(header), x.cls('UITableViewHeaderFooterView'));
  assert.equal(await v.text(await x.send(header, 'reuseIdentifier')), 'Header');
  assert.equal(await x.send(table, 'footerViewForSection:', 0), 0);
  const label = await x.send(header, 'textLabel');
  assert.equal(await x.send(label, 'superview'), await x.send(header, 'contentView'));
  assert.equal((await rect(table, 'rectForHeaderInSection:', 0))[3], 22);
});

test('rows in a rectangle and the section rectangles follow the layout', async t => {
  const {x, table, rect} = await setup(t);
  await x.send(table, 'layoutIfNeeded');
  const rows = await x.send(table, 'indexPathsForRowsInRect:', ...bits([0, 0, 320, 100]));
  assert.equal(await x.send(rows, 'count'), 3);
  assert.equal((await rect(table, 'rectForSection:', 0))[3] > 0, true);
});

test('a registered nib supplies one top level cell and anything else raises', async t => {
  const config = {};
  const {x, v, table, path, nib} = await setup(t, config);
  await x.send(table, 'registerNib:forCellReuseIdentifier:', await nib(), await v.str('Nibbed'));
  config.nib = async () => [await x.send(await x.send(x.cls('UITableViewCell'), 'alloc'), 'init')];
  const cell = await x.send(table, 'dequeueReusableCellWithIdentifier:forIndexPath:', await v.str('Nibbed'), await path(0));
  assert.equal(x.read(cell), x.cls('UITableViewCell'));
  assert.equal(await v.text(await x.send(cell, 'reuseIdentifier')), 'Nibbed');
  config.nib = async () => [await x.send(x.cls('UIView'), 'new'), await x.send(x.cls('UIView'), 'new')];
  await assert.rejects(async () => x.send(table, 'dequeueReusableCellWithIdentifier:forIndexPath:', await v.str('Nibbed'), await path(0)),
    /exactly one top level object which must be a UITableViewCell/);
});
