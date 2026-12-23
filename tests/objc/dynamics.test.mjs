import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleFromBigInt, floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {coreGraphics} from '../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {serviceApp, Guest} from './service-app.mjs';
import {withFramework} from './framework.mjs';

const bits = values => values.map(floatBits);
/** An app with a 320 by 480 reference view, an animator, and frames the test runs by hand. */
async function stage(t, selectors = []) {
  const x = await withFramework(await serviceApp(t, selectors), 'UIKit Dynamics');
  x.objc.attachCoreGraphics(coreGraphics(x.cpu, x.heap, x.objc));
  const reference = await x.make('UIView', 'initWithFrame:', ...bits([0, 0, 320, 480]));
  const animator = await x.make('UIDynamicAnimator', 'initWithReferenceView:', reference);
  await x.send(animator, 'setDelegate:', x.state.observer);
  const view = async (...frame) => {
    const made = await x.make('UIView', 'initWithFrame:', ...bits(frame));
    await x.send(reference, 'addSubview:', made);
    return made;
  };
  const floats = async (self, selector, count, ...args) => {
    const out = x.heap.zero(count * 4);
    await x.f('_objc_msgSend_stret', out, self, x.sel(selector), ...args);
    return Array.from({length: count}, (_, index) => floatFromBits(x.read(out + index * 4)));
  };
  const items = (...views) => x.array(views);
  const add = behavior => x.send(animator, 'addBehavior:', behavior);
  /** Waits until the animation has run for `seconds` or has come to rest. */
  const run = async seconds => {
    const until = await elapsed() + seconds;
    for (let turn = 0; turn < 400 && await elapsed() < until && await x.send(animator, 'isRunning'); turn++) await x.turn();
  };
  const elapsed = async () => doubleFromBigInt(await x.send(animator, 'elapsedTime'));
  const center = self => floats(self, 'center', 2);
  return {...x, reference, animator, view, floats, items, add, run, center};
}
const near = (value, expected, within) => assert.ok(Math.abs(value - expected) <= within, `${value} is not within ${within} of ${expected}`);

test('an item falls, lands on the bottom of the reference view and comes to rest', async t => {
  const names = ['collisionBehavior:beganContactForItem:withBoundaryIdentifier:atPoint:', 'dynamicAnimatorWillResume:', 'dynamicAnimatorDidPause:'];
  const x = await stage(t, names), box = await x.view(100, 300, 50, 50);
  const gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
  const collision = await x.make('UICollisionBehavior', 'initWithItems:', await x.items(box));
  await x.send(collision, 'setTranslatesReferenceBoundsIntoBoundary:', 1);
  await x.send(collision, 'setCollisionDelegate:', x.state.observer);
  assert.deepEqual([...(await x.floats(gravity, 'gravityDirection', 2))], [0, 1]);
  near(floatFromBits(await x.send(gravity, 'angle')), Math.PI / 2, 1e-5);
  await x.add(gravity);
  await x.add(collision);
  assert.equal(await x.send(gravity, 'dynamicAnimator'), x.animator);
  assert.equal(await x.send(x.animator, 'isRunning'), 1);
  await x.run(20);
  const [cx, cy] = await x.center(box);
  near(cx, 125, 2);
  near(cy, 455, 1.5);
  assert.equal(await x.send(x.animator, 'isRunning'), 0);
  const told = x.calls.filter(([pc]) => pc >= x.selectorFor(0) && pc <= x.selectorFor(2));
  assert.deepEqual([...new Set(told.map(([pc]) => names[(pc - x.selectorFor(0)) / 16]))], [names[1], names[0], names[2]]);
  const [, contact] = told.find(([pc]) => pc === x.selectorFor(0));
  assert.deepEqual(contact.slice(2, 5), [collision, box, 0]);
  near(floatFromBits(contact[6]), 480, 2);
}, 60_000);

test('gravity accelerates by a thousand points a second squared', async t => {
  const x = await stage(t), box = await x.view(0, 0, 50, 50);
  const gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
  const material = await x.make('UIDynamicItemBehavior', 'initWithItems:', await x.items(box));
  await x.add(material);
  await x.add(gravity);
  await x.run(0.3);
  const time = doubleFromBigInt(await x.send(x.animator, 'elapsedTime'));
  const [, speed] = await x.floats(material, 'linearVelocityForItem:', 2, box);
  near(speed, 1000 * time, 1);
  near((await x.center(box))[1], 25 + 500 * time * time, 10);
});

