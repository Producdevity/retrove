import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const rect = (...values) => values.map(floatBits);
const read = (x, at, count) => Array.from({length: count}, (_, index) => floatFromBits(x.read(at + index * 4)));

test('a view reports its frame on screen to assistive apps until the app sets one', async t => {
  const x = await serviceApp(t), root = await x.send(x.state.root, 'view');
  const outer = await x.make('UIView', 'initWithFrame:', ...rect(10, 20, 100, 100));
  const inner = await x.make('UIView', 'initWithFrame:', ...rect(5, 6, 20, 10));
  await x.send(root, 'addSubview:', outer);
  await x.send(outer, 'addSubview:', inner);
  const structure = async (selector, count) => {
    const out = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', out, inner, x.sel(selector));
    return read(x, out, count);
  };
  assert.deepEqual(await structure('accessibilityFrame', 4), [15, 26, 20, 10]);
  assert.deepEqual(await structure('accessibilityActivationPoint', 2), [25, 31]);
  const out = x.heap.zero(16);
  await x.f('_UIAccessibilityConvertFrameToScreenCoordinates', out, ...rect(1, 2, 3, 4), inner);
  assert.deepEqual(read(x, out, 4), [16, 28, 3, 4]);
  await x.send(inner, 'setAccessibilityFrame:', ...rect(1, 2, 3, 4));
  assert.deepEqual(await structure('accessibilityFrame', 4), [1, 2, 3, 4]);
});
test('NSObject answers the assistive protocol with nothing to act on', async t => {
  const x = await serviceApp(t), object = await x.make('NSObject');
  assert.equal(await x.send(object, 'accessibilityElementCount'), 0);
  assert.equal(await x.send(object, 'indexOfAccessibilityElement:', object), 0x7fffffff);
  await x.send(object, 'setAccessibilityElementsHidden:', 1);
  assert.equal(await x.send(object, 'accessibilityElementsHidden'), 1);
  assert.equal(await x.send(object, 'accessibilityActivate'), 0);
});
test('a Guided Access session is refused to a device that is not supervised', async t => {
  const x = await serviceApp(t), {pointer} = x.block(), seen = [];
  x.hooks.set(0x7010, args => { seen.push(args[1]); });
  x.hooks.set(0x7011, args => { seen.push(args[1]); });
  await x.f('_UIAccessibilityRequestGuidedAccessSession', 1, pointer);
  await x.turn();
  assert.deepEqual(seen, [0]);
});
test('snapshots are image views of the same size, and drawing outside a context reports failure', async t => {
  const x = await serviceApp(t), view = await x.make('UIView', 'initWithFrame:', ...rect(0, 0, 40, 30));
  const picture = await x.send(view, 'snapshotViewAfterScreenUpdates:', 1), out = x.heap.zero(16);
  assert.equal(await x.send(picture, 'isKindOfClass:', x.cls('UIImageView')), 1);
  await x.f('_objc_msgSend_stret', out, picture, x.sel('frame'));
  assert.deepEqual(read(x, out, 4), [0, 0, 40, 30]);
  assert.equal(await x.send(view, 'drawViewHierarchyInRect:afterScreenUpdates:', ...rect(0, 0, 40, 30), 0), 0);
});
test('print formatters keep what they print', async t => {
  const x = await serviceApp(t), text = await x.str('High scores');
  const formatter = await x.make('UISimpleTextPrintFormatter', 'initWithText:', text);
  assert.equal(await x.text(await x.send(formatter, 'text')), 'High scores');
  const view = await x.make('UIView'), printed = await x.send(view, 'viewPrintFormatter');
  assert.equal(await x.send(printed, 'view'), view);
  assert.equal(await x.send(printed, 'pageCount'), 0);
});
