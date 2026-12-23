import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, shorts, time} from './fixture.mjs';
import {fakeEncoder, FakeFrame, openFrames} from './fake-encoder.mjs';
import {wave} from './wave.mjs';

const LPCM = 0x6c70636d, BGRA = 0x42475241, MOVIE = 'com.apple.quicktime-movie', MP4 = 'public.mpeg-4';
const Status = {Unknown: 0, Writing: 1, Completed: 2, Failed: 3, Cancelled: 4};
const PCM = {AVFormatIDKey: LPCM, AVSampleRateKey: 22050, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: 0, AVLinearPCMIsBigEndianKey: 0, AVLinearPCMIsNonInterleaved: 0};
afterEach(() => vi.unstubAllGlobals());

async function writing(t, files = {}) {
  const x = await avFixture(t, files), path = name => x.str('/Documents/' + name), mode = await x.str('kCFRunLoopDefaultMode');
  const url = async name => x.send(x.cls('NSURL'), 'fileURLWithPath:', await path(name));
  const writer = async (name, type) => x.send(x.cls('AVAssetWriter'), 'assetWriterWithURL:fileType:error:', await url(name), await x.str(type), 0);
  const input = async (type, settings) => x.send(x.cls('AVAssetWriterInput'), 'assetWriterInputWithMediaType:outputSettings:', await x.str(type), settings && await x.dictionary(settings));
  const written = async name => x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', await url(name), 0);
  const code = async owner => { const error = await x.send(owner, 'error'); return error && await x.send(error, 'code') | 0; };
  const turn = async () => { await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); await new Promise(resolve => setTimeout(resolve, 1)); };
  const until = async done => { for (let left = 500; !await done(); left--) { assert.ok(left, 'It never happened'); await turn(); } };
  const start = async (made, ...inputs) => { for (const added of inputs) await x.send(made, 'addInput:', added); const started = await x.send(made, 'startWriting'); if (started) await x.send(made, 'startSessionAtSourceTime:', ...time(0)); return started; };
  const pixels = async () => { const out = x.heap.zero(4); await x.f('_CVPixelBufferCreate', 0, 32, 16, BGRA, 0, out); return x.read(out); };
  const h264 = {AVVideoCodecKey: Promise.resolve(x.str('avc1')), AVVideoWidthKey: 32, AVVideoHeightKey: 16};
  const adaptor = async (owner, attributes = {PixelFormatType: BGRA}) => x.send(x.cls('AVAssetWriterInputPixelBufferAdaptor'), 'assetWriterInputPixelBufferAdaptorWithAssetWriterInput:sourcePixelBufferAttributes:', owner, await x.dictionary(attributes));
  return {...x, x, writer, input, written, code, turn, until, start, pixels, h264, adaptor, status: owner => x.send(owner, 'status')};
}
/** Hands the samples of a track to an input. */
async function copy(w, name, type, input, settings) {
  const asset = await w.asset(name), [track] = await w.tracks(asset, type), output = await w.trackOutput(track, settings && await w.dictionary(settings));
  await w.send(await w.reader(asset, output), 'startReading');
  for (let buffer; (buffer = await w.send(output, 'copyNextSampleBuffer')); await w.release(buffer)) assert.equal(await w.send(input, 'appendSampleBuffer:', buffer), 1);
}
async function readBack(w, name, type, settings) {
  const asset = await w.written(name), [track] = await w.tracks(asset, type), output = await w.trackOutput(track, settings && await w.dictionary(settings));
  assert.equal(await w.send(await w.reader(asset, output), 'startReading'), 1);
  return w.drain(output);
}
const ramp = wave(1, 9000, frame => frame);

for (const [name, type] of [['a.wav', 'com.microsoft.waveform-audio'], ['a.caf', 'com.apple.coreaudio-format'], ['a.mov', MOVIE]])
  test(`uncompressed sound is written to ${name} frame by frame`, async t => {
    const w = await writing(t, {'in.wav': ramp}), made = await w.writer(name, type), input = await w.input('soun', PCM);
    assert.equal(await w.send(made, 'canAddInput:', input), 1);
    assert.equal(await w.start(made, input), 1);
    await copy(w, 'in.wav', 'soun', input, {AVFormatIDKey: LPCM});
    assert.equal(await w.send(made, 'finishWriting'), 1);
    assert.equal(await w.status(made), Status.Completed);
    const frames = shorts(await readBack(w, name, 'soun', {AVFormatIDKey: LPCM}));
    assert.equal(frames.length, 9000);
    assert.ok(frames.every((value, at) => value === at));
  });
