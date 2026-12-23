import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from '../fixture.mjs';
import {withFramework} from '../framework.mjs';
import {guestValues} from '../guest-values.mjs';
import {cgbiPng} from '../glkit-images.mjs';
import {fakePage} from './fake-page.mjs';
import {near, F, D, wordsToFloat} from './fixture.mjs';

const LAUNCH = 0x7000, BLOCK = 0x9001;
const frames = count => new Promise(resolve => { setTimeout(resolve, count * 17 + 30); });

/** Runs a whole app through UIApplicationMain: a window, an SKView and a scene of the class `Game`. */
async function game(t, overrides, {classes = () => ({}), files = new Map(), setup = async () => {}} = {}) {
  const page = fakePage(), stop = new AbortController(), handlers = new Map(), blocks = new Map(), app = {shown: []};
  const screen = Object.assign(page.document.createElement(), {getBoundingClientRect: () => ({left: 0, top: 0, width: 320, height: 480})});
  const x = await fixture(t, async (pc, args) => {
    if (pc === BLOCK) return (await blocks.get(args[0])(...args.slice(1))) ?? 0;
    if (pc !== LAUNCH) return (await handlers.get(pc)(...args)) ?? 0;
    const make = async (cls, selector, ...rest) => x.send(await x.send(cls, 'alloc'), selector, ...rest);
    app.window = await make(x.cls('UIWindow'), 'initWithFrame:', ...[0, 0, 320, 480].map(F));
    app.view = await make(x.cls('SKView'), 'initWithFrame:', ...[0, 0, 320, 480].map(F));
    app.scene = await make(app.classes.Game, 'initWithSize:', F(320), F(480));
    await x.send(app.window, 'addSubview:', app.view);
    await x.send(app.window, 'makeKeyAndVisible');
    await setup(app);
    await x.send(app.view, 'presentScene:', app.scene);
    return 1;
  }, files, {mediaHost: {ownerDocument: page.document, offsetWidth: 320, offsetHeight: 480, append: element => { app.shown.push(element); }, querySelectorAll: () => [], querySelector: () => null}}, {graphics: () => ({canvas: screen}), signal: stop.signal});
  x.objc.setDispatch({copy: async value => value, release: async () => {}, pollMain: async () => {}});
  await withFramework(x, 'SpriteKit');
  let next = 0xa000;
  const define = (name, base, methods) => x.instance(name, Object.entries(methods).map(([selector, run]) => {
    handlers.set(next += 0x10, run);
    return [selector, next];
  }), [], x.cls(base));
  const all = {Game: ['SKScene', overrides(app)], ...classes(app)};
  app.classes = Object.fromEntries(Object.entries(all).map(([name, [base, methods]]) => [name, define(name, base, methods)]));
  const delegate = x.instance('AppDelegate', [['application:didFinishLaunchingWithOptions:', LAUNCH]]);
  x.install({'__objc_classlist': [delegate, ...Object.values(app.classes)]});
  Object.assign(app, x, guestValues(x), {
    page,
    block: run => { const pointer = x.heap.zero(20); x.write(pointer + 12, BLOCK); blocks.set(pointer, run); return pointer; },
    touch: async (type, px, py, pointerId = 1) => {
      screen.dispatchEvent(Object.assign(new Event(type, {cancelable: true}), {pointerId, pointerType: 'touch', clientX: px, clientY: py, buttons: 1, button: 0}));
      await frames(2);
    },
    point: async (self, selector, ...args) => { const at = x.heap.zero(8); await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args); return [wordsToFloat(x.read(at)), wordsToFloat(x.read(at + 4))]; },
    sprite: async (parent, px, py, size, cls = x.cls('SKSpriteNode')) => {
      const color = await x.send(x.cls('UIColor'), 'redColor');
      const sprite = await x.send(cls, 'spriteNodeWithColor:size:', color, F(size), F(size));
      await x.send(sprite, 'setPosition:', F(px), F(py));
      if (parent) await x.send(parent, 'addChild:', sprite);
      return sprite;
    },
  });
  const running = x.f('_UIApplicationMain', 1, 0, 0, await app.str('AppDelegate')).catch(error => { if (!stop.signal.aborted) throw error; });
  t.onTestFinished(async () => { stop.abort(); await running; });
  app.run = count => Promise.race([running, frames(count)]);
  await app.run(4);
  return app;
}

test('an app presents a scene that updates, animates and draws by itself', async t => {
  let updates = 0, hero = 0;
  const app = await game(t, app => ({
    'didMoveToView:': async self => { hero = await app.sprite(self, 0, 100, 20); await app.send(hero, 'runAction:', await app.send(app.cls('SKAction'), 'moveToX:duration:', F(200), ...D(0.1))); },
    'update:': () => { updates++; },
  }));
  await app.run(15);
  assert.ok(updates >= 5, `${updates} updates`);
  near(await app.point(hero, 'position'), [200, 100]);
  const draws = app.page.draws();
  near(draws.at(-1).quads[0].rect, [190, 370, 20, 20]);
  assert.ok(draws.length <= updates + 2, 'one draw call a frame');
});

const TOUCHES = ['touchesBegan:withEvent:', 'touchesMoved:withEvent:', 'touchesEnded:withEvent:', 'touchesCancelled:withEvent:'];
const recorder = (log, name, x) => Object.fromEntries(TOUCHES.map(selector => [selector, async (self, _, touches) => {
  const touch = await x.send(touches, 'anyObject');
  const at = async key => (await x.point(touch, key, self)).map(Math.round);
  log.push([name, selector.slice(7, 12), await x.send(touches, 'count'), await at('locationInNode:'), await at('previousLocationInNode:')]);
}]));

