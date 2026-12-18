import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {decimalFromWords, DECIMAL_WORDS} from '../../src/runtime/ios/foundation/decimal/struct.ts';
import {decimalText} from '../../src/runtime/ios/foundation/decimal/value.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, errno, () => {}, memoryStorage()), ___error: () => errno}}};
};
const setup = async (t, options) => {
  const x = await fixture(t, undefined, undefined, options), v = guestValues(x);
  const view = (address, size) => new DataView(x.cpu.read(address, size).slice().buffer);
  const scanner = async text => x.send(x.cls('NSScanner'), 'scannerWithString:', await v.str(text));
  const decimalAt = address => decimalText(decimalFromWords(Array.from({length: DECIMAL_WORDS}, (_, index) => x.read(address + index * 4))));
  return {x, v, view, scanner, decimalAt};
};

test('64-bit integer scans saturate, honour signs and leave the location alone on failure', async t => {
  const {x, view, scanner} = await setup(t), out = x.heap.zero(8);
  const run = async (text, selector) => {
    x.cpu.write(out, new Uint8Array(8));
    const target = await scanner(text), result = await x.send(target, selector, out);
    return {result, location: await x.send(target, 'scanLocation'), bits: view(out, 8)};
  };
  let r = await run('  -99999999999999999999x', 'scanLongLong:');
  assert.deepEqual([r.result, r.location, r.bits.getBigInt64(0, true)], [1, 23, -(2n ** 63n)]);
  r = await run('- 5', 'scanLongLong:');
  assert.deepEqual([r.result, r.location, r.bits.getBigInt64(0, true)], [1, 3, -5n]);
  r = await run('18446744073709551616', 'scanUnsignedLongLong:');
  assert.deepEqual([r.result, r.bits.getBigUint64(0, true)], [1, 2n ** 64n - 1n]);
  r = await run('+7', 'scanUnsignedLongLong:');
  assert.deepEqual([r.result, r.location, r.bits.getBigUint64(0, true)], [1, 2, 7n]);
  r = await run('-5', 'scanUnsignedLongLong:');
  assert.deepEqual([r.result, r.location], [0, 0]);
  r = await run('0x1Fz', 'scanHexLongLong:');
  assert.deepEqual([r.result, r.location, r.bits.getBigUint64(0, true)], [1, 4, 0x1fn]);
  r = await run('abc', 'scanHexLongLong:');
  assert.deepEqual([r.result, r.bits.getBigUint64(0, true)], [1, 0xabcn]);
  r = await run('+7', 'scanHexLongLong:');
  assert.deepEqual([r.result, r.location], [0, 0]);
  r = await run('99999999999999999999', 'scanHexLongLong:');
  assert.equal(r.bits.getBigUint64(0, true), 2n ** 64n - 1n);
  assert.equal(await x.send(await scanner('12'), 'scanLongLong:', 0), 1);
});

test('hexadecimal floating point scans follow C99 literals', async t => {
  const {x, view, scanner} = await setup(t), out = x.heap.zero(8);
  const cases = [['0x1p3', 8, 5], ['0x1.8p1', 3, 7], ['-0x1.8p-1', -0.75, 9], ['0X10', 16, 4], ['0xAp', 10, 3], ['0x1.fffp+4x', 31.99609375, 10]];
  for (const [text, value, location] of cases) {
    const double = await scanner(text), single = await scanner(text);
    assert.equal(await x.send(double, 'scanHexDouble:', out), 1);
    assert.equal(view(out, 8).getFloat64(0, true), value);
    assert.equal(await x.send(double, 'scanLocation'), location);
    assert.equal(await x.send(single, 'scanHexFloat:', out), 1);
    assert.equal(view(out, 4).getFloat32(0, true), Math.fround(value));
  }
  for (const text of ['1p3', 'ff', '0x.8', 'inf', 'nan']) {
    const target = await scanner(text);
    assert.equal(await x.send(target, 'scanHexDouble:', out), 0);
    assert.equal(await x.send(target, 'scanLocation'), 0);
  }
});

test('decimal scans keep as many digits as an NSDecimal holds', async t => {
  const {x, scanner, decimalAt} = await setup(t), out = x.heap.zero(20);
  const cases = [['  42x', '42', 4], ['-.5', '-0.5', 3], ['1.5e3', '1500', 5], ['99999999999999999999', '99999999999999999999', 20], ['12345678901234567890123456789012345678901234567890', '12345678901234567890123456789012345678900000000000', 50]];
  for (const [text, value, location] of cases) {
    const target = await scanner(text);
    assert.equal(await x.send(target, 'scanDecimal:', out), 1, text);
    assert.equal(decimalAt(out), value);
    assert.equal(await x.send(target, 'scanLocation'), location);
  }
  const none = await scanner('abc');
  assert.equal(await x.send(none, 'scanDecimal:', out), 0);
});

