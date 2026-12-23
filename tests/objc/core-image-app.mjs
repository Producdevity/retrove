import {vi} from 'vite-plus/test';
import {coreGraphics} from '../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {fixture} from './fixture.mjs';
import {withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';
import {pixelPage} from './pixel-canvas.mjs';

/** A runtime with Core Graphics and Core Image, and short ways to make images. */
export async function coreImageApp(t, call, options = {}) {
  const page = pixelPage();
  vi.stubGlobal('document', page.document);
  t.onTestFinished(() => vi.unstubAllGlobals());
  const mediaHost = {ownerDocument:page.document, append: () => {}, querySelector: () => null, querySelectorAll: () => []};
  const x = await fixture(t, call, new Map(), {mediaHost, ...options}), cg = coreGraphics(x.cpu, x.heap, x.objc);
  x.objc.attachCoreGraphics(cg);
  const values = guestValues(x);
  // Before the part loads, a UIImage already knows that it has no CIImage.
  const plain = await x.send(x.cls('UIImage'), 'imageWithCGImage:', cg.createImage(1, 1, [9, 8, 7, 255]));
  const without = await x.send(plain, 'CIImage');
  await withFramework(x, 'CoreImage');
  const bits = (...numbers) => numbers.map(floatBits);
  const make = async (name, selector, ...args) => x.send(x.cls(name), selector, ...args);
  /** A structure of floats that a message returns. */
  const floats = async (count, self, selector, ...args) => {
    const at = x.heap.zero(count * 4);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return Array.from({length:count}, (_, index) => floatFromBits(x.read(at + index * 4)));
  };
  const cgImage = (width, height, rgba) => cg.createImage(width, height, rgba);
  const image = (width, height, rgba) => make('CIImage', 'imageWithCGImage:', cgImage(width, height, rgba));
  const extent = pointer => floats(4, pointer, 'extent');
  const context = await make('CIContext', 'contextWithOptions:', 0);
  /** The RGBA bytes a CIContext makes of a rectangle, or of the whole extent. */
  const rendered = async (pointer, rect) => {
    const made = await x.send(context, 'createCGImage:fromRect:', pointer, ...bits(...rect ?? await extent(pointer)));
    return made ? [...cg.pixels(made).rgba] : undefined;
  };
  const filter = async (name, inputs = {}) => {
    const made = await make('CIFilter', 'filterWithName:', await values.str(name));
    for (const [key, value] of Object.entries(inputs)) await x.send(made, 'setValue:forKey:', value, await values.str(key));
    return made;
  };
  const number = value => make('NSNumber', 'numberWithFloat:', floatBits(value));
  return {...x, ...values, cg, plain, without, bits, make, floats, cgImage, image, extent, context, rendered, filter, number};
}
