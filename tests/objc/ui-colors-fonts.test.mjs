import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {keyedArchive, mac} from './spritekit/xcode-archive.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-4, `${actual} != ${expected}`);
const floats = (x, at, count) => Array.from({length: count}, (_, index) => floatFromBits(x.read(at + index * 4)));
const channels = async (x, color, selector, count) => {
  const out = x.heap.zero(16);
  const ok = await x.send(color, selector, ...[0, 4, 8, 12].slice(0, count).map(offset => out + offset));
  return {ok, values: floats(x, out, count)};
};

test('legacy nib colors decode their UIKit RGBA components', async t => {
  const x = await fixture(t);
  const rgb = {UIColorComponentCount: 4, UIRed: 1, UIGreen: 0.5, UIBlue: 0, UIAlpha: 0.25};
  const white = {UIColorComponentCount: 2, UIWhite: 0.5, UIAlpha: 0.25};
  for (const [name, fields, expected] of [
    ['UICGColor', rgb, [1, 0.5, 0, 0.25]],
    ['UIDeviceRGBColor', rgb, [1, 0.5, 0, 0.25]],
    ['UICachedDeviceRGBColor', rgb, [1, 0.5, 0, 0.25]],
    ['UIDeviceWhiteColor', white, [0.5, 0.5, 0.5, 0.25]],
    ['UICachedDeviceWhiteColor', white, [0.5, 0.5, 0.5, 0.25]],
  ]) {
    const bytes = keyedArchive(mac.object(name, fields));
    const at = x.heap.zero(bytes.length);
    x.cpu.write(at, bytes);
    const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length);
    const color = await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', data);
    const decoded = await channels(x, color, 'getRed:green:blue:alpha:', 4);
    assert.deepEqual(decoded.values, expected, name);
  }
});

test('UIColor reads RGB, HSB and white components back', async t => {
  const x = await fixture(t), klass = x.cls('UIColor');
  const orange = await x.send(klass, 'colorWithRed:green:blue:alpha:', ...[1, 0.5, 0, 0.25].map(floatBits));
  const rgb = await channels(x, orange, 'getRed:green:blue:alpha:', 4);
  assert.equal(rgb.ok, 1);
  [1, 0.5, 0, 0.25].forEach((value, index) => near(rgb.values[index], value));
  const hsb = await channels(x, orange, 'getHue:saturation:brightness:alpha:', 4);
  [1 / 12, 1, 1, 0.25].forEach((value, index) => near(hsb.values[index], value));
  const gray = await x.send(klass, 'colorWithWhite:alpha:', ...[0.4, 1].map(floatBits));
  near((await channels(x, gray, 'getWhite:alpha:', 2)).values[0], 0.4);
  near((await channels(x, gray, 'getRed:green:blue:alpha:', 4)).values[2], 0.4);
});

test('UIColor builds from hue, saturation and brightness and has system colors', async t => {
  const x = await fixture(t), klass = x.cls('UIColor');
  const green = await x.send(klass, 'colorWithHue:saturation:brightness:alpha:', ...[1 / 3, 1, 0.5, 1].map(floatBits));
  const values = (await channels(x, green, 'getRed:green:blue:alpha:', 4)).values;
  [0, 0.5, 0, 1].forEach((value, index) => near(values[index], value));
  const blue = await x.send(klass, 'systemBlueColor');
  assert.equal(await x.send(klass, 'systemBlueColor'), blue);
  near((await channels(x, blue, 'getRed:green:blue:alpha:', 4)).values[2], 1);
});

test('UIFont reports metrics, families and descriptor round trips', async t => {
  const x = await fixture(t), klass = x.cls('UIFont');
  const font = await x.send(klass, 'systemFontOfSize:', floatBits(10));
  const ascender = floatFromBits(await x.send(font, 'ascender'));
  const descender = floatFromBits(await x.send(font, 'descender'));
  assert.ok(ascender > 0 && descender < 0);
  assert.ok(floatFromBits(await x.send(font, 'capHeight')) < ascender);
  assert.ok(floatFromBits(await x.send(font, 'xHeight')) < floatFromBits(await x.send(font, 'capHeight')));
  const names = await x.send(klass, 'familyNames');
  assert.ok((await x.send(names, 'count')) > 3);
  const faces = await x.send(klass, 'fontNamesForFamilyName:', x.heap.string ? await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('Georgia')) : 0);
  assert.equal(await x.send(faces, 'count'), 4);
  const bold = await x.send(klass, 'boldSystemFontOfSize:', floatBits(20));
  const descriptor = await x.send(bold, 'fontDescriptor');
  assert.equal((await x.send(descriptor, 'symbolicTraits')) & 2, 2);
  const again = await x.send(klass, 'fontWithDescriptor:size:', descriptor, floatBits(0));
  assert.equal(floatFromBits(await x.send(again, 'pointSize')), 20);
});

test('preferred text styles use the iOS 7 sizes', async t => {
  const x = await fixture(t), klass = x.cls('UIFont');
  const style = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('UICTFontTextStyleFootnote'));
  const font = await x.send(klass, 'preferredFontForTextStyle:', style);
  assert.equal(floatFromBits(await x.send(font, 'pointSize')), 13);
});
