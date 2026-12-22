import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {F, near, wordsToFloat} from './fixture.mjs';
import {mask, physicsKit} from './physics-fixture.mjs';

const still = {linearDamping: 0, angularDamping: 0};

test('a scene has one world with the documented defaults', async t => {
  const kit = await physicsKit(t), scene = await kit.scene(), world = await kit.send(scene, 'physicsWorld');
  assert.equal(await kit.send(scene, 'physicsWorld'), world);
  near(await kit.point(world, 'gravity'), [0, -9.8]);
  near(await kit.float(world, 'speed'), 1);
  assert.equal(await kit.send(world, 'contactDelegate'), 0);
});

test('a falling box lands on the edge of the scene and comes to rest', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage(-9.8);
  await kit.send(scene, 'setPhysicsBody:', await kit.body('bodyWithEdgeLoopFromRect:', 0, 0, 320, 480));
  const box = await kit.thing(scene, 160, 100, kit.box(40)), body = await kit.bodyOf(box);
  await run(180);
  near(await kit.point(box, 'position'), [160, 20], 1);
  assert.equal(await kit.send(body, 'isResting'), 1);
  near(await kit.point(body, 'velocity'), [0, 0]);
  await kit.send(body, 'applyImpulse:', F(0), F(10));
  assert.equal(await kit.send(body, 'isResting'), 0);
  await run(5);
  assert.ok((await kit.point(box, 'position'))[1] > 25);
});

test('a stack of boxes stays up', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage(-9.8);
  await kit.thing(scene, 160, 0, kit.box(320, 20), {dynamic: false});
  const boxes = [];
  for (let index = 0; index < 8; index++) boxes.push(await kit.thing(scene, 160, 25 + index * 30, kit.box(30)));
  await run(300);
  for (const [index, box] of boxes.entries()) near(await kit.point(box, 'position'), [160, 25 + index * 30], 3);
});

test('open and closed edges hold bodies on both sides', async t => {
  const kit = await physicsKit(t), {scene, world, run} = await kit.stage(-9.8);
  const shapes = {
    line: ['bodyWithEdgeFromPoint:toPoint:', -50, 0, 50, 0], chain: ['bodyWithEdgeChainFromPath:', await kit.path([[-50, 0], [0, 0], [50, 0]])],
    loop: ['bodyWithEdgeLoopFromPath:', await kit.path([[-50, 0], [50, 0], [0, -80]])],
  };
  const nodes = [];
  for (const [index, made] of Object.values(shapes).entries()) {
    const x = 100 + index * 200;
    await kit.thing(scene, x, 200, kit.body(...made));
    nodes.push({x, above: await kit.thing(scene, x + 10, 230, kit.circle(10)), below: await kit.thing(scene, x + 10, 170, kit.circle(5), {affectedByGravity: false, restitution: 0})});
  }
  await run(120);
  for (const {above} of nodes) near((await kit.point(above, 'position'))[1], 210, 1.5);
  await kit.send(world, 'setGravity:', F(0), F(9.8));
  for (const {below} of nodes) await kit.set(await kit.bodyOf(below), {affectedByGravity: true, allowsRotation: false});
  await run(60);
  for (const {below} of nodes) near((await kit.point(below, 'position'))[1], 195, 1.5);
});

test('speed, pausing and gravity changes', async t => {
  const kit = await physicsKit(t), {scene, world, view, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, velocity: [60, 0]}), x = async () => (await kit.point(node, 'position'))[0];
  await run(60);
  near(await x(), 60, 0.1);
  await kit.set(world, {speed: 2});
  await run(60);
  near(await x(), 180, 0.1);
  await kit.set(world, {speed: 0});
  await run(30);
  near(await x(), 180, 0.1);
  await kit.set(world, {speed: 1});
  await kit.set(scene, {paused: true});
  await run(30);
  near(await x(), 180, 0.1);
  await kit.set(scene, {paused: false});
  await kit.set(view, {paused: true});
  await run(30);
  near(await x(), 180, 0.1);
  await kit.set(view, {paused: false});
  await run(1);
  await kit.set(await kit.bodyOf(node), {resting: true});
  await run(5);
  assert.equal(await kit.send(await kit.bodyOf(node), 'isResting'), 1);
  await kit.set(world, {gravity: [0, 1]});
  await run(10);
  assert.ok((await kit.point(node, 'position'))[1] > 1);
});

