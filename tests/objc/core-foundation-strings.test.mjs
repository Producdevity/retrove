import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt} from '../../src/runtime/ios/abi/scalars.ts';

const UTF8 = 0x08000100, UNICODE = 0x0100, ASCII = 0x0600, CASELESS = 1, BACKWARDS = 4, ANCHORED = 8, NOT_FOUND = 0xffffffff;
async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x)};
}

test('CFString searches report CFRange results, honor options and refuse bad ranges', async t => {
  const x = await setup(t), text = await x.str('Hello hello HELLO');
  const range = at => [x.read(at), x.read(at + 4)];
  const find = async (needle, flags) => { const out = x.heap.zero(8); await x.f('_CFStringFind', out, text, await x.str(needle), flags); return range(out); };
  assert.deepEqual(await find('hello', 0), [6, 5]);
  assert.deepEqual(await find('hello', CASELESS), [0, 5]);
  assert.deepEqual(await find('hello', CASELESS | BACKWARDS), [12, 5]);
  assert.deepEqual(await find('HELLO', ANCHORED), [NOT_FOUND, 0]);
  assert.deepEqual(await find('Hello', ANCHORED), [0, 5]);
  assert.deepEqual(await find('zzz', 0), [NOT_FOUND, 0]);
  const out = x.heap.zero(8);
  assert.equal(await x.f('_CFStringFindWithOptions', text, await x.str('LLO'), 3, 14, CASELESS, out), 1);
  assert.deepEqual(range(out), [8, 3]);
  assert.equal(await x.f('_CFStringFindWithOptions', text, await x.str('Hello'), 1, 16, 0, 0), 0);
  assert.throws(() => x.f('_CFStringFindWithOptions', text, text, 10, 99, 0, 0));
  assert.equal(await x.f('_CFStringCompareWithOptions', text, await x.str('ello'), 1, 4, 0), 0);
  assert.equal(await x.f('_CFStringCompareWithOptions', text, await x.str('ELLO'), 1, 4, CASELESS), 0);
});

test('CFString formatting accepts a va_list and creates text from bytes and components', async t => {
  const x = await setup(t);
  const args = x.heap.zero(12), word = await x.str('three');
  x.write(args, 42); x.write(args + 4, word);
  const formatted = await x.f('_CFStringCreateWithFormatAndArguments', 0, 0, await x.str('%d:%@'), args);
  assert.equal(await x.text(formatted), '42:three');
  const target = await x.f('_CFStringCreateMutableCopy', 0, 0, await x.str('>'));
  await x.f('_CFStringAppendFormatAndArguments', target, 0, await x.str('%d:%@'), args);
  assert.equal(await x.text(target), '>42:three');

  const bytes = x.heap.string('café');
  const decoded = await x.f('_CFStringCreateWithBytes', 0, bytes, 5, UTF8, 0);
  assert.equal(await x.text(decoded), 'café');
  assert.equal(await x.f('_CFStringCreateWithBytes', 0, bytes, 5, ASCII, 0), 0);
  const parts = await x.array([await x.str('a'), await x.str('b'), await x.str('c')]);
  assert.equal(await x.text(await x.f('_CFStringCreateByCombiningStrings', 0, parts, await x.str(', '))), 'a, b, c');
  assert.equal(await x.f('_CFStringGetCharacterAtIndex', decoded, 3), 0xe9);
  assert.throws(() => x.f('_CFStringGetCharacterAtIndex', decoded, 4));
});

