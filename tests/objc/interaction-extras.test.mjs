import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Note: 0x7000, CanBecome: 0x7010, Copy: 0x7020, Poke: 0x7030};
const bits = values => values.map(floatBits);
const Menu = {
  WillShow: 'UIMenuControllerWillShowMenuNotification',
  DidShow: 'UIMenuControllerDidShowMenuNotification',
  WillHide: 'UIMenuControllerWillHideMenuNotification',
  DidHide: 'UIMenuControllerDidHideMenuNotification',
  Frame: 'UIMenuControllerMenuFrameDidChangeNotification',
};

async function setup(t) {
  const seen = [];
  let x, v;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Note) seen.push(await v.text(await x.send(args[2], 'name')));
    if (pc === Pc.CanBecome) return 1;
    return 0;
  });
  v = guestValues(x);
  const observer = x.instance('Observer', [['note:', Pc.Note]]);
  const responder = x.instance('Editor', [['canBecomeFirstResponder', Pc.CanBecome], ['copy:', Pc.Copy], ['poke:', Pc.Poke]], [], x.cls('UIView'));
  x.install({__objc_classlist: [observer, responder]});
  const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  const listener = await x.send(await x.send(observer, 'alloc'), 'init');
  for (const name of Object.values(Menu))
    await x.send(center, 'addObserver:selector:name:object:', listener, x.sel('note:'), await v.str(name), 0);
  const rect = async (self, selector, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  return {x, v, seen, responder, rect};
}

test('the menu controller is shared and shows only for a target view with a responder that handles an action', async t => {
  const {x, seen, responder, rect} = await setup(t);
  const menu = await x.send(x.cls('UIMenuController'), 'sharedMenuController');
  assert.equal(await x.send(x.cls('UIMenuController'), 'sharedMenuController'), menu);
  assert.deepEqual([await x.send(menu, 'isMenuVisible'), await x.send(menu, 'arrowDirection'), await x.send(menu, 'menuItems')], [0, 0, 0]);
  assert.deepEqual(await rect(menu, 'menuFrame'), [0, 0, 0, 0]);
  await x.send(menu, 'setMenuVisible:animated:', 1, 1);
  assert.equal(await x.send(menu, 'isMenuVisible'), 0);
  const view = await x.send(await x.send(responder, 'alloc'), 'initWithFrame:', ...bits([0, 0, 320, 480]));
  await x.send(menu, 'setTargetRect:inView:', ...bits([100, 200, 40, 20]), view);
  await x.send(menu, 'setMenuVisible:', 1);
  assert.equal(await x.send(menu, 'isMenuVisible'), 0, 'nothing is first responder');
  assert.equal(await x.send(view, 'becomeFirstResponder'), 1);
  await x.send(menu, 'setMenuVisible:', 1);
  assert.equal(await x.send(menu, 'isMenuVisible'), 1);
  assert.deepEqual(seen, [Menu.WillShow, Menu.Frame, Menu.DidShow]);
  assert.deepEqual(await rect(menu, 'menuFrame'), [76, 150, 88, 40]);
  seen.length = 0;
  await x.send(menu, 'setMenuVisible:', 1);
  assert.deepEqual(seen, [], 'already visible');
  await x.send(menu, 'setMenuVisible:', 0);
  assert.deepEqual(seen, [Menu.WillHide, Menu.Frame, Menu.DidHide]);
  assert.equal(await x.send(menu, 'isMenuVisible'), 0);
  assert.deepEqual(await rect(menu, 'menuFrame'), [0, 0, 0, 0]);
});

test('menu items add buttons, the arrow decides the side, and update hides a menu nothing handles', async t => {
  const {x, v, seen, responder, rect} = await setup(t);
  const menu = await x.send(x.cls('UIMenuController'), 'sharedMenuController');
  const item = await x.send(await x.send(x.cls('UIMenuItem'), 'alloc'), 'initWithTitle:action:', await v.str('Poke'), x.sel('poke:'));
  assert.equal(await v.text(await x.send(item, 'title')), 'Poke');
  assert.equal(await x.send(item, 'action'), x.sel('poke:'));
  await x.send(item, 'setTitle:', await v.str('Prod'));
  await x.send(item, 'setAction:', x.sel('missing:'));
  assert.equal(await v.text(await x.send(item, 'title')), 'Prod');
  await x.send(item, 'setAction:', x.sel('poke:'));
  const view = await x.send(await x.send(responder, 'alloc'), 'initWithFrame:', ...bits([0, 0, 320, 480]));
  await x.send(view, 'becomeFirstResponder');
  await x.send(menu, 'setMenuItems:', await v.array([item]));
  assert.equal(await x.send(await x.send(menu, 'menuItems'), 'count'), 1);
  await x.send(menu, 'setTargetRect:inView:', ...bits([100, 20, 40, 20]), view);
  await x.send(menu, 'setMenuVisible:', 1);
  assert.deepEqual(await rect(menu, 'menuFrame'), [40, 50, 160, 40]);
  seen.length = 0;
  await x.send(menu, 'setArrowDirection:', 3);
  assert.equal(await x.send(menu, 'arrowDirection'), 3);
  await x.send(menu, 'update');
  assert.deepEqual(seen, ['UIMenuControllerMenuFrameDidChangeNotification']);
  assert.deepEqual(await rect(menu, 'menuFrame'), [150, 10, 160, 40]);
  await x.send(menu, 'setMenuItems:', 0);
  await x.send(view, 'resignFirstResponder');
  seen.length = 0;
  await x.send(menu, 'update');
  assert.equal(await x.send(menu, 'isMenuVisible'), 0);
  assert.deepEqual(seen, [Menu.WillHide, Menu.Frame, Menu.DidHide]);
});

