import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {pdfFixture} from './pdf/pdf-fixture.mjs';
import {long, squareFont, words} from './pdf/square-font.mjs';

const letters = text => [...text].map(letter => letter.charCodeAt(0));
const near = (values, wanted, slack = 0.02) => values.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) <= slack, `${values} is not ${wanted}`));

async function extras(t) {
  const x = await pdfFixture(t, {parts: ['CoreGraphics extras']}), {call, F, slot, write} = x;
  const floatsAt = (...values) => { const at = x.heap.zero(values.length * 4); F(...values).forEach((value, i) => write(at + i * 4, value)); return at; };
  const bytesAt = (...values) => { const at = x.heap.zero(values.length + 1); x.cpu.write(at, Uint8Array.from(values)); return at; };
  const font = async bytes => call('CGFontCreateWithDataProvider', await call('CGDataProviderCreateWithCFData', await x.data(bytes)));
  const string = text => call('CFStringCreateWithCString', 0, x.cText(text), 0x08000100);
  const image = async (width, height, bits, perPixel, stride, space, bytes) =>
    call('CGImageCreate', width, height, bits, perPixel, stride, space, 0, await call('CGDataProviderCreateWithCFData', await x.data(Uint8Array.from(bytes))), 0, 0, 0);
  const drawn = async (picture, width, height) => {
    const {context, at} = await x.bitmap(width, height);
    await call('CGContextDrawImage', context, F(0, 0, width, height), picture);
    return at;
  };
  return {...x, floatsAt, bytesAt, font, string, image, drawn, slot};
}

test('a font tells its tables, the names of its glyphs and the width of its stems', async t => {
  const x = await extras(t), {call} = x;
  const plain = squareFont(), font = await x.font(plain);
  const tags = await call('CGFontCopyTableTags', font), count = await call('CFArrayGetCount', tags);
  const names = [];
  for (let i = 0; i < count; i++) names.push(String.fromCharCode(...long(await call('CFArrayGetValueAtIndex', tags, i))));
  assert.deepEqual(names, ['head', 'hhea', 'maxp', 'hmtx', 'loca', 'glyf', 'cmap', 'post']);
  assert.equal(await x.text(await call('CGFontCopyGlyphNameForGlyph', font, 2)), 'other');
  assert.equal(await call('CGFontCopyGlyphNameForGlyph', font, 9), 0);
  assert.equal(await call('CGFontGetGlyphWithGlyphName', font, await x.string('other')), 2);
  assert.equal(await call('CGFontGetGlyphWithGlyphName', font, await x.string('nothing')), 0);
  assert.equal(await call('CGFontGetStemV', font), 0);
  const stem = squareFont({cmap: [...words(0, 1, 3, 1), ...long(12), ...words(6, 12, 0, 108, 1, 1)]});
  assert.equal(await call('CGFontGetStemV', await x.font(stem)), x.F(500)[0]);
  const system = await call('CGFontCreateWithFontName', await x.string('Helvetica'));
  const glyph = await call('CGFontGetGlyphWithGlyphName', system, await x.string('eacute'));
  assert.equal(await x.text(await call('CGFontCopyGlyphNameForGlyph', system, glyph)), 'eacute');
});

test('a variable font lists its axes, and only its own shape can be copied', async t => {
  const x = await extras(t), {call} = x;
  const axis = [...letters('wght'), ...long(100 << 16), ...long(400 << 16), ...long(900 << 16), ...words(0, 256)];
  const name = [...words(0, 1, 18, 3, 1, 0x409, 256, 12, 0), ...[...'Weight'].flatMap(letter => [0, letter.charCodeAt(0)])];
  const font = await x.font(squareFont({fvar: [...long(0x10000), ...words(16, 2, 1, 20, 0, 0), ...axis], name}));
  const axes = await call('CGFontCopyVariationAxes', font), first = await call('CFArrayGetValueAtIndex', axes, 0);
  const io = x.cg.parts.objects.objc.imageIo;
  assert.deepEqual(Object.fromEntries(io.entries(first).map(([key, value]) => [key, io.value(value)])), {
    kCGFontVariationAxisName: 'Weight', kCGFontVariationAxisMinValue: 100, kCGFontVariationAxisMaxValue: 900, kCGFontVariationAxisDefaultValue: 400,
  });
  assert.deepEqual(io.value(await call('CGFontCopyVariations', font)), {Weight: 400});
  assert.notEqual(await call('CGFontCreateCopyWithVariations', font, io.create({Weight: 400})), 0);
  assert.equal(await call('CGFontCreateCopyWithVariations', font, io.create({Weight: 700})), 0);
  const plain = await x.font(squareFont());
  assert.deepEqual([await call('CGFontCopyVariationAxes', plain), await call('CGFontCopyVariations', plain)], [0, 0]);
  assert.notEqual(await call('CGFontCreateCopyWithVariations', plain, 0), 0);
});

