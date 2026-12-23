import { vi } from 'vite-plus/test';
import { fixture } from './fixture.mjs';
import { guestValues } from './guest-values.mjs';
import { coreGraphics } from '../../src/runtime/graphics/core-graphics/coregraphics.ts';

const word = value => new Uint32Array(new Float32Array([value]).buffer)[0];
export const float = value => new Float32Array(new Uint32Array([value]).buffer)[0];
const doubled = value => [...new Uint32Array(new Float64Array([value]).buffer)];
export const double = value => new Float64Array(new BigUint64Array([value]).buffer)[0];

/**
 * CoreText over a runtime whose canvas makes every character half the font size wide, with ink from
 * the baseline to 70 percent of the size. Numbers in a call are integers; F and D make floats and doubles.
 */
export async function coreTextFixture(t, { files = new Map(), info, guest = () => {} } = {}) {
  const drawn = [], font = canvas => Number(/([\d.]+)px/.exec(canvas.font)[1]);
  const canvas = {
    font: '', fillStyle: '', putImageData() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), setTransform() {}, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    save() {}, restore() {}, scale() {}, transform: (...m) => void drawn.push(['matrix', ...m]),
    translate: (x, y) => void drawn.push(['at', x, y]),
    fillText: (text, x, y) => void drawn.push([text, x, y, canvas.font]), strokeText() {},
    measureText(text) {
      const size = font(this), width = Array.from(text).length * size / 2, ink = text.trim() ? 1 : 0;
      return { width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width * ink, actualBoundingBoxAscent: size * 0.7 * ink, actualBoundingBoxDescent: 0 };
    },
  };
  canvas.canvas = { width: 1, height: 1 };
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return canvas; } });
  t.onTestFinished(() => vi.unstubAllGlobals());
  const x = await fixture(t, guest, files, {}, info ? { info } : {}), values = guestValues(x);
  const cg = coreGraphics(x.cpu, x.heap, { ...x.objc, fonts: x.objc.installedFonts }, {
    readFile: async path => files.get(path), urlPath: url => x.objc.fileURLPath(url),
  });
  x.objc.attachCoreGraphics(cg);
  const F = value => [word(value)], D = value => doubled(value);
  const call = (name, ...args) => { const words = args.flat(), fn = cg.funcs[`_${name}`] ?? x.objc.funcs[`_${name}`]; return fn(i => words[i] ?? 0); };
  const at = (values_ = []) => { const p = x.heap.zero(Math.max(values_.length, 16) * 4); values_.forEach((value, i) => x.write(p + i * 4, value)); return p; };
  const floats = (p, count) => [...new Float32Array(x.cpu.read(p, count * 4).slice().buffer)].map(value => Math.round(value * 1000) / 1000);
  const ints = (p, count) => [...new Int32Array(x.cpu.read(p, count * 4).slice().buffer)];
  const shorts = (p, count) => [...new Uint16Array(x.cpu.read(p, count * 2).slice().buffer)];
  const units = text => { const p = x.heap.zero(text.length * 2 + 2); x.cpu.write(p, new Uint8Array(Uint16Array.from(text, c => c.charCodeAt(0)).buffer)); return p; };
  const font_ = async (name, size) => call('CTFontCreateWithName', await values.str(name), F(size), 0);
  const attributed = async (text, attributes) => {
    const string = await x.send(await x.send(x.cls('NSMutableAttributedString'), 'alloc'), 'initWithString:', await values.str(text));
    for (const [name, value, from = 0, length = text.length] of attributes)
      await x.send(string, 'addAttribute:value:range:', await values.str(name), value, from, length);
    return string;
  };
  const context = async () => call('CGBitmapContextCreate', 0, 8, 8, 8, 32, await call('CGColorSpaceCreateDeviceRGB'), 1);
  return { ...x, ...values, cg, call, F, D, at, floats, ints, shorts, units, drawn, makeFont: font_, attributed, context };
}
