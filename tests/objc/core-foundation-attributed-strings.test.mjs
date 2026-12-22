import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function setup(t) {
  const x = await fixture(t);
  const values = guestValues(x);
  const attributes = async (name, value) =>
    x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', value, await values.str(name));
  const pair = (at = 0) => at || x.heap.zero(8);
  const readRange = at => [x.read(at), x.read(at + 4)];
  return {...x, ...values, attributes, pair, readRange};
}

test('CFAttributedString is created with attributes and reports its string, length and attributes', async t => {
  const x = await setup(t), bold = await x.number(1), dictionary = await x.attributes('Bold', bold);
  const string = await x.f('_CFAttributedStringCreate', 0, await x.str('Hello'), dictionary);
  assert.equal(await x.f('_CFGetTypeID', string), await x.f('_CFAttributedStringGetTypeID'));
  assert.equal(await x.f('_CFAttributedStringGetLength', string), 5);
  assert.equal(await x.text(await x.f('_CFAttributedStringGetString', string)), 'Hello');
  const range = x.pair(), name = await x.str('Bold');
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 2, name, range), bold);
  assert.deepEqual(x.readRange(range), [0, 5]);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 2, await x.str('Missing'), range), 0);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 9, name, range), 0);
  const found = await x.f('_CFAttributedStringGetAttributes', string, 0, range);
  assert.equal(await x.send(found, 'objectForKey:', name), bold);
});

test('mutable attributed strings keep attribute ranges through replace, set and remove', async t => {
  const x = await setup(t), name = await x.str('Style'), value = await x.number(7);
  const string = await x.f('_CFAttributedStringCreateMutable', 0, 0);
  await x.f('_CFAttributedStringBeginEditing', string);
  await x.f('_CFAttributedStringReplaceString', string, 0, 0, await x.str('abcdef'));
  await x.f('_CFAttributedStringSetAttribute', string, 1, 3, name, value);
  await x.f('_CFAttributedStringEndEditing', string);
  const range = x.pair();
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 2, name, range), value);
  assert.deepEqual(x.readRange(range), [1, 3]);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 0, name, range), 0);
  assert.deepEqual(x.readRange(range), [0, 1]);
  await x.f('_CFAttributedStringReplaceString', string, 2, 1, await x.str('XYZ'));
  assert.equal(await x.f('_CFAttributedStringGetLength', string), 8);
  assert.equal(await x.text(await x.f('_CFAttributedStringGetString', string)), 'abXYZdef');
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 4, name, range), value);
  assert.deepEqual(x.readRange(range), [1, 5]);
  await x.f('_CFAttributedStringRemoveAttribute', string, 0, 3, name);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 2, name, range), 0);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 4, name, range), value);
  assert.deepEqual(x.readRange(range), [3, 3]);
  const other = await x.attributes('Other', await x.number(1));
  await x.f('_CFAttributedStringSetAttributes', string, 0, 8, other, 1);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 4, name, range), 0);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 4, await x.str('Other'), range) !== 0, true);
});

test('longest effective ranges merge runs and stay inside the requested range', async t => {
  const x = await setup(t), name = await x.str('Kind'), value = await x.number(3);
  const string = await x.f('_CFAttributedStringCreateMutable', 0, 0);
  await x.f('_CFAttributedStringReplaceString', string, 0, 0, await x.str('0123456789'));
  await x.f('_CFAttributedStringSetAttribute', string, 2, 3, name, value);
  await x.f('_CFAttributedStringSetAttribute', string, 5, 3, await x.str('Other'), await x.number(1));
  await x.f('_CFAttributedStringSetAttribute', string, 5, 3, name, value);
  const out = x.pair();
  assert.equal(await x.f('_CFAttributedStringGetAttributeAndLongestEffectiveRange', string, 3, name, 0, 10, out), value);
  assert.deepEqual(x.readRange(out), [2, 6]);
  assert.equal(await x.f('_CFAttributedStringGetAttributeAndLongestEffectiveRange', string, 3, name, 3, 3, out), value);
  assert.deepEqual(x.readRange(out), [3, 3]);
  const attributes = await x.f('_CFAttributedStringGetAttributesAndLongestEffectiveRange', string, 6, 0, 10, out);
  assert.deepEqual(x.readRange(out), [5, 3]);
  assert.equal(await x.send(attributes, 'objectForKey:', name), value);
});

