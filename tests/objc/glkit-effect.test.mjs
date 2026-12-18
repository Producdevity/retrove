import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fakeGl} from './glkit-gl.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const f = floatBits;
const GL = {Texture2D: 0x0de1, Texture0: 0x84c0};
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

async function setup(t) {
  const x = await fixture(t), values = guestValues(x), gl = fakeGl(x);
  x.objc.attachGraphicsCalls(gl.invoke);
  const context = await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2);
  await x.send(x.cls('EAGLContext'), 'setCurrentContext:', context);
  const effect = await x.send(await x.send(x.cls('GLKBaseEffect'), 'alloc'), 'init');
  const sources = () => gl.sources.splice(0);
  const vector = async (object, selector, words) => {
    const out = x.heap.zero(words * 4);
    await x.f('_objc_msgSend_stret', out, object, x.sel(selector));
    return Array.from({length: words}, (_, i) => floatFromBits(x.read(out + i * 4)));
  };
  const prepare = async () => { gl.calls.length = 0; await x.send(effect, 'prepareToDraw'); };
  /** The last floats sent to the named uniform since the previous prepare. */
  const uniform = name => {
    const location = gl.locations.get(name);
    if (gl.matrices.has(location)) return gl.matrices.get(location);
    const call = gl.calls.filter(([n, l]) => n.startsWith('_glUniform') && l === location).at(-1);
    return call && call.slice(2).map(floatFromBits);
  };
  const programs = () => gl.named('_glLinkProgram').length;
  return {x, values, gl, context, effect, sources, vector, prepare, uniform, programs};
}

test('property objects start with the fixed-function defaults and keep what is set', async t => {
  const {x, effect, vector} = await setup(t);
  const light = await x.send(effect, 'light1'), material = await x.send(effect, 'material');
  assert.notEqual(light, await x.send(effect, 'light0'));
  assert.deepEqual(await vector(light, 'position', 4), [0, 0, 1, 0]);
  assert.deepEqual(await vector(light, 'diffuseColor', 4), [1, 1, 1, 1]);
  assert.equal(floatFromBits(await x.send(light, 'spotCutoff')), 180);
  assert.equal(await x.send(light, 'enabled'), 0);
  assert.deepEqual(await vector(material, 'ambientColor', 4).then(v => v.map(n => +n.toFixed(2))), [0.2, 0.2, 0.2, 1]);
  assert.deepEqual(await vector(effect, 'constantColor', 4), [1, 1, 1, 1]);
  assert.equal(await x.send(effect, 'useConstantColor'), 1);
  await x.send(light, 'setPosition:', f(1), f(2), f(3), f(1));
  await x.send(light, 'setSpotDirection:', f(0), f(-1), f(0));
  await x.send(light, 'setLinearAttenuation:', f(0.5));
  assert.deepEqual(await vector(light, 'position', 4), [1, 2, 3, 1]);
  assert.deepEqual(await vector(light, 'spotDirection', 3), [0, -1, 0]);
  assert.equal(floatFromBits(await x.send(light, 'linearAttenuation')), 0.5);
  await x.send(effect, 'setLightModelTwoSided:', 0x1ff);
  assert.equal(await x.send(effect, 'lightModelTwoSided'), 0xff);
});

test('the transform keeps matrices and derives the normal matrix from the modelview', async t => {
  const {x, effect, vector} = await setup(t);
  const transform = await x.send(effect, 'transform');
  assert.deepEqual(await vector(transform, 'modelviewMatrix', 16), IDENTITY);
  const scaled = IDENTITY.map((value, index) => (index % 5 === 0 && index < 15 ? 2 : value));
  await x.send(transform, 'setModelviewMatrix:', ...scaled.map(f));
  assert.deepEqual(await vector(transform, 'modelviewMatrix', 16), scaled);
  assert.deepEqual(await vector(transform, 'normalMatrix', 9), [0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5]);
});

test('prepareToDraw links one program per feature set and binds the attribute locations', async t => {
  const {x, gl, effect, sources, prepare, programs, uniform} = await setup(t);
  await prepare();
  assert.equal(programs(), 1);
  const [vertex, fragment] = sources();
  assert.match(vertex, /attribute vec4 a_position;/);
  assert.doesNotMatch(vertex, /a_normal|lighting/);
  assert.match(fragment, /gl_FragColor = color;/);
  const bound = gl.named('_glBindAttribLocation').map(([, , index]) => index);
  assert.deepEqual(bound, [0, 1, 2, 3, 4]);
  assert.equal(gl.named('_glUseProgram').length, 1);
  assert.deepEqual(uniform('u_constantColor'), [1, 1, 1, 1]);
  assert.deepEqual(uniform('u_modelviewProjection'), IDENTITY);
  await prepare();
  assert.equal(programs(), 0);
  await x.send(await x.send(effect, 'light0'), 'setEnabled:', 1);
  await prepare();
  assert.equal(programs(), 1);
  const [litVertex] = sources();
  assert.match(litVertex, /a_normal/);
  assert.match(litVertex, /u_light0_position/);
});

