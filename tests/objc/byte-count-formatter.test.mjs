import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Style = {File: 0, Memory: 1, Decimal: 2, Binary: 3};
const Unit = {Bytes: 1, KB: 2, MB: 4, GB: 8};

async function setup(t) {
  const f = await fixture(t), x = {...f, ...guestValues(f)};
  const F = x.cls('NSByteCountFormatter');
  const format = async (bytes, style = Style.File) => x.text(await x.send(F, 'stringFromByteCount:countStyle:', bytes % 2 ** 32, Math.floor(bytes / 2 ** 32), style));
  const make = async () => x.send(await x.send(F, 'alloc'), 'init');
  const instance = async (formatter, bytes) => x.text(await x.send(formatter, 'stringFromByteCount:', bytes % 2 ** 32, Math.floor(bytes / 2 ** 32)));
  return {...x, F, format, make, instance};
}

test('class formatting picks the unit and fraction digits like Foundation', async t => {
  const x = await setup(t);
  for (const [bytes, expected] of [[0, 'Zero KB'], [1, '1 byte'], [999, '999 bytes'], [1234, '1 KB'], [1500, '2 KB'],
    [999999, '1 MB'], [12345678, '12.3 MB'], [1234567890, '1.23 GB'], [1500000000, '1.5 GB'], [5e12, '5 TB']])
    assert.equal(await x.format(bytes), expected, String(bytes));
  assert.equal(await x.format(1048576, Style.Binary), '1 MB');
  assert.equal(await x.format(1048576, Style.Decimal), '1 MB');
  assert.equal(await x.format(2048, Style.Memory), '2 KB');
});

test('instance options control counts, units, allowed units and padding', async t => {
  const x = await setup(t), f = await x.make();
  assert.equal(await x.send(f, 'isAdaptive'), 1);
  assert.equal(await x.send(f, 'includesUnit'), 1);
  await x.send(f, 'setIncludesUnit:', 0);
  assert.equal(await x.instance(f, 1500000), '1.5');
  await x.send(f, 'setIncludesUnit:', 1);
  await x.send(f, 'setIncludesCount:', 0);
  assert.equal(await x.instance(f, 1500000), 'MB');
  await x.send(f, 'setIncludesCount:', 1);
  await x.send(f, 'setAllowedUnits:', Unit.KB);
  assert.equal(await x.instance(f, 5000000), '5,000 KB');
  await x.send(f, 'setAllowedUnits:', 0);
  await x.send(f, 'setIncludesActualByteCount:', 1);
  assert.equal(await x.instance(f, 1500000), '1.5 MB (1,500,000 bytes)');
  await x.send(f, 'setIncludesActualByteCount:', 0);
  await x.send(f, 'setZeroPadsFractionDigits:', 1);
  assert.equal(await x.instance(f, 5000000), '5.0 MB');
  await x.send(f, 'setAllowsNonnumericFormatting:', 0);
  assert.equal(await x.instance(f, 0), '0 KB');
  await x.send(f, 'setCountStyle:', Style.Binary);
  assert.equal(await x.send(f, 'countStyle'), Style.Binary);
});

test('stringForObjectValue formats numbers and rejects other objects', async t => {
  const x = await setup(t), f = await x.make();
  assert.equal(await x.text(await x.send(f, 'stringForObjectValue:', await x.number(1500))), '2 KB');
  assert.equal(await x.send(f, 'stringForObjectValue:', await x.str('x')), 0);
  assert.equal(await x.send(f, 'isKindOfClass:', x.cls('NSFormatter')), 1);
});
