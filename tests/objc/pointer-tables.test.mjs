import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const CUSTOM_HASH = 0x5000, CUSTOM_EQUAL = 0x5004, CUSTOM_RELEASE = 0x5008;
async function setup(t) {
  const gates = new Map(), guestCalls = [];
  const hostGate = (_info, fn) => {
    const at = 0x41000000 + gates.size * 4;
    gates.set(at, fn);
    return at;
  };
  const custom = (pc, args) => {
    guestCalls.push([pc, ...args]);
    if (pc === CUSTOM_HASH) return args[1] % 7;
    if (pc === CUSTOM_EQUAL) return Number(args[1] % 100 === args[2] % 100);
    return 0;
  };
  const x = await fixture(t, (pc, args) => gates.has(pc) ? gates.get(pc)(i => args[i] ?? 0) : custom(pc, args), new Map(), {hostGate});
  const data = name => x.objc.resolveData(name);
  const struct = (name, count) => Array.from({length: count}, (_, i) => x.read(data(name) + i * 4));
  const str = v => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(v));
  const text = async p => readString(x.cpu, await x.send(p, 'UTF8String'));
  return {x, data, struct, str, text, guestCalls};
}
const mapOf = (x, keys, values) => x.f('_NSCreateMapTable', ...keys, ...values, 0);

test('object map tables retain keys and values, compare keys with isEqual: and replace values', async t => {
  const {x, struct, str, text} = await setup(t);
  const map = await mapOf(x, struct('_NSObjectMapKeyCallBacks', 6), struct('_NSObjectMapValueCallBacks', 3));
  const key = await str('alpha'), probe = await str('alpha'), one = await str('one'), two = await str('two');
  await x.f('_NSMapInsert', map, key, one);
  assert.equal(await x.send(key, 'retainCount') >= 2, true);
  assert.equal(await x.f('_NSMapGet', map, probe), one);
  await x.f('_NSMapInsert', map, probe, two);
  assert.equal(await x.f('_NSCountMapTable', map), 1);
  assert.equal(await x.f('_NSMapGet', map, key), two);
  const original = x.heap.zero(4), value = x.heap.zero(4);
  assert.equal(await x.f('_NSMapMember', map, probe, original, value), 1);
  assert.deepEqual([x.read(original), x.read(value)], [key, two]);
  assert.equal(await x.f('_NSMapInsertIfAbsent', map, probe, one), key);
  assert.equal(await text(await x.f('_NSStringFromMapTable', map)), 'alpha = two;\n');
  const keys = await x.f('_NSAllMapTableKeys', map);
  assert.equal(await x.send(keys, 'count'), 1);
  await x.f('_NSMapRemove', map, probe);
  assert.equal(await x.f('_NSCountMapTable', map), 0);
  assert.equal(await x.f('_NSMapGet', map, key), 0);
  await x.f('_NSFreeMapTable', map);
});
test('integer keys reject NSNotAnIntMapKey and enumeration walks a snapshot', async t => {
  const {x, struct} = await setup(t);
  const map = await mapOf(x, struct('_NSIntMapKeyCallBacks', 6), struct('_NSIntMapValueCallBacks', 3));
  assert.equal(struct('_NSIntMapKeyCallBacks', 6)[5], 0x80000000);
  for (const n of [1, 2, 3]) await x.f('_NSMapInsertKnownAbsent', map, n, n * 10);
  await assert.rejects(async () => x.f('_NSMapInsertKnownAbsent', map, 2, 0), /NSInvalidArgumentException/);
  await assert.rejects(async () => x.f('_NSMapInsert', map, 0x80000000, 1), /NSInvalidArgumentException/);
  const enumerator = x.heap.zero(12), key = x.heap.zero(4), value = x.heap.zero(4), seen = [];
  await x.f('_NSEnumerateMapTable', enumerator, map);
  await x.f('_NSMapRemove', map, 1);
  while (await x.f('_NSNextMapEnumeratorPair', enumerator, key, value)) seen.push([x.read(key), x.read(value)]);
  await x.f('_NSEndMapTableEnumeration', enumerator);
  assert.deepEqual(seen.sort((a, b) => a[0] - b[0]), [[1, 10], [2, 20], [3, 30]]);
  const copy = await x.f('_NSCopyMapTableWithZone', map, 0);
  assert.equal(await x.f('_NSCompareMapTables', map, copy), 1);
  await x.f('_NSMapInsert', copy, 3, 99);
  assert.equal(await x.f('_NSCompareMapTables', map, copy), 0);
  await x.f('_NSResetMapTable', copy);
  assert.equal(await x.f('_NSCountMapTable', copy), 0);
});
test('hash tables use guest callbacks with the table first and the exported pointer callbacks', async t => {
  const {x, struct, guestCalls} = await setup(t);
  const table = await x.f('_NSCreateHashTable', CUSTOM_HASH, CUSTOM_EQUAL, 0, CUSTOM_RELEASE, 0, 0);
  assert.equal(await x.f('_NSHashInsertIfAbsent', table, 105), 0);
  assert.equal(await x.f('_NSHashInsertIfAbsent', table, 205), 0);
  assert.equal(await x.f('_NSHashGet', table, 105), 105);
  assert.equal(await x.f('_NSHashInsertIfAbsent', table, 305), 0);
  assert.equal(await x.f('_NSCountHashTable', table), 3);
  assert.ok(guestCalls.some(([pc, owner, item]) => pc === CUSTOM_HASH && owner === table && item === 105));
  await assert.rejects(async () => x.f('_NSHashInsert', table, 0), /NSInvalidArgumentException/);
  await x.f('_NSHashRemove', table, 205);
  assert.ok(guestCalls.some(([pc, owner, item]) => pc === CUSTOM_RELEASE && owner === table && item === 205));
  const pointers = await x.f('_NSCreateHashTable', ...struct('_NSNonOwnedPointerHashCallBacks', 5), 0);
  for (const item of [0x1000, 0x2000]) await x.f('_NSHashInsertKnownAbsent', pointers, item);
  await assert.rejects(async () => x.f('_NSHashInsertKnownAbsent', pointers, 0x1000), /NSInvalidArgumentException/);
  const enumerator = x.heap.zero(12), seen = [];
  await x.f('_NSEnumerateHashTable', enumerator, pointers);
  for (let item; (item = await x.f('_NSNextHashEnumeratorItem', enumerator));) seen.push(item);
  assert.deepEqual(seen.sort(), [0x1000, 0x2000]);
  const copy = await x.f('_NSCopyHashTableWithZone', pointers, 0);
  assert.equal(await x.f('_NSCompareHashTables', pointers, copy), 1);
  await x.f('_NSFreeHashTable', copy);
  await assert.rejects(async () => x.f('_NSCountHashTable', copy), /not an NSHashTable/);
});
test('equal strings and numbers hash alike', async t => {
  const {x, str} = await setup(t);
  assert.equal(await x.send(await str('alpha'), 'hash'), await x.send(await str('alpha'), 'hash'));
  const one = await x.send(x.cls('NSNumber'), 'numberWithInt:', 1);
  const float = await x.send(x.cls('NSNumber'), 'numberWithDouble:', 0, 0x3ff00000);
  assert.equal(await x.send(one, 'isEqual:', float), 1);
  assert.equal(await x.send(one, 'hash'), await x.send(float, 'hash'));
});
