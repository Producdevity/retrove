import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F} from './fixture.mjs';

const files = () => new Map([['Payload/Test.app/ship.png', cgbiPng(4, 6, new Array(96).fill(255))]]);
async function components(k, object, selector) {
  const parts = k.heap.zero(16);
  await k.send(await k.send(object, selector), 'getRed:green:blue:alpha:', parts, parts + 4, parts + 8, parts + 12);
  return [...new Float32Array(k.cpu.read(parts, 16).slice().buffer)];
}

test('labels and shapes keep their font and colours', async t => {
  const k = await spriteKit(t, {draw: true}), label = await k.make('SKLabelNode', 'initWithFontNamed:', await k.str('Courier'));
  assert.equal(await k.text(await k.send(label, 'fontName')), 'Courier');
  near(await components(k, label, 'fontColor'), [1, 1, 1, 1]);
  await k.send(label, 'setFontName:', await k.str('Helvetica'));
  await k.send(label, 'setFontColor:', await k.color(0, 0.5, 0, 1));
  assert.equal(await k.text(await k.send(label, 'fontName')), 'Helvetica');
  near(await components(k, label, 'fontColor'), [0, 0.5, 0, 1]);
  const shape = await k.make('SKShapeNode');
  near(await components(k, shape, 'fillColor'), [0, 0, 0, 0]);
  near(await components(k, shape, 'strokeColor'), [1, 1, 1, 1]);
  await k.send(shape, 'setFillColor:', await k.color(1, 0, 0, 1));
  await k.send(shape, 'setStrokeColor:', await k.color(0, 0, 1, 0.5));
  near(await components(k, shape, 'fillColor'), [1, 0, 0, 1]);
  near(await components(k, shape, 'strokeColor'), [0, 0, 1, 0.5]);
  assert.equal(await k.send(shape, 'isAntialiased'), 1);
  await k.send(shape, 'setAntialiased:', 0);
  assert.equal(await k.send(shape, 'isAntialiased'), 0);
});

test('effect nodes keep their flags', async t => {
  const k = await spriteKit(t), effect = await k.make('SKEffectNode');
  for (const [getter, setter, first] of [['shouldCenterFilter', 'setShouldCenterFilter:', 1], ['shouldRasterize', 'setShouldRasterize:', 0]]) {
    assert.equal(await k.send(effect, getter), first);
    await k.send(effect, setter, 1 - first);
    assert.equal(await k.send(effect, getter), 1 - first);
  }
});

test('textures come from UIImage and CGImage, in points of the image scale', async t => {
  vi.stubGlobal('HTMLImageElement', class {});
  t.onTestFinished(() => { vi.unstubAllGlobals(); });
  const k = await spriteKit(t, {draw: true, files: files()}), image = await k.send(k.cls('UIImage'), 'imageNamed:', await k.str('ship'));
  near(await k.point(await k.send(k.cls('SKTexture'), 'textureWithImage:', image), 'size'), [4, 6]);
  near(await k.point(await k.send(k.cls('SKTexture'), 'textureWithCGImage:', await k.send(image, 'CGImage')), 'size'), [4, 6]);
});

test('setTexture:resize: changes the size only when asked', async t => {
  const k = await spriteKit(t, {files: files()}), scene = await k.scene(), view = await k.present(scene);
  const texture = await k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('ship'));
  const kept = await k.sprite(scene, 0, 0, 9, 9), resized = await k.sprite(scene, 0, 0, 9, 9);
  await k.send(kept, 'runAction:', await k.action('setTexture:resize:', texture, 0));
  await k.send(resized, 'runAction:', await k.action('setTexture:resize:', texture, 1));
  await k.frame(view, 16);
  near(await k.point(kept, 'size'), [9, 9]);
  near(await k.point(resized, 'size'), [4, 6]);
});

test('a part of a texture keeps its source alive exactly as long as itself', async t => {
  const k = await spriteKit(t, {files: files()}), source = await k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('ship'));
  const count = () => k.send(source, 'retainCount'), before = await count();
  const pool = k.f('_objc_autoreleasePoolPush');
  await k.send(k.cls('SKTexture'), 'textureWithRect:inTexture:', F(0), F(0), F(0.5), F(0.5), source);
  assert.equal(await count(), before + 1);
  await k.f('_objc_autoreleasePoolPop', pool);
  assert.equal(await count(), before);
});

test('touches a node does not handle go to its parent, and from the scene to the view', async t => {
  const k = await spriteKit(t), scene = await k.scene(), view = await k.present(scene), node = await k.node(scene);
  assert.equal(await k.send(node, 'nextResponder'), scene);
  assert.equal(await k.send(scene, 'nextResponder'), view);
});
