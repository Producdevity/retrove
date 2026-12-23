import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {measuringDocument} from './canvas.mjs';
import {fixture} from './fixture.mjs';
import {constant, withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Block: 0x7011, First: 0x7101};
const NOT_FOUND = 0x7fffffff, bits = values => values.map(floatBits);
const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-3, `${actual} is not ${expected}`));

/** Every character is half its font size wide; a line of a 10 point font is 12 points high. */
const setup = async t => {
  const drawn = [], hooks = new Map(), seen = [];
  const pixels = value => Number(/([\d.]+)px/.exec(value)[1]);
  const ownerDocument = measuringDocument({
    fillText(text, x, y) { drawn.push([text, x, y, pixels(this.font)]); }, fillRect(...box) { drawn.push(['rect', ...box]); },
    beginPath() {}, rect() {}, clip() {},
  });
  const canvas = ownerDocument.createElement('canvas').getContext('2d'), paths = new Map();
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Block) seen.push(args.slice(1));
    return (await hooks.get(pc)?.(args)) ?? 0;
  }, undefined, {mediaHost: {ownerDocument}});
  const plainSend = x.send;
  // The fixture answers a direct send to a guest method with where to jump.
  x.send = async (self, selector, ...args) => {
    const result = await plainSend(self, selector, ...args);
    return result?.jump ? (await hooks.get(result.jump)?.([self, x.sel(selector), ...args])) ?? 0 : result;
  };
  x.objc.attachCoreGraphics({drawCurrent: draw => { draw(canvas); return true; }, pathSegments: path => paths.get(path)});
  await withFramework(x, 'TextKit');
  const values = guestValues(x), make = async (name, selector = 'init', ...args) => x.send(await x.send(x.cls(name), 'alloc'), selector, ...args);
  const floats = async (self, selector, count, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return Array.from({length: count}, (_, i) => floatFromBits(x.read(at + i * 4)));
  };
  const font = await x.send(x.cls('UIFont'), 'systemFontOfSize:', floatBits(10));
  /** A text of one font in a container without padding. */
  const system = async (text, width, height = 1000, padding = 0) => {
    const storage = await make('NSTextStorage', 'initWithString:', await values.str(text));
    if (text) await x.send(storage, 'addAttribute:value:range:', await values.str('NSFont'), font, 0, text.length);
    const manager = await make('NSLayoutManager'), container = await make('NSTextContainer', 'initWithSize:', ...bits([width, height]));
    await x.send(container, 'setLineFragmentPadding:', floatBits(padding));
    await x.send(storage, 'addLayoutManager:', manager);
    await x.send(manager, 'addTextContainer:', container);
    return {storage, manager, container};
  };
  const block = x.heap.zero(20);
  x.write(block + 12, Guest.Block);
  return {...x, ...values, x, drawn, hooks, seen, make, floats, font, system, block, paths};
};

test('line fragments, locations and ranges follow the wrapped text', async t => {
  const {send, x, floats, range, system, read, heap} = await setup(t);
  const {manager, container} = await system('aa bb cc\ndd', 40, 1000, 5);
  assert.equal(await send(manager, 'numberOfGlyphs'), 11);
  const effective = heap.zero(8);
  near(await floats(manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 7, effective), [0, 12, 40, 12]);
  assert.deepEqual([read(effective), read(effective + 4)], [6, 3]);
  near(await floats(manager, 'lineFragmentUsedRectForGlyphAtIndex:effectiveRange:', 4, 0, 0), [0, 0, 5 + 25 + 5, 12]);
  const [left, baseline] = await floats(manager, 'locationForGlyphAtIndex:', 2, 4);
  assert.equal(left, 5 + 4 * 5);
  assert.ok(baseline > 8 && baseline < 12);
  assert.deepEqual(await range(manager, 'glyphRangeForTextContainer:', container), [0, 11]);
  near(await floats(manager, 'usedRectForTextContainer:', 4, container), [0, 0, 35, 36]);
  near(await floats(manager, 'boundingRectForGlyphRange:inTextContainer:', 4, 1, 3, container), [10, 0, 15, 12]);
  near(await floats(manager, 'boundingRectForGlyphRange:inTextContainer:', 4, 9, 0, container), [5, 24, 0, 12]);
  assert.deepEqual(await range(manager, 'glyphRangeForBoundingRect:inTextContainer:', ...bits([0, 13, 40, 5]), container), [6, 3]);
  assert.equal(x.objc.resolveData('_NSTextStorageDidProcessEditingNotification') > 0, true);
});

