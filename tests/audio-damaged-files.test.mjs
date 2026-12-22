import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {inspectAudioFile, tag} from '../src/runtime/audio/files/audio-file.ts';
import {sampleReader} from '../src/runtime/audio/files/sample-reader.ts';
import {audioStatus} from '../src/runtime/audio/files/types.ts';
import {Packetizer} from '../src/runtime/audio/files/stream/packetizer.ts';
import {streamInfo} from '../src/runtime/audio/files/stream/stream-header.ts';
import {CAF, cafOf, fixture, packetsOf, withComment} from './audio-signal.mjs';

const refuse = async () => { throw new Error('no browser here'); };
const inspect = (bytes, decode = refuse) => inspectAudioFile(async (at,n) => { assert.ok(at >= 0 && n >= 0); return bytes.subarray(at,at + n); },bytes.length,decode);
const counts = file => { const info = file.props.get(tag('pnfo')), view = new DataView(info.buffer,info.byteOffset); return [Number(view.getBigInt64(0,true)),view.getInt32(8,true),view.getInt32(12,true)]; };

test('the gapless comment of iTunes counts frames of the core or of the doubled rate', async () => {
  const stereo = await fixture('stereo.m4a'), high = await fixture('he.m4a');
  assert.deepEqual(counts(await inspect(withComment(stereo,2112,872,39000))),[39000,2112,872]);
  assert.deepEqual(counts(await inspect(withComment(high,2112,1440,20000))),[20000,2112,1440]);
  assert.deepEqual(counts(await inspect(withComment(high,4224,2880,40000))),[20000,2112,1440]);
  for (const [priming, remainder, valid] of [[4224,2879,40001],[4223,2880,40001],[4223,2881,40000],[1,0,47103]]) {
    const got = counts(await inspect(withComment(high,priming,remainder,valid))); assert.equal(got[0] + got[1] + got[2],23552); assert.ok(Math.abs(got[0] - valid / 2) <= .5 && got[2] >= 0);
  }
  assert.deepEqual(counts(await inspect(withComment(stereo,2112,872,38999))),[39998,1024,962],'counts that do not add up give way to the edit list');
});
test('an MPEG-4 file whose clocks stand still is invalid', async () => {
  for (const [name, at] of [['mvhd',16],['mdhd',16]]) { const bytes = await fixture('stereo.m4a'); new DataView(bytes.buffer).setUint32(Buffer.from(bytes.buffer).indexOf(name) + at,0); await assert.rejects(inspect(bytes),error => audioStatus(error) === tag('dta?')); }
});
test('files whose headers do not say enough go to the browser', async () => {
  const decoded = {sampleRate:44100,numberOfChannels:1,length:10,getChannelData:() => new Float32Array(10)};
  const layouts = {'mono.aac':bytes => { for (let at = 0; at < bytes.length;) { const size = (bytes[at + 3] & 3) << 11 | bytes[at + 4] << 3 | bytes[at + 5] >> 5; bytes[at + 2] &= ~1; bytes[at + 3] &= 0x3f; at += size; } },'stereo.mp3':bytes => bytes.copyWithin(0,333)};
  for (const [name, change] of Object.entries(layouts)) {
    const bytes = await fixture(name); change(bytes); if (name === 'stereo.mp3') for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) bytes[i + 2] &= 0x0f;
    let asked = 0; const file = await inspect(bytes,async () => { asked++; return decoded; }); assert.equal(asked,1,name); assert.equal(file.count,10);
    await assert.rejects(inspect(bytes),error => audioStatus(error) === tag('dta?'));
  }
});
test('no damage makes a file or stream fail without a Core Audio error', async () => {
  const names = ['stereo.mp3','mono.aac','he.aac','stereo.m4a','he.m4a'], files = await Promise.all(names.map(fixture)); let seed = 7, refused = 0, opened = 0;
  for (const [name, layout] of Object.entries(CAF)) files.push(cafOf(await packetsOf(name),layout));
  files.push(withComment(files[4],4224,2879,40001));
  const random = limit => { seed = Math.imul(seed ^ seed >>> 15,0x2c1b3c6d) + 0x9e3779b9 >>> 0; return seed % limit; }, values = [0,1,0x7f,0x80,0xff];
  for (let round = 0; round < 1600; round++) {
    const plain = files[round % files.length], bytes = Uint8Array.from(plain), movie = Buffer.from(plain).indexOf('moov'), from = movie < 0 ? 0 : movie - 4, room = Math.min(600,bytes.length - from) * (movie < 0 ? 1 : 2);
    for (let i = 0; i <= random(3); i++) { const at = Math.min(bytes.length - 4,from + random(room)); if (random(2)) bytes.fill(values[random(5)],at,at + 1 + random(4)); else bytes[at] = random(256); }
    const cut = random(8) ? bytes : bytes.subarray(0,random(bytes.length));
    try {
      const file = await inspect(cut), reader = await sampleReader(file); opened++;
      if (reader) { const count = Math.min(200,reader.frames); if (count > 0) assert.equal((await reader.read(reader.frames - count,count)).length,count * reader.format.channels); reader.close(); }
    } catch (error) { if (audioStatus(error) === undefined) throw new Error(`round ${round}`,{cause:error}); refused++; }
    try { const info = await streamInfo(cut,0); if (info) for (const packet of new Packetizer(info).split(cut.subarray(info.dataAt)).packets) assert.ok(packet.at >= 0 && packet.bytes >= 0); }
    catch (error) { if (audioStatus(error) === undefined) throw new Error(`stream of round ${round}`,{cause:error}); }
  }
  assert.ok(refused > 100 && opened > 300,`${refused} refused, ${opened} opened`);
});
test('a CAF file whose rate or packet length is damaged has whole frames, and silence after its packets', async () => {
  const packets = await packetsOf('mono.aac');
  const slow = await sampleReader(await inspect(cafOf(packets,{...CAF['mono.aac'],rate:1e-290}))); assert.equal(slow.frames,20000); slow.close();
  const long = await sampleReader(await inspect(cafOf(await packetsOf('stereo.mp3'),{...CAF['stereo.mp3'],frames:1 << 20,valid:30_000_000}))); assert.equal(long.frames,30_000_000);
  assert.ok((await long.read(29_999_000,1000)).every(value => value === 0)); assert.ok((await long.read(2000,1000)).some(value => value !== 0)); long.close();
});
