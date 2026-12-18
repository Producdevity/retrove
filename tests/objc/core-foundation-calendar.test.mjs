import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleFromBits, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const DAY = 86400;
const Unit = {era: 2, year: 4, month: 8, day: 16, hour: 32, minute: 64, second: 128, weekday: 512};
const Flag = {years: 1, months: 2, days: 4, hours: 8, minutes: 16, seconds: 32};
async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}
const zone = (x, seconds) => x.f('_CFTimeZoneCreateWithTimeIntervalFromGMT', 0, ...doubleWords(seconds));
const gmtCalendar = async x => {
  const calendar = await x.f('_CFCalendarCreateWithIdentifier', 0, await x.str('gregorian'));
  await x.f('_CFCalendarSetTimeZone', calendar, await zone(x, 0));
  return calendar;
};
const utc = (y, m, d, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s) / 1000 - 978307200;
const range = x => { const out = x.heap.zero(8); return [out, () => [x.read(out) | 0, x.read(out + 4) | 0]]; };

test('CFCalendar identifies and configures a calendar', async t => {
  const x = await setup(t), calendar = await gmtCalendar(x);
  assert.equal(await x.text(await x.f('_CFCalendarGetIdentifier', calendar)), 'gregorian');
  assert.equal(await x.f('_CFGetTypeID', calendar), await x.f('_CFCalendarGetTypeID'));
  assert.equal(await x.f('_CFCalendarCreateWithIdentifier', 0, await x.str('hebrew')), 0);
  assert.equal(await x.text(await x.f('_CFCalendarGetIdentifier', await x.f('_CFCalendarCopyCurrent'))), 'gregorian');
  await x.f('_CFCalendarSetFirstWeekday', calendar, 2);
  await x.f('_CFCalendarSetMinimumDaysInFirstWeek', calendar, 4);
  assert.deepEqual([await x.f('_CFCalendarGetFirstWeekday', calendar), await x.f('_CFCalendarGetMinimumDaysInFirstWeek', calendar)], [2, 4]);
  assert.equal(await x.text(await x.send(await x.f('_CFCalendarCopyTimeZone', calendar), 'name')), 'GMT');
  const locale = await x.f('_CFLocaleCreate', 0, await x.str('fr_FR'));
  await x.f('_CFCalendarSetLocale', calendar, locale);
  assert.equal(await x.f('_CFCalendarCopyLocale', calendar), locale);
});

test('CFCalendar composes, decomposes, adds and differences components', async t => {
  const x = await setup(t), calendar = await gmtCalendar(x), at = x.heap.zero(8);
  assert.equal(await x.f('_CFCalendarComposeAbsoluteTime', calendar, at, await x.str('yMdHms'), 2024, 2, 29, 12, 30, 15), 1);
  assert.equal(doubleFromBits(x.read(at), x.read(at + 4)), utc(2024, 2, 29, 12, 30, 15));
  const out = x.heap.zero(24), pointers = [0, 4, 8, 12, 16, 20].map(offset => out + offset);
  assert.equal(await x.f('_CFCalendarDecomposeAbsoluteTime', calendar, ...doubleWords(utc(2024, 2, 29, 12, 30, 15)), await x.str('yMdHms'), ...pointers), 1);
  assert.deepEqual(pointers.map(p => x.read(p)), [2024, 2, 29, 12, 30, 15]);
  assert.equal(await x.f('_CFCalendarComposeAbsoluteTime', calendar, at, await x.str('q'), 1), 0);
  x.write(at, doubleWords(utc(2023, 1, 31))[0]); x.write(at + 4, doubleWords(utc(2023, 1, 31))[1]);
  assert.equal(await x.f('_CFCalendarAddComponents', calendar, at, 0, await x.str('Md'), 1, 1), 1);
  assert.equal(doubleFromBits(x.read(at), x.read(at + 4)), utc(2023, 3, 1));
  const diff = x.heap.zero(12);
  assert.equal(await x.f('_CFCalendarGetComponentDifference', calendar, ...doubleWords(utc(2000, 1, 1)), ...doubleWords(utc(2024, 6, 2)), 0, await x.str('yMd'), diff, diff + 4, diff + 8), 1);
  assert.deepEqual([x.read(diff), x.read(diff + 4), x.read(diff + 8)], [24, 5, 1]);
});

test('CFCalendar answers range, ordinality and time range queries', async t => {
  const x = await setup(t), calendar = await gmtCalendar(x);
  const [out, read] = range(x);
  const february = utc(2024, 2, 15, 6);
  await x.f('_CFCalendarGetRangeOfUnit', out, calendar, Unit.day, Unit.month, ...doubleWords(february));
  assert.deepEqual(read(), [1, 29]);
  await x.f('_CFCalendarGetMaximumRangeOfUnit', out, calendar, Unit.day);
  assert.deepEqual(read(), [1, 31]);
  await x.f('_CFCalendarGetMinimumRangeOfUnit', out, calendar, Unit.day);
  assert.deepEqual(read(), [1, 28]);
  await x.f('_CFCalendarGetRangeOfUnit', out, calendar, Unit.day, Unit.era, ...doubleWords(february));
  assert.equal(read()[0] > 0 || read()[0] === -1, true);
  assert.equal(await x.f('_CFCalendarGetOrdinalityOfUnit', calendar, Unit.day, Unit.month, ...doubleWords(february)), 15);
  const start = x.heap.zero(8), interval = x.heap.zero(8);
  assert.equal(await x.f('_CFCalendarGetTimeRangeOfUnit', calendar, Unit.day, ...doubleWords(february), start, interval), 1);
  assert.equal(doubleFromBits(x.read(start), x.read(start + 4)), utc(2024, 2, 15));
  assert.equal(doubleFromBits(x.read(interval), x.read(interval + 4)), DAY);
});

