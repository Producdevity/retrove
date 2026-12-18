import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Mode = {Plain: 0, Down: 1, Up: 2, Bankers: 3};

async function setup(t) {
  const f = await fixture(t), v = guestValues(f), x = {...f, ...v};
  const D = x.cls('NSDecimalNumber');
  const num = async s => x.send(D, 'decimalNumberWithString:', await x.str(s));
  const show = async n => x.text(await x.send(n, 'stringValue'));
  const handler = async (mode, scale, ...raise) => x.send(x.cls('NSDecimalNumberHandler'), 'decimalNumberHandlerWithRoundingMode:scale:raiseOnExactness:raiseOnOverflow:raiseOnUnderflow:raiseOnDivideByZero:', mode, scale, ...raise);
  return {...x, D, num, show, handler};
}

test('NSDecimalNumber adds, subtracts, multiplies and divides exactly in base ten', async t => {
  const x = await setup(t);
  const [a, b] = [await x.num('0.1'), await x.num('0.2')];
  assert.equal(await x.show(await x.send(a, 'decimalNumberByAdding:', b)), '0.3');
  assert.equal(await x.show(await x.send(b, 'decimalNumberBySubtracting:', a)), '0.1');
  assert.equal(await x.show(await x.send(await x.num('1.5'), 'decimalNumberByMultiplyingBy:', await x.num('-2.5'))), '-3.75');
  assert.equal(await x.show(await x.send(await x.num('1'), 'decimalNumberByDividingBy:', await x.num('8'))), '0.125');
  assert.equal((await x.show(await x.send(await x.num('1'), 'decimalNumberByDividingBy:', await x.num('3')))).slice(0, 12), '0.3333333333');
  assert.equal(await x.show(await x.send(await x.num('2'), 'decimalNumberByRaisingToPower:', 10)), '1024');
  assert.equal(await x.show(await x.send(await x.num('1.5'), 'decimalNumberByMultiplyingByPowerOf10:', 2)), '150');
});

test('behaviors round to a scale with the chosen mode', async t => {
  const x = await setup(t);
  const value = await x.num('2.5');
  for (const [mode, expected] of [[Mode.Plain, '3'], [Mode.Down, '2'], [Mode.Up, '3'], [Mode.Bankers, '2']]) {
    const behavior = await x.handler(mode, 0, 0, 0, 0, 0);
    assert.equal(await x.show(await x.send(value, 'decimalNumberByRoundingAccordingToBehavior:', behavior)), expected);
  }
  const cents = await x.handler(Mode.Plain, 2, 0, 0, 0, 0);
  assert.equal(await x.show(await x.send(await x.num('1'), 'decimalNumberByDividingBy:withBehavior:', await x.num('3'), cents)), '0.33');
  assert.equal(await x.send(cents, 'scale'), 2);
  assert.equal(await x.send(cents, 'roundingMode'), Mode.Plain);
  const tens = await x.handler(Mode.Plain, -1, 0, 0, 0, 0);
  assert.equal(await x.show(await x.send(await x.num('1234'), 'decimalNumberByRoundingAccordingToBehavior:', tens)), '1230');
});

test('dividing by zero raises unless the behavior is told not to', async t => {
  const x = await setup(t);
  const [one, zero] = [await x.num('1'), await x.num('0')];
  await assert.rejects(x.send(one, 'decimalNumberByDividingBy:', zero), /NSDecimalNumberDivideByZeroException|divide by zero/);
  const quiet = await x.handler(Mode.Plain, 32767, 0, 0, 0, 0);
  assert.equal(await x.show(await x.send(one, 'decimalNumberByDividingBy:withBehavior:', zero, quiet)), 'NaN');
});

test('the default behavior can be replaced and exactness can raise', async t => {
  const x = await setup(t);
  const strict = await x.handler(Mode.Plain, 32767, 1, 1, 1, 1);
  await assert.rejects(x.send(await x.num('1'), 'decimalNumberByDividingBy:withBehavior:', await x.num('3'), strict), /precision/);
  const normal = await x.send(x.D, 'defaultBehavior');
  assert.equal(await x.send(normal, 'roundingMode'), Mode.Plain);
  assert.equal(await x.send(normal, 'scale'), 32767);
  await x.send(x.D, 'setDefaultBehavior:', await x.handler(Mode.Plain, 1, 0, 0, 0, 0));
  assert.equal(await x.show(await x.send(await x.num('1.26'), 'decimalNumberByAdding:', await x.num('0'))), '1.3');
});

test('compare, bounds and nil operands behave like Foundation', async t => {
  const x = await setup(t);
  assert.equal(await x.send(await x.num('1.10'), 'compare:', await x.num('1.1')), 0);
  assert.equal(await x.send(await x.num('1.1'), 'compare:', await x.num('1.2')), -1);
  assert.equal(await x.send(await x.num('9'), 'compare:', await x.num('-9')), 1);
  const max = await x.send(x.D, 'maximumDecimalNumber'), min = await x.send(x.D, 'minimumDecimalNumber');
  assert.equal(await x.send(max, 'compare:', min), 1);
  assert.match(await x.show(max), /^34028236692093846346337460743176821145/);
  await assert.rejects(x.send(await x.num('1'), 'decimalNumberByAdding:', 0), /nil/);
});
