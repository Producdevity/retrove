import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F} from './fixture.mjs';
import {keyedArchive, mac, real} from './xcode-archive.mjs';

const {object, list, number, point, color, sequence, texture, dictionary} = mac;
const node = (fields = {}) => ({_name: 'fire', _position: point(100, 200), _xScale: number(1), _yScale: number(1), _zRotation: number(0), _zPosition: number(0), _opacity: number(1), _hidden: number(false), _paused: number(false), _userData: null, _children: list([]), _actions: list([]), _keyedActions: dictionary({}), _info: dictionary({editor: 'ignored'}), ...fields});
const FIRE = {_birthrate: 455.28, _lifetime: 2.5, _lifetimeVariance: 0, _numParticlesToEmit: 0, _emissionAngle: 1.56, _emissionAngleVariance: 0.35, _startSpeed: 100, _startSpeedVariance: 50, _startOpacity: 0.8, _startOpacityVariance: 0.2, _opacitySpeed: -0.45, _startScale: 0.5, _startScaleVariance: 0.4, _scaleSpeed: -0.5, _particleBlendMode: 1, _startColorR: 0.3049, _startColorG: 0.1302, _startColorB: 0.0232, _startColorA: 1, _startColorMix: 1, _acceleration: '{0, 0}', _startPosition: '{0, 0}', _startPositionVariance: '{75, 5}', _startSize: '{0, 0}'};
const emitter = (fields = {}) => object('SKEmitterNode', {...node(), ...Object.fromEntries(Object.entries(FIRE).map(([key, value]) => [key, typeof value === 'number' && !key.startsWith('_num') && !key.endsWith('Mode') ? real(value) : value])), _particleTexture: texture('spark'), _particleAction: null, _target: null, _particleColorSequence: null, _particleColorBlendFactorSequence: null, _particleAlphaSequence: null, _particleScaleSequence: null, ...fields});

async function stage(t, options = {}) {
  const png = cgbiPng(4, 6, new Array(96).fill(255));
  const k = await spriteKit(t, {files: new Map([['Payload/Test.app/spark.png', png], ...(options.files ?? [])]), draw: options.draw});
  const load = async root => {
    const bytes = keyedArchive(root), at = k.heap.zero(bytes.length);
    k.cpu.write(at, bytes);
    return k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSData'), 'dataWithBytes:length:', at, bytes.length));
  };
  const rgba = async pointer => {
    const parts = k.heap.zero(16);
    await k.send(pointer, 'getRed:green:blue:alpha:', parts, parts + 4, parts + 8, parts + 12);
    return [...new Float32Array(k.cpu.read(parts, 16).slice().buffer)];
  };
  return {k, load, rgba};
}

test('an emitter file from the bundle loads and burns', async t => {
  const {k, rgba} = await stage(t, {draw: true, files: [['Payload/Test.app/Fire.sks', keyedArchive(emitter())]]});
  const path = await k.send(await k.send(k.cls('NSBundle'), 'mainBundle'), 'pathForResource:ofType:', await k.str('Fire'), await k.str('sks'));
  const fire = await k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithFile:', path);
  assert.equal(k.read(fire), k.cls('SKEmitterNode'));
  assert.equal(await k.text(await k.send(fire, 'name')), 'fire');
  near(await k.point(fire, 'position'), [100, 200]);
  for (const [name, value] of [['particleBirthRate', 455.28], ['particleLifetime', 2.5], ['emissionAngle', 1.56], ['emissionAngleRange', 0.35], ['particleSpeed', 100], ['particleSpeedRange', 50], ['particleAlpha', 0.8], ['particleAlphaRange', 0.2], ['particleAlphaSpeed', -0.45], ['particleScale', 0.5], ['particleScaleRange', 0.4], ['particleScaleSpeed', -0.5], ['particleColorBlendFactor', 1]]) near(await k.float(fire, name), value);
  near(await k.point(fire, 'particlePositionRange'), [75, 5]);
  assert.equal(await k.send(fire, 'particleBlendMode'), 1);
  near(await rgba(await k.send(fire, 'particleColor')), [0.3049, 0.1302, 0.0232, 1]);
  near(await k.point(await k.send(fire, 'particleTexture'), 'size'), [4, 6]);
  for (const name of ['particleAction', 'targetNode', 'particleColorSequence', 'particleAlphaSequence', 'particleScaleSequence', 'particleColorBlendFactorSequence']) assert.equal(await k.send(fire, name), 0);

  const scene = await k.scene(), view = await k.present(scene);
  await k.send(scene, 'addChild:', fire);
  const calls = await k.draws(view, 500), quads = calls.flatMap(call => call.quads);
  assert.equal(calls.length, 1);
  assert.ok(quads.length > 180 && quads.length <= 228, `${quads.length} particles`);
  assert.ok(quads.every(({rect}) => rect[1] < 480 - 200 + 10), 'they rise');
});

