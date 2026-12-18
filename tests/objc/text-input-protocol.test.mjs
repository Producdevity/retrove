import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {measuringDocument} from './canvas.mjs';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Allow: 0x7100, Changed: 0x7110, Selection: 0x7120, Edited: 0x7130, Phrase: 0x7140};
const Granularity = {Word: 1};
const Direction = {Forward: 0, Backward: 1, Right: 2, Left: 3};
const Event = {EditingChanged: 0x20000};
const NOT_FOUND = 0x7fffffff;
const bits = values => values.map(floatBits);
const signed = value => value | 0;

async function setup(t, {allow = 1, measured = false} = {}) {
  const log = [];
  let permit = allow, x, v;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Allow) { log.push(['allow', args[3], args[4], await v.text(args[5])]); return permit; }
    if (pc === Pc.Changed) log.push('changed');
    if (pc === Pc.Selection) log.push('selection');
    if (pc === Pc.Edited) log.push('edited');
    if (pc === Pc.Phrase) return v.str('spoken');
    return 0;
  }, undefined, measured ? {mediaHost: {ownerDocument: measuringDocument()}} : {});
  v = guestValues(x);
  const delegate = x.instance('TextDelegate', [
    ['textField:shouldChangeCharactersInRange:replacementString:', Pc.Allow],
    ['textView:shouldChangeTextInRange:replacementText:', Pc.Allow],
    ['textViewDidChange:', Pc.Changed], ['textViewDidChangeSelection:', Pc.Selection],
  ]);
  const target = x.instance('Target', [['edited:', Pc.Edited]]);
  const phrase = x.instance('Phrase', [['text', Pc.Phrase]]);
  x.install({__objc_classlist: [delegate, target, phrase]});
  const make = async (name, text) => {
    const self = await x.send(await x.send(x.cls(name), 'alloc'), 'initWithFrame:', ...bits([0, 0, 200, 100]));
    await x.send(self, 'setText:', await v.str(text));
    await x.send(self, 'setDelegate:', await x.send(delegate, 'new'));
    return self;
  };
  const api = {
    x, v, log, make,
    allow: value => { permit = value; },
    text: async self => v.text(await x.send(self, 'text')),
    at: async (self, offset) => x.send(self, 'positionFromPosition:offset:', await x.send(self, 'beginningOfDocument'), offset),
    offset: async (self, position) => signed(await x.send(self, 'offsetFromPosition:toPosition:', await x.send(self, 'beginningOfDocument'), position)),
    range: async (self, from, to) => x.send(self, 'textRangeFromPosition:toPosition:', await api.at(self, from), await api.at(self, to)),
    span: async (self, range) => [await api.offset(self, await x.send(range, 'start')), await api.offset(self, await x.send(range, 'end'))],
    rect: async (self, selector, ...args) => {
      const out = x.heap.zero(16);
      await x.f('_objc_msgSend_stret', out, self, x.sel(selector), ...args);
      return [0, 4, 8, 12].map(offset => floatFromBits(x.read(out + offset)));
    },
    target,
  };
  return api;
}

for (const name of ['UITextField', 'UITextView'])
  test(`${name} maps positions to offsets and back`, async t => {
    const s = await setup(t), {x} = s, self = await s.make(name, 'hello world');
    assert.equal(await s.offset(self, await x.send(self, 'beginningOfDocument')), 0);
    assert.equal(await s.offset(self, await x.send(self, 'endOfDocument')), 11);
    assert.equal(await x.send(self, 'positionFromPosition:offset:', await s.at(self, 3), 9), 0);
    assert.equal(await x.send(self, 'positionFromPosition:offset:', await s.at(self, 3), -4 >>> 0), 0);
    assert.equal(await s.offset(self, await x.send(self, 'positionFromPosition:offset:', await s.at(self, 8), -5 >>> 0)), 3);
    assert.equal(signed(await x.send(self, 'offsetFromPosition:toPosition:', await s.at(self, 7), await s.at(self, 2))), -5);
    assert.equal(signed(await x.send(self, 'comparePosition:toPosition:', await s.at(self, 2), await s.at(self, 7))), -1);
    assert.equal(signed(await x.send(self, 'comparePosition:toPosition:', await s.at(self, 7), await s.at(self, 7))), 0);
    assert.equal(signed(await x.send(self, 'comparePosition:toPosition:', await s.at(self, 9), await s.at(self, 7))), 1);
    const range = await s.range(self, 6, 11);
    assert.deepEqual(await s.span(self, range), [6, 11]);
    assert.equal(await x.send(range, 'isEmpty'), 0);
    assert.equal(await x.send(await s.range(self, 4, 4), 'isEmpty'), 1);
    assert.equal(await s.v.text(await x.send(self, 'textInRange:', range)), 'world');
    assert.equal(await s.offset(self, await x.send(self, 'positionWithinRange:atCharacterOffset:', range, 2)), 8);
    assert.equal(await x.send(self, 'positionWithinRange:atCharacterOffset:', range, 6), 0);
    assert.equal(signed(await x.send(self, 'characterOffsetOfPosition:withinRange:', await s.at(self, 8), range)), 2);
    assert.equal(await x.send(self, 'characterOffsetOfPosition:withinRange:', await s.at(self, 2), range), NOT_FOUND);
    assert.equal(await s.offset(self, await x.send(self, 'positionWithinRange:farthestInDirection:', range, Direction.Right)), 11);
    assert.equal(await s.offset(self, await x.send(self, 'positionWithinRange:farthestInDirection:', range, Direction.Left)), 6);
    const extended = await x.send(self, 'characterRangeByExtendingPosition:inDirection:', await s.at(self, 4), Direction.Right);
    assert.deepEqual(await s.span(self, extended), [4, 11]);
  });

