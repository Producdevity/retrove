import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fakeGl} from './glkit-gl.mjs';
import {cgbiPng, pvr3} from './glkit-images.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const GL = {Texture2D: 0x0de1, Rgba: 0x1908, Alpha: 0x1906, Cube: 0x8513, CubeX: 0x8515, Pvrtc4Rgba: 0x8c02, MinFilter: 0x2801, LinearMipmapLinear: 0x2703, Linear: 0x2601};
const ERROR = {NotFound: 0, InvalidData: 1, UnknownPath: 3, Cube: 6, Mipmap: 13, Context: 17};
const OPTION = {mipmaps: 'GLKTextureLoaderGenerateMipmaps', bottomLeft: 'GLKTextureLoaderOriginBottomLeft', premultiply: 'GLKTextureLoaderApplyPremultiplication', gray: 'GLKTextureLoaderGrayscaleAsAlpha'};

async function loader(t, {context = true, errors = [], files = new Map()} = {}) {
  const withFiles = (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: p => files.has(p), read: async p => files.get(p), entries: new Map([...files].map(([name, bytes]) => [name, {size: bytes.length}]))};
    return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
  };
  const x = await fixture(t, () => 0, files, withFiles), values = guestValues(x), gl = fakeGl(x, {errors});
  x.objc.attachGraphicsCalls(gl.invoke);
  if (context) {
    const eagl = await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2);
    await x.send(x.cls('EAGLContext'), 'setCurrentContext:', eagl);
  }
  const data = async bytes => {
    const pointer = x.heap.zero(bytes.length);
    x.cpu.write(pointer, bytes);
    return x.send(x.cls('NSData'), 'dataWithBytes:length:', pointer, bytes.length);
  };
  const options = async (...names) => {
    const dictionary = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const name of names) await x.send(dictionary, 'setObject:forKey:', await values.number(1), await values.str(OPTION[name]));
    return dictionary;
  };
  /** Loads `bytes` and returns the info, or the NSError when the load failed. */
  const load = async (bytes, ...names) => {
    const slot = x.heap.zero(4), info = await x.send(x.cls('GLKTextureLoader'), 'textureWithContentsOfData:options:error:', await data(bytes), await options(...names), slot);
    return {info, error: x.read(slot), slot};
  };
  const fields = async info => ({
    name: await x.send(info, 'name'), target: await x.send(info, 'target'), width: await x.send(info, 'width'), height: await x.send(info, 'height'),
    alpha: await x.send(info, 'alphaState'), origin: await x.send(info, 'textureOrigin'), mipmaps: await x.send(info, 'containsMipmaps'), levels: await x.send(info, 'mimapLevelCount'),
  });
  return {x, values, gl, load, fields, data, options, send: x.send};
}
const pixels = (...rows) => rows.flat();

test('a PNG loads as a clamped linear RGBA texture reporting its size and alpha', async t => {
  const {gl, load, fields} = await loader(t);
  const {info} = await load(cgbiPng(2, 2, pixels([10, 20, 30, 255, 40, 50, 60, 255], [70, 80, 90, 255, 100, 110, 120, 255])));
  assert.ok(info);
  const loaded = await fields(info);
  assert.deepEqual([loaded.target, loaded.width, loaded.height, loaded.alpha, loaded.origin, loaded.mipmaps], [GL.Texture2D, 2, 2, 0, 1, 0]);
  assert.equal(gl.uploads.length, 1);
  assert.deepEqual([...gl.uploads[0].bytes.slice(0, 4)], [30, 20, 10, 255]);
  assert.ok(gl.named('_glTexParameteri').some(call => call[2] === GL.MinFilter && call[3] === GL.Linear));
});

test('OriginBottomLeft flips the rows and reports the origin', async t => {
  const {gl, load, fields} = await loader(t);
  const {info} = await load(cgbiPng(1, 2, pixels([0, 0, 255, 255], [255, 0, 0, 255])), 'bottomLeft');
  assert.equal((await fields(info)).origin, 2);
  assert.deepEqual([...gl.uploads[0].bytes], [0, 0, 255, 255, 255, 0, 0, 255]);
});

test('ApplyPremultiplication multiplies colour by alpha and reports the state', async t => {
  const {gl, load, fields} = await loader(t);
  const png = cgbiPng(1, 1, [25, 50, 100, 128]);
  const plain = await load(png), premultiplied = await load(png, 'premultiply');
  assert.equal((await fields(plain.info)).alpha, 1);
  assert.equal((await fields(premultiplied.info)).alpha, 2);
  const [unpremultiplied, premultipliedBytes] = gl.uploads.map(upload => [...upload.bytes]);
  assert.ok(Math.abs(premultipliedBytes[0] - unpremultiplied[0] * 128 / 255) <= 1);
  assert.equal(premultipliedBytes[3], 128);
});