test('points find the glyph under them and how far through it they are', async t => {
  const {send, system, read, heap} = await setup(t);
  const {manager, container} = await system('abcd\nef', 100), fraction = heap.zero(4);
  const at = (x, y) => send(manager, 'characterIndexForPoint:inTextContainer:fractionOfDistanceBetweenInsertionPoints:', ...bits([x, y]), container, fraction);
  assert.equal(await at(6, 3), 1);
  assert.ok(Math.abs(floatFromBits(read(fraction)) - 0.2) < 1e-6);
  assert.equal(await at(80, 3), 3);
  assert.equal(floatFromBits(read(fraction)), 1);
  assert.equal(await at(1, 500), 5);
  assert.equal(await send(manager, 'glyphIndexForPoint:inTextContainer:', ...bits([7, 14]), container), 6);
});

test('text goes on in the next container and leaves out what has no room', async t => {
  const {send, make, range, system, floats} = await setup(t);
  const {manager, container} = await system('aa bb cc dd', 12, 24);
  const next = await make('NSTextContainer', 'initWithSize:', ...bits([20, 12]));
  await send(next, 'setLineFragmentPadding:', 0);
  await send(manager, 'addTextContainer:', next);
  assert.deepEqual(await range(manager, 'glyphRangeForTextContainer:', container), [0, 6]);
  assert.deepEqual(await range(manager, 'glyphRangeForTextContainer:', next), [6, 3]);
  assert.equal(await send(manager, 'firstUnlaidCharacterIndex'), 9);
  assert.equal(await send(manager, 'textContainerForGlyphAtIndex:effectiveRange:', 7, 0), next);
  await send(next, 'setSize:', ...bits([20, 100]));
  assert.equal(await send(manager, 'firstUnlaidCharacterIndex'), 11);
  near(await floats(manager, 'usedRectForTextContainer:', 4, next), [0, 0, 10, 24]);
});

test('a final break has an extra line fragment and an empty text one of the default font', async t => {
  const {system, floats, send} = await setup(t);
  const {manager, container} = await system('ab\n', 100);
  near(await floats(manager, 'extraLineFragmentRect', 4), [0, 12, 100, 12]);
  assert.equal(await send(manager, 'extraLineFragmentTextContainer'), container);
  const plain = await system('ab', 100);
  near(await floats(plain.manager, 'extraLineFragmentRect', 4), [0, 0, 0, 0]);
  const empty = await system('', 100);
  near(await floats(empty.manager, 'extraLineFragmentRect', 4), [0, 0, 100, 14.4]);
});

test('containers limit and cut lines, and text goes around exclusion paths', async t => {
  const {send, system, range, floats, paths, instance, install, array, make, hooks} = await setup(t);
  const {manager, container} = await system('aaaa bbbb cccc', 25);
  await send(container, 'setMaximumNumberOfLines:', 2);
  await send(container, 'setLineBreakMode:', 4);
  assert.deepEqual(await range(manager, 'truncatedGlyphRangeInLineFragmentForGlyphAtIndex:', 6), [9, 5]);
  assert.deepEqual(await range(manager, 'truncatedGlyphRangeInLineFragmentForGlyphAtIndex:', 0), [NOT_FOUND, 0]);
  const shape = instance('Shape', [['CGPath', Guest.First]]);
  install({'__objc_classlist': [shape]});
  hooks.set(Guest.First, () => 77);
  paths.set(77, [{op: 'move', to: [30, 0]}, {op: 'line', to: [50, 0]}, {op: 'line', to: [50, 12]}, {op: 'line', to: [30, 12]}, {op: 'close'}]);
  const around = await system('aaaa bbbb cccc', 80);
  await send(around.container, 'setExclusionPaths:', await array([await make('Shape')]));
  near(await floats(around.manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 0, 0), [0, 0, 30, 12]);
  near(await floats(around.manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 5, 0), [50, 0, 30, 12]);
  near(await floats(around.manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 10, 0), [0, 12, 80, 12]);
});

