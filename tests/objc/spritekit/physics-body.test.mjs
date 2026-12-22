import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {F, near} from './fixture.mjs';
import {mask, physicsKit} from './physics-fixture.mjs';

const SQUARE_METER = 150 * 150;
const still = {linearDamping: 0, angularDamping: 0};

test('a new physics body has the documented defaults', async t => {
  const kit = await physicsKit(t), body = await kit.box(150, 75);
  for (const [name, value] of [['friction', 0.2], ['restitution', 0.2], ['linearDamping', 0.1], ['angularDamping', 0.1], ['density', 1], ['area', 0.5], ['mass', 0.5], ['angularVelocity', 0]])
    near(await kit.float(body, name), value);
  for (const [name, value] of [['categoryBitMask', 0xffffffff], ['collisionBitMask', 0xffffffff], ['contactTestBitMask', 0]])
    assert.equal(await kit.send(body, name) >>> 0, value);
  for (const [name, value] of [['isDynamic', 1], ['affectedByGravity', 1], ['allowsRotation', 1], ['usesPreciseCollisionDetection', 0], ['isResting', 0], ['node', 0]])
    assert.equal(await kit.send(body, name), value, name);
  near(await kit.point(body, 'velocity'), [0, 0]);
});

test('mass follows density and density follows mass', async t => {
  const kit = await physicsKit(t), body = await kit.box(150, 75);
  await kit.set(body, {density: 4});
  near(await kit.float(body, 'mass'), 2);
  await kit.set(body, {mass: 5});
  near(await kit.float(body, 'density'), 10);
  near(await kit.float(body, 'mass'), 5);
});

test('areas of circles, polygons and compounds', async t => {
  const kit = await physicsKit(t);
  near(await kit.float(await kit.circle(75), 'area'), Math.PI / 4);
  near(await kit.float(await kit.body('bodyWithCircleOfRadius:center:', 75, 20, 30), 'area'), Math.PI / 4);
  near(await kit.float(await kit.body('bodyWithRectangleOfSize:center:', 150, 150, 40, 0), 'area'), 1);
  for (const points of [[[0, 0], [150, 0], [0, 150]], [[0, 150], [150, 0], [0, 0]]])
    near(await kit.float(await kit.body('bodyWithPolygonFromPath:', await kit.path(points, true)), 'area'), 0.5);
  const round = Array.from({length: 40}, (_, index) => [Math.cos(index * Math.PI / 20) * 75, Math.sin(index * Math.PI / 20) * 75]);
  near(await kit.float(await kit.body('bodyWithPolygonFromPath:', await kit.path(round, true)), 'area'), 20 * Math.sin(Math.PI / 20) / 4);
  const parts = await kit.array([await kit.box(150), await kit.circle(75)]);
  const whole = await kit.send(kit.cls('SKPhysicsBody'), 'bodyWithBodies:', parts);
  near(await kit.float(whole, 'area'), 1 + Math.PI / 4);
});

test('a polygon needs an area and a path', async t => {
  const kit = await physicsKit(t);
  await kit.raises(kit.body('bodyWithPolygonFromPath:', await kit.path([[0, 0], [10, 0], [20, 0]])), /encloses an area/);
  await kit.raises(kit.body('bodyWithPolygonFromPath:', {raw: 0}), /CGPath/);
});

test('bodies made of edges never move and have no mass', async t => {
  const kit = await physicsKit(t), path = await kit.path([[0, 0], [50, 0], [50, 50]]);
  for (const body of [
    await kit.body('bodyWithEdgeFromPoint:toPoint:', 0, 0, 100, 0), await kit.body('bodyWithEdgeChainFromPath:', path),
    await kit.body('bodyWithEdgeLoopFromPath:', path), await kit.body('bodyWithEdgeLoopFromRect:', 0, 0, 100, 100),
  ]) {
    assert.equal(await kit.send(body, 'isDynamic'), 0);
    await kit.set(body, {dynamic: true});
    assert.equal(await kit.send(body, 'isDynamic'), 0);
    near(await kit.float(body, 'mass'), 0);
  }
});

test('a node and its body refer to each other, and a body has one node', async t => {
  const kit = await physicsKit(t), body = await kit.box(10), first = await kit.node(), second = await kit.node();
  await kit.send(first, 'setPhysicsBody:', body);
  assert.equal(await kit.bodyOf(first), body);
  assert.equal(await kit.send(body, 'node'), first);
  await kit.send(second, 'setPhysicsBody:', body);
  assert.equal(await kit.bodyOf(first), 0);
  assert.equal(await kit.send(body, 'node'), second);
  await kit.send(second, 'setPhysicsBody:', 0);
  assert.equal(await kit.send(body, 'node'), 0);
});

test('impulses change the velocity at once and forces over a frame', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 100, 100, kit.box(150), {linearDamping: 0, angularDamping: 0, density: 2}), body = await kit.bodyOf(node);
  await kit.send(body, 'applyImpulse:', F(30), F(-10));
  near(await kit.point(body, 'velocity'), [15, -5]);
  await run(60);
  near(await kit.point(node, 'position'), [115, 95], 0.05);
  await kit.send(body, 'applyForce:', F(600), F(0));
  near(await kit.point(body, 'velocity'), [15, -5]);
  await run(1);
  near(await kit.point(body, 'velocity'), [20, -5], 0.01);
  await run(1);
  near(await kit.point(body, 'velocity'), [20, -5], 0.01);
});

