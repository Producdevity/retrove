import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { guestValues } from './guest-values.mjs';
import { ArchiveReference } from '../../src/runtime/ios/foundation/archives/graph.ts';
import { archiveOf, archives, described, uid } from './apple-archive.mjs';

const bytes = (...values) => Uint8Array.from(values);
const dataObject = (...values) => ({ $class: ['NSData', 'NSObject'], 'NS.data': values });
const NOT_FOUND = 0x7fffffff;
/** Made with another plist writer: "abcdefg" with {k: v} on the first 4 characters. */
const BINARY_ATTRIBUTED = 'YnBsaXN0MDDUAQIDBAUGMjVZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKsBwgREhgfJSksLTAxVSRudWxs1AkKCwwNDg8QViRjbGFzc18QD05TQXR0cmlidXRlSW5mb1xOU0F0dHJpYnV0ZXNYTlNTdHJpbmeACYAIgAOAAldhYmNkZWZn0gkTFBVaTlMub2JqZWN0c4AHohYXgASABtMJGRMaGx1XTlMua2V5c4AFoRyACqEegAvSICEiI1gkY2xhc3Nlc1okY2xhc3NuYW1loiMkXE5TRGljdGlvbmFyeVhOU09iamVjdNMJGRMmJyiABaCg0iAhKiuiKyRXTlNBcnJheUQEAAMB0iAhLi+iLyRfEBJOU0F0dHJpYnV0ZWRTdHJpbmdRa1F20TM0VHJvb3SAARIAAYagAAgAEQAbACQAKQAyAEQAUQBXAGAAZwB5AIYAjwCRAJMAlQCXAJ8ApACvALEAtAC2ALgAvwDHAMkAywDNAM8A0QDWAN8A6gDtAPoBAwEKAQwBDQEOARMBFgEeASMBKAErAUABQgFEAUcBTAFOAAAAAAAAAgEAAAAAAAAANgAAAAAAAAAAAAAAAAAAAVM=';
const MANTISSA = bytes(0x39, 0x30, ...new Array(14).fill(0));
const UUID = Array.from({ length: 16 }, (_, index) => index * 16 + index);

const characters = fields => archiveOf({ $class: uid(2), ...fields }, described('NSCharacterSet', 'NSObject'));
const range = (location, length, special = 4) => archiveOf(
  { $class: uid(4), 'NS.special': special, 'NS.rangeval.location': uid(2), 'NS.rangeval.length': uid(3) },
  location, length, described('NSValue', 'NSObject'));
const attributed = (fields, info = bytes(4, 0, 3, 1), text = 'abcdefg') => archiveOf(
  { $class: uid(7), NSString: uid(2), ...fields }, text,
  { $class: uid(6), 'NS.objects': [uid(4), uid(5)] },
  { $class: uid(8), 'NS.keys': [uid(10)], 'NS.objects': [uid(11)] },
  { $class: uid(8), 'NS.keys': [], 'NS.objects': [] },
  described('NSArray', 'NSObject'), described('NSAttributedString', 'NSObject'), described('NSDictionary', 'NSObject'),
  info, 'k', 'v');
const RUNS = { NSAttributes: uid(3), NSAttributeInfo: uid(9) };
const indexSet = (fields, data = bytes()) => archiveOf({ $class: uid(3), ...fields }, data, described('NSIndexSet', 'NSObject'));
const indexPath = (fields, data = bytes()) => archiveOf({ $class: uid(3), ...fields }, data, described('NSIndexPath', 'NSObject'));
const uuid = fields => archiveOf({ $class: uid(2), ...fields }, described('NSUUID', 'NSObject'));
const components = (fields, extra = 'x') => archiveOf({ $class: uid(2), ...fields }, described('NSDateComponents', 'NSObject'), extra);
const DECIMAL = {
  'NS.exponent': -3, 'NS.length': 1, 'NS.negative': true, 'NS.compact': true,
  'NS.mantissa': MANTISSA, 'NS.mantissa.bo': 1,
};
const DECIMAL_CLASSES = ['NSDecimalNumberPlaceholder', 'NSDecimalNumber', 'NSNumber', 'NSValue', 'NSObject'];
const decimal = fields => archiveOf({ $class: uid(2), ...fields }, described(...DECIMAL_CLASSES));
const without = (fields, name) => Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name));

