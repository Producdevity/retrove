import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Memory = {Strong: 0, Opaque: 2, Weak: 5};
const Personality = {ObjectPointer: 0x200, CString: 0x300};
const CopyIn = 0x10000;

async function setup(t, call) {
  const x = await fixture(t, call), v = guestValues(x);
  const make = async name => x.send(await x.send(x.cls(name), 'alloc'), 'init');
  return {...x, ...v, make, object: () => x.send(x.cls('NSObject'), 'new'), retainCount: p => x.send(p, 'retainCount')};
}

test('NSCache evicts least recently used objects past the count limit and tells its delegate', async t => {
  const calls = [];
  const x = await setup(t, (pc, args) => { calls.push([pc, args]); return 0; });
  const cache = await x.make('NSCache');
  const delegate = x.instance('CacheDelegate', [['cache:willEvictObject:', 0x8000]]);
  x.install({'__objc_classlist': [delegate]});
  const holder = await x.send(delegate, 'new');
  await x.send(cache, 'setDelegate:', holder);
  assert.equal(await x.send(cache, 'evictsObjectsWithDiscardedContent'), 1);
  await x.send(cache, 'setCountLimit:', 2);
  const [a, b, c] = [await x.str('a'), await x.str('b'), await x.str('c')];
  const [va, vb, vc] = [await x.object(), await x.object(), await x.object()];
  await x.send(cache, 'setObject:forKey:', va, a);
  await x.send(cache, 'setObject:forKey:', vb, b);
  assert.equal(await x.send(cache, 'objectForKey:', await x.str('a')), va);
  await x.send(cache, 'setObject:forKey:', vc, c);
  assert.equal(await x.send(cache, 'objectForKey:', b), 0);
  assert.equal(await x.send(cache, 'objectForKey:', await x.str('a')), va);
  assert.equal(await x.send(cache, 'objectForKey:', c), vc);
  assert.equal(await x.retainCount(vb), 1, 'the cache released the evicted value');
  assert.equal(await x.retainCount(va), 2);
  assert.deepEqual(calls.map(([pc, args]) => [pc, args[0], args[2], args[3]]), [[0x8000, holder, cache, vb]]);
});

test('NSCache enforces the total cost limit and drops everything on removeAllObjects', async t => {
  const x = await setup(t), cache = await x.make('NSCache');
  await x.send(cache, 'setTotalCostLimit:', 10);
  const [k1, k2, k3] = await Promise.all([x.str('1'), x.str('2'), x.str('3')]);
  const [o1, o2, o3] = [await x.object(), await x.object(), await x.object()];
  await x.send(cache, 'setObject:forKey:cost:', o1, k1, 6);
  await x.send(cache, 'setObject:forKey:cost:', o2, k2, 3);
  await x.send(cache, 'setObject:forKey:cost:', o3, k3, 4);
  assert.equal(await x.send(cache, 'objectForKey:', k1), 0, 'oldest evicted until 7 <= 10');
  assert.equal(await x.send(cache, 'objectForKey:', k2), o2);
  await x.send(cache, 'setObject:forKey:cost:', o3, k3, 100);
  assert.equal(await x.send(cache, 'objectForKey:', k3), 0, 'an object costing more than the limit cannot stay');
  await x.send(cache, 'removeAllObjects');
  assert.equal(await x.send(cache, 'objectForKey:', k2), 0);
  assert.equal(await x.retainCount(o2), 1);
});

test('NSCache keeps its name and replaces a value without leaking the old one', async t => {
  const x = await setup(t), cache = await x.make('NSCache'), key = await x.str('k');
  await x.send(cache, 'setName:', await x.str('images'));
  assert.equal(await x.text(await x.send(cache, 'name')), 'images');
  const [one, two] = [await x.object(), await x.object()];
  await x.send(cache, 'setObject:forKey:', one, key);
  await x.send(cache, 'setObject:forKey:', two, await x.str('k'));
  assert.equal(await x.retainCount(one), 1);
  assert.equal(await x.send(cache, 'objectForKey:', key), two);
  await x.send(cache, 'removeObjectForKey:', key);
  assert.equal(await x.retainCount(two), 1);
});