test('key commands keep their input, modifiers and action', async t => {
  const {x, v} = await setup(t);
  const Command = 1 << 20;
  const plain = await x.send(x.cls('UIKeyCommand'), 'keyCommandWithInput:modifierFlags:action:', await v.str('k'), Command, x.sel('poke:'));
  assert.equal(await v.text(await x.send(plain, 'input')), 'k');
  assert.equal(await x.send(plain, 'modifierFlags'), Command);
  assert.equal(await x.send(plain, 'action'), x.sel('poke:'));
  assert.equal(await x.send(plain, 'title'), 0);
  const titled = await x.send(x.cls('UIKeyCommand'), 'commandWithTitle:image:action:input:modifierFlags:propertyList:', await v.str('Jump'), 0, x.sel('poke:'), await v.str('j'), 0, await v.str('plist'));
  assert.equal(await v.text(await x.send(titled, 'title')), 'Jump');
  assert.equal(await v.text(await x.send(titled, 'input')), 'j');
  assert.equal(await v.text(await x.send(titled, 'propertyList')), 'plist');
  const alternates = await v.array([plain]);
  const full = await x.send(x.cls('UIKeyCommand'), 'commandWithTitle:image:action:input:modifierFlags:propertyList:alternates:', await v.str('Go'), 0, x.sel('poke:'), await v.str('g'), Command, 0, alternates);
  assert.equal(await x.send(await x.send(full, 'alternates'), 'count'), 1);
  const empty = await x.send(await x.send(x.cls('UIKeyCommand'), 'alloc'), 'init');
  assert.deepEqual([await x.send(empty, 'input'), await x.send(empty, 'action')], [0, 0]);
  assert.equal(await x.send(empty, 'respondsToSelector:', x.sel('setInput:')), 0);
});

