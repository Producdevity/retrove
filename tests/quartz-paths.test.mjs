import {expect, test} from 'vite-plus/test';
import {quartzFixture, word} from './quartz-fixture.mjs';

const f = (...values) => values.map(word);

test('rectangle, ellipse and rounded rectangle paths have the expected bounds and rectangle detection', () => {
  const {call, floats, scratch, writeFloats} = quartzFixture();
  const out = scratch(), rect = call('_CGPathCreateWithRect', ...f(1, 2, 3, 4), 0);
  call('_CGPathGetBoundingBox', out, rect);
  expect(floats(out, 4)).toEqual([1, 2, 3, 4]);
  expect(call('_CGPathIsRect', rect, 0)).toBe(1);
  const box = scratch();
  expect(call('_CGPathIsRect', rect, box)).toBe(1);
  expect(floats(box, 4)).toEqual([1, 2, 3, 4]);
  const shift = writeFloats([1, 0, 0, 1, 10, 20]);
  const ellipse = call('_CGPathCreateWithEllipseInRect', ...f(0, 0, 10, 6), shift);
  call('_CGPathGetPathBoundingBox', out, ellipse);
  expect(floats(out, 4).map(v => Math.round(v * 1000) / 1000)).toEqual([10, 20, 10, 6]);
  expect(call('_CGPathIsRect', ellipse, 0)).toBe(0);
  const rounded = call('_CGPathCreateWithRoundedRect', ...f(0, 0, 10, 10, 20, 20), 0);
  call('_CGPathGetPathBoundingBox', out, rounded);
  expect(floats(out, 4)).toEqual([0, 0, 10, 10]);
  expect(call('_CGPathIsRect', rounded, 0)).toBe(0);
  const flat = call('_CGPathCreateWithRoundedRect', ...f(0, 0, 10, 10, 0, 0), 0);
  expect(call('_CGPathIsRect', flat, 0)).toBe(1);
});

test('control points widen the loose box but not the tight one', () => {
  const {call, floats, scratch} = quartzFixture();
  const path = call('_CGPathCreateMutable');
  call('_CGPathMoveToPoint', path, 0, ...f(0, 0));
  call('_CGPathAddCurveToPoint', path, 0, ...f(0, 10, 10, 10, 10, 0));
  const out = scratch();
  call('_CGPathGetBoundingBox', out, path);
  expect(floats(out, 4)).toEqual([0, 0, 10, 10]);
  call('_CGPathGetPathBoundingBox', out, path);
  const [x, y, width, height] = floats(out, 4);
  expect([x, y, width]).toEqual([0, 0, 10]);
  expect(height).toBeCloseTo(7.5, 4);
  call('_CGPathGetCurrentPoint', out, path);
  expect(floats(out, 2)).toEqual([10, 0]);
});

test('arcs start with a move on an empty path and relative arcs sweep by the delta', () => {
  const {call, floats, scratch} = quartzFixture();
  const path = call('_CGPathCreateMutable');
  call('_CGPathAddArc', path, 0, ...f(0, 0, 10, 0, Math.PI / 2), 0);
  const out = scratch();
  call('_CGPathGetCurrentPoint', out, path);
  const [x, y] = floats(out, 2);
  expect(x).toBeCloseTo(0, 4);
  expect(y).toBeCloseTo(10, 4);
  const relative = call('_CGPathCreateMutable');
  call('_CGPathAddRelativeArc', relative, 0, ...f(0, 0, 10, 0, -Math.PI / 2));
  call('_CGPathGetCurrentPoint', out, relative);
  expect(floats(out, 2)[1]).toBeCloseTo(-10, 4);
  const full = call('_CGPathCreateMutable');
  call('_CGPathAddArc', full, 0, ...f(0, 0, 5, 0, 20), 0);
  call('_CGPathGetPathBoundingBox', out, full);
  const [left, , width] = floats(out, 4);
  expect(left).toBeCloseTo(-5, 3);
  expect(width).toBeCloseTo(10, 3);
});

test('lines, rects and sub-paths append and transformed copies map every point', () => {
  const {call, floats, scratch, writeFloats} = quartzFixture();
  const path = call('_CGPathCreateMutable');
  call('_CGPathAddLines', path, 0, writeFloats([0, 0, 4, 0, 4, 4]), 3);
  call('_CGPathAddRects', path, 0, writeFloats([10, 10, 2, 2]), 1);
  const other = call('_CGPathCreateMutable');
  call('_CGPathAddPath', other, 0, path);
  expect(call('_CGPathEqualToPath', path, other)).toBe(1);
  const out = scratch();
  call('_CGPathGetBoundingBox', out, other);
  expect(floats(out, 4)).toEqual([0, 0, 12, 12]);
  const scaled = call('_CGPathCreateCopyByTransformingPath', path, writeFloats([2, 0, 0, 2, 1, 1]));
  call('_CGPathGetBoundingBox', out, scaled);
  expect(floats(out, 4)).toEqual([1, 1, 24, 24]);
  expect(call('_CGPathEqualToPath', path, scaled)).toBe(0);
  expect(call('_CGPathCreateMutableCopyByTransformingPath', 0, 0)).toBe(0);
});

test('CGPathApply reports each element to the guest callback with its points', async () => {
  const seen = [];
  let fixture;
  const callGuest = async (target, [info, element]) => {
    const type = fixture.view.getInt32(element, true), points = fixture.view.getUint32(element + 4, true);
    const count = [1, 1, 2, 3, 0][type];
    seen.push([target, info, type, ...fixture.floats(points, count * 2)]);
    return 0;
  };
  fixture = quartzFixture({callGuest});
  const {call} = fixture;
  const path = call('_CGPathCreateMutable');
  call('_CGPathMoveToPoint', path, 0, ...f(1, 2));
  call('_CGPathAddLineToPoint', path, 0, ...f(3, 4));
  call('_CGPathAddQuadCurveToPoint', path, 0, ...f(5, 6, 7, 8));
  call('_CGPathCloseSubpath', path);
  await call('_CGPathApply', path, 0x77, 0x500);
  expect(seen).toEqual([
    [0x500, 0x77, 0, 1, 2],
    [0x500, 0x77, 1, 3, 4],
    [0x500, 0x77, 2, 5, 6, 7, 8],
    [0x500, 0x77, 4],
  ]);
});
