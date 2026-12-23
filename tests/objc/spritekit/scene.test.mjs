import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near, F, D, wordsToDouble} from './fixture.mjs';

const CALLBACKS = ['didMoveToView:', 'willMoveFromView:', 'didChangeSize:', 'update:', 'didEvaluateActions', 'didSimulatePhysics'];
const loud = run => ({Game: ['SKScene', Object.fromEntries(CALLBACKS.map(name => [name, (...args) => run?.(name, ...args)]))]});

test('a new scene and view have the documented defaults', async t => {
  const k = await spriteKit(t), view = await k.view(), scene = await k.send(k.cls('SKScene'), 'sceneWithSize:', F(100), F(200));
  near(await k.point(scene, 'size'), [100, 200]);
  near(await k.point(scene, 'anchorPoint'), [0, 0]);
  assert.equal(await k.send(scene, 'scaleMode'), 0);
  assert.equal(await k.send(scene, 'isUserInteractionEnabled'), 1);
  assert.equal(await k.send(scene, 'scene'), scene);
  assert.equal(await k.send(scene, 'view'), 0);
  const parts = k.heap.zero(16);
  await k.send(await k.send(scene, 'backgroundColor'), 'getRed:green:blue:alpha:', parts, parts + 4, parts + 8, parts + 12);
  near([...new Float32Array(k.cpu.read(parts, 16).slice().buffer)], [0.15, 0.15, 0.15, 1]);
  for (const name of ['scene', 'isPaused', 'showsFPS', 'showsNodeCount', 'showsDrawCount', 'ignoresSiblingOrder']) assert.equal(await k.send(view, name), 0, name);
  assert.equal(await k.send(view, 'isAsynchronous'), 1);
  assert.equal(await k.send(view, 'frameInterval'), 1);
  for (const [name, setter] of [['showsFPS', 'setShowsFPS:'], ['showsNodeCount', 'setShowsNodeCount:'], ['showsDrawCount', 'setShowsDrawCount:'], ['ignoresSiblingOrder', 'setIgnoresSiblingOrder:'], ['disableDepthStencilBuffer', 'setDisableDepthStencilBuffer:']]) {
    await k.send(view, setter, 1);
    assert.equal(await k.send(view, name), 1);
  }
  await k.send(view, 'setAsynchronous:', 0);
  assert.equal(await k.send(view, 'isAsynchronous'), 0);
  await k.send(view, 'setFrameInterval:', 2);
  assert.equal(await k.send(view, 'frameInterval'), 2);
});

test('a frame runs update, actions and physics in order', async t => {
  const times = [], k = await spriteKit(t, {methods: loud((name, self, selector, low, high) => { if (name === 'update:') times.push(wordsToDouble(low, high)); })});
  const scene = await k.scene(320, 480, k.classes.Game);
  k.calls.length = 0;
  const view = await k.view();
  await k.send(view, 'presentScene:', scene);
  assert.deepEqual(k.calls, ['didMoveToView:']);
  assert.equal(await k.send(view, 'scene'), scene);
  assert.equal(await k.send(scene, 'view'), view);
  k.calls.length = 0;
  const order = k.calls;
  await k.send(scene, 'runAction:', await k.action('runBlock:', k.block(() => { order.push('action'); })));
  await k.frame(view, 0);
  assert.deepEqual(k.calls, ['update:', 'action', 'didEvaluateActions', 'didSimulatePhysics']);
  await k.frame(view, 16);
  near(times[1] - times[0], 0.016, 1e-9);
  near(times[1], k.now(), 1e-9);
});

test('a paused view runs nothing and a pause takes no scene time', async t => {
  const k = await spriteKit(t, {methods: loud()}), scene = await k.scene(320, 480, k.classes.Game), view = await k.present(scene);
  const node = await k.node(scene);
  await k.send(node, 'runAction:', await k.action('moveToX:duration:', F(100), ...D(1)));
  await k.frame(view, 0);
  await k.frame(view, 250);
  await k.send(view, 'setPaused:', 1);
  assert.equal(await k.send(view, 'isPaused'), 1);
  k.calls.length = 0;
  await k.frame(view, 5000);
  assert.deepEqual(k.calls, []);
  await k.send(view, 'setPaused:', 0);
  await k.frame(view, 5000);
  near(await k.point(node, 'position'), [25, 0]);
  await k.frame(view, 250);
  near(await k.point(node, 'position'), [50, 0]);
});

