import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const bits = values => values.map(floatBits);
class FakePath {
  calls = [];
  moveTo(...a) { this.calls.push(['move', ...a]); }
  lineTo(...a) { this.calls.push(['line', ...a]); }
  bezierCurveTo(...a) { this.calls.push(['curve', ...a]); }
  closePath() { this.calls.push(['close']); }
  rect(...a) { this.calls.push(['rect', ...a]); }
}
const setup = async t => {
  const original = globalThis.Path2D;
  globalThis.Path2D = FakePath;
  t.onTestFinished(() => { globalThis.Path2D = original; });
  const events = [], released = [];
  const canvas = {
    save() {}, restore() {}, globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1,
    lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0,
    setLineDash(value) { this.dash = value; },
    fill(path, rule) { events.push(['fill', path.calls, rule, this.globalCompositeOperation]); },
    stroke(path) { events.push(['stroke', path.calls, this.lineWidth, this.lineCap, this.dash, this.lineDashOffset]); },
    clip(path, rule) { events.push(['clip', path.calls, rule]); },
    fillRect(...a) { events.push(['fillRect', ...a]); },
  };
  const segments = new Map();
  const x = await fixture(t);
  x.objc.attachCoreGraphics({
    drawCurrent: draw => { draw(canvas); return true; },
    createPath: list => { segments.set(777, list); return 777; },
    pathSegments: pointer => segments.get(pointer),
    release: async pointer => { released.push(pointer); },
  });
  const path = async () => x.send(x.cls('UIBezierPath'), 'bezierPath');
  const rect = async (self, selector) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector));
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const triangle = async () => {
    const self = await path();
    await x.send(self, 'moveToPoint:', ...bits([0, 0]));
    await x.send(self, 'addLineToPoint:', ...bits([10, 0]));
    await x.send(self, 'addLineToPoint:', ...bits([10, 10]));
    await x.send(self, 'closePath');
    return self;
  };
  return {x, events, released, path, rect, triangle};
};

test('bezier path builds, measures and hit-tests its outline', async t => {
  const {x, path, rect, triangle} = await setup(t);
  const empty = await path();
  assert.equal(await x.send(empty, 'isEmpty'), 1);
  await x.send(empty, 'addLineToPoint:', ...bits([5, 5]));
  assert.equal(await x.send(empty, 'isEmpty'), 1);
  const self = await triangle();
  assert.equal(await x.send(self, 'isEmpty'), 0);
  assert.deepEqual(await rect(self, 'bounds'), [0, 0, 10, 10]);
  assert.equal(await x.send(self, 'containsPoint:', ...bits([8, 2])), 1);
  assert.equal(await x.send(self, 'containsPoint:', ...bits([2, 8])), 0);
});

test('bezier path factories and transforms', async t => {
  const {x, rect} = await setup(t);
  const oval = await x.send(x.cls('UIBezierPath'), 'bezierPathWithOvalInRect:', ...bits([0, 0, 20, 10]));
  assert.deepEqual(await rect(oval, 'bounds'), [0, 0, 20, 10]);
  const rounded = await x.send(x.cls('UIBezierPath'), 'bezierPathWithRoundedRect:byRoundingCorners:cornerRadii:', ...bits([0, 0, 40, 20]), 3, ...bits([4, 4]));
  assert.deepEqual(await rect(rounded, 'bounds'), [0, 0, 40, 20]);
  const square = await x.send(x.cls('UIBezierPath'), 'bezierPathWithRect:', ...bits([1, 2, 3, 4]));
  await x.send(square, 'applyTransform:', ...bits([2, 0, 0, 2, 10, 10]));
  assert.deepEqual(await rect(square, 'bounds'), [12, 14, 6, 8]);
  const copy = await x.send(square, 'copy');
  await x.send(copy, 'removeAllPoints');
  assert.equal(await x.send(copy, 'isEmpty'), 1);
  assert.equal(await x.send(square, 'isEmpty'), 0);
});

test('bezier path reverses its subpaths', async t => {
  const {x, rect} = await setup(t);
  const line = await x.send(x.cls('UIBezierPath'), 'bezierPath');
  await x.send(line, 'moveToPoint:', ...bits([0, 0]));
  await x.send(line, 'addLineToPoint:', ...bits([4, 3]));
  const back = await x.send(line, 'bezierPathByReversingPath');
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, back, x.sel('currentPoint'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [0, 0]);
  assert.deepEqual(await rect(back, 'bounds'), [0, 0, 4, 3]);
});

test('bezier path draws with its own stroke and fill settings', async t => {
  const {x, events, triangle} = await setup(t);
  const self = await triangle();
  await x.send(self, 'setLineWidth:', floatBits(3));
  await x.send(self, 'setLineCapStyle:', 1);
  await x.send(self, 'stroke');
  assert.deepEqual(events.pop().slice(2, 6), [3, 'round', [], 0]);
  await x.send(self, 'setUsesEvenOddFillRule:', 1);
  await x.send(self, 'fillWithBlendMode:alpha:', 1, floatBits(0.5));
  const [, calls, rule, mode] = events.pop();
  assert.equal(rule, 'evenodd');
  assert.equal(mode, 'multiply');
  assert.deepEqual(calls[0], ['move', 0, 0]);
  await x.send(self, 'addClip');
  assert.equal(events.pop()[0], 'clip');
});

test('bezier path hands out a CGPath that follows its edits', async t => {
  const {x, released, triangle} = await setup(t);
  const self = await triangle();
  assert.equal(await x.send(self, 'CGPath'), 777);
  assert.equal(await x.send(self, 'CGPath'), 777);
  await x.send(self, 'addLineToPoint:', ...bits([0, 5]));
  assert.deepEqual(released, [777]);
});

test('UIRect functions fill, frame and clip through the current context', async t => {
  const {x, events} = await setup(t);
  await x.f('_UIRectFill', ...bits([1, 2, 30, 40]));
  assert.deepEqual(events.pop(), ['fillRect', 1, 2, 30, 40]);
  await x.f('_UIRectFrame', ...bits([0, 0, 10, 10]));
  assert.equal(events.filter(event => event[0] === 'fillRect').length, 4);
  events.length = 0;
  await x.f('_UIRectClip', ...bits([0, 0, 5, 5]));
  assert.deepEqual(events.pop().slice(0, 2), ['clip', [['rect', 0, 0, 5, 5]]]);
});

test('NSValue boxes CGVector and UIOffset', async t => {
  const {x} = await setup(t);
  const value = await x.send(x.cls('NSValue'), 'valueWithCGVector:', ...bits([3, 4]));
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, value, x.sel('CGVectorValue'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [3, 4]);
  const offset = await x.send(x.cls('NSValue'), 'valueWithUIOffset:', ...bits([1, 2]));
  assert.notEqual(offset, 0);
});
