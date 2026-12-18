import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleFromBits, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x)};
}
const real = bits => doubleFromBigInt(bits);
const pack = (month, day, hour, minute) => (month | day << 8 | hour << 16 | minute << 24) >>> 0;
const gregorian = (year, month, day, hour, minute, seconds) => [year, pack(month, day, hour, minute), ...doubleWords(seconds)];

test('CFAbsoluteTime reports the Gregorian calendar fields in GMT and in a zone', async t => {
  const x = await setup(t), zone = await x.f('_CFTimeZoneCreateWithTimeIntervalFromGMT', 0, 0, ...doubleWords(3600));
  const day = (at, tz = 0) => x.f('_CFAbsoluteTimeGetDayOfWeek', ...doubleWords(at), tz);
  assert.deepEqual([await day(0), await day(-86400), await day(86400 * 6)], [1, 7, 7]);
  assert.equal(await x.f('_CFAbsoluteTimeGetDayOfYear', ...doubleWords(86400 * 59)), 60);
  assert.equal(await x.f('_CFAbsoluteTimeGetWeekOfYear', ...doubleWords(0)), 1);
  assert.equal(await x.f('_CFAbsoluteTimeGetWeekOfYear', ...doubleWords(-86400)), 52);
  assert.equal(await x.f('_CFAbsoluteTimeGetWeekOfYear', ...doubleWords(-86400 * 3 * 365)), 1);
  assert.equal(await day(-1800), 7);
  assert.equal(await day(-1800, zone), 1);
  const out = x.heap.zero(16), read = () => {
    const packed = x.read(out + 4);
    return [x.read(out), packed & 255, packed >> 8 & 255, packed >> 16 & 255, packed >>> 24, doubleFromBits(x.read(out + 8), x.read(out + 12))];
  };
  await x.f('_CFAbsoluteTimeGetGregorianDate', out, 0, ...doubleWords(86400 * 1520 + 3600 * 12 + 15.5), 0);
  assert.deepEqual(read(), [2005, 3, 1, 12, 0, 15.5]);
  await x.f('_CFAbsoluteTimeGetGregorianDate', out, 0, ...doubleWords(0), zone);
  assert.deepEqual(read(), [2001, 1, 1, 1, 0, 0]);
  const at = real(await x.f('_CFGregorianDateGetAbsoluteTime', ...gregorian(2024, 2, 29, 12, 30, 15.5), 0));
  assert.equal(at, Date.UTC(2024, 1, 29, 12, 30, 15) / 1000 - 978307200 + 0.5);
  const back = real(await x.f('_CFGregorianDateGetAbsoluteTime', ...gregorian(2001, 1, 1, 1, 0, 0), zone));
  assert.equal(back, 0);
});

test('CFGregorianDateIsValid checks only the requested units', async t => {
  const x = await setup(t), valid = (date, flags) => x.f('_CFGregorianDateIsValid', ...date, flags);
  assert.equal(await valid(gregorian(2024, 2, 29, 0, 0, 0), 0x3f), 1);
  assert.equal(await valid(gregorian(2023, 2, 29, 0, 0, 0), 0x3f), 0);
  assert.equal(await valid(gregorian(2023, 2, 29, 0, 0, 0), 1), 1);
  assert.equal(await valid(gregorian(2023, 13, 1, 0, 0, 0), 2), 0);
  assert.equal(await valid(gregorian(2023, 1, 1, 24, 0, 0), 8), 0);
  assert.equal(await valid(gregorian(2023, 1, 1, 0, 0, 60), 32), 0);
  assert.equal(await valid(gregorian(0, 1, 1, 0, 0, 0), 1), 0);
});

test('CFDate wraps an absolute time and compares like NSDate', async t => {
  const x = await setup(t);
  const early = await x.f('_CFDateCreate', 0, 0, ...doubleWords(10)), late = await x.f('_CFDateCreate', 0, 0, ...doubleWords(25.5));
  assert.equal(real(await x.f('_CFDateGetAbsoluteTime', late)), 25.5);
  assert.equal(await x.f('_CFDateCompare', early, late, 0), -1);
  assert.equal(await x.f('_CFDateCompare', late, late, 0), 0);
  assert.equal(real(await x.f('_CFDateGetTimeIntervalSinceDate', late, early)), 15.5);
  assert.equal(await x.f('_CFGetTypeID', early), await x.f('_CFDateGetTypeID'));
});

test('CFTimeZone reports names, offsets and refuses unknown names', async t => {
  const x = await setup(t), name = async value => x.f('_CFTimeZoneCreateWithName', 0, await x.str(value), 0);
  const paris = await name('Europe/Paris');
  assert.equal(await x.text(await x.f('_CFTimeZoneGetName', paris)), 'Europe/Paris');
  assert.equal(real(await x.f('_CFTimeZoneGetSecondsFromGMT', paris, 0, ...doubleWords(0))), 3600);
  assert.equal(real(await x.f('_CFTimeZoneGetSecondsFromGMT', paris, 0, ...doubleWords(86400 * 190))), 7200);
  assert.equal(await x.f('_CFTimeZoneIsDaylightSavingTime', paris, 0, ...doubleWords(86400 * 190)), 1);
  assert.equal(await x.f('_CFTimeZoneIsDaylightSavingTime', paris, 0, ...doubleWords(0)), 0);
  assert.equal(await name('Not/AZone'), 0);
  const fixed = await x.f('_CFTimeZoneCreateWithTimeIntervalFromGMT', 0, 0, ...doubleWords(-18000));
  assert.equal(real(await x.f('_CFTimeZoneGetSecondsFromGMT', fixed, 0, ...doubleWords(5))), -18000);
  assert.notEqual(await x.f('_CFTimeZoneCopyDefault'), 0);
  assert.equal(await x.f('_CFGetTypeID', fixed), await x.f('_CFTimeZoneGetTypeID'));
});