test('CFStringGetBytes converts a range, reports sizes and honors the loss byte', async t => {
  const x = await setup(t), text = await x.str('aé中');
  const used = x.heap.zero(4), buffer = x.heap.zero(16);
  assert.equal(await x.f('_CFStringGetBytes', text, 0, 3, UTF8, 0, 0, 0, 0, used), 3);
  assert.equal(x.read(used), 6);
  assert.equal(await x.f('_CFStringGetBytes', text, 0, 3, UTF8, 0, 0, buffer, 4, used), 2);
  assert.equal(x.read(used), 3);
  assert.deepEqual([...x.cpu.read(buffer, 3)], [0x61, 0xc3, 0xa9]);
  assert.equal(await x.f('_CFStringGetBytes', text, 0, 3, ASCII, 0x3f, 0, buffer, 16, used), 3);
  assert.deepEqual([...x.cpu.read(buffer, 3)], [0x61, 0x3f, 0x3f]);
  assert.equal(await x.f('_CFStringGetBytes', text, 0, 3, ASCII, 0, 0, buffer, 16, used), 1);
  assert.equal(await x.f('_CFStringGetBytes', text, 0, 1, UNICODE, 0, 1, buffer, 16, used), 1);
  assert.deepEqual([...x.cpu.read(buffer, 4)], [0xff, 0xfe, 0x61, 0]);
  const chars = x.heap.zero(8);
  await x.f('_CFStringGetCharacters', text, 1, 2, chars);
  assert.deepEqual([...x.cpu.read(chars, 4)], [0xe9, 0, 0x2d, 0x4e]);
});

test('CFString edits rewrite mutable strings in place', async t => {
  const x = await setup(t), fresh = async value => x.f('_CFStringCreateMutableCopy', 0, 0, await x.str(value));
  const word = await fresh('hello world');
  await x.f('_CFStringReplace', word, 0, 5, await x.str('HOWDY'));
  await x.f('_CFStringInsert', word, 5, await x.str(','));
  assert.equal(await x.text(word), 'HOWDY, world');
  await x.f('_CFStringDelete', word, 5, 1);
  assert.throws(() => x.f('_CFStringDelete', word, 8, 99));
  assert.equal(await x.f('_CFStringFindAndReplace', word, await x.str('o'), await x.str('0'), 0, 11, CASELESS), 2);
  assert.equal(await x.text(word), 'H0WDY w0rld');
  await x.f('_CFStringUppercase', word, 0);
  assert.equal(await x.text(word), 'H0WDY W0RLD');
  await x.f('_CFStringLowercase', word, 0);
  await x.f('_CFStringCapitalize', word, 0);
  assert.equal(await x.text(word), 'H0wdy W0rld');
  const padded = await fresh('ab');
  await x.f('_CFStringPad', padded, await x.str('xy'), 5, 1);
  assert.equal(await x.text(padded), 'abyxy');
  await x.f('_CFStringPad', padded, 0, 2, 0);
  assert.equal(await x.text(padded), 'ab');
  const trimmed = await fresh('--a--');
  await x.f('_CFStringTrim', trimmed, await x.str('-'));
  assert.equal(await x.text(trimmed), 'a');
  await x.f('_CFStringAppendCString', trimmed, x.heap.string('bc'), UTF8);
  await x.f('_CFStringReplaceAll', word, trimmed);
  assert.equal(await x.text(word), 'abc');
});

test('CFString numbers and encoding queries', async t => {
  const x = await setup(t), double = async value => doubleFromBigInt(await x.f('_CFStringGetDoubleValue', await x.str(value)));
  assert.deepEqual([await double(' -12.5e1xyz'), await double('.5'), await double('abc'), await double('7.')], [-125, 0.5, 0, 7]);
  assert.equal(await x.f('_CFStringGetFastestEncoding', await x.str('plain')), 0);
  assert.equal(await x.f('_CFStringGetFastestEncoding', await x.str('café')), UNICODE);
  assert.equal(await x.f('_CFStringIsEncodingAvailable', UTF8), 1);
  assert.equal(await x.f('_CFStringIsEncodingAvailable', 0x0600), 1);
  assert.equal(await x.f('_CFStringIsEncodingAvailable', 0x0632), 1);
  assert.equal(await x.f('_CFStringIsEncodingAvailable', 0x0bff), 0);
});