test('a push gives a view of 100 by 100 points a speed of 100 points a second', async t => {
  const x = await stage(t), box = await x.view(0, 0, 100, 100);
  const material = await x.make('UIDynamicItemBehavior', 'initWithItems:', await x.items(box));
  const push = await x.make('UIPushBehavior', 'initWithItems:mode:', await x.items(box), 1);
  await x.send(push, 'setAngle:magnitude:', ...bits([0, 1]));
  assert.deepEqual(await x.floats(push, 'pushDirection', 2), [1, 0]);
  await x.add(material);
  await x.add(push);
  await x.run(0.1);
  near((await x.floats(material, 'linearVelocityForItem:', 2, box))[0], 100, 0.5);
  assert.equal(await x.send(push, 'active'), 0);
  const heavy = await x.view(200, 200, 100, 200), slow = await x.make('UIDynamicItemBehavior', 'initWithItems:', await x.items(heavy));
  const second = await x.make('UIPushBehavior', 'initWithItems:mode:', await x.items(heavy), 1);
  await x.send(second, 'setPushDirection:', ...bits([0, 1]));
  await x.add(slow);
  await x.add(second);
  await x.run(0.1);
  near((await x.floats(slow, 'linearVelocityForItem:', 2, heavy))[1], 50, 0.5);
});

test('a snap brings an item to its point and turns it upright', async t => {
  const x = await stage(t), box = await x.view(10, 10, 40, 40);
  await x.send(box, 'setTransform:', ...bits([0, 1, -1, 0, 0, 0]));
  await x.add(await x.make('UISnapBehavior', 'initWithItem:snapToPoint:', box, ...bits([200, 300])));
  await x.run(10);
  assert.deepEqual(await x.center(box), [200, 300]);
  const [a, b] = await x.floats(box, 'transform', 6);
  near(a, 1, 1e-3);
  near(b, 0, 1e-3);
  assert.equal(await x.send(x.animator, 'isRunning'), 0);
}, 60_000);

test('an attachment keeps its length to the anchor, also when that moves', async t => {
  const x = await stage(t), box = await x.view(140, 80, 40, 40);
  const attachment = await x.make('UIAttachmentBehavior', 'initWithItem:attachedToAnchor:', box, ...bits([160, 50]));
  near(floatFromBits(await x.send(attachment, 'length')), 50, 0.01);
  assert.equal(await x.send(attachment, 'attachedBehaviorType'), 1);
  await x.add(attachment);
  await x.add(await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box)));
  await x.run(0.3);
  near((await x.center(box))[1], 100, 2);
  await x.send(attachment, 'setAnchorPoint:', ...bits([200, 50]));
  await x.run(0.5);
  const [cx, cy] = await x.center(box);
  near(Math.hypot(cx - 200, cy - 50), 50, 3);
}, 60_000);

test('items collide with each other and with named boundaries, as the mode says', async t => {
  const names = ['collisionBehavior:beganContactForItem:withItem:atPoint:', 'collisionBehavior:beganContactForItem:withBoundaryIdentifier:atPoint:', 'collisionBehavior:endedContactForItem:withItem:'];
  const x = await stage(t, names), low = await x.view(100, 300, 50, 50), high = await x.view(100, 200, 50, 50);
  const both = await x.items(low, high), floor = await x.str('floor');
  const collision = await x.make('UICollisionBehavior', 'initWithItems:', both);
  await x.send(collision, 'addBoundaryWithIdentifier:fromPoint:toPoint:', floor, ...bits([0, 400, 320, 400]));
  assert.equal(await x.send(await x.send(collision, 'boundaryIdentifiers'), 'count'), 1);
  assert.notEqual(await x.send(collision, 'boundaryWithIdentifier:', await x.str('floor')), 0);
  await x.send(collision, 'setCollisionDelegate:', x.state.observer);
  await x.add(collision);
  await x.add(await x.make('UIGravityBehavior', 'initWithItems:', both));
  await x.run(20);
  near((await x.center(low))[1], 375, 2);
  near((await x.center(high))[1], 325, 3);
  const met = index => x.calls.filter(([pc]) => pc === x.selectorFor(index)).map(([, args]) => args);
  assert.deepEqual(met(0)[0].slice(3, 5).toSorted(), [low, high].toSorted());
  assert.equal(await x.text(met(1)[0][4]), 'floor');
  await x.send(collision, 'removeAllBoundaries');
  await x.run(0.4);
  assert.ok((await x.center(low))[1] > 380);
}, 60_000);

test('a group hands its children to the animator, tells them, and runs actions', async t => {
  const x = await stage(t), box = await x.view(0, 0, 50, 50);
  const group = await x.make('UIDynamicBehavior'), gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
  await x.send(group, 'addChildBehavior:', gravity);
  const {pointer} = x.block();
  await x.send(gravity, 'setAction:', pointer);
  await x.add(group);
  assert.equal(await x.send(gravity, 'dynamicAnimator'), x.animator);
  await x.run(0.1);
  assert.ok(x.calls.filter(([pc]) => pc === Guest.Block).length > 1);
  const inside = await x.send(x.animator, 'itemsInRect:', ...bits([0, 0, 320, 480]));
  assert.deepEqual(await x.list(inside), [box]);
  await assert.rejects(x.add(gravity), /already belongs/);
  await x.send(x.animator, 'removeAllBehaviors');
  assert.equal(await x.send(gravity, 'dynamicAnimator'), 0);
  const [, stopped] = await x.center(box);
  await x.turn();
  assert.equal((await x.center(box))[1], stopped);
});

