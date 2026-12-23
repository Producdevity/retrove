import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleFromBigInt, doubleFromBits, floatBits, floatFromBits} from '../../../src/runtime/ios/abi/scalars.ts';
import {constant} from '../framework.mjs';
import {mapApp, near} from './map-app.mjs';

const WORLD = 268435456;
const number = value => typeof value === 'bigint' ? doubleFromBigInt(value) : value;

test('the exported functions take and return the structures of MapKit', async t => {
  const x = await mapApp(t), {words, call} = x;
  assert.deepEqual(await call(2, '_MKMapPointForCoordinate', ...words(0, 90)), [201326592, WORLD / 2]);
  assert.deepEqual(await call(2, '_MKCoordinateForMapPoint', ...words(WORLD / 4, WORLD / 2)), [0, -90]);
  const region = await call(4, '_MKCoordinateRegionMakeWithDistance', ...words(60, 5, 111319.490793, 111319.490793));
  assert.ok(near(region, [60, 5, 1, 2]), String(region));
  const world = await call(4, '_MKCoordinateRegionForMapRect', ...words(0, 0, WORLD, WORLD));
  assert.ok(near(world, [0, 0, 170.1022575596, 360]), String(world));
  assert.ok(Math.abs(number(await x.f('_MKMetersPerMapPointAtLatitude', ...words(0))) - 0.1492910707) < 1e-9);
  assert.ok(Math.abs(number(await x.f('_MKMapPointsPerMeterAtLatitude', ...words(0))) - 6.698324) < 1e-5);
  const meters = number(await x.f('_MKMetersBetweenMapPoints', ...words(WORLD / 2, WORLD / 2, WORLD / 2 + WORLD / 360, WORLD / 2)));
  assert.ok(Math.abs(meters - 111194.9) < 1, String(meters));
  const width = floatFromBits(await x.f('_MKRoadWidthAtZoomScale', floatBits(0.5)));
  assert.equal(width, 16);
});

test('the rectangle functions work on rectangles passed by value', async t => {
  const x = await mapApp(t), {words, call} = x;
  assert.deepEqual(await call(4, '_MKMapRectUnion', ...words(0, 0, 10, 10, 5, 5, 10, 10)), [0, 0, 15, 15]);
  assert.deepEqual(await call(4, '_MKMapRectIntersection', ...words(0, 0, 10, 10, 5, 5, 10, 10)), [5, 5, 5, 5]);
  assert.deepEqual(await call(4, '_MKMapRectInset', ...words(0, 0, 10, 10, 1, 2)), [1, 2, 8, 6]);
  assert.deepEqual(await call(4, '_MKMapRectOffset', ...words(0, 0, 10, 10, 1, 2)), [1, 2, 10, 10]);
  assert.deepEqual(await call(4, '_MKMapRectRemainder', ...words(WORLD - 4, 0, 10, 10)), [0, 0, 6, 10]);
  assert.equal(await x.f('_MKMapRectContainsPoint', ...words(0, 0, 10, 10, 3, 3)), 1);
  assert.equal(await x.f('_MKMapRectContainsRect', ...words(0, 0, 10, 10, 3, 3, 9, 9)), 0);
  assert.equal(await x.f('_MKMapRectIntersectsRect', ...words(0, 0, 10, 10, 3, 3, 9, 9)), 1);
  assert.equal(await x.f('_MKMapRectSpans180thMeridian', ...words(-1, 0, 10, 10)), 1);
  const slice = x.heap.zero(32), rest = x.heap.zero(32);
  await x.f('_MKMapRectDivide', ...words(0, 0, 10, 10), slice, rest, ...words(4), 0);
  const at = address => [0, 8, 16, 24].map(offset => doubleFromBits(x.read(address + offset), x.read(address + offset + 4)));
  assert.deepEqual([at(slice), at(rest)], [[0, 0, 4, 10], [4, 0, 6, 10]]);
});

test('the constants are where apps read them', async t => {
  const x = await mapApp(t);
  const doubles = (symbol, count) => {
    const address = x.objc.resolveData(symbol);
    return Array.from({length:count}, (_, index) => doubleFromBits(x.read(address + index * 8), x.read(address + index * 8 + 4)));
  };
  assert.deepEqual(doubles('_MKMapSizeWorld', 2), [WORLD, WORLD]);
  assert.deepEqual(doubles('_MKMapRectWorld', 4), [0, 0, WORLD, WORLD]);
  assert.deepEqual(doubles('_MKMapRectNull', 4), [Infinity, Infinity, 0, 0]);
  assert.equal(await constant(x, '_MKErrorDomain'), 'MKErrorDomain');
});

test('NSValue boxes a coordinate and a span', async t => {
  const x = await mapApp(t);
  const value = await x.send(x.cls('NSValue'), 'valueWithMKCoordinate:', ...x.words(52.25, 4.5));
  assert.deepEqual(await x.doubles(2, value, 'MKCoordinateValue'), [52.25, 4.5]);
  const span = await x.send(x.cls('NSValue'), 'valueWithMKCoordinateSpan:', ...x.words(1.5, 2.5));
  assert.deepEqual(await x.doubles(2, span, 'MKCoordinateSpanValue'), [1.5, 2.5]);
});