test('an accessibility element is accessible by default and keeps what it is given', async t => {
  const {x, v, rect} = await setup(t);
  const container = await x.send(await x.send(x.cls('UIView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 10, 10]));
  const element = await x.send(await x.send(x.cls('UIAccessibilityElement'), 'alloc'), 'initWithAccessibilityContainer:', container);
  assert.equal(await x.send(element, 'accessibilityContainer'), container);
  assert.equal(await x.send(element, 'isAccessibilityElement'), 1);
  await x.send(element, 'setIsAccessibilityElement:', 0);
  assert.equal(await x.send(element, 'isAccessibilityElement'), 0);
  await x.send(element, 'setAccessibilityLabel:', await v.str('Play'));
  await x.send(element, 'setAccessibilityHint:', await v.str('Starts the game'));
  await x.send(element, 'setAccessibilityValue:', await v.str('on'));
  await x.send(element, 'setAccessibilityIdentifier:', await v.str('play-button'));
  assert.equal(await v.text(await x.send(element, 'accessibilityLabel')), 'Play');
  assert.equal(await v.text(await x.send(element, 'accessibilityHint')), 'Starts the game');
  assert.equal(await v.text(await x.send(element, 'accessibilityValue')), 'on');
  assert.equal(await v.text(await x.send(element, 'accessibilityIdentifier')), 'play-button');
  await x.send(element, 'setAccessibilityFrame:', ...bits([1, 2, 30, 40]));
  assert.deepEqual(await rect(element, 'accessibilityFrame'), [1, 2, 30, 40]);
  const button = x.objc.resolveData('_UIAccessibilityTraitButton');
  const header = x.objc.resolveData('_UIAccessibilityTraitHeader');
  assert.equal(x.read(button), 1);
  assert.equal(x.read(header), 65536);
  await x.send(element, 'setAccessibilityTraits:', 65537, 0);
  assert.equal(await x.send(element, 'accessibilityTraits'), 65537n);
  await x.send(element, 'setAccessibilityTraits:', 0, 1);
  assert.equal(await x.send(element, 'accessibilityTraits'), 1n << 32n);
});

test('the English collation sorts objects into A to Z and a final section', async t => {
  const {x, v} = await setup(t);
  const collation = await x.send(x.cls('UILocalizedIndexedCollation'), 'currentCollation');
  assert.equal(await x.send(x.cls('UILocalizedIndexedCollation'), 'currentCollation'), collation);
  const titles = await v.texts(await x.send(collation, 'sectionTitles'));
  assert.equal(titles.length, 27);
  assert.deepEqual([titles[0], titles[25], titles[26]], ['A', 'Z', '#']);
  assert.deepEqual(await v.texts(await x.send(collation, 'sectionIndexTitles')), titles);
  assert.equal(await x.send(collation, 'sectionForSectionIndexTitleAtIndex:', 3), 3);
  const section = async word => x.send(collation, 'sectionForObject:collationStringSelector:', await v.str(word), x.sel('self'));
  assert.equal(await section('apple'), 0);
  assert.equal(await section('Zebra'), 25);
  assert.equal(await section('Émile'), 4);
  assert.equal(await section('Øre'), 14);
  assert.equal(await section('42 things'), 26);
  assert.equal(await section(''), 26);
  const names = await v.array([await v.str('banana'), await v.str('Cherry'), await v.str('apple')]);
  const sorted = await x.send(collation, 'sortedArrayFromArray:collationStringSelector:', names, x.sel('self'));
  assert.deepEqual(await v.texts(sorted), ['apple', 'banana', 'Cherry']);
});

test('an input view remembers its style and a print job round trips through its dictionary', async t => {
  const {x, v} = await setup(t);
  const frame = bits([0, 0, 320, 216]);
  const view = await x.send(await x.send(x.cls('UIInputView'), 'alloc'), 'initWithFrame:inputViewStyle:', ...frame, 1);
  assert.equal(await x.send(view, 'inputViewStyle'), 1);
  assert.equal(await x.send(view, 'isKindOfClass:', x.cls('UIView')), 1);
  const plain = await x.send(await x.send(x.cls('UIInputView'), 'alloc'), 'initWithFrame:', ...frame);
  assert.equal(await x.send(plain, 'inputViewStyle'), 0);
  const info = await x.send(x.cls('UIPrintInfo'), 'printInfo');
  assert.deepEqual([await x.send(info, 'outputType'), await x.send(info, 'orientation'), await x.send(info, 'duplex'), await x.send(info, 'jobName')], [0, 0, 1, 0]);
  await x.send(info, 'setJobName:', await v.str('Scores'));
  await x.send(info, 'setOrientation:', 1);
  await x.send(info, 'setOutputType:', 2);
  const copy = await x.send(x.cls('UIPrintInfo'), 'printInfoWithDictionary:', await x.send(info, 'dictionaryRepresentation'));
  assert.equal(await v.text(await x.send(copy, 'jobName')), 'Scores');
  assert.deepEqual([await x.send(copy, 'orientation'), await x.send(copy, 'outputType'), await x.send(copy, 'duplex')], [1, 2, 1]);
  assert.equal(await x.send(x.cls('UIPrintPaper'), 'bestPaperForPageSize:withPapersFromArray:', ...bits([612, 792]), 0), 0);
});

test('a page renderer owns the formatters added to it and a formatter can leave', async t => {
  const {x, rect} = await setup(t);
  const renderer = await x.send(await x.send(x.cls('UIPrintPageRenderer'), 'alloc'), 'init');
  const formatter = await x.send(await x.send(x.cls('UIPrintFormatter'), 'alloc'), 'init');
  await x.send(renderer, 'setHeaderHeight:', floatBits(30));
  assert.equal(floatFromBits(await x.send(renderer, 'headerHeight')), 30);
  await x.send(renderer, 'addPrintFormatter:startingAtPageAtIndex:', formatter, 2);
  assert.equal(await x.send(formatter, 'printPageRenderer'), renderer);
  assert.equal(await x.send(formatter, 'startPage'), 2);
  assert.equal(await x.send(await x.send(renderer, 'printFormatters'), 'count'), 1);
  assert.equal(await x.send(renderer, 'numberOfPages'), 2);
  assert.equal(await x.send(renderer, 'printFormattersForPageAtIndex:', 2), 0);
  await x.send(formatter, 'setContentInsets:', ...bits([1, 2, 3, 4]));
  assert.deepEqual(await rect(formatter, 'contentInsets'), [1, 2, 3, 4]);
  assert.deepEqual(await rect(formatter, 'rectForPageAtIndex:', 0), [0, 0, 0, 0]);
  await x.send(formatter, 'removeFromPrintPageRenderer');
  assert.equal(await x.send(formatter, 'printPageRenderer'), 0);
  assert.equal(await x.send(await x.send(renderer, 'printFormatters'), 'count'), 0);
});