test('a scanner locale supplies the decimal separator and is returned as set', async t => {
  const {x, v, view, scanner} = await setup(t), out = x.heap.zero(8);
  const plain = await scanner('1,5');
  assert.equal(await x.send(plain, 'locale'), 0);
  const french = await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await v.str('fr_FR'));
  await x.send(plain, 'setLocale:', french);
  assert.equal(await x.send(plain, 'locale'), french);
  assert.equal(await x.send(plain, 'scanDouble:', out), 1);
  assert.equal(view(out, 8).getFloat64(0, true), 1.5);
  assert.equal(await x.send(plain, 'scanLocation'), 3);
  const dotted = await scanner('1.5');
  await x.send(dotted, 'setLocale:', french);
  assert.equal(await x.send(dotted, 'scanDouble:', out), 1);
  assert.equal(view(out, 8).getFloat64(0, true), 1);
  assert.equal(await x.send(dotted, 'scanLocation'), 1);
  await x.send(dotted, 'setLocale:', 0);
  assert.equal(await x.send(dotted, 'locale'), 0);
  const localized = await x.send(x.cls('NSScanner'), 'localizedScannerWithString:', await v.str('2.25'));
  assert.equal(await x.send(localized, 'scanDouble:', out), 1);
  assert.equal(view(out, 8).getFloat64(0, true), 2.25);
  assert.ok(await x.send(localized, 'locale'));
});

test('output streams collect into memory and into a fixed buffer', async t => {
  const {x, v} = await setup(t), data = x.heap.string('abcde');
  const memory = await x.send(x.cls('NSOutputStream'), 'outputStreamToMemory');
  const key = await v.str('NSStreamDataWrittenToMemoryStreamKey');
  assert.equal(await x.send(await x.send(memory, 'propertyForKey:', key), 'length'), 0);
  assert.equal(await x.send(memory, 'write:maxLength:', data, 5), -1);
  await x.send(memory, 'open');
  assert.equal(await x.send(memory, 'write:maxLength:', data, 3), 3);
  const first = await x.send(memory, 'propertyForKey:', key);
  assert.equal(await x.send(memory, 'write:maxLength:', data, 5), 5);
  const second = await x.send(memory, 'propertyForKey:', key);
  assert.deepEqual([await x.send(first, 'length'), await x.send(second, 'length')], [3, 8]);
  assert.equal(Buffer.from(x.cpu.read(await x.send(second, 'bytes'), 8)).toString(), 'abcabcde');
  assert.equal(await x.send(memory, 'propertyForKey:', await v.str('other')), 0);
  assert.equal(await x.send(memory, 'write:maxLength:', data, 0), 0);
  assert.equal(await x.send(memory, 'streamStatus'), 5);
  assert.equal(await x.send(memory, 'write:maxLength:', data, 1), -1);
  const viaInit = await x.send(await x.send(x.cls('NSOutputStream'), 'alloc'), 'initToMemory');
  await x.send(viaInit, 'open');
  assert.equal(await x.send(viaInit, 'write:maxLength:', data, 2), 2);

  const target = x.heap.zero(4), buffered = await x.send(x.cls('NSOutputStream'), 'outputStreamToBuffer:capacity:', target, 4);
  await x.send(buffered, 'open');
  assert.equal(await x.send(buffered, 'hasSpaceAvailable'), 1);
  assert.equal(await x.send(buffered, 'write:maxLength:', data, 3), 3);
  assert.equal(await x.send(buffered, 'write:maxLength:', data, 1), 1);
  assert.equal(await x.send(buffered, 'hasSpaceAvailable'), 0);
  assert.equal(Buffer.from(x.cpu.read(target, 4)).toString(), 'abca');
  assert.equal(await x.send(buffered, 'write:maxLength:', data, 1), -1);
  assert.equal(await x.send(buffered, 'streamStatus'), 7);
  const error = await x.send(buffered, 'streamError');
  assert.deepEqual([await v.text(await x.send(error, 'domain')), await x.send(error, 'code')], ['NSPOSIXErrorDomain', 12]);
  const overflow = x.heap.zero(2), tight = await x.send(await x.send(x.cls('NSOutputStream'), 'alloc'), 'initToBuffer:capacity:', overflow, 2);
  await x.send(tight, 'open');
  assert.equal(await x.send(tight, 'write:maxLength:', data, 3), -1);
  assert.equal(Buffer.from(x.cpu.read(overflow, 2)).toString('hex'), '0000');
});