test('a container of the app decides where lines go', async t => {
  const guest = await setup(t), {send, make, instance, install, cls, sel, write, hooks, floats, str, font} = guest;
  const klass = instance('Narrow', [['lineFragmentRectForProposedRect:atIndex:writingDirection:remainingRect:', Guest.First]], [], cls('NSTextContainer'));
  install({'__objc_classlist': [klass]});
  hooks.set(Guest.First, args => { [10, floatFromBits(args[4]), 20, 12].forEach((value, i) => write(args[0] + i * 4, floatBits(value))); });
  const container = await make('Narrow', 'initWithSize:', ...bits([100, 100])), manager = await make('NSLayoutManager');
  await send(container, 'setLineFragmentPadding:', 0);
  const storage = await make('NSTextStorage', 'initWithString:', await str('aaa bbb'));
  await send(storage, 'addAttribute:value:range:', await str('NSFont'), font, 0, 7);
  await send(storage, 'addLayoutManager:', manager);
  await send(manager, 'addTextContainer:', container);
  near(await floats(manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 5, 0), [10, 12, 20, 12]);
});

test('a layout is not waited for by those who ask, or change it, while its container is asked', async t => {
  const guest = await setup(t), {send, make, instance, install, cls, write, hooks, floats, str, font} = guest;
  const klass = instance('Narrow', [['lineFragmentRectForProposedRect:atIndex:writingDirection:remainingRect:', Guest.First]], [], cls('NSTextContainer'));
  install({'__objc_classlist': [klass]});
  let width = 20, during = async () => {};
  hooks.set(Guest.First, async args => {
    const answer = [0, floatFromBits(args[4]), width, 12], meanwhile = during;
    during = async () => {};
    await meanwhile();
    answer.forEach((value, i) => write(args[0] + i * 4, floatBits(value)));
  });
  const container = await make('Narrow', 'initWithSize:', ...bits([100, 100])), manager = await make('NSLayoutManager');
  await send(container, 'setLineFragmentPadding:', 0);
  const storage = await make('NSTextStorage', 'initWithString:', await str('aaa bbb'));
  await send(storage, 'addAttribute:value:range:', await str('NSFont'), font, 0, 7);
  await send(storage, 'addLayoutManager:', manager);
  await send(manager, 'addTextContainer:', container);
  const line = () => floats(manager, 'lineFragmentRectForGlyphAtIndex:effectiveRange:', 4, 5, 0);
  during = async () => near(await line(), [0, 12, 20, 12]);
  near(await line(), [0, 12, 20, 12]);
  await send(manager, 'textContainerChangedGeometry:', container);
  during = async () => { width = 50; await send(manager, 'textContainerChangedGeometry:', container); };
  await line();
  near(await line(), [0, 0, 50, 12]);
});

test('line fragments and enclosing boxes are enumerated for blocks', async t => {
  const {send, system, seen, block} = await setup(t);
  const {manager, container} = await system('aa bb cc', 27);
  await send(manager, 'enumerateLineFragmentsForGlyphRange:usingBlock:', 0, 8, block);
  assert.deepEqual(seen.map(args => args.slice(8, 11)), [[container, 0, 6], [container, 6, 2]]);
  near(seen[1].slice(0, 4).map(floatFromBits), [0, 12, 27, 12]);
  seen.length = 0;
  await send(manager, 'enumerateEnclosingRectsForGlyphRange:withinSelectedGlyphRange:inTextContainer:usingBlock:', 3, 4, NOT_FOUND, 0, container, block);
  near(seen[0].slice(0, 4).map(floatFromBits), [15, 0, 10, 12]);
  near(seen[1].slice(0, 4).map(floatFromBits), [0, 12, 5, 12]);
});