for (const name of ['UITextField', 'UITextView'])
  test(`${name} selection round-trips through text ranges`, async t => {
    const s = await setup(t), {x} = s, self = await s.make(name, 'hello world');
    await x.send(self, 'setSelectedTextRange:', await s.range(self, 2, 7));
    assert.deepEqual(await s.span(self, await x.send(self, 'selectedTextRange')), [2, 7]);
    await x.send(self, 'setSelectedTextRange:', await s.range(self, 5, 5));
    const caret = await x.send(self, 'selectedTextRange');
    assert.equal(await x.send(caret, 'isEmpty'), 1);
    assert.deepEqual(await s.span(self, caret), [5, 5]);
    await x.send(self, 'setSelectedTextRange:', 0);
    assert.deepEqual(await s.span(self, await x.send(self, 'selectedTextRange')), [11, 11]);
  });

test('UITextField replaceRange honours the delegate and reports edits like typing', async t => {
  const s = await setup(t, {allow: 0}), {x, log} = s, self = await s.make('UITextField', 'hello world');
  await x.send(self, 'addTarget:action:forControlEvents:', await x.send(s.target, 'new'), x.sel('edited:'), Event.EditingChanged);
  const range = await s.range(self, 0, 5);
  assert.equal(await x.send(self, 'shouldChangeTextInRange:replacementText:', range, await s.v.str('HELLO')), 0);
  await x.send(self, 'replaceRange:withText:', range, await s.v.str('HELLO'));
  assert.equal(await s.text(self), 'hello world');
  assert.deepEqual(log, [['allow', 0, 5, 'HELLO'], ['allow', 0, 5, 'HELLO']]);
  s.allow(1);
  log.length = 0;
  await x.send(self, 'replaceRange:withText:', range, await s.v.str('HELLO'));
  assert.equal(await s.text(self), 'HELLO world');
  assert.deepEqual(log, [['allow', 0, 5, 'HELLO'], 'edited']);
});

test('UITextView replaceRange honours the delegate and tells it about the change and selection', async t => {
  const s = await setup(t, {allow: 0}), {x, log} = s, self = await s.make('UITextView', 'hello world');
  await x.send(self, 'setSelectedRange:', 11, 0);
  const range = await s.range(self, 6, 11);
  await x.send(self, 'replaceRange:withText:', range, await s.v.str('there'));
  assert.equal(await s.text(self), 'hello world');
  assert.deepEqual(log, [['allow', 6, 5, 'there']]);
  s.allow(1);
  log.length = 0;
  await x.send(self, 'replaceRange:withText:', range, await s.v.str('you'));
  assert.equal(await s.text(self), 'hello you');
  assert.deepEqual(log, [['allow', 6, 5, 'you'], 'selection', 'changed']);
  assert.deepEqual(await s.span(self, await x.send(self, 'selectedTextRange')), [9, 9]);
});

