import {expect, test, vi} from 'vite-plus/test';
import {geometry} from '../src/runtime/graphics/core-graphics/geometry.ts';
import {matrixCanvas, quartzFixture, word} from './quartz-fixture.mjs';

const f = (...values) => values.map(word);

function rgbImage(fixture, width, height, rgba) {
  return fixture.cg.createImage(width, height, Uint8ClampedArray.from(rgba));
}

test('a provider over guest memory reads live bytes and calls its release callback once', async () => {
  const calls = [];
  const fixture = quartzFixture({callGuest: async (target, args) => void calls.push([target, ...args])});
  const {call, memory, cg} = fixture;
  memory.set([1, 2, 3, 4], 0x4000);
  const provider = call('_CGDataProviderCreateWithData', 0x77, 0x4000, 4, 0x1234);
  expect(provider).not.toBe(0);
  memory[0x4001] = 9;
  expect(call('_CGDataProviderCreateWithData', 0, 0, 4, 0)).toBe(0);
  const copy = call('_CGDataProviderCopyData', provider);
  expect([...fixture.cfData.get(copy)]).toEqual([1, 9, 3, 4]);
  expect(call('_CGDataProviderRetain', provider)).toBe(provider);
  await call('_CGDataProviderRelease', provider);
  expect(calls).toEqual([]);
  await call('_CGDataProviderRelease', provider);
  expect(calls).toEqual([[0x1234, 0x77, 0x4000, 4]]);
  expect(cg.owns(provider)).toBe(false);
});

test('images from a memory provider decode, copy and expose a data provider', async () => {
  const fixture = quartzFixture();
  const {call, memory, cg} = fixture;
  memory.set([255, 0, 0, 255, 0, 255, 0, 255], 0x4000);
  const space = call('_CGColorSpaceCreateDeviceRGB');
  const provider = call('_CGDataProviderCreateWithData', 0, 0x4000, 8, 0);
  const image = call('_CGImageCreate', 2, 1, 8, 32, 8, space, 3, provider, 0, 1, 0);
  expect(image).not.toBe(0);
  expect([...cg.pixels(image).rgba]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  const copy = call('_CGImageCreateCopy', image);
  expect(copy).toBe(image);
  const gray = call('_CGColorSpaceCreateDeviceGray');
  expect(call('_CGImageCreateCopyWithColorSpace', image, gray)).toBe(0);
  const other = call('_CGColorSpaceCreateDeviceRGB');
  const recolored = call('_CGImageCreateCopyWithColorSpace', image, other);
  expect(recolored).not.toBe(image);
  expect(call('_CGImageGetColorSpace', recolored)).toBe(other);
  expect([...cg.pixels(recolored).rgba]).toEqual([...cg.pixels(image).rgba]);
  expect(call('_CGImageGetDataProvider', image)).toBe(provider);
  const made = rgbImage(fixture, 1, 1, [1, 2, 3, 4]);
  const fromPixels = call('_CGImageGetDataProvider', made);
  expect(fromPixels).not.toBe(0);
  expect(call('_CGImageGetDataProvider', made)).toBe(fromPixels);
  expect([...fixture.cfData.get(call('_CGDataProviderCopyData', fromPixels))]).toEqual([1, 2, 3, 4]);
  expect(call('_CGImageGetDecode', image)).toBe(0);
  expect(call('_CGImageGetRenderingIntent', image)).toBe(0);
  expect(call('_CGImageIsMask', image)).toBe(0);
});

test('masking multiplies the alpha by the inverse of the mask gray and resamples the mask', () => {
  const fixture = quartzFixture();
  const {call, cg} = fixture;
  const image = rgbImage(fixture, 2, 1, [10, 20, 30, 200, 40, 50, 60, 100]);
  const mask = rgbImage(fixture, 1, 1, [0, 0, 0, 255]);
  const same = call('_CGImageCreateWithMask', image, mask);
  expect([...cg.pixels(same).rgba]).toEqual([10, 20, 30, 200, 40, 50, 60, 100]);
  const half = rgbImage(fixture, 2, 1, [255, 255, 255, 255, 0, 0, 0, 255]);
  const masked = call('_CGImageCreateWithMask', image, half);
  expect([...cg.pixels(masked).rgba]).toEqual([10, 20, 30, 0, 40, 50, 60, 100]);
  expect(call('_CGImageCreateWithMask', image, 0)).toBe(0);
});

test('an image mask turns 1-bit samples into paint coverage and masking colors key pixels out', () => {
  const fixture = quartzFixture();
  const {call, cg, memory} = fixture;
  memory.set([0b01000000], 0x4000);
  const provider = call('_CGDataProviderCreateWithData', 0, 0x4000, 1, 0);
  const mask = call('_CGImageMaskCreate', 2, 1, 1, 1, 1, provider, 0, 1);
  expect(call('_CGImageIsMask', mask)).toBe(1);
  expect([...cg.pixels(mask).rgba].filter((_, index) => index % 4 === 3)).toEqual([255, 0]);
  const inverted = call('_CGImageMaskCreate', 2, 1, 1, 1, 1, provider, fixture.writeFloats([1, 0]), 1);
  expect([...cg.pixels(inverted).rgba].filter((_, index) => index % 4 === 3)).toEqual([0, 255]);
  expect(call('_CGImageMaskCreate', 2, 1, 4, 4, 1, provider, 0, 1)).toBe(0);
  const image = rgbImage(fixture, 2, 1, [255, 0, 0, 255, 0, 0, 255, 255]);
  const keyed = call('_CGImageCreateWithMaskingColors', image, fixture.writeFloats([200, 255, 0, 10, 0, 10]));
  expect([...cg.pixels(keyed).rgba].filter((_, index) => index % 4 === 3)).toEqual([0, 255]);
});

test('drawing an image mask paints the fill color through its coverage', async () => {
  const fixture = quartzFixture();
  const {call, cg, memory} = fixture;
  memory.set([0], 0x4000);
  const provider = call('_CGDataProviderCreateWithData', 0, 0x4000, 1, 0);
  const mask = call('_CGImageMaskCreate', 1, 1, 8, 8, 1, provider, 0, 1);
  const uploads = [];
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() {
      const context = matrixCanvas(this.width, this.height);
      const put = context.putImageData;
      context.putImageData = (data, ...rest) => { uploads.push([...data.data]); put(data, ...rest); };
      return context;
    }
  });
  const target = matrixCanvas(4, 4);
  target.fillStyle = '#123456';
  await cg.withContext(target, async () => {
    call('_CGContextDrawImage', call('_UIGraphicsGetCurrentContext'), ...f(0, 0, 1, 1), mask);
  });
  expect(uploads).toEqual([[0x12, 0x34, 0x56, 255]]);
  expect(target.calls.filter(([name]) => name === 'drawImage')).toHaveLength(1);
});