test('a force that equals the weight holds a body up', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage(-9.8);
  const node = await kit.thing(scene, 100, 100, kit.box(30)), body = await kit.bodyOf(node), mass = await kit.float(body, 'mass');
  for (let frame = 0; frame < 30; frame++) {
    await kit.send(body, 'applyForce:', F(0), F(mass * 9.8 * 150));
    await run(1);
  }
  near(await kit.point(node, 'position'), [100, 100], 0.01);
});

test('pushes away from the centre of mass turn a body', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const values = {linearDamping: 0, angularDamping: 0};
  // A square metre of 1 kg has a moment of inertia of 1/6.
  const node = await kit.thing(scene, 0, 0, kit.box(150), values), body = await kit.bodyOf(node);
  await kit.send(body, 'applyImpulse:atPoint:', F(0), F(15), F(75), F(0));
  near(await kit.float(body, 'angularVelocity'), 0.1 * 0.5 * 6);
  await kit.set(body, {angularVelocity: 0});
  await kit.send(body, 'applyAngularImpulse:', F(0.5));
  near(await kit.float(body, 'angularVelocity'), 3);
  await run(60);
  near(await kit.float(node, 'zRotation'), 3, 0.01);
  await kit.set(body, {angularVelocity: 0});
  await kit.send(body, 'applyTorque:', F(10));
  await run(1);
  near(await kit.float(body, 'angularVelocity'), 1, 0.01);
  await kit.set(body, {angularVelocity: 0});
  const [x, y] = await kit.point(node, 'position');
  await kit.send(body, 'applyForce:atPoint:', F(0), F(1500), F(x + 75), F(y));
  await run(1);
  near(await kit.float(body, 'angularVelocity'), 10 * 0.5 * 6 / 60, 0.01);
  await kit.set(body, {allowsRotation: false, angularVelocity: 0});
  await kit.send(body, 'applyAngularImpulse:', F(1));
  near(await kit.float(body, 'angularVelocity'), 0);
});

test('damping, gravity switches and static bodies', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage(-9.8);
  const falling = await kit.thing(scene, 0, 400, kit.box(10), {linearDamping: 0}), floating = await kit.thing(scene, 50, 400, kit.box(10), {affectedByGravity: false});
  const fixed = await kit.thing(scene, 100, 400, kit.box(10), {dynamic: false}), damped = await kit.thing(scene, 150, 400, kit.box(10), {affectedByGravity: false, linearDamping: 1, velocity: [100, 0]});
  await run(30);
  near(await kit.point(await kit.bodyOf(falling), 'velocity'), [0, -9.8 * 150 / 2], 1);
  near((await kit.point(falling, 'position'))[1], 400 - 9.8 * 150 / 8, 5);
  near(await kit.point(floating, 'position'), [50, 400]);
  near(await kit.point(fixed, 'position'), [100, 400]);
  near((await kit.point(await kit.bodyOf(damped), 'velocity'))[0], 100 * Math.exp(-0.5), 1);
  await kit.set(await kit.bodyOf(fixed), {dynamic: true});
  await run(5);
  assert.ok((await kit.point(fixed, 'position'))[1] < 399);
});

test('mass stays the same when a node is scaled, and its shape follows', async t => {
  const kit = await physicsKit(t), {scene, world, run} = await kit.stage();
  const node = await kit.thing(scene, 100, 100, kit.box(20)), body = await kit.bodyOf(node), mass = await kit.float(body, 'mass');
  const at = (x, y) => kit.send(world, 'bodyAtPoint:', F(x), F(y));
  assert.equal(await at(115, 100), 0);
  await kit.send(node, 'setScale:', F(2));
  assert.equal(await at(115, 100), body);
  await run(1);
  near(await kit.float(body, 'mass'), mass);
  await kit.set(node, {xScale: -0.5, yScale: 1});
  assert.equal(await at(107, 100), 0);
  assert.equal(await at(103, 108), body);
});

test('area units are square metres', async t => {
  const kit = await physicsKit(t);
  near(await kit.float(await kit.box(100), 'mass'), 100 * 100 / SQUARE_METER);
  assert.equal(await kit.send(await kit.set(await kit.box(1), {categoryBitMask: mask(-1)}), 'categoryBitMask') >>> 0, 0xffffffff);
});

test('only dynamic bodies have a velocity', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, velocity: [50, 0], angularVelocity: 2}), body = await kit.bodyOf(node);
  await kit.set(body, {dynamic: false});
  near(await kit.point(body, 'velocity'), [0, 0]);
  await kit.set(body, {velocity: [60, 0], angularVelocity: 1});
  await kit.set(body, {dynamic: true});
  await run(10);
  near(await kit.point(node, 'position'), [0, 0]);
  near(await kit.float(body, 'angularVelocity'), 0);
});

test('a body that ignores torque keeps the spin it is given', async t => {
  const kit = await physicsKit(t), {scene, run} = await kit.stage();
  const node = await kit.thing(scene, 0, 0, kit.box(10), {...still, allowsRotation: false}), body = await kit.bodyOf(node);
  await kit.send(body, 'applyAngularImpulse:', F(1));
  await run(10);
  near(await kit.float(node, 'zRotation'), 0);
  await kit.set(body, {angularVelocity: 1});
  await run(60);
  near(await kit.float(node, 'zRotation'), 1, 0.02);
});
