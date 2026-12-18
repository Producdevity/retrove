import {expect, test, vi} from 'vite-plus/test';
import {matrixCanvas, quartzFixture, word} from './quartz-fixture.mjs';

const f = (...values) => values.map(word);
vi.stubGlobal('Path2D', class { rect() {} });

async function inContext(canvas, body, options) {
  const fixture = quartzFixture(options);
  return fixture.cg.withContext(canvas, async () => body({...fixture, context: fixture.call('_UIGraphicsGetCurrentContext')}));
}

test('the CTM is reported in y-up device space and converts points, sizes and rects both ways', async () => {
  const target = matrixCanvas(100, 200);
  await inContext(target, ({call, floats, scratch, context}) => {
    const out = scratch();
    call('_CGContextGetCTM', out, context);
    expect(floats(out, 6)).toEqual([1, 0, 0, -1, 0, 200]);
    call('_CGContextTranslateCTM', context, ...f(10, 20));
    call('_CGContextScaleCTM', context, ...f(2, 3));
    call('_CGContextGetUserSpaceToDeviceSpaceTransform', out, context);
    expect(floats(out, 6)).toEqual([2, 0, 0, -3, 10, 180]);
    call('_CGContextConvertPointToDeviceSpace', out, context, ...f(1, 1));
    expect(floats(out, 2)).toEqual([12, 177]);
    call('_CGContextConvertPointToUserSpace', out, context, ...f(12, 177));
    expect(floats(out, 2)).toEqual([1, 1]);
    call('_CGContextConvertSizeToDeviceSpace', out, context, ...f(2, 2));
    expect(floats(out, 2)).toEqual([4, -6]);
    call('_CGContextConvertRectToDeviceSpace', out, context, ...f(0, 0, 1, 1));
    expect(floats(out, 4)).toEqual([10, 177, 2, 3]);
    call('_CGContextConvertRectToUserSpace', out, context, ...f(10, 177, 2, 3));
    expect(floats(out, 4)).toEqual([0, 0, 1, 1]);
  });
});