test('without a delegate shouldChangeTextInRange is YES, and text insertion replaces the selection', async t => {
  const s = await setup(t), {x} = s;
  const self = await x.send(await x.send(x.cls('UITextView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 200, 100]));
  await x.send(self, 'setText:', await s.v.str('abcdef'));
  assert.equal(await x.send(self, 'shouldChangeTextInRange:replacementText:', await s.range(self, 0, 2), await s.v.str('x')), 1);
  await x.send(self, 'setSelectedTextRange:', await s.range(self, 1, 3));
  await x.send(self, 'insertText:', await s.v.str('XY'));
  assert.equal(await s.text(self), 'aXYdef');
  assert.deepEqual(await s.span(self, await x.send(self, 'selectedTextRange')), [3, 3]);
  await x.send(self, 'insertText:alternatives:style:', await s.v.str('!'), 0, 0);
  assert.equal(await s.text(self), 'aXY!def');
});

for (const name of ['UITextField', 'UITextView'])
  test(`${name} keeps marked text marked until it is unmarked`, async t => {
    const s = await setup(t), {x} = s, self = await s.make(name, 'ab');
    await x.send(self, 'setSelectedTextRange:', await s.range(self, 2, 2));
    assert.equal(await x.send(self, 'markedTextRange'), 0);
    await x.send(self, 'setMarkedText:selectedRange:', await s.v.str('ka'), 1, 0);
    assert.equal(await s.text(self), 'abka');
    assert.deepEqual(await s.span(self, await x.send(self, 'markedTextRange')), [2, 4]);
    assert.deepEqual(await s.span(self, await x.send(self, 'selectedTextRange')), [3, 3]);
    await x.send(self, 'setMarkedText:selectedRange:', await s.v.str('kana'), 4, 0);
    assert.equal(await s.text(self), 'abkana');
    assert.deepEqual(await s.span(self, await x.send(self, 'markedTextRange')), [2, 6]);
    await x.send(self, 'unmarkText');
    assert.equal(await x.send(self, 'markedTextRange'), 0);
    assert.equal(await s.text(self), 'abkana');
    await x.send(self, 'insertText:', await s.v.str('!'));
    assert.equal(await s.text(self), 'abkana!');
  });

test('inserting text over marked text replaces it and ends the marking', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextView', 'ab');
  await x.send(self, 'setSelectedTextRange:', await s.range(self, 2, 2));
  await x.send(self, 'setMarkedText:selectedRange:', await s.v.str('ka'), 2, 0);
  await x.send(self, 'insertText:', await s.v.str('か'));
  assert.equal(await s.text(self), 'abか');
  assert.equal(await x.send(self, 'markedTextRange'), 0);
});

test('deleteBackward removes a selection or one whole character', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextField', 'a\u{1F600}b');
  await x.send(self, 'setSelectedTextRange:', await s.range(self, 3, 3));
  await x.send(self, 'deleteBackward');
  assert.equal(await s.text(self), 'ab');
  await x.send(self, 'setSelectedTextRange:', await s.range(self, 0, 2));
  await x.send(self, 'deleteBackward');
  assert.equal(await s.text(self), '');
});

test('the tokenizer finds word boundaries and the words around a position', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextView', 'hello big world');
  const tokenizer = await x.send(self, 'tokenizer');
  assert.ok(tokenizer);
  assert.equal(await x.send(self, 'tokenizer'), tokenizer);
  const boundary = async (offset, direction) =>
    x.send(tokenizer, 'isPosition:atBoundary:inDirection:', await s.at(self, offset), Granularity.Word, direction);
  assert.equal(await boundary(5, Direction.Forward), 1);
  assert.equal(await boundary(6, Direction.Backward), 1);
  assert.equal(await boundary(3, Direction.Forward), 0);
  const within = async (offset, direction) =>
    x.send(tokenizer, 'isPosition:withinTextUnit:inDirection:', await s.at(self, offset), Granularity.Word, direction);
  assert.equal(await within(8, Direction.Forward), 1);
  const enclosing = await x.send(tokenizer, 'rangeEnclosingPosition:withGranularity:inDirection:', await s.at(self, 8), Granularity.Word, Direction.Forward);
  assert.deepEqual(await s.span(self, enclosing), [6, 9]);
  const next = await x.send(tokenizer, 'positionFromPosition:toBoundary:inDirection:', await s.at(self, 1), Granularity.Word, Direction.Forward);
  assert.equal(await s.offset(self, next), 5);
  const custom = await x.send(await x.send(x.cls('UITextInputStringTokenizer'), 'alloc'), 'initWithTextInput:', self);
  assert.equal(await x.send(custom, 'isPosition:atBoundary:inDirection:', await s.at(self, 9), Granularity.Word, Direction.Forward), 1);
});

