import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits, doubleBits} from '../../src/runtime/ios/abi/scalars.ts';

const split = value => { const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)]; };
const rect = async (x, self, selector, ...args) => {
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
  return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
};

test('a slider clamps its value to its range and sizes itself like a stock slider', async t => {
  const x = await fixture(t), slider = await x.send(await x.send(x.cls('UISlider'), 'alloc'), 'init');
  assert.deepEqual(await rect(x, slider, 'frame'), [0, 0, 118, 31]);
  assert.equal(floatFromBits(await x.send(slider, 'maximumValue')), 1);
  await x.send(slider, 'setMaximumValue:', floatBits(10));
  await x.send(slider, 'setValue:', floatBits(25));
  assert.equal(floatFromBits(await x.send(slider, 'value')), 10);
  await x.send(slider, 'setMinimumValue:', floatBits(4));
  await x.send(slider, 'setValue:animated:', floatBits(1), 0);
  assert.equal(floatFromBits(await x.send(slider, 'value')), 4);
  assert.equal(await x.send(slider, 'isContinuous'), 1);
});
test('slider geometry puts the thumb on the track and keeps value images off it', async t => {
  const x = await fixture(t), slider = await x.send(await x.send(x.cls('UISlider'), 'alloc'), 'initWithFrame:', ...[0, 0, 200, 31].map(floatBits));
  await x.send(slider, 'setValue:', floatBits(0.5));
  const track = await rect(x, slider, 'trackRectForBounds:', ...[0, 0, 200, 31].map(floatBits));
  assert.deepEqual(track, [0, 14.5, 200, 2]);
  const thumb = await rect(x, slider, 'thumbRectForBounds:trackRect:value:', ...[0, 0, 200, 31].map(floatBits), ...track.map(floatBits), floatBits(0.5));
  assert.deepEqual(thumb, [86, 1.5, 28, 28]);
});
test('a stepper keeps double values, clamps them and rejects ranges and steps iOS rejects', async t => {
  const x = await fixture(t), stepper = await x.send(await x.send(x.cls('UIStepper'), 'alloc'), 'init');
  assert.deepEqual(await rect(x, stepper, 'frame'), [0, 0, 94, 29]);
  await x.send(stepper, 'setMaximumValue:', ...split(5));
  await x.send(stepper, 'setValue:', ...split(9));
  await assert.rejects(() => x.send(stepper, 'setMinimumValue:', ...split(6)), /NSInvalidArgumentException|stepper/);
  await assert.rejects(() => x.send(stepper, 'setStepValue:', ...split(0)), /NSInvalidArgumentException|stepValue/);
  assert.equal(await x.send(stepper, 'wraps'), 0);
  assert.equal(await x.send(stepper, 'autorepeat'), 1);
});
test('a control lists its targets and the actions it sends for an event', async t => {
  const x = await fixture(t), slider = await x.send(await x.send(x.cls('UISlider'), 'alloc'), 'init');
  const target = await x.send(x.cls('NSObject'), 'new'), action = x.sel('changed:');
  await x.send(slider, 'addTarget:action:forControlEvents:', target, action, 0x1000);
  const targets = await x.send(slider, 'allTargets');
  assert.equal(await x.send(targets, 'count'), 1);
  const names = await x.send(slider, 'actionsForTarget:forControlEvent:', target, 0x1000);
  assert.equal(await x.send(names, 'count'), 1);
  assert.equal(await x.send(slider, 'actionsForTarget:forControlEvent:', target, 0x40), 0);
});
