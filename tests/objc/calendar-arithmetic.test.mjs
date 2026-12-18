import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Unit = {era: 2, year: 4, month: 8, day: 16, hour: 32, minute: 64, second: 128, weekday: 512, quarter: 2048, weekOfMonth: 4096, weekOfYear: 8192, yearForWeekOfYear: 16384, nanosecond: 32768, calendar: 1048576, timeZone: 2097152};
const words = value => {const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, value, true); return [d.getUint32(0, true), d.getUint32(4, true)];};
const decode = bits => {const d = new DataView(new ArrayBuffer(8)); d.setBigUint64(0, bits, true); return d.getFloat64(0, true);};

async function setup(t, zone = 'UTC', identifier = 'gregorian') {
  const x = await fixture(t), v = guestValues(x);
  const date = seconds => x.send(x.cls('NSDate'), 'dateWithTimeIntervalSince1970:', ...words(seconds));
  const iso = text => date(Date.parse(text) / 1000);
  const unix = async pointer => decode(await x.send(pointer, 'timeIntervalSince1970'));
  const calendar = await x.send(await x.send(x.cls('NSCalendar'), 'alloc'), 'initWithCalendarIdentifier:', await v.str(identifier));
  await x.send(calendar, 'setTimeZone:', await x.send(x.cls('NSTimeZone'), 'timeZoneWithName:', await v.str(zone)));
  await x.send(calendar, 'setLocale:', await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await v.str('en_US')));
  const components = async fields => {
    const parts = await x.send(x.cls('NSDateComponents'), 'new');
    for (const [name, value] of Object.entries(fields)) await x.send(parts, `set${name[0].toUpperCase()}${name.slice(1)}:`, value);
    return parts;
  };
  const read = async (parts, names) => Promise.all(names.map(name => x.send(parts, name)));
  return {x, ...v, calendar, date, iso, unix, components, read};
}

test('component differences carry from the largest requested unit and keep their sign', async t => {
  const {x, calendar, iso, read} = await setup(t);
  const from = await iso('2026-01-31T12:00:00Z'), to = await iso('2026-03-02T15:30:10Z');
  const full = await x.send(calendar, 'components:fromDate:toDate:options:', Unit.month | Unit.day | Unit.hour | Unit.minute | Unit.second, from, to, 0);
  assert.deepEqual(await read(full, ['month', 'day', 'hour', 'minute', 'second']), [1, 2, 3, 30, 10]);
  assert.equal(await x.send(full, 'year'), 0x7fffffff);
  const days = await x.send(calendar, 'components:fromDate:toDate:options:', Unit.day, from, to, 0);
  assert.equal(await x.send(days, 'day'), 30);
  const back = await x.send(calendar, 'components:fromDate:toDate:options:', Unit.day, to, from, 0);
  assert.equal(await x.send(back, 'day'), -30);
  const span = await x.send(calendar, 'components:fromDate:toDate:options:', Unit.year | Unit.month | Unit.day, await iso('2024-03-01T00:00:00Z'), await iso('2026-02-28T00:00:00Z'), 0);
  assert.deepEqual(await read(span, ['year', 'month', 'day']), [1, 11, 27]);
});

test('adding components clamps months, honors the wrap option and keeps days on the wall clock', async t => {
  const {x, calendar, iso, unix, components} = await setup(t);
  const add = async (start, fields, options = 0) => {
    const result = await x.send(calendar, 'dateByAddingComponents:toDate:options:', await components(fields), await iso(start), options);
    return result ? new Date(await unix(result) * 1000).toISOString() : null;
  };
  assert.equal(await add('2026-01-31T09:00:00Z', {month: 1}), '2026-02-28T09:00:00.000Z');
  assert.equal(await add('2026-12-15T09:00:00Z', {month: 1}), '2027-01-15T09:00:00.000Z');
  assert.equal(await add('2026-12-15T09:00:00Z', {month: 1}, 1), '2026-01-15T09:00:00.000Z');
  assert.equal(await add('2026-12-15T09:00:00Z', {year: 1, week: 1, hour: 36}), '2027-12-23T21:00:00.000Z');
  const losAngeles = await setup(t, 'America/Los_Angeles');
  const dayAdd = async (fields) => {
    const result = await losAngeles.x.send(losAngeles.calendar, 'dateByAddingComponents:toDate:options:', await losAngeles.components(fields), await losAngeles.iso('2026-03-07T20:00:00Z'), 0);
    return new Date(await losAngeles.unix(result) * 1000).toISOString();
  };
  assert.equal(await dayAdd({day: 1}), '2026-03-08T19:00:00.000Z');
  assert.equal(await dayAdd({hour: 24}), '2026-03-08T20:00:00.000Z');
});

