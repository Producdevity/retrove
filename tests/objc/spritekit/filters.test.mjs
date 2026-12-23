import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, D, F} from './fixture.mjs';
import {withFramework} from '../framework.mjs';

// The fake page reads every target back as white.
const setup = async (t, options) => {
  const k = await withFramework(await spriteKit(t, {draw: true, ...options}), 'CoreImage');
  const filter = async (name, inputs = {}) => {
    const made = await k.send(k.cls('CIFilter'), 'filterWithName:', await k.str(name));
    for (const [key, value] of Object.entries(inputs)) await k.send(made, 'setValue:forKey:', await k.send(k.cls('NSNumber'), 'numberWithFloat:', F(value)), await k.str(key));
    return made;
  };
  return {...k, filter};
};
const pixel = image => [...image.rgba.subarray(0, 4)];
const shown = draws => draws.filter(({target}) => target === 'canvas');

test('an effect node shows what its filter makes of its content', async t => {
  const k = await setup(t), scene = await k.scene(), view = await k.present(scene);
  const effect = await k.make('SKEffectNode');
  await k.send(scene, 'addChild:', effect);
  await k.send(effect, 'setPosition:', F(100), F(100));
  await k.sprite(effect, 0, 0, 40, 20);
  await k.send(effect, 'setFilter:', await k.filter('CIColorInvert'));
  const [draw, ...rest] = shown(await k.draws(view));
  assert.equal(rest.length, 0, 'the content itself is not drawn');
  near(draw.quads[0].rect, [80, 370, 40, 20]);
  assert.deepEqual([draw.image.width, draw.image.height], [80, 40]);
  assert.deepEqual(pixel(draw.image), [0, 0, 0, 255]);

  await k.send(effect, 'setShouldEnableEffects:', 0);
  assert.equal(shown(await k.draws(view))[0].image.rgba.length, 4, 'the plain sprite');
  await k.send(effect, 'setShouldEnableEffects:', 1);
  await k.send(effect, 'setFilter:', 0);
  assert.equal(await k.send(effect, 'filter'), 0);
  assert.equal(shown(await k.draws(view))[0].image.target, true, 'a group without a filter');
});

test('a blur reaches beyond the content, and a rasterized node keeps its picture', async t => {
  const k = await setup(t), scene = await k.scene(), view = await k.present(scene);
  const effect = await k.make('SKEffectNode');
  await k.send(scene, 'addChild:', effect);
  await k.send(effect, 'setPosition:', F(100), F(100));
  await k.sprite(effect, 0, 0, 40, 20);
  await k.send(effect, 'setShouldRasterize:', 1);
  await k.send(effect, 'setFilter:', await k.filter('CIGaussianBlur', {inputRadius: 4}));
  const [first] = shown(await k.draws(view));
  near(first.quads[0].rect, [74, 364, 52, 32]);
  const [second] = shown(await k.draws(view));
  assert.equal(second.image, first.image);
  const copy = await k.send(effect, 'copy');
  assert.notEqual(await k.send(copy, 'filter'), 0);
  assert.notEqual(await k.send(copy, 'filter'), await k.send(effect, 'filter'));
});

test('textures of nodes and textures themselves can be filtered', async t => {
  const red = cgbiPng(4, 2, Array.from({length: 8}, () => [0, 0, 255, 255]).flat());
  const k = await setup(t, {files: new Map([['Payload/Test.app/red.png', red]])}), scene = await k.scene(), view = await k.present(scene);
  const texture = await k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('red'));
  const inverted = await k.send(texture, 'textureByApplyingCIFilter:', await k.filter('CIColorInvert'));
  near(await k.point(inverted, 'size'), [4, 2]);
  await k.send(scene, 'addChild:', await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', inverted));
  assert.deepEqual(pixel(shown(await k.draws(view))[0].image), [0, 255, 255, 255]);

  const effect = await k.make('SKEffectNode');
  await k.sprite(effect, 0, 0, 40, 20);
  await k.send(effect, 'setFilter:', await k.filter('CIColorInvert'));
  k.page.clear();
  assert.notEqual(await k.send(view, 'textureFromNode:', effect), 0);
  assert.ok(k.page.draws().some(({image}) => image.width === 80 && pixel(image)[0] === 0));
});

test('a transition shows what its filter mixes', async t => {
  const k = await setup(t), first = await k.scene(), view = await k.present(first);
  const filter = await k.filter('CIDissolveTransition');
  const transition = await k.send(k.cls('SKTransition'), 'transitionWithCIFilter:duration:', filter, ...D(1));
  await k.send(view, 'presentScene:transition:', await k.scene(), transition);
  await k.frame(view, 0);
  const [draw] = shown(await k.draws(view, 500));
  near(draw.quads[0].rect, [0, 0, 320, 480]);
  assert.deepEqual([draw.image.width, draw.image.height], [640, 960]);
  assert.deepEqual(pixel(draw.image), [255, 255, 255, 255]);
  near(await k.float(await k.send(filter, 'valueForKey:', await k.str('inputTime')), 'floatValue'), 0.5);
  await k.frame(view, 600);
  assert.ok(shown(await k.draws(view)).every(({image}) => image.width !== 640));
});

test('filters that only change colors stay on the graphics chip and give what Core Image does', async t => {
  const k = await setup(t), scene = await k.scene(), view = await k.present(scene), effect = await k.make('SKEffectNode');
  await k.send(scene, 'addChild:', effect);
  await k.sprite(effect, 50, 50, 10, 10);
  const white = await k.send(view, 'textureFromNode:', effect);
  const vector = values => k.send(k.cls('CIVector'), 'vectorWithX:Y:Z:W:', ...values.map(F));
  const matrix = await k.filter('CIColorMatrix');
  for (const [key, row] of Object.entries({inputRVector: [0.1, 0.2, 0.3, 0], inputGVector: [0, 0.5, 0, 0.25], inputBVector: [0, 0, 0.1, 0], inputAVector: [0, 0, 0, 0.75], inputBiasVector: [0.1, 0, 0.5, 0]}))
    await k.send(matrix, 'setValue:forKey:', await vector(row), await k.str(key));
  const filters = [
    matrix,
    await k.filter('CISepiaTone', {inputIntensity: 0.5}),
    await k.filter('CIColorMonochrome', {inputIntensity: 0.25}),
    await k.filter('CIHueAdjust', {inputAngle: 1}),
    await k.filter('CIColorControls', {inputBrightness: -0.25, inputContrast: 0.5}),
    await k.filter('CIExposureAdjust', {inputEV: -1}),
    await k.filter('CIColorPosterize', {inputLevels: 3}),
  ];
  for (const name of ['Chrome', 'Fade', 'Instant', 'Mono', 'Noir', 'Process', 'Tonal', 'Transfer']) filters.push(await k.filter(`CIPhotoEffect${name}`));
  for (const filter of filters) {
    await k.send(effect, 'setFilter:', filter);
    const [{image}] = shown(await k.draws(view)), name = await k.text(await k.send(filter, 'name'));
    assert.equal(k.page.frames.filter(({pass}) => pass).length, 1, name);
    assert.ok(k.page.frames.every(({read}) => !read), name);
    const texture = await k.send(white, 'textureByApplyingCIFilter:', filter), sprite = await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', texture);
    await k.send(scene, 'addChild:', sprite);
    const [, computed] = shown(await k.draws(view));
    // One is premultiplied and the other is not.
    const [red, green, blue, alpha] = pixel(computed.image);
    near(pixel(image), [red, green, blue].map(value => value * alpha / 255).concat(alpha), 1.01);
    await k.send(sprite, 'removeFromParent');
  }
});
