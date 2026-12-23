import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import {flate, latin, pageFile, pdf, stream} from './build.mjs';
import {pdfFixture} from './pdf-fixture.mjs';

const RED = '255,0,0,255', CLEAR = '0,0,0,0';
const Type = {Null: 1, Boolean: 2, Integer: 3, Real: 4, Name: 5, String: 6, Array: 7, Dictionary: 8, Stream: 9};

test('a document opens from a provider and from a URL and owns its pages', async t => {
  const file = pageFile('1 0 0 rg 0 0 10 10 re f', {box: [0, 0, 20, 40], page: '/Rotate 90 /CropBox [0 0 20 30]'});
  const x = await pdfFixture(t, {files: new Map([['/a.pdf', file]])}), {call, F} = x;
  const document = await x.open(file), major = x.slot(), minor = x.slot();
  await call('CGPDFDocumentGetVersion', document, major, minor);
  assert.deepEqual([x.read(major), x.read(minor)], [1, 4]);
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', document), 1);
  assert.equal(await call('CFGetTypeID', document), await call('CGPDFDocumentGetTypeID'));
  const page = await call('CGPDFDocumentGetPage', document, 1);
  assert.equal(await call('CGPDFDocumentGetPage', document, 1), page);
  assert.deepEqual([await call('CGPDFDocumentGetPage', document, 0), await call('CGPDFDocumentGetPage', document, 2)], [0, 0]);
  assert.equal(await call('CFGetTypeID', page), await call('CGPDFPageGetTypeID'));
  assert.deepEqual([await call('CGPDFPageGetPageNumber', page), await call('CGPDFPageGetRotationAngle', page), await call('CGPDFPageGetDocument', page)], [1, 90, document]);
  const out = x.heap.zero(32);
  await call('CGPDFPageGetBoxRect', out, page, 1);
  assert.deepEqual(x.floats(out, 4), [0, 0, 20, 30]);
  await call('CGPDFPageGetDrawingTransform', out, page, 1, F(0, 0, 30, 20), 0, 1);
  assert.deepEqual(x.floats(out, 6), [0, -1, 1, 0, 0, 20]);
  await call('CGPDFPageRetain', page);
  await call('CGPDFDocumentRelease', document);
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', document), 1, 'a retained page keeps its document');
  await call('CGPDFPageRelease', page);
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', document), 0);
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await x.str('/a.pdf'), 0);
  assert.equal(await call('CGPDFDocumentGetNumberOfPages', await call('CGPDFDocumentCreateWithURL', url)), 1);
  const missing = await x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await x.str('/b.pdf'), 0);
  assert.deepEqual([await call('CGPDFDocumentCreateWithURL', missing), await call('CGPDFDocumentCreateWithURL', 0), await x.open(latin('nothing'))], [0, 0, 0]);
});

test('drawing a page paints it and leaves the state of the context alone', async t => {
  const x = await pdfFixture(t), {call, F} = x;
  const page = await call('CGPDFDocumentGetPage', await x.open(pageFile('0 1 0 rg 0 0 10 10 re f 3 0 0 3 0 0 cm')), 1);
  const {context, at} = await x.bitmap();
  await call('CGContextSetRGBFillColor', context, F(1, 0, 0, 1));
  await call('CGContextTranslateCTM', context, F(5, 5));
  await call('CGContextDrawPDFPage', context, page);
  await call('CGContextFillRect', context, F(-5, -5, 3, 3));
  assert.deepEqual([at(6, 6), at(14, 14), at(16, 6), at(1, 1), at(4, 4)], ['0,255,0,255', '0,255,0,255', CLEAR, RED, CLEAR]);
  await call('CGContextDrawPDFPage', context, 0);
});