async function session(t, options) {
  const x = await fixture(t, () => {}, new Map(), options), v = guestValues(x);
  const make = async (name, initializer, ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args);
  const members = async (set, text) => {
    const found = [];
    for (const character of text) if (await x.send(set, 'longCharacterIsMember:', character.codePointAt(0))) found.push(character);
    return found.join('');
  };
  const indexes = async set => {
    const found = [];
    for (let index = await x.send(set, 'firstIndex'); index !== NOT_FOUND; index = await x.send(set, 'indexGreaterThanIndex:', index)) found.push(index);
    return found;
  };
  const steps = async path => {
    const found = [];
    for (let at = 0; at < await x.send(path, 'length'); at++) found.push(await x.send(path, 'indexAtPosition:', at));
    return found;
  };
  /** The value of the attribute "k" and the end of its run, for each run. */
  const runs = async string => {
    const found = [], at = x.heap.zero(8), key = await v.str('k');
    for (let index = 0; index < await x.send(string, 'length'); index = x.read(at) + x.read(at + 4)) {
      const attributes = await x.send(string, 'attributesAtIndex:effectiveRange:', index, at);
      const value = await x.send(attributes, 'objectForKey:', key);
      found.push([value ? await v.text(value) : null, x.read(at) + x.read(at + 4)]);
    }
    return found;
  };
  return { x, v, make, members, indexes, steps, runs, ...archives(x) };
}
const rejects = async (s, archive, message) => assert.rejects(s.read(archive), message);

test('character sets are read from their characters, their identifier, a range or a bitmap', async t => {
  const s = await session(t);
  assert.equal(await s.members(await s.read(characters({ NSString: 'abc' })), 'xaybzc'), 'abc');
  assert.equal(await s.members(await s.read(characters({ NSBuiltinID: 4 })), 'a1 9'), '19');
  assert.equal(await s.members(await s.read(characters({ NSBuiltinID: 15 })), 'a \n'), '\n');
  assert.equal(await s.members(await s.read(characters({ NSRange: 98 * 2 ** 32 + 2 })), 'abcd'), 'bc');
  assert.equal(await s.members(await s.read(characters({ NSString: 'abc', NSIsInverted: true })), 'abcd'), 'd');
  const bitmap = new Uint8Array(8192); bitmap[12] = 2;
  assert.equal(await s.members(await s.read(characters({ NSBitmap: bitmap })), 'abc'), 'a');
  const mutable = await s.read(archiveOf({ $class: uid(2), NSString: 'ab' }, described('NSMutableCharacterSet', 'NSCharacterSet', 'NSObject')));
  await s.x.send(mutable, 'addCharactersInString:', await s.v.str('d'));
  assert.equal(await s.members(mutable, 'abcd'), 'abd');
});
test('character sets are written as their characters, their identifier or a bitmap', async t => {
  const s = await session(t), cls = s.x.cls('NSCharacterSet');
  const $class = ['NSCharacterSet', 'NSObject'];
  const abc = await s.x.send(cls, 'characterSetWithCharactersInString:', await s.v.str('abc'));
  assert.deepEqual((await s.written(abc)).$objects[1].NSString, 'abc');
  assert.deepEqual(await s.tree(abc), { $class, NSString: 'abc' });
  assert.deepEqual(await s.tree(await s.x.send(cls, 'decimalDigitCharacterSet')), { $class, NSBuiltinID: 4 });
  assert.deepEqual(await s.tree(await s.x.send(cls, 'newlineCharacterSet')), { $class, NSBuiltinID: 15 });
  const mutable = await s.x.send(s.x.cls('NSMutableCharacterSet'), 'characterSetWithRange:', 97, 1);
  const { NSBitmap, ...rest } = await s.tree(mutable);
  assert.deepEqual(rest, { $class: ['NSMutableCharacterSet', ...$class] });
  assert.equal(NSBitmap.length, 8192); assert.deepEqual(NSBitmap.flatMap((byte, at) => byte ? [[at, byte]] : []), [[12, 2]]);
});
test('damaged character sets are refused', async t => {
  const s = await session(t);
  await rejects(s, characters({}), /character set has no characters/);
  await rejects(s, characters({ NSBuiltinID: 99 }), /unknown identifier 99/);
  await rejects(s, characters({ NSString: 5 }), /character set has no characters/);
  await rejects(s, characters({ NSString: uid(40) }), Error);
  await rejects(s, characters({ NSRange: 2 ** 32 * 5 + 0x7fffffff }), /range .* is too long/);
});