test('uniforms carry the projection times modelview, eye-space lights and material state', async t => {
  const {x, effect, prepare, uniform} = await setup(t);
  const transform = await x.send(effect, 'transform'), light = await x.send(effect, 'light0');
  const move = IDENTITY.map((value, index) => (index === 12 ? 5 : value));
  const project = IDENTITY.map((value, index) => (index === 0 ? 3 : value));
  await x.send(transform, 'setModelviewMatrix:', ...move.map(f));
  await x.send(transform, 'setProjectionMatrix:', ...project.map(f));
  await x.send(light, 'setEnabled:', 1);
  await x.send(light, 'setPosition:', f(0), f(1), f(0), f(1));
  const lightTransform = await x.send(await x.send(x.cls('GLKEffectPropertyTransform'), 'alloc'), 'init');
  await x.send(lightTransform, 'setModelviewMatrix:', ...move.map(f));
  await x.send(light, 'setTransform:', lightTransform);
  await prepare();
  assert.deepEqual(uniform('u_modelviewProjection'), [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 15, 0, 0, 1]);
  assert.deepEqual(uniform('u_light0_position'), [5, 1, 0, 1]);
  assert.deepEqual(uniform('u_materialSpecular'), [0, 0, 0, 1]);
  assert.deepEqual(uniform('u_normalMatrix'), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
});

test('lighting type, two-sided lighting, colour material, fog and spot lights change the generated shader', async t => {
  const {x, effect, sources, prepare, programs} = await setup(t);
  const light = await x.send(effect, 'light0'), fog = await x.send(effect, 'fog');
  await x.send(light, 'setEnabled:', 1);
  await x.send(effect, 'setLightingType:', 1);
  await x.send(effect, 'setLightModelTwoSided:', 1);
  await x.send(effect, 'setColorMaterialEnabled:', 1);
  await x.send(effect, 'setUseConstantColor:', 0);
  await x.send(light, 'setSpotCutoff:', f(30));
  await x.send(fog, 'setEnabled:', 1);
  await x.send(fog, 'setMode:', 1);
  await prepare();
  assert.equal(programs(), 1);
  const [vertex, fragment] = sources();
  assert.match(vertex, /attribute vec4 a_color;/);
  assert.match(vertex, /v_eyeNormal = normal;/);
  assert.doesNotMatch(vertex, /vec4 lighting/);
  assert.match(fragment, /vec4 lighting/);
  assert.match(fragment, /gl_FrontFacing \? v_eyeNormal : -v_eyeNormal/);
  assert.match(fragment, /u_light0_spot/);
  assert.match(fragment, /exp\(-\(u_fogParameters\.x \* depth\)/);
  assert.match(fragment, /lighting\(v_eyePosition, [^;]*v_color, v_color\)/);
});

test('enabled textures bind their names to units, in textureOrder, with their environment modes', async t => {
  const {x, values, gl, effect, sources, prepare, uniform} = await setup(t);
  const first = await x.send(effect, 'texture2d0'), second = await x.send(effect, 'texture2d1');
  await x.send(first, 'setEnabled:', 1); await x.send(first, 'setName:', 7); await x.send(first, 'setEnvMode:', 0);
  await x.send(second, 'setEnabled:', 1); await x.send(second, 'setName:', 9); await x.send(second, 'setEnvMode:', 2);
  const order = await values.array([second, first]);
  await x.send(effect, 'setTextureOrder:', order);
  await prepare();
  const fragment = sources()[1];
  assert.ok(fragment.indexOf('texel1') < fragment.indexOf('texel0'));
  assert.match(fragment, /color = texel0;/);
  assert.match(fragment, /mix\(color\.rgb, texel1\.rgb, texel1\.a\)/);
  const binds = gl.named('_glBindTexture').map(([, target, name]) => [target, name]);
  assert.deepEqual(binds, [[GL.Texture2D, 9], [GL.Texture2D, 7]]);
  assert.deepEqual(gl.named('_glActiveTexture').map(([, unit]) => unit), [GL.Texture0 + 1, GL.Texture0, GL.Texture0]);
  assert.equal(gl.calls.some(([n, l, v]) => n === '_glUniform1i' && l === gl.locations.get('u_texture1') && v === 1), true);
  assert.equal(uniform('u_texture0') !== undefined, true);
  await x.send(effect, 'setTextureOrder:', 0);
  assert.equal(await x.send(effect, 'textureOrder'), 0);
});

test('releasing the effect deletes its programs and releases its property objects', async t => {
  const {x, gl, effect, prepare} = await setup(t);
  const light = await x.send(effect, 'light0');
  await prepare();
  await x.send(effect, 'release');
  assert.equal(gl.named('_glDeleteProgram').length, 1);
  assert.equal(x.heap.live.has(light), false);
  assert.equal(x.heap.live.has(effect), false);
});
