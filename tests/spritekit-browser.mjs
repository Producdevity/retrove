import {fixture} from './objc/fixture.mjs';
import {coreGraphics} from '../src/runtime/graphics/core-graphics/coregraphics.ts';
import {doubleWords as D, floatBits as F} from '../src/runtime/ios/abi/scalars.ts';
import {DEMANDED} from '../src/runtime/ios/frameworks/catalog.ts';

const RED = [1, 0, 0, 1], GREEN = [0, 1, 0, 1], BLUE = [0, 0, 1, 1], WHITE = [1, 1, 1, 1];
const pixel = (...rgb) => `rgb(${rgb.join()})`;
/** A PNG of colored blocks: `rows` of CSS colors, each `size` pixels wide and high. */
async function png(rows, size = 4) {
  const canvas = Object.assign(document.createElement('canvas'), {width: rows[0].length * size, height: rows.length * size}), context = canvas.getContext('2d');
  rows.forEach((row, y) => row.forEach((color, x) => { context.fillStyle = color; context.fillRect(x * size, y * size, size, size); }));
  return new Uint8Array(await (await new Promise(resolve => { canvas.toBlob(resolve); })).arrayBuffer());
}
const atlas = new TextEncoder().encode(`<?xml version="1.0"?><plist version="1.0"><dict><key>images</key><array><dict><key>path</key><string>set.1.png</string><key>subimages</key><array>
<dict><key>name</key><string>turned.png</string><key>textureRect</key><string>{{0, 0}, {8, 16}}</string><key>spriteOffset</key><string>{0, 0}</string><key>spriteSourceSize</key><string>{16, 8}</string><key>textureRotated</key><true/></dict>
</array></dict></array></dict></plist>`);