test('touches go to the front node that takes them, and stay with it', async t => {
  const log = [];
  let button = 0, cover = 0;
  const app = await game(t, app => ({...recorder(log, 'scene', app), 'didMoveToView:': async self => {
    button = await app.sprite(self, 100, 100, 50, app.classes.Button);
    cover = await app.sprite(self, 100, 100, 80);
  }}), {classes: app => ({Button: ['SKSpriteNode', recorder(log, 'button', app)]})});
  await app.touch('pointerdown', 110, 370);
  await app.touch('pointerup', 110, 370);
  assert.deepEqual(log, [['scene', 'Began', 1, [110, 110], [110, 110]], ['scene', 'Ended', 1, [110, 110], [110, 110]]], 'nodes take no touches by default');
  log.length = 0;
  await app.send(button, 'setUserInteractionEnabled:', 1);
  await app.touch('pointerdown', 110, 370);
  await app.touch('pointermove', 200, 370);
  await app.touch('pointerup', 200, 370);
  assert.deepEqual(log, [
    ['button', 'Began', 1, [10, 10], [10, 10]],
    ['button', 'Moved', 1, [100, 10], [10, 10]],
    ['button', 'Ended', 1, [100, 10], [100, 10]],
  ], 'through nodes that take none, in the coordinates of the node');
  log.length = 0;
  await app.send(cover, 'setUserInteractionEnabled:', 1);
  await app.touch('pointerdown', 110, 370);
  await app.touch('pointerup', 110, 370);
  assert.deepEqual(log.map(([name]) => name), ['scene', 'scene'], 'a node without touch methods passes them up');
  await app.touch('pointerdown', 10, 10);
  await app.touch('pointercancel', 10, 10);
  assert.deepEqual(log.at(-1).slice(0, 2), ['scene', 'Cance']);
});

test('two fingers reach two nodes', async t => {
  const log = [];
  const app = await game(t, app => ({...recorder(log, 'scene', app), 'didMoveToView:': async self => {
    for (const at of [50, 250]) await app.send(await app.sprite(self, at, 100, 50, app.classes.Button), 'setUserInteractionEnabled:', 1);
  }}), {classes: app => ({Button: ['SKSpriteNode', recorder(log, 'button', app)]}), setup: async app => { await app.send(app.view, 'setMultipleTouchEnabled:', 1); }});
  await app.touch('pointerdown', 50, 380, 1);
  await app.touch('pointerdown', 260, 380, 2);
  await app.touch('pointerup', 50, 380, 1);
  assert.deepEqual(log.map(([name, phase, count, at]) => [name, phase, count, at[0]]), [['button', 'Began', 1, 0], ['button', 'Began', 1, 10], ['button', 'Ended', 1, 0]]);
});

test('preloading answers on a later turn of the run loop', async t => {
  const files = new Map([['Payload/Test.app/ship.png', cgbiPng(1, 1, [0, 0, 0, 255])]]), answered = [];
  const app = await game(t, () => ({}), {files});
  const ship = await app.send(app.cls('SKTexture'), 'textureWithImageNamed:', await app.str('ship')), done = name => app.block(() => { answered.push(name); });
  await app.send(ship, 'preloadWithCompletionHandler:', done('one'));
  assert.deepEqual(answered, []);
  await app.run(2);
  assert.deepEqual(answered, ['one']);
  await app.send(app.cls('SKTexture'), 'preloadTextures:withCompletionHandler:', await app.array([ship]), done('list'));
  await app.send(app.cls('SKTextureAtlas'), 'preloadTextureAtlases:withCompletionHandler:', await app.array([]), done('atlases'));
  await app.run(2);
  assert.deepEqual(answered, ['one', 'list', 'atlases']);
});

test('the canvas of a view lies between the views behind it and its subviews', async t => {
  const box = async (app, x, y, size, parent) => {
    const view = await app.send(await app.send(app.cls('UIView'), 'alloc'), 'initWithFrame:', F(x), F(y), F(size), F(size));
    await app.send(view, 'setBackgroundColor:', await app.send(app.cls('UIColor'), 'redColor'));
    await app.send(parent, 'addSubview:', view);
    return view;
  };
  const app = await game(t, () => ({}), {setup: async app => {
    await app.send(app.window, 'insertSubview:atIndex:', await box(app, 0, 0, 10, app.window), 0);
    await box(app, 0, 0, 20, app.view);
    await app.send(app.view, 'setFrame:', F(32), F(48), F(160), F(240));
    await app.send(app.view, 'setAlpha:', F(0.5));
  }});
  const canvas = app.shown.find(({width, height}) => width === 320 && height === 480);
  const {left, top, width, height, opacity, zIndex} = canvas.style;
  assert.deepEqual([left, top, width, height, opacity], ['10%', '10%', '50%', '50%', '0.5']);
  const others = app.shown.filter(shown => shown !== canvas).map(shown => Number(shown.style.zIndex));
  assert.ok(others.some(order => order < Number(zIndex)) && others.some(order => order > Number(zIndex)), `${zIndex} among ${others}`);
  let removed = false;
  canvas.remove = () => { removed = true; };
  await app.send(app.view, 'removeFromSuperview');
  await app.run(2);
  assert.equal(removed, true);
});
