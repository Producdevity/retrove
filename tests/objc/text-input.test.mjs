import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Observe: 0x7100};
const bits = values => values.map(floatBits);
const text = (x, value) => guestValues(x).str(value);
const read = (x, pointer) => guestValues(x).text(pointer);
const rect = async (x, self, selector, ...args) => {
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
  return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
};
const field = async x =>
  x.send(await x.send(x.cls('UITextField'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 200, 30]));

test('text field stores traits and accessory modes', async t => {
  const x = await fixture(t), self = await field(x);
  for (const [setter, getter, value] of [
    ['setClearButtonMode:', 'clearButtonMode', 1],
    ['setKeyboardAppearance:', 'keyboardAppearance', 1],
    ['setSpellCheckingType:', 'spellCheckingType', 2],
    ['setLeftViewMode:', 'leftViewMode', 3],
  ]) {
    await x.send(self, setter, value);
    assert.equal(await x.send(self, getter), value);
  }
});

test('text field adds its left view as a subview and sizes its rect', async t => {
  const x = await fixture(t), self = await field(x);
  const left = await x.send(await x.send(x.cls('UIView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 24, 30]));
  await x.send(self, 'setLeftView:', left);
  assert.equal(await x.send(self, 'leftView'), left);
  assert.equal(await x.send(left, 'superview'), self);
  assert.deepEqual(await rect(x, self, 'leftViewRectForBounds:', ...bits([0, 0, 200, 30])), [0, 0, 24, 30]);
  assert.deepEqual(await rect(x, self, 'textRectForBounds:', ...bits([1, 2, 3, 4])), [1, 2, 3, 4]);
  await x.send(self, 'setLeftView:', 0);
  assert.equal(await x.send(left, 'superview'), 0);
});

test('insertText: and deleteBackward edit the text and respect the delegate', async t => {
  const x = await fixture(t, pc => (pc === Guest.Observe ? 0 : 1)), self = await field(x);
  await x.send(self, 'insertText:', await text(x, 'ab'));
  await x.send(self, 'insertText:', await text(x, 'c'));
  assert.equal(await x.send(self, 'hasText'), 1);
  assert.equal(await read(x, await x.send(self, 'text')), 'abc');
  await x.send(self, 'deleteBackward');
  assert.equal(await read(x, await x.send(self, 'text')), 'ab');
  const attributed = await x.send(self, 'attributedText');
  assert.equal(await read(x, await x.send(attributed, 'string')), 'ab');
});

test('text view keeps its selection inside the text and stores traits', async t => {
  const x = await fixture(t);
  const view = await x.send(await x.send(x.cls('UITextView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 100, 100]));
  await x.send(view, 'setText:', await text(x, 'hello'));
  await x.send(view, 'setSelectedRange:', 3, 10);
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, view, x.sel('selectedRange'));
  assert.deepEqual([x.read(at), x.read(at + 4)], [3, 2]);
  assert.equal(await x.send(view, 'isSelectable'), 1);
  await x.send(view, 'setKeyboardAppearance:', 1);
  assert.equal(await x.send(view, 'keyboardAppearance'), 1);
  assert.deepEqual(await rect(x, view, 'textContainerInset'), [0, 8, 0, 8]);
});

test('text view edit actions work on the selected range through the general pasteboard', async t => {
  const x = await fixture(t), v = guestValues(x);
  const view = await x.send(await x.send(x.cls('UITextView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 200, 100]));
  const board = await x.send(x.cls('UIPasteboard'), 'generalPasteboard');
  await x.send(view, 'setText:', await v.str('hello big world'));
  await x.send(view, 'setSelectedRange:', 6, 3);
  await x.send(view, 'copy:', 0);
  assert.equal(await v.text(await x.send(board, 'string')), 'big');
  await x.send(view, 'cut:', 0);
  assert.equal(await v.text(await x.send(view, 'text')), 'hello  world');
  await x.send(board, 'setString:', await v.str('small'));
  await x.send(view, 'paste:', 0);
  assert.equal(await v.text(await x.send(view, 'text')), 'hello small world');
  await x.send(view, 'setSelectedRange:', 2, 0);
  await x.send(view, 'select:', 0);
  const range = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', range, view, x.sel('selectedRange'));
  assert.deepEqual([x.read(range), x.read(range + 4)], [0, 5]);
  await x.send(view, 'selectAll:', 0);
  await x.f('_objc_msgSend_stret', range, view, x.sel('selectedRange'));
  assert.deepEqual([x.read(range), x.read(range + 4)], [0, 17]);
  await x.send(view, 'delete:', 0);
  assert.equal(await v.text(await x.send(view, 'text')), '');
  await x.send(view, 'setEditable:', 0);
  await x.send(view, 'setText:', await v.str('keep'));
  await x.send(view, 'setSelectedRange:', 0, 4);
  await x.send(view, 'cut:', 0);
  assert.equal(await v.text(await x.send(view, 'text')), 'keep');
});

test('web view stores its page settings and reload without a page does nothing', async t => {
  const x = await fixture(t), view = await x.send(await x.send(x.cls('UIWebView'), 'alloc'), 'init');
  assert.equal(await x.send(view, 'keyboardDisplayRequiresUserAction'), 1);
  await x.send(view, 'setKeyboardDisplayRequiresUserAction:', 0);
  await x.send(view, 'setSuppressesIncrementalRendering:', 1);
  assert.equal(await x.send(view, 'keyboardDisplayRequiresUserAction'), 0);
  assert.equal(await x.send(view, 'suppressesIncrementalRendering'), 1);
  await x.send(view, 'setPaginationMode:', 2);
  assert.equal(await x.send(view, 'paginationMode'), 2);
  await x.send(view, 'reload');
});

test('text field paste: appends at the caret when the page has no selection to read', async t => {
  const x = await fixture(t), v = guestValues(x), self = await field(x);
  const board = await x.send(x.cls('UIPasteboard'), 'generalPasteboard');
  await x.send(self, 'setText:', await v.str('ab'));
  await x.send(board, 'setString:', await v.str('cd'));
  await x.send(self, 'paste:', 0);
  assert.equal(await v.text(await x.send(self, 'text')), 'abcd');
  await x.send(self, 'copy:', 0);
  await x.send(board, 'setString:', await v.str('keep'));
  await x.send(self, 'copy:', 0);
  assert.equal(await v.text(await x.send(board, 'string')), 'keep');
});

test('text view takes key input and keeps attributed text', async t => {
  const x = await fixture(t), v = guestValues(x);
  const view = await x.send(await x.send(x.cls('UITextView'), 'alloc'), 'initWithFrame:', ...bits([0, 0, 200, 100]));
  await x.send(view, 'setText:', await v.str('ab'));
  await x.send(view, 'setSelectedRange:', 2, 0);
  await x.send(view, 'insertText:', await v.str('cd'));
  assert.equal(await v.text(await x.send(view, 'text')), 'abcd');
  await x.send(view, 'deleteBackward');
  assert.equal(await v.text(await x.send(view, 'text')), 'abc');
  const styled = await x.send(await x.send(x.cls('NSAttributedString'), 'alloc'), 'initWithString:', await v.str('styled'));
  await x.send(view, 'setAttributedText:', styled);
  assert.equal(await v.text(await x.send(view, 'text')), 'styled');
  assert.notEqual(await x.send(view, 'attributedText'), 0);
});
