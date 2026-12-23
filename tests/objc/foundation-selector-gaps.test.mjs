import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {doubleBits} from '../../src/runtime/ios/abi/scalars.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  const files = fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage());
  return {sys: {funcs: {...files, ___error: () => errno}, protection: files.protection}};
};
const words = value => {const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)];};
const setup = async t => {
  const x = await fixture(t, undefined, undefined, withFiles), v = guestValues(x);
  return {x, v, url: async path => x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str(path))};
};

test('date formatters report and store behavior, calendar-date generation and Gregorian start', async t => {
  const {x, v} = await setup(t), cls = x.cls('NSDateFormatter');
  assert.equal(await x.send(cls, 'defaultFormatterBehavior'), 1040);
  const formatter = await x.send(cls, 'new');
  assert.equal(await x.send(formatter, 'formatterBehavior'), 1040);
  await x.send(formatter, 'setFormatterBehavior:', 0);
  assert.equal(await x.send(formatter, 'formatterBehavior'), 0);
  await x.send(cls, 'setDefaultFormatterBehavior:', 1000);
  assert.equal(await x.send(await x.send(cls, 'new'), 'formatterBehavior'), 1000);
  await x.send(formatter, 'setGeneratesCalendarDates:', 1);
  assert.equal(await x.send(formatter, 'generatesCalendarDates'), 1);
  const start = await x.send(x.cls('NSDate'), 'dateWithTimeIntervalSince1970:', ...words(86400));
  await x.send(formatter, 'setGregorianStartDate:', start);
  assert.equal(await x.send(await x.send(formatter, 'gregorianStartDate'), 'timeIntervalSince1970'), doubleBits(86400));
  await v.str('');
});

test('+localizedStringFromDate:dateStyle:timeStyle: uses the style patterns', async t => {
  const {x, v} = await setup(t), cls = x.cls('NSDateFormatter');
  const date = await x.send(x.cls('NSDate'), 'dateWithTimeIntervalSince1970:', ...words(1_000_000_000));
  const text = await v.text(await x.send(cls, 'localizedStringFromDate:dateStyle:timeStyle:', date, 2, 0));
  const formatter = await x.send(cls, 'new');
  await x.send(formatter, 'setDateStyle:', 2);
  assert.equal(text, await v.text(await x.send(formatter, 'stringFromDate:', date)));
  assert.match(text, /2001/);
  assert.equal(await x.send(cls, 'localizedStringFromDate:dateStyle:timeStyle:', 0, 2, 0), 0);
});

test('strings read C strings by range, format from va_lists and parse property lists', async t => {
  const {x, v} = await setup(t);
  const text = await v.str('hello world'), buffer = x.heap.zero(16), remaining = x.heap.zero(8);
  assert.equal(await x.send(text, 'getCString:maxLength:range:remainingRange:', buffer, 6, 6, 5, remaining), 1);
  assert.equal(new TextDecoder().decode(x.cpu.read(buffer, 6)), 'world\0');
  x.cpu.write(buffer, new Uint8Array(16));
  assert.equal(await x.send(text, 'getCString:maxLength:range:remainingRange:', buffer, 4, 0, 5, remaining), 1);
  assert.equal(new TextDecoder().decode(x.cpu.read(buffer, 3)), 'hel');
  assert.deepEqual([x.read(remaining), x.read(remaining + 4)], [3, 2]);
  assert.equal(await x.send(await v.str('café中'), 'getCString:maxLength:range:remainingRange:', buffer, 16, 0, 5, 0), 1);

  const args = x.heap.zero(8);
  x.write(args, 42); x.write(args + 4, await v.str('x'));
  const formatted = await x.send(await x.send(x.cls('NSString'), 'alloc'), 'initWithFormat:locale:arguments:', await v.str('%d-%@'), 0, args);
  assert.equal(await v.text(formatted), '42-x');

  const old = await x.send(await v.str('{ a = (b, "c d"); n = 3; }'), 'propertyList');
  assert.deepEqual(await v.texts(await x.send(old, 'objectForKey:', await v.str('a'))), ['b', 'c d']);
  assert.equal(await v.text(await x.send(old, 'objectForKey:', await v.str('n'))), '3');
  const xml = await x.send(await v.str('<?xml version="1.0"?><plist><dict><key>k</key><integer>7</integer></dict></plist>'), 'propertyList');
  assert.equal(await x.send(await x.send(xml, 'objectForKey:', await v.str('k')), 'intValue'), 7);
  await assert.rejects(async () => x.send(await v.str('{ a = '), 'propertyList'), /NSParseErrorException/);
  const strings = await x.send(await v.str('/* c */ "k1" = "v\\n1"; k2 = v2;'), 'propertyListFromStringsFileFormat');
  assert.equal(await v.text(await x.send(strings, 'objectForKey:', await v.str('k1'))), 'v\n1');
  assert.equal(await v.text(await x.send(strings, 'objectForKey:', await v.str('k2'))), 'v2');
});

