import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Cancel: 0x7000, Changed: 0x7010, Allow: 0x7020, Search: 0x7030, Scope: 0x7040};
const Event = {EditingChanged: 0x20000, UpInside: 64, ValueChanged: 0x1000};

async function setup(t) {
  const log = [];
  let allow = 0, x, v;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Cancel) log.push('cancel');
    if (pc === Pc.Changed) log.push(['changed', await v.text(args[3])]);
    if (pc === Pc.Allow) { log.push(['allow', args[3], args[4], await v.text(args[5])]); return allow; }
    if (pc === Pc.Search) log.push('search');
    if (pc === Pc.Scope) log.push(['scope', args[3]]);
    return 0;
  });
  v = guestValues(x);
  const delegate = x.instance('SearchDelegate', [
    ['searchBarCancelButtonClicked:', Pc.Cancel], ['searchBar:textDidChange:', Pc.Changed],
    ['searchBar:shouldChangeTextInRange:replacementText:', Pc.Allow], ['searchBarSearchButtonClicked:', Pc.Search],
    ['searchBar:selectedScopeButtonIndexDidChange:', Pc.Scope],
  ]);
  x.install({__objc_classlist: [delegate]});
  const bar = await x.send(x.cls('UISearchBar'), 'new');
  await x.send(bar, 'setDelegate:', await x.send(delegate, 'new'));
  const subview = async index => x.send(await x.send(bar, 'subviews'), 'objectAtIndex:', index);
  const size = async () => {
    const at = x.heap.zero(8);
    await x.f('_objc_msgSend_stret', at, bar, x.sel('sizeThatFits:'), ...[0, 0].map(floatBits));
    return [floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))];
  };
  return {x, v, bar, log, subview, size, allow: value => { allow = value; }};
}

test('a search bar is 44 points tall, keeps its text and placeholder, and does not report programmatic changes', async t => {
  const {x, v, bar, log, size} = await setup(t);
  assert.deepEqual(await size(), [320, 44]);
  await x.send(bar, 'setText:', await v.str('query'));
  await x.send(bar, 'setPlaceholder:', await v.str('Search'));
  assert.equal(await v.text(await x.send(bar, 'text')), 'query');
  assert.equal(await v.text(await x.send(bar, 'placeholder')), 'Search');
  assert.deepEqual(log, []);
});

test('typing reports the new text and the controls call the delegate', async t => {
  const {x, v, bar, log, subview} = await setup(t);
  const field = await subview(0), cancel = await subview(1);
  await x.send(field, 'setText:', await v.str('abc'));
  await x.send(field, 'sendActionsForControlEvents:', Event.EditingChanged);
  await x.send(cancel, 'sendActionsForControlEvents:', Event.UpInside);
  await x.send(bar, 'textFieldShouldReturn:', field);
  assert.deepEqual(log, [['changed', 'abc'], 'cancel', 'search']);
});

test('the delegate can refuse a text change', async t => {
  const {x, v, bar, subview, allow, log} = await setup(t);
  const field = await subview(0);
  assert.equal(await x.send(bar, 'textField:shouldChangeCharactersInRange:replacementString:', field, 2, 1, await v.str('z')), 0);
  allow(1);
  assert.equal(await x.send(bar, 'textField:shouldChangeCharactersInRange:replacementString:', field, 2, 1, await v.str('z')), 1);
  assert.deepEqual(log[0], ['allow', 2, 1, 'z']);
});

test('the cancel button shows on demand and the scope bar adds a row of segments', async t => {
  const {x, v, bar, log, subview, size} = await setup(t);
  const cancel = await subview(1);
  assert.equal(await x.send(cancel, 'isHidden'), 1);
  await x.send(bar, 'setShowsCancelButton:', 1);
  assert.equal(await x.send(cancel, 'isHidden'), 0);
  await x.send(bar, 'setScopeButtonTitles:', await v.array([await v.str('All'), await v.str('Mine')]));
  await x.send(bar, 'setShowsScopeBar:', 1);
  assert.deepEqual(await size(), [320, 84]);
  const scope = await x.send(await x.send(bar, 'subviews'), 'lastObject');
  assert.equal(x.read(scope), x.cls('UISegmentedControl'));
  await x.send(scope, 'setSelectedSegmentIndex:', 1);
  await x.send(scope, 'sendActionsForControlEvents:', Event.ValueChanged);
  assert.equal(await x.send(bar, 'selectedScopeButtonIndex'), 1);
  assert.deepEqual(log, [['scope', 1]]);
});