test('objects are read by type', async t => {
  const x = await pdfFixture(t), {call} = x, out = x.slot();
  const document = await x.open(pdf([
    '<< /Pages 2 0 R /Yes true /Whole 7 /Half 2.5 /Name /Some#20Name /Text (caf\\351) /List [1 null 3 0 R /N] /Nothing null /Data 4 0 R >>',
    '<< /Kids [] >>', '(\xfe\xff\x26\x03)', flate('stream data'),
  ], "/Info << /CreationDate (D:20140203040506+01'30') /Title (T) >> /ID [<0102> <03>]"));
  const catalog = await call('CGPDFDocumentGetCatalog', document);
  const get = async (type, key) => await call(`CGPDFDictionaryGet${type}`, catalog, x.cText(key), out) ? x.read(out) : undefined;
  x.write(out, 0);
  assert.equal(await get('Boolean', 'Yes') & 0xff, 1);
  assert.equal(await get('Integer', 'Whole'), 7);
  assert.equal(await get('Integer', 'Half'), undefined, 'a real number is no integer');
  assert.ok(await get('Number', 'Whole')); assert.deepEqual(x.floats(out, 1), [7]);
  assert.equal(readString(x.cpu, await get('Name', 'Name')), 'Some Name');
  assert.equal(await get('Integer', 'Missing'), undefined);
  assert.equal(await call('CGPDFDictionaryGetCount', catalog), 8, 'an entry with null is no entry');
  const string = await get('String', 'Text');
  assert.equal(await call('CGPDFStringGetLength', string), 4);
  assert.deepEqual([...x.cpu.read(await call('CGPDFStringGetBytePtr', string), 5)], [99, 97, 102, 0xe9, 0]);
  assert.equal(await x.text(await call('CGPDFStringCopyTextString', string)), 'café');
  const list = await get('Array', 'List');
  assert.deepEqual([await call('CGPDFArrayGetCount', list), await call('CGPDFArrayGetNull', list, 1), await call('CGPDFArrayGetNull', list, 0), await call('CGPDFArrayGetInteger', list, 9, out)], [4, 1, 0, 0]);
  await call('CGPDFArrayGetString', list, 2, out);
  assert.equal(await x.text(await call('CGPDFStringCopyTextString', x.read(out))), '\u2603');
  await call('CGPDFArrayGetObject', list, 3, out);
  const object = x.read(out);
  assert.equal(await call('CGPDFObjectGetType', object), Type.Name);
  assert.deepEqual([await call('CGPDFObjectGetValue', object, Type.String, out), await call('CGPDFObjectGetValue', object, Type.Name, out)], [0, 1]);
  assert.equal(readString(x.cpu, x.read(out)), 'N');
  const data = await get('Stream', 'Data'), format = x.slot();
  x.write(format, 9);
  assert.equal(String.fromCharCode(...await x.dataBytes(await call('CGPDFStreamCopyData', data, format))), 'stream data');
  assert.equal(x.read(format), 0);
  assert.equal(await call('CGPDFDictionaryGetName', await call('CGPDFStreamGetDictionary', data), x.cText('Filter'), out), 1);
  const seen = [];
  x.on(0x5000, (key, value, info) => void seen.push([readString(x.cpu, key), value, info]));
  await call('CGPDFDictionaryApplyFunction', catalog, 0x5000, 42);
  assert.deepEqual(seen.map(([key]) => key), ['Pages', 'Yes', 'Whole', 'Half', 'Name', 'Text', 'List', 'Data']);
  assert.ok(seen.every(([, value, info]) => value && info === 42));
  assert.equal(seen[5][1], string, 'the same object has the same pointer');
  await call('CGPDFArrayGetObject', list, 1, out);
  assert.equal(await call('CGPDFObjectGetType', x.read(out)), Type.Null);
  const info = await call('CGPDFDocumentGetInfo', document);
  await call('CGPDFDictionaryGetString', info, x.cText('CreationDate'), out);
  const date = await call('CGPDFStringCopyDate', x.read(out)), interval = x.objc.funcs._CFDateGetAbsoluteTime;
  assert.ok(date && interval);
  assert.equal(await call('CGPDFStringCopyDate', string), 0);
  assert.equal(await call('CGPDFArrayGetCount', await call('CGPDFDocumentGetID', document)), 2);
});