test('strings write to file URLs only', async t => {
  const {x, v, url} = await setup(t);
  const file = await url('/Documents/out.txt');
  assert.equal(await x.send(await v.str('saved'), 'writeToURL:atomically:', file, 1), 1);
  const back = await x.send(x.cls('NSString'), 'stringWithContentsOfURL:encoding:error:', file, 4, 0);
  assert.equal(await v.text(back), 'saved');
  const remote = await x.send(await x.send(x.cls('NSURL'), 'alloc'), 'initWithString:', await v.str('https://example.com/a'));
  assert.equal(await x.send(await v.str('saved'), 'writeToURL:atomically:', remote, 1), 0);
});

test('URLs from file system representations, temporary values, references and bookmarks', async t => {
  const {x, v, url} = await setup(t), URL = x.cls('NSURL');
  const base = await x.send(URL, 'fileURLWithPath:isDirectory:', await v.str('/Documents'), 1);
  const rel = await x.send(URL, 'fileURLWithFileSystemRepresentation:isDirectory:relativeToURL:', x.heap.string('sub/a b'), 1, base);
  assert.equal(await v.text(await x.send(rel, 'path')), '/Documents/sub/a b');
  const abs = await x.send(await x.send(URL, 'alloc'), 'initFileURLWithFileSystemRepresentation:isDirectory:relativeToURL:', x.heap.string('/tmp/z'), 0, base);
  assert.equal(await v.text(await x.send(abs, 'path')), '/tmp/z');

  const file = await url('/Documents/mark.txt');
  await x.send(await v.str('m'), 'writeToURL:atomically:', file, 1);
  const out = x.heap.zero(4), error = x.heap.zero(4), key = await v.str('NSURLCustomKey');
  assert.equal(await x.send(file, 'getResourceValue:forKey:error:', out, key, error), 1);
  assert.equal(x.read(out), 0);
  const marker = await v.str('marker');
  await x.send(file, 'setTemporaryResourceValue:forKey:', marker, key);
  assert.equal(await x.send(file, 'getResourceValue:forKey:error:', out, key, error), 1);
  assert.equal(x.read(out), marker);

  assert.equal(await v.text(await x.send(await x.send(file, 'fileReferenceURL'), 'path')), '/Documents/mark.txt');
  const remote = await x.send(await x.send(URL, 'alloc'), 'initWithString:', await v.str('https://example.com/'));
  assert.equal(await x.send(remote, 'fileReferenceURL'), 0);

  const data = await x.send(file, 'bookmarkDataWithOptions:includingResourceValuesForKeys:relativeToURL:error:', 0, 0, 0, error);
  assert.notEqual(data, 0);
  const stale = x.heap.zero(4);
  x.write(stale, 0x01010101);
  const resolved = await x.send(URL, 'URLByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:', data, 0, 0, stale, error);
  assert.equal(await v.text(await x.send(resolved, 'path')), '/Documents/mark.txt');
  assert.equal(x.cpu.read(stale, 4)[0], 0);
  const target = await url('/Documents/mark.bookmark');
  assert.equal(await x.send(URL, 'writeBookmarkData:toURL:options:error:', data, target, 0, error), 1);
  const loaded = await x.send(URL, 'bookmarkDataWithContentsOfURL:error:', target, error);
  const again = await x.send(await x.send(URL, 'alloc'), 'initByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:', loaded, 0, 0, stale, error);
  assert.equal(await v.text(await x.send(again, 'path')), '/Documents/mark.txt');
  assert.equal(await x.send(URL, 'URLByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:', await x.send(x.cls('NSData'), 'data'), 0, 0, stale, error), 0);
  assert.equal(await x.send(await x.send(x.read(error), 'domain'), 'isEqualToString:', await v.str('NSCocoaErrorDomain')), 1);
  assert.equal(await x.send(await url('/Documents/missing'), 'bookmarkDataWithOptions:includingResourceValuesForKeys:relativeToURL:error:', 0, 0, 0, error), 0);
});

