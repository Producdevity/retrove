import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F, D} from './fixture.mjs';

const image = (width, height, bgra = [0, 0, 255, 255]) => cgbiPng(width, height, Array.from({length: width * height}, () => bgra).flat());
const file = name => `Payload/Test.app/${name}`;
async function stage(t, options = {}) {
  const k = await spriteKit(t, {draw: true, ...options}), scene = await k.scene(), view = await k.present(scene);
  const named = async name => k.send(k.cls('SKSpriteNode'), 'spriteNodeWithImageNamed:', await k.str(name));
  return {k, scene, view, named, draws: ms => k.draws(view, ms)};
}
const quads = draws => draws.flatMap(({quads}) => quads);

test('coloured sprites become rectangles in view points, joined into one draw call', async t => {
  const {k, scene, draws} = await stage(t);
  await k.sprite(scene, 100, 100, 40, 20, [1, 0, 0, 1]);
  await k.sprite(scene, 200, 300, 10, 10, [0, 0, 1, 0.5]);
  const calls = await draws();
  assert.equal(calls.length, 1);
  const [first, second] = quads(calls);
  near(first.rect, [80, 370, 40, 20]);
  near(first.color, [1, 0, 0, 1]);
  near(second.color, [0, 0, 0.5, 0.5], 0.01);
  near(calls[0].size, [320, 480]);
  const canvas = k.page.canvases.find(({width}) => width === 640);
  assert.equal(canvas?.height, 960, 'the canvas has the screen scale');
});

test('hundreds of sprites with one texture stay in one draw call', async t => {
  const {k, scene, draws, named} = await stage(t, {files: new Map([[file('ship.png'), image(4, 4)]])});
  for (let i = 0; i < 400; i++) await k.send(scene, 'addChild:', await named('ship'));
  const calls = await draws();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].quads.length, 400);
});

test('order follows zPosition, then the tree', async t => {
  const {k, scene, draws} = await stage(t);
  const back = await k.sprite(scene, 0, 0, 1, 1), middle = await k.sprite(scene, 0, 0, 2, 2), child = await k.sprite(back, 0, 0, 3, 3);
  const widths = async () => quads(await draws()).map(({rect}) => rect[2]);
  assert.deepEqual(await widths(), [1, 3, 2]);
  await k.send(back, 'setZPosition:', F(1));
  assert.deepEqual(await widths(), [2, 1, 3]);
  await k.send(child, 'setZPosition:', F(-2));
  assert.deepEqual(await widths(), [3, 2, 1], 'heights add up through parents');
  await k.send(middle, 'setHidden:', 1);
  assert.deepEqual(await widths(), [3, 1]);
  await k.send(back, 'setAlpha:', 0);
  assert.deepEqual(await widths(), []);
});

test('alpha multiplies down the tree', async t => {
  const {k, scene, draws} = await stage(t), parent = await k.node(scene);
  await k.send(parent, 'setAlpha:', F(0.5));
  const sprite = await k.sprite(parent, 0, 0, 1, 1, [1, 1, 1, 1]);
  await k.send(sprite, 'setAlpha:', F(0.5));
  near(quads(await draws())[0].color, [0.25, 0.25, 0.25, 0.25], 0.01);
});

test('blend modes set their factors and split draw calls', async t => {
  const {k, scene, draws} = await stage(t);
  for (let mode = 0; mode < 7; mode++) {
    const sprite = await k.sprite(scene, 0, 0, 1, 1);
    await k.send(sprite, 'setBlendMode:', mode);
    assert.equal(await k.send(sprite, 'blendMode'), mode);
  }
  const calls = await draws();
  assert.deepEqual(calls.map(({blend}) => blend), ['ONE ONE_MINUS_SRC_ALPHA', 'ONE ONE', 'ONE ONE', 'DST_COLOR ZERO', 'DST_COLOR SRC_COLOR', 'ONE ONE_MINUS_SRC_COLOR', 'ONE ZERO']);
  assert.deepEqual(calls.map(({equation}) => equation), ['FUNC_ADD', 'FUNC_ADD', 'FUNC_REVERSE_SUBTRACT', 'FUNC_ADD', 'FUNC_ADD', 'FUNC_ADD', 'FUNC_ADD']);
});

