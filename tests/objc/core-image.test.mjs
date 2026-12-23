import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {constant} from './framework.mjs';
import {coreImageApp} from './core-image-app.mjs';

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], GREEN = [0, 255, 0, 255];
const INFINITE = [-1.7014117331926443e38, -1.7014117331926443e38, 3.4028234663852886e38, 3.4028234663852886e38];

test('vectors and colors keep their components, in structures and strings too', async t => {
  const x = await coreImageApp(t);
  const vector = await x.make('CIVector', 'vectorWithX:Y:Z:W:', ...x.bits(1, 2.5, -3, 4));
  assert.equal(await x.send(vector, 'count'), 4);
  assert.equal(floatFromBits(await x.send(vector, 'Y')), 2.5);
  assert.equal(floatFromBits(await x.send(vector, 'valueAtIndex:', 2)), -3);
  assert.equal(await x.send(vector, 'valueAtIndex:', 9), 0);
  assert.deepEqual(await x.floats(4, vector, 'CGRectValue'), [1, 2.5, -3, 4]);
  assert.deepEqual(await x.floats(2, vector, 'CGPointValue'), [1, 2.5]);
  assert.equal(await x.text(await x.send(vector, 'stringRepresentation')), '[1 2.5 -3 4]');
  const parsed = await x.make('CIVector', 'vectorWithString:', await x.str('[1.0 2.5 -3 4]'));
  assert.equal(await x.send(parsed, 'isEqual:', vector), 1);
  assert.equal(await x.send(parsed, 'hash'), await x.send(vector, 'hash'));
  const move = await x.make('CIVector', 'vectorWithCGAffineTransform:', ...x.bits(1, 2, 3, 4, 5, 6));
  assert.deepEqual(await x.floats(6, move, 'CGAffineTransformValue'), [1, 2, 3, 4, 5, 6]);
  const array = x.heap.zero(8);
  x.bits(7, 8).forEach((value, index) => x.write(array + index * 4, value));
  const made = await x.send(await x.make('CIVector', 'alloc'), 'initWithValues:count:', array, 2);
  assert.equal(await x.text(await x.send(made, 'description')), '[7 8]');

  const color = await x.make('CIColor', 'colorWithRed:green:blue:', ...x.bits(0.5, 0.25, 1));
  assert.equal(await x.text(await x.send(color, 'stringRepresentation')), '0.5 0.25 1 1');
  assert.equal(await x.send(color, 'numberOfComponents'), 4);
  const components = await x.send(color, 'components');
  assert.deepEqual([0, 4, 8, 12].map(at => floatFromBits(x.read(components + at))), [0.5, 0.25, 1, 1]);
  assert.equal(await x.send(color, 'components'), components);
  const native = await x.cg.funcs._CGColorCreateGenericRGB(index => x.bits(0.5, 0.25, 1, 1)[index]);
  assert.equal(await x.send(await x.make('CIColor', 'colorWithCGColor:', native), 'isEqual:', color), 1);
  assert.equal(await x.make('CIColor', 'colorWithCGColor:', 0), 0);
  const text = await x.make('CIColor', 'colorWithString:', await x.str('0.5 0.25 1 0.5'));
  assert.equal(floatFromBits(await x.send(text, 'alpha')), 0.5);
  assert.ok(x.cg.owns(await x.send(color, 'colorSpace')));
});

test('images from Core Graphics, colors and bitmaps have their pixels and extents', async t => {
  const x = await coreImageApp(t);
  const image = await x.image(2, 1, [...RED, ...BLUE]);
  assert.deepEqual(await x.extent(image), [0, 0, 2, 1]);
  assert.deepEqual(await x.rendered(image), [...RED, ...BLUE]);
  assert.deepEqual(await x.rendered(image, [1, 0, 2, 1]), [...BLUE, 0, 0, 0, 0]);
  const cut = await x.send(image, 'imageByCroppingToRect:', ...x.bits(1, 0, 5, 5));
  assert.deepEqual(await x.extent(cut), [1, 0, 1, 1]);
  const larger = await x.send(cut, 'imageByApplyingTransform:', ...x.bits(2, 0, 0, 3, 1, 0));
  assert.deepEqual(await x.extent(larger), [3, 0, 2, 3]);
  const color = await x.make('CIColor', 'colorWithRed:green:blue:alpha:', ...x.bits(0, 1, 0, 1));
  const flat = await x.make('CIImage', 'imageWithColor:', color);
  assert.deepEqual(await x.extent(flat), INFINITE);
  assert.deepEqual(await x.rendered(flat, [-7, 3, 1, 1]), GREEN);
  assert.equal(await x.rendered(flat), undefined);
  assert.deepEqual(await x.extent(await x.make('CIImage', 'emptyImage')), [Infinity, Infinity, 0, 0]);
  const memory = x.heap.zero(8), bgra = x.read(x.objc.resolveData('_kCIFormatBGRA8'));
  x.cpu.write(memory, Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255));
  const data = await x.make('NSData', 'dataWithBytes:length:', memory, 8);
  const bitmap = await x.make('CIImage', 'imageWithBitmapData:bytesPerRow:size:format:colorSpace:', data, 4, ...x.bits(1, 2), bgra, 0);
  assert.deepEqual(await x.rendered(bitmap), [...BLUE, ...RED]);
  assert.equal(await x.make('CIImage', 'imageWithCGImage:', 0), 0);
  assert.equal(await x.make('CIImage', 'imageWithData:', data), 0);
  assert.equal(await x.send(await x.make('CIImage', 'alloc'), 'initWithData:', 0), 0);
  assert.equal(await x.send(await x.send(image, 'properties'), 'count'), 0);
});

