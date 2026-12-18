import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const bits = values => values.map(floatBits);
const make = async (x, name) => x.send(await x.send(x.cls(name), 'alloc'), 'init');
const pair = async (x, self, selector, ...args) => {
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
  return [floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))];
};

test('toolbar keeps its tint, images per position and delegate position', async t => {
  const x = await fixture(t), toolbar = await make(x, 'UIToolbar');
  const tint = await x.send(x.cls('UIColor'), 'redColor');
  await x.send(toolbar, 'setBarTintColor:', tint);
  assert.equal(await x.send(toolbar, 'barTintColor'), tint);
  const image = await x.send(await x.send(x.cls('UIImage'), 'alloc'), 'init');
  await x.send(toolbar, 'setShadowImage:forToolbarPosition:', image, 2);
  assert.equal(await x.send(toolbar, 'shadowImageForToolbarPosition:', 2), image);
  assert.equal(await x.send(toolbar, 'shadowImageForToolbarPosition:', 1), 0);
  assert.equal(await x.send(toolbar, 'barPosition'), 0);
});

test('segmented control keeps its content offsets and width mode', async t => {
  const x = await fixture(t), control = await make(x, 'UISegmentedControl');
  await x.send(control, 'setApportionsSegmentWidthsByContent:', 1);
  assert.equal(await x.send(control, 'apportionsSegmentWidthsByContent'), 1);
  await x.send(control, 'setContentOffset:forSegmentAtIndex:', ...bits([3, 4]), 1);
  assert.deepEqual(await pair(x, control, 'contentOffsetForSegmentAtIndex:', 1), [3, 4]);
  assert.deepEqual(await pair(x, control, 'contentOffsetForSegmentAtIndex:', 0), [0, 0]);
  await x.send(control, 'setContentPositionAdjustment:forSegmentType:barMetrics:', ...bits([1, 2]), 2, 0);
  assert.deepEqual(await pair(x, control, 'contentPositionAdjustmentForSegmentType:barMetrics:', 2, 0), [1, 2]);
});

test('image view keeps its highlighted animation images', async t => {
  const x = await fixture(t), view = await make(x, 'UIImageView');
  const frames = await x.send(x.cls('NSArray'), 'array');
  await x.send(view, 'setHighlightedAnimationImages:', frames);
  assert.notEqual(await x.send(view, 'highlightedAnimationImages'), 0);
});

test('stepper keeps divider images per segment state pair', async t => {
  const x = await fixture(t), stepper = await make(x, 'UIStepper');
  const image = await x.send(await x.send(x.cls('UIImage'), 'alloc'), 'init');
  await x.send(stepper, 'setDividerImage:forLeftSegmentState:rightSegmentState:', image, 0, 1);
  assert.equal(await x.send(stepper, 'dividerImageForLeftSegmentState:rightSegmentState:', 0, 1), image);
  assert.equal(await x.send(stepper, 'dividerImageForLeftSegmentState:rightSegmentState:', 1, 0), 0);
});

const buttonRect = async (x, self, selector, ...args) => {
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
  return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
};

test('button reports its rects, shadow settings and registered targets', async t => {
  const x = await fixture(t), button = await x.send(x.cls('UIButton'), 'buttonWithType:', 0);
  await x.send(button, 'setFrame:', ...bits([0, 0, 100, 40]));
  assert.deepEqual(await buttonRect(x, button, 'backgroundRectForBounds:', ...bits([0, 0, 100, 40])), [0, 0, 100, 40]);
  assert.equal(await x.send(button, 'reversesTitleShadowWhenHighlighted'), 0);
  await x.send(button, 'setReversesTitleShadowWhenHighlighted:', 1);
  assert.equal(await x.send(button, 'reversesTitleShadowWhenHighlighted'), 1);
  assert.deepEqual(await pair(x, button, 'titleShadowOffset'), [0, 0]);
  const target = await make(x, 'NSObject');
  const action = x.sel('description');
  await x.send(button, 'addTarget:action:forControlEvents:', target, action, 1 << 6);
  const targets = await x.send(button, 'allTargets');
  assert.equal(await x.send(targets, 'count'), 1);
  assert.equal(await x.send(button, 'actionsForTarget:forControlEvent:', target, 1 << 6) !== 0, true);
  assert.equal(await x.send(button, 'actionsForTarget:forControlEvent:', target, 1 << 1), 0);
});
