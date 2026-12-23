import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {withFramework} from '../framework.mjs';
import {spriteKit, D, F, turn} from './fixture.mjs';

const image = bgra => cgbiPng(4, 4, Array.from({length: 16}, () => bgra).flat());
const FILES = new Map([
  ['Payload/Test.app/red.png', image([0, 0, 255, 255])],
  ['Payload/Test.app/blue.png', image([255, 0, 0, 255])],
  ['Payload/Test.app/intro.mp4', Uint8Array.of(0, 0, 0, 8)],
]);
/** An effect node in a scene; `runs` tells how often filters got content in some frames. */
async function stage(t, {filter = 'CIGaussianBlur', cls = 'SKEffectNode', framework} = {}) {
  let k = await withFramework(await spriteKit(t, {draw: true, files: FILES}), 'CoreImage');
  if (framework) k = await withFramework(k, framework);
  const scene = await k.scene(), view = await k.present(scene), effect = await k.make(cls);
  const make = async name => k.send(k.cls('CIFilter'), 'filterWithName:', await k.str(name));
  const set = async (target, key, value) => k.send(target, 'setValue:forKey:', value, await k.str(key));
  const number = value => k.send(k.cls('NSNumber'), 'numberWithFloat:', F(value));
  const texture = async name => k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str(name));
  await k.send(scene, 'addChild:', effect);
  await k.send(effect, 'setPosition:', F(160), F(240));
  const sprite = await k.sprite(effect, 0, 0, 40, 20);
  const made = filter && await make(filter);
  if (made) await k.send(effect, 'setFilter:', made);
  const runs = async (frames = 1, ms = 0) => {
    let count = 0;
    for (let frame = 0; frame < frames; frame++) {
      await k.frame(view, ms);
      count += k.page.frames.filter(({read, pass}) => read || pass).length;
    }
    return count;
  };
  const shown = () => k.page.draws().find(({target}) => target === 'canvas').image;
  return {k, scene, view, effect, sprite, filter: made, make, set, number, texture, runs, shown};
}
/** After a change the filter runs once, however many frames follow. */
const once = async (s, change, message) => {
  await change();
  assert.equal(await s.runs(4), 1, message);
};

test('a filter does not run again while nothing changes', async t => {
  const s = await stage(t);
  assert.equal(await s.runs(), 1);
  const first = s.shown();
  assert.equal(await s.runs(5, 16), 0);
  assert.equal(s.shown(), first);
  // The finished picture moves with its node.
  await s.k.send(s.effect, 'setPosition:', F(150), F(200));
  await s.k.send(s.effect, 'setZRotation:', F(1));
  await s.k.send(s.effect, 'setAlpha:', F(0.5));
  assert.equal(await s.runs(2), 0);
});

test('a changed child makes the filter run again', async t => {
  const s = await stage(t), {k, effect, sprite} = s;
  await s.runs();
  await once(s, () => k.send(sprite, 'setPosition:', F(5), F(0)), 'position');
  await once(s, () => k.send(sprite, 'setXScale:', F(2)), 'scale');
  await once(s, () => k.send(sprite, 'setSize:', F(30), F(30)), 'size');
  await once(s, async () => k.send(sprite, 'setColor:', await k.color(0, 1, 0, 1)), 'colour');
  await once(s, () => k.send(sprite, 'setBlendMode:', 1), 'blend mode');
  await once(s, () => k.sprite(effect, 0, 0, 5, 5, [0, 1, 0, 1]), 'another child');
  await once(s, () => k.send(sprite, 'setZPosition:', F(3)), 'order');
  await once(s, async () => k.send(sprite, 'setTexture:', await s.texture('red')), 'texture');
  await once(s, async () => k.send(sprite, 'setTexture:', await s.texture('blue')), 'other texture');
  await once(s, () => k.send(sprite, 'removeFromParent'), 'removed');
  const label = await k.make('SKLabelNode');
  await k.send(label, 'setText:', await k.str('one'));
  await once(s, () => k.send(effect, 'addChild:', label), 'label');
  await once(s, async () => k.send(label, 'setText:', await k.str('two')), 'text of the same size');
});

test('the filter runs for as long as an action does', async t => {
  const s = await stage(t), {k} = s;
  await s.runs();
  await k.send(s.sprite, 'runAction:', await k.action('moveByX:y:duration:', F(30), F(0), ...D(0.1)));
  await k.frame(s.view, 0);
  assert.equal(await s.runs(3, 25), 3);
  await s.runs(2, 50);
  assert.equal(await s.runs(3, 25), 0);
});

test('a new video frame makes the filter run again', async t => {
  const s = await stage(t, {filter: '', framework: 'SpriteKit video'}), {k, effect} = s;
  const node = await k.send(k.cls('SKVideoNode'), 'videoNodeWithVideoFileNamed:', await k.str('intro.mp4'));
  await k.send(effect, 'addChild:', node);
  await turn(k);
  await k.frame(s.view);
  const {video} = k.page.draws().map(({image}) => image).find(({video}) => video);
  await k.send(effect, 'setFilter:', await s.make('CIGaussianBlur'));
  assert.equal(await s.runs(3), 1);
  await once(s, () => { video.currentTime = 2; }, 'frame');
});

