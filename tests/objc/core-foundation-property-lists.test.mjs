import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
};

const XML = 100, BINARY = 200, OPEN_STEP = 1;
async function setup(t, options) {
  const x = await fixture(t, undefined, undefined, options);
  const values = guestValues(x);
  const dictionary = async entries => {
    const result = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, value] of entries) await x.send(result, 'setObject:forKey:', value, await values.str(key));
    return result;
  };
  const sample = async () => dictionary([
    ['name', await values.str('Retrove <&> "quoted"')],
    ['count', await values.number(42)],
    ['items', await values.array([await values.number(1), await values.str('two')])],
    ['empty', await values.array([])],
  ]);
  const dataBytes = async data => values.bytes(x.read(data + 4), x.read(data + 8));
  const bytesOf = async data => Buffer.from(await dataBytes(data));
  const kind = async (object, name) => x.send(object, 'isKindOfClass:', x.cls(name));
  const equal = (left, right) => x.send(left, 'isEqual:', right);
  return {...x, ...values, dictionary, sample, bytesOf, kind, equal};
}

test('CFPropertyListCreateData writes XML and CreateWithData reads it back', async t => {
  const x = await setup(t), list = await x.sample(), error = x.heap.zero(4);
  const data = await x.f('_CFPropertyListCreateData', 0, list, XML, 0, error);
  assert.ok(data);
  assert.equal(x.read(error), 0);
  const text = (await x.bytesOf(data)).toString('utf8');
  assert.match(text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!DOCTYPE plist/);
  assert.match(text, /<key>count<\/key>\n\t<integer>42<\/integer>/);
  assert.match(text, /<string>Retrove &lt;&amp;&gt; "quoted"<\/string>/);
  assert.match(text, /<array\/>/);
  assert.ok(text.indexOf('<key>count</key>') < text.indexOf('<key>name</key>'));
  const format = x.heap.zero(4);
  const copy = await x.f('_CFPropertyListCreateWithData', 0, data, 0, format, error);
  assert.ok(copy);
  assert.equal(x.read(format), XML);
  assert.equal(await x.equal(copy, list), 1);
});

test('CFPropertyListCreateData writes binary property lists that read back equal', async t => {
  const x = await setup(t), list = await x.sample(), format = x.heap.zero(4);
  const data = await x.f('_CFPropertyListCreateData', 0, list, BINARY, 0, 0);
  assert.equal((await x.bytesOf(data)).subarray(0, 8).toString('latin1'), 'bplist00');
  const copy = await x.f('_CFPropertyListCreateWithData', 0, data, 0, format, 0);
  assert.equal(x.read(format), BINARY);
  assert.equal(await x.equal(copy, list), 1);
});

test('CFPropertyListCreateWithData reports invalid data as a Cocoa read error', async t => {
  const x = await setup(t), error = x.heap.zero(4), format = x.heap.zero(4);
  const junk = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('not a plist'), 11);
  assert.equal(await x.f('_CFPropertyListCreateWithData', 0, junk, 0, format, error), 0);
  const failure = x.read(error);
  assert.ok(failure);
  assert.equal(await x.f('_CFErrorGetCode', failure), 3840);
  assert.equal(await x.text(await x.f('_CFErrorGetDomain', failure)), 'NSCocoaErrorDomain');
});

test('CFPropertyListIsValid and CreateData refuse content a property list cannot hold', async t => {
  const x = await setup(t), list = await x.sample(), error = x.heap.zero(4);
  assert.equal(await x.f('_CFPropertyListIsValid', list, XML), 1);
  assert.equal(await x.f('_CFPropertyListIsValid', list, BINARY), 1);
  assert.equal(await x.f('_CFPropertyListIsValid', list, OPEN_STEP), 0);
  const holder = await x.dictionary([['null', await x.send(x.cls('NSNull'), 'null')]]);
  assert.equal(await x.f('_CFPropertyListIsValid', holder, XML), 0);
  assert.equal(await x.f('_CFPropertyListCreateData', 0, holder, XML, 0, error), 0);
  assert.equal(await x.f('_CFErrorGetCode', x.read(error)), 3852);
  assert.equal(await x.f('_CFPropertyListCreateXMLData', 0, holder), 0);
});

test('CFPropertyListCreateXMLData and CreateFromXMLData honour the mutability option', async t => {
  const x = await setup(t), list = await x.sample(), message = x.heap.zero(4);
  const data = await x.f('_CFPropertyListCreateXMLData', 0, list);
  assert.match((await x.bytesOf(data)).toString('utf8'), /<plist version="1\.0">/);
  const immutable = await x.f('_CFPropertyListCreateFromXMLData', 0, data, 0, message);
  assert.equal(await x.kind(immutable, 'NSMutableDictionary'), 0);
  const mutable = await x.f('_CFPropertyListCreateFromXMLData', 0, data, 1, message);
  assert.equal(await x.kind(mutable, 'NSMutableDictionary'), 1);
  assert.equal(await x.equal(mutable, list), 1);
  const junk = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('nope'), 4);
  assert.equal(await x.f('_CFPropertyListCreateFromXMLData', 0, junk, 0, message), 0);
  assert.ok(x.read(message));
});

test('CFPropertyListCreateDeepCopy copies containers and leaves with the requested mutability', async t => {
  const x = await setup(t), list = await x.sample();
  const copy = await x.f('_CFPropertyListCreateDeepCopy', 0, list, 2);
  assert.notEqual(copy, list);
  assert.equal(await x.equal(copy, list), 1);
  const items = await x.send(copy, 'objectForKey:', await x.str('items'));
  assert.equal(await x.kind(items, 'NSMutableArray'), 1);
  const name = await x.send(copy, 'objectForKey:', await x.str('name'));
  assert.equal(await x.kind(name, 'NSMutableString'), 1);
  assert.equal(await x.f('_CFPropertyListCreateDeepCopy', 0, list, 9), 0);
});

test('CFPropertyListWrite and CreateWithStream use NSOutputStream and NSInputStream', async t => {
  const x = await setup(t, withFiles), list = await x.sample(), error = x.heap.zero(4);
  const path = await x.str('/Documents/list.plist');
  const output = await x.send(x.cls('NSOutputStream'), 'outputStreamToFileAtPath:append:', path, 0);
  await x.send(output, 'open');
  const written = await x.f('_CFPropertyListWrite', list, output, BINARY, 0, error);
  assert.ok(written > 8);
  await x.send(output, 'close');
  const input = await x.send(x.cls('NSInputStream'), 'inputStreamWithFileAtPath:', path);
  await x.send(input, 'open');
  const format = x.heap.zero(4);
  const copy = await x.f('_CFPropertyListCreateWithStream', 0, input, 0, 0, format, error);
  assert.equal(x.read(format), BINARY);
  assert.equal(await x.equal(copy, list), 1);
  const closed = await x.send(x.cls('NSOutputStream'), 'outputStreamToFileAtPath:append:', path, 0);
  assert.equal(await x.f('_CFPropertyListWrite', list, closed, XML, 0, error), 0);
  assert.equal(await x.f('_CFErrorGetCode', x.read(error)), 3851);
});
