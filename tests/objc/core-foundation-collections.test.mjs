import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function setup(t, call) {
  const gates = new Map();
  const hostGate = (_info, fn) => {
    const at = 0x41000000 + gates.size * 4;
    gates.set(at, fn);
    return at;
  };
  const guest = (pc, args) => gates.has(pc) ? gates.get(pc)(i => args[i] ?? 0) : call?.(pc, args);
  const x = await fixture(t, guest, new Map(), {hostGate});
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}
const words = (x, values) => {
  const at = x.heap.zero(Math.max(values.length, 1) * 4);
  values.forEach((value, i) => x.write(at + i * 4, value));
  return at;
};
const readWords = (x, at, count) => Array.from({length: count}, (_, i) => x.read(at + i * 4));

test('CFBag counts duplicates, applies each occurrence and removes one at a time', async t => {
  const x = await setup(t, () => 0);
  const bag = await x.f('_CFBagCreateMutable', 0, 0, 0);
  for (const value of [5, 7, 5, 5]) await x.f('_CFBagAddValue', bag, value);
  assert.equal(await x.f('_CFBagGetCount', bag), 4);
  assert.equal(await x.f('_CFBagGetCountOfValue', bag, 5), 3);
  assert.equal(await x.f('_CFBagContainsValue', bag, 7), 1);
  assert.equal(await x.f('_CFBagContainsValue', bag, 9), 0);
  await x.f('_CFBagRemoveValue', bag, 5);
  assert.equal(await x.f('_CFBagGetCountOfValue', bag, 5), 2);
  const out = x.heap.zero(12);
  await x.f('_CFBagGetValues', bag, out);
  assert.deepEqual(readWords(x, out, 3).sort(), [5, 5, 7]);
  const copy = await x.f('_CFBagCreateCopy', 0, bag);
  await x.f('_CFBagRemoveAllValues', bag);
  assert.equal(await x.f('_CFBagGetCount', bag), 0);
  assert.equal(await x.f('_CFBagGetCount', copy), 3);
  assert.throws(() => x.f('_CFBagAddValue', copy, 1), /immutable/);
  assert.notEqual(await x.f('_CFBagGetTypeID'), await x.f('_CFSetGetTypeID'));
  assert.equal(await x.f('_CFGetTypeID', bag), await x.f('_CFBagGetTypeID'));
});

test('CFBag with CFType callbacks retains objects and equates by isEqual', async t => {
  const x = await setup(t);
  const bag = await x.f('_CFBagCreateMutable', 0, 0, x.data('_kCFTypeBagCallBacks'));
  const first = await x.str('a'), second = await x.str('a');
  await x.f('_CFBagAddValue', bag, first);
  await x.f('_CFBagAddValue', bag, second);
  assert.equal(await x.f('_CFBagGetCountOfValue', bag, first), 2);
  assert.equal(await x.f('_CFBagGetCount', bag), 2);
});