test('a range is read and written with number objects', async t => {
  const s = await session(t);
  assert.deepEqual(await s.v.range(await s.read(range(3, 5)), 'rangeValue'), [3, 5]);
  const value = await s.x.send(s.x.cls('NSValue'), 'valueWithRange:', 3, 5);
  const { $objects } = await s.written(value);
  assert.ok($objects[1]['NS.rangeval.location'] instanceof ArchiveReference);
  assert.ok($objects[1]['NS.rangeval.length'] instanceof ArchiveReference);
  assert.deepEqual(await s.tree(value), {
    $class: ['NSValue', 'NSObject'], 'NS.special': 4, 'NS.rangeval.location': 3, 'NS.rangeval.length': 5,
  });
});
test('damaged ranges and unknown kinds of values are refused', async t => {
  const s = await session(t);
  await rejects(s, range('3', 5), /'NS\.rangeval\.location' is not an NSNumber/);
  await rejects(s, archiveOf({ $class: uid(2), 'NS.special': 4 }, described('NSValue', 'NSObject')), /no value for key 'NS\.rangeval\.location'/);
  await rejects(s, range(3, 5, 77), /unknown kind 77/);
  const structure = (type, data) => archiveOf({ $class: uid(4), 'NS.objCType': uid(2), 'NS.data': uid(3) }, type, data, described('NSValue', 'NSObject'));
  await rejects(s, structure('{a=i', bytes(1, 0, 0, 0)), /Invalid archived NSValue/);
  await rejects(s, structure('{a=ii}', bytes(1, 0, 0, 0)), /Invalid archived NSValue/);
  await rejects(s, structure('^v', bytes(1, 0, 0, 0)), /Invalid archived NSValue/);
});