test('geometry follows measured text widths and the font line height', async t => {
  const s = await setup(t, {measured: true}), {x} = s, self = await s.make('UITextView', 'abcd efgh');
  const caret = async offset => s.rect(self, 'caretRectForPosition:', await s.at(self, offset));
  const [x0, y0, , h] = await caret(0), [x2] = await caret(2), [x4] = await caret(4);
  assert.ok(h > 0 && x2 > x0);
  assert.ok(Math.abs((x4 - x2) - (x2 - x0)) < 1e-3);
  const first = await s.rect(self, 'firstRectForRange:', await s.range(self, 2, 4));
  assert.ok(Math.abs(first[0] - x2) < 1e-3 && Math.abs(first[2] - (x4 - x2)) < 1e-3 && first[1] === y0);
  const near = await x.send(self, 'closestPositionToPoint:', ...bits([x2 + 0.1, y0 + 1]));
  assert.equal(await s.offset(self, near), 2);
  const rangeAt = await x.send(self, 'characterRangeAtPoint:', ...bits([x4 + 0.1, y0 + 1]));
  assert.deepEqual(await s.span(self, rangeAt), [4, 5]);
  const limited = await x.send(self, 'closestPositionToPoint:withinRange:', ...bits([1000, 1]), await s.range(self, 1, 3));
  assert.equal(await s.offset(self, limited), 3);
  assert.equal(await x.send(await x.send(self, 'selectionRectsForRange:', await s.range(self, 0, 4)), 'count'), 0);
});

test('geometry without a canvas puts the caret at the line start and still answers', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextField', 'abcd');
  const [x0] = await s.rect(self, 'caretRectForPosition:', await s.at(self, 0));
  const [x3] = await s.rect(self, 'caretRectForPosition:', await s.at(self, 3));
  assert.equal(x0, x3);
  const closest = await x.send(self, 'closestPositionToPoint:', ...bits([5, 5]));
  assert.ok(closest);
  assert.deepEqual(await s.rect(self, 'firstRectForRange:', 0), [0, 0, 0, 0]);
});

test('text properties are stored, the delegate is weak and styling reports font and color', async t => {
  const s = await setup(t), {x} = s;
  for (const name of ['UITextField', 'UITextView']) {
    const self = await s.make(name, 'abc');
    assert.equal(await x.send(self, 'textInputView'), self);
    assert.equal(await x.send(self, 'inputDelegate'), 0);
    const delegate = await x.send(s.target, 'new');
    await x.send(self, 'setInputDelegate:', delegate);
    assert.equal(await x.send(self, 'inputDelegate'), delegate);
    await x.send(self, 'setSelectionAffinity:', 1);
    assert.equal(await x.send(self, 'selectionAffinity'), 1);
    await x.send(self, 'setClearsOnInsertion:', 1);
    assert.equal(await x.send(self, 'clearsOnInsertion'), 1);
    await x.send(self, 'setAllowsEditingTextAttributes:', 1);
    assert.equal(await x.send(self, 'allowsEditingTextAttributes'), 1);
    assert.equal(await x.send(self, 'markedTextStyle'), 0);
    const style = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    await x.send(self, 'setMarkedTextStyle:', style);
    assert.ok(await x.send(self, 'markedTextStyle'));
    const styling = await x.send(self, 'textStylingAtPosition:inDirection:', await s.at(self, 1), Direction.Forward);
    assert.ok(await x.send(styling, 'objectForKey:', await s.v.str('NSFont')));
    assert.ok(await x.send(styling, 'objectForKey:', await s.v.str('NSColor')));
    assert.equal(signed(await x.send(self, 'baseWritingDirectionForPosition:inDirection:', await s.at(self, 1), Direction.Forward)), -1);
    await x.send(self, 'setBaseWritingDirection:forRange:', 0, await s.range(self, 0, 3));
    assert.equal(signed(await x.send(self, 'baseWritingDirectionForPosition:inDirection:', await s.at(self, 1), Direction.Forward)), 0);
  }
  const field = await s.make('UITextField', 'a');
  assert.ok(await x.send(field, 'defaultTextAttributes'));
  const view = await s.make('UITextView', 'a');
  assert.ok(await x.send(view, 'linkTextAttributes'));
});

test('dictation never starts: placeholders are nil, results are inserted as text', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextView', 'ab');
  assert.equal(await x.send(self, 'insertTextPlaceholderWithSize:', ...bits([10, 10])), 0);
  assert.equal(await x.send(self, 'insertDictationResultPlaceholder'), 0);
  assert.deepEqual(await s.rect(self, 'frameForDictationResultPlaceholder:', 0), [0, 0, 0, 0]);
  await x.send(self, 'removeTextPlaceholder:', 0);
  await x.send(self, 'dictationRecordingDidEnd');
  await x.send(self, 'dictationRecognitionFailed');
  await x.send(self, 'removeDictationResultPlaceholder:willInsertResult:', 0, 1);
  await x.send(self, 'setSelectedTextRange:', await s.range(self, 2, 2));
  const phrase = await x.send(x.cls('Phrase'), 'new');
  await x.send(self, 'insertDictationResult:', await s.v.array([phrase]));
  assert.equal(await s.text(self), 'abspoken');
});

