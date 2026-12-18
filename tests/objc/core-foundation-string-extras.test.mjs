import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const MAC_ROMAN = 0, LATIN1 = 0x0201, ASCII = 0x0600, UNICODE = 0x0100, UTF8 = 0x08000100, INVALID = 0xffffffff;
const DEALLOCATE = 0x220, INFO = 0x99;

async function setup(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([pc, ...args]); return 0; }, new Map());
  return {...x, ...guestValues(x), calls, data: name => x.objc.resolveData(name)};
}
const words = (x, values) => {
  const at = x.heap.zero(Math.max(values.length, 1) * 4);
  values.forEach((value, i) => x.write(at + i * 4, value));
  return at;
};
const bytes = text => new TextEncoder().encode(text);
const buffer = (x, data) => {
  const at = x.heap.zero(data.length + 1);
  x.cpu.write(at, data);
  return at;
};

test('CFStringGetLineBounds and GetParagraphBounds report line and paragraph extents', async t => {
  const x = await setup(t), string = await x.str('one\r\ntwo\nthree four end');
  const out = () => [x.heap.zero(4), x.heap.zero(4), x.heap.zero(4)];
  const read = slots => slots.map(slot => x.read(slot));
  let slots = out();
  await x.f('_CFStringGetLineBounds', string, 1, 0, ...slots);
  assert.deepEqual(read(slots), [0, 5, 3]);
  slots = out();
  await x.f('_CFStringGetLineBounds', string, 6, 0, ...slots);
  assert.deepEqual(read(slots), [5, 9, 8]);
  slots = out();
  await x.f('_CFStringGetLineBounds', string, 4, 0, ...slots);
  assert.deepEqual(read(slots), [0, 5, 3]);
  slots = out();
  await x.f('_CFStringGetLineBounds', string, 2, 6, ...slots);
  assert.deepEqual(read(slots), [0, 9, 8]);
  slots = out();
  await x.f('_CFStringGetLineBounds', string, 10, 0, ...slots);
  assert.deepEqual(read(slots), [9, 15, 14]);
  slots = out();
  await x.f('_CFStringGetParagraphBounds', string, 10, 0, ...slots);
  assert.deepEqual(read(slots), [9, 20, 19]);
  slots = out();
  await x.f('_CFStringGetParagraphBounds', string, 22, 0, ...slots);
  assert.deepEqual(read(slots), [20, 23, 23]);
  await x.f('_CFStringGetLineBounds', string, 0, 1, 0, 0, 0);
});

test('CFStringGetRangeOfComposedCharactersAtIndex keeps combining marks and surrogate pairs together', async t => {
  const x = await setup(t), string = await x.str('aé\u{1F600}z');
  const at = async index => {
    const out = x.heap.zero(8);
    await x.f('_CFStringGetRangeOfComposedCharactersAtIndex', out, string, index);
    return [x.read(out), x.read(out + 4)];
  };
  assert.deepEqual(await at(0), [0, 1]);
  assert.deepEqual(await at(2), [1, 2]);
  assert.deepEqual(await at(3), [3, 2]);
  assert.deepEqual(await at(5), [5, 1]);
});

test('CFString encoding queries describe the encodings that can convert', async t => {
  const x = await setup(t);
  assert.equal(await x.f('_CFStringGetSmallestEncoding', await x.str('plain')), MAC_ROMAN);
  assert.equal(await x.f('_CFStringGetSmallestEncoding', await x.str('café')), MAC_ROMAN);
  assert.equal(await x.f('_CFStringGetSmallestEncoding', await x.str('中')), UNICODE);
  assert.equal(await x.f('_CFStringGetMostCompatibleMacStringEncoding', LATIN1), MAC_ROMAN);
  assert.equal(await x.f('_CFStringGetMostCompatibleMacStringEncoding', UTF8), INVALID);
  assert.equal(await x.text(await x.f('_CFStringGetNameOfEncoding', UTF8)), 'Unicode (UTF-8)');
  assert.equal(await x.f('_CFStringGetNameOfEncoding', 0x7777), 0);
  const list = await x.f('_CFStringGetListOfAvailableEncodings');
  assert.equal(list, await x.f('_CFStringGetListOfAvailableEncodings'));
  const found = [];
  for (let at = list; x.read(at) !== INVALID; at += 4) found.push(x.read(at));
  assert.equal(found.includes(UTF8) && found.includes(ASCII) && found.includes(MAC_ROMAN), true);
  for (const encoding of found) assert.equal(await x.f('_CFStringIsEncodingAvailable', encoding), 1);
});