test('named, calibrated and ICC color spaces map onto the gray and RGB spaces', () => {
  const {call} = quartzFixture();
  const gray = call('_CGColorSpaceCreateCalibratedGray', 0, 0, 0);
  const rgb = call('_CGColorSpaceCreateCalibratedRGB', 0, 0, 0, 0);
  expect(call('_CGColorSpaceGetNumberOfComponents', gray)).toBe(1);
  expect(call('_CGColorSpaceGetNumberOfComponents', rgb)).toBe(3);
  expect(call('_CGColorSpaceCreateICCBased', 2, 0, 0, 0)).toBe(0);
  expect(call('_CGColorSpaceGetModel', call('_CGColorSpaceCreateICCBased', 4, 0, 0, 0))).toBe(2);
  expect(call('_CGColorSpaceGetNumberOfComponents', call('_CGColorSpaceCreateICCBased', 3, 0, 0, 0))).toBe(3);
  expect(call('_CGColorSpaceGetBaseColorSpace', rgb)).toBe(0);
  expect(call('_CGColorSpaceGetColorTableCount', rgb)).toBe(0);
  expect(call('_CGColorSpaceCreateWithName', 0)).toBe(0);
});

test('rect helpers standardize, divide and detect the infinite rect', () => {
  const {scratch, floats, memory} = quartzFixture();
  const {funcs, constants} = geometry({write: (address, bytes) => memory.set(bytes, address)}, {zero: () => scratch()});
  const out = scratch();
  funcs._CGRectStandardize(i => [out, ...f(10, 10, -4, -6)][i] ?? 0);
  expect(floats(out, 4)).toEqual([6, 4, 4, 6]);
  const slice = scratch(), remainder = scratch();
  const divide = (amount, edge) => funcs._CGRectDivide(i => [...f(0, 0, 10, 4), slice, remainder, word(amount), edge][i] ?? 0);
  divide(3, 0);
  expect(floats(slice, 4)).toEqual([0, 0, 3, 4]);
  expect(floats(remainder, 4)).toEqual([3, 0, 7, 4]);
  divide(100, 3);
  expect(floats(slice, 4)).toEqual([0, 0, 10, 4]);
  expect(floats(remainder, 4)).toEqual([0, 0, 10, 0]);
  const call = (name, ...words) => funcs[name](i => words[i] ?? 0);
  expect(call('_CGPointEqualToPoint', ...f(1, 2, 1, 2))).toBe(1);
  expect(call('_CGPointEqualToPoint', ...f(1, 2, 1, 3))).toBe(0);
  expect(call('_CGSizeEqualToSize', ...f(1, 2, 2, 2))).toBe(0);
  expect(call('_CGRectIsInfinite', ...f(0, 0, 10, 10))).toBe(0);
  expect(constants.has('_CGRectInfinite')).toBe(true);
  const infinite = floats(constants.get('_CGRectInfinite'), 4);
  expect(call('_CGRectIsInfinite', ...infinite.map(word))).toBe(1);
});

test('CATransform3D inverts and reports whether it stays in the plane', () => {
  const {scratch, floats, memory} = quartzFixture();
  const {funcs} = geometry({write: (address, bytes) => memory.set(bytes, address)}, {zero: () => scratch()});
  const out = scratch();
  const translate = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 40, 0, 1];
  funcs._CATransform3DInvert(i => [out, ...translate.map(word)][i] ?? 0);
  expect(floats(out, 16).slice(12, 14)).toEqual([-30, -40]);
  const singular = Array(16).fill(0);
  funcs._CATransform3DInvert(i => [out, ...singular.map(word)][i] ?? 0);
  expect(floats(out, 16)).toEqual(singular);
  expect(funcs._CATransform3DIsAffine(i => translate.map(word)[i] ?? 0)).toBe(1);
  const perspective = translate.map((v, index) => (index === 11 ? 0.002 : v));
  expect(funcs._CATransform3DIsAffine(i => perspective.map(word)[i] ?? 0)).toBe(0);
});
