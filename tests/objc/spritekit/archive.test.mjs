import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F, D} from './fixture.mjs';

const files = () => new Map([['Payload/Test.app/ship.png', cgbiPng(4, 6, new Array(96).fill(255))]]);
async function archives(t, options = {}) {
  const k = await spriteKit(t, {files: files(), ...options});
  const again = async object => k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', object));
  const ship = async () => k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('ship'));
  return {k, again, ship};
}
const ways = {archived: ({again}) => again, copied: ({k}) => object => k.send(object, 'copy')};

for (const [way, make] of Object.entries(ways)) {
  test(`a tree of nodes can be ${way}`, async t => {
    const setup = await archives(t, {draw: true}), {k, ship} = setup, again = make(setup);
    const root = await k.node(undefined, 'root', 3, 4), texture = await ship();
    for (const [setter, value] of [['setZPosition:', 5], ['setZRotation:', 0.5], ['setXScale:', 2], ['setAlpha:', 0.25], ['setSpeed:', 3]]) await k.send(root, setter, F(value));
    await k.send(root, 'setPaused:', 1);
    const data = await k.send(k.cls('NSMutableDictionary'), 'new');
    await k.send(data, 'setObject:forKey:', await k.str('value'), await k.str('key'));
    await k.send(root, 'setUserData:', data);
    const sprite = await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', texture);
    await k.send(sprite, 'setColorBlendFactor:', F(0.5));
    await k.send(sprite, 'setAnchorPoint:', F(0), F(1));
    await k.send(root, 'addChild:', sprite);
    const label = await k.send(k.cls('SKLabelNode'), 'labelNodeWithFontNamed:', await k.str('Helvetica'));
    await k.send(label, 'setText:', await k.str('hello'));
    await k.send(sprite, 'addChild:', label);
    const crop = await k.make('SKCropNode');
    await k.send(crop, 'setMaskNode:', await k.sprite(undefined, 0, 0, 7, 7));
    await k.send(root, 'addChild:', crop);
    const shape = await k.make('SKShapeNode'), path = k.cg('_CGPathCreateMutable');
    k.cg('_CGPathAddRect', path, 0, F(0), F(0), F(20), F(10));
    await k.send(shape, 'setPath:', path);
    await k.send(root, 'addChild:', shape);

    const other = await again(root);
    assert.notEqual(other, root);
    assert.equal(await k.text(await k.send(other, 'name')), 'root');
    near(await k.point(other, 'position'), [3, 4]);
    near([await k.float(other, 'zPosition'), await k.float(other, 'zRotation'), await k.float(other, 'xScale'), await k.float(other, 'alpha'), await k.float(other, 'speed')], [5, 0.5, 2, 0.25, 3]);
    assert.equal(await k.send(other, 'isPaused'), 1);
    assert.equal(await k.text(await k.send(await k.send(other, 'userData'), 'objectForKey:', await k.str('key'))), 'value');
    const [sprite2, crop2, shape2] = await k.list(await k.send(other, 'children'));
    assert.notEqual(sprite2, sprite);
    assert.equal(await k.send(sprite2, 'parent'), other);
    near(await k.point(sprite2, 'size'), [4, 6]);
    near(await k.point(sprite2, 'anchorPoint'), [0, 1]);
    near(await k.point(await k.send(sprite2, 'texture'), 'size'), [4, 6]);
    const [label2] = await k.list(await k.send(sprite2, 'children'));
    assert.equal(await k.text(await k.send(label2, 'text')), 'hello');
    near(await k.rect(label2, 'frame'), await k.rect(label, 'frame'));
    near(await k.point(await k.send(crop2, 'maskNode'), 'size'), [7, 7]);
    near(await k.rect(shape2, 'frame'), await k.rect(shape, 'frame'));
    assert.equal((await k.list(await k.send(root, 'children'))).length, 3, 'the original is untouched');
  });
}