test('every emitter key reaches its property', async t => {
  const {k, load} = await stage(t);
  const names = {_birthrate: 'particleBirthRate', _lifetime: 'particleLifetime', _lifetimeVariance: 'particleLifetimeRange', _startSpeed: 'particleSpeed', _startSpeedVariance: 'particleSpeedRange', _emissionAngle: 'emissionAngle', _emissionAngleVariance: 'emissionAngleRange',
    _startZPosition: 'particleZPosition', _startZPositionVariance: 'particleZPositionRange', _zPositionSpeed: 'particleZPositionSpeed', _startRotation: 'particleRotation', _startRotationVariance: 'particleRotationRange', _rotationSpeed: 'particleRotationSpeed',
    _startScale: 'particleScale', _startScaleVariance: 'particleScaleRange', _scaleSpeed: 'particleScaleSpeed', _startOpacity: 'particleAlpha', _startOpacityVariance: 'particleAlphaRange', _opacitySpeed: 'particleAlphaSpeed',
    _startColorMix: 'particleColorBlendFactor', _startColorBlendVariance: 'particleColorBlendFactorRange', _colorBlendSpeed: 'particleColorBlendFactorSpeed',
    ...Object.fromEntries(['Red', 'Green', 'Blue', 'Alpha'].flatMap(name => [[`_startColorVariance${name[0]}`, `particleColor${name}Range`], [`_colorSpeed${name[0]}`, `particleColor${name}Speed`]]))};
  const keys = Object.keys(names), fields = Object.fromEntries(keys.map((key, index) => [key, real(index + 0.5)]));
  const loaded = await load(object('SKEmitterNode', {...fields, _numParticlesToEmit: 9, _acceleration: '{3, -4}', _startPosition: '{5, 6}', _startPositionVariance: '{7, 8}', _startSize: '{9, 10}', _someNewKey: 'ignored'}));
  for (const [index, key] of keys.entries()) near(await k.float(loaded, names[key]), index + 0.5);
  assert.equal(await k.send(loaded, 'numParticlesToEmit'), 9);
  near([await k.float(loaded, 'xAcceleration'), await k.float(loaded, 'yAcceleration')], [3, -4]);
  near([...await k.point(loaded, 'particlePosition'), ...await k.point(loaded, 'particlePositionRange'), ...await k.point(loaded, 'particleSize')], [5, 6, 7, 8, 9, 10]);
});

test('missing keys leave the defaults', async t => {
  const {k, load} = await stage(t), loaded = await load(object('SKEmitterNode'));
  near([await k.float(loaded, 'particleScale'), await k.float(loaded, 'particleAlpha'), await k.float(loaded, 'particleBirthRate')], [1, 1, 0]);
  near([await k.float(loaded, 'xScale'), await k.float(loaded, 'alpha'), await k.float(loaded, 'zRotation')], [1, 1, 0]);
  assert.equal(await k.send(loaded, 'name'), 0);
  assert.equal(await k.send(loaded, 'particleTexture'), 0);
  assert.equal(await k.send(loaded, 'isPaused'), 0);
});

test('node values, user data and children load', async t => {
  const {k, load} = await stage(t);
  const child = emitter({_name: 'smoke'}), group = object('SKNode', node({_name: 'group', _children: list([child])}));
  const root = await load(emitter({_xScale: number(2), _yScale: number(3), _zRotation: number(0.5), _zPosition: number(4), _opacity: number(0.25), _hidden: number(true), _paused: number(true), _userData: dictionary({kind: 'boss'}), _children: list([group])}));
  near([await k.float(root, 'xScale'), await k.float(root, 'yScale'), await k.float(root, 'zRotation'), await k.float(root, 'zPosition'), await k.float(root, 'alpha')], [2, 3, 0.5, 4, 0.25]);
  assert.deepEqual([await k.send(root, 'isHidden'), await k.send(root, 'isPaused')], [1, 1]);
  assert.equal(await k.text(await k.send(await k.send(root, 'userData'), 'objectForKey:', await k.str('kind'))), 'boss');
  const [loaded] = await k.list(await k.send(root, 'children')), [inner] = await k.list(await k.send(loaded, 'children'));
  assert.equal(await k.text(await k.send(loaded, 'name')), 'group');
  assert.equal(await k.text(await k.send(inner, 'name')), 'smoke');
  near(await k.float(inner, 'particleBirthRate'), 455.28);
});