test('Lab colors are drawn as what they look like', async t => {
  const x = await extras(t), {call} = x;
  const space = await call('CGColorSpaceCreateLab', x.floatsAt(0.9505, 1, 1.089), 0, x.floatsAt(-128, 127, -128, 127), 0);
  assert.deepEqual([await call('CGColorSpaceGetModel', space), await call('CGColorSpaceGetNumberOfComponents', space)], [3, 3]);
  const color = await call('CGColorCreate', space, x.floatsAt(53.24, 80.09, 67.2, 1));
  const {context, at} = await x.bitmap();
  await call('CGContextSetFillColorWithColor', context, color);
  await call('CGContextFillRect', context, x.F(0, 0, 10, 20));
  await call('CGContextSetFillColorSpace', context, space);
  await call('CGContextSetFillColor', context, x.floatsAt(100, 0, 0, 1));
  await call('CGContextFillRect', context, x.F(10, 0, 10, 20));
  near(at(2, 2).split(',').map(Number), [255, 0, 0, 255], 3);
  near(at(15, 2).split(',').map(Number), [255, 255, 255, 255], 2);
  assert.equal(await call('CGColorSpaceCreateLab', 0, 0, 0, 0), 0);
});

test('indexed images take their colors from the table', async t => {
  const x = await extras(t), {call} = x;
  const table = [255, 0, 0, 0, 255, 0, 0, 0, 255], rgb = await call('CGColorSpaceCreateDeviceRGB');
  const space = await call('CGColorSpaceCreateIndexed', rgb, 2, x.bytesAt(...table));
  assert.deepEqual([await call('CGColorSpaceGetModel', space), await call('CGColorSpaceGetNumberOfComponents', space), await call('CGColorSpaceGetColorTableCount', space)], [5, 1, 3]);
  assert.equal(await call('CGColorSpaceGetBaseColorSpace', space), rgb);
  const out = x.heap.zero(12);
  await call('CGColorSpaceGetColorTable', space, out);
  assert.deepEqual([...x.cpu.read(out, 9)], table);
  const whole = await x.drawn(await x.image(3, 1, 8, 8, 3, space, [2, 1, 0]), 3, 1);
  assert.deepEqual([whole(0, 0), whole(1, 0), whole(2, 0)], ['0,0,255,255', '0,255,0,255', '255,0,0,255']);
  const packed = await x.drawn(await x.image(5, 1, 2, 2, 2, space, [0b00011000, 0b01000000]), 5, 1);
  assert.deepEqual([0, 1, 2, 3, 4].map(i => packed(i, 0)), ['255,0,0,255', '0,255,0,255', '0,0,255,255', '255,0,0,255', '0,255,0,255']);
  assert.equal(await call('CGColorSpaceCreateIndexed', space, 1, x.bytesAt(0, 0)), 0);
  assert.equal(await call('CGColorSpaceCreateIndexed', rgb, 256, x.bytesAt(0)), 0);
  assert.equal(await call('CGBitmapContextCreate', 0, 4, 4, 8, 4, space, 0), 0);
});

test('images of cyan, magenta, yellow and black, and of few grays, keep their colors', async t => {
  const x = await extras(t), {call} = x;
  const cmyk = await call('CGColorSpaceCreateDeviceCMYK');
  const ink = await x.drawn(await x.image(2, 1, 8, 32, 8, cmyk, [0, 255, 255, 0, 0, 0, 0, 255]), 2, 1);
  assert.deepEqual([ink(0, 0), ink(1, 0)], ['255,0,0,255', '0,0,0,255']);
  const gray = await call('CGColorSpaceCreateDeviceGray');
  const bits = await x.drawn(await x.image(3, 1, 1, 1, 1, gray, [0b10100000]), 3, 1);
  assert.deepEqual([bits(0, 0), bits(1, 0), bits(2, 0)], ['255,255,255,255', '0,0,0,255', '255,255,255,255']);
});

test('a profile makes the space it describes and comes back unchanged', async t => {
  const x = await extras(t), {call} = x;
  const profile = kind => Uint8Array.from([...long(132), ...Array(12).fill(0), ...letters(kind), ...Array(16).fill(0), ...letters('acsp'), ...Array(92).fill(7)]);
  const made = async bytes => call('CGColorSpaceCreateWithICCProfile', await x.data(bytes));
  for (const [kind, model, count] of [['RGB ', 1, 3], ['GRAY', 0, 1], ['CMYK', 2, 4], ['Lab ', 3, 3]]) {
    const space = await made(profile(kind));
    assert.deepEqual([await call('CGColorSpaceGetModel', space), await call('CGColorSpaceGetNumberOfComponents', space)], [model, count]);
    assert.deepEqual(await x.dataBytes(await call('CGColorSpaceCopyICCProfile', space)), profile(kind));
  }
  assert.deepEqual([await made(profile('XYZ ')), await made(Uint8Array.of(1, 2, 3)), await call('CGColorSpaceCreateWithICCProfile', 0)], [0, 0, 0]);
  assert.equal(await call('CGColorSpaceCopyICCProfile', await call('CGColorSpaceCreateDeviceRGB')), 0);
});
