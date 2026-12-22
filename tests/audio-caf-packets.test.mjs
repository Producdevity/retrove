import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {inspectAudioFile} from '../src/runtime/audio/files/audio-file.ts';
import {sampleReader} from '../src/runtime/audio/files/sample-reader.ts';
import {decodePlayerAudio} from '../src/runtime/audio/player/decoder.ts';
import {CAF, cafOf, difference, packetsOf} from './audio-signal.mjs';

const context = {
  createBuffer:(channels,length,sampleRate) => { const data = Array.from({length:channels},() => new Float32Array(length)); return {length,sampleRate,numberOfChannels:channels,getChannelData:i => data[i]}; },
  decodeAudioData() { throw new Error('the browser does not know CAF'); },
};
const source = bytes => ({size:bytes.length,read:async (at,n) => bytes.subarray(at,at + n)}), inspect = ({read,size}) => inspectAudioFile(read,size);
const LIMIT = {'stereo.mp3':.02,'mono.aac':.01};
for (const [name, layout] of Object.entries(CAF)) {
  test(`AVAudioPlayer plays ${name} in a CAF file, exactly as long as it says`, async () => {
    const {rate, channels, valid} = layout, buffer = await decodePlayerAudio(cafOf(await packetsOf(name),layout),context,inspect);
    assert.deepEqual([buffer.length,buffer.sampleRate,buffer.numberOfChannels],[valid,rate,channels]);
    const samples = new Float32Array(valid * channels); for (let i = 0; i < samples.length; i++) samples[i] = buffer.getChannelData(i % channels)[Math.floor(i / channels)];
    assert.ok(difference(samples,{rate,channels,from:2000,to:valid - 1000}) < LIMIT[name]);
  });
  test(`the packets of ${name} in a CAF file can be read from anywhere`, async () => {
    const bytes = cafOf(await packetsOf(name),layout), reader = await sampleReader(await inspect(source(bytes))), {channels, valid} = layout;
    assert.equal(reader.frames,valid); const all = await reader.read(0,valid);
    for (const at of [12345,3,valid - 50]) assert.deepEqual(await reader.read(at,50),all.slice(at * channels,(at + 50) * channels));
    reader.close();
  });
}
test('AVAudioPlayer refuses CAF codecs nobody can decode', async () => {
  const bytes = cafOf([Uint8Array.of(1,2,3)],{id:'QDM2',rate:44100,frames:1024,channels:2,valid:1024,priming:0,remainder:0});
  await assert.rejects(decodePlayerAudio(bytes,context,inspect),/Unsupported CAF audio codec/);
});
