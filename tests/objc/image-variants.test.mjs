import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const setup = async t => {
  const drawn = [];
  const canvas = {
    save() {}, restore() {}, translate() {}, scale() {}, transform() {}, globalAlpha: 1, globalCompositeOperation: 'source-over',
    drawImage() { drawn.push([this.globalAlpha, this.globalCompositeOperation]); },
  };
  const image = {naturalWidth: 20, naturalHeight: 10, decode: async () => {}, set src(value) {}};
  const ownerDocument = {createElement: () => image};
  const x = await fixture(t, undefined, undefined, {mediaHost: {ownerDocument}});
  x.objc.attachCoreGraphics({drawCurrent: draw => { draw(canvas); return true; }});
  const bytes = x.heap.zero(4);
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', bytes, 4);
  const base = await x.send(x.cls('UIImage'), 'imageWithData:', data);
  const insets = async (self, selector) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector));
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  return {x, base, drawn, insets, values: guestValues(x)};
};
const bits = values => values.map(floatBits);

test('image variants keep the pixels and change their own modes', async t => {
  const {x, base, insets} = await setup(t);
  assert.notEqual(base, 0);
  assert.equal(await x.send(base, 'renderingMode'), 0);
  const template = await x.send(base, 'imageWithRenderingMode:', 2);
  assert.notEqual(template, base);
  assert.equal(await x.send(template, 'renderingMode'), 2);
  const resizable = await x.send(base, 'resizableImageWithCapInsets:resizingMode:', ...bits([1, 2, 3, 4]), 1);
  assert.deepEqual(await insets(resizable, 'capInsets'), [1, 2, 3, 4]);
  assert.equal(await x.send(resizable, 'resizingMode'), 1);
  const aligned = await x.send(base, 'imageWithAlignmentRectInsets:', ...bits([5, 6, 7, 8]));
  assert.deepEqual(await insets(aligned, 'alignmentRectInsets'), [5, 6, 7, 8]);
  assert.deepEqual(await insets(base, 'alignmentRectInsets'), [0, 0, 0, 0]);
});

test('image draws with a blend mode and alpha', async t => {
  const {x, base, drawn} = await setup(t);
  await x.send(base, 'drawAtPoint:blendMode:alpha:', ...bits([1, 2]), 1, floatBits(0.5));
  assert.deepEqual(drawn, [[0.5, 'multiply']]);
});

test('animated images keep their frames and duration', async t => {
  const {x, base, values} = await setup(t);
  const frames = await x.send(x.cls('NSArray'), 'arrayWithObject:', base);
  const animated = await x.send(x.cls('UIImage'), 'animatedImageWithImages:duration:', frames, 0, 0x3ff00000);
  assert.notEqual(animated, 0);
  assert.equal(await x.send(await x.send(animated, 'images'), 'count'), 1);
  const name = await values.str('id');
  await x.send(animated, 'setAccessibilityIdentifier:', name);
  assert.equal(await x.send(animated, 'accessibilityIdentifier'), name);
});