test('attributed strings are read with one run and with several', async t => {
  const s = await session(t);
  const one = await s.read(attributed({ NSAttributes: uid(4) }));
  assert.equal(await s.v.text(await s.x.send(one, 'string')), 'abcdefg');
  assert.deepEqual(await s.runs(one), [['v', 7]]);
  for (const archive of [attributed(RUNS), Uint8Array.from(atob(BINARY_ATTRIBUTED), character => character.charCodeAt(0))]) {
    const several = await s.read(archive);
    assert.equal(await s.v.text(await s.x.send(several, 'string')), 'abcdefg');
    assert.deepEqual(await s.runs(several), [['v', 4], [null, 7]]);
  }
  const long = await s.read(attributed(RUNS, bytes(0xac, 2, 0, 1, 1), 'x'.repeat(301)));
  assert.deepEqual(await s.runs(long), [['v', 300], [null, 301]]);
  assert.equal(await s.x.send(await s.read(attributed({}, bytes(), '')), 'length'), 0);
});
test('attributed strings are written with one run and with several', async t => {
  const s = await session(t), $class = ['NSAttributedString', 'NSObject'];
  const attributes = await s.x.send(s.x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await s.v.str('v'), await s.v.str('k'));
  const dictionary = (keys, values) => ({ $class: ['NSDictionary', 'NSObject'], 'NS.keys': keys, 'NS.objects': values });
  const one = await s.make('NSAttributedString', 'initWithString:attributes:', await s.v.str('abcdefg'), attributes);
  assert.deepEqual(await s.tree(one), { $class, NSString: 'abcdefg', NSAttributes: dictionary(['k'], ['v']) });
  const mutable = await s.make('NSMutableAttributedString', 'initWithString:', await s.v.str('abcdefghi'));
  await s.x.send(mutable, 'setAttributes:range:', attributes, 0, 4);
  await s.x.send(mutable, 'setAttributes:range:', attributes, 7, 2);
  const tree = await s.tree(mutable);
  assert.deepEqual(tree.$class, ['NSMutableAttributedString', ...$class]);
  assert.deepEqual(tree.NSAttributes['NS.objects'].map(entry => entry['NS.objects']), [['v'], []]);
  assert.deepEqual(tree.NSAttributeInfo, dataObject(4, 0, 3, 1, 2, 0));
  const empty = await s.make('NSAttributedString', 'initWithString:', await s.v.str(''));
  assert.deepEqual(await s.tree(empty), { $class, NSString: '' });
});
test('damaged attributed strings are refused', async t => {
  const s = await session(t);
  await rejects(s, attributed(RUNS, bytes(4, 0, 0x83)), /cut short/);
  await rejects(s, attributed(RUNS, bytes(4, 0, 3, 2)), /no attributes 2/);
  await rejects(s, attributed(RUNS, bytes(4, 0, 2, 1)), /do not match the length/);
  await rejects(s, attributed(RUNS, bytes(4, 0, 3)), /do not match the length/);
  await rejects(s, attributed(RUNS, 'text'), /'NSAttributeInfo' is not an NSData/);
  await rejects(s, attributed({ NSAttributes: uid(3) }), /'NSAttributes' is not an NSDictionary/);
  await rejects(s, attributed({ NSAttributeInfo: uid(9) }), /no value for key 'NSAttributes'/);
  await rejects(s, attributed({}), /no value for key 'NSAttributes'/);
  await rejects(s, attributed(RUNS, undefined, 7), /'NSString' is not an NSString/);
});

test('index sets are read with no range, one range and several', async t => {
  const s = await session(t);
  assert.deepEqual(await s.indexes(await s.read(indexSet({ NSRangeCount: 0 }))), []);
  assert.deepEqual(await s.indexes(await s.read(indexSet({ NSRangeCount: 1, NSLocation: 5, NSLength: 3 }))), [5, 6, 7]);
  const several = await s.read(indexSet({ NSRangeCount: 2, NSRangeData: uid(2) }, bytes(2, 3, 0xac, 2, 2)));
  assert.deepEqual(await s.indexes(several), [2, 3, 4, 300, 301]);
});
test('index sets are written with no range, one range and several', async t => {
  const s = await session(t), $class = ['NSIndexSet', 'NSObject'];
  assert.deepEqual(await s.tree(await s.x.send(s.x.cls('NSIndexSet'), 'indexSet')), { $class, NSRangeCount: 0 });
  assert.deepEqual(await s.tree(await s.x.send(s.x.cls('NSIndexSet'), 'indexSetWithIndexesInRange:', 5, 3)), { $class, NSRangeCount: 1, NSLocation: 5, NSLength: 3 });
  const mutable = await s.x.send(s.x.cls('NSMutableIndexSet'), 'indexSetWithIndexesInRange:', 2, 3);
  await s.x.send(mutable, 'addIndexesInRange:', 300, 2);
  assert.deepEqual(await s.tree(mutable), { $class: ['NSMutableIndexSet', ...$class], NSRangeCount: 2, NSRangeData: dataObject(2, 3, 0xac, 2, 2) });
});
test('damaged index sets are refused', async t => {
  const s = await session(t);
  const several = (count, ...data) => indexSet({ NSRangeCount: count, NSRangeData: uid(2) }, bytes(...data));
  await rejects(s, indexSet({}), /no value for key 'NSRangeCount'/);
  await rejects(s, indexSet({ NSRangeCount: 1, NSLocation: 5 }), /no value for key 'NSLength'/);
  await rejects(s, indexSet({ NSRangeCount: 2 }), /no value for key 'NSRangeData'/);
  await rejects(s, indexSet({ NSRangeCount: -1 }), /negative/);
  await rejects(s, several(2, 2, 3, 0xac), /cut short/);
  await rejects(s, several(3, 2, 3, 0xac, 2, 2), /does not hold 6 integers/);
  await rejects(s, indexSet({ NSRangeCount: 1, NSLocation: 5, NSLength: 0x7fffffff }), /too long/);
  await rejects(s, indexSet({ NSRangeCount: 1, NSLocation: 0, NSLength: 0x7ffffff0 }), /more than 1048576 indexes/);
});

