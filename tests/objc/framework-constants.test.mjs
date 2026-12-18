import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBits} from '../../src/runtime/ios/abi/scalars.ts';

test('location filter constants are doubles that switch the filter off', async t => {
  const x = await fixture(t);
  const double = name => { const at = x.objc.resolveData(name); return doubleFromBits(x.read(at), x.read(at + 4)); };
  assert.equal(double('_kCLDistanceFilterNone'), -1);
  assert.equal(double('_kCLHeadingFilterNone'), -1);
});

test('UIPasteboardTypeListString is a shared array of string UTIs', async t => {
  const x = await fixture(t), v = guestValues(x);
  const list = x.read(x.objc.resolveData('_UIPasteboardTypeListString'));
  assert.notEqual(list, 0);
  assert.deepEqual(await v.texts(list), ['public.utf8-plain-text', 'public.text']);
  assert.equal(x.objc.resolveData('_UIPasteboardTypeListString'), x.objc.resolveData('_UIPasteboardTypeListString'));
  assert.equal(x.read(x.objc.resolveData('_UIPasteboardTypeListString')), list);
  assert.equal(await x.send(list, 'containsObject:', await v.str('public.text')), 1);
});

test('the CoreVideo pixel format key is the PixelFormatType string', async t => {
  const x = await fixture(t), v = guestValues(x);
  assert.equal(await v.text(x.read(x.objc.resolveData('_kCVPixelBufferPixelFormatTypeKey'))), 'PixelFormatType');
});

test('CoreMedia time functions are exported to the guest', async t => {
  const x = await fixture(t);
  const out = x.heap.zero(24);
  assert.equal(x.f('_CMTimeMake', out, 7, 0, 30), out);
  assert.deepEqual([x.read(out), x.read(out + 4), x.read(out + 8), x.read(out + 12)], [7, 0, 30, 1]);
  assert.equal(typeof x.objc.funcs._CMTimeGetSeconds, 'function');
  assert.equal(typeof x.objc.funcs._CMTimeMakeWithSeconds, 'function');
});
