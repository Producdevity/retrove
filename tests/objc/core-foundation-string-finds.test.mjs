import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Option = {CaseInsensitive: 1, Backwards: 4, Anchored: 8};
async function setup(t, options = {}) {
  const gates = new Map();
  const hostGate = (_info, fn) => { gates.set(0x41000000 + gates.size * 4, fn); return 0x41000000 + (gates.size - 1) * 4; };
  const x = await fixture(t, (pc, args) => gates.get(pc)?.(i => args[i] ?? 0), new Map(), {hostGate, ...options});
  const pair = at => [x.read(at), x.read(at + 4)];
  return {...x, ...guestValues(x), pair, data: name => x.objc.resolveData(name)};
}

test('CFStringCreateArrayWithFindResults lists the ranges in search order', async t => {
  const x = await setup(t), value = await x.str('abcABCaaa');
  const find = async (text, options, start = 0, length = 9) => {
    const array = await x.f('_CFStringCreateArrayWithFindResults', 0, value, await x.str(text), start, length, options);
    if (!array) return 0;
    const ranges = [];
    for (let i = 0; i < await x.f('_CFArrayGetCount', array); i++) ranges.push(x.pair(await x.f('_CFArrayGetValueAtIndex', array, i)));
    const before = x.heap.live.size;
    await x.f('_CFRelease', array);
    assert.ok(x.heap.live.size < before, 'the ranges go with the array');
    return ranges;
  };
  assert.deepEqual(await find('abc', 0), [[0, 3]]);
  assert.deepEqual(await find('abc', Option.CaseInsensitive), [[0, 3], [3, 3]]);
  assert.deepEqual(await find('abc', Option.CaseInsensitive | Option.Backwards), [[3, 3], [0, 3]]);
  assert.deepEqual(await find('aa', 0), [[6, 2]]);
  assert.deepEqual(await find('aa', Option.Backwards), [[7, 2]]);
  assert.deepEqual(await find('a', Option.Anchored, 6, 3), [[6, 1], [7, 1], [8, 1]]);
  assert.equal(await find('x', 0), 0);
});

test('CFStringFindCharacterFromSet finds the first member either way', async t => {
  const x = await setup(t), out = x.heap.zero(8), value = await x.str('ab1c22😀');
  const digits = await x.f('_CFCharacterSetGetPredefined', 4);
  const find = (set, start, length, options) => x.f('_CFStringFindCharacterFromSet', value, set, start, length, options, out);
  assert.equal(await find(digits, 0, 8, 0), 1);
  assert.deepEqual(x.pair(out), [2, 1]);
  assert.equal(await find(digits, 0, 8, Option.Backwards), 1);
  assert.deepEqual(x.pair(out), [5, 1]);
  assert.equal(await find(digits, 0, 8, Option.Anchored), 0);
  assert.equal(await find(digits, 0, 2, 0), 0);
  const face = await x.f('_CFCharacterSetCreateWithCharactersInString', 0, await x.str('😀'));
  assert.equal(await find(face, 0, 8, 0), 1);
  assert.deepEqual(x.pair(out), [6, 2]);
});

test('CFStringFold folds a mutable string, and no language has hyphenation', async t => {
  const x = await setup(t), value = await x.f('_CFStringCreateMutableCopy', 0, 0, await x.str('ÉCOLE Ａ'));
  await x.f('_CFStringFold', value, 1 | 128 | 256, 0);
  assert.equal(await x.text(value), 'ecole a');
  assert.equal(await x.f('_CFStringIsHyphenationAvailableForLocale', await x.f('_CFLocaleCopyCurrent')), 0);
  assert.equal(await x.f('_CFStringGetHyphenationLocationBeforeIndex', value, 4, 0, 5, 0, 0, 0) | 0, -1);
});

test('a string over external characters shares the buffer of the app', async t => {
  const x = await setup(t), buffer = x.heap.zero(20), none = x.read(x.data('_kCFAllocatorNull'));
  const put = (at, text) => x.cpu.write(at, new Uint8Array(new Uint16Array([...text].map(c => c.charCodeAt(0))).buffer));
  const get = length => String.fromCharCode(...new Uint16Array(x.cpu.read(buffer, length * 2).slice().buffer));
  put(buffer, 'hello');
  const value = await x.f('_CFStringCreateMutableWithExternalCharactersNoCopy', 0, buffer, 5, 10, none);
  assert.equal(await x.f('_CFStringGetCharactersPtr', value), buffer);
  assert.equal(await x.text(value), 'hello');
  put(buffer, 'j');
  assert.equal(await x.f('_CFStringGetCharacterAtIndex', value, 0), 'j'.charCodeAt(0));
  await x.f('_CFStringAppend', value, await x.str('!!'));
  assert.equal(get(7), 'jello!!');
  assert.equal(await x.text(value), 'jello!!');
  await x.f('_CFStringAppend', value, await x.str('????'));
  assert.equal(await x.text(value), 'jello!!????');
  assert.notEqual(await x.f('_CFStringGetCharactersPtr', value), buffer);
  put(buffer, 'new');
  await x.f('_CFStringSetExternalCharactersNoCopy', value, buffer, 3, 10);
  assert.equal(await x.text(value), 'new');
  await x.f('_CFRelease', value);
  assert.ok(x.heap.live.has(buffer), 'kCFAllocatorNull leaves the buffer alone');
});

test('CFShowStr logs what a string is made of', async t => {
  const logs = [], x = await setup(t, {diagnostic: (_level, _source, message) => logs.push(message)});
  await x.f('_CFShowStr', await x.str('abc'));
  assert.deepEqual(logs, ['Length 3\nMutable 0\nContents abc']);
});

test('CFString converts between encodings and Windows code pages', async t => {
  const x = await setup(t), page = encoding => x.f('_CFStringConvertEncodingToWindowsCodepage', encoding), encoding = value => x.f('_CFStringConvertWindowsCodepageToEncoding', value);
  assert.deepEqual([await page(0x0500), await page(0x08000100), await page(0x0a01), await page(0x041b)], [1252, 65001, 932, 866]);
  assert.deepEqual([await encoding(1252), await encoding(65001), await encoding(932), await encoding(437)], [0x0500, 0x08000100, 0x0420, 0x0400]);
  assert.deepEqual([await page(0x7777) >>> 0, await encoding(1) >>> 0], [0xffffffff, 0xffffffff]);
});