test('a text view has a text container, layout manager and storage that mirror its text', async t => {
  const s = await setup(t), {x} = s, self = await s.make('UITextView', 'hello');
  const container = await x.send(self, 'textContainer'), manager = await x.send(self, 'layoutManager'), storage = await x.send(self, 'textStorage');
  assert.ok(container && manager && storage);
  assert.equal(await x.send(self, 'textContainer'), container);
  assert.deepEqual((await s.rect(container, 'size')).slice(0, 2), [184, 3.4028234663852886e38].map(Math.fround));
  assert.equal(await s.v.text(await x.send(storage, 'string')), 'hello');
  assert.equal(await x.send(manager, 'textStorage'), storage);
  assert.equal(await x.send(container, 'layoutManager'), manager);
  assert.equal(await x.send(await x.send(manager, 'textContainers'), 'count'), 1);
  await x.send(self, 'setText:', await s.v.str('changed'));
  assert.equal(await s.v.text(await x.send(await x.send(self, 'textStorage'), 'string')), 'changed');
  const own = await x.send(await x.send(x.cls('NSTextContainer'), 'alloc'), 'initWithSize:', ...bits([50, 60]));
  const custom = await x.send(await x.send(x.cls('UITextView'), 'alloc'), 'initWithFrame:textContainer:', ...bits([0, 0, 100, 100]), own);
  assert.equal(await x.send(custom, 'textContainer'), own);
});

test('search bar keeps appearance, icon and offset settings and forwards secure entry', async t => {
  const s = await setup(t), {x} = s;
  const bar = await x.send(x.cls('UISearchBar'), 'new');
  const color = await x.send(x.cls('UIColor'), 'redColor');
  await x.send(bar, 'setTintColor:', color);
  assert.equal(await x.send(bar, 'tintColor'), color);
  await x.send(bar, 'setSecureTextEntry:', 1);
  assert.equal(await x.send(bar, 'isSecureTextEntry'), 1);
  const image = await x.send(await x.send(x.cls('UIImage'), 'alloc'), 'init');
  await x.send(bar, 'setImage:forSearchBarIcon:state:', image, 0, 0);
  assert.equal(await x.send(bar, 'imageForSearchBarIcon:state:', 0, 0), image);
  assert.equal(await x.send(bar, 'imageForSearchBarIcon:state:', 1, 0), 0);
  await x.send(bar, 'setBackgroundImage:forBarPosition:barMetrics:', image, 2, 0);
  assert.equal(await x.send(bar, 'backgroundImageForBarPosition:barMetrics:', 2, 0), image);
  await x.send(bar, 'setSearchFieldBackgroundImage:forState:', image, 1);
  assert.equal(await x.send(bar, 'searchFieldBackgroundImageForState:', 1), image);
  await x.send(bar, 'setScopeBarButtonBackgroundImage:forState:', image, 0);
  assert.equal(await x.send(bar, 'scopeBarButtonBackgroundImageForState:', 0), image);
  await x.send(bar, 'setScopeBarButtonDividerImage:forLeftSegmentState:rightSegmentState:', image, 0, 4);
  assert.equal(await x.send(bar, 'scopeBarButtonDividerImageForLeftSegmentState:rightSegmentState:', 0, 4), image);
  const attributes = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
  await x.send(bar, 'setScopeBarButtonTitleTextAttributes:forState:', attributes, 0);
  assert.equal(await x.send(bar, 'scopeBarButtonTitleTextAttributesForState:', 0), attributes);
  const offset = async (selector, ...args) => (await s.rect(bar, selector, ...args)).slice(0, 2);
  assert.deepEqual(await offset('positionAdjustmentForSearchBarIcon:', 0), [0, 0]);
  await x.send(bar, 'setPositionAdjustment:forSearchBarIcon:', ...bits([3, 4]), 1);
  assert.deepEqual(await offset('positionAdjustmentForSearchBarIcon:', 1), [3, 4]);
  assert.deepEqual(await offset('positionAdjustmentForSearchBarIcon:', 0), [0, 0]);
  await x.send(bar, 'setSearchTextPositionAdjustment:', ...bits([5, 6]));
  assert.deepEqual(await offset('searchTextPositionAdjustment'), [5, 6]);
  await x.send(bar, 'setSearchFieldBackgroundPositionAdjustment:', ...bits([7, 8]));
  assert.deepEqual(await offset('searchFieldBackgroundPositionAdjustment'), [7, 8]);
});
