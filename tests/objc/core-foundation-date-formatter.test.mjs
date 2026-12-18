import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleFromBits, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}
const symbol = (x, name) => x.read(x.data(`_${name}`));
const posix = async x => x.f('_CFLocaleCreate', 0, await x.str('en_US_POSIX'));
const zone = (x, seconds) => x.f('_CFTimeZoneCreateWithTimeIntervalFromGMT', 0, ...doubleWords(seconds));

test('CFDateFormatter formats and parses a fixed pattern in en_US_POSIX with a fixed zone', async t => {
  const x = await setup(t);
  const formatter = await x.f('_CFDateFormatterCreate', 0, await posix(x), 0, 0);
  await x.f('_CFDateFormatterSetFormat', formatter, await x.str('yyyy-MM-dd HH:mm:ss Z'));
  await x.f('_CFDateFormatterSetProperty', formatter, symbol(x, 'kCFDateFormatterTimeZone'), await zone(x, -28800));
  assert.equal(await x.text(await x.f('_CFDateFormatterGetFormat', formatter)), 'yyyy-MM-dd HH:mm:ss Z');
  const text = await x.f('_CFDateFormatterCreateStringWithAbsoluteTime', 0, formatter, ...doubleWords(0));
  assert.equal(await x.text(text), '2000-12-31 16:00:00 -0800');
  const date = await x.f('_CFDateFormatterCreateDateFromString', 0, formatter, text, 0);
  assert.equal(doubleFromBigInt(await x.f('_CFDateGetAbsoluteTime', date)), 0);
  const again = await x.f('_CFDateFormatterCreateStringWithDate', 0, formatter, date);
  assert.equal(await x.text(again), '2000-12-31 16:00:00 -0800');
  const range = x.heap.zero(8), at = x.heap.zero(8);
  x.write(range, 0); x.write(range + 4, 30);
  assert.equal(await x.f('_CFDateFormatterGetAbsoluteTimeFromString', formatter, await x.str('2001-03-04 05:06:07 -0800 trailing'), range, at), 1);
  assert.equal(x.read(range + 4), 25);
  assert.equal(doubleFromBits(x.read(at), x.read(at + 4)), Date.UTC(2001, 2, 4, 13, 6, 7) / 1000 - 978307200);
  assert.equal(await x.f('_CFDateFormatterCreateDateFromString', 0, formatter, await x.str('nonsense'), 0), 0);
  assert.equal(await x.f('_CFDateFormatterGetDateStyle', formatter), 0);
  assert.equal(await x.f('_CFGetTypeID', formatter), await x.f('_CFDateFormatterGetTypeID'));
});

test('CFDateFormatter styles derive a format that round trips and honor properties', async t => {
  const x = await setup(t);
  const locale = await x.f('_CFLocaleCreate', 0, await x.str('en_US'));
  const formatter = await x.f('_CFDateFormatterCreate', 0, locale, 3, 1);
  await x.f('_CFDateFormatterSetProperty', formatter, symbol(x, 'kCFDateFormatterTimeZone'), await zone(x, 0));
  assert.equal([await x.f('_CFDateFormatterGetDateStyle', formatter), await x.f('_CFDateFormatterGetTimeStyle', formatter)].join(), '3,1');
  assert.equal(await x.f('_CFDateFormatterGetLocale', formatter), locale);
  const pattern = await x.text(await x.f('_CFDateFormatterGetFormat', formatter));
  assert.match(pattern, /MMMM/);
  const text = await x.f('_CFDateFormatterCreateStringWithAbsoluteTime', 0, formatter, ...doubleWords(86400 * 62 + 3600 * 15 + 120));
  assert.match(await x.text(text), /^March 4, 2001 at 3:02/);
  const back = await x.f('_CFDateFormatterCreateDateFromString', 0, formatter, text, 0);
  assert.equal(doubleFromBigInt(await x.f('_CFDateGetAbsoluteTime', back)), 86400 * 62 + 3600 * 15 + 120);
  const lenient = symbol(x, 'kCFDateFormatterIsLenient');
  assert.equal(await x.f('_CFBooleanGetValue', await x.f('_CFDateFormatterCopyProperty', formatter, lenient)), 0);
  await x.f('_CFDateFormatterSetProperty', formatter, lenient, x.read(x.data('_kCFBooleanTrue')));
  assert.equal(await x.f('_CFBooleanGetValue', await x.f('_CFDateFormatterCopyProperty', formatter, lenient)), 1);
  const months = await x.f('_CFDateFormatterCopyProperty', formatter, symbol(x, 'kCFDateFormatterMonthSymbols'));
  assert.deepEqual((await x.texts(months)).slice(0, 2), ['January', 'February']);
  assert.equal(await x.text(await x.f('_CFDateFormatterCopyProperty', formatter, symbol(x, 'kCFDateFormatterCalendarName'))), 'gregorian');
  const named = await x.f('_CFDateFormatterCopyProperty', formatter, symbol(x, 'kCFDateFormatterTimeZone'));
  assert.equal(await x.text(await x.send(named, 'name')), 'GMT');
  await x.f('_CFDateFormatterSetFormat', formatter, await x.str('h a'));
  await x.f('_CFDateFormatterSetProperty', formatter, symbol(x, 'kCFDateFormatterPMSymbol'), await x.str('pm'));
  assert.equal(await x.text(await x.f('_CFDateFormatterCreateStringWithAbsoluteTime', 0, formatter, ...doubleWords(3600 * 15))), '3 pm');
  assert.equal(await x.f('_CFDateFormatterCopyProperty', formatter, await x.str('unknown')), 0);
});

test('CFDateFormatterCreateDateFormatFromTemplate resolves a skeleton for a locale', async t => {
  const x = await setup(t);
  const locale = await x.f('_CFLocaleCreate', 0, await x.str('en_US'));
  const make = async skeleton => x.text(await x.f('_CFDateFormatterCreateDateFormatFromTemplate', 0, await x.str(skeleton), 0, locale));
  assert.equal(await make('yMMMd'), 'MMM d, y');
  assert.equal(await make('yMMMMd'), 'MMMM d, y');
  assert.equal(await x.f('_CFDateFormatterCreateDateFormatFromTemplate', 0, 0, 0, locale), 0);
});