test('CFBitVector sets, flips, counts and finds bits in ranges', async t => {
  const x = await setup(t);
  const vector = await x.f('_CFBitVectorCreateMutable', 0, 0);
  await x.f('_CFBitVectorSetCount', vector, 12);
  assert.equal(await x.f('_CFBitVectorGetCount', vector), 12);
  assert.equal(await x.f('_CFBitVectorGetCountOfBit', vector, 0, 12, 1), 0);
  await x.f('_CFBitVectorSetBits', vector, 2, 4, 1);
  assert.equal(await x.f('_CFBitVectorGetCountOfBit', vector, 0, 12, 1), 4);
  assert.equal(await x.f('_CFBitVectorGetFirstIndexOfBit', vector, 0, 12, 1), 2);
  assert.equal(await x.f('_CFBitVectorGetLastIndexOfBit', vector, 0, 12, 1), 5);
  assert.equal(await x.f('_CFBitVectorGetFirstIndexOfBit', vector, 6, 6, 1), -1);
  await x.f('_CFBitVectorFlipBitAtIndex', vector, 2);
  await x.f('_CFBitVectorFlipBits', vector, 8, 4);
  assert.equal(await x.f('_CFBitVectorContainsBit', vector, 0, 12, 0), 1);
  assert.equal(await x.f('_CFBitVectorGetFirstIndexOfBit', vector, 0, 12, 1), 3);
  assert.equal(await x.f('_CFBitVectorGetLastIndexOfBit', vector, 0, 12, 1), 11);
  const out = x.heap.zero(2);
  await x.f('_CFBitVectorGetBits', vector, 0, 12, out);
  assert.deepEqual([...x.cpu.read(out, 2)], [0b00011100, 0b11110000]);
  await x.f('_CFBitVectorSetAllBits', vector, 1);
  assert.equal(await x.f('_CFBitVectorGetCountOfBit', vector, 0, 12, 1), 12);
  await x.f('_CFBitVectorSetCount', vector, 4);
  await x.f('_CFBitVectorSetCount', vector, 8);
  assert.equal(await x.f('_CFBitVectorGetCountOfBit', vector, 0, 8, 1), 4);
  assert.throws(() => x.f('_CFBitVectorGetCountOfBit', vector, 6, 9, 1), /range/);
  assert.equal(await x.f('_CFGetTypeID', vector), await x.f('_CFBitVectorGetTypeID'));
});

test('CFBinaryHeap pops in guest compare order and reports counts', async t => {
  const infos = [];
  const x = await setup(t, (pc, args) => {
    if (pc !== 0x300) return 0;
    infos.push(args[2]);
    return Math.sign(args[0] - args[1]);
  });
  const callbacks = words(x, [0, 0, 0, 0, 0x300]);
  const heap = await x.f('_CFBinaryHeapCreate', 0, 0, callbacks, words(x, [0, 0x77, 0, 0, 0]));
  for (const value of [40, 10, 30, 20, 10]) await x.f('_CFBinaryHeapAddValue', heap, value);
  assert.equal(await x.f('_CFBinaryHeapGetCount', heap), 5);
  assert.equal(await x.f('_CFBinaryHeapGetMinimum', heap), 10);
  assert.equal(await x.f('_CFBinaryHeapGetCountOfValue', heap, 10), 2);
  assert.equal(await x.f('_CFBinaryHeapContainsValue', heap, 30), 1);
  assert.equal(await x.f('_CFBinaryHeapContainsValue', heap, 99), 0);
  const out = x.heap.zero(20);
  await x.f('_CFBinaryHeapGetValues', heap, out);
  assert.deepEqual(readWords(x, out, 5), [10, 10, 20, 30, 40]);
  const popped = [];
  const minimum = x.heap.zero(4);
  while (await x.f('_CFBinaryHeapGetCount', heap)) {
    assert.equal(await x.f('_CFBinaryHeapGetMinimumIfPresent', heap, minimum), 1);
    popped.push(x.read(minimum));
    await x.f('_CFBinaryHeapRemoveMinimumValue', heap);
  }
  assert.deepEqual(popped, [10, 10, 20, 30, 40]);
  assert.equal(await x.f('_CFBinaryHeapGetMinimumIfPresent', heap, minimum), 0);
  assert.equal(await x.f('_CFBinaryHeapGetMinimum', heap), 0);
  assert.ok(infos.length > 0 && infos.every(info => info === 0x77));
  assert.equal(await x.f('_CFGetTypeID', heap), await x.f('_CFBinaryHeapGetTypeID'));
});

test('CFBinaryHeap with kCFStringBinaryHeapCallBacks orders strings', async t => {
  const x = await setup(t);
  const heap = await x.f('_CFBinaryHeapCreate', 0, 0, x.data('_kCFStringBinaryHeapCallBacks'), 0);
  for (const value of ['pear', 'apple', 'mango']) await x.f('_CFBinaryHeapAddValue', heap, await x.str(value));
  assert.equal(await x.text(await x.f('_CFBinaryHeapGetMinimum', heap)), 'apple');
  await x.f('_CFBinaryHeapRemoveMinimumValue', heap);
  assert.equal(await x.text(await x.f('_CFBinaryHeapGetMinimum', heap)), 'mango');
});

