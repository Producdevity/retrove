import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {elements} from './browser-element.mjs';
import {avFixture, time} from './fixture.mjs';
import {wave} from './wave.mjs';
import {playerSettings} from '../../../src/runtime/ios/media/player-settings.ts';

test('the timebase of an item follows its media', async t => {
  const {Video, made} = elements({duration: 60}), x = await avFixture(t, {'a.mov': new Uint8Array(8)}, {video: () => new Video()});
  const item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithURL:', await x.url('a.mov')), video = made.at(-1);
  await vi.waitFor(async () => assert.equal(video.src !== '', true));
  video.currentTime = 12;
  const timebase = await x.send(item, 'timebase'), at = x.words(...Array(6)), mode = await x.str('kCFRunLoopDefaultMode');
  const now = async () => { await x.f('_CMTimebaseGetTime', at, timebase); return x.seconds(x.readWords(at, 6)); };
  const tell = async name => { video.dispatchEvent(new Event(name)); await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); };
  assert.equal(await now(), 12);
  assert.equal(await x.send(item, 'timebase'), timebase);
  video.currentTime = 20;
  await tell('seeked');
  assert.equal(await now(), 20);
  const player = await x.send(x.cls('AVPlayer'), 'playerWithPlayerItem:', item);
  await x.send(player, 'play'); await tell('canplaythrough'); await tell('playing');
  const first = await now();
  await new Promise(resolve => setTimeout(resolve, 20));
  const passed = await now() - first;
  assert.ok(passed > 0.01 && passed < 2, String(passed));
  video.paused = true;
  await tell('pause');
  assert.equal(await now(), 20);
  assert.equal(await x.send(player, 'masterClock'), 0);
});
test('an asset is put into a composition with an answer to a block', async t => {
  const x = await avFixture(t, {'a.wav': wave(1, 22050, () => 1)}), composition = await x.send(x.cls('AVMutableComposition'), 'composition');
  const answers = [], block = x.words(0, 0, 0, x.callback((_block, ...args) => { answers.push(args.slice(0, 2)); return 0; }), 0), mode = await x.str('kCFRunLoopDefaultMode');
  await x.send(composition, 'insertTimeRange:ofAsset:atTime:completionHandler:', ...time(0), ...time(300), await x.asset('a.wav'), ...time(0), block);
  assert.equal(x.seconds(await x.structure(composition, 'duration', 6)), 0.5);
  await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0);
  assert.deepEqual(answers, [[1, 0]]);
});
test('an audio player tells the format of its file, or what the browser decoded', async () => {
  const sound = {sampleRate: 44100, numberOfChannels: 2};
  assert.deepEqual(await playerSettings(wave(1, 10, () => 0), sound), {AVFormatIDKey: 0x6c70636d, AVSampleRateKey: 22050, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsFloatKey: false});
  assert.deepEqual(await playerSettings(new Uint8Array(4), sound), {AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2});
});
