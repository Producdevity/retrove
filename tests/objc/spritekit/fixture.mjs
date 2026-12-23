import {vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from '../fixture.mjs';
import {withFramework} from '../framework.mjs';
import {guestValues} from '../guest-values.mjs';
import {doubleFromBits, doubleWords, floatBits, floatFromBits} from '../../../src/runtime/ios/abi/scalars.ts';
import {fileImports} from '../../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../../memory-storage.mjs';
import {fakePage} from './fake-page.mjs';
import {coreGraphics} from '../../../src/runtime/graphics/core-graphics/coregraphics.ts';

export const F = floatBits, D = doubleWords;
const BLOCK_CODE = 0x9001;

/** A SpriteKit app without a run loop: `at(ms)` sets the clock and `frame(view, ms)` runs one frame. */
export async function spriteKit(t, {files = new Map(), draw = false, methods = {}, audio, late = false} = {}) {
  const page = draw ? fakePage() : undefined;
  const blocks = new Map(), handlers = new Map(), calls = [];
  const options = (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {}, has: path => files.has(path), read: async path => files.get(path), entries: new Map([...files].map(([path, bytes]) => [path, {size: bytes.length}]))};
    return {audioOutput: audio && (() => audio), mediaHost: page && {ownerDocument: page.document, append: () => {}}, sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
  };
  let time = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  t.onTestFinished(() => { vi.restoreAllMocks(); });
  const x = await fixture(t, async (pc, args) => {
    const block = pc === BLOCK_CODE ? blocks.get(args[0]) : undefined;
    if (block) return (await block(...args.slice(1))) ?? 0;
    const handler = handlers.get(pc);
    if (!handler) throw Error(`Unexpected guest call at ${pc.toString(16)}`);
    calls.push(handler.name);
    return (await handler.run(...args)) ?? 0;
  }, files, options);
  const cg = coreGraphics(x.cpu, x.heap, x.objc);
  x.objc.attachCoreGraphics(cg);
  if (!late) await withFramework(x, 'SpriteKit');
  x.objc.setDispatch({copy: async value => value, release: async () => {}, retainQueue: () => {}, releaseQueue: async () => {}, enqueue: async (queue, block, args, done) => { queued.push({queue, block}); await done?.(); }});
  const queued = [];
  let next = 0xa000;
  /** Subclasses `base`; each method is `(self, selector, ...words)` and is logged in `calls`. */
  const subclass = (name, base, overrides) => {
    const list = Object.entries(overrides).map(([selector, run]) => {
      const pc = next += 0x10;
      handlers.set(pc, {name: selector, run});
      return [selector, pc];
    });
    return x.instance(name, list, [], typeof base === 'string' ? x.cls(base) : base);
  };
  const classes = Object.entries(methods).map(([name, [base, overrides]]) => subclass(name, base, overrides));
  if (classes.length) x.install({'__objc_classlist': classes});
  const values = guestValues(x);
  const floats = async (count, self, selector, ...args) => {
    const at = x.heap.zero(count * 4);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    const result = [...new Float32Array(x.cpu.read(at, count * 4).slice().buffer)];
    x.heap.free(at);
    return result;
  };
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(typeof name === 'string' ? x.cls(name) : name, 'alloc'), initializer, ...args);
  const kit = {
    ...x, ...values, calls, page, cg: (name, ...args) => cg.funcs[name](i => args[i] ?? 0), queued, make, subclass,
    classes: Object.fromEntries(Object.keys(methods).map((name, index) => [name, classes[index]])),
    float: async (self, selector, ...args) => floatFromBits(await x.send(self, selector, ...args)),
    double: async (self, selector, ...args) => doubleFromBits(...split(await x.send(self, selector, ...args))),
    point: (self, selector, ...args) => floats(2, self, selector, ...args),
    rect: (self, selector, ...args) => floats(4, self, selector, ...args),
    /** A guest block that runs `run(...words)`. */
    block: run => { const pointer = x.heap.zero(20); x.write(pointer + 12, BLOCK_CODE); blocks.set(pointer, run); return pointer; },
    color: (...rgba) => x.send(x.cls('UIColor'), 'colorWithRed:green:blue:alpha:', ...rgba.map(F)),
    node: async (parent, name, px = 0, py = 0) => {
      const node = await make('SKNode');
      if (name) await x.send(node, 'setName:', await values.str(name));
      await x.send(node, 'setPosition:', F(px), F(py));
      if (parent) await x.send(parent, 'addChild:', node);
      return node;
    },
    sprite: async (parent, px, py, width, height, color = [1, 0, 0, 1]) => {
      const sprite = await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithColor:size:', await kit.color(...color), F(width), F(height));
      await x.send(sprite, 'setPosition:', F(px), F(py));
      if (parent) await x.send(parent, 'addChild:', sprite);
      return sprite;
    },
    action: (selector, ...args) => x.send(x.cls('SKAction'), selector, ...args),
    actions: async (selector, ...list) => x.send(x.cls('SKAction'), selector, await values.array(list)),
    /** An SKView in a window. */
    view: async (width = 320, height = 480) => {
      const window = await make('UIWindow', 'initWithFrame:', ...[0, 0, 320, 480].map(F));
      const view = await make('SKView', 'initWithFrame:', ...[0, 0, width, height].map(F));
      await x.send(window, 'addSubview:', view);
      await x.send(window, 'makeKeyAndVisible');
      return view;
    },
    scene: (width = 320, height = 480, cls = 'SKScene') => make(cls, 'initWithSize:', F(width), F(height)),
    present: async (scene) => {
      const view = await kit.view();
      await x.send(view, 'presentScene:', scene);
      await kit.frame(view, 0);
      return view;
    },
    /** Lets `ms` pass and runs a frame. */
    frame: async (view, ms = 0) => { time += ms; page?.clear(); await x.send(view, '_skFrame:', 0); },
    /** Runs a frame and returns its draw calls. */
    draws: async (view, ms = 0) => { await kit.frame(view, ms); return page.draws(); },
    now: () => time / 1000,
    raises: async (task, pattern) => assert.rejects(task, pattern),
  };
  return kit;
}
function split(value) {
  assert.equal(typeof value, 'bigint');
  return [Number(value & 0xffffffffn), Number(value >> 32n)];
}
export function near(actual, expected, tolerance = 1e-3) {
  const list = Array.isArray(actual) ? actual : [actual], wanted = Array.isArray(expected) ? expected : [expected];
  assert.equal(list.length, wanted.length);
  list.forEach((value, index) => assert.ok(Math.abs(value - wanted[index]) <= tolerance, `${JSON.stringify(list)} is not near ${JSON.stringify(wanted)}`));
}
export const wordsToDouble = doubleFromBits;
export const wordsToFloat = floatFromBits;

/** Lets the page work, then turns the main run loop once. */
export const turn = async k => {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  await k.f('_CFRunLoopRunInMode', await k.str('kCFRunLoopDefaultMode'), 0, 0, 0);
};