/** An item that falls fast, with the gravity that makes it. */
async function falling(x) {
  const box = await x.view(0, 0, 50, 50), gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
  await x.add(gravity);
  await x.run(0.3);
  assert.ok((await x.center(box))[1] > 40);
  return {box, gravity};
}

test('an item that every behavior let go of starts anew from where the app puts it', async t => {
  const x = await stage(t);
  const {box, gravity} = await falling(x);
  await x.send(x.animator, 'removeAllBehaviors');
  await x.send(box, 'setCenter:', ...bits([200, 100]));
  const material = await x.make('UIDynamicItemBehavior', 'initWithItems:', await x.items(box));
  await x.add(gravity);
  await x.add(material);
  assert.deepEqual(await x.floats(material, 'linearVelocityForItem:', 2, box), [0, 0]);
  await x.run(0.05);
  near((await x.center(box))[0], 200, 0.1);
  near((await x.center(box))[1], 100, 15);
  await x.send(x.animator, 'removeBehavior:', material);
  await x.send(gravity, 'removeItem:', box);
  await x.send(box, 'setCenter:', ...bits([50, 60]));
  await x.send(gravity, 'addItem:', box);
  await x.run(0.05);
  near((await x.center(box))[0], 50, 0.1);
  near((await x.center(box))[1], 60, 15);
});

test('an item keeps its motion while one behavior still has it', async t => {
  const x = await stage(t), box = await x.view(0, 0, 50, 50);
  const material = await x.make('UIDynamicItemBehavior', 'initWithItems:', await x.items(box));
  await x.add(material);
  const gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
  await x.add(gravity);
  await x.run(0.3);
  await x.send(x.animator, 'removeBehavior:', gravity);
  assert.ok((await x.floats(material, 'linearVelocityForItem:', 2, box))[1] > 100);
});

test('an action may release every behavior, item and the animator itself', async t => {
  const x = await stage(t), {pointer} = x.block(), ran = [];
  const boxes = [await x.view(0, 0, 50, 50), await x.view(100, 0, 50, 50)];
  for (const box of boxes) {
    const gravity = await x.make('UIGravityBehavior', 'initWithItems:', await x.items(box));
    await x.send(gravity, 'setAction:', pointer);
    await x.add(gravity);
    await x.send(gravity, 'release');
    await x.send(box, 'removeFromSuperview');
    await x.send(box, 'release');
  }
  await x.turn(); // what the test made is autoreleased by now
  x.hooks.set(Guest.Block, async () => {
    ran.push(await x.send(await x.send(x.animator, 'behaviors'), 'count'));
    if (ran.length > 1) return;
    await x.send(x.animator, 'removeAllBehaviors');
    await x.send(x.animator, 'release');
  });
  for (let turn = 0; turn < 20 && !ran.length; turn++) await x.turn();
  await x.turn();
  assert.deepEqual(ran, [2]);
});

test('a delegate that lets go of an item hears no more of it, and one that adds a behavior restarts', async t => {
  const names = ['collisionBehavior:beganContactForItem:withBoundaryIdentifier:atPoint:', 'dynamicAnimatorDidPause:'];
  const x = await stage(t, names), left = await x.view(0, 400, 50, 50), right = await x.view(200, 400, 50, 50);
  const both = await x.items(left, right);
  const collision = await x.make('UICollisionBehavior', 'initWithItems:', both);
  await x.send(collision, 'setTranslatesReferenceBoundsIntoBoundary:', 1);
  await x.send(collision, 'setCollisionDelegate:', x.state.observer);
  await x.add(collision);
  await x.add(await x.make('UIGravityBehavior', 'initWithItems:', both));
  const met = [];
  x.hooks.set(x.selectorFor(0), async args => {
    met.push(args[3]);
    await x.send(x.animator, 'removeAllBehaviors');
  });
  const late = await x.view(100, 0, 50, 50);
  let paused = 0;
  x.hooks.set(x.selectorFor(1), async () => {
    if (!paused++) await x.add(await x.make('UIGravityBehavior', 'initWithItems:', await x.items(late)));
  });
  for (let turn = 0; turn < 60 && !paused; turn++) await x.turn();
  assert.equal(met.length, 1);
  await x.run(0.2);
  assert.ok((await x.center(late))[1] > 30);
}, 60_000);
