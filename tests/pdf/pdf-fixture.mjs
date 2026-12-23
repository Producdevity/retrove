import {vi} from 'vite-plus/test';
import {coreGraphics} from '../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {fixture} from '../objc/fixture.mjs';
import {withFramework} from '../objc/framework.mjs';
import {guestValues} from '../objc/guest-values.mjs';
import {rasterCanvases} from './raster-canvas.mjs';

const word = value => new Uint32Array(new Float32Array([value]).buffer)[0];

/** The PDF functions over raster canvases. `F` makes a float argument; `on(address, run)` is guest code. */
export async function pdfFixture(t, {files = new Map(), parts = ['PDF']} = {}) {
  rasterCanvases(vi, t);
  const hooks = new Map();
  const callGuest = async (target, args) => (await hooks.get(target)?.(...args)) ?? 0;
  const x = await fixture(t, callGuest, files);
  const cg = coreGraphics(x.cpu, x.heap, {...x.objc, fonts: x.objc.installedFonts}, {
    callGuest, readFile: async path => files.get(path), urlPath: url => x.objc.fileURLPath(url),
  });
  x.objc.attachCoreGraphics(cg);
  for (const part of parts) await withFramework(x, part);
  const call = async (name, ...words) => {
    const run = x.objc.funcs[`_${name}`] ?? cg.funcs[`_${name}`];
    if (!run) throw Error(`missing ${name}`);
    return run(i => words.flat()[i] ?? 0);
  };
  const F = (...values) => values.map(word);
  const slot = () => x.heap.zero(16);
  const floats = (at, count) => [...new Float32Array(x.cpu.read(at, count * 4).slice().buffer)].map(value => Math.round(value * 1000) / 1000);
  const text = value => x.heap.string(value);
  const values = guestValues(x);
  const data = async bytes => { const at = x.heap.zero(bytes.length + 1); x.cpu.write(at, bytes); return call('CFDataCreate', 0, at, bytes.length); };
  const dataBytes = async pointer => x.cpu.read(await call('CFDataGetBytePtr', pointer), await call('CFDataGetLength', pointer)).slice();
  const open = async bytes => call('CGPDFDocumentCreateWithProvider', await call('CGDataProviderCreateWithCFData', await data(bytes)));
  /** A bitmap context and a reader for the color of a unit from the bottom left. */
  const bitmap = async (width = 20, height = 20) => {
    const context = await call('CGBitmapContextCreate', 0, width, height, 8, width * 4, await call('CGColorSpaceCreateDeviceRGB'), 1);
    return {context, at: (px, y) => cg.parts.objects.context(context).canvas.pixel(px, height - 1 - y).join()};
  };
  return {...x, ...values, cg, call, F, slot, floats, cText: text, data, dataBytes, open, bitmap, on: (address, run) => { hooks.set(address, run); return address; }};
}