/** An SKView of 100 by 100 points on a page, without a run loop: `frame(ms)` lets time pass and draws. */
export async function spriteKitPage(host = document.body, size = 100) {
  const closers = [], files = new Map([
    ['Payload/Test.app/quad.png', await png([['red', 'lime'], ['blue', 'white']])],
    // Turned clockwise in the sheet, so the left half of the image is at the top.
    ['Payload/Test.app/set.atlasc/set.1.png', await png([['red', 'red'], ['red', 'red'], ['blue', 'blue'], ['blue', 'blue']])],
    ['Payload/Test.app/set.atlasc/set.plist', atlas],
  ]);
  let time = performance.now();
  const clock = performance.now;
  performance.now = () => time;
  closers.push(() => { performance.now = clock; });
  const x = await fixture({onTestFinished: task => closers.push(task)}, () => 0, files, {mediaHost: host});
  const cg = coreGraphics(x.cpu, x.heap, x.objc);
  x.objc.attachCoreGraphics(cg);
  const make = async (name, selector, ...args) => x.send(await x.send(x.cls(name), 'alloc'), selector, ...args);
  const str = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  const color = rgba => x.send(x.cls('UIColor'), 'colorWithRed:green:blue:alpha:', ...rgba.map(F));
  const window = await make('UIWindow', 'initWithFrame:', ...[0, 0, size, size].map(F)), view = await make('SKView', 'initWithFrame:', ...[0, 0, size, size].map(F));
  await x.send(window, 'addSubview:', view);
  await x.send(window, 'makeKeyAndVisible');
  const kit = {
    x, cg: (name, ...args) => cg.funcs[name](i => args[i] ?? 0), make, str, color, view,
    scene: async rgba => { const scene = await make('SKScene', 'initWithSize:', F(size), F(size)); await x.send(scene, 'setBackgroundColor:', await color(rgba)); return scene; },
    present: async (scene, transition = 0) => { await x.send(view, 'presentScene:transition:', scene, transition); },
    place: async (parent, node, px, py) => { await x.send(node, 'setPosition:', F(px), F(py)); if (parent) await x.send(parent, 'addChild:', node); return node; },
    box: async (parent, px, py, width, height, rgba) => kit.place(parent, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithColor:size:', await color(rgba), F(width), F(height)), px, py),
    tick: async ms => { time += ms; await x.send(view, '_skFrame:', 0); },
    /** Draws a frame and returns a reader of its pixels by view point. */
    frame: async ms => {
      await kit.tick(ms);
      const copy = document.createElement('canvas'), source = kit.canvas();
      copy.width = source.width; copy.height = source.height;
      const context = copy.getContext('2d');
      context.drawImage(source, 0, 0);
      return (px, py) => pixel(...context.getImageData(px * source.width / size, py * source.height / size, 1, 1).data.slice(0, 3));
    },
    close: async () => { for (const task of closers.reverse()) await task(); },
  };
  const create = document.createElement.bind(document);
  let drawn;
  document.createElement = (...args) => {
    const element = create(...args), get = element.getContext?.bind(element);
    if (get) element.getContext = (kind, ...rest) => { if (kind === 'webgl2') drawn = element; return get(kind, ...rest); };
    return element;
  };
  closers.push(() => { document.createElement = create; });
  kit.canvas = () => drawn;
  return kit;
}
function check(name, actual, expected, tolerance = 2) {
  const values = [actual, expected].map(text => text.match(/\d+/g).map(Number));
  if (values[0].some((value, index) => Math.abs(value - values[1][index]) > tolerance)) throw Error(`${name}: ${actual} instead of ${expected}`);
}
/** Draws one of everything and checks the pixels; returns how many were checked. */
export async function renderSpriteKit() {
  const kit = await spriteKitPage(), {x, box, place, frame} = kit;
  let checked = 0;
  const expect = (name, at, px, py, ...rgb) => { check(name, at(px, py), pixel(...rgb)); checked++; };
  try {
    const scene = await kit.scene([0, 0, 0.5, 1]);
    await kit.present(scene);
    // Solid color, half transparent over the background.
    await box(scene, 10, 90, 10, 10, RED);
    await box(scene, 30, 90, 10, 10, [1, 1, 1, 0.5]);
    // A texture, upright; then nearest filtering would give the same blocks.
    const texture = await x.send(x.cls('SKTexture'), 'textureWithImageNamed:', await kit.str('quad'));
    await x.send(texture, 'setFilteringMode:', 0);
    await place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', texture, F(20), F(20)), 50, 90);
    // The same, turned a quarter to the left.
    const turned = await place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', texture, F(20), F(20)), 80, 90);
    await x.send(turned, 'setZRotation:', F(Math.PI / 2));
    // A colorized texture.
    const tinted = await place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', texture, F(20), F(20)), 10, 65);
    await x.send(tinted, 'setColor:', await kit.color(BLUE));
    await x.send(tinted, 'setColorBlendFactor:', F(1));
    // An image that is rotated inside an atlas.
    const packed = await x.send(await x.send(x.cls('SKTextureAtlas'), 'atlasNamed:', await kit.str('set')), 'textureNamed:', await kit.str('turned'));
    await place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', packed, F(20), F(20)), 40, 65);
    // Blend modes over a gray square.
    await box(scene, 75, 65, 50, 20, [0.4, 0.4, 0.4, 1]);
    for (const [index, mode] of [1, 2, 3, 4, 5].entries()) await x.send(await box(scene, 55 + index * 10, 65, 8, 20, [0.6, 0.2, 0, 1]), 'setBlendMode:', mode);
    // A crop node with a small mask.
    const crop = await place(scene, await x.send(x.cls('SKCropNode'), 'node'), 10, 40);
    await box(crop, 0, 0, 20, 20, GREEN);
    await x.send(crop, 'setMaskNode:', await box(undefined, 5, 0, 10, 20, WHITE));
    // Two overlapping boxes at half strength, blended as one.
    const effect = await place(scene, await x.send(x.cls('SKEffectNode'), 'node'), 35, 40);
    await box(effect, 0, 0, 10, 10, RED);
    await box(effect, 5, 0, 10, 10, RED);
    await x.send(effect, 'setAlpha:', F(0.5));
    await x.send(effect, 'setShouldEnableEffects:', 1);
    // A shape filled green with a thick white line.
    const shape = await place(scene, await x.send(x.cls('SKShapeNode'), 'node'), 60, 30), path = kit.cg('_CGPathCreateMutable');
    kit.cg('_CGPathAddRect', path, 0, F(0), F(0), F(20), F(20));
    await x.send(shape, 'setPath:', path);
    await x.send(shape, 'setFillColor:', await kit.color(GREEN));
    await x.send(shape, 'setLineWidth:', F(4));
    // Text: a wide dash of blocks to hit.
    const label = await place(scene, await x.send(x.cls('SKLabelNode'), 'labelNodeWithFontNamed:', await kit.str('Helvetica')), 50, 5);
    await x.send(label, 'setText:', await kit.str('\u2588\u2588\u2588'));
    await x.send(label, 'setFontColor:', await kit.color([1, 1, 0, 1]));
    await x.send(label, 'setFontSize:', F(16));
    // The same picture through a UIImage.
    const image = await x.send(x.cls('UIImage'), 'imageNamed:', await kit.str('quad'));
    const pictured = await place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:', await x.send(x.cls('SKTexture'), 'textureWithImage:', image)), 92, 25);
    await x.send(pictured, 'setSize:', F(10), F(10));
    // One green particle that stays, tinted from a white image by an emitter.
    const emitter = await place(scene, await x.send(x.cls('SKEmitterNode'), 'node'), 92, 38);
    for (const [setter, ...words] of [['setParticleBirthRate:', F(1000)], ['setNumParticlesToEmit:', 1], ['setParticleLifetime:', F(100)], ['setParticleSize:', F(10), F(10)], ['setParticleAlpha:', F(0.5)], ['setParticleColor:', await kit.color(GREEN)]]) await x.send(emitter, setter, ...words);
    await frame(0);
    const at = await frame(16);
    expect('background', at, 95, 95, 0, 0, 128);
    expect('solid', at, 10, 10, 255, 0, 0);
    expect('transparent', at, 30, 10, 128, 128, 191);
    for (const [name, px, py, ...rgb] of [['top left', 45, 5, 255, 0, 0], ['top right', 55, 5, 0, 255, 0], ['bottom left', 45, 15, 0, 0, 255], ['bottom right', 55, 15, 255, 255, 255]]) expect(name, at, px, py, ...rgb);
    for (const [name, px, py, ...rgb] of [['turned top left', 75, 5, 0, 255, 0], ['turned bottom left', 75, 15, 255, 0, 0], ['turned bottom right', 85, 15, 0, 0, 255]]) expect(name, at, px, py, ...rgb);
    expect('colorized red', at, 5, 30, 0, 0, 0);
    expect('colorized white', at, 15, 40, 0, 0, 255);
    expect('atlas left', at, 35, 35, 255, 0, 0);
    expect('atlas right', at, 45, 35, 0, 0, 255);
    for (const [index, ...rgb] of [[0, 255, 153, 102], [1, 0, 51, 102], [2, 61, 20, 0], [3, 122, 41, 0], [4, 194, 133, 102]]) expect(`blend ${index}`, at, 55 + index * 10, 35, ...rgb);
    expect('cropped away', at, 5, 60, 0, 0, 128);
    expect('cropped', at, 15, 60, 0, 255, 0);
    expect('effect', at, 32, 60, 128, 0, 64);
    expect('effect overlap', at, 38, 60, 128, 0, 64);
    expect('shape fill', at, 70, 60, 0, 255, 0);
    expect('shape line', at, 60, 60, 255, 255, 255);
    expect('image left', at, 89, 72, 255, 0, 0);
    expect('image right', at, 95, 72, 0, 255, 0);
    expect('particle', at, 92, 62, 0, 128, 64);
    expect('text', at, 50, 92, 255, 255, 0);
    // The next scene is pushed in from the right.
    const next = await kit.scene(GREEN);
    await kit.present(next, await x.send(x.cls('SKTransition'), 'pushWithDirection:duration:', 3, ...D(1)));
    await frame(0);
    const half = await frame(500);
    expect('outgoing', half, 45, 95, 0, 0, 128);
    expect('outgoing text', half, 2, 90, 255, 255, 0);
    expect('outgoing texture', half, 5, 5, 0, 255, 0);
    expect('incoming', half, 75, 85, 0, 255, 0);
    return checked;
  } finally {
    await kit.close();
  }
}
/** Draws filtered nodes, whose colors a shader changes; returns how many pixels were checked. */
export async function renderFilters() {
  const kit = await spriteKitPage(), {x, box, place, frame} = kit;
  let checked = 0;
  const expect = (name, at, px, py, ...rgb) => { check(name, at(px, py), pixel(...rgb)); checked++; };
  const filtered = async (parent, px, py, name, inputs = {}) => {
    const filter = await x.send(x.cls('CIFilter'), 'filterWithName:', await kit.str(name)), effect = await place(parent, await x.send(x.cls('SKEffectNode'), 'node'), px, py);
    for (const [key, value] of Object.entries(inputs)) await x.send(filter, 'setValue:forKey:', await x.send(x.cls('NSNumber'), 'numberWithFloat:', F(value)), await kit.str(key));
    await x.send(effect, 'setFilter:', filter);
    return effect;
  };
  try {
    await x.objc.demanded.install(DEMANDED.filter(({name}) => name === 'CoreImage'));
    const scene = await kit.scene([0, 0, 0.5, 1]), texture = await x.send(x.cls('SKTexture'), 'textureWithImageNamed:', await kit.str('quad'));
    await x.send(texture, 'setFilteringMode:', 0);
    const quad = async parent => place(parent, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', texture, F(20), F(20)), 0, 0);
    await kit.present(scene);
    await quad(await filtered(scene, 15, 85, 'CIColorInvert'));
    await quad(await filtered(scene, 45, 85, 'CISepiaTone'));
    await quad(await filtered(scene, 75, 85, 'CIPhotoEffectMono'));
    await box(await filtered(scene, 15, 55, 'CIColorPosterize', {inputLevels: 6}), 0, 0, 20, 20, [0.32, 0.92, 0.28, 1]);
    await box(await filtered(scene, 45, 55, 'CIColorInvert'), 0, 0, 20, 20, [1, 1, 0, 0.5]);
    // A blur is computed outside WebGL and takes the shader's picture in.
    await quad(await filtered(await filtered(scene, 75, 55, 'CIGaussianBlur', {inputRadius: 0.5}), 0, 0, 'CIColorInvert'));
    // A box drawn afterwards shows that the shader leaves nothing behind.
    await box(scene, 50, 20, 10, 10, GREEN);
    for (const at of [await frame(0), await frame(16)]) {
      for (const [name, px, py, ...rgb] of [['inverted red', 10, 10, 0, 255, 255], ['inverted green', 20, 10, 255, 0, 255], ['inverted blue', 10, 20, 255, 255, 0], ['inverted white', 20, 20, 0, 0, 0]]) expect(name, at, px, py, ...rgb);
      expect('sepia white', at, 50, 20, 255, 252, 235);
      expect('sepia green', at, 50, 10, 196, 175, 124);
      expect('mono green', at, 80, 10, 233, 233, 233);
      expect('posterized', at, 15, 45, 102, 255, 51);
      expect('half transparent', at, 45, 45, 0, 0, 191);
      expect('blurred', at, 70, 40, 0, 255, 255);
      expect('blurred below', at, 80, 50, 0, 0, 0);
      expect('behind', at, 95, 95, 0, 0, 128);
      expect('afterwards', at, 50, 80, 0, 255, 0);
    }
    return checked;
  } finally {
    await kit.close();
  }
}
/** Milliseconds a frame takes with `count` live particles that move, turn and fade. */
export async function measureParticles(count = 1000, frames = 60) {
  const kit = await spriteKitPage(), {x} = kit, clock = Performance.prototype.now.bind(performance);
  try {
    const scene = await kit.scene([0, 0, 0, 1]), emitter = await kit.place(scene, await x.send(x.cls('SKEmitterNode'), 'node'), 50, 50);
    for (const [setter, value] of [['setParticleBirthRate:', count], ['setParticleLifetime:', 1], ['setParticleSpeed:', 40], ['setEmissionAngleRange:', 6.28], ['setParticleRotationSpeed:', 1], ['setParticleAlphaSpeed:', -0.5]]) await x.send(emitter, setter, F(value));
    await x.send(emitter, 'setParticleTexture:', await x.send(x.cls('SKTexture'), 'textureWithImageNamed:', await kit.str('quad')));
    await kit.present(scene);
    await kit.tick(16);
    await kit.tick(2000);
    const times = [];
    for (let i = 0; i < frames; i++) {
      const start = clock();
      await kit.tick(16);
      times.push(clock() - start);
    }
    times.sort((a, b) => a - b);
    return {count, median: times[frames >> 1], slowest: times.at(-1)};
  } finally {
    await kit.close();
  }
}
/** Seconds a frame takes on this machine with `count` moving sprites of one texture. */
export async function measureSpriteKit(count = 400, frames = 60) {
  const kit = await spriteKitPage(), {x} = kit, clock = Performance.prototype.now.bind(performance);
  try {
    const scene = await kit.scene([0, 0, 0, 1]), texture = await x.send(x.cls('SKTexture'), 'textureWithImageNamed:', await kit.str('quad'));
    await kit.present(scene);
    for (let i = 0; i < count; i++) {
      const sprite = await kit.place(scene, await x.send(x.cls('SKSpriteNode'), 'spriteNodeWithTexture:', texture), i % 100, i % 97);
      const move = await x.send(x.cls('SKAction'), 'moveByX:y:duration:', F(5), F(5), ...D(1));
      await x.send(sprite, 'runAction:', await x.send(x.cls('SKAction'), 'repeatActionForever:', move));
    }
    const times = [];
    for (let i = 0; i < frames; i++) {
      const start = clock();
      await kit.tick(16);
      times.push(clock() - start);
    }
    times.sort((a, b) => a - b);
    return {count, median: times[frames >> 1], slowest: times.at(-1)};
  } finally {
    await kit.close();
  }
}
