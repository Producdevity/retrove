import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {constant, withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';
import {floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const PATH = '/Documents/note.rtf', OPTIONS = 'options:documentAttributes:error:';
const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
};
const setup = async t => {
  const x = await fixture(t, undefined, undefined, withFiles), values = guestValues(x), {send, cls, heap, cpu, read} = x;
  const data = async source => {
    const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source, at = heap.zero(bytes.length + 1);
    cpu.write(at, bytes);
    return send(cls('NSData'), 'dataWithBytes:length:', at, bytes.length);
  };
  const options = async (type, encoding) => {
    const made = await send(cls('NSMutableDictionary'), 'dictionary');
    if (type) await send(made, 'setObject:forKey:', await values.str(type), await values.str('DocumentType'));
    if (encoding) await send(made, 'setObject:forKey:', await values.number(encoding), await values.str('CharacterEncoding'));
    return made;
  };
  const attributes = heap.zero(4), error = heap.zero(4);
  const open = async (source, type, encoding, className = 'NSAttributedString') =>
    send(await send(cls(className), 'alloc'), `initWithData:${OPTIONS}`, await data(source), await options(type, encoding), attributes, error);
  const string = async each => values.text(await send(each, 'string'));
  const at = async (each, index, name) => send(each, 'attribute:atIndex:effectiveRange:', await values.str(name), index, 0);
  const contents = async pointer => new TextDecoder().decode(cpu.read(await send(pointer, 'bytes'), await send(pointer, 'length')));
  const attribute = async name => send(read(attributes), 'objectForKey:', await values.str(name));
  return {...x, ...values, data, options, open, string, at, contents, attributes, attribute, error};
};

test('HTML becomes an attributed string without the app naming a constant', async t => {
  const {open, string, at, send, text, attribute} = await setup(t);
  const made = await open('<p style="font: 18px Georgia">Hi <b>caf\u00e9</b> <a href="http://a.example/">go</a></p>', 'NSHTML', 4);
  assert.equal(await string(made), 'Hi caf\u00e9 go\n');
  const font = async index => { const found = await at(made, index, 'NSFont'); return [await text(await send(found, 'fontName')), floatFromBits(await send(found, 'pointSize'))]; };
  assert.deepEqual(await font(0), ['Georgia', 18]);
  assert.deepEqual(await font(4), ['Georgia-Bold', 18]);
  assert.equal(await text(await send(await at(made, 8, 'NSLink'), 'absoluteString')), 'http://a.example/');
  assert.equal(await send(await at(made, 8, 'NSUnderline'), 'intValue'), 1);
  assert.equal(await at(made, 0, 'NSUnderline'), 0);
  assert.equal(floatFromBits(await send(await at(made, 0, 'NSParagraphStyle'), 'paragraphSpacing')), 12);
  assert.equal(await text(await attribute('DocumentType')), 'NSHTML');
  assert.equal(await send(await attribute('CharacterEncoding'), 'intValue'), 4);
});

test('HTML that names no encoding is Windows Latin, and a mark in the bytes wins', async t => {
  const {open, string} = await setup(t);
  assert.equal(await string(await open('\u00e9', 'NSHTML')), '\u00c3\u00a9');
  assert.equal(await string(await open('<meta charset="utf-8">\u00e9', 'NSHTML')), '\u00e9');
  assert.equal(await string(await open(Uint8Array.of(0xff, 0xfe, 0xe9, 0, 0x41, 0), 'NSHTML', 4)), '\u00e9A');
});

test('the constants have the values documents use', async t => {
  const x = await setup(t);
  await withFramework(x, 'TextDocuments');
  const value = symbol => constant(x, symbol);
  assert.deepEqual([await value('_NSHTMLTextDocumentType'), await value('_NSRTFTextDocumentType'), await value('_NSPlainTextDocumentType')], ['NSHTML', 'NSRTF', 'NSPlainText']);
  assert.equal(await value('_NSDocumentTypeDocumentAttribute'), await value('_NSDocumentTypeDocumentOption'));
});

test('a file is read by its contents, and its text and formats survive a round trip', async t => {
  const rtf = '{\\rtf1\\ansi{\\fonttbl\\f0 Courier;}{\\colortbl;\\red0\\green0\\blue255;}\\f0\\fs40\\cf1 Blue\\par\\b x}';
  const {send, cls, str, string, at, options, contents, open, text, error, attributes, data, read} = await setup(t);
  assert.equal(await send(await data(rtf), 'writeToFile:atomically:', await str(PATH), 1), 1);
  const url = await send(cls('NSURL'), 'fileURLWithPath:isDirectory:', await str(PATH), 0);
  const made = await send(await send(cls('NSAttributedString'), 'alloc'), `initWithFileURL:${OPTIONS}`, url, 0, attributes, error);
  assert.equal(await string(made), 'Blue\nx');
  assert.equal(floatFromBits(await send(await at(made, 0, 'NSFont'), 'pointSize')), 20);
  for (const type of ['NSRTF', 'NSHTML']) {
    const written = await contents(await send(made, 'dataFromRange:documentAttributes:error:', 0, 4, await options(type), error));
    const again = await open(written, type);
    assert.equal((await string(again)).trimEnd(), 'Blue');
    assert.equal(await text(await send(await at(again, 0, 'NSFont'), 'fontName')), 'Courier');
    const color = await at(again, 0, 'NSColor');
    assert.deepEqual([4, 8, 12, 16].map(offset => floatFromBits(read(color + offset))), [0, 0, 1, 1]);
  }
  const plain = await send(made, 'dataFromRange:documentAttributes:error:', 0, 6, await options('NSPlainText'), error);
  assert.equal(await contents(plain), 'Blue\nx');
  const wrapper = await send(made, 'fileWrapperFromRange:documentAttributes:error:', 0, 4, await options('NSPlainText'), error);
  assert.equal(await contents(await send(wrapper, 'regularFileContents')), 'Blue');
});

test('a mutable string takes the contents of a document', async t => {
  const {send, cls, str, data, options, string, attributes, error} = await setup(t);
  const made = await send(await send(cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await str('old'));
  assert.equal(await send(made, `readFromData:${OPTIONS}`, await data('new <i>text</i>'), await options('NSHTML'), attributes, error), 1);
  assert.equal(await string(made), 'new text');
});

test('what cannot be read or written is reported', async t => {
  const {send, cls, str, open, options, read, write, error, attributes} = await setup(t);
  const code = async () => send(read(error), 'code');
  assert.equal(await open('no rtf', 'NSRTF'), 0);
  assert.equal(await code(), 259);
  assert.equal(await open('x', 'NSRTFD'), 0);
  assert.equal(await code(), 65806);
  write(error, 0);
  const url = await send(cls('NSURL'), 'fileURLWithPath:isDirectory:', await str('/none.txt'), 0);
  assert.equal(await send(await send(cls('NSAttributedString'), 'alloc'), `initWithFileURL:${OPTIONS}`, url, 0, attributes, error), 0);
  assert.notEqual(read(error), 0);
  const euro = await send(await send(cls('NSAttributedString'), 'alloc'), 'initWithString:', await str('\u20ac'));
  assert.equal(await send(euro, 'dataFromRange:documentAttributes:error:', 0, 1, await options('NSPlainText', 1), error), 0);
  assert.equal(await code(), 517);
  assert.equal(await send(euro, 'dataFromRange:documentAttributes:error:', 0, 1, 0, error), 0);
  assert.equal(await code(), 66062);
});
