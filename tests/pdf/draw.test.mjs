import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {flate, packedFile, pageFile, stream} from './build.mjs';
import {drawn} from './draw.mjs';
import {squareFont} from './square-font.mjs';

const RED = '255,0,0,255', GREEN = '0,255,0,255', BLUE = '0,0,255,255', BLACK = '0,0,0,255', CLEAR = '0,0,0,0';

test('paths are filled, stroked, clipped and placed by the transform', async t => {
  const {at} = await drawn(t, pageFile(`
    1 0 0 rg 2 2 6 6 re f
    q 0 1 0 rg 1 0 0 1 10 0 cm 0 0 4 4 re W n 0 0 20 20 re f Q
    0 0 1 RG 2 w 0 15 m 20 15 l S
    0 0 0 1 k 12 8 6 6 re 14 10 2 2 re f*`));
  assert.deepEqual([at(4, 4), at(1, 1), at(11, 2), at(15, 2), at(5, 15), at(5, 17), at(12, 9), at(14, 11)], [RED, CLEAR, GREEN, CLEAR, BLUE, CLEAR, BLACK, CLEAR]);
  const packed = await drawn(t, packedFile('1 0 0 rg 0 0 5 5 re f'));
  assert.equal(packed.at(2, 2), RED);
});

test('colors come from the spaces of the resources', async t => {
  const spaces = '/ColorSpace << /I [/Indexed /DeviceRGB 1 <0000FF00FF00>] /S [/Separation /Spot /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 1 0] /N 1 >>] /C [/ICCBased 5 0 R] /L [/Lab << /WhitePoint [0.95 1 1.09] >>] >>';
  const {at} = await drawn(t, pageFile(`/I cs 1 sc 0 0 5 5 re f /S cs 1 scn 5 0 5 5 re f /C cs 1 0 0 sc 10 0 5 5 re f /L cs 100 0 0 sc 15 0 5 5 re f 0.5 g 0 10 5 5 re f`, {resources: spaces, extra: [stream('', '/N 3')]}));
  assert.deepEqual([at(2, 2), at(7, 2), at(12, 2), at(2, 12)], [GREEN, RED, RED, '128,128,128,255']);
  for (const channel of at(17, 2).split(',')) assert.ok(channel > 250);
});

test('images are drawn with their samples, masks and decode arrays', async t => {
  const extra = [
    flate(Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0), '/Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 6 0 R'),
    flate(Uint8Array.of(255, 255, 255, 0), '/Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8'),
    stream(Uint8Array.of(0b01000000, 0b10000000), '/Subtype /Image /Width 2 /Height 2 /ImageMask true'),
    stream(Uint8Array.of(0b00011011), '/Subtype /Image /Width 4 /Height 1 /BitsPerComponent 2 /ColorSpace [/Indexed /DeviceRGB 3 <000000 FF0000 00FF00 0000FF>] /Mask [0 0]'),
  ];
  const {at} = await drawn(t, pageFile(`q 10 0 0 10 0 0 cm /A Do Q q 0 0 1 rg 10 0 0 10 10 0 cm /M Do Q q 20 0 0 5 0 12 cm /P Do Q
    q 4 0 0 2 0 18 cm BI /W 2 /H 1 /BPC 8 /CS /G ID \x00\xff EI Q 1 0 0 rg 19 19 1 1 re f`, {resources: '/XObject << /A 5 0 R /M 7 0 R /P 8 0 R >>', extra}));
  assert.deepEqual([at(2, 7), at(7, 7), at(2, 2), at(7, 2)], [RED, GREEN, BLUE, CLEAR], 'the first row is at the top');
  assert.deepEqual([at(12, 7), at(17, 7), at(12, 2), at(17, 2)], [BLUE, CLEAR, CLEAR, BLUE], 'a mask paints its zeros');
  assert.deepEqual([at(2, 14), at(7, 14), at(12, 14), at(17, 14)], [CLEAR, RED, GREEN, BLUE], 'one color is keyed out');
  assert.deepEqual([at(0, 19), at(3, 19), at(19, 19)], [BLACK, '255,255,255,255', RED], 'drawing goes on after an inline image');
});

test('JPEG images wait for the decoder of the runtime', async t => {
  const extra = [stream('jpeg bytes', '/Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode')], seen = [];
  const decode = async bytes => { seen.push(String.fromCharCode(...bytes)); return {width: 1, height: 1, rgba: Uint8ClampedArray.of(0, 0, 255, 255)}; };
  const {at} = await drawn(t, pageFile('20 0 0 20 0 0 cm /J Do', {resources: '/XObject << /J 5 0 R >>', extra}), {decode});
  assert.deepEqual([seen, at(9, 9)], [['jpeg bytes'], BLUE]);
});

test('forms, transparency, blend modes and soft masks', async t => {
  const extra = [
    stream('1 0 0 rg 0 0 5 5 re f 0 0 1 rg 2 0 5 5 re f', '/Subtype /Form /BBox [0 0 6 6] /Matrix [1 0 0 1 1 0] /Group << /S /Transparency >>'),
    stream('1 g 0 0 3 20 re f', '/Subtype /Form /BBox [0 0 20 20] /Group << /S /Transparency /CS /DeviceGray >>'),
    stream('/Again Do 0 1 0 rg 0 0 1 1 re f', '/Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Again 7 0 R >> >>'),
  ];
  const resources = '/XObject << /F 5 0 R /Loop 7 0 R >> /ExtGState << /Half << /ca 0.5 >> /Mix << /BM /Multiply >> /Soft << /SMask << /S /Luminosity /G 6 0 R >> >> /None << /SMask /None >> >>';
  const {at} = await drawn(t, pageFile(`q /Half gs /F Do Q q 1 0 0 1 10 0 cm 1 1 0 rg 0 0 5 5 re f /Mix gs 0 1 1 rg 0 0 5 5 re f Q
    q /Soft gs 1 0 0 rg 0 10 20 5 re f /None gs 0 0 1 rg 0 16 20 2 re f Q /Loop Do`, {resources, extra}));
  assert.deepEqual([at(2, 2), at(4, 2), at(7, 2)], ['255,0,0,128', '0,0,255,128', CLEAR], 'the group fades as a whole inside its box');
  assert.deepEqual([at(12, 2), at(1, 12), at(5, 12), at(5, 17), at(0, 0)], [GREEN, RED, CLEAR, BLUE, GREEN]);
});