test('GenerateMipmaps generates a chain and reports it, and fails on odd sizes', async t => {
  const {gl, load, fields, send} = await loader(t);
  const good = await load(cgbiPng(2, 2, new Array(16).fill(255)), 'mipmaps');
  const loaded = await fields(good.info);
  assert.deepEqual([loaded.mipmaps, loaded.levels], [1, 2]);
  assert.equal(gl.named('_glGenerateMipmap').length, 1);
  assert.ok(gl.named('_glTexParameteri').some(call => call[2] === GL.MinFilter && call[3] === GL.LinearMipmapLinear));
  const bad = await load(cgbiPng(3, 2, new Array(24).fill(255)), 'mipmaps');
  assert.equal(bad.info, 0);
  assert.equal(await send(bad.error, 'code'), ERROR.Mipmap);
});

test('a PVRTC file uploads its compressed blocks without decoding', async t => {
  const {gl, load, fields} = await loader(t);
  const payload = Array.from({length: 32}, (_, i) => i);
  const {info} = await load(pvr3(8, 8, 3, payload));
  const loaded = await fields(info);
  assert.deepEqual([loaded.width, loaded.height, loaded.alpha, loaded.origin], [8, 8, 1, 1]);
  assert.equal(gl.uploads[0].compressedFormat, GL.Pvrtc4Rgba);
  assert.deepEqual([...gl.uploads[0].bytes], payload);
});

test('loading failures come back as NSErrors in the GLKTextureLoader domain', async t => {
  const {x, values, load, send} = await loader(t);
  const domain = async error => values.text(await send(error, 'domain'));
  const missing = await send(x.cls('GLKTextureLoader'), 'textureWithContentsOfFile:options:error:', await values.str('/nowhere.png'), 0, x.heap.zero(4));
  assert.equal(missing, 0);
  const nil = await load(new Uint8Array(0));
  assert.equal(nil.info, 0);
  assert.equal(await domain(nil.error), 'GLKTextureLoaderErrorDomain');
  assert.equal(await send(nil.error, 'code'), ERROR.InvalidData);
  const url = await send(x.cls('NSURL'), 'URLWithString:', await values.str('http://example.com/a.png'));
  const slot = x.heap.zero(4);
  await send(x.cls('GLKTextureLoader'), 'textureWithContentsOfURL:options:error:', url, 0, slot);
  assert.equal(await send(x.read(slot), 'code'), ERROR.UnknownPath);
});

test('without a current context the synchronous loaders fail with InvalidEAGLContext', async t => {
  const {load, send} = await loader(t, {context: false});
  const {info, error} = await load(cgbiPng(1, 1, [1, 2, 3, 255]));
  assert.equal(info, 0);
  assert.equal(await send(error, 'code'), ERROR.Context);
});

test('an upload that OpenGL rejects reports the GL error and deletes the texture', async t => {
  const {gl, load, send, values} = await loader(t, {errors: [0, 0x0502]});
  const {info, error} = await load(cgbiPng(1, 1, [1, 2, 3, 255]));
  assert.equal(info, 0);
  assert.equal(await send(error, 'code'), 8);
  const userInfo = await send(error, 'userInfo');
  const code = await send(userInfo, 'objectForKey:', await values.str('GLKTextureLoaderGLErrorKey'));
  assert.equal(await send(code, 'intValue'), 0x0502);
  assert.equal(gl.named('_glDeleteTextures').length, 1);
});

test('a six-face strip becomes a cube map and other layouts are rejected', async t => {
  const strip = cgbiPng(1, 6, new Array(24).fill(200)), odd = cgbiPng(1, 2, new Array(8).fill(0));
  const {x, gl, fields, send, values} = await loader(t, {files: new Map([['Payload/Test.app/strip.png', strip], ['Payload/Test.app/odd.png', odd]])});
  const loadCube = async name => {
    const slot = x.heap.zero(4);
    const info = await send(x.cls('GLKTextureLoader'), 'cubeMapWithContentsOfFile:options:error:', await values.str(`Payload/Test.app/${name}`), 0, slot);
    return {info, error: x.read(slot)};
  };
  const {info, error} = await loadCube('strip.png');
  const loaded = await fields(info);
  assert.deepEqual([loaded.target, loaded.width, loaded.height], [GL.Cube, 1, 1]);
  assert.deepEqual(gl.uploads.map(upload => upload.target), [0, 1, 2, 3, 4, 5].map(face => GL.CubeX + face));
  const bad = await loadCube('odd.png');
  assert.equal(bad.info, 0);
  assert.equal(await send(bad.error, 'code'), 9);
});

test('named textures resolve @2x and extension-less names from the bundle', async t => {
  const png = cgbiPng(1, 1, [9, 8, 7, 255]);
  const {x, values, fields, send} = await loader(t, {files: new Map([['Payload/Test.app/hero@2x.png', png]])});
  const slot = x.heap.zero(4);
  const scale = new DataView(new ArrayBuffer(4)); scale.setFloat32(0, 2, true);
  const info = await send(x.cls('GLKTextureLoader'), 'textureWithName:scaleFactor:bundle:options:error:', await values.str('hero'), scale.getUint32(0, true), 0, 0, slot);
  assert.equal((await fields(info)).width, 1);
});