test('replacing a scene tells both and releases the old one', async t => {
  const k = await spriteKit(t, {methods: loud()}), first = await k.scene(320, 480, k.classes.Game), view = await k.present(first);
  const second = await k.scene(320, 480, k.classes.Game);
  assert.equal(await k.send(first, 'retainCount'), 2);
  k.calls.length = 0;
  await k.send(view, 'presentScene:', second);
  assert.deepEqual(k.calls, ['willMoveFromView:', 'didMoveToView:']);
  assert.equal(await k.send(first, 'view'), 0);
  assert.equal(await k.send(first, 'retainCount'), 1);
  k.calls.length = 0;
  await k.send(view, 'presentScene:', 0);
  assert.deepEqual(k.calls, ['willMoveFromView:']);
  assert.equal(await k.send(view, 'scene'), 0);
});

test('a scene can be replaced from its own update', async t => {
  let k, next = 0;
  const swap = async (self) => { if (next) { const scene = next; next = 0; await k.send(await k.send(self, 'view'), 'presentScene:', scene); await k.send(self, 'release'); } };
  k = await spriteKit(t, {methods: {Game: ['SKScene', {'update:': swap, 'didEvaluateActions': () => {}}]}});
  const view = await k.present(await k.scene(320, 480, k.classes.Game));
  next = await k.scene();
  k.calls.length = 0;
  await k.frame(view, 16);
  assert.deepEqual(k.calls, ['update:'], 'the rest of the frame is skipped');
  await k.frame(view, 16);
});

test('size changes reach the scene', async t => {
  const sizes = [], k = await spriteKit(t, {methods: loud((name, self, selector, width) => { if (name === 'didChangeSize:') sizes.push(width); })});
  const scene = await k.scene(100, 100, k.classes.Game);
  await k.send(scene, 'setSize:', F(50), F(60));
  assert.deepEqual(sizes.at(-1), F(100), 'the old size is passed');
  sizes.length = 0;
  await k.send(scene, 'setSize:', F(50), F(60));
  assert.deepEqual(sizes, []);
  await k.send(scene, 'setScaleMode:', 3);
  await k.present(scene);
  near(await k.point(scene, 'size'), [320, 480]);
  assert.deepEqual(sizes, [F(50)]);
});

test('points convert between scene and view in every scale mode', async t => {
  const k = await spriteKit(t), scene = await k.scene(160, 480), view = await k.present(scene);
  const toView = (px, py) => k.point(scene, 'convertPointToView:', F(px), F(py));
  near(await toView(0, 0), [0, 480]);
  near(await toView(160, 480), [320, 0]);
  await k.send(scene, 'setScaleMode:', 1);
  near(await toView(80, 240), [160, 240]);
  near(await toView(0, 0), [0, 720]);
  await k.send(scene, 'setScaleMode:', 2);
  near(await toView(0, 0), [80, 480]);
  near(await k.point(scene, 'convertPointFromView:', F(80), F(480)), [0, 0]);
  near(await k.point(view, 'convertPoint:toScene:', F(160), F(0), scene), [80, 480]);
  near(await k.point(view, 'convertPoint:fromScene:', F(80), F(480), scene), [160, 0]);
  await k.send(scene, 'setAnchorPoint:', F(0.5), F(0.5));
  near(await toView(0, 0), [160, 240]);
  await k.raises(k.point(await k.scene(), 'convertPointToView:', 0, 0), /presented/);
});