test('a sprite takes its size from an image and prefers @2x files', async t => {
  const {k, scene, draws, named} = await stage(t, {files: new Map([[file('ship.png'), image(4, 6)], [file('ship@2x.png'), image(8, 12)], [file('rock.png'), image(3, 3)]])});
  const ship = await named('ship'), rock = await named('rock.png');
  near(await k.point(ship, 'size'), [4, 6]);
  near(await k.point(rock, 'size'), [3, 3]);
  near(await k.point(await k.send(ship, 'texture'), 'size'), [4, 6]);
  await k.send(scene, 'addChild:', ship);
  const [call] = await draws();
  assert.deepEqual([call.image.width, call.image.height], [8, 12]);
  near(call.quads[0].uv, [0, 0, 1, 1]);
  near(call.quads[0].color, [1, 1, 1, 1]);
});

test('a missing image is shown as a placeholder', async t => {
  const {k, scene, draws, named} = await stage(t), sprite = await named('nothing');
  near(await k.point(sprite, 'size'), [128, 128]);
  await k.send(scene, 'addChild:', sprite);
  assert.equal((await draws())[0].image.width, 128);
});

test('sprite initializers and properties', async t => {
  const {k, scene, draws} = await stage(t, {files: new Map([[file('ship.png'), image(4, 6)]])});
  const texture = await k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('ship')), red = await k.color(1, 0, 0, 1);
  const made = [
    await k.make('SKSpriteNode', 'initWithTexture:', texture),
    await k.make('SKSpriteNode', 'initWithTexture:color:size:', texture, red, F(4), F(6)),
    await k.make('SKSpriteNode', 'initWithImageNamed:', await k.str('ship')),
    await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', texture),
    await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:size:', texture, F(4), F(6)),
    await k.make('SKSpriteNode', 'initWithColor:size:', red, F(4), F(6)),
  ];
  for (const sprite of made) near(await k.point(sprite, 'size'), [4, 6]);
  const sprite = made[0];
  assert.equal(await k.send(sprite, 'texture'), texture);
  near(await k.point(sprite, 'anchorPoint'), [0.5, 0.5]);
  near(await k.rect(sprite, 'centerRect'), [0, 0, 1, 1]);
  assert.equal(await k.float(sprite, 'colorBlendFactor'), 0);
  await k.send(sprite, 'setColor:', red);
  await k.send(sprite, 'setColorBlendFactor:', F(0.5));
  await k.send(sprite, 'setSize:', F(40), F(60));
  await k.send(scene, 'addChild:', sprite);
  const [quad] = quads(await draws());
  near(quad.color, [1, 0.5, 0.5, 1], 0.01);
  near(quad.rect, [-20, 450, 40, 60]);
  await k.send(sprite, 'setTexture:', 0);
  assert.equal(await k.send(sprite, 'texture'), 0);
  near(quads(await draws())[0].color, [1, 0, 0, 1]);
});

test('subclasses are initialized through the designated initializer', async t => {
  let seen = 0;
  const {k} = await stage(t, {methods: {Ship: ['SKSpriteNode', {'initWithTexture:color:size:': self => { seen++; return self; }}]}});
  await k.send(k.classes.Ship, 'spriteNodeWithColor:size:', await k.color(1, 0, 0, 1), F(1), F(1));
  assert.equal(seen, 1);
});

test('a center rectangle keeps the edges and stretches the middle', async t => {
  const {k, scene, draws, named} = await stage(t, {files: new Map([[file('button.png'), image(10, 10)]])});
  const button = await named('button');
  await k.send(button, 'setCenterRect:', F(0.4), F(0), F(0.2), F(1));
  await k.send(button, 'setAnchorPoint:', F(0), F(0));
  await k.send(button, 'setSize:', F(100), F(20));
  await k.send(scene, 'addChild:', button);
  const parts = quads(await draws());
  near(parts.map(({rect}) => rect[0]), [0, 4, 96]);
  near(parts.map(({rect}) => rect[2]), [4, 92, 4]);
  near(parts.map(({uv}) => uv[0]), [0, 0.4, 0.6]);
  near(parts[0].rect, [0, 460, 4, 20]);
});

