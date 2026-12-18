import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const Reading = {containers: 1, leaves: 2, fragments: 4};
const double = bits => new DataView(new BigUint64Array([bits]).buffer).getFloat64(0, true);
async function setup(t) {
  const x = await fixture(t), v = guestValues(x);
  const data = bytes => {
    const at = x.heap.alloc(bytes.length || 1);
    x.cpu.write(at, Uint8Array.from(bytes));
    return x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length);
  };
  const utf8 = value => data(new TextEncoder().encode(value));
  const error = x.heap.zero(4);
  const parse = async (value, options = 0) => {
    x.write(error, 0);
    const source = typeof value === 'string' ? await utf8(value) : await data(value);
    return x.send(x.cls('NSJSONSerialization'), 'JSONObjectWithData:options:error:', source, options, error);
  };
  const isKind = (pointer, name) => x.send(pointer, 'isKindOfClass:', x.cls(name));
  const key = async (dictionary, name) => x.send(dictionary, 'objectForKey:', await v.str(name));
  const type = async number => readString(x.cpu, await x.send(number, 'objCType'));
  const failure = async () => ({
    code: await x.send(x.read(error), 'code'),
    domain: await v.text(await x.send(x.read(error), 'domain')),
    detail: await v.text(await x.send(await x.send(x.read(error), 'userInfo'), 'objectForKey:', await v.str('NSDebugDescription'))),
  });
  return {...x, ...v, parse, isKind, key, type, failure, error, data};
}

test('objects and arrays become immutable Foundation containers with typed leaves', async t => {
  const x = await setup(t);
  const root = await x.parse('{"name":"Ada","age":36,"pi":3.5,"ok":true,"no":false,"none":null,"list":[1,"two",[3]],"empty":{}}');
  assert.notEqual(root, 0);
  assert.equal(await x.isKind(root, 'NSDictionary'), 1);
  assert.equal(await x.isKind(root, 'NSMutableDictionary'), 0);
  assert.equal(await x.text(await x.key(root, 'name')), 'Ada');
  const age = await x.key(root, 'age');
  assert.equal(await x.send(age, 'intValue'), 36);
  assert.equal(await x.type(age), 'i');
  assert.equal(await x.type(await x.key(root, 'pi')), 'd');
  assert.equal(double(await x.send(await x.key(root, 'pi'), 'doubleValue')), 3.5);
  assert.equal(await x.send(await x.key(root, 'ok'), 'boolValue'), 1);
  assert.equal(await x.send(await x.key(root, 'no'), 'boolValue'), 0);
  assert.equal(await x.type(await x.key(root, 'ok')), 'c');
  assert.equal(await x.key(root, 'none'), await x.send(x.cls('NSNull'), 'null'));
  const list = await x.key(root, 'list');
  assert.equal(await x.send(list, 'count'), 3);
  assert.equal(await x.isKind(list, 'NSMutableArray'), 0);
  assert.equal(await x.send(await x.send(list, 'objectAtIndex:', 2), 'count'), 1);
  assert.equal(await x.send(await x.key(root, 'empty'), 'count'), 0);
});

test('integers keep their width and fractions or exponents make doubles', async t => {
  const x = await setup(t);
  const list = await x.parse('[0,-7,2147483648,9223372036854775807,18446744073709551615,1.0,1e2,-0,12345678901234567890123]');
  const types = [];
  for (let i = 0; i < 9; i++) types.push(await x.type(await x.send(list, 'objectAtIndex:', i)));
  assert.deepEqual(types, ['i', 'i', 'q', 'q', 'Q', 'd', 'd', 'd', 'd']);
  assert.equal(await x.send(await x.send(list, 'objectAtIndex:', 3), 'longLongValue'), 9223372036854775807n);
  assert.equal(await x.send(await x.send(list, 'objectAtIndex:', 4), 'unsignedLongLongValue'), 18446744073709551615n);
  assert.equal(double(await x.send(await x.send(list, 'objectAtIndex:', 6), 'doubleValue')), 100);
});

