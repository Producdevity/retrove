import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {AAC, HE_AAC, MP3, openPacketDecoder} from '../src/runtime/audio/codecs/mpeg-decoder.ts';
import {parseAacConfig, specificConfigBytes} from '../src/runtime/audio/codecs/aac-config.ts';
import {tag} from '../src/runtime/audio/files/audio-file-format.ts';
import {difference, fixture, packetsOf} from './audio-signal.mjs';

async function decodeAll(decoder, packets) {
  const parts = packets.map(packet => decoder.decode(packet)), samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (samples.set(part, at), at + part.length), 0);
  return samples;
}
const cut = (samples, frames, channels) => samples.subarray(frames * channels);
const CASES = [
  ['stereo.mp3', {id:MP3,rate:44100,channels:2}, {packets:36,frames:1152,delay:1105,limit:.02}],
  ['mono-vbr.mp3', {id:MP3,rate:22050,channels:1}, {packets:37,frames:576,delay:1105,limit:.02}],
  ['mono.aac', {id:AAC,rate:22050,channels:1}, {packets:21,frames:1024,delay:1024,limit:.008}],
  ['he.aac', {id:HE_AAC,rate:44100,channels:2}, {packets:23,frames:2048,delay:5057,limit:.013}],
];
for (const [name, format, expected] of CASES) test(`${name} decodes packet by packet to the signal it was made from`, async () => {
  const packets = await packetsOf(name), decoder = await openPacketDecoder(format);
  assert.equal(packets.length,expected.packets); assert.equal(decoder.packetFrames,expected.frames);
  const samples = await decodeAll(decoder,packets), {rate, channels} = format, frames = 39000 * rate / 44100;
  assert.equal(samples.length,packets.length * expected.frames * channels);
  const error = difference(cut(samples,expected.delay,channels),{rate,channels,from:2000,to:frames});
  assert.ok(error < expected.limit,`${error}`);
  decoder.reset();
  assert.deepEqual(await decodeAll(decoder,packets),samples);
  decoder.close();
});
test('a damaged packet is silent for its length and the stream recovers', async () => {
  const packets = await packetsOf('stereo.mp3'), decoder = await openPacketDecoder({id:MP3,rate:44100,channels:2});
  const damaged = [...packets]; damaged[10] = new Uint8Array(packets[10].length); damaged[11] = packets[11].subarray(0,3);
  const samples = await decodeAll(decoder,damaged), at = packet => samples.subarray(packet * 2304,(packet + 1) * 2304);
  assert.equal(samples.length,packets.length * 2304);
  assert.ok(at(10).every(value => value === 0)); assert.ok(at(11).every(value => value === 0));
  assert.ok(difference(samples.subarray((20 * 1152) * 2),{rate:44100,channels:2,first:20 * 1152 - 1105,to:12000}) < .02);
  decoder.close();
  assert.ok(decoder.decode(packets[0]).every(value => value === 0),'A closed decoder is silent');
});
test('no packet of garbage throws or gives samples that are not numbers', async () => {
  const packets = await packetsOf('he.aac'), decoder = await openPacketDecoder({id:HE_AAC,rate:44100,channels:2});
  let seed = 7; const random = limit => (seed = Math.imul(seed,1103515245) + 12345 >>> 0) % 65521 % limit;
  for (let round = 0; round < 400; round++) {
    const packet = packets[round % packets.length].slice();
    for (let bit = random(9); bit > 0; bit--) packet[random(packet.length)] ^= 1 << random(8);
    const samples = decoder.decode(packet);
    assert.equal(samples.length,4096); assert.ok(samples.every(value => Math.abs(value) <= 16));
  }
  decoder.close();
});
test('AAC packets decode with and without their ADTS header, and mono fills a stereo stream', async () => {
  const bare = await packetsOf('mono.aac'), framed = await packetsOf('mono.aac',true), format = {id:AAC,rate:22050,channels:1};
  const [a, b, c] = await Promise.all([openPacketDecoder(format),openPacketDecoder(format),openPacketDecoder({...format,channels:2})]);
  const mono = await decodeAll(a,bare), stereo = await decodeAll(c,bare);
  assert.deepEqual(await decodeAll(b,framed),mono);
  assert.ok(mono.every((value,frame) => stereo[frame * 2] === value && stereo[frame * 2 + 1] === value));
  [a,b,c].forEach(decoder => decoder.close());
});
test('AAC configurations are read from bare cookies and MPEG-4 descriptors', () => {
  const core = {rate:22050,channels:1,short:false,replicatedRate:undefined}, high = {rate:22050,channels:2,short:false,replicatedRate:44100};
  assert.deepEqual([...specificConfigBytes(core)],[0x13,0x88]); assert.deepEqual(parseAacConfig(Uint8Array.of(0x13,0x88)),core);
  assert.deepEqual(parseAacConfig(specificConfigBytes(high)),high);
  // Backward-compatible signalling: the LC config, then sync extension 0x2b7 with object type 5.
  assert.deepEqual(parseAacConfig(Uint8Array.of(0x13,0x90,0x56,0xe5,0xa0)),high);
  const descriptor = Uint8Array.of(3,0x80,0x80,0x80,0x22,0,0,0,4,0x80,0x80,0x80,0x14,0x40,0x15,0,0,0,0,0,0,0,0,0,0,0,5,0x80,0x80,0x80,2,0x13,0x88,6,1,2);
  assert.deepEqual(parseAacConfig(descriptor),core); assert.deepEqual(parseAacConfig(Uint8Array.of(0,0,0,0,...descriptor)),core);
  // Main profile, a reserved rate, channels described elsewhere, and nothing at all.
  for (const bytes of [[0x0b,0x88],[0x16,0x88],[0x13,0x80],[]]) assert.equal(parseAacConfig(Uint8Array.from(bytes)),null);
});
test('formats and cookies that cannot be decoded give no decoder', async () => {
  assert.equal(await openPacketDecoder({id:tag('aacp'),rate:44100,channels:2}),null);
  assert.equal(await openPacketDecoder({id:AAC,rate:44100,channels:2},Uint8Array.of(0x0b,0x88)),null);
  assert.equal(await openPacketDecoder({id:AAC,rate:12345,channels:2}),null);
  assert.equal(await openPacketDecoder({id:MP3,rate:44100,channels:3}),null);
});

