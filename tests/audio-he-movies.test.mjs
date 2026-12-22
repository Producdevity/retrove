import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {inspectAudioFile, tag} from '../src/runtime/audio/files/audio-file.ts';
import {sampleReader} from '../src/runtime/audio/files/sample-reader.ts';
import {difference, fixture} from './audio-signal.mjs';

/** he.m4a with a cookie that names its band replication, one byte longer than the plain one. */
async function announced() {
  const plain = Buffer.from(await fixture('he.m4a')), config = plain.indexOf(Buffer.from([0x05,0x80,0x80,0x80,0x02,0x13,0x90]));
  const bytes = Buffer.concat([plain.subarray(0,config + 5),Buffer.from([0x2b,0x92,0x08]),plain.subarray(config + 7)]);
  for (const name of ['moov','trak','mdia','minf','stbl','stsd','mp4a','esds']) { const at = bytes.indexOf(name,plain.indexOf('moov')) - 4; bytes.writeUInt32BE(bytes.readUInt32BE(at) + 1,at); }
  const esds = bytes.indexOf('esds') + 8; for (const at of [esds + 4,esds + 12,config + 4]) bytes[at]++;
  return new Uint8Array(bytes);
}
const open = bytes => inspectAudioFile(async (at,n) => bytes.subarray(at,at + n),bytes.length);

test('an MPEG-4 file that announces HE-AAC plays at twice the rate of its core', async () => {
  const file = await open(await announced()), list = new DataView(Uint8Array.from(file.props.get(tag('flst'))).buffer);
  assert.equal(list.byteLength,88); assert.deepEqual([list.getUint32(8,true),list.getFloat64(0,true)],[tag('aach'),44100]);
  const reader = await sampleReader(file); assert.deepEqual([reader.format.rate,reader.frames],[44100,23 * 2048]);
  const samples = await reader.read(0,reader.frames), error = difference(samples.subarray(4095 * 2),{rate:44100,channels:2,from:2000,to:38000}); assert.ok(error < .013,`${error}`);
  reader.close();
});
test('one that does not plays its AAC-LC core, as Apple’s TN2236 says', async () => {
  const reader = await sampleReader(await open(await fixture('he.m4a'))); assert.deepEqual([reader.format.rate,reader.frames],[22050,23 * 1024]);
  const samples = await reader.read(0,reader.frames), error = difference(samples.subarray(2048 * 2),{rate:22050,channels:2,first:.5,from:1000,to:19000}); assert.ok(error < .02,`${error}`);
  reader.close();
});