test('uneven frames simulate the same time', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, velocity: [100, 0]});
  for (let index = 0; index < 25; index++) { await run(1, 3); await run(1, 21); await run(1, 16); }
  near((await kit.point(node, 'position'))[0], 100, 0.5);
});

test('physics runs after actions and before didSimulatePhysics', async t => {
  const seen = [];
  let kit, node;
  const y = async () => (await kit.point(node, 'position'))[1];
  kit = await physicsKit(t, {methods: {Game: ['SKScene', {didEvaluateActions: async () => { seen.push(await y()); }, didSimulatePhysics: async () => { seen.push(await y()); }}]}});
  const scene = await kit.scene(320, 480, kit.classes.Game);
  node = await kit.thing(scene, 0, 100, kit.box(10), still);
  const view = await kit.present(scene);
  await kit.frame(view, 1000 / 60);
  assert.equal(seen[2], 100);
  assert.ok(seen[3] < 100);
});

test('actions and the app move bodies, and bodies move nested nodes', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, velocity: [0, 60]});
  await kit.send(node, 'runAction:', await kit.action('moveByX:y:duration:', F(60), F(0), 0, 0x3ff00000));
  // An action starts in the frame after it was added.
  await run(62);
  near(await kit.point(node, 'position'), [60, 62], 0.2);
  const parent = await kit.node(scene, undefined, 100, 100);
  await kit.set(parent, {zRotation: Math.PI / 2, scale: 2});
  const child = await kit.thing(parent, 10, 0, kit.box(10), {...still, velocity: [60, 0], angularVelocity: 1});
  await run(60);
  near(await kit.point(child, 'position'), [10, -30], 0.1);
  near(await kit.float(child, 'zRotation'), 1, 0.01);
  await kit.set(parent, {position: [0, 0]});
  await run(1);
  near(await kit.point(child, 'position'), [10, -30.5], 0.1);
});

test('rotation stays within half a turn', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, angularVelocity: -10});
  await run(120);
  near(await kit.float(node, 'zRotation'), 6 * Math.PI - 20, 0.05);
});

test('fast bodies stop at static ones, and at others when they are precise', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  await kit.thing(scene, 100, 0, kit.box(2, 100), {dynamic: false});
  const fast = await kit.thing(scene, 0, 0, kit.circle(3), {...still, velocity: [9000, 0]});
  await kit.thing(scene, 100, 300, kit.box(2, 100), {density: 1000});
  const precise = await kit.thing(scene, 0, 300, kit.circle(3), {...still, velocity: [9000, 0], usesPreciseCollisionDetection: true});
  await run(5);
  for (const node of [fast, precise]) assert.ok((await kit.point(node, 'position'))[0] < 100);
});

