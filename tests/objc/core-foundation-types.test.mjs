import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {quartzTypeId} from '../../src/runtime/ios/abi/type-ids.ts';

async function setup(t, call) {
  const gates = new Map();
  const hostGate = (_info, fn) => {
    const at = 0x41000000 + gates.size * 4;
    gates.set(at, fn);
    return at;
  };
  const guest = (pc, args) => gates.has(pc) ? gates.get(pc)(i => args[i] ?? 0) : call?.(pc, args);
  const x = await fixture(t, guest, new Map(), {hostGate});
  return {...x, ...guestValues(x), gates, data: name => x.objc.resolveData(name)};
}
const words = (x, values) => {
  const at = x.heap.zero(Math.max(values.length, 1) * 4);
  values.forEach((value, i) => x.write(at + i * 4, value));
  return at;
};

test('CFGetTypeID matches each GetTypeID function and keeps Quartz ids apart', async t => {
  const x = await setup(t), id = async name => x.f(`_${name}GetTypeID`);
  const nothing = x.f('_CFArrayCreate', 0, 0, 0, x.data('_kCFTypeArrayCallBacks'));
  const objects = {
    CFString: await x.str('a'),
    CFArray: await nothing,
    CFDictionary: await x.f('_CFDictionaryCreateMutable', 0, 0, 0, 0),
    CFSet: await x.f('_CFSetCreateMutable', 0, 0, x.data('_kCFTypeSetCallBacks')),
    CFNumber: await x.number(4),
    CFBoolean: x.read(x.data('_kCFBooleanTrue')),
    CFData: await x.send(x.cls('NSData'), 'data'),
    CFDate: await x.send(x.cls('NSDate'), 'date'),
    CFNull: x.read(x.data('_kCFNull')),
  };
  const seen = new Set();
  for (const [name, object] of Object.entries(objects)) {
    const type = await x.f('_CFGetTypeID', object);
    assert.equal(type, await id(name), name);
    assert.notEqual(type, 0, name);
    seen.add(type);
  }
  assert.equal(seen.size, Object.keys(objects).length);
  for (const type of ['CGContext', 'CGColor', 'CGColorSpace', 'CGDataProvider', 'CGImage', 'CGGradient', 'CGLayer', 'CGPath'])
    assert.equal(seen.has(quartzTypeId(type)), false, type);
  assert.equal(await x.f('_CFGetTypeID', 0), 0);
  const description = await x.f('_CFCopyTypeIDDescription', await id('CFArray'));
  assert.equal(await x.text(description), 'CFArray');
  assert.equal(await x.f('_CFCopyTypeIDDescription', 0x7777), 0);
  assert.equal(await x.text(await x.f('_CFCopyDescription', objects.CFString)), 'a');
});

