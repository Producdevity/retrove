import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AacEncoder} from '../../../src/runtime/ios/avfoundation/writing/aac-encoder.ts';
import {PictureEncoder} from '../../../src/runtime/ios/avfoundation/writing/picture-encoder.ts';
import {pictureSettings} from '../../../src/runtime/ios/avfoundation/settings/picture-settings.ts';
import {TrackFile} from '../../../src/runtime/ios/avfoundation/container/writing/movie-file.ts';
import {TimedSamples} from '../../../src/runtime/ios/avfoundation/container/writing/timed-samples.ts';
import {readMovie} from '../../../src/runtime/ios/avfoundation/container/movie.ts';
import {decoderFrames} from '../../../src/runtime/ios/avfoundation/frames/decoder-frames.ts';
import {FakeChunk, fakeDecoder} from './fake-decoder.mjs';
import {fakeEncoder, FakeFrame} from './fake-encoder.mjs';

const LONG = 10_000, TRIAL = 1500, SIZE = {width: 32, height: 16}, HIGH = '6400', MAIN = '4d40', BASELINE = '42e0';
const profile = ({config}) => config.codec.slice(5, 9);
beforeEach(() => { vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}); vi.stubGlobal('VideoFrame', FakeFrame); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
/** What a promise comes to within some time, or 'still waiting'. */
async function within(promise, time = LONG) {
  let outcome = 'still waiting';
  promise.then(value => { outcome = value; }, error => { outcome = error; });
  await vi.advanceTimersByTimeAsync(time);
  return outcome;
}
const samples = () => new TimedSamples(new TrackFile({handler: 'vide', timescale: 600, ...SIZE}));
const at = value => ({value: BigInt(value), timescale: 600, epoch: 0n, flags: 1});
const frame = value => new FakeFrame(undefined, {timestamp: value});

test('a codec counts only once it has put out a picture, and the answer is kept for its profile', async () => {
  const {Encoder, tried} = fakeEncoder({silent: encoder => profile(encoder) !== BASELINE});
  vi.stubGlobal('VideoEncoder', Encoder);
  for (const wanted of ['High', 'Main', 'Baseline']) {
    const config = await within(PictureEncoder.configuration(pictureSettings(SIZE, {profile: wanted})));
    assert.equal(config.codec, `avc1.${BASELINE}1e`);
  }
  assert.equal((await within(PictureEncoder.configuration(pictureSettings({width: 1920, height: 1080}, {profile: 'High'})), 0)).codec, `avc1.${BASELINE}28`);
  assert.deepEqual(tried.map(profile), [HIGH, MAIN, BASELINE]);
  assert.ok(tried.every(({state}) => state === 'closed'));
});
test('a profile that answers only a flush after one picture is not used, and two of them take no longer than one', async () => {
  const {Encoder, made, tried} = fakeEncoder({needs: encoder => profile(encoder) === BASELINE ? 1 : Infinity}), kept = samples();
  vi.stubGlobal('VideoEncoder', Encoder);
  const opened = PictureEncoder.open(pictureSettings(SIZE, {profile: 'High'}), kept), encoder = await within(opened, TRIAL);
  assert.equal(profile(made[0]), BASELINE);
  assert.ok(tried.every(({state}) => state === 'closed'));
  for (let picture = 0; picture < 20; picture++) await encoder.encode(frame(picture), at(picture));
  await within(encoder.finish(), 0);
  assert.equal(kept.bytes, 80);
});
test('an encoder may keep back only as many pictures as a writer lets wait', async () => {
  for (const [needs, codec] of [[6, HIGH], [7, BASELINE]]) {
    const {Encoder} = fakeEncoder({needs: encoder => profile(encoder) === BASELINE ? 1 : needs});
    vi.stubGlobal('VideoEncoder', Encoder);
    assert.equal((await within(PictureEncoder.configuration(pictureSettings(SIZE, {profile: 'High'})))).codec, `avc1.${codec}1e`);
  }
});
test('a browser whose encoders are all silent has none', async () => {
  const {Encoder} = fakeEncoder({silent: () => true});
  vi.stubGlobal('VideoEncoder', Encoder);
  const error = await within(PictureEncoder.open(pictureSettings(SIZE), samples()));
  assert.equal(error.code, -11834);
});
test('an encoder that falls silent later ends the export and the wait for room', async () => {
  const {Encoder} = fakeEncoder({silent: ({trial}) => !trial});
  vi.stubGlobal('VideoEncoder', Encoder);
  const encoder = await within(PictureEncoder.open(pictureSettings(SIZE), samples()));
  for (let picture = 0; encoder.ready; picture++) await encoder.encode(frame(picture), at(picture));
  const error = await within(encoder.encode(frame(100), at(100)));
  assert.match(error.message, /does not answer/);
  assert.equal(encoder.ready, true);

  const ending = await within(PictureEncoder.open(pictureSettings(SIZE), samples()));
  await ending.encode(frame(0), at(0));
  assert.match((await within(ending.finish())).message, /does not answer/);
});
test('an encoder that waits for more pictures is not taken for a silent one', async () => {
  const {Encoder, made} = fakeEncoder({held: true}), kept = samples();
  vi.stubGlobal('VideoEncoder', Encoder);
  const encoder = await within(PictureEncoder.open(pictureSettings(SIZE), kept));
  await encoder.encode(frame(0), at(0));
  await vi.advanceTimersByTimeAsync(LONG);
  await encoder.encode(frame(1), at(1));
  made[0].release();
  await within(encoder.finish());
  assert.equal(kept.bytes, 8);
});
test('all pictures are enough where flush() never ends', async () => {
  const {Encoder} = fakeEncoder({unending: true}), kept = samples();
  vi.stubGlobal('VideoEncoder', Encoder);
  const encoder = await within(PictureEncoder.open(pictureSettings(SIZE), kept));
  await encoder.encode(frame(0), at(0));
  assert.equal(await within(encoder.finish(), 0), undefined);
  assert.equal(kept.bytes, 4);
});
test('an AAC encoder that never ends is none', async () => {
  vi.stubGlobal('AudioData', class { close() {} });
  const settings = {rate: 44100, channels: 2, bitRate: 128000};
  for (const [silent, wanted] of [[false, 'mp4a.40.2'], [true, undefined]]) {
    vi.stubGlobal('AudioEncoder', class {
      state = 'unconfigured';
      static isConfigSupported = async config => ({supported: true, config});
      constructor({output}) { this.output = output; }
      configure() { this.state = 'configured'; } encode() {} close() { this.state = 'closed'; }
      async flush() { if (silent) await new Promise(() => {}); this.output(); }
    });
    assert.equal((await within(AacEncoder.configuration(settings)))?.codec, wanted);
  }
});
test('a decoder that never answers fails', async () => {
  const Decoder = fakeDecoder();
  vi.stubGlobal('EncodedVideoChunk', FakeChunk);
  vi.stubGlobal('VideoDecoder', class extends Decoder { decodeQueueSize = 9; decode() {} async flush() { await new Promise(() => {}); } });
  const movie = await readMovie(new Blob([await readFile(new URL('../../fixtures/frames.mp4', import.meta.url))]));
  const cursor = (await decoderFrames(movie, movie.tracks[0])).open(0), error = await within(cursor.next());
  assert.equal(error.code, -11821);
  assert.match(error.message, /does not answer/);
});
