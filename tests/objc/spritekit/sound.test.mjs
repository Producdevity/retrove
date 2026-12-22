import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near, F, D} from './fixture.mjs';

/** Sounds of one second, which end when the test says so. */
function speakers() {
  const started = [], buffer = {duration: 1, length: 8000, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => new Float32Array(8000)};
  const link = {connect: () => {}, disconnect: () => {}};
  return {started, audio: {
    currentTime: 0, state: 'running', destination: {}, decodeAudioData: async () => buffer,
    createBufferSource: () => { const node = {...link, playbackRate: {value: 1}, start: () => started.push(node), stop: () => {}}; return node; },
    createGain: () => ({...link, gain: {value: 1}}), createStereoPanner: () => ({...link, pan: {value: 0}}),
  }};
}
async function stage(t) {
  const {started, audio} = speakers();
  const k = await spriteKit(t, {audio, files: new Map([['Payload/Test.app/beep.caf', Uint8Array.of(42, 7, 9, 0)]])});
  const scene = await k.scene(), view = await k.present(scene), node = await k.node(scene);
  const play = async (file, wait) => k.actions('sequence:', await k.action('playSoundFileNamed:waitForCompletion:', await k.str(file), wait), await k.action('moveByX:y:duration:', F(5), F(0), ...D(0)));
  return {k, view, node, started, play};
}

test('a sound plays when its action runs, and the sequence goes on at once unless told to wait', async t => {
  const {k, view, node, started, play} = await stage(t);
  await k.send(node, 'runAction:', await play('beep.caf', 0));
  assert.equal(started.length, 0);
  await k.frame(view, 16);
  assert.equal(started.length, 1);
  near(await k.point(node, 'position'), [5, 0]);
});

test('waiting for a sound takes its length', async t => {
  const {k, view, node, play} = await stage(t);
  await k.send(node, 'runAction:', await play('beep.caf', 1));
  await k.frame(view, 16);
  await k.frame(view, 900);
  near(await k.point(node, 'position'), [0, 0]);
  await k.frame(view, 200);
  near(await k.point(node, 'position'), [5, 0]);
});

test('the same sound can overlap itself', async t => {
  const {k, view, node, started, play} = await stage(t);
  for (let i = 0; i < 3; i++) await k.send(node, 'runAction:', await play('beep.caf', 0));
  await k.frame(view, 16);
  assert.equal(started.length, 3);
});

test('a missing sound file raises an exception', async t => {
  const {k, view, node, play} = await stage(t);
  await k.send(node, 'runAction:', await play('none.caf', 0));
  await k.raises(k.frame(view, 16), /none\.caf can not be loaded/);
});
