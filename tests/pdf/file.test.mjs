import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {PdfDocument} from '../../src/runtime/graphics/pdf/file/document.ts';
import {ascii85, asciiHex, lzw, runLength} from '../../src/runtime/graphics/pdf/file/encodings.ts';
import {unpredicted} from '../../src/runtime/graphics/pdf/file/predictor.ts';
import {byteText} from '../../src/runtime/graphics/pdf/file/characters.ts';
import {Fields} from '../../src/runtime/graphics/pdf/file/objects.ts';
import {packedFile, pageFile, pdf, stream} from './build.mjs';

const latin = text => Uint8Array.from(text, c => c.charCodeAt(0));
const content = document => byteText(document.pages[0].contents).trim();

test('the text encodings and LZW decode the examples of the specification', () => {
  assert.equal(byteText(asciiHex(latin('48 65 6C6c 6F7>'), 100)), 'Hellop');
  assert.equal(byteText(ascii85(latin('87cURD]i,"Ebo80~>'), 100)), 'Hello World!');
  assert.deepEqual([...ascii85(latin('z!!~>'), 100)], [0, 0, 0, 0, 0]);
  assert.deepEqual([...runLength(Uint8Array.of(2, 1, 2, 3, 254, 9, 128, 7), 100)], [1, 2, 3, 9, 9, 9]);
  assert.deepEqual([...lzw(Uint8Array.of(0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01), true, 100)], [45, 45, 45, 45, 45, 65, 45, 45, 45, 66]);
});

test('predictors undo the PNG filters and the TIFF differences', () => {
  const fields = entries => new Fields({resolve: object => object ?? {kind: 'null'}}, {kind: 'dictionary', entries: new Map(Object.entries(entries).map(([key, value]) => [key, {kind: 'integer', value}]))});
  const png = Uint8Array.of(0, 1, 2, 3, 1, 1, 1, 1, 2, 1, 1, 1, 3, 2, 2, 2, 4, 1, 1, 1);
  assert.deepEqual([...unpredicted(png, fields({Predictor: 15, Columns: 3}))], [1, 2, 3, 1, 2, 3, 2, 3, 4, 3, 5, 6, 4, 6, 7]);
  assert.deepEqual([...unpredicted(Uint8Array.of(1, 1, 1, 5, 1, 1), fields({Predictor: 2, Columns: 3}))], [1, 2, 3, 5, 6, 7]);
});

test('objects are found through tables, packed streams and, when those are wrong, by searching', () => {
  const plain = pageFile('1 0 0 rg');
  assert.equal(content(PdfDocument.open(plain)), '1 0 0 rg');
  assert.equal(content(PdfDocument.open(packedFile('0 1 0 rg'))), '0 1 0 rg');
  const text = byteText(plain);
  assert.equal(content(PdfDocument.open(latin(text.replace(/startxref\n\d+/, 'startxref\n7')))), '1 0 0 rg');
  assert.equal(content(PdfDocument.open(latin(text.replaceAll(/\d{10} 00000 n/g, '0000000012 00000 n')))), '1 0 0 rg');
  assert.equal(content(PdfDocument.open(latin(`junk before\n${text}`))), '1 0 0 rg');
  assert.deepEqual([...PdfDocument.open(packedFile('')).version], [1, 5]);
  assert.equal(PdfDocument.open(latin('not a document')), undefined);
  assert.equal(PdfDocument.open(new Uint8Array(0)), undefined);
});

test('pages inherit from the tree, keep their order and stop at loops', () => {
  const document = PdfDocument.open(pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R 2 0 R] /Count 9 /MediaBox [0 0 100 200] /Rotate 90 >>',
    '<< /Type /Page /CropBox [90 180 10 20] >>',
    '<< /Type /Pages /Kids [5 0 R 9 0 R] /Rotate -90 >>',
    '<< /Type /Page /MediaBox [10 10 60 60] /ArtBox [20 20 30 30] >>',
  ]));
  const [first, second] = document.pages;
  assert.equal(document.pages.length, 2);
  assert.deepEqual([first.box('CropBox'), first.box('TrimBox'), first.box('MediaBox'), first.rotation], [[10, 20, 80, 160], [10, 20, 80, 160], [0, 0, 100, 200], 90]);
  assert.deepEqual([second.box('MediaBox'), second.box('ArtBox'), second.rotation, second.number], [[10, 10, 50, 50], [20, 20, 10, 10], 270, 2]);
});

test('the drawing transform centers, shrinks but never enlarges, and turns the page', () => {
  const [page] = PdfDocument.open(pageFile('', {box: [0, 0, 100, 200]})).pages;
  const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-6, `${actual} is not ${expected}`));
  near(page.drawingTransform('MediaBox', [0, 0, 50, 50], 0, true), [0.25, 0, 0, 0.25, 12.5, 0]);
  near(page.drawingTransform('MediaBox', [0, 0, 50, 50], 0, false), [0.5, 0, 0, 0.25, 0, 0]);
  near(page.drawingTransform('MediaBox', [0, 0, 300, 300], 0, true), [1, 0, 0, 1, 100, 50]);
  near(page.drawingTransform('MediaBox', [0, 0, 200, 100], 90, true), [0, -1, 1, 0, 0, 100]);
});

test('streams with filters that are not here have no data, and damaged ones keep what they can', () => {
  const file = (entries, data = 'abc') => PdfDocument.open(pdf(['<< /Pages 2 0 R >>', '<< /Kids [3 0 R] >>', '<< /Contents 4 0 R >>', stream(data, entries)]));
  const data = document => document.data(document.pages[0].streams[0]);
  assert.equal(data(file('/Filter /CCITTFaxDecode')), undefined);
  assert.equal(data(file('/Filter /DCTDecode')).format, 'jpeg');
  assert.equal(data(file('/Filter /JPXDecode')).format, 'jpeg2000');
  assert.equal(byteText(data(file('/Filter [/AHx /AHx]', '3431 3432')).bytes), 'AB');
  assert.equal(data(file('/Filter /FlateDecode', 'broken')).bytes.length, 0);
});
