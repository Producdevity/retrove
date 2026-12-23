import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {PdfDocument} from '../../src/runtime/graphics/pdf/file/document.ts';
import {Scene} from '../../src/runtime/graphics/pdf/draw/scene.ts';
import {preparePage} from '../../src/runtime/graphics/pdf/draw/page.ts';
import {flate, packedFile, pageFile, pdf, stream} from './build.mjs';
import {rasterCanvases} from './raster-canvas.mjs';
import {squareFont} from './square-font.mjs';

const content = '1 0 0 rg 0 0 5 5 re f BT /T 5 Tf 1 1 Td (AB) Tj ET /Pattern cs /P scn 0 0 9 9 re f q 5 0 0 5 9 9 cm /I Do Q /G gs /S sh';
const rich = () => pageFile(content, {
  resources: `/Font << /T 5 0 R >> /XObject << /I 8 0 R >> /Pattern << /P 9 0 R >> /ExtGState << /G << /ca 0.5 /SMask << /S /Alpha /G 10 0 R >> >> >>
    /Shading << /S << /ShadingType 2 /Coords [0 0 9 9] /ColorSpace /DeviceRGB /Function << /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 1 1] /N 2 >> >> >>`,
  extra: [
    '<< /Type /Font /Subtype /TrueType /BaseFont /Test /FirstChar 65 /Widths [1000 1000] /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>',
    '<< /Type /FontDescriptor /Flags 32 /FontFile2 7 0 R >>', flate(squareFont()),
    stream(Uint8Array.of(1, 2, 3, 4), '/Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8'),
    stream('0 0 1 1 re f', '/PatternType 1 /PaintType 1 /BBox [0 0 2 2] /XStep 2 /YStep 2'),
    stream('0 0 9 9 re f', '/Subtype /Form /BBox [0 0 9 9]'),
  ],
});
async function drawAll(bytes) {
  const document = PdfDocument.open(bytes);
  for (const page of document?.pages.slice(0, 3) ?? []) {
    page.box('CropBox');
    const canvas = new OffscreenCanvas(10, 10).getContext('2d');
    (await preparePage(new Scene(document, async () => undefined, (_look, size) => `${size}px x`), page))(canvas);
    assert.equal(canvas.stack.length, 0, 'every saved state is restored');
  }
  return document;
}

test('a file cut short anywhere is no document or one that draws without failing', async t => {
  rasterCanvases(vi, t);
  for (const [file, step] of [[rich(), 41], [packedFile('0 0 5 5 re f'), 7]])
    for (let length = 0; length < file.length; length += step) await drawAll(file.subarray(0, length));
});

test('changed bytes never make a document hang or fail', async t => {
  rasterCanvases(vi, t);
  let seed = 7;
  const random = limit => (seed = seed * 1103515245 + 12345 & 0x7fffffff) % limit;
  for (const file of [rich(), packedFile('0 0 5 5 re f')])
    for (let round = 0; round < 120; round++) {
      const damaged = file.slice();
      for (let change = 0; change < 6; change++) damaged[random(damaged.length)] = random(256);
      await drawAll(damaged);
    }
});

test('loops and bottomless nesting end', async t => {
  rasterCanvases(vi, t);
  await drawAll(pageFile(`${'['.repeat(5000)} ${'<<'.repeat(5000)} ${'q '.repeat(3000)} 0 0 1 1 re f`));
  await drawAll(pageFile('/P gs /T cs /X Do', {resources: '/XObject << /X 5 0 R >>', extra: [stream('/X Do /X Do /X Do', '/Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /X 5 0 R >> >>')]}));
  assert.ok(PdfDocument.open(pdf(['<< /Pages 1 0 R /Kids 2 0 R >>', '2 0 R'])).pages.length <= 1);
  const endless = pdf(['<< /Pages 2 0 R >>', '<< /Kids [] >>'], '/Prev 9');
  assert.equal(PdfDocument.open(endless).pages.length, 0);
});
