import {floatBits, floatFromBits} from '../src/runtime/ios/abi/scalars.ts';
import {coreGraphics} from '../src/runtime/graphics/core-graphics/coregraphics.ts';

export const word = floatBits;
export const asFloat = floatFromBits;

/** A canvas stand-in that keeps a real transform matrix and records path and clip calls. */
export function matrixCanvas(width = 100, height = 200) {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [], calls = [];
  const multiply = (a2, b2, c2, d2, e2, f2) => {
    const [a, b, c, d, e, f] = m;
    m = [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
  };
  const record = name => (...values) => void calls.push([name, ...values]);
  return {
    calls, canvas: {width, height}, imageSmoothingEnabled: true, globalAlpha: 1,
    getTransform: () => ({a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5]}),
    setTransform: (...v) => { m = [v[0] ?? 1, v[1] ?? 0, v[2] ?? 0, v[3] ?? 1, v[4] ?? 0, v[5] ?? 0]; },
    save: () => void stack.push([...m]), restore: () => { m = stack.pop() ?? m; },
    translate: (x, y) => multiply(1, 0, 0, 1, x, y), scale: (x, y) => multiply(x, 0, 0, y, 0, 0), transform: multiply,
    rotate: a => multiply(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0),
    beginPath: record('beginPath'), moveTo: record('moveTo'), lineTo: record('lineTo'), closePath: record('closePath'),
    rect: record('rect'), ellipse: record('ellipse'), arc: record('arc'), arcTo: record('arcTo'),
    bezierCurveTo: record('bezierCurveTo'), quadraticCurveTo: record('quadraticCurveTo'),
    clip: record('clip'), fill: record('fill'), stroke: record('stroke'), fillRect: record('fillRect'),
    createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}), putImageData: record('putImageData'),
    getImageData: () => ({data: Uint8ClampedArray.of(0x12, 0x34, 0x56, 255)}), drawImage: record('drawImage'), getLineDash: () => [], setLineDash: () => undefined,
    isPointInPath: () => true, isPointInStroke: () => false,
  };
}

/** Quartz over a flat guest memory, with the CF functions the data providers and arrays need. */
export function quartzFixture({callGuest, cfArrays = new Map(), cfData = new Map()} = {}) {
  const memory = new Uint8Array(0x20000), view = new DataView(memory.buffer);
  let next = 0x1000, nextObject = 0x9000;
  const cpu = {read: (a, n) => memory.slice(a, a + n), write: (a, b) => memory.set(b, a)};
  const heap = {zero: size => { const a = next; next += Math.max(size, 4) + 4; return a; }, free: () => undefined};
  const objc = {
    funcs: {
      _CFDataGetLength: a => cfData.get(a(0))?.length ?? 0,
      _CFDataGetBytePtr: a => { const bytes = cfData.get(a(0)); if (!bytes) return 0; const at = next; memory.set(bytes, at); next += bytes.length + 4; return at; },
      _CFDataCreate: a => { const bytes = memory.slice(a(1), a(1) + a(2)); const object = nextObject += 16; cfData.set(object, bytes); return object; },
      _CFArrayGetCount: a => cfArrays.get(a(0))?.length ?? 0,
      _CFArrayGetValueAtIndex: a => cfArrays.get(a(0))?.[a(1)] ?? 0,
    },
    retainObject: () => 1, releaseObject: () => 1, currentThreadId: () => 1, stringText: () => '',
  };
  const cg = coreGraphics(cpu, heap, objc, {callGuest});
  const call = (name, ...words) => {
    const run = cg.funcs[name];
    if (!run) throw Error(`missing ${name}`);
    return run(i => words[i] ?? 0);
  };
  const floats = (address, count) => Array.from({length: count}, (_, i) => floatFromBits(view.getUint32(address + i * 4, true)));
  const scratch = () => { const a = next; next += 64; return a; };
  const writeFloats = (values) => { const a = scratch(); values.forEach((v, i) => view.setUint32(a + i * 4, floatBits(v), true)); return a; };
  return {cg, call, floats, scratch, writeFloats, memory, view, cfArrays, cfData};
}