test('a scene and its subclass come back as the subclass, through its own coding', async t => {
  let decoded = 0;
  const {k, again} = await archives(t, {methods: {Ship: ['SKNode', {'didDecode': () => {}}], Level: ['SKScene', {'didEvaluateActions': () => { decoded++; }}]}});
  const scene = await k.scene(200, 100, k.classes.Level);
  await k.send(scene, 'setScaleMode:', 2);
  await k.send(scene, 'addChild:', await k.make(k.classes.Ship));
  const other = await again(scene);
  near(await k.point(other, 'size'), [200, 100]);
  assert.equal(await k.send(other, 'scaleMode'), 2);
  const [ship] = await k.list(await k.send(other, 'children'));
  assert.equal(await k.send(ship, 'isKindOfClass:', k.classes.Ship), 1);
  await k.present(other);
  assert.equal(decoded, 1);
});

test('actions run the same after an archive', async t => {
  const {k, again, ship} = await archives(t), scene = await k.scene(), view = await k.present(scene);
  const move = await k.action('moveByX:y:duration:', F(100), F(0), ...D(1));
  await k.send(move, 'setTimingMode:', 1);
  const action = await again(await k.actions('sequence:', await k.action('repeatAction:count:', move, 2), await k.action('setTexture:', await ship())));
  near(await k.double(action, 'duration'), 2);
  const sprite = await k.sprite(scene, 0, 0, 1, 1);
  await k.send(sprite, 'runAction:', action);
  await k.frame(view, 0);
  await k.frame(view, 500);
  const [early] = await k.point(sprite, 'position');
  assert.ok(early > 0 && early < 50, 'the timing mode is kept');
  await k.frame(view, 1500);
  near(await k.point(sprite, 'position'), [200, 0], 0.01);
  near(await k.point(await k.send(sprite, 'texture'), 'size'), [4, 6]);
  const forever = await again(await k.action('repeatActionForever:', move));
  assert.equal(await k.double(forever, 'duration'), Infinity);
  await k.raises(again(await k.action('runBlock:', k.block(() => {}))), /block cannot be archived/);
});

test('textures come back by name, part or pixels', async t => {
  const {k, again, ship} = await archives(t), texture = await ship();
  await k.send(texture, 'setFilteringMode:', 0);
  const named = await again(texture);
  near(await k.point(named, 'size'), [4, 6]);
  assert.equal(await k.send(named, 'filteringMode'), 0);
  const part = await again(await k.send(k.cls('SKTexture'), 'textureWithRect:inTexture:', F(0.5), F(0), F(0.5), F(0.5), texture));
  near(await k.rect(part, 'textureRect'), [0.5, 0, 0.5, 0.5]);
  near(await k.point(part, 'size'), [2, 3]);
  const bytes = k.heap.zero(16), data = await k.send(k.cls('NSData'), 'dataWithBytes:length:', bytes, 16);
  near(await k.point(await again(await k.send(k.cls('SKTexture'), 'textureWithData:size:', data, F(2), F(2))), 'size'), [2, 2]);
});

test('an archive from elsewhere is refused clearly', async t => {
  const {k} = await archives(t);
  const plist = `<?xml version="1.0"?><plist version="1.0"><dict><key>$archiver</key><string>NSKeyedArchiver</string><key>$version</key><integer>100000</integer><key>$top</key><dict><key>root</key><dict><key>CF$UID</key><integer>1</integer></dict></dict><key>$objects</key><array><string>$null</string><dict><key>_name</key><string>x</string><key>$class</key><dict><key>CF$UID</key><integer>2</integer></dict></dict><dict><key>$classname</key><string>SKNode</string><key>$classes</key><array><string>SKNode</string><string>NSObject</string></array></dict></array></dict></plist>`;
  const bytes = new TextEncoder().encode(plist), at = k.heap.zero(bytes.length);
  k.cpu.write(at, bytes);
  await k.raises(k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSData'), 'dataWithBytes:length:', at, bytes.length)), /\.sks files are not supported/);
});