test('a scanner calls back for its operators and hands out the operands from the end', async t => {
  const x = await pdfFixture(t), {call} = x, out = x.slot(), seen = [];
  const document = await x.open(pageFile('/F1 12 Tf (Hi) Tj [(a) 5 (b)] TJ 1 0 0 rg /X Do', {
    resources: '/XObject << /X 5 0 R >> /Font << /F1 << /Kind /Page >> >>', extra: [stream('(In) Tj', '/Resources << /Font << /F2 << >> >> >>')],
  }));
  const content = await call('CGPDFContentStreamCreateWithPage', await call('CGPDFDocumentGetPage', document, 1));
  const table = await call('CGPDFOperatorTableCreate');
  const take = async (scanner, type) => await call(`CGPDFScannerPop${type}`, scanner, out) ? x.read(out) : undefined;
  const callback = async (name, address, run) => call('CGPDFOperatorTableSetCallback', table, x.cText(name), x.on(address, run));
  await callback('Tf', 0x5000, async (scanner, info) => {
    assert.equal(await take(scanner, 'Name'), undefined, 'the last operand is a number');
    assert.ok(await take(scanner, 'Number')); const size = x.floats(out, 1)[0];
    seen.push([readString(x.cpu, await take(scanner, 'Name')), size, info, await take(scanner, 'Object')]);
  });
  const string = pointer => call('CGPDFStringCopyTextString', pointer).then(x.text);
  await callback('Tj', 0x5010, async scanner => void seen.push(await string(await take(scanner, 'String'))));
  await callback('TJ', 0x5020, async scanner => void seen.push(await call('CGPDFArrayGetCount', await take(scanner, 'Array'))));
  await callback('Do', 0x5030, async scanner => {
    const name = await take(scanner, 'Name'), object = await call('CGPDFContentStreamGetResource', await call('CGPDFScannerGetContentStream', scanner), x.cText('XObject'), name);
    assert.ok(await call('CGPDFObjectGetValue', object, Type.Stream, out));
    const form = x.read(out);
    await call('CGPDFDictionaryGetDictionary', await call('CGPDFStreamGetDictionary', form), x.cText('Resources'), out);
    const inner = await call('CGPDFContentStreamCreateWithStream', form, x.read(out), content);
    assert.ok(await call('CGPDFContentStreamGetResource', inner, x.cText('Font'), x.cText('F2')));
    assert.ok(await call('CGPDFContentStreamGetResource', inner, x.cText('Font'), x.cText('F1')), 'the resources of the page are found too');
    const nested = await call('CGPDFScannerCreate', inner, table, 0);
    await call('CGPDFScannerScan', nested);
    await call('CGPDFScannerRelease', nested);
    await call('CGPDFContentStreamRelease', inner);
  });
  const scanner = await call('CGPDFScannerCreate', content, table, 7);
  assert.equal(await call('CFArrayGetCount', await call('CGPDFContentStreamGetStreams', content)), 1);
  assert.equal(await call('CGPDFScannerScan', scanner), 1);
  assert.deepEqual(seen, [['F1', 12, 7, undefined], 'Hi', 3, 'In']);
  seen.length = 0;
  await callback('Tf', 0x5000, () => call('CGPDFScannerStop', scanner));
  await call('CGPDFScannerScan', scanner);
  assert.deepEqual(seen, [], 'nothing is read after stopping');
  await call('CGPDFScannerRelease', scanner);
  await call('CGPDFOperatorTableRelease', table);
  await call('CGPDFContentStreamRelease', content);
  assert.equal(await call('CGPDFScannerCreate', content, table, 0), 0);
});

