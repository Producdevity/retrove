import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import {pageFile} from './build.mjs';
import {pdfFixture} from './pdf-fixture.mjs';
import {squareFont} from './square-font.mjs';

const RED = '255,0,0,255', GREEN = '0,255,0,255', BLUE = '0,0,255,255', CLEAR = '0,0,0,0';

/** A context that writes to a new CFData, and `finish`, which closes it and opens what it wrote. */
async function writing(t, {box = [0, 0, 20, 20], info = 0} = {}) {
  const x = await pdfFixture(t), {call, F, slot} = x;
  const data = await call('CFDataCreateMutable', 0, 0), consumer = await call('CGDataConsumerCreateWithCFData', data);
  const media = slot(); F(...box).forEach((value, i) => x.write(media + i * 4, value));
  const options = info ? await info(x) : 0;
  const context = await call('CGPDFContextCreate', consumer, media, options);
  await call('CGDataConsumerRelease', consumer);
  const finish = async () => {
    await call('CGPDFContextClose', context);
    const bytes = await x.dataBytes(data);
    if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/${t.task.name.replaceAll(/\W+/g, '-')}.pdf`, bytes);
    return x.open(bytes);
  };
  const show = async (document, number = 1, width = 20, height = 20) => {
    const {context: bitmap, at} = await x.bitmap(width, height);
    await call('CGContextDrawPDFPage', bitmap, await call('CGPDFDocumentGetPage', document, number));
    return at;
  };
  return {...x, context, finish, show};
}

test('drawing in a PDF context comes back from the written file', async t => {
  const {call, F, context, finish, show, heap, write, cg} = await writing(t);
  await call('CGContextFillRect', context, F(0, 0, 20, 20));
  await call('CGPDFContextBeginPage', context, 0);
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextSaveGState', context);
  await call('CGContextTranslateCTM', context, F(10, 0));
  await call('CGContextClipToRect', context, F(0, 0, 5, 5));
  await call('CGContextFillRect', context, F(-5, -5, 20, 20));
  await call('CGContextRestoreGState', context);
  await call('CGContextSetRGBStrokeColor', context, F(0, 0, 1, 1));
  await call('CGContextSetLineWidth', context, F(2));
  await call('CGContextMoveToPoint', context, F(0, 10));
  await call('CGContextAddLineToPoint', context, F(20, 10));
  await call('CGContextStrokePath', context);
  const image = cg.createImage(2, 1, Uint8ClampedArray.of(0, 255, 0, 255, 0, 0, 0, 0));
  await call('CGContextDrawImage', context, F(0, 14, 8, 6), image);
  const colors = heap.zero(32); F(1, 0, 0, 1, 0, 0, 1, 1).forEach((value, i) => write(colors + i * 4, value));
  const gradient = await call('CGGradientCreateWithColorComponents', await call('CGColorSpaceCreateDeviceRGB'), colors, 0, 2);
  await call('CGContextSaveGState', context);
  await call('CGContextClipToRect', context, F(10, 14, 10, 6));
  await call('CGContextDrawLinearGradient', context, gradient, F(10, 0, 20, 0), 0);
  await call('CGContextRestoreGState', context);
  await call('CGPDFContextEndPage', context);
  await call('CGPDFContextBeginPage', context, 0);
  await call('CGContextAddEllipseInRect', context, F(0, 0, 20, 20));
  await call('CGContextSetAlpha', context, F(0.5));
  await call('CGContextFillPath', context);
  const document = await finish();
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', document), 2);
  const at = await show(document);
  assert.deepEqual([at(1, 1), at(12, 2), at(16, 2), at(12, 6)], [CLEAR, RED, CLEAR, CLEAR]);
  assert.deepEqual([at(3, 10), at(3, 9), at(3, 12)], [BLUE, BLUE, CLEAR]);
  assert.deepEqual([at(2, 16), at(6, 16)], [GREEN, CLEAR]);
  const [first, last] = [at(10, 16), at(19, 16)].map(text => text.split(',').map(Number));
  assert.ok(first[0] > 230 && first[2] < 25 && last[0] < 25 && last[2] > 230, `${first} ${last}`);
  const second = await show(document, 2);
  assert.deepEqual([second(10, 10), second(0, 0)], ['0,0,0,128', CLEAR], 'a page starts with a fresh state');
});

test('transparency layers, shadows and pages of other files keep their looks', async t => {
  const {call, F, context, finish, show, open} = await writing(t);
  await call('CGPDFContextBeginPage', context, 0);
  await call('CGContextSaveGState', context);
  await call('CGContextSetAlpha', context, F(0.5));
  await call('CGContextBeginTransparencyLayer', context, 0);
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextFillRect', context, F(0, 0, 6, 6));
  await call('CGContextSetRGBFillColor', context, F(0, 0, 1, 1));
  await call('CGContextFillRect', context, F(3, 0, 6, 6));
  await call('CGContextEndTransparencyLayer', context);
  await call('CGContextRestoreGState', context);
  await call('CGContextSetBlendMode', context, 1);
  await call('CGContextSetRGBFillColor', context, F(1, 1, 0, 1));
  await call('CGContextFillRect', context, F(12, 0, 6, 6));
  await call('CGContextSetRGBFillColor', context, F(0, 1, 1, 1));
  await call('CGContextFillRect', context, F(12, 0, 6, 6));
  await call('CGContextTranslateCTM', context, F(0, 10));
  await call('CGContextDrawPDFPage', context, await call('CGPDFDocumentGetPage', await open(pageFile('1 0 0 rg 0 0 5 5 re f')), 1));
  const at = await show(await finish());
  assert.deepEqual([at(1, 1), at(4, 1), at(14, 1), at(2, 12), at(7, 12)], ['255,0,0,128', '0,0,255,128', GREEN, RED, CLEAR]);
});

test('text is written with its fonts', async t => {
  const {call, F, context, finish, show, slot, cpu, cText, read} = await writing(t);
  await call('CGPDFContextBeginPage', context, 0);
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextSelectFont', context, cText('TimesNewRomanPS-BoldMT'), F(10), 1);
  await call('CGContextShowTextAtPoint', context, F(4, 5), cText('ab'), 2);
  const document = await finish(), at = await show(document);
  assert.deepEqual([at(4, 6), at(13, 6), at(15, 6), at(4, 13), at(4, 4)], [RED, RED, CLEAR, CLEAR, CLEAR]);
  const out = slot(), page = await call('CGPDFPageGetDictionary', await call('CGPDFDocumentGetPage', document, 1));
  const inside = async (dictionary, key) => { assert.ok(await call('CGPDFDictionaryGetDictionary', dictionary, cText(key), out), key); return read(out); };
  const font = await inside(await inside(await inside(page, 'Resources'), 'Font'), 'F1');
  assert.ok(await call('CGPDFDictionaryGetName', font, cText('BaseFont'), out));
  assert.equal(readString(cpu, read(out)), 'Times-Bold');
});

test('a font of the app goes into the file with the glyphs that are used', async t => {
  const {call, F, context, finish, show, slot, write, data} = await writing(t);
  const font = await call('CGFontCreateWithDataProvider', await call('CGDataProviderCreateWithCFData', await data(squareFont())));
  await call('CGPDFContextBeginPage', context, 0);
  await call('CGContextSetRGBFillColor', context, F(0, 0, 1, 1));
  await call('CGContextSetFont', context, font);
  await call('CGContextSetFontSize', context, F(10));
  const glyphs = slot(); write(glyphs, 2);
  await call('CGContextShowGlyphsAtPoint', context, F(2, 2), glyphs, 1);
  const at = await show(await finish());
  // The test canvas makes letters half as wide as the font does, and the file follows the canvas.
  assert.deepEqual([at(3, 8), at(5, 8), at(5, 3), at(8, 8)], [CLEAR, BLUE, CLEAR, CLEAR], 'the part another glyph is made of came along');
});

test('the document says who wrote it, where links lead and what a password allows', async t => {
  const info = async ({send, cls, str, number, data}) => {
    const values = await send(cls('NSMutableDictionary'), 'dictionary');
    const set = async (key, value) => send(values, 'setObject:forKey:', value, await str(`kCGPDFContext${key}`));
    await set('Title', await str('Tïtle ☃')); await set('Author', await str('Me'));
    await set('OwnerPassword', await str('owner')); await set('UserPassword', await str('user'));
    await set('EncryptionKeyLength', await number(128)); await set('AllowsPrinting', await number(0));
    await set('CropBox', await data(new Uint8Array(Float32Array.of(1, 2, 10, 11).buffer)));
    return values;
  };
  const {call, F, context, finish, show, slot, read, cText, str, text, send, cls, floats, heap} = await writing(t, {info});
  await call('CGContextBeginPage', context, 0);
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextFillRect', context, F(0, 0, 9, 9));
  await call('CGPDFContextSetURLForRect', context, await send(cls('NSURL'), 'URLWithString:', await str('http://example.com/a')), F(1, 2, 3, 4));
  await call('CGPDFContextAddDestinationAtPoint', context, await str('top'), F(0, 20));
  await call('CGPDFContextSetDestinationForRect', context, await str('top'), F(5, 5, 5, 5));
  await call('CGContextEndPage', context);
  const document = await finish(), out = slot();
  assert.deepEqual([await call('CGPDFDocumentIsEncrypted', document), await call('CGPDFDocumentIsUnlocked', document), await call('CGPDFDocumentGetNumberOfPages', document)], [1, 0, 0]);
  assert.equal(await call('CGPDFDocumentUnlockWithPassword', document, cText('wrong')), 0);
  assert.equal(await call('CGPDFDocumentUnlockWithPassword', document, cText('user')), 1);
  assert.deepEqual([await call('CGPDFDocumentAllowsPrinting', document), await call('CGPDFDocumentAllowsCopying', document)], [0, 1]);
  assert.equal((await show(document))(3, 3), RED);
  const string = async (dictionary, key) => { assert.ok(await call('CGPDFDictionaryGetString', dictionary, cText(key), out), key); return text(await call('CGPDFStringCopyTextString', read(out))); };
  const about = await call('CGPDFDocumentGetInfo', document);
  assert.deepEqual([await string(about, 'Title'), await string(about, 'Author')], ['Tïtle ☃', 'Me']);
  const page = await call('CGPDFDocumentGetPage', document, 1), box = heap.zero(16);
  await call('CGPDFPageGetBoxRect', box, page, 1);
  assert.deepEqual(floats(box, 4), [1, 2, 10, 11]);
  await call('CGPDFDictionaryGetArray', await call('CGPDFPageGetDictionary', page), cText('Annots'), out);
  const links = read(out);
  assert.equal(await call('CGPDFArrayGetCount', links), 2);
  await call('CGPDFArrayGetDictionary', links, 0, out);
  await call('CGPDFDictionaryGetDictionary', read(out), cText('A'), out);
  assert.equal(await string(read(out), 'URI'), 'http://example.com/a');
});

test('UIKit draws pages from the top left into data and files', async t => {
  const files = new Map(), x = await pdfFixture(t, {files}), {call, F, send, cls, str, slot, floats, heap} = x;
  const data = await send(cls('NSMutableData'), 'data');
  await call('UIGraphicsBeginPDFContextToData', data, F(0, 0, 0, 0), 0);
  const box = heap.zero(16);
  await call('UIGraphicsGetPDFContextBounds', box);
  assert.deepEqual(floats(box, 4), [0, 0, 612, 792], 'an empty rectangle means a letter page');
  await call('UIGraphicsBeginPDFPageWithInfo', F(0, 0, 20, 30), 0);
  await call('UIGraphicsGetPDFContextBounds', box);
  assert.deepEqual(floats(box, 4), [0, 0, 20, 30]);
  const context = await call('UIGraphicsGetCurrentContext');
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextFillRect', context, F(0, 0, 5, 5));
  const path = await send(cls('UIBezierPath'), 'bezierPathWithRect:', F(10, 0, 5, 5)[0], ...F(0, 5, 5));
  await send(path, 'fill');
  await call('UIGraphicsSetPDFContextURLForRect', await send(cls('NSURL'), 'URLWithString:', await str('http://example.com/')), F(0, 0, 5, 5));
  await call('UIGraphicsBeginPDFPage');
  await call('UIGraphicsEndPDFContext');
  assert.equal(await call('UIGraphicsGetCurrentContext'), 0);
  const document = await x.open(await x.dataBytes(data)), page = await call('CGPDFDocumentGetPage', document, 1);
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', document), 2);
  const {context: bitmap, at} = await x.bitmap(20, 30);
  await call('CGContextDrawPDFPage', bitmap, page);
  assert.deepEqual([at(2, 27), at(12, 27), at(7, 27), at(2, 2)], [RED, RED, CLEAR, CLEAR]);
  const out = slot();
  await call('CGPDFDictionaryGetArray', await call('CGPDFPageGetDictionary', page), x.cText('Annots'), out);
  await call('CGPDFArrayGetDictionary', x.read(out), 0, out);
  await call('CGPDFDictionaryGetArray', x.read(out), x.cText('Rect'), out);
  const rect = x.read(out), corners = [];
  for (let i = 0; i < 4; i++) { await call('CGPDFArrayGetNumber', rect, i, out); corners.push(floats(out, 1)[0]); }
  assert.deepEqual(corners, [0, 25, 5, 30], 'links are stored in the space of the page');
  await call('UIGraphicsEndPDFContext');
  await call('UIGraphicsBeginPDFPage');
});