test('decoders of several streams do not disturb each other', async () => {
  const streams = await Promise.all(CASES.map(async ([name, format]) => ({packets:await packetsOf(name),format})));
  const alone = []; for (const {packets, format} of streams) { const decoder = await openPacketDecoder(format); alone.push(packets.map(packet => decoder.decode(packet))); decoder.close(); }
  const decoders = await Promise.all([...streams,...streams].map(({format}) => openPacketDecoder(format))), mixed = decoders.map(() => []);
  for (let index = 0; index < 37; index++) decoders.forEach((decoder,which) => { const packet = streams[which % streams.length].packets[index]; if (packet) mixed[which].push(decoder.decode(packet)); });
  mixed.forEach((parts,which) => assert.deepEqual(parts,alone[which % alone.length])); decoders.forEach(decoder => decoder.close());
});
for (const name of ['stereo.mp3','mono-vbr.mp3']) test(`${name} comes 529 frames late, and a flush gives exactly the last ones`, async () => {
  const [, format] = CASES.find(([each]) => each === name), packets = await packetsOf(name), decoder = await openPacketDecoder(format), other = await openPacketDecoder(format), {rate, channels} = format, count = packets.length - 4;
  assert.equal(decoder.delay,529); assert.ok(decoder.flush().every(value => value === 0)); decoder.reset();
  const before = await decodeAll(decoder,packets.slice(0,count)), rest = decoder.flush(); assert.equal(rest.length,529 * channels); await decodeAll(other,packets.slice(0,count)); const next = other.decode(packets[count]);
  // Up to where the next packet's own sound begins, both are the end of the same filters.
  assert.ok(rest.some(value => Math.abs(value) > .1)); assert.ok(rest.subarray(0,20 * channels).every((value,i) => Math.abs(value - next[i]) < .02)); assert.ok(difference(rest,{rate,channels,first:before.length / channels - 1105,to:100}) < .1);
  decoder.reset(); assert.deepEqual(await decodeAll(decoder,packets.slice(0,count)),before);
});
test('HE-AAC comes 962 frames late, and a flush gives the last ones', async () => {
  const packets = await packetsOf('he.aac'), format = {id:HE_AAC,rate:44100,channels:2}, decoder = await openPacketDecoder(format), other = await openPacketDecoder(format);
  assert.equal(decoder.delay,962); await decodeAll(decoder,packets.slice(0,20)); await decodeAll(other,packets.slice(0,20));
  const rest = decoder.flush(), next = other.decode(packets[20]); assert.equal(rest.length,962 * 2);
  // Half of an AAC packet overlaps with the next one, so only what lies before that can be the same.
  assert.ok(rest.some(value => Math.abs(value) > .1)); assert.ok(difference(rest,{rate:44100,channels:2,first:20 * 2048 - 5057,to:300}) < .1); assert.ok(rest.subarray(0,40).every((value,i) => Math.abs(value - next[i]) < .02));
  const lc = await openPacketDecoder({id:AAC,rate:22050,channels:1}); assert.deepEqual([lc.delay,lc.flush().length],[0,0]);
});