test('shadings and patterns fill the shapes they are chosen for', async t => {
  const ramp = '/Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> /ColorSpace /DeviceRGB';
  const extra = [
    stream('1 0 0 rg 0 0 1 2 re f 0 0 1 rg 1 0 1 2 re f', '/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 2 2] /XStep 2 /YStep 2 /Resources << >>'),
    stream('0 0 1 2 re f', '/PatternType 1 /PaintType 2 /TilingType 1 /BBox [0 0 2 2] /XStep 2 /YStep 2 /Resources << >>'),
    stream('{ exch pop 10 lt { 1 0 0 } { 0 1 0 } ifelse }', '/FunctionType 4 /Domain [0 20 0 20] /Range [0 1 0 1 0 1]'),
  ];
  const resources = `/Shading << /A << /ShadingType 2 /Coords [0 0 20 0] /Extend [true true] ${ramp} >> /R << /ShadingType 3 /Coords [10 10 0 10 10 4] ${ramp} >>
      /F << /ShadingType 1 /Domain [0 20 0 20] /Function 7 0 R /ColorSpace /DeviceRGB >> >>
    /Pattern << /T 5 0 R /U 6 0 R /S << /PatternType 2 /Shading << /ShadingType 2 /Coords [0 0 0 20] ${ramp} >> >> >> /ColorSpace << /UP [/Pattern /DeviceRGB] >>`;
  const linear = await drawn(t, pageFile('q 0 0 20 5 re W n /A sh Q', {resources, extra}));
  const [left, right] = [linear.at(0, 2), linear.at(19, 2)].map(text => text.split(',').map(Number));
  assert.ok(left[0] > 240 && left[2] < 15 && right[0] < 15 && right[2] > 240 && linear.at(5, 8) === CLEAR);
  const radial = await drawn(t, pageFile('/R sh', {resources, extra}));
  assert.ok(radial.at(10, 10).startsWith('2') && radial.at(1, 1) === CLEAR, 'a shading without extension ends at its circle');
  const plane = await drawn(t, pageFile('/F sh', {resources, extra}));
  assert.deepEqual([plane.at(5, 5), plane.at(5, 15)], [RED, GREEN]);
  const tiled = await drawn(t, pageFile('/Pattern cs /T scn 0 0 6 6 re f /UP cs 0 1 0 /U scn 10 0 6 6 re f /Pattern cs /S scn 0 10 4 10 re f', {resources, extra}));
  assert.deepEqual([tiled.at(0, 0), tiled.at(1, 0), tiled.at(4, 3), tiled.at(7, 0), tiled.at(10, 0), tiled.at(11, 0)], [RED, BLUE, RED, CLEAR, GREEN, CLEAR]);
  assert.ok(Number(tiled.at(1, 19).split(',')[2]) > 230);
  const large = await drawn(t, pageFile('/Pattern cs /T scn 0 0 60 60 re f', {resources, extra, box: [0, 0, 60, 60]}), {width: 60, height: 60});
  assert.deepEqual([large.at(40, 40), large.at(41, 40)], [RED, BLUE], 'many tiles come from one picture');
});

test('text uses the outlines in the file, and fonts of the system without them', async t => {
  const extra = [
    '<< /Type /Font /Subtype /TrueType /BaseFont /Test /FirstChar 65 /Widths [1000 1000 1000] /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>',
    '<< /Type /FontDescriptor /Flags 32 /FontFile2 7 0 R >>', flate(squareFont()),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type3 /FontMatrix [0.1 0 0 0.1 0 0] /FontBBox [0 0 10 10] /FirstChar 97 /Widths [10] /Encoding << /Differences [97 /box] >> /CharProcs << /box 10 0 R >> >>',
    stream('10 0 0 0 10 10 d1 1 0 0 rg 0 0 10 10 re f'),
  ];
  const resources = '/Font << /T 5 0 R /H 8 0 R /D 9 0 R >>';
  const page = content => pageFile(content, {resources, extra});
  const outlined = await drawn(t, page('BT /T 10 Tf 0 0 1 rg 2 2 Td (AB) Tj ET'));
  assert.deepEqual([outlined.at(3, 3), outlined.at(8, 3), outlined.at(13, 3), outlined.at(18, 9)], [BLUE, CLEAR, CLEAR, BLUE], 'A and then B, a part of an em each');
  const system = await drawn(t, page('BT /H 10 Tf 1 0 0 rg 5 5 Td (i) Tj (i) Tj ET'));
  assert.deepEqual([system.at(5, 6), system.at(14, 6), system.at(16, 6), system.at(5, 13)], [RED, RED, CLEAR, CLEAR], 'each letter of the test canvas is half as wide as its size');
  const procedure = await drawn(t, page('BT /D 5 Tf 0 1 0 rg 1 1 Td [(a) -1000 (a)] TJ ET'));
  assert.deepEqual([procedure.at(2, 2), procedure.at(8, 2), procedure.at(12, 2), procedure.at(17, 2)], [GREEN, CLEAR, GREEN, CLEAR], 'an uncolored glyph takes the color of the text');
});