test('mutable options apply to containers and string leaves separately', async t => {
  const x = await setup(t);
  const text = '{"a":["x"]}';
  const containers = await x.parse(text, Reading.containers);
  assert.equal(await x.isKind(containers, 'NSMutableDictionary'), 1);
  const inner = await x.key(containers, 'a');
  assert.equal(await x.isKind(inner, 'NSMutableArray'), 1);
  assert.equal(await x.isKind(await x.send(inner, 'objectAtIndex:', 0), 'NSMutableString'), 0);
  const both = await x.parse(text, Reading.containers | Reading.leaves);
  assert.equal(await x.isKind(await x.send(await x.key(both, 'a'), 'objectAtIndex:', 0), 'NSMutableString'), 1);
  const leaves = await x.parse(text, Reading.leaves);
  assert.equal(await x.isKind(leaves, 'NSMutableDictionary'), 0);
  assert.equal(await x.isKind(await x.send(await x.key(leaves, 'a'), 'objectAtIndex:', 0), 'NSMutableString'), 1);
});

test('fragments need the allow fragments option', async t => {
  const x = await setup(t);
  for (const text of ['"hi"', '5', 'true', 'null']) {
    assert.equal(await x.parse(text), 0, text);
    const {code, domain, detail} = await x.failure();
    assert.deepEqual([code, domain], [3840, 'NSCocoaErrorDomain']);
    assert.match(detail, /allow fragments/);
  }
  assert.equal(await x.text(await x.parse('"hi"', Reading.fragments)), 'hi');
  assert.equal(await x.send(await x.parse(' 42 ', Reading.fragments), 'intValue'), 42);
  assert.equal(await x.parse('null', Reading.fragments), await x.send(x.cls('NSNull'), 'null'));
  assert.equal(await x.send(await x.parse('false', Reading.fragments), 'boolValue'), 0);
});

test('strings decode escapes, surrogate pairs and UTF-8', async t => {
  const x = await setup(t);
  const list = await x.parse(String.raw`["a\"b\\c\/d\b\f\n\r\t","é中","😀","é中😀","A"]`);
  assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 0)), 'a"b\\c/d\b\f\n\r\t');
  assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 1)), 'é中');
  assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 2)), '😀');
  assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 3)), 'é中😀');
  assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 4)), 'A');
});

test('duplicate keys keep the last value', async t => {
  const x = await setup(t);
  const root = await x.parse('{"k":1,"k":2}');
  assert.equal(await x.send(root, 'count'), 1);
  assert.equal(await x.send(await x.key(root, 'k'), 'intValue'), 2);
});

test('UTF-8, UTF-16 and UTF-32 data are recognised with or without a byte order mark', async t => {
  const x = await setup(t);
  const text = '["é😀"]';
  const utf16 = (littleEndian, mark) => {
    const units = [...(mark ? ['﻿'] : []), ...text].flatMap(char => [...char].length ? [char] : []).join('');
    const bytes = [];
    for (let i = 0; i < units.length; i++) {
      const unit = units.charCodeAt(i);
      bytes.push(...(littleEndian ? [unit & 0xff, unit >> 8] : [unit >> 8, unit & 0xff]));
    }
    return bytes;
  };
  const utf32 = (littleEndian, mark) => [...(mark ? '﻿' : ''), ...text].flatMap(char => {
    const point = char.codePointAt(0), bytes = [point >>> 24, (point >> 16) & 0xff, (point >> 8) & 0xff, point & 0xff];
    return littleEndian ? bytes.reverse() : bytes;
  });
  const encodings = {
    utf8: [...new TextEncoder().encode(text)],
    utf8Mark: [0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)],
    utf16le: utf16(true, false), utf16be: utf16(false, false),
    utf16leMark: utf16(true, true), utf16beMark: utf16(false, true),
    utf32le: utf32(true, false), utf32be: utf32(false, false),
    utf32leMark: utf32(true, true), utf32beMark: utf32(false, true),
  };
  for (const [name, bytes] of Object.entries(encodings)) {
    const list = await x.parse(bytes);
    assert.notEqual(list, 0, name);
    assert.equal(await x.text(await x.send(list, 'objectAtIndex:', 0)), 'é😀', name);
  }
});

