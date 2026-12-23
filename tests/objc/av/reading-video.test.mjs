import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, time} from './fixture.mjs';
import {FakeChunk, fakeDecoder, openFrames} from './fake-decoder.mjs';

const VIDEO_RANGE = 0x34323076, RATE = 10;
/** Twelve pictures at ten a second, two of them key frames, with pictures that are stored out of order. */
const movie = async () => new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)));
beforeEach(() => { vi.stubGlobal('VideoDecoder', fakeDecoder()); vi.stubGlobal('EncodedVideoChunk', FakeChunk); openFrames.count = 0; });
afterEach(() => vi.unstubAllGlobals());
const open = async (t, settings) => {
  const x = await avFixture(t, {'a.mp4': await movie()}), asset = await x.asset('a.mp4'), [track] = await x.tracks(asset, 'vide');
  const output = await x.trackOutput(track, settings && await x.dictionary(settings));
  return {x, asset, track, output, reader: await x.reader(asset, output)};
};
const close = (left, right) => assert.ok(Math.abs(left - right) < 1e-9, `${left} is not ${right}`);

test('a movie is read as pixel buffers in the order and at the times it shows them', async t => {
  const {x, reader, output} = await open(t, {PixelFormatType: VIDEO_RANGE});
  assert.equal(await x.send(reader, 'startReading'), 1);
  const lumas = [];
  for (let buffer; (buffer = await x.send(output, 'copyNextSampleBuffer')); await x.release(buffer)) {
    const {time: at, duration, image} = await x.sample(buffer);
    close(at, lumas.length / RATE); close(duration, 1 / RATE);
    assert.equal(await x.f('_CVPixelBufferGetPixelFormatType', image) >>> 0, VIDEO_RANGE);
    const planes = await Promise.all([0, 1].map(async plane => x.read(await x.f('_CVPixelBufferGetBaseAddressOfPlane', image, plane)) >>> 0));
    lumas.push(planes[0] & 255);
    assert.equal(planes[1], 0x8c6e8c6e);
  }
  assert.equal(lumas.length, 12);
  assert.equal(new Set(lumas).size, 12);
  assert.equal(await x.send(reader, 'status'), 2);
  assert.equal(openFrames.count, 0);
});
test('a movie with pixels that are not square is read at the size it is stored', async t => {
  vi.stubGlobal('VideoDecoder', fakeDecoder([], {displayWidth: 64}));
  const {x, reader, output} = await open(t, {PixelFormatType: VIDEO_RANGE});
  await x.send(reader, 'startReading');
  const {image} = await x.sample(await x.send(output, 'copyNextSampleBuffer'));
  assert.deepEqual([await x.f('_CVPixelBufferGetWidth', image), await x.f('_CVPixelBufferGetHeight', image)], [32, 16]);
});
test('a range that starts inside a picture shows that picture from the start of the range', async t => {
  const {x, reader, output} = await open(t, {PixelFormatType: VIDEO_RANGE});
  await x.send(reader, 'setTimeRange:', ...time(150), ...time(120));
  await x.send(reader, 'startReading');
  const samples = await x.drain(output);
  assert.deepEqual(samples.map(sample => sample.time.toFixed(3)), ['0.250','0.300','0.400']);
  close(samples[0].duration, 0.05); close(samples[2].duration, 0.05);
});
test('a movie that no browser decodes leaves the reader failed with its error', async t => {
  vi.stubGlobal('VideoDecoder', undefined);
  const {x, reader, output} = await open(t, {PixelFormatType: VIDEO_RANGE});
  await x.send(reader, 'startReading');
  assert.equal(await x.send(output, 'copyNextSampleBuffer'), 0);
  assert.equal(await x.send(reader, 'status'), 3);
  const error = await x.send(reader, 'error');
  assert.equal(await x.send(error, 'code') | 0, -11821);
  assert.equal(await x.text(await x.send(error, 'domain')), 'AVFoundationErrorDomain');
});
test('without settings a movie hands out its samples in decoding order with their format', async t => {
  const {x, reader, output} = await open(t);
  await x.send(reader, 'startReading');
  const stamps = [];
  for (let buffer; (buffer = await x.send(output, 'copyNextSampleBuffer')); await x.release(buffer)) {
    const sample = await x.sample(buffer), format = await x.f('_CMSampleBufferGetFormatDescription', buffer);
    assert.equal(await x.f('_CMFormatDescriptionGetMediaSubType', format) >>> 0, 0x61766331);
    const attachments = await x.f('_CMSampleBufferGetSampleAttachmentsArray', buffer, 0);
    stamps.push([Math.round(sample.time * RATE), !attachments || !(await x.send(await x.send(attachments, 'objectAtIndex:', 0), 'count'))]);
    const atoms = await x.f('_CMFormatDescriptionGetExtension', format, x.constant('kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms'));
    assert.ok(await x.send(await x.send(atoms, 'objectForKey:', await x.str('avcC')), 'length') > 8);
  }
  assert.deepEqual(stamps.map(([at]) => at).sort((a, b) => a - b), [0,1,2,3,4,5,6,7,8,9,10,11]);
  assert.deepEqual(stamps.filter(([, key]) => key).map(([at]) => at), [0, 6]);
  assert.notDeepEqual(stamps.map(([at]) => at), [0,1,2,3,4,5,6,7,8,9,10,11]);
});