test('CFBinaryHeap keeps every value when another thread adds one during a comparison', async t => {
  let during = async () => {};
  const x = await setup(t, async (pc, args) => {
    const meanwhile = during;
    during = async () => {};
    await meanwhile();
    return Math.sign(args[0] - args[1]);
  });
  const heap = await x.f('_CFBinaryHeapCreate', 0, 0, words(x, [0, 0, 0, 0, 0x300]), 0);
  await x.f('_CFBinaryHeapAddValue', heap, 30);
  during = () => x.f('_CFBinaryHeapAddValue', heap, 5);
  await x.f('_CFBinaryHeapAddValue', heap, 10);
  const out = x.heap.zero(12);
  await x.f('_CFBinaryHeapGetValues', heap, out);
  assert.deepEqual(readWords(x, out, 3), [5, 10, 30]);
});

test('CFBag releases a value once when two threads remove it', async t => {
  const released = [];
  let during = async () => {};
  const x = await setup(t, async (pc, args) => {
    if (pc === 0x100) return args[1];
    if (pc === 0x200) released.push(args[1]);
    if (pc !== 0x300) return 0;
    const meanwhile = during;
    during = async () => {};
    await meanwhile();
    return Number(args[0] % 10 === args[1] % 10);
  });
  const bag = await x.f('_CFBagCreateMutable', 0, 0, words(x, [0, 0x100, 0x200, 0, 0x300, 0]));
  for (const value of [15, 17]) await x.f('_CFBagAddValue', bag, value);
  during = () => x.f('_CFBagRemoveValue', bag, 5);
  await x.f('_CFBagRemoveValue', bag, 5);
  assert.deepEqual(released, [15]);
  assert.equal(await x.f('_CFBagGetCount', bag), 1);
});

test('CFTreeSetContext retains the new info before it releases the old one', async t => {
  const calls = [];
  const x = await setup(t, (pc, args) => { calls.push([pc, args[0]]); return args[0]; });
  const context = words(x, [0, 0x77, 0x100, 0x200, 0]);
  const tree = await x.f('_CFTreeCreate', 0, context);
  await x.f('_CFTreeSetContext', tree, context);
  assert.deepEqual(calls, [[0x100, 0x77], [0x100, 0x77], [0x200, 0x77]]);
});