test('a transition shows both scenes and ends on time', async t => {
  const k = await spriteKit(t, {draw: true, methods: loud()}), first = await k.scene(320, 480, k.classes.Game), view = await k.present(first);
  const second = await k.scene(320, 480, k.classes.Game);
  k.calls.length = 0;
  const transition = await k.send(k.cls('SKTransition'), 'pushWithDirection:duration:', 3, ...D(1));
  await k.send(view, 'presentScene:transition:', second, transition);
  assert.deepEqual(k.calls, ['didMoveToView:']);
  assert.equal(await k.send(view, 'scene'), second);
  await k.frame(view, 0);
  const draws = await k.draws(view, 250);
  assert.deepEqual(k.calls, ['didMoveToView:'], 'both scenes are paused by default');
  assert.deepEqual(draws.flatMap(({quads}) => quads.map(({rect}) => rect[0])), [-80, 240], 'pushed to the left');
  await k.frame(view, 760);
  assert.equal(k.calls[1], 'willMoveFromView:');
  k.calls.length = 0;
  await k.frame(view, 16);
  assert.deepEqual(k.calls, ['update:', 'didEvaluateActions', 'didSimulatePhysics']);
});

test('scenes run during a transition when it does not pause them', async t => {
  const updated = [], k = await spriteKit(t, {methods: loud((name, self) => { if (name === 'update:') updated.push(self); })});
  const first = await k.scene(320, 480, k.classes.Game), view = await k.present(first), second = await k.scene(320, 480, k.classes.Game);
  const transition = await k.send(k.cls('SKTransition'), 'crossFadeWithDuration:', ...D(1));
  assert.equal(await k.send(transition, 'pausesIncomingScene'), 1);
  assert.equal(await k.send(transition, 'pausesOutgoingScene'), 1);
  await k.send(transition, 'setPausesIncomingScene:', 0);
  await k.send(transition, 'setPausesOutgoingScene:', 0);
  await k.send(view, 'presentScene:transition:', second, transition);
  updated.length = 0;
  await k.frame(view, 16);
  assert.deepEqual(updated, [first, second]);
});

test('every transition draws its documented movement', async t => {
  const k = await spriteKit(t, {draw: true}), view = await k.present(await k.scene());
  const quads = async (selector, ...args) => {
    const transition = await k.send(k.cls('SKTransition'), selector, ...args, ...D(1));
    await k.send(view, 'presentScene:transition:', await k.scene(), transition);
    await k.frame(view, 0);
    const list = (await k.draws(view, 250)).flatMap(draw => draw.quads.map(quad => ({...quad, white: !draw.image.target})));
    await k.frame(view, 1000);
    return list;
  };
  const rects = async (...args) => (await quads(...args)).map(({rect}) => rect.map(Math.round));
  const whole = [0, 0, 320, 480];
  assert.deepEqual(await rects('pushWithDirection:duration:', 0), [[0, -120, 320, 480], [0, 360, 320, 480]]);
  assert.deepEqual(await rects('pushWithDirection:duration:', 1), [[0, 120, 320, 480], [0, -360, 320, 480]]);
  assert.deepEqual(await rects('moveInWithDirection:duration:', 2), [whole, [-240, 0, 320, 480]]);
  assert.deepEqual(await rects('revealWithDirection:duration:', 3), [whole, [-80, 0, 320, 480]]);
  assert.deepEqual(await rects('doorsOpenHorizontalWithDuration:'), [whole, [-40, 0, 160, 480], [200, 0, 160, 480]]);
  assert.deepEqual(await rects('doorsOpenVerticalWithDuration:'), [whole, [0, -60, 320, 240], [0, 300, 320, 240]]);
  assert.deepEqual(await rects('doorsCloseHorizontalWithDuration:'), [whole, [-120, 0, 160, 480], [280, 0, 160, 480]]);
  assert.deepEqual(await rects('doorsCloseVerticalWithDuration:'), [whole, [0, -180, 320, 240], [0, 420, 320, 240]]);
  assert.deepEqual((await rects('doorwayWithDuration:'))[0], [60, 90, 200, 300]);
  const cross = await quads('crossFadeWithDuration:');
  near(cross.map(({color}) => color[3]), [1, 0.25], 0.01);
  const fade = await quads('fadeWithDuration:');
  near(fade[1].color, [0, 0, 0, 0.5], 0.01);
  assert.equal(fade[1].white, true);
  near((await quads('fadeWithColor:duration:', await k.color(1, 0, 0, 1)))[1].color, [0.5, 0, 0, 0.5], 0.01);
  for (const selector of ['flipHorizontalWithDuration:', 'flipVerticalWithDuration:']) {
    const [turned, ...rest] = await quads(selector);
    assert.equal(rest.length, 0);
    assert.notEqual(turned.corners[0][2], turned.corners[selector.includes('Hor') ? 2 : 1][2], 'one side is nearer');
  }
});