test('index paths are read and written with no index, one index and several', async t => {
  const s = await session(t), $class = ['NSIndexPath', 'NSObject'];
  assert.deepEqual(await s.steps(await s.read(indexPath({ NSIndexPathLength: 0 }))), []);
  assert.deepEqual(await s.steps(await s.read(indexPath({ NSIndexPathLength: 1, NSIndexPathValue: 7 }))), [7]);
  const path = await s.read(indexPath({ NSIndexPathLength: 3, NSIndexPathData: uid(2) }, bytes(1, 0xac, 2, 5)));
  assert.deepEqual(await s.steps(path), [1, 300, 5]);
  assert.deepEqual(await s.tree(path), { $class, NSIndexPathLength: 3, NSIndexPathData: dataObject(1, 0xac, 2, 5) });
  assert.deepEqual(await s.tree(await s.x.send(s.x.cls('NSIndexPath'), 'indexPathWithIndex:', 7)), { $class, NSIndexPathLength: 1, NSIndexPathValue: 7 });
});
test('damaged index paths are refused', async t => {
  const s = await session(t);
  await rejects(s, indexPath({}), /no value for key 'NSIndexPathLength'/);
  await rejects(s, indexPath({ NSIndexPathLength: 1 }), /no value for key 'NSIndexPathValue'/);
  await rejects(s, indexPath({ NSIndexPathLength: 3, NSIndexPathData: uid(2) }, bytes(1, 5)), /does not hold 3 integers/);
  await rejects(s, indexPath({ NSIndexPathLength: 2, NSIndexPathData: uid(2) }, bytes(1, 0x85)), /cut short/);
  await rejects(s, indexPath({ NSIndexPathLength: 2, NSIndexPathData: 5 }), Error);
});

test('identifiers keep their 16 bytes in the object', async t => {
  const s = await session(t);
  const identifier = await s.read(uuid({ 'NS.uuidbytes': Uint8Array.from(UUID) }));
  assert.equal(await s.v.text(await s.x.send(identifier, 'UUIDString')), '00112233-4455-6677-8899-AABBCCDDEEFF');
  assert.ok((await s.written(identifier)).$objects[1]['NS.uuidbytes'] instanceof Uint8Array);
  assert.deepEqual(await s.tree(identifier), { $class: ['NSUUID', 'NSObject'], 'NS.uuidbytes': UUID });
  await rejects(s, uuid({}), /'NS\.uuidbytes' is not 16 bytes/);
  await rejects(s, uuid({ 'NS.uuidbytes': bytes(1, 2, 3) }), /'NS\.uuidbytes' is not 16 bytes/);
  await rejects(s, uuid({ 'NS.uuidbytes': 'text' }), Error);
  await rejects(s, uuid({ 'NS.uuidbytes': uid(2) }), Error);
});