test('sequences load with macOS colours turned into UIColors', async t => {
  const {k, load, rgba} = await stage(t);
  const root = await load(emitter({
    _particleColorSequence: sequence([color('0.9688535333 0.9698721766 1'), color('0 0.5 0 0.25', 1), color('0.75 0.5', 4, 'NSWhite')], [0, 0.5, 1]),
    _particleAlphaSequence: sequence([number(0), number(1)], [0, 1], {_interpolationMode: 3, _repeatMode: 2}),
    _particleScaleSequence: sequence([number(2), number(4)], [0, 1]), _particleColorBlendFactorSequence: sequence([number(1)], [0]),
  }));
  const colors = await k.send(root, 'particleColorSequence');
  assert.equal(await k.send(colors, 'count'), 3);
  assert.equal(k.read(await k.send(colors, 'getKeyframeValueForIndex:', 0)), k.cls('UIColor'));
  near(await rgba(await k.send(colors, 'getKeyframeValueForIndex:', 0)), [0.96885, 0.96987, 1, 1]);
  near(await rgba(await k.send(colors, 'getKeyframeValueForIndex:', 1)), [0, 0.5, 0, 0.25]);
  near(await rgba(await k.send(colors, 'getKeyframeValueForIndex:', 2)), [0.75, 0.75, 0.75, 0.5]);
  near(await k.float(colors, 'getKeyframeTimeForIndex:', 1), 0.5);
  const alpha = await k.send(root, 'particleAlphaSequence');
  assert.deepEqual([await k.send(alpha, 'interpolationMode'), await k.send(alpha, 'repeatMode')], [3, 2]);
  near(await k.float(await k.send(await k.send(root, 'particleScaleSequence'), 'sampleAtTime:', F(0.5)), 'floatValue'), 3);
  assert.equal(await k.send(await k.send(root, 'particleColorBlendFactorSequence'), 'count'), 1);
});

test('textures load by name, as a part, and from an atlas', async t => {
  const plist = new TextEncoder().encode('<?xml version="1.0"?><plist version="1.0"><dict><key>images</key><array><dict><key>path</key><string>set.1.png</string><key>subimages</key><array><dict><key>name</key><string>dot.png</string><key>textureRect</key><string>{{0, 0}, {2, 3}}</string><key>spriteOffset</key><string>{0, 0}</string><key>spriteSourceSize</key><string>{2, 3}</string><key>textureRotated</key><false/></dict></array></dict></array></dict></plist>');
  const {k, load} = await stage(t, {files: [['Payload/Test.app/set.atlasc/set.plist', plist], ['Payload/Test.app/set.atlasc/set.1.png', cgbiPng(4, 6, new Array(96).fill(255))]]});
  const plain = await load(texture('spark', {_filteringMode: 0}));
  assert.equal(await k.send(plain, 'filteringMode'), 0);
  near(await k.point(plain, 'size'), [4, 6]);
  const part = await load(texture('spark', {_textRect: mac.rect(0.5, 0, 0.5, 0.5)}));
  near(await k.rect(part, 'textureRect'), [0.5, 0, 0.5, 0.5]);
  near(await k.point(part, 'size'), [2, 3]);
  near(await k.point(await load(texture('dot', {_originalAtlasName: 'set', _subTextureName: 'dot.png', _textRect: mac.rect(0, 0.5, 0.5, 0.5)})), 'size'), [2, 3]);
  await k.raises(load(texture(null, {_isData: true})), /no image name/);
});

test('a loaded emitter can be copied and archived again', async t => {
  const {k, load} = await stage(t), root = await load(emitter({_particleColorSequence: sequence([color('1 0 0')], [0])}));
  const again = await k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', root));
  for (const other of [again, await k.send(root, 'copy')]) {
    near(await k.float(other, 'particleBirthRate'), 455.28);
    near(await k.point(await k.send(other, 'particleTexture'), 'size'), [4, 6]);
    assert.equal(await k.send(await k.send(other, 'particleColorSequence'), 'count'), 1);
  }
});

test('a subclass named in the file decodes through super', async t => {
  const {k, load} = await stage(t), names = await k.send(k.cls('NSKeyedUnarchiver'), 'classForClassName:', await k.str('NSColor'));
  assert.equal(names, 0, 'the stand-in for NSColor is not an app mapping');
  const Flame = k.subclass('Flame', 'SKEmitterNode', {didBurn: () => {}});
  k.install({'__objc_classlist': [Flame]});
  const loaded = await load(object('Flame', emitter().fields));
  assert.equal(k.read(loaded), Flame);
  near(await k.float(loaded, 'particleLifetime'), 2.5);
});

test('what cannot be read is refused clearly', async t => {
  const {k, load} = await stage(t);
  for (const cls of ['SKScene', 'SKSpriteNode', 'SKLabelNode']) await k.raises(load(object(cls, node())), new RegExp(`${cls} archive was not made by Retrove; only emitters`));
  await k.raises(load(emitter({_children: list([object('SKSpriteNode', node())])})), /SKSpriteNode archive/);
  await k.raises(load(emitter({_particleAction: object('SKAction', {_duration: real(1)})})), /SKAction archive/);
  await k.raises(load(emitter({_actions: list([number(1)])})), /Running SKActions in an \.sks file/);
  await k.raises(load(emitter({_particleColorSequence: sequence([color('0 0 0 1 1', 5, 'NSCMYK')], [0])})), /Unsupported archived NSColor space/);
});
