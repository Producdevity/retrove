import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {F, near} from './fixture.mjs';
import {mask, physicsKit} from './physics-fixture.mjs';

const free = {linearDamping: 0, angularDamping: 0, restitution: 0};
const span = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);

/** A static anchor at (150, 300) and a body beside it. */
async function pair(t, {gravity = -9.8, x = 200, y = 300, values = {}} = {}) {
  const kit = await physicsKit(t), stage = await kit.stage(gravity);
  const anchor = await kit.thing(stage.scene, 150, 300, kit.box(10), {dynamic: false}), node = await kit.thing(stage.scene, x, y, kit.box(30), {...free, ...values});
  const [a, b] = [await kit.bodyOf(anchor), await kit.bodyOf(node)];
  const join = async (kind, selector, points, settings = {}) => {
    const joint = await kit.send(kit.cls(`SKPhysicsJoint${kind}`), selector, a, b, ...points.map(F));
    await kit.set(joint, settings);
    await kit.send(stage.world, 'addJoint:', joint);
    return joint;
  };
  return {kit, ...stage, anchor, node, a, b, join, at: () => kit.point(node, 'position'), angle: () => kit.float(node, 'zRotation')};
}
const PIN = 'jointWithBodyA:bodyB:anchor:', TWO = 'jointWithBodyA:bodyB:anchorA:anchorB:', SLIDE = 'jointWithBodyA:bodyB:anchor:axis:';

test('a pin joint lets a body swing around its anchor', async t => {
  const {kit, run, join, at, angle, a, b, world} = await pair(t);
  const joint = await join('Pin', PIN, [150, 300]);
  let lowest = 300;
  for (let frame = 0; frame < 60; frame++) {
    await run(1);
    const place = await at();
    near(span(place, [150, 300]), 50, 1);
    lowest = Math.min(lowest, place[1]);
  }
  near(lowest, 250, 1.5);
  assert.notEqual(await angle(), 0);
  assert.equal(await kit.send(joint, 'bodyA'), a);
  assert.equal(await kit.send(joint, 'bodyB'), b);
  assert.equal(await kit.send(await kit.send(b, 'joints'), 'objectAtIndex:', 0), joint);
  assert.ok(Math.hypot(...await kit.point(joint, 'reactionForce')) > 0);
  await kit.send(world, 'removeJoint:', joint);
  assert.equal(await kit.send(await kit.send(b, 'joints'), 'count'), 0);
  await run(60);
  assert.ok(span(await at(), [150, 300]) > 200);
});

test('the reaction force of a hanging body is its weight', async t => {
  const {kit, run, join, b} = await pair(t, {x: 150, y: 250});
  const joint = await join('Pin', PIN, [150, 300]);
  await run(20);
  const [x, y] = await kit.point(joint, 'reactionForce');
  near([Math.abs(x), Math.abs(y)], [0, await kit.float(b, 'mass') * 9.8 * 150], 2);
  near(await kit.float(joint, 'reactionTorque'), 0, 0.01);
});

test('pin limits, motor and friction', async t => {
  const {kit, run, join, angle, b} = await pair(t);
  const joint = await join('Pin', PIN, [150, 300], {shouldEnableLimits: true, lowerAngleLimit: -0.5, upperAngleLimit: 0.25});
  near(await kit.float(joint, 'lowerAngleLimit'), -0.5);
  near(await kit.float(joint, 'upperAngleLimit'), 0.25);
  assert.equal(await kit.send(joint, 'shouldEnableLimits'), 1);
  await run(120);
  near(await angle(), -0.5, 0.02);
  await kit.set(joint, {shouldEnableLimits: false, frictionTorque: 1, rotationSpeed: 2});
  await kit.set(b, {affectedByGravity: false});
  await run(30);
  near(await kit.float(b, 'angularVelocity'), 2, 0.05);
  await kit.set(joint, {rotationSpeed: 0});
  await run(30);
  near(await kit.float(b, 'angularVelocity'), 0, 0.01);
  near(await kit.float(joint, 'frictionTorque'), 1);
  near(await kit.float(joint, 'rotationSpeed'), 0);
});

test('a fixed joint keeps distance and angle', async t => {
  const {run, join, at, angle} = await pair(t);
  await join('Fixed', PIN, [150, 300]);
  await run(60);
  near(await at(), [200, 300], 1.5);
  near(await angle(), 0, 0.03);
});

test('a sliding joint moves along its axis within its limits', async t => {
  const {kit, run, join, at, angle, b} = await pair(t, {gravity: 0});
  const joint = await join('Sliding', SLIDE, [200, 300, 0, 2]);
  await kit.send(b, 'applyImpulse:', F(20), F(4));
  await run(30);
  const [x, y] = await at();
  near(x, 200, 0.5);
  near(y, 350, 1);
  near(await angle(), 0, 0.01);
  await kit.set(joint, {shouldEnableLimits: true, lowerDistanceLimit: 0, upperDistanceLimit: 80});
  near(await kit.float(joint, 'upperDistanceLimit'), 80);
  near(await kit.float(joint, 'lowerDistanceLimit'), 0);
  await run(60);
  near(await at(), [200, 380], 1);
});

