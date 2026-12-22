import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near, F, D} from './fixture.mjs';

/** A sprite in a presented scene whose first frame has run. */
async function stage(t, options) {
  const k = await spriteKit(t, options), scene = await k.scene(), view = await k.present(scene);
  const sprite = await k.sprite(scene, 0, 0, 10, 10);
  /** Runs an action from its first frame. */
  const run = async (action, node = sprite) => { await k.send(node, 'runAction:', action); await k.frame(view, 0); };
  return {k, scene, view, sprite, run, frame: ms => k.frame(view, ms), hasActions: () => k.send(sprite, 'hasActions')};
}

test('moves run over their duration and end exactly on target', async t => {
  const {k, sprite, run, frame, hasActions} = await stage(t);
  await run(await k.action('moveTo:duration:', F(100), F(50), ...D(1)));
  near(await k.point(sprite, 'position'), [0, 0]);
  await frame(250);
  near(await k.point(sprite, 'position'), [25, 12.5]);
  await frame(900);
  near(await k.point(sprite, 'position'), [100, 50]);
  assert.equal(await hasActions(), 0);
  await run(await k.action('moveByX:y:duration:', F(-10), F(10), ...D(1)));
  await run(await k.action('moveBy:duration:', F(-10), F(10), ...D(1)));
  await frame(1000);
  near(await k.point(sprite, 'position'), [80, 70], 1e-2);
  await run(await k.action('moveToX:duration:', F(0), ...D(0)));
  await run(await k.action('moveToY:duration:', F(1), ...D(0)));
  near(await k.point(sprite, 'position'), [0, 1]);
});

test('relative moves on one node add up', async t => {
  const {k, sprite, run, frame} = await stage(t);
  await k.send(sprite, 'runAction:', await k.action('moveByX:y:duration:', F(100), F(0), ...D(1)));
  await run(await k.action('moveByX:y:duration:', F(-40), F(0), ...D(1)));
  await frame(500);
  near(await k.point(sprite, 'position'), [30, 0]);
});

test('rotation, scale, size, fade and speed actions reach their values', async t => {
  const {k, sprite, run, frame} = await stage(t);
  const half = async (action, property, from, middle, end, setter) => {
    await k.send(sprite, setter, F(from));
    await run(action);
    await frame(500);
    near(await k.float(sprite, property), middle);
    await frame(501);
    near(await k.float(sprite, property), end);
  };
  await half(await k.action('rotateByAngle:duration:', F(2), ...D(1)), 'zRotation', 1, 2, 3, 'setZRotation:');
  await half(await k.action('rotateToAngle:duration:', F(6), ...D(1)), 'zRotation', 0, 3, 6, 'setZRotation:');
  await half(await k.action('rotateToAngle:duration:shortestUnitArc:', F(6), ...D(1), 1), 'zRotation', 0, (6 - 2 * Math.PI) / 2, 6 - 2 * Math.PI, 'setZRotation:');
  await half(await k.action('scaleTo:duration:', F(3), ...D(1)), 'xScale', 1, 2, 3, 'setScale:');
  await half(await k.action('scaleXTo:duration:', F(3), ...D(1)), 'xScale', 1, 2, 3, 'setScale:');
  await half(await k.action('scaleYTo:duration:', F(3), ...D(1)), 'yScale', 1, 2, 3, 'setScale:');
  await half(await k.action('scaleXTo:y:duration:', F(3), F(5), ...D(1)), 'yScale', 1, 3, 5, 'setScale:');
  await half(await k.action('scaleBy:duration:', F(3), ...D(1)), 'yScale', 2, 4, 6, 'setScale:');
  await half(await k.action('scaleXBy:y:duration:', F(3), F(2), ...D(1)), 'yScale', 2, 3, 4, 'setScale:');
  await half(await k.action('fadeOutWithDuration:', ...D(1)), 'alpha', 1, 0.5, 0, 'setAlpha:');
  await half(await k.action('fadeInWithDuration:', ...D(1)), 'alpha', 0, 0.5, 1, 'setAlpha:');
  await half(await k.action('fadeAlphaTo:duration:', F(0.5), ...D(1)), 'alpha', 1, 0.75, 0.5, 'setAlpha:');
  await half(await k.action('fadeAlphaBy:duration:', F(-0.5), ...D(1)), 'alpha', 1, 0.75, 0.5, 'setAlpha:');
  await run(await k.action('speedTo:duration:', F(2), ...D(0)));
  assert.equal(await k.float(sprite, 'speed'), 2);
  await run(await k.action('speedBy:duration:', F(-1), ...D(0)));
  assert.equal(await k.float(sprite, 'speed'), 1);
  const size = async (selector, ...args) => { await run(await k.action(selector, ...args.map(F), ...D(0))); return k.point(sprite, 'size'); };
  near(await size('resizeByWidth:height:duration:', 10, 20), [20, 30]);
  near(await size('resizeToWidth:height:duration:', 5, 6), [5, 6]);
  near(await size('resizeToWidth:duration:', 7), [7, 6]);
  near(await size('resizeToHeight:duration:', 8), [7, 8]);
});

