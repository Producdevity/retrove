import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {difference, fixture} from '../../audio-signal.mjs';
import {avFixture, float, shorts, time} from './fixture.mjs';
import {wave} from './wave.mjs';

const LPCM = 0x6c70636d, RATE = 22050;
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
test('a processing tap changes the sound of its track before the mix', async t => {
  const {x, asset, track} = await open(t, {'a.wav': wave(1, 10000, () => 10000)}, 'a.wav', {AVFormatIDKey: LPCM}), calls = [];
  const prepare = x.callback((_tap, frames) => { calls.push(['prepare', frames]); return 0; }), unprepare = x.callback(() => { calls.push(['unprepare']); return 0; });
  const process = x.callback(async (tap, frames, flags, list, made) => {
    calls.push([frames, flags]);
    assert.equal(await x.f('_MTAudioProcessingTapGetSourceAudio', tap, frames, list, 0, 0, made), 0);
    const data = x.read(list + 12), sound = new Float32Array(x.cpu.read(data, frames * 4).slice().buffer);
    x.cpu.write(data, new Uint8Array(sound.map(value => value / 2).buffer));
    return 0;
  });
  const tap = await x.create('_MTAudioProcessingTapCreate', 0, x.words(0, 0, 0, 0, prepare, unprepare, process), 1);
  const parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track), mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
  await x.send(parameters, 'setAudioTapProcessor:', tap);
  await x.send(mix, 'setInputParameters:', await x.array([parameters]));
  const output = await x.send(x.cls('AVAssetReaderAudioMixOutput'), 'assetReaderAudioMixOutputWithAudioTracks:audioSettings:', await x.array([track]), 0);
  await x.send(output, 'setAudioMix:', mix);
  await x.send(await x.reader(asset, output), 'startReading');
  const frames = shorts(await x.drain(output));
  assert.equal(frames.length, 10000);
  assert.ok(frames.every(value => value === 5000));
  assert.deepEqual(calls, [['prepare', 4096], [4096, 0x100], [4096, 0], [1808, 0x200], ['unprepare']]);
});
test('a reader that is cancelled ends its outputs', async t => {
  const {x, reader, output, status} = await open(t, {'a.wav': wave(1, 50000, ramp)}, 'a.wav', {AVFormatIDKey: LPCM});
  await x.send(reader, 'startReading');
  assert.ok(await x.send(output, 'copyNextSampleBuffer'));
  await x.send(reader, 'cancelReading');
  assert.equal(await status(), 4);
  assert.equal(await x.send(output, 'copyNextSampleBuffer'), 0);
});
test('a reader that is cancelled during a tap ends the tap after its callback', async t => {
  const {x, asset, track} = await open(t, {'a.wav': wave(1, 10000, () => 10000)}, 'a.wav', {AVFormatIDKey: LPCM}), calls = [];
  let reader;
  const unprepare = x.callback(() => { calls.push('unprepare'); return 0; });
  const process = x.callback(async () => { calls.push('process'); await x.send(reader, 'cancelReading'); calls.push('processed'); return 0; });
  const tap = await x.create('_MTAudioProcessingTapCreate', 0, x.words(0, 0, 0, 0, 0, unprepare, process), 1);
  const parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track), mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
  await x.send(parameters, 'setAudioTapProcessor:', tap);
  await x.send(mix, 'setInputParameters:', await x.array([parameters]));
  const output = await x.send(x.cls('AVAssetReaderAudioMixOutput'), 'assetReaderAudioMixOutputWithAudioTracks:audioSettings:', await x.array([track]), 0);
  await x.send(output, 'setAudioMix:', mix);
  reader = await x.reader(asset, output);
  await x.send(reader, 'startReading');
  assert.equal(await x.send(output, 'copyNextSampleBuffer'), 0);
  assert.equal(calls.at(-1), 'unprepare');
  assert.equal(calls.indexOf('unprepare'), calls.length - 1);
});
test('a reader without outputs is done at once', async t => {
  const {x, asset} = await open(t, {'a.wav': wave(1, 100, ramp)}, 'a.wav', {AVFormatIDKey: LPCM}), empty = await x.reader(asset);
  assert.equal(await x.send(empty, 'startReading'), 1);
  assert.equal(await x.send(empty, 'status'), 2);
});
test('a reader that is cancelled before it starts cannot start', async t => {
  const {x, reader, status} = await open(t, {'a.wav': wave(1, 100, ramp)}, 'a.wav', {AVFormatIDKey: LPCM});
  await x.send(reader, 'cancelReading');
  assert.equal(await status(), 4);
  await assert.rejects(async () => x.send(reader, 'startReading'));
  assert.equal(await status(), 4);
});
