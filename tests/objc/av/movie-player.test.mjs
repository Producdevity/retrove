import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {elements} from './browser-element.mjs';
import {FakeChunk, fakeDecoder} from './fake-decoder.mjs';
import {avFixture} from './fixture.mjs';

afterEach(() => vi.unstubAllGlobals());
const double = value => new Uint32Array(Float64Array.of(value).buffer);
const frames = () => readFile(new URL('../../fixtures/frames.mp4', import.meta.url)).then(bytes => new Uint8Array(bytes));

class Canvas {
  constructor(width, height) { Object.assign(this, {width, height}); }
  getContext() { return {canvas: this, setTransform() {}, clearRect() {}, drawImage() {}, getImageData: (_x, _y, width, height) => ({data: new Uint8ClampedArray(width * height * 4)})}; }
}
/** Text tracks as a browser lists them. */
class Tracks extends EventTarget {
  list = [];
  add(kind) {
    const track = Object.assign(new EventTarget(), {kind, mode: 'disabled', activeCues: []});
    this.list.push(track);
    this.dispatchEvent(Object.assign(new Event('addtrack'), {track}));
    return track;
  }
  show(track, ...cues) { track.activeCues = cues; track.dispatchEvent(new Event('cuechange')); }
  [Symbol.iterator]() { return this.list[Symbol.iterator](); }
}
async function movies(t, files = {}, options = {}) {
  const {Video, made} = elements({width: 64, height: 32, duration: 2, ...options});
  class Streaming extends Video { textTracks = new Tracks(); dataset = {}; }
  const x = await avFixture(t, files, {video: () => new Streaming()});
  const player = async url => x.send(await x.send(x.cls('MPMoviePlayerController'), 'alloc'), 'initWithContentURL:', url);
  const remote = async text => x.send(x.cls('NSURL'), 'URLWithString:', await x.str(text));
  const heard = [], center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  const listen = async (name, self) => {
    const cls = x.instance('MovieObserver', [['heard:', x.callback((_self, _selector, note) => { heard.push(note); return 0; })]]);
    x.install({'__objc_classlist': [cls]});
    await x.send(center, 'addObserver:selector:name:object:', await x.send(cls, 'new'), x.sel('heard:'), await x.str(name), self);
  };
  const mode = await x.str('kCFRunLoopDefaultMode'), turn = () => x.f('_CFRunLoopRunInMode', mode, 0, 0, 0);
  return {...x, made, player, remote, listen, heard, turn};
}