test('timing modes bend the way to the same end', async t => {
  const {k, sprite, run, frame} = await stage(t);
  const quarter = async mode => {
    await k.send(sprite, 'setPosition:', 0, 0);
    const move = await k.action('moveToX:duration:', F(100), ...D(1));
    await k.send(move, 'setTimingMode:', mode);
    assert.equal(await k.send(move, 'timingMode'), mode);
    await run(move);
    await frame(250);
    const [at] = await k.point(sprite, 'position');
    await frame(751);
    near((await k.point(sprite, 'position'))[0], 100);
    return at;
  };
  near(await quarter(0), 25);
  assert.ok(await quarter(1) < 15);
  assert.ok(await quarter(2) > 35);
  assert.ok(await quarter(3) < 20);
});

test('colorize blends colour and factor', async t => {
  const {k, sprite, run, frame} = await stage(t);
  await run(await k.action('colorizeWithColor:colorBlendFactor:duration:', await k.color(0, 0, 1, 1), F(1), ...D(1)));
  await frame(500);
  near(await k.float(sprite, 'colorBlendFactor'), 0.5);
  const parts = k.heap.zero(16);
  await k.send(await k.send(sprite, 'color'), 'getRed:green:blue:alpha:', parts, parts + 4, parts + 8, parts + 12);
  near([...new Float32Array(k.cpu.read(parts, 16).slice().buffer)], [0.5, 0, 0.5, 1]);
  await frame(501);
  await run(await k.action('colorizeWithColorBlendFactor:duration:', F(0.25), ...D(0)));
  near(await k.float(sprite, 'colorBlendFactor'), 0.25);
});

test('sequences carry leftover time and groups run together', async t => {
  const {k, sprite, run, frame, hasActions} = await stage(t);
  const right = await k.action('moveByX:y:duration:', F(100), F(0), ...D(1)), up = await k.action('moveByX:y:duration:', F(0), F(100), ...D(2));
  const sequence = await k.actions('sequence:', right, up);
  assert.equal(await k.double(sequence, 'duration'), 3);
  await run(sequence);
  await frame(1500);
  near(await k.point(sprite, 'position'), [100, 25]);
  await frame(1500);
  near(await k.point(sprite, 'position'), [100, 100]);
  assert.equal(await hasActions(), 0);
  const group = await k.actions('group:', right, up);
  assert.equal(await k.double(group, 'duration'), 2);
  await run(group);
  await frame(1000);
  near(await k.point(sprite, 'position'), [200, 150]);
  await frame(1000);
  near(await k.point(sprite, 'position'), [200, 200]);
});

test('repeats run their action again and again', async t => {
  const {k, sprite, run, frame, hasActions} = await stage(t), counted = [];
  const step = await k.action('moveByX:y:duration:', F(10), F(0), ...D(0.1));
  const three = await k.action('repeatAction:count:', step, 3);
  near(await k.double(three, 'duration'), 0.3);
  await run(three);
  await frame(250);
  near(await k.point(sprite, 'position'), [25, 0], 1e-2);
  await frame(1000);
  near(await k.point(sprite, 'position'), [30, 0], 1e-2);
  assert.equal(await hasActions(), 0);
  await run(await k.action('repeatActionForever:', step));
  await frame(10_000);
  near(await k.point(sprite, 'position'), [1030, 0], 0.1);
  await k.send(sprite, 'removeAllActions');
  await run(await k.action('repeatActionForever:', await k.action('runBlock:', k.block(() => { counted.push(1); }))));
  assert.equal(counted.length, 1, 'an action without a duration repeats once a frame');
  await frame(16);
  assert.equal(counted.length, 2);
});

test('blocks run in order with waits and completions', async t => {
  const {k, sprite, frame} = await stage(t), log = [];
  const say = text => k.action('runBlock:', k.block(() => { log.push(text); }));
  const sequence = await k.actions('sequence:', await say('a'), await k.action('waitForDuration:', ...D(1)), await say('b'));
  await k.send(sprite, 'runAction:completion:', sequence, k.block(() => { log.push('done'); }));
  await frame(0);
  assert.deepEqual(log, ['a']);
  await frame(500);
  assert.deepEqual(log, ['a']);
  await frame(500);
  assert.deepEqual(log, ['a', 'b', 'done']);
  await k.send(sprite, 'runAction:completion:', await k.action('waitForDuration:', ...D(1)), k.block(() => { log.push('never'); }));
  await frame(0);
  await k.send(sprite, 'removeAllActions');
  await frame(2000);
  assert.deepEqual(log, ['a', 'b', 'done'], 'a removed action does not complete');
});

