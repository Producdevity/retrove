import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, float, shorts, time} from './fixture.mjs';
import {FakeChunk, fakeDecoder} from './fake-decoder.mjs';
import {fakeEncoder, FakeFrame, openFrames} from './fake-encoder.mjs';
import {fixture} from '../../audio-signal.mjs';
import {wave} from './wave.mjs';

const LPCM = 0x6c70636d, MOVIE = 'com.apple.quicktime-movie', MP4 = 'public.mpeg-4', M4A = 'com.apple.m4a-audio';
const Status = {Unknown: 0, Completed: 3, Failed: 4, Cancelled: 5};
afterEach(() => vi.unstubAllGlobals());
class Canvas { constructor(width, height) { this.width = width; this.height = height; } getContext() { return {canvas: this, fillRect() {}, drawImage() {}, setTransform() {}, clearRect() {}}; } }

async function exporting(t, files) {
  const x = await avFixture(t, files), mode = await x.str('kCFRunLoopDefaultMode'), klass = x.cls('AVAssetExportSession');
  const url = async name => x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str('/Documents/' + name));
  const session = async (asset, preset, name, type) => {
    const made = await x.send(klass, 'exportSessionWithAsset:presetName:', asset, await x.str('AVAssetExportPreset' + preset));
    await x.send(made, 'setOutputURL:', await url(name)); await x.send(made, 'setOutputFileType:', await x.str(type));
    return made;
  };
  const turn = async () => { await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); await new Promise(resolve => setTimeout(resolve, 1)); };
  const run = async made => {
    let calls = 0;
    await x.send(made, 'exportAsynchronouslyWithCompletionHandler:', x.block(() => { calls++; }));
    for (let left = 1000; !calls; left--) { assert.ok(left, 'The export never ended'); await turn(); }
    const error = await x.send(made, 'error');
    return {status: await x.send(made, 'status'), code: error && await x.send(error, 'code') | 0};
  };
  const written = async (name, type, settings) => {
    const asset = await x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', await url(name), 0), [track] = await x.tracks(asset, type), output = await x.trackOutput(track, settings && await x.dictionary(settings));
    await x.send(await x.reader(asset, output), 'startReading');
    return x.drain(output);
  };
  return {...x, klass, session, run, written, turn};
}
const frames = () => readFile(new URL('../../fixtures/frames.mp4', import.meta.url)).then(bytes => new Uint8Array(bytes));
const quarter = async (x, asset) => {
  const [track] = await x.tracks(asset, 'soun'), one = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track), mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
  await x.send(one, 'setVolume:atTime:', float(0.25), ...time(0));
  await x.send(mix, 'setInputParameters:', await x.send(x.cls('NSArray'), 'arrayWithObject:', one));
  return mix;
};

