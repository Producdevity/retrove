import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const DECIMAL_DIGIT = 4, LETTER = 5, WHITESPACE = 2;
async function setup(t) {
  const x = await fixture(t);
  const values = guestValues(x);
  const range = (location, length) => [location, length];
  const member = (set, code) => x.f('_CFCharacterSetIsCharacterMember', set, code);
  const long = (set, code) => x.f('_CFCharacterSetIsLongCharacterMember', set, code);
  return {...x, ...values, range, member, long};
}

test('predefined character sets answer membership and are shared', async t => {
  const x = await setup(t);
  const digits = await x.f('_CFCharacterSetGetPredefined', DECIMAL_DIGIT);
  assert.equal(await x.f('_CFCharacterSetGetPredefined', DECIMAL_DIGIT), digits);
  assert.equal(await x.f('_CFGetTypeID', digits), await x.f('_CFCharacterSetGetTypeID'));
  assert.equal(await x.member(digits, 0x37), 1);
  assert.equal(await x.member(digits, 0x61), 0);
  const letters = await x.f('_CFCharacterSetGetPredefined', LETTER);
  assert.equal(await x.member(letters, 0x61), 1);
  assert.equal(await x.member(await x.f('_CFCharacterSetGetPredefined', WHITESPACE), 0x20), 1);
  assert.equal(await x.f('_CFCharacterSetGetPredefined', 99), 0);
});

test('creation from a range or a string reports membership including long characters', async t => {
  const x = await setup(t);
  const letters = await x.f('_CFCharacterSetCreateWithCharactersInRange', 0, 0x61, 3);
  assert.equal(await x.member(letters, 0x62), 1);
  assert.equal(await x.member(letters, 0x64), 0);
  const emoji = await x.f('_CFCharacterSetCreateWithCharactersInRange', 0, 0x1f600, 4);
  assert.equal(await x.long(emoji, 0x1f601), 1);
  assert.equal(await x.long(emoji, 0x1f604), 0);
  assert.equal(await x.f('_CFCharacterSetHasMemberInPlane', emoji, 1), 1);
  assert.equal(await x.f('_CFCharacterSetHasMemberInPlane', emoji, 0), 0);
  const text = await x.f('_CFCharacterSetCreateWithCharactersInString', 0, await x.str('xyz'));
  assert.equal(await x.member(text, 0x79), 1);
  assert.equal(await x.member(text, 0x61), 0);
});

test('mutable character sets change membership through add, remove, union, intersect and invert', async t => {
  const x = await setup(t);
  const set = await x.f('_CFCharacterSetCreateMutable', 0);
  assert.equal(await x.member(set, 0x61), 0);
  await x.f('_CFCharacterSetAddCharactersInRange', set, 0x61, 5);
  await x.f('_CFCharacterSetAddCharactersInString', set, await x.str('XY'));
  assert.deepEqual([await x.member(set, 0x63), await x.member(set, 0x58), await x.member(set, 0x7a)], [1, 1, 0]);
  await x.f('_CFCharacterSetRemoveCharactersInRange', set, 0x62, 2);
  await x.f('_CFCharacterSetRemoveCharactersInString', set, await x.str('X'));
  assert.deepEqual([await x.member(set, 0x62), await x.member(set, 0x65), await x.member(set, 0x58), await x.member(set, 0x59)], [0, 1, 0, 1]);
  await x.f('_CFCharacterSetUnion', set, await x.f('_CFCharacterSetGetPredefined', DECIMAL_DIGIT));
  assert.equal(await x.member(set, 0x35), 1);
  await x.f('_CFCharacterSetIntersect', set, await x.f('_CFCharacterSetCreateWithCharactersInRange', 0, 0x30, 10));
  assert.deepEqual([await x.member(set, 0x35), await x.member(set, 0x61), await x.member(set, 0x59)], [1, 0, 0]);
  await x.f('_CFCharacterSetInvert', set);
  assert.deepEqual([await x.member(set, 0x35), await x.member(set, 0x61)], [0, 1]);
});

test('copies are independent and inverted sets flip membership', async t => {
  const x = await setup(t);
  const original = await x.f('_CFCharacterSetCreateWithCharactersInString', 0, await x.str('ab'));
  const inverted = await x.f('_CFCharacterSetCreateInvertedSet', 0, original);
  assert.deepEqual([await x.member(inverted, 0x61), await x.member(inverted, 0x63)], [0, 1]);
  const copy = await x.f('_CFCharacterSetCreateMutableCopy', 0, original);
  await x.f('_CFCharacterSetAddCharactersInString', copy, await x.str('c'));
  assert.deepEqual([await x.member(copy, 0x63), await x.member(original, 0x63)], [1, 0]);
  assert.equal(await x.f('_CFCharacterSetIsSupersetOfSet', copy, original), 1);
  assert.equal(await x.f('_CFCharacterSetIsSupersetOfSet', original, copy), 0);
  const frozen = await x.f('_CFCharacterSetCreateCopy', 0, copy);
  await x.f('_CFCharacterSetAddCharactersInString', copy, await x.str('d'));
  assert.deepEqual([await x.member(copy, 0x64), await x.member(frozen, 0x64)], [1, 0]);
});

test('bitmap representations round trip, including members outside the first plane', async t => {
  const x = await setup(t);
  const set = await x.f('_CFCharacterSetCreateMutable', 0);
  await x.f('_CFCharacterSetAddCharactersInRange', set, 0x41, 26);
  await x.f('_CFCharacterSetAddCharactersInRange', set, 0x1f600, 2);
  const data = await x.f('_CFCharacterSetCreateBitmapRepresentation', 0, set);
  assert.equal(await x.f('_CFDataGetLength', data), 8192 + 1 + 8192);
  const bytes = x.bytes(await x.f('_CFDataGetBytePtr', data), 8192 + 1);
  assert.equal(bytes[0x41 >> 3], 0xfe);
  assert.equal(bytes[8192], 1);
  const copy = await x.f('_CFCharacterSetCreateWithBitmapRepresentation', 0, data);
  assert.deepEqual([await x.member(copy, 0x41), await x.member(copy, 0x5a), await x.member(copy, 0x5b), await x.member(copy, 0x61)], [1, 1, 0, 0]);
  assert.deepEqual([await x.long(copy, 0x1f600), await x.long(copy, 0x1f601), await x.long(copy, 0x1f602)], [1, 1, 0]);
});