test('a context renders into memory and into the current drawing context', async t => {
  const warnings = [], x = await coreImageApp(t, undefined, {diagnostic: (...entry) => warnings.push(entry)});
  const image = await x.image(1, 2, [...RED, 0, 0, 255, 128]);
  const target = x.heap.zero(16), format = x.read(x.objc.resolveData('_kCIFormatBGRA8'));
  await x.send(x.context, 'render:toBitmap:rowBytes:bounds:format:colorSpace:', image, target, 8, ...x.bits(0, 0, 1, 2), format, 0);
  assert.deepEqual([...x.cpu.read(target, 16)], [0, 0, 255, 255, 0, 0, 0, 0, 128, 0, 0, 128, 0, 0, 0, 0]);
  assert.deepEqual(await x.floats(2, x.context, 'inputImageMaximumSize'), [4096, 4096]);

  const memory = x.heap.zero(4 * 4 * 4), space = x.cg.funcs._CGColorSpaceCreateDeviceRGB(() => 0);
  const bitmap = x.cg.funcs._CGBitmapContextCreate(index => [memory, 4, 4, 8, 16, space, 1][index]);
  x.cg.funcs._UIGraphicsPushContext(() => bitmap);
  await x.send(x.context, 'drawImage:inRect:fromRect:', image, ...x.bits(1, 0, 2, 2), ...x.bits(0, 1, 1, 1));
  const pixel = (column, row) => [...x.cpu.read(memory + (row * 4 + column) * 4, 4)];
  assert.deepEqual([pixel(0, 3), pixel(1, 3), pixel(2, 2), pixel(1, 1)], [[0, 0, 0, 0], RED, RED, [0, 0, 0, 0]]);
  assert.equal(warnings.length, 0);

  const eagl = await x.make('EAGLContext', 'alloc'), gl = await x.make('CIContext', 'contextWithEAGLContext:', eagl);
  assert.ok(await x.send(gl, 'createCGImage:fromRect:', image, ...x.bits(0, 0, 1, 2)));
  await x.send(gl, 'drawImage:atPoint:fromRect:', image, ...x.bits(0, 0), ...x.bits(0, 0, 1, 1));
  assert.match(warnings[0][2], /OpenGL ES framebuffer/);
});

test('filters are set by key and answer their output image', async t => {
  const x = await coreImageApp(t), image = await x.image(1, 1, [51, 255, 0, 255]);
  const invert = await x.filter('CIColorInvert', {inputImage:image});
  assert.deepEqual(await x.rendered(await x.send(invert, 'outputImage')), [204, 0, 255, 255]);
  const read = await x.send(invert, 'valueForKey:', await x.str('outputImage'));
  assert.deepEqual(await x.rendered(read), [204, 0, 255, 255]);
  assert.equal(await x.send(invert, 'valueForKey:', await x.str('inputImage')), image);
  assert.equal(await x.text(await x.send(invert, 'name')), 'CIColorInvert');
  assert.equal(await x.send(await x.filter('CIColorInvert'), 'outputImage'), 0);
  assert.equal(await x.make('CIFilter', 'filterWithName:', await x.str('CIKaleidoscope')), 0);

  const key = name => x.str(name), color = await x.make('CIColor', 'colorWithRed:green:blue:', ...x.bits(1, 0, 0));
  const mono = await x.make('CIFilter', 'filterWithName:keysAndValues:', await key('CIColorMonochrome'),
    await key('inputImage'), image, await key('inputColor'), color, await key('inputIntensity'), await x.number(1), 0);
  // The luminance is 0.2126 * 0.2 + 0.7152 = 0.7577; overlay leaves 1 - 2 * 0.2423 of what is not red.
  assert.deepEqual(await x.rendered(await x.send(mono, 'outputImage')), [255, 131, 131, 255]);
  const copy = await x.send(mono, 'copy');
  await x.send(mono, 'setDefaults');
  assert.notEqual(await x.send(mono, 'valueForKey:', await key('inputColor')), color);
  assert.equal(await x.send(copy, 'valueForKey:', await key('inputColor')), color);
});

