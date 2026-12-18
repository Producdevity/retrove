import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {measuringDocument} from './canvas.mjs';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const setup = async t => {
  const drawn = [], pixels = value => Number(/([\d.]+)px/.exec(value)[1]);
  const ownerDocument = measuringDocument({
    fillText(text, x, y) { drawn.push([text, pixels(this.font), x, y]); },
    fillRect() {}, beginPath() {}, rect() {}, clip() {},
  });
  const canvas = ownerDocument.createElement('canvas').getContext('2d');
  const x = await fixture(t, undefined, undefined, {mediaHost: {ownerDocument}});
  x.objc.attachCoreGraphics({drawCurrent: draw => { draw(canvas); return true; }});
  const values = guestValues(x);
  const font = async size => x.send(x.cls('UIFont'), 'systemFontOfSize:', floatBits(size));
  const attributes = async (name, value) =>
    x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', value, await values.str(name));
  const attributed = async (text, dictionary = 0) =>
    x.send(await x.send(x.cls('NSAttributedString'), 'alloc'), 'initWithString:attributes:', await values.str(text), dictionary);
  const struct = async (self, selector, words, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return Array.from({length: words}, (_, index) => floatFromBits(x.read(at + index * 4)));
  };
  return {x, values, font, attributes, attributed, struct, drawn};
};

test('attributes are stored per run and report their effective range', async t => {
  const {x, values, font, attributes, attributed} = await setup(t);
  const bold = await font(20), dictionary = await attributes('NSFont', bold);
  const string = await x.send(await x.send(x.cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await values.str('hello world'));
  await x.send(string, 'addAttributes:range:', dictionary, 6, 5);
  const range = x.heap.zero(8);
  const found = await x.send(string, 'attributesAtIndex:effectiveRange:', 7, range);
  assert.equal(await x.send(found, 'count'), 1);
  assert.deepEqual([x.read(range), x.read(range + 4)], [6, 5]);
  assert.equal(await x.send(string, 'attribute:atIndex:effectiveRange:', await values.str('NSFont'), 0, range), 0);
  assert.deepEqual([x.read(range), x.read(range + 4)], [0, 6]);
  const part = await x.send(string, 'attributedSubstringFromRange:', 4, 4);
  assert.equal(await values.text(await x.send(part, 'string')), 'o wo');
  assert.equal(await x.send(string, 'isEqualToAttributedString:', await attributed('hello world')), 0);
  const copy = await x.send(string, 'copy');
  assert.equal(await x.send(copy, 'isEqualToAttributedString:', string), 1);
  await x.send(string, 'removeAttribute:range:', await values.str('NSFont'), 0, 11);
  assert.equal(await x.send(string, 'isEqualToAttributedString:', await attributed('hello world')), 1);
});

test('mutation keeps the text in step with its runs and rejects bad ranges', async t => {
  const {x, values, attributed} = await setup(t);
  const string = await x.send(await x.send(x.cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await values.str('abc'));
  await x.send(string, 'appendAttributedString:', await attributed('def'));
  await x.send(string, 'replaceCharactersInRange:withString:', 1, 2, await values.str('XY'));
  await x.send(string, 'deleteCharactersInRange:', 0, 1);
  assert.equal(await values.text(await x.send(string, 'string')), 'XYdef');
  assert.equal(await x.send(string, 'length'), 5);
  await assert.rejects(() => x.send(string, 'deleteCharactersInRange:', 3, 9), /NSRangeException|out of bounds/);
});

test('size and drawing follow each run font and the paragraph alignment', async t => {
  const {x, values, font, attributes, attributed, struct, drawn} = await setup(t);
  const string = await x.send(await x.send(x.cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await values.str('ab'));
  await x.send(string, 'addAttributes:range:', await attributes('NSFont', await font(20)), 1, 1);
  await x.send(string, 'appendAttributedString:', await attributed('cd', await attributes('NSFont', await font(10))));
  const [width, height] = await struct(string, 'size', 2);
  assert.equal(width, 6 + 10 + 10);
  assert.ok(Math.abs(height - 24) < 1e-3);
  await x.send(string, 'drawAtPoint:', ...[3, 4].map(floatBits));
  assert.deepEqual(drawn.map(([text, size]) => [text, size]), [['a', 12], ['b', 20], ['cd', 10]]);
  assert.equal(drawn[0][2], 3);
});

test('NSString bounds wrap to the width with line fragments', async t => {
  const {x, values, font, attributes, struct} = await setup(t);
  const text = await values.str('aaaa bbbb cccc'), dictionary = await attributes('NSFont', await font(10));
  const bounds = await struct(text, 'boundingRectWithSize:options:attributes:context:', 4, ...[25, 1000].map(floatBits), 1, dictionary, 0);
  assert.deepEqual([bounds[2], bounds[3]], [20, 36]);
});

test('paragraph styles and shadows keep what the app sets', async t => {
  const {x, struct} = await setup(t);
  const style = await x.send(await x.send(x.cls('NSMutableParagraphStyle'), 'alloc'), 'init');
  assert.equal(await x.send(style, 'alignment'), 4);
  await x.send(style, 'setAlignment:', 1);
  await x.send(style, 'setLineSpacing:', floatBits(3));
  const copy = await x.send(style, 'copy');
  assert.equal(await x.send(copy, 'alignment'), 1);
  assert.equal(floatFromBits(await x.send(copy, 'lineSpacing')), 3);
  const shadow = await x.send(await x.send(x.cls('NSShadow'), 'alloc'), 'init');
  await x.send(shadow, 'setShadowOffset:', ...[2, -3].map(floatBits));
  assert.deepEqual(await struct(shadow, 'shadowOffset', 2), [2, -3]);
});