test('path queries follow the path built through the context and the CTM', async () => {
  const target = matrixCanvas(100, 200);
  await inContext(target, ({call, floats, scratch, context}) => {
    const out = scratch();
    expect(call('_CGContextIsPathEmpty', context)).toBe(1);
    call('_CGContextGetPathCurrentPoint', out, context);
    expect(floats(out, 2)).toEqual([0, 0]);
    call('_CGContextGetPathBoundingBox', out, context);
    expect(floats(out, 4)[0]).toBe(Infinity);
    call('_CGContextTranslateCTM', context, ...f(5, 5));
    call('_CGContextMoveToPoint', context, ...f(1, 2));
    call('_CGContextAddLineToPoint', context, ...f(11, 7));
    expect(call('_CGContextIsPathEmpty', context)).toBe(0);
    call('_CGContextGetPathCurrentPoint', out, context);
    expect(floats(out, 2)).toEqual([11, 7]);
    call('_CGContextGetPathBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([1, 2, 10, 5]);
    expect(call('_CGContextPathContainsPoint', context, ...f(3, 3), 0)).toBe(1);
    call('_CGContextBeginPath', context);
    expect(call('_CGContextIsPathEmpty', context)).toBe(1);
  });
});

test('CopyPath returns the user-space path and FillRects/AddRects take rect lists', async () => {
  const target = matrixCanvas(100, 200);
  await inContext(target, ({call, floats, scratch, writeFloats, context}) => {
    const rects = writeFloats([0, 0, 2, 2, 10, 10, 4, 4]);
    call('_CGContextScaleCTM', context, ...f(2, 2));
    call('_CGContextAddRects', context, rects, 2);
    const path = call('_CGContextCopyPath', context);
    expect(path).not.toBe(0);
    const out = scratch();
    call('_CGPathGetBoundingBox', out, path);
    expect(floats(out, 4)).toEqual([0, 0, 14, 14]);
    call('_CGContextFillRects', context, rects, 2);
    expect(target.calls.filter(([name]) => name === 'fillRect')).toEqual([
      ['fillRect', 0, 0, 2, 2],
      ['fillRect', 10, 10, 4, 4],
    ]);
  });
});

test('the clip box shrinks with each clip, and SaveGState and RestoreGState bring it back', async () => {
  const target = matrixCanvas(100, 200);
  await inContext(target, ({call, floats, scratch, writeFloats, context}) => {
    const out = scratch();
    call('_CGContextGetClipBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([0, 0, 100, 200]);
    call('_CGContextSaveGState', context);
    call('_CGContextClipToRect', context, ...f(10, 20, 30, 40));
    call('_CGContextGetClipBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([10, 20, 30, 40]);
    call('_CGContextClipToRects', context, writeFloats([0, 0, 20, 30, 15, 25, 5, 5]), 2);
    call('_CGContextGetClipBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([10, 20, 10, 10]);
    call('_CGContextClipToRect', context, ...f(80, 80, 5, 5));
    call('_CGContextGetClipBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([Infinity, Infinity, 0, 0]);
    call('_CGContextRestoreGState', context);
    call('_CGContextGetClipBoundingBox', out, context);
    expect(floats(out, 4)).toEqual([0, 0, 100, 200]);
  });
});

test('an arc adds a line to its start and a clockwise arc runs towards smaller angles', async () => {
  const target = matrixCanvas(100, 100);
  await inContext(target, ({call, floats, scratch, context}) => {
    call('_CGContextMoveToPoint', context, ...f(0, 0));
    call('_CGContextAddArc', context, ...f(10, 10, 5, 0, Math.PI), 1);
    const out = scratch();
    call('_CGContextGetPathCurrentPoint', out, context);
    const [x, y] = floats(out, 2);
    expect(x).toBeCloseTo(5, 4);
    expect(y).toBeCloseTo(10, 4);
    call('_CGContextGetPathBoundingBox', out, context);
    const [, minY, , height] = floats(out, 4);
    expect(minY).toBeLessThan(10);
    expect(minY + height).toBeGreaterThanOrEqual(10);
  });
});

test('a transparency layer collects drawing offscreen and composites it once on the parent', async () => {
  const parent = matrixCanvas(10, 10), layers = [];
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(width, height) { this.width = width; this.height = height; layers.push(this); }
    getContext() { this.context ??= matrixCanvas(this.width, this.height); return this.context; }
  });
  await inContext(parent, ({call, context}) => {
    call('_CGContextBeginTransparencyLayer', context, 0);
    call('_CGContextFillRect', context, ...f(1, 1, 2, 2));
    expect(parent.calls.some(([name]) => name === 'fillRect')).toBe(false);
    expect(layers[0].context.calls.filter(([name]) => name === 'fillRect')).toEqual([['fillRect', 1, 1, 2, 2]]);
    call('_CGContextEndTransparencyLayer', context);
    expect(parent.calls.filter(([name]) => name === 'drawImage')).toHaveLength(1);
    call('_CGContextEndTransparencyLayer', context);
    expect(parent.calls.filter(([name]) => name === 'drawImage')).toHaveLength(1);
    call('_CGContextFillRect', context, ...f(5, 5, 1, 1));
    expect(parent.calls.at(-1)).toEqual(['fillRect', 5, 5, 1, 1]);
  });
});

test('interpolation quality is stored and read back, and tiling without an image draws nothing', async () => {
  const parent = matrixCanvas(10, 10);
  await inContext(parent, ({call, context}) => {
    expect(call('_CGContextGetInterpolationQuality', context)).toBe(0);
    call('_CGContextSetInterpolationQuality', context, 3);
    expect(call('_CGContextGetInterpolationQuality', context)).toBe(3);
    call('_CGContextSetInterpolationQuality', context, 99);
    expect(call('_CGContextGetInterpolationQuality', context)).toBe(3);
    call('_CGContextDrawTiledImage', context, ...f(0, 0, 2, 2), 0);
    expect(parent.calls.some(([name]) => name === 'drawImage')).toBe(false);
  });
});

test('the Quartz type IDs are distinct and stable', () => {
  const {call} = quartzFixture();
  const names = ['Context', 'Color', 'ColorSpace', 'DataProvider', 'Image', 'Gradient', 'Layer', 'Path'];
  const ids = names.map(name => call(`_CG${name}GetTypeID`));
  expect(new Set(ids).size).toBe(names.length);
  expect(call('_CGPathGetTypeID')).toBe(ids[7]);
});

test('every Quartz object reports the id of its GetTypeID function', () => {
  const {call, cg, writeFloats} = quartzFixture();
  const space = call('_CGColorSpaceCreateDeviceRGB');
  const color = call('_CGColorCreate', space, writeFloats([1, 0, 0, 1]));
  const path = call('_CGPathCreateMutable');
  expect(cg.typeId(space)).toBe(call('_CGColorSpaceGetTypeID'));
  expect(cg.typeId(color)).toBe(call('_CGColorGetTypeID'));
  expect(cg.typeId(path)).toBe(call('_CGPathGetTypeID'));
  expect(cg.typeId(0x7777)).toBeUndefined();
});

test('a gradient is created from a CFArray of CGColors with optional locations', () => {
  const cfArrays = new Map();
  const {call, writeFloats} = quartzFixture({cfArrays});
  const space = call('_CGColorSpaceCreateDeviceRGB');
  const red = call('_CGColorCreate', space, writeFloats([1, 0, 0, 1]));
  const blue = call('_CGColorCreate', space, writeFloats([0, 0, 1, 1]));
  cfArrays.set(0x5000, [red, blue]);
  cfArrays.set(0x5001, [red, 0xdead]);
  expect(call('_CGGradientCreateWithColors', space, 0x5000, 0)).not.toBe(0);
  expect(call('_CGGradientCreateWithColors', space, 0x5000, writeFloats([0, 0.5]))).not.toBe(0);
  expect(call('_CGGradientCreateWithColors', space, 0x5001, 0)).toBe(0);
  expect(call('_CGGradientCreateWithColors', space, 0, 0)).toBe(0);
  cfArrays.set(0x5002, []);
  expect(call('_CGGradientCreateWithColors', space, 0x5002, 0)).toBe(0);
});

test('a bitmap context created with data calls its release callback with the data when freed', async () => {
  const calls = [];
  const {call, cg} = quartzFixture({callGuest: async (target, args) => void calls.push([target, ...args])});
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { return matrixCanvas(this.width, this.height); }
  });
  const space = call('_CGColorSpaceCreateDeviceRGB');
  const context = call('_CGBitmapContextCreateWithData', 0x6000, 1, 1, 8, 4, space, 1, 0x4321, 0x99);
  expect(context).not.toBe(0);
  expect(call('_CGBitmapContextGetData', context)).toBe(0x6000);
  await call('_CGContextRelease', context);
  expect(calls).toEqual([[0x4321, 0x99, 0x6000]]);
  expect(cg.owns(context)).toBe(false);
  const plain = call('_CGBitmapContextCreate', 0x6000, 1, 1, 8, 4, space, 1);
  await call('_CGContextRelease', plain);
  expect(calls).toHaveLength(1);
});

test('the text matrix is stored per context with the text position as its translation', async () => {
  const target = matrixCanvas(10, 10);
  await inContext(target, ({call, floats, scratch, context}) => {
    const out = scratch();
    call('_CGContextGetTextMatrix', out, context);
    expect(floats(out, 6)).toEqual([1, 0, 0, 1, 0, 0]);
    call('_CGContextSetTextMatrix', context, ...f(2, 0, 0, 3, 4, 5));
    call('_CGContextGetTextMatrix', out, context);
    expect(floats(out, 6)).toEqual([2, 0, 0, 3, 4, 5]);
    call('_CGContextSetTextPosition', context, ...f(7, 8));
    call('_CGContextGetTextMatrix', out, context);
    expect(floats(out, 6)).toEqual([2, 0, 0, 3, 7, 8]);
  });
});
