import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readMovie} from '../../../src/runtime/ios/avfoundation/container/movie.ts';
import {avFixture, float, time} from './fixture.mjs';
import {elements} from './browser-element.mjs';
import {wave} from './wave.mjs';

const RATE = 600;
async function open(t, phone) {
  const {Video, made: videos} = elements({phone}), blobs = new Map(), create = URL.createObjectURL;
  URL.createObjectURL = blob => { const url = create(blob); blobs.set(url, blob); return url; };
  t.onTestFinished(() => { URL.createObjectURL = create; });
  const x = await avFixture(t, {'a.wav': wave(1, 600, () => 8000, RATE)}, {video: () => new Video()});
  const asset = await x.asset('a.wav'), item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithAsset:', asset), video = videos[0];
  await vi.waitFor(() => assert.notEqual(video.src, ''));
  const mix = async (...calls) => {
    const parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', (await x.tracks(asset, 'soun'))[0]), made = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
    for (const [selector, ...args] of calls) await x.send(parameters, selector, ...args);
    await x.send(made, 'setInputParameters:', await x.array([parameters]));
    await x.send(item, 'setAudioMix:', made);
  };
  return {x, item, video, blobs, mix};
}
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
const samples = async blob => {
  const [track] = (await readMovie(blob)).tracks, at = track.samples.at[0], bytes = await blob.slice(at, at + track.samples.count * 2).arrayBuffer();
  return new Int16Array(bytes);
};

test('one volume for all sound is the volume of the element', async t => {
  const {video, mix} = await open(t, false), {src} = video;
  await mix(['setVolume:atTime:', float(0.5), ...time(0)]);
  await vi.waitFor(() => assert.equal(video.volume, 0.5));
  assert.equal(video.src, src);
});
test('a ramp is mixed into a movie that goes on at the same time, and goes away with the mix', async t => {
  const {x, item, video, blobs, mix} = await open(t, false), {src} = video;
  video.currentTime = 0.4;
  await mix(['setVolumeRampFromStartVolume:toEndVolume:timeRange:', float(0), float(1), ...time(0), ...time(600)]);
  await vi.waitFor(() => assert.notEqual(video.src, src));
  assert.equal(video.currentTime, 0.4);
  const frames = await samples(blobs.get(video.src));
  assert.equal(frames.length, 600);
  assert.ok(frames[10] < 200 && Math.abs(frames[300] - 4000) < 800 && frames[590] > 7000);
  await x.send(item, 'setAudioMix:', 0);
  await vi.waitFor(() => assert.equal(video.src, src));
});
test('a phone, which cannot set volumes, gets a movie mixed at the volume', async t => {
  const {video, blobs, mix} = await open(t, true), {src} = video;
  await mix(['setVolume:atTime:', float(1), ...time(0)]);
  await settle();
  assert.equal(video.src, src);
  await mix(['setVolume:atTime:', float(0.25), ...time(0)]);
  await vi.waitFor(() => assert.notEqual(video.src, src));
  assert.ok((await samples(blobs.get(video.src))).every(value => value === 2000));
});