test('week rules, ordinality and unit ranges follow the calendar settings', async t => {
  const {x, calendar, iso, unix, read} = await setup(t);
  const friday = await iso('2026-12-18T10:30:00Z');
  await x.send(calendar, 'setFirstWeekday:', 1);
  await x.send(calendar, 'setMinimumDaysInFirstWeek:', 1);
  const ordinal = (small, large) => x.send(calendar, 'ordinalityOfUnit:inUnit:forDate:', small, large, friday);
  assert.deepEqual([await ordinal(Unit.day, Unit.month), await ordinal(Unit.day, Unit.year)], [18, 352]);
  assert.equal(await ordinal(Unit.weekOfMonth, Unit.month), 3);
  assert.equal(await ordinal(Unit.month, Unit.year), 12);
  assert.equal(await ordinal(Unit.hour, Unit.day), 11);
  assert.equal(await ordinal(Unit.year, Unit.month), 0);
  const rangeOf = (small, large) => guestRange(x, calendar, 'rangeOfUnit:inUnit:forDate:', small, large, friday);
  assert.deepEqual(await rangeOf(Unit.day, Unit.month), [1, 31]);
  assert.deepEqual(await rangeOf(Unit.day, Unit.year), [1, 365]);
  assert.deepEqual(await rangeOf(Unit.hour, Unit.day), [0, 24]);
  assert.deepEqual(await rangeOf(Unit.weekOfMonth, Unit.month), [1, 5]);
  assert.deepEqual(await rangeOf(Unit.year, Unit.month), [0x7fffffff, 0]);
  assert.deepEqual(await guestRange(x, calendar, 'minimumRangeOfUnit:', Unit.day), [1, 28]);
  assert.deepEqual(await guestRange(x, calendar, 'maximumRangeOfUnit:', Unit.day), [1, 31]);
  const start = x.heap.zero(4), interval = x.heap.zero(8);
  assert.equal(await x.send(calendar, 'rangeOfUnit:startDate:interval:forDate:', Unit.month, start, interval, friday), 1);
  assert.equal(await unix(x.read(start)), Date.parse('2026-12-01T00:00:00Z') / 1000);
  assert.equal(new DataView(x.cpu.read(interval, 8).slice().buffer).getFloat64(0, true), 31 * 86400);
  assert.equal(await x.send(calendar, 'rangeOfUnit:startDate:interval:forDate:', Unit.era, 0, 0, friday), 0);
  assert.equal(await ordinal(Unit.weekday, 256), 6);
  await x.send(calendar, 'setFirstWeekday:', 2);
  assert.equal(await ordinal(Unit.weekday, 256), 5);
  assert.deepEqual(await read(await x.send(calendar, 'components:fromDate:', Unit.weekday, friday), ['weekday']), [6]);
});

async function guestRange(x, receiver, selector, ...args) {
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, receiver, x.sel(selector), ...args);
  return [x.read(at), x.read(at + 4)];
}