test('transforms arrive as NSValue and vectors as CIVector', async t => {
  const x = await coreImageApp(t), image = await x.image(2, 1, [...RED, ...BLUE]);
  const value = await x.make('NSValue', 'valueWithCGAffineTransform:', ...x.bits(1, 0, 0, 1, 4, -2));
  const move = await x.filter('CIAffineTransform', {inputTransform:value, inputImage:image});
  assert.deepEqual(await x.extent(await x.send(move, 'outputImage')), [4, -2, 2, 1]);
  const kept = await x.send(await x.filter('CIAffineTransform'), 'valueForKey:', await x.str('inputTransform'));
  assert.deepEqual(await x.floats(6, kept, 'CGAffineTransformValue'), [1, 0, 0, 1, 0, 0]);
  const rect = await x.make('CIVector', 'vectorWithX:Y:Z:W:', ...x.bits(1, 0, 1, 1));
  const crop = await x.send(await x.filter('CICrop', {inputImage:image, inputRectangle:rect}), 'outputImage');
  assert.deepEqual(await x.extent(crop), [1, 0, 1, 1]);
  assert.deepEqual(await x.rendered(crop), BLUE);
});

test('the blur behind a pause menu: clamp, blur, crop', async t => {
  const x = await coreImageApp(t), flat = Array.from({length:64 * 48}, () => [10, 120, 240, 255]).flat();
  const image = await x.image(64, 48, flat);
  const clamp = await x.filter('CIAffineClamp', {inputImage:image});
  const blur = await x.filter('CIGaussianBlur', {inputImage:await x.send(clamp, 'outputImage'), inputRadius:await x.number(8)});
  const output = await x.send(blur, 'outputImage');
  assert.deepEqual(await x.extent(output), INFINITE);
  assert.deepEqual(await x.rendered(output, [0, 0, 64, 48]), flat);
  await x.send(blur, 'setValue:forKey:', image, await x.str('inputImage'));
  assert.deepEqual(await x.extent(await x.send(blur, 'outputImage')), [-24, -24, 112, 96]);
});

test('filters describe themselves, and only the ones there are have a name', async t => {
  const x = await coreImageApp(t), blur = await x.filter('CIGaussianBlur');
  assert.deepEqual(await x.texts(await x.send(blur, 'inputKeys')), ['inputImage', 'inputRadius']);
  assert.deepEqual(await x.texts(await x.send(blur, 'outputKeys')), ['outputImage']);
  const attributes = await x.send(blur, 'attributes'), at = async (from, symbol) => x.send(from, 'objectForKey:', x.read(x.objc.resolveData(symbol)));
  assert.equal(await x.text(await at(attributes, '_kCIAttributeFilterName')), 'CIGaussianBlur');
  assert.ok((await x.texts(await at(attributes, '_kCIAttributeFilterCategories'))).includes(await constant(x, '_kCICategoryBlur')));
  const radius = await at(attributes, '_kCIInputRadiusKey');
  assert.equal(await x.text(await at(radius, '_kCIAttributeClass')), 'NSNumber');
  assert.equal(await x.text(await at(radius, '_kCIAttributeType')), await constant(x, '_kCIAttributeTypeDistance'));
  assert.equal(await x.send(await at(radius, '_kCIAttributeDefault'), 'intValue'), 10);
  assert.equal(await x.send(await at(radius, '_kCIAttributeSliderMax'), 'intValue'), 100);
  const names = await x.texts(await x.make('CIFilter', 'filterNamesInCategory:', x.read(x.objc.resolveData('_kCICategoryGradient'))));
  assert.deepEqual(names, ['CIGaussianGradient', 'CILinearGradient', 'CIRadialGradient', 'CISmoothLinearGradient']);
  const all = await x.texts(await x.make('CIFilter', 'filterNamesInCategories:', 0));
  for (const name of all) {
    const filter = await x.filter(name);
    assert.ok(await x.send(await x.send(filter, 'attributes'), 'count') >= 4, name);
  }
  assert.equal(await x.send(await x.make('CIFilter', 'filterNamesInCategory:', await x.str('CICategoryNone')), 'count'), 0);
});