test('CFTree keeps child order, parent links and sorts children with a guest comparator', async t => {
  const applied = [];
  const infos = new Map();
  const x = await setup(t, (pc, args) => {
    if (pc === 0x400) return Math.sign(infos.get(args[0]) - infos.get(args[1]));
    if (pc === 0x500) applied.push(args);
    return 0;
  });
  const node = async info => {
    const tree = await x.f('_CFTreeCreate', 0, words(x, [0, info, 0, 0, 0]));
    infos.set(tree, info);
    return tree;
  };
  const [root, a, b, c] = [await node(1), await node(30), await node(10), await node(20)];
  const infoOf = async tree => {
    const out = x.heap.zero(20);
    await x.f('_CFTreeGetContext', tree, out);
    return x.read(out + 4);
  };
  await x.f('_CFTreeAppendChild', root, a);
  await x.f('_CFTreeAppendChild', root, b);
  await x.f('_CFTreePrependChild', root, c);
  assert.equal(await x.f('_CFTreeGetChildCount', root), 3);
  assert.deepEqual(await Promise.all([0, 1, 2].map(i => x.f('_CFTreeGetChildAtIndex', root, i))), [c, a, b]);
  assert.equal(await x.f('_CFTreeGetFirstChild', root), c);
  assert.equal(await x.f('_CFTreeGetNextSibling', c), a);
  assert.equal(await x.f('_CFTreeGetNextSibling', b), 0);
  assert.equal(await x.f('_CFTreeGetParent', a), root);
  assert.equal(await x.f('_CFTreeFindRoot', b), root);
  const children = x.heap.zero(12);
  await x.f('_CFTreeGetChildren', root, children);
  assert.deepEqual(readWords(x, children, 3), [c, a, b]);
  await x.f('_CFTreeSortChildren', root, 0x400, 0);
  assert.deepEqual(await Promise.all([0, 1, 2].map(async i => infoOf(await x.f('_CFTreeGetChildAtIndex', root, i)))), [10, 20, 30]);
  await x.f('_CFTreeApplyFunctionToChildren', root, 0x500, 0x66);
  assert.deepEqual(applied.map(args => args[1]), [0x66, 0x66, 0x66]);
  const sibling = await node(15);
  await x.f('_CFTreeInsertSibling', b, sibling);
  assert.equal(await x.f('_CFTreeGetNextSibling', b), sibling);
  await x.f('_CFTreeRemove', a);
  assert.equal(await x.f('_CFTreeGetParent', a), 0);
  assert.equal(await x.f('_CFTreeGetChildCount', root), 3);
  await x.f('_CFTreeRemoveAllChildren', root);
  assert.equal(await x.f('_CFTreeGetChildCount', root), 0);
  assert.throws(() => x.f('_CFTreeAppendChild', root, root), /cycle/);
  assert.equal(await x.f('_CFGetTypeID', root), await x.f('_CFTreeGetTypeID'));
});

test('CFStringTokenizer walks words, jumps to an index and reports token ranges', async t => {
  const x = await setup(t);
  const string = await x.str('Hello, big world 42!');
  const tokenizer = await x.f('_CFStringTokenizerCreate', 0, string, 0, 20, 0, 0);
  const range = () => {
    const out = x.heap.zero(8);
    x.f('_CFStringTokenizerGetCurrentTokenRange', out, tokenizer);
    return [x.read(out), x.read(out + 4)];
  };
  const found = [];
  while (await x.f('_CFStringTokenizerAdvanceToNextToken', tokenizer)) found.push(range());
  assert.deepEqual(found, [[0, 5], [7, 3], [11, 5], [17, 2]]);
  assert.equal(await x.f('_CFStringTokenizerAdvanceToNextToken', tokenizer), 0);
  assert.notEqual(await x.f('_CFStringTokenizerGoToTokenAtIndex', tokenizer, 12), 0);
  assert.deepEqual(range(), [11, 5]);
  assert.equal(await x.f('_CFStringTokenizerGoToTokenAtIndex', tokenizer, 5), 0);
  assert.notEqual((await x.f('_CFStringTokenizerGoToTokenAtIndex', tokenizer, 18)) & 8, 0);
  await x.f('_CFStringTokenizerSetString', tokenizer, await x.str('one two'), 0, 7);
  assert.notEqual(await x.f('_CFStringTokenizerAdvanceToNextToken', tokenizer), 0);
  assert.deepEqual(range(), [0, 3]);
  assert.equal(await x.f('_CFStringTokenizerCopyBestStringLanguage', string, 0, 5), 0);
  assert.equal(await x.f('_CFGetTypeID', tokenizer), await x.f('_CFStringTokenizerGetTypeID'));
  const sentences = await x.f('_CFStringTokenizerCreate', 0, await x.str('One. Two three! Four?'), 0, 21, 1, 0);
  const lengths = [];
  while (await x.f('_CFStringTokenizerAdvanceToNextToken', sentences)) {
    const out = x.heap.zero(8);
    x.f('_CFStringTokenizerGetCurrentTokenRange', out, sentences);
    lengths.push(x.read(out + 4));
  }
  assert.deepEqual(lengths, [5, 11, 5]);
});