test('filtering and mipmaps follow the texture', async t => {
  const {k, scene, draws, named} = await stage(t, {files: new Map([[file('ship.png'), image(4, 4)]])});
  const ship = await named('ship'), texture = await k.send(ship, 'texture');
  await k.send(scene, 'addChild:', ship);
  assert.equal(await k.send(texture, 'filteringMode'), 1);
  assert.equal((await draws())[0].filter.TEXTURE_MIN_FILTER, 'LINEAR');
  await k.send(texture, 'setFilteringMode:', 0);
  const [nearest] = await draws();
  assert.equal(nearest.filter.TEXTURE_MAG_FILTER, 'NEAREST');
  await k.send(texture, 'setFilteringMode:', 1);
  await k.send(texture, 'setUsesMipmaps:', 1);
  assert.equal(await k.send(texture, 'usesMipmaps'), 1);
  const [mipmapped] = await draws();
  assert.equal(mipmapped.filter.TEXTURE_MIN_FILTER, 'LINEAR_MIPMAP_LINEAR');
  assert.equal(mipmapped.image.mipmapped, true);
});

test('textures animate over time', async t => {
  const {k, scene, draws, named, view} = await stage(t, {files: new Map([['a', 2], ['b', 4], ['c', 6]].map(([name, size]) => [file(`${name}.png`), image(size, size)]))});
  const sprite = await named('a'), textures = [];
  for (const name of ['a', 'b', 'c']) textures.push(await k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str(name)));
  await k.send(scene, 'addChild:', sprite);
  const animation = await k.action('animateWithTextures:timePerFrame:resize:restore:', await k.array(textures), ...D(0.1), 1, 1);
  near(await k.double(animation, 'duration'), 0.3);
  await k.send(sprite, 'runAction:', animation);
  const shown = async ms => [(await draws(ms))[0].image.width, (await k.point(sprite, 'size'))[0]];
  assert.deepEqual(await shown(0), [2, 2]);
  assert.deepEqual(await shown(110), [4, 4]);
  assert.deepEqual(await shown(100), [6, 6]);
  assert.deepEqual(await shown(100), [2, 2], 'the first texture comes back');
  await k.send(sprite, 'runAction:', await k.action('animateWithTextures:timePerFrame:', await k.array(textures), ...D(0.1)));
  await k.frame(view, 0);
  assert.deepEqual(await shown(1000), [6, 2]);
  await k.send(sprite, 'runAction:', await k.action('setTexture:', textures[1]));
  assert.deepEqual(await shown(0), [4, 2]);
});

