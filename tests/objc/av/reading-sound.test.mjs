import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {difference, fixture} from '../../audio-signal.mjs';
import {avFixture, float, shorts, time} from './fixture.mjs';

const LPCM = 0x6c70636d, RATE = 22050;
export function wave(channels, frames, sample, rate = RATE) {
  const bytes = new Uint8Array(44 + frames * channels * 2), d = new DataView(bytes.buffer), name = (at, text) => bytes.set(new TextEncoder().encode(text), at);
  name(0,'RIFF'); d.setUint32(4,bytes.length - 8,true); name(8,'WAVEfmt '); d.setUint32(16,16,true); d.setUint16(20,1,true);
  d.setUint16(22,channels,true); d.setUint32(24,rate,true); d.setUint32(28,rate * channels * 2,true); d.setUint16(32,channels * 2,true); d.setUint16(34,16,true);
  name(36,'data'); d.setUint32(40,frames * channels * 2,true);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) d.setInt16(44 + (frame * channels + channel) * 2, sample(frame, channel), true);
  return bytes;
}
const ramp = frame => frame % 20000;
const open = async (t, files, name, settings) => {
  const x = await avFixture(t, files), asset = await x.asset(name), [track] = await x.tracks(asset, 'soun');
  const output = await x.trackOutput(track, settings && await x.dictionary(settings)), reader = await x.reader(asset, output);
  return {x, asset, track, output, reader, status: () => x.send(reader, 'status')};
};

test('a WAVE file is read as the 16-bit frames it holds, timed in its own rate', async t => {
  const {x, reader, output, asset, status} = await open(t, {'a.wav': wave(2, 20000, frame => ramp(frame))}, 'a.wav', {AVFormatIDKey: LPCM});
  assert.equal(await x.send(asset, 'isReadable'), 1);
  assert.equal(await status(), 0);
  assert.equal(await x.send(reader, 'startReading'), 1);
  assert.equal(await status(), 1);
  const samples = await x.drain(output), frames = shorts(samples);
  assert.equal(await status(), 2);
  assert.equal(frames.length, 40000);
  assert.ok(frames.every((value, at) => value === ramp(at >> 1)));
  let position = 0;
  for (const {time: at, count, duration} of samples) {
    assert.ok(Math.abs(at - position / RATE) < 1e-9);
    position += count;
    assert.ok(Math.abs(duration - count / RATE) < 1e-9);
  }
});
test('an AAC track is decoded without its priming and converted to what the settings ask for', async t => {
  const {x, reader, output, status} = await open(t, {'a.m4a': await fixture('stereo.m4a')}, 'a.m4a', {AVFormatIDKey: LPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: 1, AVLinearPCMIsNonInterleaved: 0, AVLinearPCMIsBigEndianKey: 0});
  await x.send(reader, 'startReading');
  const samples = await x.drain(output), bytes = Buffer.concat(samples.map(sample => sample.bytes)), values = new Float32Array(Uint8Array.from(bytes).buffer);
  assert.equal(await status(), 2);
  assert.ok(difference(values, {rate: 44100, channels: 2, from: 2000, to: values.length / 2 - 2000}) < 0.03);
});
test('a time range limits the frames and keeps their times', async t => {
  const {x, reader, output} = await open(t, {'a.wav': wave(1, 22050, ramp)}, 'a.wav', {AVFormatIDKey: LPCM});
  await x.send(reader, 'setTimeRange:', ...time(300), ...time(150));
  assert.equal(x.seconds(await x.structure(reader, 'timeRange', 12)), 0.5);
  await x.send(reader, 'startReading');
  const samples = await x.drain(output), frames = shorts(samples);
  assert.equal(samples[0].time, 0.5);
  assert.equal(frames[0], 11025);
  assert.ok(Math.abs(frames.length - 5512) <= 1);
});
test('big-endian and separate channels are written as asked', async t => {
  const files = {'a.wav': wave(2, 4, (frame, channel) => frame + 1 + channel * 256)};
  const {x, reader, output} = await open(t, files, 'a.wav', {AVFormatIDKey: LPCM, AVLinearPCMIsBigEndianKey: 1, AVLinearPCMIsNonInterleaved: 1});
  await x.send(reader, 'startReading');
  const [{bytes}] = await x.drain(output);
  assert.deepEqual([...bytes], [0,1,0,2,0,3,0,4,1,1,1,2,1,3,1,4]);
});
test('without settings a compressed track hands out its packets', async t => {
  const {x, reader, output} = await open(t, {'a.m4a': await fixture('stereo.m4a')}, 'a.m4a');
  await x.send(reader, 'startReading');
  const samples = await x.drain(output);
  assert.ok(samples.every(({count, bytes}) => count > 0 && bytes.length > count));
  assert.equal(samples[0].time, -1024 / 44100);
});
test('a mix adds tracks up with their volume ramps', async t => {
  const {x, asset, track} = await open(t, {'a.wav': wave(1, 22050, () => 10000)}, 'a.wav', {AVFormatIDKey: LPCM});
  const parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track);
  await x.send(parameters, 'setVolumeRampFromStartVolume:toEndVolume:timeRange:', float(0), float(1), ...time(0), ...time(300));
  await x.send(parameters, 'setVolume:atTime:', float(0.25), ...time(450));
  const mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
  await x.send(mix, 'setInputParameters:', await x.array([parameters]));
  const output = await x.send(x.cls('AVAssetReaderAudioMixOutput'), 'assetReaderAudioMixOutputWithAudioTracks:audioSettings:', await x.array([track]), 0);
  await x.send(output, 'setAudioMix:', mix);
  const reader = await x.reader(asset, output);
  await x.send(reader, 'startReading');
  const frames = shorts(await x.drain(output));
  assert.ok(Math.abs(frames[5512] - 5000) < 40);
  assert.equal(frames[13000], 10000);
  assert.equal(frames[20000], 2500);
});
test('a reader that is cancelled ends its outputs', async t => {
  const {x, reader, output, status} = await open(t, {'a.wav': wave(1, 50000, ramp)}, 'a.wav', {AVFormatIDKey: LPCM});
  await x.send(reader, 'startReading');
  assert.ok(await x.send(output, 'copyNextSampleBuffer'));
  await x.send(reader, 'cancelReading');
  assert.equal(await status(), 4);
  assert.equal(await x.send(output, 'copyNextSampleBuffer'), 0);
});