test('AAC is copied into a sound file and keeps the frames of a time range', async t => {
  const x = await exporting(t, {'a.m4a': await fixture('stereo.m4a')}), asset = await x.asset('a.m4a'), made = await x.session(asset, 'AppleM4A', 'out.m4a', M4A);
  await x.send(made, 'setTimeRange:', ...time(150), ...time(300));
  assert.deepEqual(await x.run(made), {status: Status.Completed, code: 0});
  const settings = {AVFormatIDKey: LPCM}, all = shorts(await x.drain(await (async () => { const [track] = await x.tracks(asset, 'soun'), output = await x.trackOutput(track, await x.dictionary(settings)); await x.send(await x.reader(asset, output), 'startReading'); return output; })()));
  const cut = shorts(await x.written('out.m4a', 'soun', settings)), channels = 2, rate = 44100;
  assert.equal(cut.length, channels * rate / 2);
  for (let at = 4096; at < cut.length - 4096; at += 501) assert.ok(Math.abs(cut[at] - all[at + channels * rate / 4]) <= 1);
});
test('mixed sound goes uncompressed into a QuickTime file, and an MPEG-4 file fails without an encoder', async t => {
  const x = await exporting(t, {'a.wav': wave(1, 9000, frame => frame)}), asset = await x.asset('a.wav'), made = await x.session(asset, 'HighestQuality', 'out.mov', MOVIE);
  await x.send(made, 'setAudioMix:', await quarter(x, asset));
  assert.deepEqual(await x.run(made), {status: Status.Completed, code: 0});
  const heard = shorts(await x.written('out.mov', 'soun', {AVFormatIDKey: LPCM}));
  assert.equal(heard.length, 9000);
  assert.ok(heard.every((value, at) => Math.abs(value - at / 4) <= 1));
  assert.deepEqual(await x.run(await x.session(asset, 'HighestQuality', 'out.mp4', MP4)), {status: Status.Failed, code: -11834});
});
test('passthrough copies the pictures of a time range', async t => {
  const x = await exporting(t, {'a.mp4': await frames()}), asset = await x.asset('a.mp4'), made = await x.session(asset, 'Passthrough', 'out.mp4', MP4);
  await x.send(made, 'setTimeRange:', ...time(120), ...time(360));
  assert.deepEqual(await x.run(made), {status: Status.Completed, code: 0});
  vi.stubGlobal('VideoDecoder', fakeDecoder()); vi.stubGlobal('EncodedVideoChunk', FakeChunk);
  const samples = await x.written('out.mp4', 'vide', {PixelFormatType: 0x34323076});
  assert.deepEqual(samples.map(({time: at}) => Math.round(at * 10)), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(await x.run(await x.session(asset, 'Passthrough', 'out.mp4', MP4)), {status: Status.Failed, code: -11823});
});
test('other presets decode the pictures and encode them in the size of the preset', async t => {
  const {Encoder, made: encoders} = fakeEncoder();
  for (const [name, value] of Object.entries({VideoEncoder: Encoder, VideoFrame: FakeFrame, OffscreenCanvas: Canvas, VideoDecoder: fakeDecoder(), EncodedVideoChunk: FakeChunk})) vi.stubGlobal(name, value);
  const x = await exporting(t, {'a.mp4': await frames()}), asset = await x.asset('a.mp4'), made = await x.session(asset, 'LowQuality', 'out.mp4', MP4);
  const presets = await Promise.all((await x.list(await x.send(x.klass, 'exportPresetsCompatibleWithAsset:', asset))).map(name => x.text(name)));
  assert.ok(presets.includes('AVAssetExportPreset640x480') && !presets.includes('AVAssetExportPresetAppleM4A'));
  assert.deepEqual(await x.run(made), {status: Status.Completed, code: 0});
  const {width, height, bitrate} = encoders[0].config;
  assert.ok(width <= 192 && height <= 144 && bitrate === 128000);
  assert.equal(openFrames.count, 0);
  const samples = await x.written('out.mp4', 'vide');
  assert.equal(samples.length, 12);
  assert.ok(Math.abs(samples[11].time - 1.1) < 1e-4);
});
test('a cancelled export leaves no file, and wrong use raises', async t => {
  const x = await exporting(t, {'a.wav': wave(1, 9000, frame => frame)}), asset = await x.asset('a.wav');
  assert.equal(await x.send(x.klass, 'exportSessionWithAsset:presetName:', asset, await x.str('Best')), 0);
  const made = await x.session(asset, 'MediumQuality', 'out.mov', MOVIE);
  await assert.rejects(async () => x.send(made, 'setOutputFileType:', await x.str(M4A)), /Invalid output file type/);
  let calls = 0;
  await x.send(made, 'exportAsynchronouslyWithCompletionHandler:', x.block(() => { calls++; }));
  await x.send(made, 'cancelExport');
  for (let left = 1000; !calls; left--) { assert.ok(left); await x.turn(); }
  assert.equal(await x.send(made, 'status'), Status.Cancelled);
  assert.equal(await x.send(await x.send(x.cls('NSFileManager'), 'defaultManager'), 'fileExistsAtPath:', await x.str('/Documents/out.mov')), 0);
  const empty = await x.send(x.klass, 'exportSessionWithAsset:presetName:', asset, await x.str('AVAssetExportPresetMediumQuality'));
  await assert.rejects(async () => x.send(empty, 'exportAsynchronouslyWithCompletionHandler:', 0), /Invalid output URL/);
});
test('the settings assistant gives settings that an input takes', async t => {
  const x = await exporting(t, {}), helper = await x.send(x.cls('AVOutputSettingsAssistant'), 'outputSettingsAssistantWithPreset:', await x.str('AVOutputSettingsPreset1280x720'));
  const settings = await x.send(helper, 'videoSettings'), width = await x.send(settings, 'objectForKey:', await x.str('AVVideoWidthKey'));
  assert.equal(await x.send(width, 'intValue'), 1280);
  assert.notEqual(await x.send(x.cls('AVAssetWriterInput'), 'assetWriterInputWithMediaType:outputSettings:', await x.str('vide'), settings), 0);
  assert.notEqual(await x.send(x.cls('AVAssetWriterInput'), 'assetWriterInputWithMediaType:outputSettings:', await x.str('soun'), await x.send(helper, 'audioSettings')), 0);
});