test('copies, mutable copies and substrings are independent of the source', async t => {
  const x = await setup(t), name = await x.str('Tag'), value = await x.number(9);
  const source = await x.f('_CFAttributedStringCreateMutable', 0, 0);
  await x.f('_CFAttributedStringReplaceString', source, 0, 0, await x.str('abcdef'));
  await x.f('_CFAttributedStringSetAttribute', source, 2, 2, name, value);
  const copy = await x.f('_CFAttributedStringCreateCopy', 0, source);
  const mutable = await x.f('_CFAttributedStringCreateMutableCopy', 0, 0, source);
  const part = await x.f('_CFAttributedStringCreateWithSubstring', 0, source, 1, 4);
  await x.f('_CFAttributedStringReplaceString', source, 0, 6, await x.str('z'));
  assert.equal(await x.f('_CFAttributedStringGetLength', copy), 6);
  assert.equal(await x.f('_CFAttributedStringGetLength', mutable), 6);
  assert.equal(await x.text(await x.f('_CFAttributedStringGetString', part)), 'bcde');
  const range = x.pair();
  assert.equal(await x.f('_CFAttributedStringGetAttribute', part, 1, name, range), value);
  assert.deepEqual(x.readRange(range), [1, 2]);
  await x.f('_CFAttributedStringReplaceString', mutable, 0, 1, await x.str('Q'));
  assert.equal(await x.text(await x.f('_CFAttributedStringGetString', copy)), 'abcdef');
  const replacement = await x.f('_CFAttributedStringCreate', 0, await x.str('ZZ'), await x.attributes('Tag', value));
  await x.f('_CFAttributedStringReplaceAttributedString', mutable, 4, 2, replacement);
  assert.equal(await x.text(await x.f('_CFAttributedStringGetString', mutable)), 'QbcdZZ');
  assert.equal(await x.f('_CFAttributedStringGetAttribute', mutable, 5, name, range), value);
  assert.deepEqual(x.readRange(range), [2, 4]);
});

test('the mutable string of an attributed string edits it in place and follows its own edits', async t => {
  const x = await setup(t), bold = await x.number(1), name = await x.str('Bold'), range = x.pair();
  const string = await x.f('_CFAttributedStringCreateMutable', 0, 0);
  await x.f('_CFAttributedStringReplaceString', string, 0, 0, await x.str('one two three'));
  await x.f('_CFAttributedStringSetAttribute', string, 4, 3, name, bold);
  const characters = await x.f('_CFAttributedStringGetMutableString', string);
  assert.equal(await x.send(string, 'mutableString'), characters);
  assert.equal(await x.text(characters), 'one two three');
  await x.send(characters, 'replaceCharactersInRange:withString:', 0, 3, await x.str('first'));
  await x.f('_CFStringAppend', characters, await x.str('!'));
  assert.equal(await x.text(await x.send(string, 'string')), 'first two three!');
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 6, name, range), bold);
  assert.deepEqual(x.readRange(range), [6, 3]);
  await x.send(characters, 'insertString:atIndex:', await x.str('wenty-t'), 7);
  assert.equal(await x.f('_CFAttributedStringGetAttribute', string, 12, name, range), bold);
  assert.deepEqual(x.readRange(range), [6, 10]);
  await x.send(string, 'deleteCharactersInRange:', 0, 6);
  assert.equal(await x.text(characters), 'twenty-two three!');
  await x.send(characters, 'retain');
  await x.f('_CFRelease', string);
  await x.f('_CFStringAppend', characters, await x.str('?'));
  assert.equal(await x.text(characters), 'twenty-two three!?');
});