test('a QR code has a light border and dark modules at a pixel each', async t => {
  const x = await coreImageApp(t), message = await x.send(await x.str('http://example.com'), 'dataUsingEncoding:', 4);
  const code = await x.send(await x.filter('CIQRCodeGenerator', {inputMessage:message}), 'outputImage');
  assert.deepEqual(await x.extent(code), [0, 0, 27, 27]);
  const row = (await x.rendered(code, [0, 25, 27, 1])).filter((_, index) => index % 4 === 0).map(value => value ? '.' : '#').join('');
  assert.match(row, /^\.#######\..*\.#######\.$/);
});

test('detectors find no face, and only faces can be looked for', async t => {
  const x = await coreImageApp(t), type = x.read(x.objc.resolveData('_CIDetectorTypeFace'));
  const detector = await x.make('CIDetector', 'detectorOfType:context:options:', type, 0, 0);
  const features = await x.send(detector, 'featuresInImage:', await x.image(1, 1, RED));
  assert.equal(await x.send(features, 'count'), 0);
  assert.equal(await x.make('CIDetector', 'detectorOfType:context:options:', await x.str('CIDetectorTypeText'), 0, 0), 0);
});

test('UIImage and UIColor go to Core Image and back', async t => {
  const x = await coreImageApp(t), image = await x.image(2, 1, [...RED, ...BLUE]);
  assert.equal(x.without, 0);
  const shown = await x.make('UIImage', 'imageWithCIImage:', image);
  assert.deepEqual(await x.floats(2, shown, 'size'), [2, 1]);
  assert.equal(await x.send(shown, 'CIImage'), image);
  assert.equal(await x.send(shown, 'CGImage'), 0);
  assert.equal(await x.send(x.plain, 'CIImage'), 0);
  assert.ok(await x.send(x.plain, 'CGImage'));
  const count = await x.send(image, 'retainCount'), pool = await x.f('_objc_autoreleasePoolPush');
  const turned = await x.send(await x.make('UIImage', 'alloc'), 'initWithCIImage:scale:orientation:', image, ...x.bits(2), 2);
  assert.deepEqual(await x.floats(2, turned, 'size'), [0.5, 1]);
  assert.equal(await x.send(image, 'retainCount'), count + 1);
  await x.send(turned, 'release');
  await x.f('_objc_autoreleasePoolPop', pool);
  assert.equal(await x.send(image, 'retainCount'), count);
  const color = await x.make('CIColor', 'colorWithRed:green:blue:', ...x.bits(1, 0.5, 0));
  assert.equal(await x.make('UIImage', 'imageWithCIImage:', await x.make('CIImage', 'imageWithColor:', color)), 0);
  assert.equal(await x.make('UIImage', 'imageWithCIImage:', 0), 0);
  const ui = await x.make('UIColor', 'colorWithCIColor:', color), out = x.heap.zero(16);
  assert.equal(await x.send(ui, 'CIColor'), color);
  assert.equal(await x.send(ui, 'getRed:green:blue:alpha:', out, out + 4, out + 8, out + 12), 1);
  assert.deepEqual([0, 4, 8, 12].map(at => floatFromBits(x.read(out + at))), [1, 0.5, 0, 1]);
});

test("an app's own filter subclass works by its own methods", async t => {
  const Output = 0x7100;
  let image = 0;
  const x = await coreImageApp(t, async pc => pc === Output ? image : 0);
  image = await x.image(1, 1, RED);
  const own = x.instance('TintFilter', [['outputImage', Output]], [], x.cls('CIFilter'));
  x.install({'__objc_classlist':[own]});
  const filter = await x.send(await x.send(own, 'alloc'), 'init');
  assert.deepEqual(await x.send(filter, 'outputImage'), {jump:Output});
  assert.equal(await x.send(filter, 'name'), 0);
  await x.send(filter, 'release');
});

test('UIKit images and colours become Core Image ones', async t => {
  const x = await coreImageApp(t);
  const picture = await x.make('UIImage', 'imageWithCGImage:', x.cgImage(1, 1, [10, 20, 30, 255]));
  const image = await x.send(await x.make('CIImage', 'alloc'), 'initWithImage:', picture);
  assert.deepEqual(await x.rendered(image), [10, 20, 30, 255]);
  assert.equal(await x.send(await x.make('CIImage', 'alloc'), 'initWithImage:', 0), 0);
  const again = await x.make('UIImage', 'imageWithCIImage:', image);
  assert.deepEqual(await x.rendered(await x.send(await x.make('CIImage', 'alloc'), 'initWithImage:options:', again, 0)), [10, 20, 30, 255]);
  const color = await x.send(await x.make('CIColor', 'alloc'), 'initWithColor:', await x.make('UIColor', 'colorWithRed:green:blue:alpha:', ...x.bits(0.25, 0.5, 1, 1)));
  assert.equal(floatFromBits(await x.send(color, 'green')), 0.5);
});
