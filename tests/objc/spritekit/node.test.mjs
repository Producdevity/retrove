import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near, F} from './fixture.mjs';

test('a new node has the documented defaults', async t => {
  const k = await spriteKit(t), node = await k.send(k.cls('SKNode'), 'node');
  near(await k.point(node, 'position'), [0, 0]);
  for (const [selector, value] of [['zPosition', 0], ['zRotation', 0], ['xScale', 1], ['yScale', 1], ['alpha', 1], ['speed', 1]])
    assert.equal(await k.float(node, selector), value, selector);
  for (const selector of ['isHidden', 'isPaused', 'isUserInteractionEnabled', 'name', 'parent', 'scene', 'userData', 'hasActions'])
    assert.equal(await k.send(node, selector), 0, selector);
  assert.equal(await k.send(await k.send(node, 'children'), 'count'), 0);
});

test('a node keeps the properties that are set', async t => {
  const k = await spriteKit(t), node = await k.node();
  for (const [name, setter] of [['zPosition', 'setZPosition:'], ['zRotation', 'setZRotation:'], ['xScale', 'setXScale:'], ['yScale', 'setYScale:'], ['alpha', 'setAlpha:'], ['speed', 'setSpeed:']]) {
    await k.send(node, setter, F(0.25));
    assert.equal(await k.float(node, name), 0.25);
  }
  await k.send(node, 'setScale:', F(3));
  assert.equal(await k.float(node, 'xScale'), 3);
  assert.equal(await k.float(node, 'yScale'), 3);
  for (const [name, setter] of [['isHidden', 'setHidden:'], ['isPaused', 'setPaused:'], ['isUserInteractionEnabled', 'setUserInteractionEnabled:']]) {
    await k.send(node, setter, 1);
    assert.equal(await k.send(node, name), 1);
  }
  await k.send(node, 'setName:', await k.str('hero'));
  assert.equal(await k.text(await k.send(node, 'name')), 'hero');
  const data = await k.send(k.cls('NSMutableDictionary'), 'new');
  await k.send(node, 'setUserData:', data);
  assert.equal(await k.send(node, 'userData'), data);
  assert.equal(await k.send(data, 'retainCount'), 2);
  await k.send(node, 'setUserData:', 0);
  assert.equal(await k.send(data, 'retainCount'), 1);
});

test('children are ordered, have one parent and are retained by it', async t => {
  const k = await spriteKit(t), root = await k.node(), first = await k.node(root, 'first'), last = await k.node(root, 'last');
  const middle = await k.node();
  await k.send(root, 'insertChild:atIndex:', middle, 1);
  assert.equal(await k.send(middle, 'retainCount'), 2);
  const children = async () => k.list(await k.send(root, 'children'));
  assert.deepEqual(await children(), [first, middle, last]);
  assert.equal(await k.send(middle, 'parent'), root);
  assert.equal(await k.send(middle, 'inParentHierarchy:', root), 1);
  assert.equal(await k.send(root, 'inParentHierarchy:', middle), 0);
  await k.raises(k.send(await k.node(), 'addChild:', middle), /already has a parent/);
  await k.raises(k.send(middle, 'addChild:', root), /descendant/);
  await k.raises(k.send(root, 'addChild:', 0), /nil/);
  await k.raises(k.send(root, 'insertChild:atIndex:', await k.node(), 9), /beyond/);
  await k.send(middle, 'removeFromParent');
  assert.equal(await k.send(middle, 'parent'), 0);
  await k.send(root, 'removeChildrenInArray:', await k.array([first]));
  assert.deepEqual(await children(), [last]);
  await k.send(root, 'removeAllChildren');
  assert.deepEqual(await children(), []);
  assert.equal(await k.send(last, 'parent'), 0);
});

test('releasing a node releases what it holds', async t => {
  let gone = 0;
  const k = await spriteKit(t, {methods: {Ship: ['SKSpriteNode', {'dealloc': async self => { gone++; void self; }}]}});
  const root = await k.node(), child = await k.make(k.classes.Ship);
  await k.send(root, 'addChild:', child);
  await k.send(child, 'release');
  assert.equal(gone, 0);
  await k.send(root, 'release');
  assert.equal(gone, 1);
});