test('malformed input returns nil with a Cocoa error 3840 and a description', async t => {
  const x = await setup(t);
  const cases = [
    ['', /No value/],
    ['   ', /No value/],
    ['{"a":1,}', /Badly formed object around character 7/],
    ['[1,2', /Badly formed array/],
    ['[1 2]', /Badly formed array around character 3/],
    ['{"a" 1}', /Badly formed object/],
    ['{a:1}', /Badly formed object/],
    ['["abc', /Unterminated string/],
    ['["a\nb"]', /Unescaped control character around character 3/],
    ['["\\x"]', /Invalid escape sequence/],
    ['["\\u12G4"]', /Invalid unicode escape sequence/],
    ['["\\ud800"]', /Invalid unicode escape sequence/],
    ['["\\udc00"]', /Invalid unicode escape sequence/],
    ['[01]', /Badly formed array/],
    ['[+1]', /Invalid value around character 1/],
    ['[1.]', /Badly formed array/],
    ['[NaN]', /Invalid value/],
    ['[1e999]', /Number out of range/],
    ['[] []', /Garbage after JSON value around character 3/],
    ["['a']", /Invalid value/],
    ['[tru]', /Invalid value/],
  ];
  for (const [text, detail] of cases) {
    assert.equal(await x.parse(text, Reading.fragments), 0, JSON.stringify(text));
    const failed = await x.failure();
    assert.equal(failed.code, 3840, text);
    assert.equal(failed.domain, 'NSCocoaErrorDomain', text);
    assert.match(failed.detail, detail, text);
    assert.match(await x.text(await x.send(x.read(x.error), 'localizedDescription')), /Cocoa error 3840/, text);
  }
  assert.equal(await x.parse([0xff, 0xfe, 0xfd, 0x7b]), 0);
  assert.equal((await x.failure()).code, 3840);
  assert.equal(await x.parse([0xc3, 0x28]), 0);
  const deep = '['.repeat(513) + ']'.repeat(513);
  assert.equal(await x.parse(deep), 0);
  assert.match((await x.failure()).detail, /Too many nested/);
  assert.notEqual(await x.parse('['.repeat(512) + ']'.repeat(512)), 0);
});

test('a null error pointer and a nil data argument are tolerated', async t => {
  const x = await setup(t);
  const source = await x.data([0x5b]);
  assert.equal(await x.send(x.cls('NSJSONSerialization'), 'JSONObjectWithData:options:error:', source, 0, 0), 0);
  assert.equal(await x.send(x.cls('NSJSONSerialization'), 'JSONObjectWithData:options:error:', 0, 0, x.error), 0);
  assert.equal((await x.failure()).code, 3840);
});

test('serialising what was parsed reproduces the document', async t => {
  const x = await setup(t);
  const source = '{"a":[1,2.5,"x",true,null,{"b":false}],"s":"é\\n"}';
  const parsed = await x.parse(source);
  assert.equal(await x.send(x.cls('NSJSONSerialization'), 'isValidJSONObject:', parsed), 1);
  const data = await x.send(x.cls('NSJSONSerialization'), 'dataWithJSONObject:options:error:', parsed, 0, x.error);
  assert.notEqual(data, 0);
  const length = await x.send(data, 'length');
  const bytes = x.cpu.read(await x.send(data, 'bytes'), length);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), JSON.parse(source));
  const again = await x.send(x.cls('NSJSONSerialization'), 'JSONObjectWithData:options:error:', data, 0, x.error);
  assert.equal(await x.send(parsed, 'isEqual:', again), 1);
});
