import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBits, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const NONE = 0, DECIMAL = 1, CURRENCY = 2, PERCENT = 3;
async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}
const symbol = (x, name) => x.read(x.data(`_${name}`));
const create = async (x, identifier, style) =>
  x.f('_CFNumberFormatterCreate', 0, await x.f('_CFLocaleCreate', 0, await x.str(identifier)), style);
const property = async (x, formatter, key) => x.f('_CFNumberFormatterCopyProperty', formatter, symbol(x, `kCFNumberFormatter${key}`));
const set = async (x, formatter, key, value) => x.f('_CFNumberFormatterSetProperty', formatter, symbol(x, `kCFNumberFormatter${key}`), value);
const number = async (x, _type, bytes) => {
  const at = x.heap.zero(8);
  bytes(at);
  return at;
};

test('CFNumberFormatter formats currency and percent styles for a locale', async t => {
  const x = await setup(t);
  const money = await create(x, 'en_US', CURRENCY);
  const value = await number(x, 6, at => { x.write(at, doubleWords(-1234.5)[0]); x.write(at + 4, doubleWords(-1234.5)[1]); });
  assert.equal(await x.text(await x.f('_CFNumberFormatterCreateStringWithValue', 0, money, 6, value)), '-$1,234.50');
  assert.equal(await x.f('_CFNumberFormatterGetStyle', money), CURRENCY);
  assert.equal(await x.text(await x.f('_CFNumberFormatterGetFormat', money)), '¤#,##0.00;-¤#,##0.00'.replace(';-¤#,##0.00', ''));
  assert.equal(await x.text(await property(x, money, 'CurrencyCode')), 'USD');
  await set(x, money, 'CurrencyCode', await x.str('EUR'));
  assert.equal(await x.text(await x.f('_CFNumberFormatterCreateStringWithNumber', 0, money, await x.f('_CFNumberCreate', 0, 6, value))), '-€1,234.50');
  const german = await create(x, 'de_DE', CURRENCY);
  await set(x, german, 'CurrencyCode', await x.str('EUR'));
  const euros = await x.f('_CFNumberFormatterCreateStringWithValue', 0, german, 6, value);
  assert.equal(await x.text(euros), '-1.234,50 €');
  const percent = await create(x, 'en_US', PERCENT);
  const int = await number(x, 3, at => x.write(at, 7));
  assert.equal(await x.text(await x.f('_CFNumberFormatterCreateStringWithValue', 0, percent, 3, int)), '700%');
  const half = await number(x, 6, at => { x.write(at, doubleWords(0.456)[0]); x.write(at + 4, doubleWords(0.456)[1]); });
  assert.equal(await x.text(await x.f('_CFNumberFormatterCreateStringWithValue', 0, percent, 6, half)), '46%');
  assert.equal(await x.f('_CFGetTypeID', percent), await x.f('_CFNumberFormatterGetTypeID'));
});