test('NSHashTable compares objects with isEqual: and strong members are retained', async t => {
  const x = await setup(t), table = await x.send(x.cls('NSHashTable'), 'hashTableWithOptions:', Memory.Strong);
  const one = await x.str('same'), other = await x.str('same'), different = await x.str('other');
  await x.send(table, 'addObject:', one);
  await x.send(table, 'addObject:', other);
  await x.send(table, 'addObject:', different);
  assert.equal(await x.send(table, 'count'), 2);
  assert.equal(await x.send(table, 'member:', other), one);
  assert.equal(await x.send(table, 'containsObject:', await x.str('other')), 1);
  assert.deepEqual((await x.texts(await x.send(table, 'allObjects'))).sort(), ['other', 'same']);
  await x.send(table, 'removeObject:', other);
  assert.equal(await x.send(table, 'count'), 1);
  assert.equal(await x.send(table, 'member:', one), 0);
});

test('weak hash tables do not keep objects alive and drop them when they die', async t => {
  const x = await setup(t), table = await x.send(x.cls('NSHashTable'), 'weakObjectsHashTable');
  const kept = await x.object(), dying = await x.object();
  await x.send(table, 'addObject:', kept);
  await x.send(table, 'addObject:', dying);
  assert.equal(await x.retainCount(dying), 1);
  assert.equal(await x.send(table, 'count'), 2);
  await x.send(dying, 'release');
  assert.equal(await x.send(table, 'count'), 1);
  assert.equal(await x.send(table, 'member:', kept), kept);
  const pf = await x.send(table, 'pointerFunctions');
  assert.equal(await x.send(pf, 'usesWeakReadAndWriteBarriers'), 1);
});

test('hash tables support set algebra and object-pointer identity', async t => {
  const x = await setup(t), options = Memory.Strong | Personality.ObjectPointer;
  const left = await x.send(x.cls('NSHashTable'), 'hashTableWithOptions:', options);
  const right = await x.send(x.cls('NSHashTable'), 'hashTableWithOptions:', options);
  const [a, b, c] = [await x.str('a'), await x.str('a'), await x.str('c')];
  await x.send(left, 'addObject:', a);
  await x.send(left, 'addObject:', b);
  assert.equal(await x.send(left, 'count'), 2, 'identity personality does not merge equal strings');
  await x.send(right, 'addObject:', b);
  await x.send(right, 'addObject:', c);
  assert.equal(await x.send(left, 'intersectsHashTable:', right), 1);
  assert.equal(await x.send(right, 'isSubsetOfHashTable:', left), 0);
  await x.send(left, 'unionHashTable:', right);
  assert.equal(await x.send(left, 'count'), 3);
  await x.send(left, 'minusHashTable:', right);
  assert.equal(await x.send(left, 'count'), 1);
  await x.send(left, 'unionHashTable:', right);
  await x.send(left, 'intersectHashTable:', right);
  assert.equal(await x.send(left, 'isEqualToHashTable:', right), 1);
  const copy = await x.send(left, 'copy');
  assert.equal(await x.send(copy, 'count'), 2);
  const set = await x.send(left, 'setRepresentation');
  assert.equal(await x.send(set, 'count'), 2);
});

test('NSMapTable maps objects by value with strong or weak sides', async t => {
  const x = await setup(t), table = await x.send(x.cls('NSMapTable'), 'strongToStrongObjectsMapTable');
  const [value, other] = [await x.object(), await x.object()];
  await x.send(table, 'setObject:forKey:', value, await x.str('k'));
  assert.equal(await x.send(table, 'objectForKey:', await x.str('k')), value);
  assert.equal(await x.retainCount(value), 2);
  await x.send(table, 'setObject:forKey:', other, await x.str('k'));
  assert.equal(await x.retainCount(value), 1);
  assert.equal(await x.send(table, 'count'), 1);
  const dictionary = await x.send(table, 'dictionaryRepresentation');
  assert.equal(await x.send(dictionary, 'objectForKey:', await x.str('k')), other);
  await x.send(dictionary, 'release');
  await x.send(table, 'setObject:forKey:', 0, await x.str('k'));
  assert.equal(await x.send(table, 'count'), 0);
  assert.equal(await x.retainCount(other), 1);
});

test('a weak-to-strong map table drops the entry and releases the value when the key dies', async t => {
  const x = await setup(t), table = await x.send(x.cls('NSMapTable'), 'weakToStrongObjectsMapTable');
  const key = await x.object(), value = await x.object();
  await x.send(table, 'setObject:forKey:', value, key);
  assert.equal(await x.retainCount(key), 1);
  assert.equal(await x.retainCount(value), 2);
  await x.send(key, 'release');
  assert.equal(await x.send(table, 'count'), 0);
  assert.equal(await x.retainCount(value), 1);
  const weakValues = await x.send(x.cls('NSMapTable'), 'strongToWeakObjectsMapTable');
  const key2 = await x.str('w'), value2 = await x.object();
  await x.send(weakValues, 'setObject:forKey:', value2, key2);
  assert.equal(await x.retainCount(value2), 1);
  await x.send(value2, 'release');
  assert.equal(await x.send(weakValues, 'count'), 0);
});