test('a spring without a frequency is rigid and otherwise swings', async t => {
  const {kit, run, join, at} = await pair(t, {gravity: 0, x: 250});
  const joint = await join('Spring', TWO, [150, 300, 250, 300]), body = await kit.bodyOf(await kit.send(await kit.send(joint, 'bodyB'), 'node'));
  await kit.set(body, {velocity: [100, 0]});
  await run(30);
  near(await at(), [250, 300], 1);
  await kit.set(joint, {frequency: 1, damping: 0});
  near(await kit.float(joint, 'frequency'), 1);
  near(await kit.float(joint, 'damping'), 0);
  await kit.set(body, {velocity: [100, 0]});
  const seen = [];
  for (let frame = 0; frame < 60; frame++) { await run(1); seen.push((await at())[0]); }
  // A second is one swing, whose width is the speed over the angular frequency.
  near(Math.max(...seen), 250 + 100 / (2 * Math.PI), 1.5);
  near(Math.min(...seen), 250 - 100 / (2 * Math.PI), 3);
  near(seen.at(-1), 250, 3);
});

test('a limit joint only holds at its full length', async t => {
  const {kit, run, join, at} = await pair(t, {x: 150, y: 290});
  const joint = await join('Limit', TWO, [150, 300, 150, 290]);
  near(await kit.float(joint, 'maxLength'), 10);
  await kit.set(joint, {maxLength: 100});
  await run(10);
  assert.ok((await at())[1] < 275);
  await run(120);
  near(await at(), [150, 200], 2);
});

test('joints wait for their bodies and go when one leaves', async t => {
  const kit = await physicsKit(t), {scene, world, run} = await kit.stage(-9.8);
  const anchor = await kit.thing(undefined, 100, 100, kit.box(10), {dynamic: false}), node = await kit.thing(undefined, 150, 100, kit.box(10));
  const joint = await kit.send(kit.cls('SKPhysicsJointPin'), PIN, await kit.bodyOf(anchor), await kit.bodyOf(node), F(100), F(100));
  await kit.send(world, 'addJoint:', joint);
  await run(2);
  await kit.send(scene, 'addChild:', anchor);
  await kit.send(scene, 'addChild:', node);
  await run(30);
  near(span(await kit.point(node, 'position'), [100, 100]), 50, 1);
  await kit.send(anchor, 'removeFromParent');
  await run(60);
  assert.ok(span(await kit.point(node, 'position'), [100, 100]) > 100);
  assert.equal(await kit.send(await kit.send(await kit.bodyOf(node), 'joints'), 'count'), 0);
});

test('a joint can change its bodies, and all joints can be removed', async t => {
  const {kit, scene, world, run, join} = await pair(t, {gravity: 0});
  const joint = await join('Fixed', PIN, [150, 300]);
  await run(2);
  const other = await kit.thing(scene, 150, 400, kit.box(10), free), body = await kit.bodyOf(other);
  await kit.send(joint, 'setBodyB:', body);
  assert.equal(await kit.send(joint, 'bodyB'), body);
  await kit.send(body, 'applyImpulse:', F(0), F(5));
  await run(30);
  near(await kit.point(other, 'position'), [150, 400], 2);
  await kit.send(world, 'removeAllJoints');
  await kit.send(body, 'applyImpulse:', F(0), F(5));
  await run(30);
  assert.ok((await kit.point(other, 'position'))[1] > 500);
});

test('archives keep bodies, joints and the world', async t => {
  const {kit, run, scene, world, anchor, join, b} = await pair(t);
  await kit.set(world, {gravity: [1, -5], speed: 0.5});
  await kit.set(b, {categoryBitMask: mask(4), friction: 0.7, velocity: [3, 4]});
  await kit.set(await join('Pin', PIN, [150, 300]), {lowerAngleLimit: -1});
  await run(1);
  const data = await kit.send(kit.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', scene);
  const copy = await kit.send(kit.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', data), itsWorld = await kit.send(copy, 'physicsWorld');
  assert.notEqual(itsWorld, world);
  near(await kit.point(itsWorld, 'gravity'), [1, -5]);
  near(await kit.float(itsWorld, 'speed'), 0.5);
  const children = await kit.send(copy, 'children'), node = await kit.send(children, 'objectAtIndex:', 1), body = await kit.bodyOf(node);
  assert.equal(await kit.send(body, 'node'), node);
  assert.equal(await kit.send(body, 'categoryBitMask'), 4);
  near(await kit.float(body, 'friction'), 0.7);
  near(await kit.float(body, 'mass'), await kit.float(b, 'mass'));
  assert.equal(await kit.send(await kit.bodyOf(await kit.send(children, 'objectAtIndex:', 0)), 'isDynamic'), 0);
  const joint = await kit.send(await kit.send(body, 'joints'), 'objectAtIndex:', 0);
  assert.ok(await kit.send(joint, 'isKindOfClass:', kit.cls('SKPhysicsJointPin')));
  near(await kit.float(joint, 'lowerAngleLimit'), -1);
  const view = await kit.present(copy);
  for (let frame = 0; frame < 60; frame++) await kit.frame(view, 1000 / 60);
  near(span(await kit.point(node, 'position'), await kit.point(anchor, 'position')), 50, 1);
});

test('copied nodes get bodies of their own', async t => {
  const {kit, node, b, scene, run} = await pair(t, {values: {density: 3}});
  const copy = await kit.send(node, 'copy'), body = await kit.bodyOf(copy);
  assert.notEqual(body, b);
  near(await kit.float(body, 'density'), 3);
  assert.equal(await kit.send(body, 'node'), copy);
  await kit.set(copy, {position: [300, 300]});
  await kit.send(scene, 'addChild:', copy);
  await run(20);
  near((await kit.point(copy, 'position'))[1], (await kit.point(node, 'position'))[1], 0.01);
  const whole = await kit.send(scene, 'copy');
  near(await kit.point(await kit.send(whole, 'physicsWorld'), 'gravity'), [0, -9.8]);
});
