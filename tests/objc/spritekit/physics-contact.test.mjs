import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {F, near, wordsToFloat} from './fixture.mjs';
import {mask, physicsKit} from './physics-fixture.mjs';

/** A stage whose world tells `events` about contacts. */
async function contactStage(t, gravity = 0, react = async () => {}) {
  const events = [];
  let kit;
  const told = kind => async (self, _, contact) => {
    const a = await kit.send(contact, 'bodyA'), b = await kit.send(contact, 'bodyB');
    const event = {
      kind, a, b, contact, point: await kit.point(contact, 'contactPoint'), normal: await kit.point(contact, 'contactNormal'),
      impulse: wordsToFloat(await kit.send(contact, 'collisionImpulse')), nodes: [await kit.send(a, 'node'), await kit.send(b, 'node')],
    };
    events.push(event);
    await react(event, kit);
  };
  kit = await physicsKit(t, {methods: {Referee: ['NSObject', {'didBeginContact:': told('begin'), 'didEndContact:': told('end')}]}});
  const stage = await kit.stage(gravity), referee = await kit.make(kit.classes.Referee);
  await kit.send(stage.world, 'setContactDelegate:', referee);
  assert.equal(await kit.send(stage.world, 'contactDelegate'), referee);
  return {kit, events, referee, ...stage};
}
const kinds = events => events.map(event => event.kind);
const still = {linearDamping: 0, angularDamping: 0, restitution: 0};

test('bodies that pass through each other report one begin and one end', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  const quiet = {...still, collisionBitMask: mask(0)};
  const mover = await kit.thing(scene, 0, 100, kit.box(20), {...quiet, categoryBitMask: mask(1), velocity: [300, 0]});
  const coin = await kit.thing(scene, 100, 100, kit.box(20), {...quiet, categoryBitMask: mask(2), contactTestBitMask: mask(1)});
  await run(14);
  assert.deepEqual(kinds(events), []);
  await run(4);
  assert.deepEqual(kinds(events), ['begin']);
  assert.deepEqual([...events[0].nodes].sort(), [mover, coin].sort());
  near(events[0].point, [90, 100], 10);
  near(Math.abs(events[0].normal[0]), 1);
  near(events[0].impulse, 0);
  const touched = await kit.send(await kit.bodyOf(coin), 'allContactedBodies');
  assert.equal(await kit.send(touched, 'count'), 1);
  assert.equal(await kit.send(touched, 'objectAtIndex:', 0), await kit.bodyOf(mover));
  await run(20);
  assert.deepEqual(kinds(events), ['begin', 'end']);
  assert.equal(await kit.send(await kit.send(await kit.bodyOf(coin), 'allContactedBodies'), 'count'), 0);
  near(await kit.point(await kit.bodyOf(mover), 'velocity'), [300, 0], 0.01);
  near(await kit.point(coin, 'position'), [100, 100]);
});

test('without matching contact masks nothing is reported', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  await kit.thing(scene, 0, 100, kit.box(20), {...still, categoryBitMask: mask(1), velocity: [300, 0], contactTestBitMask: mask(4)});
  await kit.thing(scene, 60, 100, kit.box(20), {...still, categoryBitMask: mask(2), contactTestBitMask: mask(4)});
  await run(40);
  assert.deepEqual(events, []);
});

test('the collision mask decides for each body whether it is affected', async t => {
  const {kit, scene, run} = await contactStage(t);
  const heavy = await kit.thing(scene, 0, 100, kit.box(20), {...still, categoryBitMask: mask(1), collisionBitMask: mask(0), velocity: [300, 0]});
  const light = await kit.thing(scene, 60, 100, kit.box(20), {...still, categoryBitMask: mask(2), collisionBitMask: mask(1), density: 100});
  await run(30);
  near(await kit.point(await kit.bodyOf(heavy), 'velocity'), [300, 0], 0.01);
  near(await kit.float(await kit.bodyOf(light), 'angularVelocity'), 0, 0.1);
  assert.ok((await kit.point(await kit.bodyOf(light), 'velocity'))[0] >= 299);
});