test('a random wait stays within its range', async t => {
  const {k, sprite, frame, hasActions} = await stage(t);
  for (let i = 0; i < 5; i++) {
    await k.send(sprite, 'runAction:', await k.action('waitForDuration:withRange:', ...D(1), ...D(0.5)));
    await frame(0);
    await frame(740);
    assert.equal(await hasActions(), 1);
    await frame(520);
    assert.equal(await hasActions(), 0);
  }
});

test('a custom action gets the node and the elapsed time', async t => {
  const {k, sprite, run, frame} = await stage(t), seen = [];
  await run(await k.action('customActionWithDuration:actionBlock:', ...D(1), k.block((node, elapsed) => { seen.push([node, new Float32Array(Uint32Array.of(elapsed).buffer)[0]]); })));
  await frame(500);
  await frame(700);
  await frame(100);
  assert.deepEqual(seen, [[sprite, 0], [sprite, 0.5], [sprite, 1]]);
});

test('a selector is performed on its target', async t => {
  let target = 0;
  const {k, run} = await stage(t, {methods: {Target: ['NSObject', {'fire': self => { target = self; }}]}});
  const object = await k.make(k.classes.Target);
  await run(await k.action('performSelector:onTarget:', k.sel('fire'), object));
  assert.equal(target, object);
});

test('a block can run on a queue', async t => {
  const {k, run} = await stage(t), block = k.block(() => {});
  await run(await k.action('runBlock:queue:', block, 0x77));
  assert.deepEqual(k.queued, [{queue: 0x77, block}]);
});

test('nodes remove themselves and run actions on children', async t => {
  const {k, sprite, scene, run, frame} = await stage(t), child = await k.node(sprite, 'gun');
  await run(await k.action('runAction:onChildWithName:', await k.action('moveToX:duration:', F(10), ...D(1)), await k.str('gun')));
  await frame(0);
  await frame(500);
  near(await k.point(child, 'position'), [5, 0]);
  await run(await k.actions('sequence:', await k.action('waitForDuration:', ...D(1)), await k.action('removeFromParent')));
  await frame(1000);
  assert.equal(await k.send(sprite, 'parent'), 0);
  assert.equal(await k.send(await k.send(scene, 'children'), 'count'), 0);
});

test('an overridden removeFromParent is used by the action', async t => {
  let removed = 0;
  const {k, scene, frame} = await stage(t, {methods: {Mine: ['SKNode', {'removeFromParent': () => { removed++; }}]}});
  const mine = await k.make(k.classes.Mine);
  await k.send(scene, 'addChild:', mine);
  await k.send(mine, 'runAction:', await k.action('removeFromParent'));
  await frame(0);
  assert.equal(removed, 1);
});

test('keys replace, find and remove actions', async t => {
  const {k, sprite, frame, hasActions} = await stage(t), key = await k.str('walk');
  await k.send(sprite, 'runAction:withKey:', await k.action('moveByX:y:duration:', F(100), F(0), ...D(1)), key);
  await frame(0);
  await frame(500);
  await k.send(sprite, 'runAction:withKey:', await k.action('moveByX:y:duration:', F(0), F(100), ...D(1)), key);
  await frame(0);
  await frame(500);
  near(await k.point(sprite, 'position'), [50, 50]);
  const running = await k.send(sprite, 'actionForKey:', key);
  assert.ok(running);
  await k.send(running, 'setSpeed:', F(0.5));
  await frame(500);
  near(await k.point(sprite, 'position'), [50, 75]);
  assert.equal(await k.send(sprite, 'actionForKey:', await k.str('other')), 0);
  await k.send(sprite, 'removeActionForKey:', key);
  assert.equal(await hasActions(), 0);
  assert.equal(await k.send(sprite, 'actionForKey:', key), 0);
});

test('speed and paused act on whole subtrees', async t => {
  const {k, scene, sprite, run, frame} = await stage(t), child = await k.node(sprite);
  await k.send(scene, 'setSpeed:', F(2));
  await k.send(sprite, 'setSpeed:', F(0.25));
  const move = await k.action('moveByX:y:duration:', F(100), F(0), ...D(1));
  await k.send(move, 'setSpeed:', F(0.5));
  await run(move, child);
  await frame(1000);
  near(await k.point(child, 'position'), [25, 0]);
  await k.send(sprite, 'setPaused:', 1);
  await frame(1000);
  near(await k.point(child, 'position'), [25, 0]);
  await k.send(sprite, 'setPaused:', 0);
  await frame(1000);
  near(await k.point(child, 'position'), [50, 0]);
});

