import {coreGraphics} from '../../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {doubleFromBits, doubleWords, floatBits, floatFromBits, writeDouble} from '../../../src/runtime/ios/abi/scalars.ts';
import {withFramework} from '../framework.mjs';
import {pixelPage} from '../pixel-canvas.mjs';
import {serviceApp} from '../service-app.mjs';
import {vi} from 'vite-plus/test';

/** Typed messages to MapKit objects: `words` spreads doubles over the argument words. */
export function mapValues(x) {
  const words = (...values) => values.flatMap(doubleWords);
  const floats = (...values) => values.map(floatBits);
  const pairAt = at => [x.read(at), x.read(at + 4)];
  const doubles = async (count, self, selector, ...args) => {
    const at = x.heap.zero(count * 8);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return Array.from({length:count}, (_, index) => doubleFromBits(...pairAt(at + index * 8)));
  };
  const point = async (count, self, selector, ...args) => {
    const at = x.heap.zero(count * 4);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return Array.from({length:count}, (_, index) => floatFromBits(x.read(at + index * 4)));
  };
  /** Calls a C function that returns a structure of doubles. */
  const call = async (count, name, ...args) => {
    const at = x.heap.zero(count * 8);
    await x.f(name, at, ...args);
    return Array.from({length:count}, (_, index) => doubleFromBits(...pairAt(at + index * 8)));
  };
  const doubleArray = (...values) => {
    const at = x.heap.zero(values.length * 8);
    values.forEach((value, index) => writeDouble(x.write, at + index * 8, value));
    return at;
  };
  const annotation = async (latitude, longitude, title = '') => {
    const made = await x.make('MKPointAnnotation');
    await x.send(made, 'setCoordinate:', ...words(latitude, longitude));
    if (title) await x.send(made, 'setTitle:', await x.str(title));
    return made;
  };
  return {words, floats, doubles, point, call, doubleArray, annotation};
}

/** An app with MapKit; `log` has the delegate's messages by name, without the map. */
export async function mapApp(t, selectors = []) {
  const page = pixelPage();
  vi.stubGlobal('document', page.document);
  t.onTestFinished(() => vi.unstubAllGlobals());
  const gates = new Map(), hostGate = (_, implementation) => {
    const address = 0x9000 + gates.size * 4;
    gates.set(address, args => implementation(index => args[index] ?? 0));
    return address;
  };
  const mediaHost = {ownerDocument:page.document, append: () => {}, querySelector: () => null, querySelectorAll: () => []};
  const x = await serviceApp(t, selectors, {mediaHost, hostGate}, pc => gates.get(pc)), graphics = coreGraphics(x.cpu, x.heap, x.objc);
  x.objc.attachCoreGraphics(graphics);
  await withFramework(x, 'MapKit');
  const app = {...x, ...mapValues(x)};
  app.log = () => x.calls.splice(0).filter(([pc]) => pc < x.selectorFor(selectors.length)).map(([pc, args]) => [selectors[(pc - x.selectorFor(0)) / 0x10], ...args.slice(3)]);
  app.names = () => app.log().map(([name]) => name);
  app.answer = (selector, reply) => x.hooks.set(x.selectorFor(selectors.indexOf(selector)), args => reply(...args.slice(3)));
  /** A 320 by 480 map in the window. */
  app.map = async () => {
    const map = await x.make('MKMapView', 'initWithFrame:', ...app.floats(0, 0, 320, 480));
    await x.send(map, 'setDelegate:', x.state.observer);
    await x.send(await x.send(x.state.root, 'view'), 'addSubview:', map);
    return map;
  };
  /** Calls a block that MapKit handed to the app. */
  app.callBlock = (block, ...args) => gates.get(x.read(block + 12))([block, ...args]);
  /** Draws a view of a size into pixels, one for each point; returns a reader of their colors. */
  app.render = async (view, width, height) => {
    await x.f('_UIGraphicsBeginImageContextWithOptions', ...app.floats(width, height), 0, ...app.floats(1));
    const canvas = page.canvases.at(-1);
    await x.send(await x.send(view, 'layer'), 'renderInContext:', graphics.funcs._UIGraphicsGetCurrentContext(() => 0));
    await x.f('_UIGraphicsEndImageContext');
    return (left, top) => page.pixel(canvas, left, top).slice(0, 3);
  };
  return app;
}
export const near = (actual, expected, tolerance = 1e-6) =>
  actual.length === expected.length && actual.every((value, index) => Math.abs(value - expected[index]) <= tolerance);