test('file attribute dictionaries expose owner, system numbers and absent flags', async t => {
  const {x, v} = await setup(t);
  const manager = await x.send(x.cls('NSFileManager'), 'defaultManager'), error = x.heap.zero(4);
  await x.send(await v.str('data'), 'writeToFile:atomically:', await v.str('/Documents/attr.txt'), 1);
  const attrs = await x.send(manager, 'attributesOfItemAtPath:error:', await v.str('/Documents/attr.txt'), error);
  assert.equal(await v.text(await x.send(attrs, 'fileOwnerAccountName')), 'mobile');
  assert.equal(await v.text(await x.send(attrs, 'fileGroupOwnerAccountName')), 'mobile');
  assert.equal(await x.send(attrs, 'fileOwnerAccountID'), 501);
  assert.equal(await x.send(attrs, 'fileGroupOwnerAccountID'), 501);
  assert.notEqual(await x.send(attrs, 'fileSystemFileNumber'), 0);
  await x.send(attrs, 'fileSystemNumber');
  for (const selector of ['fileExtensionHidden', 'fileIsAppendOnly', 'fileIsImmutable', 'fileHFSCreatorCode', 'fileHFSTypeCode'])
    assert.equal(await x.send(attrs, selector), 0);
  const custom = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await x.send(x.cls('NSNumber'), 'numberWithBool:', 1), await v.str('NSFileImmutable'));
  assert.equal(await x.send(custom, 'fileIsImmutable'), 1);
});

test('shared key sets retain their keys and seed mutable dictionaries', async t => {
  const {x, v} = await setup(t);
  const keys = await v.array([await v.str('a'), await v.str('b')]);
  const set = await x.send(x.cls('NSDictionary'), 'sharedKeySetForKeys:', keys);
  assert.notEqual(set, 0);
  const dictionary = await x.send(x.cls('NSMutableDictionary'), 'dictionaryWithSharedKeySet:', set);
  assert.equal(await x.send(dictionary, 'count'), 0);
  await x.send(dictionary, 'setObject:forKey:', await v.str('1'), await v.str('a'));
  assert.equal(await x.send(dictionary, 'count'), 1);
});

test('mutable character set constructors return mutable sets', async t => {
  const {x, v} = await setup(t), cls = x.cls('NSMutableCharacterSet');
  const sets = [
    await x.send(cls, 'alphanumericCharacterSet'),
    await x.send(cls, 'letterCharacterSet'),
    await x.send(cls, 'whitespaceCharacterSet'),
    await x.send(cls, 'decimalDigitCharacterSet'),
    await x.send(cls, 'characterSetWithCharactersInString:', await v.str('ab')),
    await x.send(cls, 'characterSetWithRange:', 0x30, 3),
  ];
  for (const set of sets) {
    assert.equal(await x.send(set, 'isKindOfClass:', cls), 1);
    await x.send(set, 'addCharactersInString:', await v.str('§'));
    assert.equal(await x.send(set, 'characterIsMember:', 0xa7), 1);
  }
  assert.equal(await x.send(sets[3], 'characterIsMember:', 0x35), 1);
  assert.equal(await x.send(sets[5], 'characterIsMember:', 0x33), 0);
});