test('ISO week numbering, nanoseconds and calendar or zone flags come from the calendar rules', async t => {
  const {x, str, calendar, iso, date, read, text} = await setup(t, 'UTC', 'iso8601');
  assert.equal(await text(await x.send(calendar, 'calendarIdentifier')), 'iso8601');
  assert.deepEqual([await x.send(calendar, 'firstWeekday'), await x.send(calendar, 'minimumDaysInFirstWeek')], [2, 4]);
  const newYear = await iso('2027-01-01T08:00:00Z');
  const week = await x.send(calendar, 'components:fromDate:', Unit.weekOfYear | Unit.yearForWeekOfYear | Unit.quarter | Unit.era, newYear);
  assert.deepEqual(await read(week, ['weekOfYear', 'yearForWeekOfYear', 'quarter', 'era']), [53, 2026, 1, 1]);
  await x.send(calendar, 'setFirstWeekday:', 1);
  await x.send(calendar, 'setMinimumDaysInFirstWeek:', 1);
  const us = await x.send(calendar, 'components:fromDate:', Unit.weekOfYear | Unit.yearForWeekOfYear, newYear);
  assert.deepEqual(await read(us, ['weekOfYear', 'yearForWeekOfYear']), [1, 2027]);
  const fractional = await x.send(calendar, 'components:fromDate:', Unit.nanosecond | Unit.second | Unit.calendar | Unit.timeZone, await date(1782900000.5));
  assert.equal(await x.send(fractional, 'nanosecond'), 500000000);
  assert.equal(await x.send(fractional, 'calendar'), calendar);
  assert.equal(await text(await x.send(await x.send(fractional, 'timeZone'), 'name')), 'GMT');
  await x.send(fractional, 'setNanosecond:', 0x7fffffff);
  assert.equal(await x.send(fractional, 'nanosecond'), 0x7fffffff);
  assert.equal(await x.send(await x.send(x.cls('NSCalendar'), 'alloc'), 'initWithCalendarIdentifier:', await str('buddhist')), 0);
  assert.notEqual(await x.send(x.cls('NSCalendar'), 'autoupdatingCurrentCalendar'), 0);
});

test('calendar symbols follow the calendar locale', async t => {
  const {x, str, text, texts, calendar, iso} = await setup(t);
  assert.deepEqual((await texts(await x.send(calendar, 'monthSymbols'))).slice(0, 2), ['January', 'February']);
  assert.equal((await texts(await x.send(calendar, 'shortWeekdaySymbols')))[0], 'Sun');
  assert.equal((await texts(await x.send(calendar, 'veryShortMonthSymbols')))[0], 'J');
  assert.deepEqual(await texts(await x.send(calendar, 'eraSymbols')), ['BC', 'AD']);
  assert.deepEqual(await texts(await x.send(calendar, 'longEraSymbols')), ['Before Christ', 'Anno Domini']);
  assert.deepEqual(await texts(await x.send(calendar, 'quarterSymbols')), ['1st quarter', '2nd quarter', '3rd quarter', '4th quarter']);
  assert.equal(await text(await x.send(calendar, 'AMSymbol')), 'AM');
  assert.equal(await text(await x.send(calendar, 'PMSymbol')), 'PM');
  const french = await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await str('fr_FR'));
  await x.send(calendar, 'setLocale:', french);
  assert.equal(await x.send(calendar, 'locale'), french);
  assert.equal((await texts(await x.send(calendar, 'standaloneMonthSymbols')))[0], 'janvier');
  assert.equal((await texts(await x.send(calendar, 'weekdaySymbols')))[1], 'lundi');
  assert.equal(await x.send(calendar, 'firstWeekday'), 2);
  const copy = await x.send(calendar, 'copy');
  await x.send(copy, 'setFirstWeekday:', 4);
  assert.equal(await x.send(calendar, 'firstWeekday'), 2);
  assert.match(await text(await x.send(await iso('2026-07-01T10:00:00Z'), 'description')), /^2026-07-01 10:00:00 \+0000$/);
});

test('NSDate descriptions are the UTC time or the locale full date', async t => {
  const {x, str, text, iso} = await setup(t);
  const date = await iso('2026-07-01T10:00:00Z');
  assert.equal(await text(await x.send(date, 'description')), '2026-07-01 10:00:00 +0000');
  assert.equal(await text(await x.send(date, 'descriptionWithLocale:', 0)), '2026-07-01 10:00:00 +0000');
  const locale = await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await str('en_US'));
  assert.match(await text(await x.send(date, 'descriptionWithLocale:', locale)), /^Wednesday, July 1, 2026/);
});
