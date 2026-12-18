import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const bits = values => values.map(floatBits);

test('UIKit string constants resolve to their names and special values', async t => {
  const x = await fixture(t), v = guestValues(x);
  const text = async name => v.text(x.read(x.objc.resolveData(name)));
  assert.equal(await text('_UIKeyboardDidShowNotification'), 'UIKeyboardDidShowNotification');
  assert.equal(await text('_UIApplicationLaunchOptionsURLKey'), 'UIApplicationLaunchOptionsURLKey');
  assert.equal(await text('_UIWindowDidBecomeKeyNotification'), 'UIWindowDidBecomeKeyNotification');
  assert.equal(await text('_UIContentSizeCategoryLarge'), 'UICTContentSizeCategoryL');
  assert.equal(await text('_UIContentSizeCategoryAccessibilityExtraLarge'), 'UICTContentSizeCategoryAccessibilityXL');
});

test('UIKit data constants hold their floats and time intervals', async t => {
  const x = await fixture(t);
  const floats = (name, count) => Array.from({length:count}, (_, index) => floatFromBits(x.read(x.objc.resolveData(name) + index * 4)));
  assert.deepEqual(floats('_UIWindowLevelNormal', 1), [0]);
  assert.deepEqual(floats('_UIEdgeInsetsZero', 4), [0,0,0,0]);
  assert.deepEqual(floats('_UILayoutFittingExpandedSize', 2), [10000,10000]);
  assert.deepEqual(floats('_UIViewNoIntrinsicMetric', 1), [-1]);
  assert.equal(Math.round(floats('_UIScrollViewDecelerationRateNormal', 1)[0] * 1000), 998);
  assert.ok(x.objc.resolveData('_UIApplicationBackgroundFetchIntervalNever'));
  assert.ok(x.objc.resolveData('_UIMinimumKeepAliveTimeout'));
});

test('accessibility reports nothing running and video saving is denied', async t => {
  const x = await fixture(t);
  for (const name of ['_UIAccessibilityIsVoiceOverRunning','_UIAccessibilityIsGuidedAccessEnabled','_UIAccessibilityIsInvertColorsEnabled'])
    assert.equal(await x.f(name), 0);
  await x.f('_UIAccessibilityPostNotification', 1000, 0);
  assert.equal(await x.f('_UIVideoAtPathIsCompatibleWithSavedPhotosAlbum', 0), 0);
});

test('CGVector and UIOffset strings round trip', async t => {
  const x = await fixture(t), v = guestValues(x);
  assert.equal(await v.text(await x.f('_NSStringFromCGVector', ...bits([1, 2.5]))), '{1, 2.5}');
  assert.equal(await v.text(await x.f('_NSStringFromUIOffset', ...bits([-3, 4]))), '{-3, 4}');
  const at = x.heap.zero(8);
  await x.f('_UIOffsetFromString', at, await v.str('{5, 6}'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [5,6]);
});