test('textures from data, images and rectangles', async t => {
  const {k, scene, draws} = await stage(t, {files: new Map([[file('ship.png'), image(8, 4)]])});
  const rows = k.heap.zero(16);
  k.cpu.write(rows, Uint8Array.of(1, 1, 1, 255, 1, 1, 1, 255, 2, 2, 2, 255, 2, 2, 2, 255));
  const data = await k.send(k.cls('NSData'), 'dataWithBytes:length:', rows, 16), SKTexture = k.cls('SKTexture');
  const show = async texture => {
    await k.send(scene, 'removeAllChildren');
    await k.send(scene, 'addChild:', await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', texture));
    return (await draws())[0];
  };
  const upright = await k.send(SKTexture, 'textureWithData:size:', data, F(2), F(2));
  near(await k.point(upright, 'size'), [2, 2]);
  assert.equal((await show(upright)).image.rgba[0], 2, 'the first row is the bottom one');
  assert.equal((await show(await k.send(SKTexture, 'textureWithData:size:flipped:', data, F(2), F(2), 1))).image.rgba[0], 1);
  assert.equal((await show(await k.send(SKTexture, 'textureWithData:size:rowLength:alignment:', data, F(1), F(2), 8, 0))).image.width, 1);
  await k.raises(k.send(SKTexture, 'textureWithData:size:', data, F(20), F(2)), /does not fit/);
  const ship = await k.send(SKTexture, 'textureWithImageNamed:', await k.str('ship'));
  const part = await k.send(SKTexture, 'textureWithRect:inTexture:', F(0.25), F(0), F(0.5), F(0.5), ship);
  near(await k.point(part, 'size'), [4, 2]);
  near(await k.rect(part, 'textureRect'), [0.25, 0, 0.5, 0.5]);
  near((await show(part)).quads[0].uv, [0.25, 0.5, 0.75, 1]);
  const again = await k.send(SKTexture, 'textureWithRect:inTexture:', F(0), F(0), F(1), F(1), part);
  near(await k.point(again, 'size'), [8, 4]);
});

const labelBox = async (k, label) => k.rect(label, 'frame');
test('a label measures, aligns and colours its text', async t => {
  const {k, scene, draws} = await stage(t), label = await k.send(k.cls('SKLabelNode'), 'labelNodeWithFontNamed:', await k.str('Helvetica'));
  assert.equal(await k.float(label, 'fontSize'), 32);
  assert.equal(await k.text(await k.send(label, 'fontName')), 'Helvetica');
  assert.equal(await k.send(label, 'text'), 0);
  assert.equal(await k.send(label, 'horizontalAlignmentMode'), 0);
  assert.equal(await k.send(label, 'verticalAlignmentMode'), 0);
  await k.send(label, 'setText:', await k.str('abcd'));
  await k.send(label, 'setFontSize:', F(10));
  assert.equal(await k.text(await k.send(label, 'text')), 'abcd');
  near(await labelBox(k, label), [-10, -2, 20, 9]);
  for (const [mode, x] of [[1, 0], [2, -20]]) {
    await k.send(label, 'setHorizontalAlignmentMode:', mode);
    near((await labelBox(k, label))[0], x);
  }
  for (const [mode, y] of [[1, -4.5], [2, -9], [3, 0]]) {
    await k.send(label, 'setVerticalAlignmentMode:', mode);
    near((await labelBox(k, label))[1], y);
  }
  await k.send(label, 'setFontColor:', await k.color(0, 1, 0, 1));
  await k.send(scene, 'addChild:', label);
  near(quads(await draws())[0].color, [0, 1, 0, 1]);
  assert.ok(k.page.text.some(([name, text]) => name === 'fillText' && text === 'abcd'));
  await draws();
  assert.ok(!k.page.text.some(([name]) => name === 'fillText'), 'unchanged text is not drawn again');
  await k.send(label, 'setColor:', await k.color(1, 0, 0, 1));
  await k.send(label, 'setColorBlendFactor:', F(1));
  near(quads(await draws())[0].color, [1, 0, 0, 1]);
  await k.send(label, 'setText:', await k.str(''));
  assert.equal((await draws()).length, 0);
});

test('a shape draws its path with fill, stroke and glow', async t => {
  const {k, scene, draws} = await stage(t), shape = await k.send(k.cls('SKShapeNode'), 'node');
  assert.equal(await k.float(shape, 'lineWidth'), 1);
  assert.equal(await k.float(shape, 'glowWidth'), 0);
  assert.equal(await k.send(shape, 'isAntialiased'), 1);
  assert.equal(await k.send(shape, 'path'), 0);
  const path = k.cg('_CGPathCreateMutable');
  k.cg('_CGPathMoveToPoint', path, 0, F(0), F(0));
  k.cg('_CGPathAddLineToPoint', path, 0, F(10), F(0));
  k.cg('_CGPathAddLineToPoint', path, 0, F(10), F(20));
  await k.send(shape, 'setPath:', path);
  assert.ok(await k.send(shape, 'path'));
  await k.send(shape, 'setFillColor:', await k.color(1, 0, 0, 1));
  await k.send(shape, 'setLineWidth:', F(2));
  await k.send(shape, 'setGlowWidth:', F(3));
  await k.send(scene, 'addChild:', shape);
  const [quad] = quads(await draws()), names = k.page.text.map(([name]) => name);
  assert.ok(names.includes('fill') && names.includes('stroke'));
  assert.ok(k.page.text.some(([name, value]) => name === 'shadowBlur=' && value > 0));
  assert.ok(quad.rect[2] >= 18 && quad.rect[2] < 22, 'the picture covers the line and its glow');
  await k.send(shape, 'setScale:', F(4));
  await draws();
  assert.ok(k.page.text.some(([name]) => name === 'stroke'), 'a larger shape is drawn again');
});

test('a crop node draws its children through a mask', async t => {
  const {k, scene, draws} = await stage(t), crop = await k.send(k.cls('SKCropNode'), 'node');
  await k.sprite(crop, 0, 0, 10, 10);
  await k.send(scene, 'addChild:', crop);
  assert.equal(await k.send(crop, 'maskNode'), 0);
  assert.equal((await draws()).length, 1, 'without a mask nothing is cropped');
  const mask = await k.sprite(undefined, 5, 0, 4, 4);
  await k.send(crop, 'setMaskNode:', mask);
  assert.equal(await k.send(crop, 'maskNode'), mask);
  const [first, second] = await draws();
  assert.notEqual(first.target, 'canvas');
  near(first.quads[0].rect, [3, 478, 4, 4]);
  assert.equal(second.target, 'canvas');
  assert.equal(second.mask, first.target);
  near(second.quads[0].rect, [-5, 475, 10, 10]);
});

test('an effect node blends its children as one', async t => {
  const {k, scene, draws} = await stage(t), effect = await k.send(k.cls('SKEffectNode'), 'node');
  assert.equal(await k.send(effect, 'shouldEnableEffects'), 1);
  assert.equal(await k.send(scene, 'shouldEnableEffects'), 0);
  assert.equal(await k.send(effect, 'shouldRasterize'), 0);
  await k.sprite(effect, 0, 0, 10, 10);
  await k.sprite(effect, 5, 0, 10, 10);
  await k.send(effect, 'setAlpha:', F(0.5));
  await k.send(effect, 'setBlendMode:', 1);
  await k.send(scene, 'addChild:', effect);
  const [inner, outer] = await draws();
  assert.equal(inner.quads.length, 2);
  near(inner.quads[0].color, [1, 0, 0, 1]);
  assert.equal(outer.image, inner.target);
  near(outer.quads[0].rect, [0, 0, 320, 480]);
  near(outer.quads[0].uv, [0, 1, 1, 0]);
  assert.equal(outer.blend, 'ONE ONE');
  near(outer.quads[0].color, [0.5, 0.5, 0.5, 0.5], 0.01);
  await k.send(effect, 'setShouldEnableEffects:', 0);
  const direct = await draws();
  assert.equal(direct[0].target, 'canvas');
});

test('the scene background, letterbox and scale reach the canvas', async t => {
  const {k, scene, view, draws} = await stage(t);
  await k.send(scene, 'setBackgroundColor:', await k.color(0, 0, 1, 1));
  await k.sprite(scene, 0, 0, 10, 10);
  await draws();
  near(k.page.frames[0].clear, [0, 0, 1, 1]);
  await k.send(scene, 'setSize:', F(160), F(480));
  await k.send(scene, 'setScaleMode:', 2);
  const [call] = await draws();
  const clears = k.page.frames.filter(({clear}) => clear);
  near(clears[0].clear, [0, 0, 0, 1]);
  assert.deepEqual(clears[1].scissor, [160, 0, 320, 960]);
  assert.deepEqual(call.scissor, [160, 0, 320, 960]);
  await k.send(view, 'setPaused:', 1);
  await draws();
  k.page.clear();
  assert.equal((await draws()).length, 0, 'a paused view is not drawn again');
});

test('debug text shows counts', async t => {
  const {k, scene, view, draws} = await stage(t);
  await k.sprite(scene, 0, 0, 10, 10);
  for (const setter of ['setShowsNodeCount:', 'setShowsDrawCount:', 'setShowsFPS:']) await k.send(view, setter, 1);
  await draws();
  assert.match(k.page.text.find(([name]) => name === 'fillText')[1], /^nodes:1 {2}draws:1 {2}[\d.]+ fps$/);
});

test('a node can be captured as a texture', async t => {
  const {k, view} = await stage(t), sprite = await k.sprite(undefined, 50, 50, 10, 20);
  const texture = await k.send(view, 'textureFromNode:', sprite);
  near(await k.point(texture, 'size'), [10, 20]);
  assert.ok(k.page.frames.some(({read}) => read));
  assert.equal(await k.send(view, 'textureFromNode:', await k.node()), 0);
});
