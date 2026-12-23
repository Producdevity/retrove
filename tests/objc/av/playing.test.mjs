import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MovieFile} from '../../../src/runtime/ios/avfoundation/container/writing/movie-file.ts';
import {pcmEntry} from '../../../src/runtime/ios/avfoundation/container/writing/sound-entry.ts';
import {readMovie} from '../../../src/runtime/ios/avfoundation/container/movie.ts';
import {avFixture, time} from './fixture.mjs';
import {elements} from './browser-element.mjs';

const BGRA = 0x42475241;
afterEach(() => vi.unstubAllGlobals());
async function play(t, files, size, from = async x => x.asset(Object.keys(files)[0])) {
  const {Video, made} = elements(size), blobs = new Map(), create = URL.createObjectURL;
  URL.createObjectURL = blob => { const url = create(blob); blobs.set(url, blob); return url; };
  t.onTestFinished(() => { URL.createObjectURL = create; });
  vi.stubGlobal('HTMLVideoElement', Video);
  const x = await avFixture(t, files, {video: () => new Video()}), asset = await from(x);
  const item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithAsset:', asset), video = made[0];
  await vi.waitFor(() => assert.notEqual(video.src, ''));
  return {x, asset, item, video, blobs};
}
/** Every pixel is as bright as the frame's number at ten frames in a second. */
const stubPictures = () => vi.stubGlobal('OffscreenCanvas', class {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() { let shown; return {canvas: this, setTransform() {}, clearRect() {}, drawImage: source => { shown = Math.floor(source.currentTime * 10 + 1e-3); }, getImageData: (_x, _y, w, h) => ({data: new Uint8ClampedArray(w * h * 4).fill(shown)})}; }
});

test('a video output gives each picture of the element once, at its own time', async t => {
  stubPictures();
  const {x, item, video} = await play(t, {'a.mp4': new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)))}, {width: 32, height: 16});
  const output = await x.send(await x.send(x.cls('AVPlayerItemVideoOutput'), 'alloc'), 'initWithPixelBufferAttributes:', await x.dictionary({PixelFormatType: BGRA}));
  const fresh = () => x.send(output, 'hasNewPixelBufferForItemTime:', ...time(0)), display = x.heap.zero(24);
  const copy = () => x.send(output, 'copyPixelBufferForItemTime:itemTimeForDisplay:', ...time(0), display);
  assert.equal(await fresh(), 0);
  await x.send(item, 'addOutput:', output);
  await x.objc.poll?.();
  await vi.waitFor(async () => assert.equal(await fresh(), 1));
  video.currentTime = 0.33;
  const buffer = await copy();
  assert.equal(await x.f('_CVPixelBufferGetWidth', buffer), 32);
  assert.ok(Math.abs(x.seconds(x.readWords(display, 6)) - 0.3) < 1e-4);
  await x.f('_CVPixelBufferLockBaseAddress', buffer, 1);
  assert.deepEqual(x.get(await x.f('_CVPixelBufferGetBaseAddress', buffer), 4), [3,3,3,3]);
  assert.equal(await fresh(), 0);
  assert.equal(await copy(), 0);
  video.currentTime = 0.45;
  assert.equal(await fresh(), 1);
  const at = x.seconds(await x.structure(output, 'itemTimeForMachAbsoluteTime:', 6, 0, 0));
  assert.ok(Math.abs(at - 0.45) < 1e-6);
});
test('an output can keep the pictures of an item from its layer', async t => {
  const {x, item} = await play(t, {'a.mp4': new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)))}, {width: 32, height: 16});
  const output = await x.send(await x.send(x.cls('AVPlayerItemVideoOutput'), 'alloc'), 'initWithPixelBufferAttributes:', 0);
  await x.send(output, 'setSuppressesPlayerRendering:', 1);
  await x.send(item, 'addOutput:', output);
  assert.equal(await x.send(output, 'suppressesPlayerRendering'), 1);
  assert.deepEqual(await x.list(await x.send(item, 'outputs')), [output]);
});
/** Two sounds of 600 frames of which a player plays one. */
async function choices() {
  const file = new MovieFile('movie', 600);
  for (const [value, language] of [[1000, 'eng'], [2000, 'deu']]) {
    const track = file.addTrack({handler: 'soun', timescale: 600, language}), description = track.describe(pcmEntry({rate: 600, channels: 1})), data = new Uint8Array(new Int16Array(600).fill(value).buffer);
    track.add({data, count: 600, bytes: data.length, duration: 1, shift: 0, key: true, description});
  }
  const bytes = new Uint8Array(await file.finish('video/quicktime').arrayBuffer()), view = new DataView(bytes.buffer);
  for (let at = -1; (at = Buffer.from(bytes).indexOf('tkhd', at + 1)) >= 0;) view.setUint16(at + 4 + 34, 1);
  return bytes;
}
test('another language is chosen from the tracks of a group and mixed into the movie', async t => {
  const {x, asset, item, video, blobs} = await play(t, {'a.mov': await choices()}, {}), {src} = video, [characteristic] = await x.list(await x.send(asset, 'availableMediaCharacteristicsWithMediaSelectionOptions'));
  const group = await x.send(asset, 'mediaSelectionGroupForMediaCharacteristic:', characteristic), options = await x.list(await x.send(group, 'options'));
  assert.equal(await x.send(asset, 'mediaSelectionGroupForMediaCharacteristic:', characteristic), group);
  assert.deepEqual(await Promise.all(options.map(async option => x.text(await x.send(option, 'displayName')))), ['English', 'German']);
  assert.equal(await x.send(item, 'selectedMediaOptionInMediaSelectionGroup:', group), options[0]);
  const list = await x.send(options[1], 'propertyList');
  assert.equal(await x.send(group, 'mediaSelectionOptionWithPropertyList:', list), options[1]);
  await x.send(item, 'selectMediaOption:inMediaSelectionGroup:', options[1], group);
  await vi.waitFor(() => assert.notEqual(video.src, src));
  assert.equal(await x.send(item, 'selectedMediaOptionInMediaSelectionGroup:', group), options[1]);
  const movie = await readMovie(blobs.get(video.src)), at = movie.tracks[0].samples.at[0];
  assert.equal(movie.tracks.length, 1);
  assert.deepEqual([...new Int16Array(await blobs.get(video.src).slice(at, at + 4).arrayBuffer())], [2000, 2000]);
  await x.send(item, 'selectMediaOption:inMediaSelectionGroup:', options[0], group);
  await vi.waitFor(() => assert.equal(video.src, src));
});
test('only media from the network has an access log', async t => {
  const {x, item} = await play(t, {'a.mov': await choices()}, {});
  assert.equal(await x.send(item, 'accessLog'), 0);
  const remote = await x.send(x.cls('AVPlayerItem'), 'playerItemWithURL:', await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('https://media.test/a.m3u8')));
  const events = await x.list(await x.send(await x.send(remote, 'accessLog'), 'events'));
  assert.equal(await x.text(await x.send(events[0], 'URI')), 'https://media.test/a.m3u8');
  assert.equal(await x.send(events[0], 'numberOfStalls') | 0, -1);
  assert.equal(await x.send(events[0], 'serverAddress'), 0);
  assert.equal(await x.send(remote, 'errorLog'), 0);
});