test('NSPointerArray keeps NULL slots, compacts and nulls weak entries as objects die', async t => {
  const x = await setup(t), array = await x.send(x.cls('NSPointerArray'), 'weakObjectsPointerArray');
  const [one, two] = [await x.object(), await x.object()];
  await x.send(array, 'addPointer:', one);
  await x.send(array, 'addPointer:', 0);
  await x.send(array, 'addPointer:', two);
  assert.equal(await x.send(array, 'count'), 3);
  await x.send(one, 'release');
  assert.equal(await x.send(array, 'count'), 3);
  assert.equal(await x.send(array, 'pointerAtIndex:', 0), 0);
  assert.equal(await x.send(array, 'pointerAtIndex:', 2), two);
  await x.send(array, 'compact');
  assert.equal(await x.send(array, 'count'), 1);
  await x.send(array, 'insertPointer:atIndex:', two, 0);
  await x.send(array, 'setCount:', 4);
  assert.equal(await x.send(array, 'count'), 4);
  await assert.rejects(x.send(array, 'pointerAtIndex:', 4));
  await x.send(array, 'removePointerAtIndex:', 0);
  assert.equal((await x.list(await x.send(array, 'allObjects'))).length, 1);
});

test('strong pointer arrays retain, copy-in copies and replacement releases', async t => {
  const x = await setup(t), array = await x.send(x.cls('NSPointerArray'), 'strongObjectsPointerArray');
  const [one, two] = [await x.object(), await x.object()];
  await x.send(array, 'addPointer:', one);
  assert.equal(await x.retainCount(one), 2);
  await x.send(array, 'replacePointerAtIndex:withPointer:', 0, two);
  assert.equal(await x.retainCount(one), 1);
  assert.equal(await x.retainCount(two), 2);
  const copying = await x.send(x.cls('NSHashTable'), 'hashTableWithOptions:', Memory.Strong | CopyIn);
  const text = await x.send(x.cls('NSMutableString'), 'stringWithString:', await x.str('abc'));
  await x.send(copying, 'addObject:', text);
  assert.notEqual(await x.send(copying, 'member:', text), 0);
  assert.equal(await x.retainCount(text), 1);
  await x.send(array, 'dealloc');
});

test('NSPointerFunctions keeps its options and function slots, and C-string tables compare by content', async t => {
  const x = await setup(t);
  const functions = await x.send(x.cls('NSPointerFunctions'), 'pointerFunctionsWithOptions:', Memory.Opaque | Personality.CString);
  await x.send(functions, 'setHashFunction:', 0x1234);
  assert.equal(await x.send(functions, 'hashFunction'), 0x1234);
  const copy = await x.send(functions, 'copy');
  assert.equal(await x.send(copy, 'hashFunction'), 0x1234);
  const table = await x.send(await x.send(x.cls('NSHashTable'), 'alloc'), 'initWithPointerFunctions:capacity:', functions, 0);
  const [first, second] = [x.heap.string('same'), x.heap.string('same')];
  await x.send(table, 'addObject:', first);
  await x.send(table, 'addObject:', second);
  assert.equal(await x.send(table, 'count'), 1);
  assert.equal(await x.send(table, 'member:', second), first);
});

test('unsupported pointer memory options raise instead of misbehaving', async t => {
  const x = await setup(t);
  await assert.rejects(x.send(x.cls('NSHashTable'), 'hashTableWithOptions:', 3));
});

test('NSCache evicts an object once when its delegate empties the cache meanwhile', async t => {
  const evicted = [];
  let cache;
  const x = await setup(t, async (pc, args) => {
    evicted.push(args[3]);
    if (evicted.length === 1) await x.send(cache, 'removeAllObjects');
    return 0;
  });
  cache = await x.make('NSCache');
  const delegate = x.instance('CacheDelegate', [['cache:willEvictObject:', 0x8000]]);
  x.install({'__objc_classlist': [delegate]});
  await x.send(cache, 'setDelegate:', await x.send(delegate, 'new'));
  const values = [await x.object(), await x.object(), await x.object()];
  for (const [index, value] of values.entries()) await x.send(cache, 'setObject:forKey:', value, await x.str(String(index)));
  await x.send(cache, 'removeAllObjects');
  assert.deepEqual([...evicted].sort(), [...values].sort());
  for (const value of values) assert.equal(await x.retainCount(value), 1);
});