/** A page with a red square, closed with 128-bit AES for the passwords "user" and "own". */
const LOCKED = `
JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGNhNmY0ZWZlNGU0MmQ3ZGVhOGY4MTA0YTJkOGQ1ZmU5NjgwYjY5YWI1ZjI1MWU5NzMxNmU2ZTkzMGEwMjBhZWM+Ci9UaXRsZSA8ZTE1MzQxMzc2
ZDFmYWJkNDdlYzZmYjc2MzJlM2JhMzhhMTU3ZDAzMzI2ZTQ0OWMxYTRkMmYwNzFmNzc2MjczNj4KPj4KZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9Db3VudCAxCi9LaWRzIFsgNCAwIFIgXQo+Pgpl
bmRvYmoKMyAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjQgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PAo+PgovTWVkaWFCb3ggWyAwLjAgMC4wIDIwIDIw
IF0KL1BhcmVudCAyIDAgUgovQ29udGVudHMgNSAwIFIKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL0xlbmd0aCA0OAo+PgpzdHJlYW0Krz4RpptviWpV900npuoheoGRqupl6d9JtK8w8hE61/s8mCKAGpEwzOk1cjao
kXOlCmVuZHN0cmVhbQplbmRvYmoKNiAwIG9iago8PAovViA0Ci9SIDQKL0xlbmd0aCAxMjgKL1AgNAovRmlsdGVyIC9TdGFuZGFyZAovTyA8MzgzN2M1OWIwODhjNTVhOGY2M2U2ZmYyMjJlYjgxZDljOGJiMzg2
ZTMxOWMzMTM2NmQ2Y2FmNGMzZjRjNjc5MD4KL1UgPDA1MzQ3OTAzM2Q1NDkwYjRhZDQxMzg4OWI4ZDU2NGE3MjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Ci9DRiA8PAovU3RkQ0YgPDwKL0F1dGhF
dmVudCAvRG9jT3BlbgovQ0ZNIC9BRVNWMgovTGVuZ3RoIDE2Cj4+Cj4+Ci9TdG1GIC9TdGRDRgovU3RyRiAvU3RkQ0YKPj4KZW5kb2JqCnhyZWYKMCA3CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAw
MDAwMCBuIAowMDAwMDAwMTg3IDAwMDAwIG4gCjAwMDAwMDAyNDYgMDAwMDAgbiAKMDAwMDAwMDI5NSAwMDAwMCBuIAowMDAwMDAwNDAzIDAwMDAwIG4gCjAwMDAwMDA1MDEgMDAwMDAgbiAKdHJhaWxlcgo8PAov
U2l6ZSA3Ci9Sb290IDMgMCBSCi9JbmZvIDEgMCBSCi9JRCBbIDw2NTM3MzczNTM2MzU2MTYxMzA2MTM5NjQzOTYyNjUzNTM3NjI2NjY1MzM2MTY1MzUzNTM3MzkzNTM3NjY2NDM5PiA8NjUzNzM3MzUzNjM1NjE2
MTMwNjEzOTY0Mzk2MjY1MzUzNzYyNjY2NTMzNjE2NTM1MzUzNzM5MzUzNzY2NjQzOT4gXQovRW5jcnlwdCA2IDAgUgo+PgpzdGFydHhyZWYKNzk5CiUlRU9GCg==`;
test('a file closed with AES opens with either password', async t => {
  const x = await pdfFixture(t), {call} = x, file = Uint8Array.from(Buffer.from(LOCKED, 'base64'));
  for (const password of ['user', 'own']) {
    const document = await x.open(file), out = x.slot();
    assert.deepEqual([await call('CGPDFDocumentIsUnlocked', document), await call('CGPDFDocumentGetPage', document, 1), await call('CGPDFDocumentGetCatalog', document)], [0, 0, 0]);
    assert.equal(await call('CGPDFDocumentUnlockWithPassword', document, x.cText(password)), 1);
    assert.deepEqual([await call('CGPDFDocumentAllowsPrinting', document), await call('CGPDFDocumentAllowsCopying', document)], [1, 0]);
    await call('CGPDFDictionaryGetString', await call('CGPDFDocumentGetInfo', document), x.cText('Title'), out);
    assert.equal(await x.text(await call('CGPDFStringCopyTextString', x.read(out))), 'Secret');
    const {context, at} = await x.bitmap();
    await call('CGContextDrawPDFPage', context, await call('CGPDFDocumentGetPage', document, 1));
    assert.equal(at(2, 2), RED);
  }
});