test('date components keep only the components that are set', async t => {
  const s = await session(t);
  const date = await s.read(components({ 'NS.year': 2024, 'NS.month': 2, 'NS.day': 29 }));
  for (const [getter, value] of [['year', 2024], ['month', 2], ['day', 29], ['hour', NOT_FOUND]]) assert.equal(await s.x.send(date, getter), value);
  const $class = ['NSDateComponents', 'NSObject'];
  assert.deepEqual(await s.tree(date), { $class, 'NS.year': 2024, 'NS.month': 2, 'NS.day': 29 });
  await s.x.send(date, 'setNanosecond:', 5); await s.x.send(date, 'setYearForWeekOfYear:', 2023);
  const tree = await s.tree(date);
  assert.equal(tree['NS.nanosec'], 5); assert.equal(tree['NS.yearForWOY'], 2023);
  assert.equal(await s.x.send(await s.read(components({ 'NS.day': -3 })), 'day') | 0, -3);
  const weeks = await s.make('NSDateComponents', 'init');
  await s.x.send(weeks, 'setWeek:', 4);
  await assert.rejects(s.tree(weeks), /NSInvalidArchiveOperationException.*week cannot be archived/);
  await rejects(s, components({ 'NS.year': 'x' }), Error);
  await rejects(s, components({ 'NS.timezone': uid(3) }), /'NS\.timezone' is not an NSTimeZone/);
});

test('decimal numbers are read from and written as the fields of an NSDecimal', async t => {
  const s = await session(t);
  const number = await s.read(decimal(DECIMAL));
  assert.equal(s.x.read(number), s.x.cls('NSDecimalNumber'));
  assert.equal(await s.v.text(await s.x.send(number, 'stringValue')), '-12.345');
  const swapped = await s.read(decimal({ ...DECIMAL, 'NS.mantissa': bytes(0x30, 0x39, ...new Array(14).fill(0)), 'NS.mantissa.bo': 2 }));
  assert.equal(await s.v.text(await s.x.send(swapped, 'stringValue')), '-12.345');
  const made = await s.x.send(s.x.cls('NSDecimalNumber'), 'decimalNumberWithString:', await s.v.str('-12.345'));
  assert.deepEqual(await s.tree(made), { $class: DECIMAL_CLASSES, ...DECIMAL, 'NS.mantissa': [...MANTISSA] });
  const { $objects } = await s.written(made);
  assert.equal($objects[$objects[1].$class.index].$classname, 'NSDecimalNumberPlaceholder');
  const nan = await s.x.send(s.x.cls('NSDecimalNumber'), 'notANumber');
  const copy = await s.read(decimal({ ...DECIMAL, 'NS.length': 0 }));
  assert.equal(await s.x.send(nan, 'isEqual:', copy), 1);
});
test('damaged decimal numbers are refused', async t => {
  const s = await session(t);
  for (const key of Object.keys(DECIMAL)) await rejects(s, decimal(without(DECIMAL, key)), new RegExp(key.replace('.', '\\.')));
  await rejects(s, decimal({ ...DECIMAL, 'NS.length': 9 }), /Invalid archived decimal/);
  await rejects(s, decimal({ ...DECIMAL, 'NS.exponent': 500 }), /Invalid archived decimal/);
  await rejects(s, decimal({ ...DECIMAL, 'NS.mantissa.bo': 7 }), /unknown byte order 7/);
  await rejects(s, decimal({ ...DECIMAL, 'NS.mantissa': bytes(1, 2) }), /not 16 bytes/);
});

test('an unknown class and a damaged object end in an error the app can handle', async t => {
  const s = await session(t);
  await rejects(s, archiveOf({ $class: uid(2) }, described('NSUnheardOf', 'NSObject')), /cannot decode object of class \(NSUnheardOf\)/);
  const error = s.x.heap.zero(4);
  const result = await s.x.send(s.x.cls('NSKeyedUnarchiver'), 'unarchiveTopLevelObjectWithData:error:', await s.data(indexSet({})), error);
  assert.equal(result, 0); assert.notEqual(s.x.read(error), 0);
});

test('a counted set with a damaged count is refused', async t => {
  const s = await session(t);
  const counted = times => archiveOf({ $class: uid(3), 'NS.count': 1, 'NS.object0': uid(2), 'NS.count0': times }, 'coin', described('NSCountedSet', 'NSMutableSet', 'NSSet', 'NSObject'));
  assert.equal(await s.x.send(await s.read(counted(3)), 'count'), 1);
  for (const times of [-1, 0x7fffffff]) await rejects(s, counted(times), /holds an object/);
});
