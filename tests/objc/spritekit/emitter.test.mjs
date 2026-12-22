import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F, D} from './fixture.mjs';

/** An emitter with 10 particles a second that live a second, on a scene that is being shown. */
async function emitting(t, settings = {}) {
  const k = await spriteKit(t, {draw: true, files: new Map([['Payload/Test.app/dot.png', cgbiPng(4, 6, new Array(96).fill(255))]])});
  const scene = await k.scene(), view = await k.present(scene), emitter = await k.make('SKEmitterNode');
  const set = async values => {
    for (const [name, value] of Object.entries(values)) {
      const setter = `set${name[0].toUpperCase()}${name.slice(1)}:`;
      if (name === 'particleColor') await k.send(emitter, setter, await k.color(...value));
      else await k.send(emitter, setter, ...(Array.isArray(value) ? value.map(F) : [name === 'numParticlesToEmit' ? value : F(value)]));
    }
  };
  await set({particleBirthRate: 10, particleLifetime: 1, particleSize: [10, 10], particleColor: [1, 0, 0, 1], ...settings});
  await k.send(emitter, 'setPosition:', F(100), F(100));
  await k.send(scene, 'addChild:', emitter);
  const quads = async ms => (await k.draws(view, ms)).flatMap(call => call.quads);
  /** Centres from the emitter, newest first. */
  const centres = async ms => (await quads(ms)).map(({rect: [x, y, width, height]}) => [x + width / 2 - 100, 480 - (y + height / 2) - 100]);
  return {k, scene, view, emitter, set, quads, centres, texture: async () => k.send(k.cls('SKTexture'), 'textureWithImageNamed:', await k.str('dot'))};
}
const number = (k, value) => k.send(k.cls('NSNumber'), 'numberWithFloat:', F(value));
async function sequence(k, values, times) {
  const numbers = [];
  for (const time of times) numbers.push(await number(k, time));
  return k.make('SKKeyframeSequence', 'initWithKeyframeValues:times:', await k.array(values), await k.array(numbers));
}

test('an emitter starts with the documented defaults and keeps what it is given', async t => {
  const k = await spriteKit(t), emitter = await k.make('SKEmitterNode');
  const ones = ['particleScale', 'particleAlpha'];
  const zeros = ['particleBirthRate', 'particleLifetime', 'particleSpeed', 'emissionAngle', 'xAcceleration', 'yAcceleration', 'particleZPosition', 'particleRotation', 'particleColorBlendFactor'];
  for (const name of [...ones, ...zeros]) near(await k.float(emitter, name), ones.includes(name) ? 1 : 0);
  const ranged = ['particleLifetime', 'particleSpeed', 'emissionAngle', 'particleZPosition', 'particleRotation', 'particleScale', 'particleAlpha', 'particleColorBlendFactor', 'particleColorRed', 'particleColorGreen', 'particleColorBlue', 'particleColorAlpha'];
  const speeds = ['particleZPosition', 'particleRotation', 'particleScale', 'particleAlpha', 'particleColorBlendFactor', 'particleColorRed', 'particleColorGreen', 'particleColorBlue', 'particleColorAlpha'];
  const names = [...ones, ...zeros, ...ranged.map(name => `${name}Range`), ...speeds.map(name => `${name}Speed`)];
  for (const [index, name] of names.entries()) await k.send(emitter, `set${name[0].toUpperCase()}${name.slice(1)}:`, F(index + 0.5));
  for (const [index, name] of names.entries()) near(await k.float(emitter, name), index + 0.5);
  for (const name of ['particlePosition', 'particlePositionRange', 'particleSize']) {
    near(await k.point(emitter, name), [0, 0]);
    await k.send(emitter, `setP${name.slice(1)}:`, F(3), F(4));
    near(await k.point(emitter, name), [3, 4]);
  }
  for (const [name, value] of [['numParticlesToEmit', 7], ['particleBlendMode', 1]]) {
    assert.equal(await k.send(emitter, name), 0);
    await k.send(emitter, `set${name[0].toUpperCase()}${name.slice(1)}:`, value);
    assert.equal(await k.send(emitter, name), value);
  }
  for (const name of ['particleTexture', 'particleAction', 'targetNode', 'particleColorSequence', 'particleColorBlendFactorSequence', 'particleAlphaSequence', 'particleScaleSequence']) assert.equal(await k.send(emitter, name), 0);
});

test('particles are born at the birth rate, age, and die', async t => {
  const {quads} = await emitting(t);
  assert.equal((await quads(500)).length, 5);
  assert.equal((await quads(450)).length, 9);
  assert.ok(Math.abs((await quads(2000)).length - 10) <= 1);
  assert.ok(Math.abs((await quads(16)).length - 10) <= 1);
});

test('a limited emitter stops, and a reset starts it again', async t => {
  const {k, emitter, quads} = await emitting(t, {numParticlesToEmit: 3});
  assert.equal((await quads(500)).length, 3);
  assert.equal((await quads(2000)).length, 0);
  await k.send(emitter, 'resetSimulation');
  assert.equal((await quads(500)).length, 3);
});