test('glyphs and backgrounds are drawn where the queries say', async t => {
  const {send, system, drawn, str, cls, floats} = await setup(t);
  const {manager, storage} = await system('aaa bbb', 20);
  await send(storage, 'addAttribute:value:range:', await str('NSBackgroundColor'), await send(cls('UIColor'), 'redColor'), 4, 3);
  const [, baseline] = await floats(manager, 'locationForGlyphAtIndex:', 2, 4);
  await send(manager, 'drawBackgroundForGlyphRange:atPoint:', 0, 7, ...bits([100, 200]));
  assert.equal(drawn.length, 1);
  near(drawn[0].slice(1), [100, 212, 15, 12]);
  drawn.length = 0;
  await send(manager, 'drawGlyphsForGlyphRange:atPoint:', 5, 2, ...bits([100, 200]));
  assert.equal(drawn[0][0], 'bb');
  near(drawn[0].slice(1, 3), [105, 212 + baseline]);
});

test('a storage collects edits, tells its delegate and observers, and lays out again', async t => {
  const guest = await setup(t), {send, str, system, hooks, instance, install, make, x, range, cls, text} = guest, log = [];
  const watcher = instance('Watcher', [['textStorage:willProcessEditing:range:changeInLength:', Guest.First], ['noted:', Guest.First + 0x10]]);
  install({'__objc_classlist': [watcher]});
  hooks.set(Guest.First, args => { log.push(['will', ...args.slice(3)]); });
  hooks.set(Guest.First + 0x10, async args => { log.push([await text(await send(args[2], 'name'))]); });
  const {manager, storage} = await system('hello', 100), observer = await make('Watcher');
  await send(storage, 'setDelegate:', observer);
  await send(await send(cls('NSNotificationCenter'), 'defaultCenter'), 'addObserver:selector:name:object:', observer, x.sel('noted:'), await str(await constant(guest, '_NSTextStorageDidProcessEditingNotification')), storage);
  await send(storage, 'beginEditing');
  await send(storage, 'replaceCharactersInRange:withString:', 0, 1, await str('JJJ'));
  await send(storage, 'deleteCharactersInRange:', 6, 1);
  assert.deepEqual(log, []);
  assert.deepEqual(await range(storage, 'editedRange'), [0, 6]);
  assert.equal(await send(storage, 'editedMask'), 3 & 2);
  assert.equal(await send(storage, 'changeInLength'), 1);
  await send(storage, 'endEditing');
  assert.deepEqual(log, [['will', 2, 0, 6, 1], ['NSTextStorageDidProcessEditingNotification']]);
  assert.equal(await send(storage, 'editedMask'), 0);
  assert.equal(await send(manager, 'numberOfGlyphs'), 6);
});

test('a storage of the app highlights while it processes an edit, and a text view shows it', async t => {
  const guest = await setup(t), {send, str, hooks, instance, install, cls, make, x, text, list} = guest;
  const at = index => Guest.First + index * 0x10, name = await str('NSColor');
  const klass = instance('Highlighter', [['string', at(0)], ['attributesAtIndex:effectiveRange:', at(1)],
    ['replaceCharactersInRange:withString:', at(2)], ['setAttributes:range:', at(3)], ['processEditing', at(4)]], [], cls('NSTextStorage'));
  install({'__objc_classlist': [klass]});
  const backing = await make('NSMutableAttributedString', 'initWithString:', await str('')), red = await send(cls('UIColor'), 'redColor');
  const superclass = x.heap.zero(8);
  hooks.set(at(0), () => send(backing, 'string'));
  hooks.set(at(1), args => send(backing, 'attributesAtIndex:effectiveRange:', args[2], args[3]));
  hooks.set(at(2), async ([self, , start, length, string]) => {
    await send(backing, 'replaceCharactersInRange:withString:', start, length, string);
    await send(self, 'edited:range:changeInLength:', 2, start, length, (await send(string, 'length')) - length);
  });
  hooks.set(at(3), async ([self, , attributes, start, length]) => {
    await send(backing, 'setAttributes:range:', attributes, start, length);
    await send(self, 'edited:range:changeInLength:', 1, start, length, 0);
  });
  hooks.set(at(4), async ([self]) => {
    const found = (await text(await send(self, 'string'))).indexOf('red');
    if (found >= 0) await send(self, 'addAttribute:value:range:', name, red, found, 3);
    x.write(superclass, self); x.write(superclass + 4, klass);
    await x.f('_objc_msgSendSuper2', superclass, x.sel('processEditing'));
  });
  const storage = await make('Highlighter'), manager = await make('NSLayoutManager'), container = await make('NSTextContainer', 'initWithSize:', ...bits([100, 100]));
  await send(storage, 'addLayoutManager:', manager);
  await send(manager, 'addTextContainer:', container);
  const view = await make('UITextView', 'initWithFrame:textContainer:', ...bits([0, 0, 100, 100]), container);
  await send(view, 'setText:', await str('a red b'));
  assert.equal(await text(await send(storage, 'string')), 'a red b');
  const shown = await send(view, 'attributedText'), color = index => send(shown, 'attribute:atIndex:effectiveRange:', name, index, 0);
  assert.equal(await color(3), red);
  assert.notEqual(await color(0), red);
  await send(storage, 'replaceCharactersInRange:withString:', 0, 1, await str('no'));
  assert.equal(await text(await send(view, 'text')), 'no red b');
  assert.deepEqual(await list(await send(storage, 'layoutManagers')), [manager]);
});