test('CFAllocator allocates, reallocates and frees through the system and custom allocators', async t => {
  const calls = [];
  const x = await setup(t, (pc, args) => {
    calls.push([pc, ...args]);
    return pc === 0x210 ? x.heap.alloc(args[0]) : 0;
  });
  const block = await x.f('_CFAllocatorAllocate', 0, 8, 0);
  x.cpu.write(block, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
  const grown = await x.f('_CFAllocatorReallocate', 0, block, 32, 0);
  assert.deepEqual([...x.cpu.read(grown, 8)], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(await x.f('_CFAllocatorReallocate', 0, grown, 0, 0), 0);
  assert.equal(x.heap.live.has(grown), false);
  assert.equal(await x.f('_CFAllocatorGetPreferredSizeForSize', 0, 10, 0), 10);

  const nullAllocator = x.read(x.data('_kCFAllocatorNull'));
  assert.equal(await x.f('_CFAllocatorAllocate', nullAllocator, 8, 0), 0);
  assert.equal(await x.f('_CFArrayCreate', nullAllocator, 0, 0, 0), 0);

  const context = words(x, [0, 0x99, 0, 0, 0, 0x210, 0, 0x220, 0]);
  const custom = await x.f('_CFAllocatorCreate', 0, context);
  const made = await x.f('_CFAllocatorAllocate', custom, 16, 5);
  await x.f('_CFAllocatorDeallocate', custom, made);
  assert.deepEqual(calls, [[0x210, 16, 5, 0x99], [0x220, made, 0x99]]);
  const copy = x.heap.zero(36);
  await x.f('_CFAllocatorGetContext', custom, copy);
  assert.equal(x.read(copy + 4), 0x99);
  assert.equal(await x.f('_CFAllocatorAllocate', 0, 0xf0000000, 0), 0);
});

test('CFArray honors every callback set and edits in place', async t => {
  const calls = [];
  const x = await setup(t, (pc, args) => {
    calls.push([pc, ...args]);
    if (pc === 0x300) return Math.sign(args[0] - args[1]);
    return pc === 0x110 ? args[1] : 0;
  });
  const raw = await x.f('_CFArrayCreate', 0, words(x, [30, 10, 20]), 3, 0);
  assert.equal(await x.f('_CFArrayGetCount', raw), 3);
  const out = x.heap.zero(12);
  await x.f('_CFArrayGetValues', raw, 1, 2, out);
  assert.deepEqual([x.read(out), x.read(out + 4)], [10, 20]);
  const mutable = await x.f('_CFArrayCreateMutableCopy', 0, 0, raw);
  await x.f('_CFArraySortValues', mutable, 0, 3, 0x300, 0);
  assert.deepEqual(await x.list(mutable), [10, 20, 30]);
  assert.deepEqual(await x.list(raw), [30, 10, 20]);
  assert.equal(await x.f('_CFArrayBSearchValues', mutable, 0, 3, 20, 0x300, 0), 1);
  assert.equal(await x.f('_CFArrayBSearchValues', mutable, 0, 3, 25, 0x300, 0), 2);
  assert.equal(await x.f('_CFArrayBSearchValues', mutable, 0, 3, 5, 0x300, 0), 0);
  assert.equal(await x.f('_CFArrayBSearchValues', mutable, 0, 3, 99, 0x300, 0), 3);
  await x.f('_CFArrayAppendValue', mutable, 10);
  await x.f('_CFArrayInsertValueAtIndex', mutable, 0, 7);
  assert.deepEqual(await x.list(mutable), [7, 10, 20, 30, 10]);
  assert.equal(await x.f('_CFArrayGetCountOfValue', mutable, 0, 5, 10), 2);
  assert.equal(await x.f('_CFArrayGetCountOfValue', mutable, 2, 3, 10), 1);
  assert.equal(await x.f('_CFArrayGetLastIndexOfValue', mutable, 0, 5, 10), 4);
  assert.equal(await x.f('_CFArrayGetFirstIndexOfValue', mutable, 0, 5, 99), -1);
  await x.f('_CFArraySetValueAtIndex', mutable, 5, 55);
  await x.f('_CFArrayExchangeValuesAtIndices', mutable, 0, 5);
  await x.f('_CFArrayReplaceValues', mutable, 1, 2, words(x, [1, 2, 3]), 3);
  assert.deepEqual(await x.list(mutable), [55, 1, 2, 3, 30, 10, 7]);
  await x.f('_CFArrayAppendArray', mutable, raw, 1, 2);
  assert.equal(await x.f('_CFArrayGetCount', mutable), 9);
  assert.throws(() => x.f('_CFArrayGetValueAtIndex', raw, 3));
  calls.length = 0;

  const callbacks = x.heap.zero(20);
  x.write(callbacks + 4, 0x110);
  x.write(callbacks + 8, 0x120);
  const kept = await x.f('_CFArrayCreate', 0, words(x, [5, 6]), 2, callbacks);
  assert.deepEqual(calls, [[0x110, 0, 5], [0x110, 0, 6]]);
  await x.f('_CFArrayRemoveAllValues', kept);
  assert.deepEqual(calls.slice(2), [[0x120, 0, 5], [0x120, 0, 6]]);
});

test('CFArray with kCFTypeArrayCallBacks is an NSArray that retains its members', async t => {
  const x = await setup(t), text = await x.str('kept');
  const before = await x.f('_CFGetRetainCount', text);
  const array = await x.f('_CFArrayCreate', 0, words(x, [text]), 1, x.data('_kCFTypeArrayCallBacks'));
  assert.equal(await x.f('_CFGetRetainCount', text), before + 1);
  assert.equal(await x.send(array, 'count'), 1);
  assert.equal(await x.text(await x.send(array, 'objectAtIndex:', 0)), 'kept');
  const copy = await x.f('_CFArrayCreateCopy', 0, array);
  assert.equal(await x.f('_CFArrayContainsValue', copy, 0, 1, await x.str('kept')), 1);
  await x.f('_CFRelease', array);
  await x.f('_CFRelease', copy);
  assert.equal(await x.f('_CFGetRetainCount', text), before);
});

test('CFDictionary and CFSet honor callbacks, copies and in-place edits', async t => {
  const x = await setup(t);
  const key = await x.str('k'), other = await x.str('o');
  const value = await x.number(1), second = await x.number(2);
  const standard = await x.f('_CFDictionaryCreate', 0, words(x, [key, other]), words(x, [value, second]), 2,
    x.data('_kCFCopyStringDictionaryKeyCallBacks'), x.data('_kCFTypeDictionaryValueCallBacks'));
  assert.equal(await x.send(standard, 'count'), 2);
  assert.equal(await x.f('_CFDictionaryGetValue', standard, await x.str('k')), value);
  assert.equal(await x.f('_CFDictionaryGetCountOfValue', standard, value), 1);
  assert.equal(await x.f('_CFDictionaryContainsKey', standard, await x.str('zz')), 0);
  const keys = x.heap.zero(8), values = x.heap.zero(8);
  await x.f('_CFDictionaryGetKeysAndValues', standard, keys, values);
  assert.deepEqual([x.read(values), x.read(values + 4)].sort(), [value, second].sort());
  const edit = await x.f('_CFDictionaryCreateMutableCopy', 0, 0, standard);
  await x.f('_CFDictionaryReplaceValue', edit, await x.str('nope'), second);
  await x.f('_CFDictionaryAddValue', edit, key, second);
  await x.f('_CFDictionarySetValue', edit, key, second);
  assert.equal(await x.f('_CFDictionaryGetValue', edit, key), second);
  assert.equal(await x.f('_CFDictionaryGetValue', standard, key), value);
  await x.f('_CFDictionaryRemoveAllValues', edit);
  assert.equal(await x.f('_CFDictionaryGetCount', edit), 0);
  assert.equal(await x.f('_CFDictionaryGetCount', standard), 2);

  const set = await x.f('_CFSetCreate', 0, words(x, [key, other, await x.str('k')]), 3, x.data('_kCFTypeSetCallBacks'));
  assert.equal(await x.f('_CFSetGetCount', set), 2);
  assert.equal(await x.f('_CFSetContainsValue', set, await x.str('o')), 1);
  const member = x.heap.zero(4);
  assert.equal(await x.f('_CFSetGetValueIfPresent', set, await x.str('k'), member), 1);
  assert.equal(x.read(member), key);
  const mutable = await x.f('_CFSetCreateMutableCopy', 0, 0, set);
  await x.f('_CFSetRemoveValue', mutable, await x.str('k'));
  await x.f('_CFSetAddValue', mutable, await x.str('new'));
  assert.equal(await x.f('_CFSetGetCount', mutable), 2);
  assert.equal(await x.f('_CFSetGetCount', set), 2);

  const raw = await x.f('_CFSetCreateMutable', 0, 0, 0);
  await x.f('_CFSetAddValue', raw, 7);
  await x.f('_CFSetAddValue', raw, 7);
  await x.f('_CFSetSetValue', raw, 8);
  assert.equal(await x.f('_CFSetGetCount', raw), 2);
  const rawDictionary = await x.f('_CFDictionaryCreateMutable', 0, 0, 0, 0);
  await x.f('_CFDictionarySetValue', rawDictionary, 1, 2);
  assert.equal(await x.f('_CFDictionaryGetCountOfKey', rawDictionary, 1), 1);
  assert.equal(await x.f('_CFDictionaryContainsValue', rawDictionary, 2), 1);
});
