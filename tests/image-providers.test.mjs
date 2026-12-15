import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fileProviders} from '../src/runtime/graphics/core-graphics/file-providers.ts';
import {encodedImageImports} from '../src/runtime/graphics/core-graphics/encoded-images.ts';

const args = (...words) => i => words[i] ?? 0;
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1), JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1);
test('file URLs open as providers and decode only as the format they hold', async () => {
  let next = 0; const decoded = [], created = [];
  const files = fileProviders({
    allocate: () => next += 4, free: () => {}, cString: () => '/c.png', dataBytes: p => p === 900 ? JPEG : undefined,
    urlPath: async url => ({1:'/a.png', 2:'/b.jpg', 3:'/missing'})[url] ?? null,
    readFile: async path => ({'/a.png':PNG, '/b.jpg':JPEG, '/c.png':PNG})[path],
  });
  const images = encodedImageImports({
    bytes: files.bytes,
    decode: async bytes => { decoded.push(bytes); return bytes.length === 5 ? {width:2, height:1, rgba:new Uint8ClampedArray(8)} : undefined; },
    create: image => { created.push(image); return 77; },
  });
  const open = url => files.imports._CGDataProviderCreateWithURL(args(url));
  const png = await open(1), jpeg = await open(2);
  assert.ok(png && jpeg); assert.equal(await open(3), 0); assert.equal(await open(9), 0); assert.equal(await open(0), 0);
  assert.equal(await images._CGImageCreateWithPNGDataProvider(args(png)), 77);
  assert.equal(await images._CGImageCreateWithJPEGDataProvider(args(jpeg)), 77);
  assert.equal(await images._CGImageCreateWithJPEGDataProvider(args(900)), 77);
  assert.equal(await images._CGImageCreateWithPNGDataProvider(args(jpeg)), 0);
  assert.equal(await images._CGImageCreateWithPNGDataProvider(args(0)), 0);
  assert.deepEqual(decoded, [PNG, JPEG, JPEG]); assert.equal(created.length, 3);
  assert.deepEqual(files.bytes(await files.imports._CGDataProviderCreateWithFilename(args(5))), PNG);
});