test('searches find names, wildcards, classes, parents and descendants', async t => {
  const k = await spriteKit(t, {methods: {Enemy: ['SKNode', {}]}});
  const root = await k.node(undefined, 'root'), a = await k.node(root, 'ship1'), b = await k.node(root, 'ship2');
  const deep = await k.node(a, 'gun'), enemy = await k.make(k.classes.Enemy);
  await k.send(b, 'addChild:', enemy);
  const label = {[root]: 'root', [a]: 'ship1', [b]: 'ship2', [deep]: 'gun', [enemy]: 'enemy'};
  const find = async (from, search) => {
    const found = [];
    await k.send(from, 'enumerateChildNodesWithName:usingBlock:', await k.str(search), k.block(node => { found.push(label[node]); }));
    const first = await k.send(from, 'childNodeWithName:', await k.str(search));
    assert.equal(label[first], found[0]);
    return found;
  };
  assert.deepEqual(await find(root, 'ship1'), ['ship1']);
  assert.deepEqual(await find(root, 'gun'), [], 'only children are searched');
  assert.deepEqual(await find(root, 'ship*'), ['ship1', 'ship2']);
  assert.deepEqual(await find(root, 'ship[2-9]'), ['ship2']);
  assert.deepEqual(await find(root, '//gun'), ['gun']);
  assert.deepEqual(await find(deep, '//ship2'), ['ship2'], 'a search from the root ignores where it starts');
  assert.deepEqual(await find(root, 'ship1/gun'), ['gun']);
  assert.deepEqual(await find(root, '*/gun'), ['gun']);
  assert.deepEqual(await find(deep, '..'), ['ship1']);
  assert.deepEqual(await find(deep, '../../ship2'), ['ship2']);
  assert.deepEqual(await find(deep, '/ship2'), ['ship2']);
  assert.deepEqual(await find(root, '//Enemy'), ['enemy']);
  assert.deepEqual(await find(root, './/gun'), ['gun']);
});

test('an enumeration stops when asked and survives removals', async t => {
  const k = await spriteKit(t), root = await k.node();
  for (let i = 0; i < 3; i++) await k.send(await k.node(root, 'coin'), 'release');
  let seen = 0;
  await k.send(root, 'enumerateChildNodesWithName:usingBlock:', await k.str('coin'), k.block(async (node, stop) => {
    seen++;
    await k.send(node, 'removeFromParent');
    if (seen === 2) k.cpu.write(stop, Uint8Array.of(1));
  }));
  assert.equal(seen, 2);
  assert.equal(await k.send(await k.send(root, 'children'), 'count'), 1);
});

test('frames follow position, scale, rotation and anchor', async t => {
  const k = await spriteKit(t), root = await k.node(undefined, undefined, 100, 0), sprite = await k.sprite(root, 10, 20, 40, 20);
  near(await k.rect(sprite, 'frame'), [-10, 10, 40, 20]);
  await k.send(sprite, 'setAnchorPoint:', F(0), F(0));
  near(await k.rect(sprite, 'frame'), [10, 20, 40, 20]);
  await k.send(sprite, 'setZRotation:', F(Math.PI / 2));
  near(await k.rect(sprite, 'frame'), [-10, 20, 20, 40]);
  await k.send(sprite, 'setScale:', F(2));
  near(await k.rect(sprite, 'frame'), [-30, 20, 40, 80]);
  near(await k.rect(root, 'frame'), [100, 0, 0, 0]);
  near(await k.rect(root, 'calculateAccumulatedFrame'), [70, 20, 40, 80]);
  assert.equal(await k.send(root, 'containsPoint:', F(75), F(25)), 1);
  assert.equal(await k.send(root, 'containsPoint:', F(65), F(25)), 0);
});

test('points convert between nodes', async t => {
  const k = await spriteKit(t), root = await k.node(), a = await k.node(root, 'a', 10, 10), b = await k.node(a, 'b', 5, 0);
  await k.send(a, 'setZRotation:', F(Math.PI / 2));
  await k.send(b, 'setScale:', F(2));
  near(await k.point(b, 'convertPoint:toNode:', F(1), F(0), root), [10, 17]);
  near(await k.point(b, 'convertPoint:fromNode:', F(10), F(17), root), [1, 0]);
  near(await k.point(root, 'convertPoint:fromNode:', F(1), F(0), b), [10, 17]);
});

test('hit tests find the front visible node', async t => {
  const k = await spriteKit(t), root = await k.node(), back = await k.sprite(root, 0, 0, 100, 100), front = await k.sprite(root, 0, 0, 50, 50);
  const hit = (px, py) => k.send(root, 'nodeAtPoint:', F(px), F(py));
  assert.equal(await hit(0, 0), front, 'later siblings are in front');
  assert.equal(await hit(40, 40), back);
  assert.equal(await hit(400, 40), root, 'the receiver when nothing is there');
  await k.send(back, 'setZPosition:', F(1));
  assert.equal(await hit(0, 0), back);
  assert.deepEqual(await k.list(await k.send(root, 'nodesAtPoint:', F(0), F(0))), [back, front]);
  await k.send(back, 'setHidden:', 1);
  assert.equal(await hit(0, 0), front);
  assert.equal(await k.send(back, 'intersectsNode:', front), 1);
  await k.send(front, 'setPosition:', F(200), F(0));
  assert.equal(await k.send(back, 'intersectsNode:', front), 0);
});