test('a collision reports its impulse, point and normal', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  for (const [index, [shape, restitution, density]] of [[kit.box(20), 0, 1], [kit.circle(10), 0.5, 1], [kit.box(20), 1, 10]].entries()) {
    const y = 100 + index * 100, values = {...still, restitution};
    const other = await kit.thing(scene, 100, y, kit.box(20, 60), {...values, density, dynamic: index === 2, contactTestBitMask: mask(-1)});
    const ball = await kit.thing(scene, 0, y, shape, {...values, velocity: [300, 0]});
    await run(30);
    const begins = events.filter(event => event.kind === 'begin');
    assert.equal(begins.length, index + 1);
    const {point, normal, impulse, nodes} = begins[index], body = await kit.bodyOf(ball);
    const [after] = await kit.point(body, 'velocity');
    assert.ok(after <= 0.1);
    // Two flat sides meet in two points, and SpriteKit reports one of them.
    const corners = index === 1 ? 1 : 2;
    near(impulse * corners, (await kit.float(body, 'mass')) * (300 - after), impulse * corners * 0.06);
    near(point, [90, y + (corners === 2 ? Math.sign(point[1] - y) * 10 : 0)], 3);
    near(normal, nodes[0] === other ? [-1, 0] : [1, 0]);
  }
});

test('passing close by is not a contact', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  await kit.thing(scene, 100, 100, kit.box(20), {dynamic: false, contactTestBitMask: mask(-1)});
  await kit.thing(scene, 0, 122, kit.box(20), {...still, velocity: [300, 0]});
  await run(60);
  assert.deepEqual(events, []);
});

test('a compound body begins and ends contact once', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  const parts = await kit.array([await kit.body('bodyWithRectangleOfSize:center:', 10, 10, -10, 0), await kit.body('bodyWithRectangleOfSize:center:', 10, 10, 10, 0)]);
  const whole = kit.send(kit.cls('SKPhysicsBody'), 'bodyWithBodies:', parts);
  await kit.thing(scene, 0, 100, whole, {...still, collisionBitMask: mask(0), velocity: [300, 0]});
  await kit.thing(scene, 100, 100, kit.box(50), {...still, collisionBitMask: mask(0), contactTestBitMask: mask(-1)});
  await run(60);
  assert.deepEqual(kinds(events), ['begin', 'end']);
});

test('removing a node ends its contacts, and the bodies stay alive for the delegate', async t => {
  const {kit, events, scene, run} = await contactStage(t, -9.8, async ({kind, nodes}, app) => {
    if (kind === 'begin') for (const node of nodes) if (await app.send(node, 'name')) await app.send(node, 'removeFromParent');
  });
  await kit.thing(scene, 100, 0, kit.box(200, 20), {dynamic: false, contactTestBitMask: mask(-1)});
  const falling = await kit.thing(scene, 100, 40, kit.box(20), {restitution: 0});
  await kit.send(falling, 'setName:', await kit.str('coin'));
  await kit.send(falling, 'release');
  await run(40);
  assert.deepEqual(kinds(events), ['begin', 'end']);
  assert.ok(events[1].nodes.includes(0));
  assert.equal(await kit.send(await kit.send(scene, 'children'), 'count'), 1);
});

test('changing masks and scale in the middle of a contact does not report it again', async t => {
  const {kit, events, scene, run} = await contactStage(t, -9.8);
  await kit.thing(scene, 100, 0, kit.box(200, 20), {dynamic: false, contactTestBitMask: mask(-1)});
  const box = await kit.thing(scene, 100, 25, kit.box(20), {restitution: 0});
  await run(30);
  assert.deepEqual(kinds(events), ['begin']);
  await kit.set(await kit.bodyOf(box), {categoryBitMask: mask(2)});
  await run(5);
  await kit.set(box, {scale: 0.999});
  await run(30);
  assert.deepEqual(kinds(events), ['begin']);
});

test('a short contact within one long frame is still told', async t => {
  const {kit, events, scene, run} = await contactStage(t);
  await kit.thing(scene, 100, 100, kit.box(10), {...still, collisionBitMask: mask(0), contactTestBitMask: mask(-1)});
  await kit.thing(scene, 0, 100, kit.box(10), {...still, collisionBitMask: mask(0), velocity: [900, 0]});
  await run(1, 200);
  assert.deepEqual(kinds(events), ['begin', 'end']);
});

test('a delegate that listens to nothing, or a world without one, is fine', async t => {
  const {kit, events, scene, world, run} = await contactStage(t, -9.8);
  await kit.send(world, 'setContactDelegate:', await kit.make('NSObject'));
  await kit.thing(scene, 100, 0, kit.box(200, 20), {dynamic: false, contactTestBitMask: mask(-1)});
  await kit.thing(scene, 100, 40, kit.box(20));
  await run(30);
  await kit.send(world, 'setContactDelegate:', 0);
  await kit.thing(scene, 160, 40, kit.box(20));
  await run(30);
  assert.deepEqual(events, []);
  assert.equal(await kit.send(await kit.send(await kit.bodyOf(await kit.send(await kit.send(scene, 'children'), 'objectAtIndex:', 0)), 'allContactedBodies'), 'count'), 2);
});