test('speed, angle and acceleration move particles from their time of birth', async t => {
  const {centres} = await emitting(t, {particleSpeed: 100, emissionAngle: Math.PI / 2, xAcceleration: 20});
  const list = await centres(350), ages = list.map(([, y]) => y / 100);
  assert.equal(list.length, 3);
  near(ages, [0.05, 0.15, 0.25], 0.01);
  for (const [index, [x]] of list.entries()) near(x, 10 * ages[index] ** 2, 0.05);
});

test('ranges vary by half of their size to each side', async t => {
  const {quads} = await emitting(t, {particleBirthRate: 1000, particlePositionRange: [40, 0], particleScaleRange: 1, particleAlpha: 0.5, particleAlphaRange: 0.4});
  const list = await quads(500), all = pick => list.map(pick);
  assert.ok(list.length > 400);
  const x = all(({rect}) => rect[0] + rect[2] / 2 - 100), width = all(({rect}) => rect[2]), alpha = all(({color}) => color[3]);
  assert.ok(Math.min(...x) >= -20.01 && Math.min(...x) < -15 && Math.max(...x) <= 20.01 && Math.max(...x) > 15);
  assert.ok(Math.min(...width) >= 4.99 && Math.min(...width) < 7 && Math.max(...width) <= 15.01 && Math.max(...width) > 13);
  assert.ok(Math.min(...alpha) >= 0.29 && Math.min(...alpha) < 0.4 && Math.max(...alpha) <= 0.71 && Math.max(...alpha) > 0.6);
});

test('scale, alpha and colour change at their speeds and stay in range', async t => {
  const {quads} = await emitting(t, {numParticlesToEmit: 1, particleLifetime: 10, particleScaleSpeed: -0.5, particleAlphaSpeed: -0.25, particleColorRedSpeed: -0.5, particleColorGreenSpeed: 1});
  await quads(100);
  const [{rect, color}] = await quads(1000);
  near(rect[2], 5, 0.01);
  near(color, [0.375, 0.75, 0, 0.75], 0.01);
  const [late] = await quads(1500);
  assert.equal(late, undefined, 'at zero scale nothing is drawn');
});

test('a texture sets the size and is tinted by the blend factor', async t => {
  const {k, emitter, quads, texture} = await emitting(t, {particleSize: [0, 0], particleColorBlendFactor: 1, numParticlesToEmit: 1});
  await k.send(emitter, 'setParticleTexture:', await texture());
  assert.equal(await k.send(emitter, 'particleTexture') !== 0, true);
  const [{rect, color}] = await quads(100);
  near(rect.slice(2), [4, 6], 0.01);
  near(color, [1, 0, 0, 1], 0.01);
});

test('sequences follow the life of a particle in place of the plain values', async t => {
  const {k, emitter, quads} = await emitting(t, {numParticlesToEmit: 1, particleLifetime: 2, particleScale: 9, particleAlpha: 0.1});
  const values = async list => { const out = []; for (const value of list) out.push(await number(k, value)); return out; };
  await k.send(emitter, 'setParticleScaleSequence:', await sequence(k, await values([1, 3]), [0, 1]));
  await k.send(emitter, 'setParticleAlphaSequence:', await sequence(k, await values([1, 0.5]), [0, 1]));
  await k.send(emitter, 'setParticleColorSequence:', await sequence(k, [await k.color(1, 0, 0, 1), await k.color(0, 0, 1, 1)], [0, 1]));
  await quads(100);
  const [{rect, color}] = await quads(1000);
  near(rect[2], 20, 0.05);
  near(color, [0.375, 0, 0.375, 0.75], 0.01);
  await k.send(emitter, 'setParticleScaleSequence:', 0);
  assert.equal(await k.send(emitter, 'particleScaleSequence'), 0);
});

test('particles follow their emitter unless they have a target', async t => {
  const {k, scene, emitter, centres} = await emitting(t, {numParticlesToEmit: 1, particleLifetime: 10});
  near((await centres(100))[0], [0, 0]);
  await k.send(emitter, 'setPosition:', F(150), F(100));
  near((await centres(100))[0], [50, 0]);
  await k.send(emitter, 'setTargetNode:', scene);
  assert.equal(await k.send(emitter, 'targetNode'), scene);
  await k.send(emitter, 'resetSimulation');
  near((await centres(100))[0], [50, 0]);
  await k.send(emitter, 'setPosition:', F(10), F(10));
  near((await centres(100))[0], [50, 0]);
});

test('a target that is gone no longer holds particles', async t => {
  const {k, emitter, quads} = await emitting(t), target = await k.make('SKNode');
  await k.send(emitter, 'setTargetNode:', target);
  await k.send(target, 'release');
  assert.equal(await k.send(emitter, 'targetNode'), 0);
  assert.equal((await quads(300)).length, 3);
});

test('particles run the action of their emitter', async t => {
  const {k, emitter, centres} = await emitting(t, {numParticlesToEmit: 1, particleLifetime: 10});
  const action = await k.actions('sequence:', await k.action('moveByX:y:duration:', F(100), F(0), ...D(1)), await k.action('removeFromParent'));
  await k.send(emitter, 'setParticleAction:', action);
  assert.equal(await k.send(emitter, 'particleAction'), action);
  await centres(100);
  near((await centres(500))[0], [50, 0], 0.1);
  assert.equal((await centres(600)).length, 0);
});