test('CFAbsoluteTime adds and differences Gregorian units across a month boundary', async t => {
  const x = await setup(t), gmt = await zone(x, 0);
  const add = async (at, units, tz = gmt) => doubleFromBigInt(await x.f('_CFAbsoluteTimeAddGregorianUnits', ...doubleWords(at), tz, ...units.slice(0, 5), ...doubleWords(units[5])));
  assert.equal(await add(utc(2001, 1, 31), [0, 1, 0, 0, 0, 0]), utc(2001, 2, 28));
  assert.equal(await add(utc(2000, 2, 29), [1, 0, 0, 0, 0, 0]), utc(2001, 2, 28));
  assert.equal(await add(utc(2001, 1, 31, 10), [0, 1, 1, 1, 30, 0.5]), utc(2001, 3, 1, 11, 30) + 0.5);
  assert.equal(await add(utc(2001, 3, 31), [0, -1, 0, 0, 0, 0]), utc(2001, 2, 28));
  assert.equal(await add(0, [0, 0, 0, 0, 0, 90], 0), 90);
  const difference = async (first, second, flags, tz = gmt) => {
    const out = x.heap.zero(28);
    await x.f('_CFAbsoluteTimeGetDifferenceAsGregorianUnits', out, ...doubleWords(first), ...doubleWords(second), tz, flags);
    return [0, 4, 8, 12, 16].map(offset => x.read(out + offset) | 0).concat(doubleFromBits(x.read(out + 20), x.read(out + 24)));
  };
  const all = Flag.years | Flag.months | Flag.days | Flag.hours | Flag.minutes | Flag.seconds;
  assert.deepEqual(await difference(utc(2001, 1, 31), utc(2001, 3, 1), Flag.months | Flag.days), [0, 1, 1, 0, 0, 0]);
  assert.deepEqual(await difference(utc(2001, 1, 31), utc(2001, 3, 1), Flag.days), [0, 0, 29, 0, 0, 0]);
  assert.deepEqual(await difference(utc(2000, 1, 1), utc(2024, 6, 2, 3, 4) + 5.5, all), [24, 5, 1, 3, 4, 5.5]);
  assert.deepEqual(await difference(utc(2001, 3, 1), utc(2001, 1, 31), Flag.months | Flag.days), [0, -1, -1, 0, 0, 0]);
});

test('CFTimeZone extras create, localize and resolve abbreviations', async t => {
  const x = await setup(t);
  const tz = await x.f('_CFTimeZoneCreate', 0, await x.str('America/New_York'), 0);
  assert.equal(await x.text(await x.f('_CFTimeZoneGetName', tz)), 'America/New_York');
  assert.equal(await x.f('_CFTimeZoneCreate', 0, await x.str('Not/AZone'), 0), 0);
  const name = await x.f('_CFTimeZoneCopyLocalizedName', tz, 0, await x.f('_CFLocaleCreate', 0, await x.str('en_US')));
  assert.match(await x.text(name), /Eastern/);
  assert.equal(await x.f('_CFTimeZoneGetData', tz), 0);
});

test('CFLocale extras list, convert and describe locales', async t => {
  const x = await setup(t);
  assert.ok((await x.texts(await x.f('_CFLocaleCopyAvailableLocaleIdentifiers'))).includes('en_US'));
  const currencies = await x.texts(await x.f('_CFLocaleCopyCommonISOCurrencyCodes'));
  assert.ok(currencies.includes('USD') && currencies.includes('EUR') && currencies.length < 250);
  const components = await x.f('_CFLocaleCreateComponentsFromLocaleIdentifier', 0, await x.str('zh_Hant_TW'));
  const dictionary = await x.f('_CFDictionaryGetValue', components, x.read(x.data('_kCFLocaleCountryCodeKey')));
  assert.equal(await x.text(dictionary), 'TW');
  assert.equal(await x.text(await x.f('_CFLocaleCreateLocaleIdentifierFromComponents', 0, components)), 'zh_Hant_TW');
  assert.equal(await x.f('_CFLocaleGetLanguageCharacterDirection', await x.str('ar')), 2);
  assert.equal(await x.f('_CFLocaleGetLanguageCharacterDirection', await x.str('en')), 1);
  assert.equal(await x.f('_CFLocaleGetLanguageLineDirection', await x.str('en')), 3);
  const locale = await x.f('_CFLocaleCreate', 0, await x.str('en_US'));
  const display = await x.f('_CFLocaleCopyDisplayNameForPropertyValue', locale, x.read(x.data('_kCFLocaleCountryCodeKey')), await x.str('FR'));
  assert.equal(await x.text(display), 'France');
});