test('a changed filter runs again, and equal values change nothing', async t => {
  const s = await stage(t), {k, effect, filter} = s;
  await s.runs();
  await once(s, async () => s.set(filter, 'inputRadius', await s.number(3)), 'value');
  await s.set(filter, 'inputRadius', await s.number(3));
  assert.equal(await s.runs(), 0, 'an equal value');
  await once(s, () => s.set(filter, 'inputRadius', 0), 'back to the default');
  await once(s, async () => k.send(effect, 'setFilter:', await s.make('CIPixellate')), 'filter');
  const cells = await k.send(effect, 'filter');
  assert.equal(await s.runs(3), 0, 'the center the node sets itself');
  await k.send(effect, 'setShouldCenterFilter:', 0);
  await s.runs();
  const vector = await k.send(k.cls('CIVector'), 'vectorWithX:Y:', F(3), F(4));
  await once(s, () => s.set(cells, 'inputCenter', vector), 'center');
});

test('bytes that change inside an input make the filter run again', async t => {
  const s = await stage(t, {filter: 'CIColorCube'}), {k} = s, BYTES = 2 ** 3 * 16;
  const data = await k.send(k.cls('NSMutableData'), 'dataWithLength:', BYTES);
  await s.set(s.filter, 'inputCubeData', data);
  await s.runs();
  assert.equal(await s.runs(2), 0);
  await once(s, async () => k.write(await k.send(data, 'mutableBytes') + BYTES - 4, F(1)), 'bytes');
});

test("an app's own filter always runs, unless its node is rasterized", async t => {
  const s = await stage(t, {filter: ''}), {k, effect} = s;
  const own = k.subclass('OwnFilter', 'CIFilter', {
    'setValue:forKey:': () => 0,
    outputImage: async () => k.send(k.cls('CIImage'), 'imageWithColor:', await k.send(k.cls('CIColor'), 'colorWithRed:green:blue:', F(1), F(0), F(0))),
  });
  k.install({__objc_classlist: [own]});
  await k.send(effect, 'setFilter:', await k.make(own));
  assert.equal(await s.runs(3), 3);
  assert.equal(k.calls.filter(name => name === 'outputImage').length, 3);
  await k.send(effect, 'setShouldRasterize:', 1);
  assert.equal(await s.runs(3), 0);
  await once(s, () => k.send(s.sprite, 'setPosition:', F(5), F(0)), 'child');
});

test('a filtered scene runs its filter again for a new background', async t => {
  const s = await stage(t, {filter: ''}), {k, scene} = s;
  await k.send(scene, 'setFilter:', await s.make('CIGaussianBlur'));
  await k.send(scene, 'setShouldEnableEffects:', 1);
  assert.equal(await s.runs(3), 1);
  await once(s, async () => k.send(scene, 'setBackgroundColor:', await k.color(0, 0, 1, 1)), 'background');
});

test('an outer filter sees what an inner one made', async t => {
  const s = await stage(t), {k, effect} = s, inner = await k.make('SKEffectNode');
  const sprite = await k.sprite(inner, 0, 0, 10, 10);
  const blur = await s.make('CIGaussianBlur');
  await k.send(inner, 'setFilter:', blur);
  await k.send(effect, 'addChild:', inner);
  assert.equal(await s.runs(3), 2);
  await k.send(sprite, 'setPosition:', F(3), F(0));
  assert.equal(await s.runs(3), 2);
  await s.set(blur, 'inputRadius', await s.number(2));
  assert.equal(await s.runs(3), 2);
});

test('an outer filter runs again when the inner picture changed out of its sight', async t => {
  const s = await stage(t), {k, effect, scene} = s, inner = await k.make('SKEffectNode');
  const sprite = await k.sprite(inner, 0, 0, 10, 10);
  await k.send(inner, 'setFilter:', await s.make('CIColorInvert'));
  await k.send(effect, 'addChild:', inner);
  assert.equal(await s.runs(2), 2);
  const move = async (hidden, parent) => {
    await k.send(effect, 'setHidden:', hidden);
    await k.send(inner, 'removeFromParent');
    await k.send(parent, 'addChild:', inner);
  };
  let alpha = 1;
  // Targets are used in turns, so after some changes the picture is where it was at first.
  for (let changes = 1; changes <= 4; changes++) {
    await move(1, scene);
    for (let change = 1; change <= changes; change++) {
      await k.send(sprite, 'setAlpha:', F(alpha *= 0.9));
      assert.equal(await s.runs(2), 1);
    }
    await move(0, effect);
    assert.equal(await s.runs(2), 1, `after ${changes}`);
  }
});

test('a lost context takes the picture along, even in a paused view', async t => {
  const s = await stage(t, {filter: 'CIColorInvert'}), {k, view} = s;
  await k.send(view, 'setPaused:', 1);
  await s.runs();
  assert.equal(await s.runs(2), 0);
  for (const canvas of k.page.canvases) canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(await s.runs(2), 1);
});