test('CFNumberFormatter honors digit, separator and rounding properties and formats', async t => {
  const x = await setup(t);
  const formatter = await create(x, 'en_US', DECIMAL);
  const at = await number(x, 6, p => { x.write(p, doubleWords(2.5)[0]); x.write(p + 4, doubleWords(2.5)[1]); });
  const text = async () => x.text(await x.f('_CFNumberFormatterCreateStringWithValue', 0, formatter, 6, at));
  const flag = async value => x.f('_CFBooleanGetValue', value);
  assert.equal(await text(), '2.5');
  await set(x, formatter, 'MaxFractionDigits', await x.f('_CFNumberCreate', 0, 3, await number(x, 3, p => x.write(p, 0))));
  assert.equal(await text(), '2');
  await set(x, formatter, 'RoundingMode', await x.f('_CFNumberCreate', 0, 3, await number(x, 3, p => x.write(p, 3))));
  assert.equal(await text(), '3');
  assert.equal(await x.f('_CFNumberGetValue', await property(x, formatter, 'RoundingMode'), 3, x.heap.zero(4)), 1);
  await set(x, formatter, 'DecimalSeparator', await x.str(','));
  assert.equal(await x.text(await property(x, formatter, 'DecimalSeparator')), ',');
  assert.equal(await flag(await property(x, formatter, 'UseGroupingSeparator')), 1);
  await set(x, formatter, 'UseGroupingSeparator', x.read(x.data('_kCFBooleanFalse')));
  assert.equal(await flag(await property(x, formatter, 'UseGroupingSeparator')), 0);
  await set(x, formatter, 'DecimalSeparator', await x.str('.'));
  await x.f('_CFNumberFormatterSetFormat', formatter, await x.str('#,##0.00;(#,##0.00)'));
  assert.equal(await x.text(await x.f('_CFNumberFormatterGetFormat', formatter)), '#,##0.00;(#,##0.00)');
  const negative = await number(x, 6, p => { x.write(p, doubleWords(-1234.5)[0]); x.write(p + 4, doubleWords(-1234.5)[1]); });
  assert.equal(await x.text(await x.f('_CFNumberFormatterCreateStringWithValue', 0, formatter, 6, negative)), '(1,234.50)');
  assert.equal(await x.f('_CFNumberFormatterCopyProperty', formatter, await x.str('unknown')), 0);
});

test('CFNumberFormatter parses with an in/out range and in every number type', async t => {
  const x = await setup(t);
  const formatter = await create(x, 'en_US', DECIMAL);
  const range = x.heap.zero(8), out = x.heap.zero(8);
  x.write(range, 0); x.write(range + 4, 20);
  const text = await x.str('1,234.5 apples');
  assert.equal(await x.f('_CFNumberFormatterGetValueFromString', formatter, text, range, 6, out), 1);
  assert.equal(doubleFromBits(x.read(out), x.read(out + 4)), 1234.5);
  assert.equal(x.read(range + 4), 7);
  assert.equal(await x.f('_CFNumberFormatterGetValueFromString', formatter, text, 0, 3, out), 1);
  assert.equal(x.read(out) | 0, 1234);
  const parsed = await x.f('_CFNumberFormatterCreateNumberFromString', 0, formatter, await x.str('42'), 0, 0);
  assert.equal(await x.f('_CFNumberGetValue', parsed, 3, out), 1);
  assert.equal(x.read(out), 42);
  const integers = await x.f('_CFNumberFormatterCreateNumberFromString', 0, formatter, await x.str('42.9'), 0, 1);
  await x.f('_CFNumberGetValue', integers, 3, out);
  assert.equal(x.read(out), 42);
  assert.equal(await x.f('_CFNumberFormatterGetValueFromString', formatter, await x.str('apples'), 0, 6, out), 0);
  assert.equal(await x.f('_CFNumberFormatterCreateNumberFromString', 0, formatter, await x.str('apples'), 0, 0), 0);
  const percent = await create(x, 'en_US', PERCENT);
  await x.f('_CFNumberFormatterGetValueFromString', percent, await x.str('45%'), 0, 6, out);
  assert.equal(doubleFromBits(x.read(out), x.read(out + 4)), 0.45);
});

test('CFNumberFormatterGetDecimalInfoForCurrencyCode reports fraction digits', async t => {
  const x = await setup(t);
  const digits = x.heap.zero(4), increment = x.heap.zero(8);
  assert.equal(await x.f('_CFNumberFormatterGetDecimalInfoForCurrencyCode', await x.str('USD'), digits, increment), 1);
  assert.equal(x.read(digits), 2);
  await x.f('_CFNumberFormatterGetDecimalInfoForCurrencyCode', await x.str('JPY'), digits, increment);
  assert.equal(x.read(digits), 0);
  assert.equal(await x.f('_CFNumberFormatterGetDecimalInfoForCurrencyCode', await x.str('XX'), digits, increment), 0);
  assert.equal(await create(x, 'en_US', NONE) !== 0, true);
});