test('an action object can run on many nodes and be changed in between', async t => {
  const {k, scene, sprite, run, frame} = await stage(t), other = await k.node(scene);
  const move = await k.action('moveByX:y:duration:', F(100), F(0), ...D(1));
  await run(move);
  await frame(500);
  await k.send(move, 'setDuration:', ...D(2));
  assert.equal(await k.double(move, 'duration'), 2);
  await run(move, other);
  await frame(500);
  near(await k.point(sprite, 'position'), [100, 0]);
  near(await k.point(other, 'position'), [25, 0]);
});

test('paths are followed at a constant speed', async t => {
  const {k, sprite, run, frame} = await stage(t);
  const path = await k.cg('_CGPathCreateMutable');
  await k.cg('_CGPathMoveToPoint', path, 0, F(0), F(0));
  await k.cg('_CGPathAddLineToPoint', path, 0, F(0), F(100));
  await k.cg('_CGPathAddLineToPoint', path, 0, F(300), F(100));
  await k.send(sprite, 'setPosition:', F(10), F(10));
  await run(await k.action('followPath:duration:', path, ...D(4)));
  await frame(500);
  near(await k.point(sprite, 'position'), [10, 60]);
  near(await k.float(sprite, 'zRotation'), Math.PI / 2);
  await frame(1500);
  near(await k.point(sprite, 'position'), [110, 110]);
  near(await k.float(sprite, 'zRotation'), 0);
  await frame(2001);
  near(await k.point(sprite, 'position'), [310, 110]);
  await k.send(sprite, 'setZRotation:', F(1));
  const absolute = await k.action('followPath:asOffset:orientToPath:duration:', path, 0, 0, ...D(4));
  await run(await k.send(absolute, 'reversedAction'));
  await frame(1000);
  near(await k.point(sprite, 'position'), [200, 100]);
  near(await k.float(sprite, 'zRotation'), 1);
});

test('reversed actions undo what can be undone', async t => {
  const {k, sprite, run, frame} = await stage(t);
  const both = async (action, read) => {
    const before = await read();
    await run(action);
    await frame(5000);
    const between = await read();
    assert.notDeepEqual(between, before);
    await run(await k.send(action, 'reversedAction'));
    await frame(5000);
    near(await read(), before);
  };
  const position = () => k.point(sprite, 'position');
  const move = await k.action('moveByX:y:duration:', F(10), F(20), ...D(1));
  await both(move, position);
  await both(await k.actions('sequence:', move, await k.action('waitForDuration:', ...D(1)), move), position);
  await both(await k.actions('group:', move, await k.action('rotateByAngle:duration:', F(1), ...D(1))), async () => [...await position(), await k.float(sprite, 'zRotation')]);
  await both(await k.action('repeatAction:count:', move, 2), position);
  await both(await k.action('scaleBy:duration:', F(2), ...D(1)), () => k.float(sprite, 'xScale'));
  await both(await k.action('fadeOutWithDuration:', ...D(1)), () => k.float(sprite, 'alpha'));
  await both(await k.action('resizeByWidth:height:duration:', F(1), F(2), ...D(1)), () => k.point(sprite, 'size'));
  const to = await k.action('moveTo:duration:', F(500), F(500), ...D(1)), before = await position();
  await run(await k.send(to, 'reversedAction'));
  await frame(5000);
  near(await position(), before);
});

test('actions change nothing outside a presented scene', async t => {
  const {k, frame} = await stage(t), loose = await k.node();
  await k.send(loose, 'runAction:', await k.action('moveToX:duration:', F(10), ...D(0)));
  await frame(100);
  near(await k.point(loose, 'position'), [0, 0]);
  assert.equal(await k.send(loose, 'hasActions'), 1);
});

test('the objects an action uses live as long as it runs', async t => {
  let gone = 0;
  const {k, sprite, frame} = await stage(t, {methods: {Target: ['NSObject', {'fire': () => {}, 'dealloc': () => { gone++; }}]}});
  const target = await k.make(k.classes.Target);
  const action = await k.send(k.cls('SKAction'), 'performSelector:onTarget:', k.sel('fire'), target);
  await k.send(sprite, 'runAction:', action);
  await k.send(target, 'release');
  assert.equal(gone, 0);
  await frame(0);
  assert.equal(await k.send(sprite, 'hasActions'), 0);
});