test('file URL streams read and write files, other URLs give nil, and getBuffer is unavailable', async t => {
  const {x, v} = await setup(t, withFiles), path = await v.str('/Documents/url-stream.bin');
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', path), data = x.heap.string('hello!');
  const output = await x.send(x.cls('NSOutputStream'), 'outputStreamWithURL:append:', url, 0);
  await x.send(output, 'open');
  assert.equal(await x.send(output, 'write:maxLength:', data, 5), 5);
  await x.send(output, 'close');
  const more = await x.send(await x.send(x.cls('NSOutputStream'), 'alloc'), 'initWithURL:append:', url, 1);
  await x.send(more, 'open');
  await x.send(more, 'write:maxLength:', data + 5, 1);
  await x.send(more, 'close');
  const input = await x.send(x.cls('NSInputStream'), 'inputStreamWithURL:', url), buffer = x.heap.zero(16);
  await x.send(input, 'open');
  const pointer = x.heap.zero(4), length = x.heap.zero(4);
  x.write(length, 99);
  assert.equal(await x.send(input, 'getBuffer:length:', pointer, length), 0);
  assert.equal(x.read(length), 0);
  assert.equal(await x.send(input, 'read:maxLength:', buffer, 16), 6);
  assert.equal(Buffer.from(x.cpu.read(buffer, 6)).toString(), 'hello!');
  const again = await x.send(await x.send(x.cls('NSInputStream'), 'alloc'), 'initWithURL:', url);
  await x.send(again, 'open');
  assert.equal(await x.send(again, 'read:maxLength:', buffer, 2), 2);
  const missing = await x.send(x.cls('NSInputStream'), 'inputStreamWithURL:', await x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str('/Documents/none')));
  await x.send(missing, 'open');
  assert.equal(await x.send(missing, 'streamStatus'), 7);
  const web = await x.send(x.cls('NSURL'), 'URLWithString:', await v.str('http://example.com/a'));
  assert.equal(await x.send(x.cls('NSInputStream'), 'inputStreamWithURL:', web), 0);
  assert.equal(await x.send(await x.send(x.cls('NSInputStream'), 'alloc'), 'initWithURL:', web), 0);
  assert.equal(await x.send(x.cls('NSInputStream'), 'inputStreamWithURL:', 0), 0);
  assert.equal(await x.send(x.cls('NSOutputStream'), 'outputStreamWithURL:append:', web, 0), 0);
  assert.equal(await x.send(await x.send(x.cls('NSOutputStream'), 'alloc'), 'initWithURL:append:', web, 1), 0);
});

const words = value => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, true);
  return [view.getUint32(0, true), view.getUint32(4, true)];
};
const double = bits => { const view = new DataView(new ArrayBuffer(8)); view.setBigUint64(0, bits, true); return view.getFloat64(0, true); };

test('threads record priority and stack size, and are not multithreaded until one runs', async t => {
  const thrown = [], {x, v} = await setup(t, () => ({cxx: {objcType: () => 0, throwObjC: async exception => { thrown.push(exception); return 0; }}}));
  const thread = await x.send(await x.send(x.cls('NSThread'), 'alloc'), 'init');
  assert.equal(await x.send(thread, 'isFinished'), 0);
  assert.equal(double(await x.send(thread, 'threadPriority')), 0.5);
  assert.equal(await x.send(thread, 'stackSize'), 524288);
  for (const [requested, stored] of [[0.25, 0.25], [2, 1], [-1, 0]]) {
    await x.send(thread, 'setThreadPriority:', ...words(requested));
    assert.equal(double(await x.send(thread, 'threadPriority')), stored);
  }
  await x.send(thread, 'setStackSize:', 1 << 20);
  assert.equal(await x.send(thread, 'stackSize'), 1 << 20);
  await x.send(thread, 'setStackSize:', 5001);
  assert.match(await v.text(await x.send(thrown.at(-1), 'reason')), /^Can't set stack size to a value lower than 16384 \(requested 5001\)$/);
  await x.send(thread, 'setStackSize:', 20000);
  assert.match(await v.text(await x.send(thrown.at(-1), 'reason')), /^Can't set stack size to 20000 \(it must be a multiple of the system page size and greater than 16384\)$/);
  assert.equal(await x.send(thread, 'stackSize'), 1 << 20);
  assert.equal(await x.send(x.cls('NSThread'), 'isMultiThreaded'), 0);

  const current = await x.send(x.cls('NSThread'), 'currentThread');
  assert.equal(double(await x.send(x.cls('NSThread'), 'threadPriority')), 0.5);
  assert.equal(await x.send(x.cls('NSThread'), 'setThreadPriority:', ...words(0.75)), 1);
  assert.equal(double(await x.send(current, 'threadPriority')), 0.75);
  assert.equal(double(await x.send(x.cls('NSThread'), 'threadPriority')), 0.75);
});