test('attachments are measured and drawn in place of their character', async t => {
  const {send, make, str, cls, text, floats, drawn, system, floats: box, hooks, instance, install, write} = await setup(t);
  const attachment = await make('NSTextAttachment');
  await send(attachment, 'setBounds:', ...bits([0, -4, 30, 24]));
  const string = await send(cls('NSAttributedString'), 'attributedStringWithAttachment:', attachment);
  assert.equal(await send(string, 'length'), 1);
  assert.equal(await text(await send(string, 'string')), '\ufffc');
  assert.equal(await send(string, 'attribute:atIndex:effectiveRange:', await str('NSAttachment'), 0, 0), attachment);
  near(await box(string, 'size', 2), [30, 24]);
  const {manager, storage} = await system('ab', 100);
  await send(storage, 'insertAttributedString:atIndex:', string, 1);
  near(await floats(manager, 'attachmentSizeForGlyphAtIndex:', 2, 1), [30, 24]);
  near(await floats(manager, 'locationForGlyphAtIndex:', 2, 2), [35, 20]);
  const klass = instance('Sized', [['attachmentBoundsForTextContainer:proposedLineFragment:glyphPosition:characterIndex:', Guest.First]], [], cls('NSTextAttachment'));
  install({'__objc_classlist': [klass]});
  hooks.set(Guest.First, args => { bits([0, 0, 50, 60]).forEach((value, i) => write(args[0] + i * 4, value)); });
  near(await box(await send(cls('NSAttributedString'), 'attributedStringWithAttachment:', await make('Sized')), 'size', 2), [50, 60]);
  assert.equal(drawn.length, 0);
});

test('tab stops of a paragraph style place the text after a tab', async t => {
  const {send, make, str, cls, array, list, floats, system} = await setup(t);
  const style = await make('NSMutableParagraphStyle'), stops = await list(await send(style, 'tabStops'));
  assert.equal(stops.length, 12);
  assert.equal(floatFromBits(await send(stops[1], 'location')), 56);
  const tab = (alignment, location) => make('NSTextTab', 'initWithTextAlignment:location:options:', alignment, floatBits(location), 0);
  await send(style, 'setTabStops:', await array([await tab(2, 80), await tab(0, 40)]));
  const {storage, manager} = await system('a\tb\tcd', 200);
  await send(storage, 'addAttribute:value:range:', await str('NSParagraphStyle'), style, 0, 6);
  assert.equal((await floats(manager, 'locationForGlyphAtIndex:', 2, 2))[0], 40);
  assert.equal((await floats(manager, 'locationForGlyphAtIndex:', 2, 4))[0], 70);
  assert.equal(await send(await tab(1, 5), 'isEqual:', await tab(1, 5)), 1);
  assert.equal(await send(await tab(1, 5), 'isEqual:', await tab(0, 5)), 0);
  assert.equal(await send(await send(style, 'copy'), 'tabStops'), await send(style, 'tabStops'));
});

test('edits to the mutable string of a storage reach its layout', async t => {
  const {send, system, str, text} = await setup(t);
  const {storage, manager} = await system('abc', 100);
  assert.equal(await send(manager, 'numberOfGlyphs'), 3);
  await send(await send(storage, 'mutableString'), 'appendString:', await str('de'));
  assert.equal(await text(await send(storage, 'string')), 'abcde');
  assert.equal(await send(storage, 'changeInLength'), 2);
});