test('a deallocated view lets go of its scene', async t => {
  const k = await spriteKit(t, {draw: true}), scene = await k.scene(), view = await k.present(scene);
  await k.send(view, 'removeFromSuperview');
  await k.send(view, 'release');
  assert.equal(await k.send(scene, 'view'), 0);
  assert.equal(await k.send(scene, 'retainCount'), 1);
});

test('an SKView from a storyboard presents a scene like any other', async t => {
  const k = await spriteKit(t, {draw: true}), object = (name, body) => `<dict><key>$class</key><dict><key>CF$UID</key><integer>${name}</integer></dict>${body}</dict>`;
  const uid = index => `<dict><key>CF$UID</key><integer>${index}</integer></dict>`, cls = (...names) => `<dict><key>$classname</key><string>${names[0]}</string><key>$classes</key><array>${names.map(name => `<string>${name}</string>`).join('')}</array></dict>`;
  const text = `<?xml version="1.0"?><plist version="1.0"><dict><key>$archiver</key><string>NSKeyedArchiver</string><key>$version</key><integer>100000</integer><key>$top</key><dict><key>root</key>${uid(1)}</dict><key>$objects</key><array><string>$null</string>${object(4, `<key>UIBounds</key>${uid(2)}<key>UICenter</key>${uid(3)}<key>UIOpaque</key><true/>`)}<string>{{0, 0}, {320, 480}}</string><string>{160, 240}</string>${cls('SKView', 'UIView', 'UIResponder', 'NSObject')}</array></dict></plist>`;
  const bytes = new TextEncoder().encode(text), at = k.heap.zero(bytes.length);
  k.cpu.write(at, bytes);
  const view = await k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSData'), 'dataWithBytes:length:', at, bytes.length));
  assert.equal(k.read(view), k.cls('SKView'));
  near(await k.rect(view, 'frame'), [0, 0, 320, 480]);
  const window = await k.make('UIWindow', 'initWithFrame:', ...[0, 0, 320, 480].map(F)), scene = await k.scene();
  await k.send(window, 'addSubview:', view);
  await k.send(window, 'makeKeyAndVisible');
  await k.sprite(scene, 50, 50, 20, 20);
  await k.send(view, 'presentScene:', scene);
  const [{quads}] = await k.draws(view);
  near(quads[0].rect, [40, 420, 20, 20]);
});

for (const [name, elsewhere] of [['the scene that leaves', false], ['the other view\'s scene', true]]) test(`${name} may present another one instead`, async t => {
  let k, instead = 0, leaving = 0;
  const present = (view, scene) => k.send(view, 'presentScene:', scene);
  const swap = async self => { if (instead && self === leaving) { const scene = instead; instead = 0; await present(view, scene); } };
  k = await spriteKit(t, {methods: {Game: ['SKScene', {'willMoveFromView:': swap}]}});
  const make = () => k.scene(320, 480, k.classes.Game), scenes = [await make(), await make(), await make()], [first, second, third] = scenes;
  const view = await k.present(first), other = await k.view();
  if (elsewhere) await present(other, second);
  leaving = elsewhere ? second : first; instead = third;
  await present(view, second);
  const counts = () => Promise.all(scenes.map(scene => k.send(scene, 'retainCount')));
  const [scene, gone] = elsewhere ? [second, third] : [third, second];
  assert.equal(await k.send(view, 'scene'), scene);
  assert.equal(await k.send(scene, 'view'), view);
  assert.equal(await k.send(gone, 'view'), 0);
  assert.equal(await k.send(scene, 'retainCount'), 2);
  await present(view, 0);
  assert.deepEqual(await counts(), [1, 1, 1]);
});