test('an action of a particle may reset its emitter', async t => {
  const {k, emitter, quads} = await emitting(t, {particleLifetime: 10});
  let resets = 0;
  const reset = k.block(async () => { if (resets++ === 0) await k.send(emitter, 'resetSimulation'); });
  await k.send(emitter, 'setParticleAction:', await k.actions('sequence:', await k.action('waitForDuration:', ...D(0.45)), await k.action('runBlock:', reset)));
  await quads(300);
  assert.equal((await quads(180)).length < 5, true);
  assert.ok((await quads(300)).length >= 2);
  assert.ok(resets >= 1);
});

test('a paused emitter stands still, and time can be advanced by hand', async t => {
  const {k, scene, emitter, quads} = await emitting(t);
  await k.send(emitter, 'advanceSimulationTime:', ...D(0.5));
  assert.equal((await quads(0)).length, 5);
  await k.send(scene, 'setPaused:', 1);
  await k.send(emitter, 'advanceSimulationTime:', ...D(0.4));
  assert.equal((await quads(300)).length, 5);
});

test('a keyframe sequence interpolates, steps, repeats and can be edited', async t => {
  const k = await spriteKit(t), at = async (object, time) => k.float(await k.send(object, 'sampleAtTime:', F(time)), 'floatValue');
  const object = await sequence(k, [await number(k, 0), await number(k, 10), await number(k, 0)], [0, 1, 2]);
  assert.equal(await k.send(object, 'count'), 3);
  assert.equal(await k.send(object, 'interpolationMode'), 1);
  assert.equal(await k.send(object, 'repeatMode'), 1);
  near([await at(object, -1), await at(object, 0.25), await at(object, 1.5), await at(object, 9)], [0, 2.5, 5, 0]);
  await k.send(object, 'setRepeatMode:', 2);
  near(await at(object, 2.5), 5);
  await k.send(object, 'setInterpolationMode:', 3);
  near([await at(object, 0.9), await at(object, 1)], [0, 10]);
  await k.send(object, 'setInterpolationMode:', 2);
  near([await at(object, 0), await at(object, 1)], [0, 10]);
  await k.send(object, 'setInterpolationMode:', 1);
  await k.send(object, 'setKeyframeValue:forIndex:', await number(k, 20), 1);
  await k.send(object, 'setKeyframeTime:forIndex:', F(0.5), 1);
  near(await at(object, 0.25), 10);
  near(await k.float(object, 'getKeyframeTimeForIndex:', 1), 0.5);
  near(await k.float(await k.send(object, 'getKeyframeValueForIndex:', 1), 'floatValue'), 20);
  await k.send(object, 'setKeyframeValue:time:forIndex:', await number(k, 4), F(1), 1);
  near(await at(object, 1), 4);
  await k.send(object, 'removeKeyframeAtIndex:', 0);
  await k.send(object, 'removeLastKeyframe');
  assert.equal(await k.send(object, 'count'), 1);
  const empty = await k.make('SKKeyframeSequence', 'initWithCapacity:', 4);
  assert.equal(await k.send(empty, 'sampleAtTime:', 0), 0);
  await k.send(empty, 'addKeyframeValue:time:', await k.color(1, 0, 0, 1), F(0));
  await k.send(empty, 'addKeyframeValue:time:', await k.color(0, 1, 0, 0), F(1));
  const parts = k.heap.zero(16);
  await k.send(await k.send(empty, 'sampleAtTime:', F(0.5)), 'getRed:green:blue:alpha:', parts, parts + 4, parts + 8, parts + 12);
  near([...new Float32Array(k.cpu.read(parts, 16).slice().buffer)], [0.5, 0.5, 0, 0.5]);
  await k.raises(k.send(empty, 'getKeyframeTimeForIndex:', 9), /no keyframe at index 9/);
});

test('an emitter is archived and copied with its sequences, texture and action', async t => {
  const {k, emitter, texture} = await emitting(t, {particleSpeed: 33});
  await k.send(emitter, 'setParticleTexture:', await texture());
  await k.send(emitter, 'setParticleAction:', await k.action('waitForDuration:', ...D(2)));
  await k.send(emitter, 'setParticleAlphaSequence:', await sequence(k, [await number(k, 0), await number(k, 1)], [0, 1]));
  const archived = await k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', emitter));
  for (const other of [archived, await k.send(emitter, 'copy')]) {
    near([await k.float(other, 'particleSpeed'), await k.float(other, 'particleBirthRate')], [33, 10]);
    near(await k.point(other, 'particleSize'), [10, 10]);
    near(await k.point(await k.send(other, 'particleTexture'), 'size'), [4, 6]);
    near(await k.double(await k.send(other, 'particleAction'), 'duration'), 2);
    const alpha = await k.send(other, 'particleAlphaSequence');
    near(await k.float(await k.send(alpha, 'sampleAtTime:', F(0.5)), 'floatValue'), 0.5);
  }
});