test('queries find bodies by point, rectangle and ray', async t => {
  const kit = await physicsKit(t), {scene, world, run} = await kit.stage();
  const near1 = await kit.bodyOf(await kit.thing(scene, 100, 100, kit.box(20))), far = await kit.bodyOf(await kit.thing(scene, 200, 100, kit.circle(10)));
  const words = (...values) => values.map(F);
  assert.equal(await kit.send(world, 'bodyAtPoint:', ...words(109, 109)), near1);
  assert.equal(await kit.send(world, 'bodyAtPoint:', ...words(209, 109)), 0);
  assert.equal(await kit.send(world, 'bodyInRect:', ...words(150, 90, 45, 20)), far);
  assert.equal(await kit.send(world, 'bodyInRect:', ...words(120, 90, 60, 20)), 0);
  assert.equal(await kit.send(world, 'bodyAlongRayStart:end:', ...words(300, 100, 0, 100)), far);
  assert.equal(await kit.send(world, 'bodyAlongRayStart:end:', ...words(0, 150, 300, 150)), 0);
  const all = [], stopping = [];
  await kit.send(world, 'enumerateBodiesAlongRayStart:end:usingBlock:', ...words(0, 100, 300, 100), kit.block((body, ...rest) => { all.push([body, ...rest.slice(0, 4).map(wordsToFloat)]); }));
  assert.deepEqual(all.map(([body]) => body), [near1, far]);
  near(all[0].slice(1), [90, 100, -1, 0], 0.01);
  near(all[1].slice(1), [190, 100, -1, 0], 0.01);
  await kit.send(world, 'enumerateBodiesInRect:usingBlock:', ...words(0, 0, 320, 480), kit.block((body, stop) => { stopping.push(body); kit.write(stop, 1); }));
  assert.equal(stopping.length, 1);
  const at = [];
  await kit.send(world, 'enumerateBodiesAtPoint:usingBlock:', ...words(100, 100), kit.block(body => { at.push(body); }));
  assert.deepEqual(at, [near1]);
  await kit.send(await kit.send(near1, 'node'), 'removeFromParent');
  assert.equal(await kit.send(world, 'bodyAtPoint:', ...words(100, 100)), 0);
  await run(1);
});

test('a node that leaves or changes scenes takes its body along', async t => {
  const kit = await physicsKit(t), {scene, view, run} = await kit.stage(-9.8);
  const node = await kit.thing(scene, 0, 100, kit.box(10));
  await run(5);
  const [, left] = await kit.point(node, 'position');
  await kit.send(node, 'retain');
  await kit.send(node, 'removeFromParent');
  await run(5);
  near((await kit.point(node, 'position'))[1], left);
  const other = await kit.scene();
  await kit.send(other, 'addChild:', node);
  await kit.send(view, 'presentScene:', other);
  await run(5);
  assert.ok((await kit.point(node, 'position'))[1] < left);
});

test('deallocated scenes close their worlds and let go of bodies', async t => {
  const kit = await physicsKit(t, {methods: {Probe: ['SKNode', {}]}});
  const {scene, view, run} = await kit.stage(-9.8);
  const node = await kit.thing(scene, 0, 100, kit.box(10)), body = await kit.bodyOf(node);
  await kit.send(body, 'retain');
  await run(2);
  await kit.send(view, 'presentScene:', 0);
  await kit.send(node, 'release');
  await kit.send(scene, 'release');
  assert.equal(await kit.send(body, 'node'), 0);
  // More scenes than the engine has worlds at a time.
  for (let index = 0; index < 140; index++) {
    const next = await kit.scene();
    await kit.send(next, 'setPhysicsBody:', await kit.body('bodyWithEdgeLoopFromRect:', 0, 0, 320, 480));
    await kit.send(view, 'presentScene:', next);
    await run(1);
    await kit.send(next, 'release');
  }
  await kit.set(body, {contactTestBitMask: mask(1)});
});

test('a box that lands flat neither spins nor drifts, and bounces also when slow', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage(-9.8);
  await kit.thing(scene, 0, 0, kit.body('bodyWithEdgeFromPoint:toPoint:', -500, 0, 500, 0), {restitution: 0});
  const nodes = [];
  for (const [index, restitution] of [0, 0.5, 1].entries()) nodes.push(await kit.thing(scene, index * 100, 200, kit.box(20), {...still, restitution}));
  await run(60);
  for (const [index, node] of nodes.entries()) {
    near((await kit.point(node, 'position'))[0], index * 100, 0.5);
    near(await kit.float(node, 'zRotation'), 0, 0.02);
  }
  await kit.thing(scene, 1000, 1000, kit.box(20, 200), {dynamic: false, affectedByGravity: false});
  const slow = await kit.thing(scene, 960, 1000, kit.circle(10), {...still, affectedByGravity: false, restitution: 1, velocity: [100, 0]});
  await run(30);
  near((await kit.point(await kit.bodyOf(slow), 'velocity'))[0], -100, 1);
});