test('a movie from Documents plays like one of the app', async t => {
  const x = await movies(t), path = await x.str('/Documents/clip.mp4'), bytes = await frames(), at = x.bytes(...bytes);
  await x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length), 'writeToFile:atomically:', path, 0);
  await x.player(await x.send(x.cls('NSURL'), 'fileURLWithPath:', path));
  assert.match(x.made.at(-1).src, /^blob:/);
});
test('a movie that the app lacks ends at once and was never paused', async t => {
  const x = await movies(t), player = await x.player(await x.url('intro.mp4'));
  await x.listen('MPMoviePlayerPlaybackStateDidChangeNotification', player);
  await x.listen('MPMoviePlayerPlaybackDidFinishNotification', player);
  await x.send(player, 'play');
  assert.equal(await x.send(player, 'playbackState'), 0);
  for (let left = 3; left; left--) await x.objc.pumpMovies();
  assert.deepEqual(await Promise.all(x.heard.map(async note => x.text(await x.send(note, 'name')))), ['MPMoviePlayerPlaybackDidFinishNotification']);
  const reason = await x.send(await x.send(x.heard[0], 'userInfo'), 'objectForKey:', await x.str('MPMoviePlayerPlaybackDidFinishReasonUserInfoKey'));
  assert.equal(await x.send(reason, 'intValue'), 1);
  assert.equal(await x.send(player, 'playbackState'), 0);
});
test('a movie from the network plays from its address and has a log', async t => {
  const x = await movies(t), player = await x.player(await x.remote('https://media.test/a.m3u8'));
  assert.equal(x.made.at(-1).src, 'https://media.test/a.m3u8');
  assert.notEqual(await x.send(player, 'accessLog'), 0);
});
test('metadata of a stream reaches movie players', async t => {
  const x = await movies(t), player = await x.player(await x.remote('https://media.test/a.m3u8')), {textTracks} = x.made.at(-1);
  await x.listen('MPMoviePlayerTimedMetadataUpdatedNotification', player);
  const track = textTracks.add('metadata');
  assert.equal(track.mode, 'hidden');
  assert.equal(await x.send(player, 'timedMetadata'), 0);
  textTracks.show(track, {startTime: 1.5, type: 'org.id3', value: {key: 'TIT2', data: 'Song'}}, {startTime: 1, type: 'unknown', value: {}});
  await x.turn();
  const [item, ...others] = await x.list(await x.send(player, 'timedMetadata'));
  assert.equal(others.length, 0);
  assert.equal(await x.text(await x.send(item, 'value')), 'Song');
  assert.equal(await x.text(await x.send(item, 'keyspace')), 'org.id3');
  assert.equal(x.heard.length, 1);
});
test('metadata of a stream reaches player items', async t => {
  const x = await movies(t), item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithURL:', await x.remote('https://media.test/a.m3u8')), {textTracks} = x.made.at(-1);
  const track = textTracks.add('metadata');
  textTracks.show(track, {startTime: 1.5, type: 'org.id3', value: {key: 'TIT2', data: 'Song'}});
  const mode = await x.str('kCFRunLoopDefaultMode');
  await vi.waitFor(async () => { await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); assert.notEqual(await x.send(item, 'timedMetadata'), 0); });
  const [title] = await x.list(await x.send(item, 'timedMetadata'));
  assert.equal(await x.text(await x.send(title, 'commonKey')), 'title');
  assert.equal(x.seconds(await x.structure(title, 'time', 6)), 1.5);
});
test('thumbnails of a movie arrive one after another until they are cancelled', async t => {
  vi.stubGlobal('VideoDecoder', fakeDecoder()); vi.stubGlobal('EncodedVideoChunk', FakeChunk); vi.stubGlobal('OffscreenCanvas', Canvas);
  const x = await movies(t, {'a.mp4': await frames()}), player = await x.player(await x.url('a.mp4')), name = 'MPMoviePlayerThumbnailImageRequestDidFinishNotification';
  assert.notEqual(await x.send(player, 'thumbnailImageAtTime:timeOption:', ...double(0.5), 1), 0);
  await x.listen(name, player);
  const times = await x.send(x.cls('NSMutableArray'), 'array');
  for (const at of [0.1, 0.4, 9]) await x.send(times, 'addObject:', await x.send(x.cls('NSNumber'), 'numberWithDouble:', ...double(at)));
  await x.send(player, 'requestThumbnailImagesAtTimes:timeOption:', times, 1);
  for (let left = 5; left; left--) await x.turn();
  assert.equal(x.heard.length, 3);
  const found = await Promise.all(x.heard.map(async note => !!await x.send(await x.send(note, 'userInfo'), 'objectForKey:', await x.str('MPMoviePlayerThumbnailImageKey'))));
  assert.deepEqual(found, [true, true, false]);
  await x.send(player, 'requestThumbnailImagesAtTimes:timeOption:', times, 1);
  await x.turn();
  await x.send(player, 'cancelAllThumbnailImageRequests');
  for (let left = 5; left; left--) await x.turn();
  assert.equal(x.heard.length, 4);
});
test('a browser that holds a movie back gives no thumbnail', async t => {
  const x = await movies(t, {'a.mp4': await frames()}, {held: true}), player = await x.player(await x.url('a.mp4'));
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  t.onTestFinished(() => vi.useRealTimers());
  let image;
  void x.send(player, 'thumbnailImageAtTime:timeOption:', ...double(0.5), 1).then(made => { image = made; });
  await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); assert.equal(image, 0); });
});
test('the rectangles of a volume view and of artwork', async t => {
  const x = await movies(t), view = await x.send(await x.send(x.cls('MPVolumeView'), 'alloc'), 'init'), words = values => [...new Uint32Array(Float32Array.from(values).buffer)];
  const floats = list => [...new Float32Array(Uint32Array.from(list).buffer)];
  assert.deepEqual(floats(await x.structure(view, 'volumeSliderRectForBounds:', 4, ...words([1, 2, 100, 20]))), [1, 2, 100, 20]);
  assert.deepEqual(floats(await x.structure(view, 'volumeThumbRectForBounds:volumeSliderRect:value:', 4, ...words([0, 0, 100, 20, 0, 0, 100, 20, 0.5]))), [40, 0, 20, 20]);
  const artwork = await x.send(await x.send(x.cls('MPMediaItemArtwork'), 'alloc'), 'initWithImage:', 0);
  assert.deepEqual(floats(await x.structure(artwork, 'bounds', 4)), [0, 0, 0, 0]);
});