test('sound is brought to the rate and the channels of the settings', async t => {
  const w = await writing(t, {'in.wav': ramp}), made = await w.writer('a.mov', MOVIE), input = await w.input('soun', {...PCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2});
  await w.start(made, input);
  await copy(w, 'in.wav', 'soun', input, {AVFormatIDKey: LPCM});
  assert.equal(await w.send(made, 'finishWriting'), 1);
  const frames = shorts(await readBack(w, 'a.mov', 'soun', {AVFormatIDKey: LPCM}));
  assert.ok(Math.abs(frames.length - 36000) <= 4);
  // A frame of the source is two of the file, and both channels are the same.
  for (const at of [100, 9001, 30000]) assert.ok(Math.abs(frames[at] - Math.floor(at / 2) / 2) <= 1);
});
test('compressed samples are copied with their order, times and key frames', async t => {
  const movie = new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)));
  const w = await writing(t, {'in.mp4': movie}), made = await w.writer('a.mp4', MP4), input = await w.input('vide', 0);
  await w.send(made, 'setShouldOptimizeForNetworkUse:', 1);
  await w.start(made, input);
  await copy(w, 'in.mp4', 'vide', input);
  assert.equal(await w.send(made, 'finishWriting'), 1);
  const asset = await w.asset('in.mp4'), [track] = await w.tracks(asset, 'vide'), output = await w.trackOutput(track);
  await w.send(await w.reader(asset, output), 'startReading');
  const before = await w.drain(output), after = await readBack(w, 'a.mp4', 'vide');
  assert.equal(after.length, before.length);
  after.forEach((sample, at) => { assert.ok(Math.abs(sample.time - before[at].time) < 1e-4); assert.deepEqual(sample.bytes, before[at].bytes); });
});
test('pictures are encoded, and an input says when the encoder is behind', async t => {
  const {Encoder, made: encoders} = fakeEncoder({held: true});
  vi.stubGlobal('VideoEncoder', Encoder); vi.stubGlobal('VideoFrame', FakeFrame);
  const w = await writing(t), made = await w.writer('a.mov', MOVIE), input = await w.input('vide', w.h264), adaptor = await w.adaptor(input);
  assert.equal(await w.send(adaptor, 'pixelBufferPool'), 0);
  assert.equal(await w.send(input, 'isReadyForMoreMediaData'), 0);
  assert.equal(await w.start(made, input), 1);
  const [encoder] = encoders, image = await w.pixels();
  assert.equal(encoder.config.codec, 'avc1.4d401e');
  assert.notEqual(await w.send(adaptor, 'pixelBufferPool'), 0);
  let count = 0;
  const append = async () => assert.equal(await w.send(adaptor, 'appendPixelBuffer:withPresentationTime:', image, ...time(60 * count++)), 1);
  while (await w.send(input, 'isReadyForMoreMediaData')) await append();
  assert.equal(count, 6);
  encoder.release();
  await w.until(() => w.send(input, 'isReadyForMoreMediaData'));
  await append();
  assert.equal(await w.send(made, 'finishWriting'), 1);
  assert.equal(openFrames.count, 0);
  const samples = await readBack(w, 'a.mov', 'vide');
  assert.deepEqual(samples.map(({time: at}) => Math.round(at * 1000)), [0, 100, 200, 300, 400, 500, 600]);
  assert.deepEqual(samples.map(({bytes}) => bytes[0]), [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(Math.abs(samples[3].duration - 0.1) < 1e-9);
});
test('samples go in while an observer of the append before still runs', async t => {
  const {Encoder, made: encoders} = fakeEncoder({held: true});
  vi.stubGlobal('VideoEncoder', Encoder); vi.stubGlobal('VideoFrame', FakeFrame);
  const w = await writing(t), made = await w.writer('a.mov', MOVIE), input = await w.input('vide', w.h264), adaptor = await w.adaptor(input);
  await w.start(made, input);
  const image = await w.pixels(), results = [];
  let count = 0;
  const append = async () => results.push(await w.send(adaptor, 'appendPixelBuffer:withPresentationTime:', image, ...time(60 * count++)));
  const watcher = w.x.instance('Watcher', [['observeValueForKeyPath:ofObject:change:context:', w.callback(async () => { encoders[0].release(); if (count === 6) await append(); return 0; })]]);
  w.x.install({'__objc_classlist': [watcher]});
  const observer = await w.send(watcher, 'new');
  await w.send(input, 'addObserver:forKeyPath:options:context:', observer, await w.str('readyForMoreMediaData'), 0, 0);
  while (count < 6) await append();
  await w.send(input, 'removeObserver:forKeyPath:', observer, await w.str('readyForMoreMediaData'));
  assert.deepEqual(results, new Array(7).fill(1));
});
test('the block of an input runs until the input is finished', async t => {
  const w = await writing(t, {'in.wav': ramp}), made = await w.writer('a.wav', 'com.microsoft.waveform-audio'), input = await w.input('soun', PCM);
  const asset = await w.asset('in.wav'), [track] = await w.tracks(asset, 'soun'), output = await w.trackOutput(track, await w.dictionary({AVFormatIDKey: LPCM}));
  await w.send(await w.reader(asset, output), 'startReading');
  await w.start(made, input);
  let calls = 0, ended = false;
  await w.send(input, 'requestMediaDataWhenReadyOnQueue:usingBlock:', 0, w.block(async () => {
    calls++;
    const buffer = await w.send(output, 'copyNextSampleBuffer');
    if (!buffer) { ended = true; return w.send(input, 'markAsFinished'); }
    await w.send(input, 'appendSampleBuffer:', buffer);
    await w.release(buffer);
  }));
  await w.until(() => ended);
  const total = calls;
  let done = false;
  await w.send(made, 'finishWritingWithCompletionHandler:', w.block(() => { done = true; }));
  await w.until(() => done);
  assert.equal(await w.status(made), Status.Completed);
  assert.equal(calls, total);
  assert.equal(shorts(await readBack(w, 'a.wav', 'soun', {AVFormatIDKey: LPCM})).length, 9000);
});
test('a writer fails as iOS does without an encoder and where there is a file', async t => {
  const w = await writing(t, {'in.wav': ramp}), made = await w.writer('a.mov', MOVIE), input = await w.input('vide', w.h264);
  assert.equal(await w.send(made, 'canApplyOutputSettings:forMediaType:', await w.dictionary(w.h264), await w.str('vide')), 0);
  assert.equal(await w.start(made, input), 0);
  assert.equal(await w.status(made), Status.Failed);
  assert.equal(await w.code(made), -11834);
  const sound = await w.input('soun', {AVFormatIDKey: 0x61616320, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2}), song = await w.writer('a.m4a', 'com.apple.m4a-audio');
  assert.equal(await w.start(song, sound), 0);
  assert.equal(await w.code(song), -11834);
  await w.send(await w.str('there'), 'writeToFile:atomically:encoding:error:', await w.str('/Documents/b.mov'), 1, 4, 0);
  const taken = await w.writer('b.mov', MOVIE);
  assert.equal(await w.start(taken, await w.input('soun', PCM)), 0);
  assert.equal(await w.code(taken), -11823);
});
test('a writer refuses what does not fit, and raises when it is used out of order', async t => {
  const w = await writing(t, {'in.wav': ramp}), mpeg = await w.writer('a.mp4', MP4), sound = await w.input('soun', PCM);
  assert.equal(await w.send(mpeg, 'canAddInput:', sound), 0);
  await assert.rejects(async () => w.send(mpeg, 'addInput:', sound), /NSInvalidArgumentException/);
  await assert.rejects(async () => w.send(mpeg, 'finishWriting'), /Cannot call method when status is 0/);
  await assert.rejects(async () => w.input('vide', {AVVideoWidthKey: 32}), /AVVideoCodecKey/);
  const movie = await w.writer('a.mov', MOVIE);
  await w.send(movie, 'addInput:', sound);
  await w.send(movie, 'startWriting');
  await assert.rejects(copy(w, 'in.wav', 'soun', sound, {AVFormatIDKey: LPCM}), /Must start a session/);
  await w.send(movie, 'cancelWriting');
  assert.equal(await w.status(movie), Status.Cancelled);
});