test('CFString file system representations and external representations round trip', async t => {
  const x = await setup(t), string = await x.str('café/中');
  const out = x.heap.zero(32);
  assert.equal(await x.f('_CFStringGetFileSystemRepresentation', string, out, 32), 1);
  assert.equal(x.read(out), x.read(buffer(x, bytes('café/中'))));
  assert.equal(await x.f('_CFStringGetFileSystemRepresentation', string, out, 4), 0);
  assert.equal(await x.f('_CFStringGetMaximumSizeOfFileSystemRepresentation', string) >= bytes('café/中').length + 1, true);
  const made = await x.f('_CFStringCreateWithFileSystemRepresentation', 0, buffer(x, bytes('café/中')));
  assert.equal(await x.text(made), 'café/中');
  assert.equal(await x.f('_CFStringCreateWithFileSystemRepresentation', 0, buffer(x, Uint8Array.of(0xff, 0xfe))), 0);

  const external = await x.f('_CFStringCreateExternalRepresentation', 0, await x.str('hié'), UNICODE, 0);
  const length = x.read(external + 8), data = x.read(external + 4);
  assert.deepEqual([...x.cpu.read(data, length)], [0xff, 0xfe, 0x68, 0, 0x69, 0, 0xe9, 0]);
  assert.equal(await x.text(await x.f('_CFStringCreateFromExternalRepresentation', 0, external, UNICODE)), 'hié');
  const lossy = await x.f('_CFStringCreateExternalRepresentation', 0, await x.str('a中'), ASCII, 0x3f);
  assert.deepEqual([...x.cpu.read(x.read(lossy + 4), x.read(lossy + 8))], [0x61, 0x3f]);
  assert.equal(await x.f('_CFStringCreateExternalRepresentation', 0, await x.str('a中'), ASCII, 0), 0);
});

test('CFString Pascal strings convert in both directions', async t => {
  const x = await setup(t);
  const pascal = buffer(x, Uint8Array.of(3, 0x61, 0x62, 0x63));
  assert.equal(await x.text(await x.f('_CFStringCreateWithPascalString', 0, pascal, MAC_ROMAN)), 'abc');
  const out = x.heap.zero(8);
  assert.equal(await x.f('_CFStringGetPascalString', await x.str('hey'), out, 8, MAC_ROMAN), 1);
  assert.deepEqual([...x.cpu.read(out, 4)], [3, 0x68, 0x65, 0x79]);
  assert.equal(await x.f('_CFStringGetPascalString', await x.str('hey'), out, 3, MAC_ROMAN), 0);
  assert.equal(await x.f('_CFStringGetPascalString', await x.str('x'.repeat(300)), x.heap.zero(400), 400, MAC_ROMAN), 0);
  assert.equal(await x.f('_CFStringGetPascalStringPtr', await x.str('hey'), MAC_ROMAN), 0);
  const mutable = await x.f('_CFStringCreateMutable', 0, 0);
  await x.f('_CFStringAppendCString', mutable, x.heap.string('ab'), UTF8);
  await x.f('_CFStringAppendPascalString', mutable, pascal, MAC_ROMAN);
  assert.equal(await x.text(mutable), 'ababc');
  const mac = buffer(x, Uint8Array.of(1, 0x8e));
  assert.equal(await x.text(await x.f('_CFStringCreateWithPascalString', 0, mac, MAC_ROMAN)), 'é');
  const back = x.heap.zero(4);
  assert.equal(await x.f('_CFStringGetPascalString', await x.str('é'), back, 4, MAC_ROMAN), 1);
  assert.deepEqual([...x.cpu.read(back, 2)], [1, 0x8e]);
});

test('CFString NoCopy creators copy the bytes and honour the deallocator', async t => {
  const x = await setup(t), nullAllocator = x.read(x.data('_kCFAllocatorNull'));
  const custom = await x.f('_CFAllocatorCreate', 0, words(x, [0, INFO, 0, 0, 0, 0, 0, DEALLOCATE, 0]));

  const kept = buffer(x, bytes('keep'));
  const keep = await x.f('_CFStringCreateWithCStringNoCopy', 0, kept, UTF8, nullAllocator);
  assert.equal(await x.text(keep), 'keep');
  assert.equal(x.heap.live.has(kept), true);
  assert.deepEqual(x.calls, []);

  const owned = buffer(x, bytes('owned'));
  const own = await x.f('_CFStringCreateWithBytesNoCopy', 0, owned, 5, UTF8, 0, custom);
  assert.equal(await x.text(own), 'owned');
  assert.deepEqual(x.calls.at(-1), [DEALLOCATE, owned, INFO]);

  const heaped = buffer(x, bytes('freed'));
  const freed = await x.f('_CFStringCreateWithCStringNoCopy', 0, heaped, ASCII, 0);
  assert.equal(x.heap.live.has(heaped), false);
  assert.equal(await x.text(freed), 'freed');

  const wide = buffer(x, Uint8Array.of(0x68, 0, 0x69, 0));
  const chars = await x.f('_CFStringCreateWithCharactersNoCopy', 0, wide, 2, custom);
  assert.equal(await x.text(chars), 'hi');
  assert.deepEqual(x.calls.at(-1), [DEALLOCATE, wide, INFO]);

  const pascal = buffer(x, Uint8Array.of(2, 0x6f, 0x6b));
  assert.equal(await x.text(await x.f('_CFStringCreateWithPascalStringNoCopy', 0, pascal, MAC_ROMAN, nullAllocator)), 'ok');
  assert.equal(x.heap.live.has(pascal), true);
  assert.equal(await x.f('_CFStringCreateWithBytesNoCopy', 0, buffer(x, Uint8Array.of(0xff)), 1, UTF8, 0, nullAllocator), 0);
  assert.equal(await x.f('_CFStringCreateWithCStringNoCopy', nullAllocator, buffer(x, bytes('x')), UTF8, nullAllocator), 0);
});
