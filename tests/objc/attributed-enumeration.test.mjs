import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Guest = {Block: 0x7011, String: 0x7031, Attributes: 0x7041, Replace: 0x7051, SetAttributes: 0x7061};
const setup = async t => {
  const seen = [], hooks = new Map();
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Block) seen.push(args.slice(1));
    return (await hooks.get(pc)?.(args)) ?? 0;
  });
  const values = guestValues(x), block = x.heap.zero(20);
  x.write(block + 12, Guest.Block);
  const mutable = async text => x.send(await x.send(x.cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await values.str(text));
  return {...x, ...values, x, seen, hooks, block, mutable};
};

test('attributes are enumerated run by run, forwards, backwards and until stopped', async t => {
  const {send, str, seen, hooks, block, mutable, write, texts} = await setup(t);
  const string = await mutable('abcdefgh'), name = await str('Mark'), value = await str('on');
  await send(string, 'addAttribute:value:range:', name, value, 2, 3);
  await send(string, 'addAttribute:value:range:', await str('Other'), value, 3, 1);
  await send(string, 'enumerateAttribute:inRange:options:usingBlock:', name, 1, 6, 0, block);
  assert.deepEqual(seen.map(args => args.slice(0, 3)), [[0, 1, 1], [value, 2, 3], [0, 5, 2]]);
  seen.length = 0;
  await send(string, 'enumerateAttribute:inRange:options:usingBlock:', name, 0, 8, 2, block);
  assert.deepEqual(seen.map(args => args[1]), [5, 2, 0]);
  seen.length = 0;
  const keys = [];
  hooks.set(Guest.Block, async args => {
    keys.push((await texts(await send(args[1], 'allKeys'))).sort());
    if (args[2] === 3) write(args[4], 1);
  });
  await send(string, 'enumerateAttributesInRange:options:usingBlock:', 0, 8, 0, block);
  assert.deepEqual(keys, [[], ['Mark'], ['Mark', 'Other']]);
  assert.deepEqual(seen.map(args => args.slice(1, 3)), [[0, 2], [2, 1], [3, 1]]);
  await assert.rejects(() => send(string, 'enumerateAttributesInRange:options:usingBlock:', 7, 2, 0, block), /NSRangeException|out of bounds/);
});

test('fixing attributes gives a paragraph one style and strips loose attachments', async t => {
  const {send, str, mutable, cls, x} = await setup(t);
  const string = await mutable('ab\ncd'), style = await send(await send(cls('NSMutableParagraphStyle'), 'alloc'), 'init');
  const paragraph = await str('NSParagraphStyle'), attachment = await str('NSAttachment');
  await send(string, 'addAttribute:value:range:', paragraph, style, 0, 1);
  await send(string, 'addAttribute:value:range:', paragraph, style, 4, 1);
  await send(string, 'addAttribute:value:range:', attachment, style, 3, 1);
  await send(string, 'fixAttributesInRange:', 0, 5);
  const at = (key, index) => send(string, 'attribute:atIndex:effectiveRange:', key, index, 0);
  assert.equal(await at(paragraph, 1), style);
  assert.equal(await at(paragraph, 2), style);
  assert.equal(await at(paragraph, 4), 0);
  assert.equal(await at(attachment, 3), 0);
});

test('a subclass that keeps its own text is read and changed through its primitives', async t => {
  const guest = await setup(t), {send, str, hooks, x, text, instance, install, cls, sel, mutable} = guest;
  const backing = await mutable('hello'), log = [];
  const klass = instance('Backed', [['string', Guest.String], ['attributesAtIndex:effectiveRange:', Guest.Attributes],
    ['replaceCharactersInRange:withString:', Guest.Replace], ['setAttributes:range:', Guest.SetAttributes]], [], cls('NSMutableAttributedString'));
  install({'__objc_classlist': [klass]});
  hooks.set(Guest.String, () => send(backing, 'string'));
  hooks.set(Guest.Attributes, args => send(backing, 'attributesAtIndex:effectiveRange:', args[2], args[3]));
  hooks.set(Guest.Replace, async args => { log.push('replace'); await send(backing, 'replaceCharactersInRange:withString:', ...args.slice(2, 5)); });
  hooks.set(Guest.SetAttributes, async args => { log.push('attributes'); await send(backing, 'setAttributes:range:', ...args.slice(2, 5)); });
  const string = await send(await send(klass, 'alloc'), 'init');
  assert.equal(await send(string, 'length'), 5);
  await send(string, 'addAttribute:value:range:', await str('Mark'), await str('on'), 1, 2);
  assert.deepEqual(log, ['attributes']);
  const range = x.heap.zero(8);
  assert.notEqual(await send(string, 'attribute:atIndex:effectiveRange:', await str('Mark'), 2, range), 0);
  assert.deepEqual([x.read(range), x.read(range + 4)], [1, 2]);
  await send(string, 'appendAttributedString:', await mutable(' you'));
  const copy = await send(string, 'copy');
  assert.equal(await text(await send(copy, 'string')), 'hello you');
});
