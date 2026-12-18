import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleWords, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const NOON = Date.UTC(2013, 11, 18, 12, 30) / 1000;
const Mode = {Time: 0, Date: 1, DateAndTime: 2, CountDown: 3};
const Pc = {Changed: 0x7000};

async function setup(t) {
  const log = [];
  const x = await fixture(t, async pc => {
    if (pc === Pc.Changed) log.push('changed');
    return 0;
  });
  const v = guestValues(x);
  const target = x.instance('PickerTarget', [['changed:', Pc.Changed]]);
  x.install({__objc_classlist: [target]});
  const picker = await x.send(x.cls('UIDatePicker'), 'new');
  await x.send(picker, 'addTarget:action:forControlEvents:', await x.send(target, 'new'), x.sel('changed:'), 0x1000);
  const zone = await x.send(x.cls('NSTimeZone'), 'timeZoneWithName:', await v.str('UTC'));
  await x.send(picker, 'setTimeZone:', zone);
  await x.send(picker, 'setLocale:', await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await v.str('en_US')));
  const date = seconds => x.send(x.cls('NSDate'), 'dateWithTimeIntervalSince1970:', ...doubleWords(seconds));
  const seconds = async value => doubleFromBigInt(await x.send(value, 'timeIntervalSince1970'));
  const inner = async () => x.send(await x.send(picker, 'subviews'), 'objectAtIndex:', 0);
  const rows = async () => {
    const view = await inner(), count = await x.send(view, 'numberOfComponents'), result = [];
    for (let i = 0; i < count; i++) result.push(await x.send(view, 'selectedRowInComponent:', i));
    return result;
  };
  const title = async (component, row) => v.text(await x.send(picker, 'pickerView:titleForRow:forComponent:', await inner(), row, component));
  return {x, v, picker, log, date, seconds, inner, rows, title};
}

test('a date picker is an inner picker sized 320 by 216 that shows the date and time columns', async t => {
  const {x, picker, date, inner, rows, title} = await setup(t);
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, picker, x.sel('frame'));
  assert.deepEqual([8, 12].map(offset => floatFromBits(x.read(at + offset))), [320, 216]);
  assert.equal(await x.send(picker, 'datePickerMode'), Mode.DateAndTime);
  await x.send(picker, 'setDate:', await date(NOON));
  assert.equal(await x.send(await inner(), 'numberOfComponents'), 4);
  assert.deepEqual((await rows()).slice(1), [11, 30, 1]);
  assert.equal(await title(1, 11), '12');
  assert.equal(await title(3, 0), 'AM');
});

test('modes change the columns and the date round-trips through the getter', async t => {
  const {x, picker, date, seconds, inner, rows, title} = await setup(t);
  await x.send(picker, 'setDate:', await date(NOON));
  await x.send(picker, 'setDatePickerMode:', Mode.Date);
  assert.equal(await x.send(await inner(), 'numberOfComponents'), 3);
  assert.deepEqual(await rows(), [11, 17, 2012]);
  assert.equal(await title(0, 11), 'December');
  assert.equal(await seconds(await x.send(picker, 'date')), NOON);
  await x.send(picker, 'setDatePickerMode:', Mode.CountDown);
  await x.send(picker, 'setCountDownDuration:', ...doubleWords(5400));
  assert.deepEqual(await rows(), [1, 30]);
  assert.equal(doubleFromBigInt(await x.send(picker, 'countDownDuration')), 5400);
  assert.equal(await title(0, 2), '2 hours');
});

test('choosing a row changes the date, notifies the target and respects the limits', async t => {
  const {x, picker, date, seconds, inner, log} = await setup(t);
  await x.send(picker, 'setDatePickerMode:', Mode.Date);
  await x.send(picker, 'setDate:', await date(NOON));
  await x.send(picker, 'setMaximumDate:', await date(Date.UTC(2014, 5, 1) / 1000));
  await x.send(picker, 'pickerView:didSelectRow:inComponent:', await inner(), 2, 0);
  assert.deepEqual(log, ['changed']);
  assert.equal(await seconds(await x.send(picker, 'date')), Date.UTC(2013, 2, 18, 12, 30) / 1000);
  await x.send(picker, 'pickerView:didSelectRow:inComponent:', await inner(), 2019, 2);
  assert.equal(await seconds(await x.send(picker, 'date')), Date.UTC(2014, 5, 1) / 1000);
});

test('the minute interval rounds the time and invalid intervals fall back to one', async t => {
  const {x, picker, date, seconds, rows} = await setup(t);
  await x.send(picker, 'setMinuteInterval:', 7);
  assert.equal(await x.send(picker, 'minuteInterval'), 1);
  await x.send(picker, 'setMinuteInterval:', 15);
  await x.send(picker, 'setDate:', await date(NOON + 400));
  assert.equal(await seconds(await x.send(picker, 'date')), NOON);
  assert.equal((await rows())[2], 2);
});

test('the calendar is kept as given and a nil date is refused', async t => {
  const {x, v, picker} = await setup(t);
  const calendar = await x.send(await x.send(x.cls('NSCalendar'), 'alloc'), 'initWithCalendarIdentifier:', await v.str('gregorian'));
  await x.send(picker, 'setCalendar:', calendar);
  assert.equal(await x.send(picker, 'calendar'), calendar);
  await assert.rejects(async () => x.send(picker, 'setDate:', 0), /date is nil/);
});
