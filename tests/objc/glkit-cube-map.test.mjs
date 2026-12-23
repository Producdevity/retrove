import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {fakeGl} from './glkit-gl.mjs';
import {withFramework} from './framework.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {cubeVertices} from '../../src/runtime/ios/glkit/cube-map/skybox-drawing.ts';

const CUBE = 0x8513, TEXTURE0 = 0x84c0;
async function setup(t, name) {
  const x = await withFramework(await fixture(t), 'GLKit cube map effects'), gl = fakeGl(x);
  x.objc.attachGraphicsCalls(async (call, words) => {
    if (call === '_glGenVertexArraysOES') x.write(words[1], 77);
    return gl.invoke(call, words);
  });
  const context = await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2);
  await x.send(x.cls('EAGLContext'), 'setCurrentContext:', context);
  const effect = await x.send(await x.send(x.cls(name), 'alloc'), 'init');
  const map = await x.send(effect, 'textureCubeMap');
  await x.send(map, 'setName:', 9);
  return {x, gl, effect, map};
}

test('every side of the skybox faces inwards', () => {
  const values = cubeVertices(), points = [];
  for (let at = 0; at < values.length; at += 3) points.push(values.slice(at, at + 3));
  assert.equal(points.length, 36);
  const minus = (a, b) => a.map((value, index) => value - b[index]);
  const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  for (let at = 0; at < points.length; at += 3) {
    const [a, b, c] = points.slice(at, at + 3);
    assert.ok(dot(cross(minus(b, a), minus(c, a)), a) < 0, `triangle ${at / 3}`);
  }
});

test('a skybox draws its cube with the cube map and leaves the app\'s vertex array bound', async t => {
  const {x, gl, effect} = await setup(t, 'GLKSkyboxEffect');
  assert.equal(await x.send(effect, 'xSize'), floatBits(1));
  await x.send(effect, 'setXSize:', floatBits(10));
  await x.send(effect, 'setCenter:', floatBits(1), floatBits(2), floatBits(3));
  await x.send(effect, 'draw');
  assert.equal(gl.named('_glDrawArrays').length, 0);
  await x.send(effect, 'prepareToDraw');
  const uniform = name => gl.calls.find(([call, location]) => call === '_glUniform3f' && location === gl.locations.get(name)).slice(2).map(floatFromBits);
  assert.deepEqual(uniform('u_size'), [10, 1, 1]);
  assert.deepEqual(uniform('u_center'), [1, 2, 3]);
  assert.deepEqual(gl.named('_glBindTexture').at(-1).slice(1), [CUBE, 9]);
  await x.send(effect, 'draw');
  assert.deepEqual(gl.named('_glDrawArrays').at(-1).slice(1), [4, 0, 36]);
  assert.deepEqual(gl.named('_glBindVertexArrayOES').slice(-2).map(([, array]) => array), [77, 0]);
  await x.send(effect, 'release');
  assert.equal(gl.named('_glDeleteProgram').length, 1);
});

test('a reflection map adds the cube map to the base effect', async t => {
  const {x, gl, effect, map} = await setup(t, 'GLKReflectionMapEffect');
  const at = x.heap.zero(36);
  await x.f('_objc_msgSend_stret', at, effect, x.sel('matrix'));
  assert.deepEqual(Array.from({length: 9}, (_, index) => floatFromBits(x.read(at + index * 4))), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  await x.send(effect, 'prepareToDraw');
  const [vertex, fragment] = gl.sources.splice(0);
  assert.match(vertex, /attribute vec3 a_normal;[\s\S]*reflect\(reflectionEye, reflectionNormal\)/);
  assert.match(fragment, /textureCube\(u_reflectionMap, v_reflection\);\s+color \*= reflected;\s+gl_FragColor/);
  assert.ok(gl.named('_glBindTexture').some(([, target, name]) => target === CUBE && name === 9));
  assert.ok(gl.named('_glActiveTexture').some(([, unit]) => unit === TEXTURE0 + 2));
  await x.send(map, 'setEnabled:', 0);
  await x.send(effect, 'prepareToDraw');
  assert.doesNotMatch(gl.sources.join(), /samplerCube/);
  await x.send(effect, 'release');
  assert.equal(gl.named('_glDeleteProgram').length, 2);
});
