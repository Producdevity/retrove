import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, shorts, time} from './fixture.mjs';
import {wave} from './wave.mjs';

const LPCM = 0x6c70636d, RATE = 600;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
/** An app with two sounds of a second each, whose frames count up from 1000 and from 5000. */
async function start(t, extra = {}) {
  const x = await avFixture(t, {'a.wav': wave(1, 600, frame => 1000 + frame, RATE), 'b.wav': wave(1, 600, frame => 5000 + frame, RATE), ...extra});
  const composition = await x.send(x.cls('AVMutableComposition'), 'composition'), add = async type => x.send(composition, 'addMutableTrackWithMediaType:preferredTrackID:', await x.str(type), 0);
  const [a] = await x.tracks(await x.asset('a.wav'), 'soun'), [b] = await x.tracks(await x.asset('b.wav'), 'soun');
  const insert = (track, source, from, length, at) => x.send(track, 'insertTimeRange:ofTrack:atTime:error:', ...time(from), ...time(length), source, ...time(at), 0);
  const read = async (track, asset = composition) => {
    const output = await x.trackOutput(track, await x.dictionary({AVFormatIDKey: LPCM})), reader = await x.reader(asset, output);
    assert.equal(await x.send(reader, 'startReading'), 1);
    return [...shorts(await x.drain(output))];
  };
  const duration = async pointer => x.seconds(await x.structure(pointer, 'duration', 6));
  return {x, composition, add, a, b, insert, read, duration};
}
const count = (from, length) => Array.from({length}, (_, at) => from + at);

test('parts of files are inserted, moved on and read as one track', async t => {
  const {x, composition, add, a, b, insert, read, duration} = await start(t), track = await add('soun');
  assert.equal(await insert(track, a, 0, 300, 0), 1);
  assert.equal(await insert(track, b, 100, 200, 150), 1);
  near(await duration(composition), 500 / 600);
  assert.deepEqual(await read(track), [...count(1000, 150), ...count(5100, 200), ...count(1150, 150)]);
  const segments = await x.list(await x.send(track, 'segments'));
  assert.equal(segments.length, 3);
  const mapping = await x.structure(segments[1], 'timeMapping', 24);
  assert.deepEqual([0, 6, 12, 18].map(at => x.seconds(mapping.slice(at, at + 6)) * 600), [100, 200, 150, 200]);
  assert.equal(await x.send(segments[1], 'sourceTrackID'), 1);
});
test('ranges are removed, left empty and played at another speed', async t => {
  const {x, composition, add, a, insert, read, duration} = await start(t), track = await add('soun');
  await insert(track, a, 0, 600, 0);
  await x.send(composition, 'removeTimeRange:', ...time(100), ...time(400));
  assert.deepEqual(await read(track), [...count(1000, 100), ...count(1500, 100)]);
  await x.send(track, 'insertEmptyTimeRange:', ...time(100), ...time(50));
  near(await duration(composition), 250 / 600);
  const frames = await read(track);
  assert.deepEqual([frames[99], frames[100]], [1099, 1500]);
  await x.send(composition, 'scaleTimeRange:toDuration:', ...time(0), ...time(250), ...time(500));
  near(await duration(composition), 500 / 600);
});
test('a whole asset fills tracks of its kinds and moves the others on', async t => {
  const {x, composition, add, a, b, insert, read, duration} = await start(t), [first, second] = [await add('soun'), await add('soun')];
  await insert(first, a, 0, 10, 0);
  await insert(second, b, 0, 10, 0);
  const asset = await x.asset('b.wav');
  assert.equal(await x.send(composition, 'insertTimeRange:ofAsset:atTime:error:', ...time(0), ...time(5), asset, ...time(0), 0), 1);
  near(await duration(composition), 15 / 600);
  assert.deepEqual(await read(first), [...count(5000, 5), ...count(1000, 10)]);
  assert.deepEqual((await read(second)).slice(-10), count(5000, 10));
});
test('a copy keeps its tracks when the composition changes, and nested parts are taken over', async t => {
  const {x, composition, add, a, insert, read, duration} = await start(t), track = await add('soun');
  await insert(track, a, 0, 100, 0);
  const copy = await x.send(composition, 'copy'), other = await x.send(x.cls('AVMutableComposition'), 'composition');
  const nested = await x.send(other, 'addMutableTrackWithMediaType:preferredTrackID:', await x.str('soun'), 7);
  await insert(nested, track, 50, 50, 0);
  await x.send(composition, 'removeTimeRange:', ...time(0), ...time(100));
  assert.equal(await duration(composition), 0);
  near(await duration(copy), 100 / 600);
  assert.equal(await x.send(nested, 'trackID'), 7);
  assert.deepEqual(await read(nested, other), count(1050, 50));
  assert.deepEqual(await read((await x.tracks(copy, 'soun'))[0], copy), count(1000, 100));
});
test('segments replace what a track shows unless they leave a gap', async t => {
  const {x, add, read, composition} = await start(t), track = await add('soun');
  const segment = async (from, at, length) => x.send(x.cls('AVCompositionTrackSegment'), 'compositionTrackSegmentWithURL:trackID:sourceTimeRange:targetTimeRange:', await x.url('a.wav'), 1, ...time(from), ...time(length), ...time(at), ...time(length));
  const error = x.heap.zero(4), apart = await x.array([await segment(0, 0, 10), await segment(0, 20, 10)]);
  assert.equal(await x.send(track, 'validateTrackSegments:error:', apart, error), 0);
  assert.equal(await x.send(x.read(error), 'code') | 0, -11824);
  await x.send(track, 'setSegments:', await x.array([await segment(5, 0, 10), await segment(200, 10, 10)]));
  assert.deepEqual(await read(track, composition), [...count(1005, 10), ...count(1200, 10)]);
});
test('pictures of two places are copied into the movie that plays a composition', async t => {
  const movie = await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)), made = [], create = URL.createObjectURL;
  const {x, composition, add, a, insert} = await start(t, {'v.mp4': new Uint8Array(movie)}), track = await add('vide');
  const [v] = await x.tracks(await x.asset('v.mp4'), 'vide');
  await insert(track, v, 420, 180, 0);
  await insert(track, v, 0, 60, 180);
  await insert(await add('soun'), a, 0, 240, 0);
  assert.deepEqual(new Float32Array(new Uint32Array(await x.structure(composition, 'naturalSize', 2)).buffer), Float32Array.of(32, 16));
  URL.createObjectURL = blob => { made.push(blob); return create(blob); };
  t.onTestFinished(() => { URL.createObjectURL = create; });
  await x.send(x.cls('AVPlayerItem'), 'playerItemWithAsset:', composition);
  await vi.waitFor(() => assert.equal(made.length, 1));
  const {readMovie} = await import('../../../src/runtime/ios/avfoundation/container/movie.ts'), written = await readMovie(made[0]);
  const [video, sound] = written.tracks;
  assert.deepEqual(video.edits.map(({start, duration}) => [start / video.timescale, duration / written.timescale].map(value => Math.round(value * 1000) / 1000)), [[0.3, 0.3], [0.8, 0.1]]);
  assert.equal(video.samples.keys.includes(0), true);
  assert.equal(sound.description.name, 'sowt');
  assert.equal(sound.samples.count, 240);
});
