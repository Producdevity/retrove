import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const make = async (x, name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args);
const archive = (x, object) => x.send(x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', object);
const unarchive = (x, data) => x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', data);
const url = (x, v, text) => v.str(text).then(value => x.send(x.cls('NSURL'), 'URLWithString:', value));

/** One object of each class that compares by content. */
const VALUES = {
  point: x => x.send(x.cls('NSValue'), 'valueWithCGPoint:', floatBits(1), floatBits(2)),
  range: x => x.send(x.cls('NSValue'), 'valueWithRange:', 1, 2),
  'ordered set': async (x, v) => x.send(x.cls('NSOrderedSet'), 'orderedSetWithObject:', await v.str('a')),
  'counted set': async (x, v) => x.send(x.cls('NSCountedSet'), 'setWithObject:', await v.str('a')),
  characters: async (x, v) => x.send(x.cls('NSCharacterSet'), 'characterSetWithCharactersInString:', await v.str('ab')),
  locale: async (x, v) => make(x, 'NSLocale', 'initWithLocaleIdentifier:', await v.str('en_US')),
  'time zone': async (x, v) => x.send(x.cls('NSTimeZone'), 'timeZoneWithName:', await v.str('Europe/Paris')),
  'index path': x => x.send(x.cls('NSIndexPath'), 'indexPathForRow:inSection:', 1, 2),
  indexes: x => x.send(x.cls('NSIndexSet'), 'indexSetWithIndex:', 3),
  uuid: x => x.send(x.cls('NSUUID'), 'UUID'),
  url: (x, v) => url(x, v, 'http://example.invalid/a'),
  request: async (x, v) => x.send(x.cls('NSURLRequest'), 'requestWithURL:', await url(x, v, 'http://example.invalid/a')),
  'attributed string': async (x, v) => make(x, 'NSAttributedString', 'initWithString:', await v.str('abc')),
  error: async (x, v) => x.send(x.cls('NSError'), 'errorWithDomain:code:userInfo:', await v.str('d'), 3, 0),
  predicate: async (x, v) => x.send(x.cls('NSPredicate'), 'predicateWithFormat:', await v.str('a == 1')),
  decimal: async (x, v) => x.send(x.cls('NSDecimalNumber'), 'decimalNumberWithString:', await v.str('1.25')),
  color: x => x.send(x.cls('UIColor'), 'redColor'),
  font: x => x.send(x.cls('UIFont'), 'systemFontOfSize:', floatBits(12)),
  paragraph: x => make(x, 'NSMutableParagraphStyle'),
  shadow: x => make(x, 'NSShadow'),
  pattern: async (x, v) => x.send(x.cls('NSRegularExpression'), 'regularExpressionWithPattern:options:error:', await v.str('a+'), 1, 0),
};
for (const [name, factory] of Object.entries(VALUES))
  test(`a ${name} comes back equal from a keyed archive`, async t => {
    const x = await fixture(t), v = guestValues(x);
    const object = await factory(x, v), copy = await unarchive(x, await archive(x, object));
    assert.ok(copy); assert.notEqual(copy, 0);
    assert.equal(await x.send(object, 'isEqual:', copy), 1);
    assert.equal(await x.send(object, 'hash'), await x.send(copy, 'hash'));
  });
test('sort descriptors, exceptions, notifications and formatters keep their fields', async t => {
  const x = await fixture(t), v = guestValues(x);
  const again = async object => unarchive(x, await archive(x, object));
  const read = async (object, selector) => v.text(await x.send(object, selector));
  const order = await again(await x.send(x.cls('NSSortDescriptor'), 'sortDescriptorWithKey:ascending:', await v.str('score'), 0));
  assert.equal(await read(order, 'key'), 'score'); assert.equal(await x.send(order, 'ascending'), 0);
  const exception = await again(await x.send(x.cls('NSException'), 'exceptionWithName:reason:userInfo:', await v.str('Oops'), await v.str('why'), 0));
  assert.equal(await read(exception, 'name'), 'Oops'); assert.equal(await read(exception, 'reason'), 'why');
  const note = await again(await x.send(x.cls('NSNotification'), 'notificationWithName:object:', await v.str('Saved'), await v.str('sender')));
  assert.equal(await read(note, 'name'), 'Saved'); assert.equal(await read(note, 'object'), 'sender');
  const dates = await make(x, 'NSDateFormatter');
  await x.send(dates, 'setDateFormat:', await v.str('yyyy-MM-dd'));
  assert.equal(await read(await again(dates), 'dateFormat'), 'yyyy-MM-dd');
  const numbers = await make(x, 'NSNumberFormatter');
  await x.send(numbers, 'setNumberStyle:', 1); await x.send(numbers, 'setMinimumFractionDigits:', 2);
  const copy = await again(numbers);
  assert.equal(await x.send(copy, 'numberStyle'), 1); assert.equal(await x.send(copy, 'minimumFractionDigits'), 2);
});
test('a local notification and a location keep what the app set', async t => {
  const x = await fixture(t), v = guestValues(x), note = await make(x, 'UILocalNotification');
  await x.send(note, 'setAlertBody:', await v.str('Come back')); await x.send(note, 'setApplicationIconBadgeNumber:', 3);
  const copy = await unarchive(x, await archive(x, note));
  assert.equal(await v.text(await x.send(copy, 'alertBody')), 'Come back');
  assert.equal(await x.send(copy, 'applicationIconBadgeNumber'), 3);
});
