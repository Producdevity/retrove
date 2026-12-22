import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {audioFiles, inspectAudioFile, tag} from '../src/runtime/audio/files/audio-file.ts';
import {readPacketList} from '../src/runtime/audio/files/packets/packet-bytes.ts';
import {read32, write32} from '../src/runtime/memory/guest-memory.ts';
import {fixture, packetsOf} from './audio-signal.mjs';

const At = {File:0x40, Size:0x44, Count:0x48, Value:0x80, Descriptions:0x1000, Data:0x8000};
/** Opens bytes through AudioFileOpenWithCallbacks, as a game with its own archive does. */
async function open(bytes) {
  const memory = new Uint8Array(1 << 18), view = new DataView(memory.buffer);
  const cpu = {read:(p,n) => memory.slice(p,p + n),write:(p,v) => memory.set(v,p)};
  const heap = {alloc:() => 0x20000,free:() => {}};
  const guest = async (proc,args) => {
    if (proc === 2) return bytes.length;
    const [, low, , wanted, out, actual] = args, piece = bytes.subarray(low,low + wanted);
    cpu.write(out,piece); write32(cpu,actual,piece.length); return 0;
  };
  const api = audioFiles(cpu,heap,guest,{}), call = (name,...args) => api['_AudioFile' + name](i => args[i] ?? 0);
  const status = await call('OpenWithCallbacks',0,1,0,2,0,0,At.File), file = read32(cpu,At.File);
  const get = (id,size) => {
    if (!size) { const found = call('GetPropertyInfo',file,tag(id),At.Size,0); if (found) return found; size = read32(cpu,At.Size); }
    write32(cpu,At.Size,size); const got = call('GetProperty',file,tag(id),At.Size,At.Value);
    return got || memory.slice(At.Value,At.Value + read32(cpu,At.Size));
  };
  const viewOf = id => new DataView(get(id).buffer);
  return {
    status, call, file, get, cpu, view,
    word:id => viewOf(id).getUint32(0,true), wide:id => Number(viewOf(id).getBigInt64(0,true)), real:id => viewOf(id).getFloat64(0,true),
    format() { const v = viewOf('dfmt'); return [tag4(v.getUint32(8,true)),v.getFloat64(0,true),v.getUint32(20,true),v.getUint32(28,true)]; },
    list() { const v = viewOf('flst'); return Array.from({length:v.byteLength / 44},(_,i) => [tag4(v.getUint32(i * 44 + 8,true)),v.getFloat64(i * 44,true),v.getUint32(i * 44 + 20,true)]); },
    counts() { const v = viewOf('pnfo'); return [Number(v.getBigInt64(0,true)),v.getInt32(8,true),v.getInt32(12,true)]; },
    async packets(start,count,capacity,name = 'ReadPacketData') {
      write32(cpu,At.Size,capacity); write32(cpu,At.Count,count);
      const result = await call(name,file,0,At.Size,At.Descriptions,start,0,At.Count,At.Data), got = read32(cpu,At.Count);
      return {result, bytes:read32(cpu,At.Size), packets:Array.from({length:got},(_,i) => {
        const d = At.Descriptions + i * 16, at = Number(view.getBigInt64(d,true)); assert.equal(view.getUint32(d + 8,true),0);
        return memory.slice(At.Data + at,At.Data + at + view.getUint32(d + 12,true)); })};
    },
  };
}
const tag4 = word => String.fromCharCode(word >>> 24,word >> 16 & 255,word >> 8 & 255,word & 255);

const EXPECTED = {
  'stereo.mp3':{type:'MPG3',format:['.mp3',44100,1152,2],count:36,counts:[40000,576,896],apple:[11285,0.940408,96000,314,1052,333]},
  'mono-vbr.mp3':{type:'MPG3',format:['.mp3',22050,576,1],count:37,counts:[20000,576,736],apple:[2734,0.966531,22629,470,530,202]},
  'mono.aac':{type:'adts',format:['aac ',22050,1024,1],count:21,apple:[5132,0.975238,42098,347,768,0]},
  'he.aac':{type:'adts',format:['aac ',22050,1024,2],count:23,list:[['aach',44100,2048],['aac ',22050,1024]],apple:[6409,1.068118,48002,400,1536,0]},
};
/** What macOS says of the same files: bcnt, edur, brat, psze, pkub, doff. */
const facts = x => [x.wide('bcnt'),Number(x.real('edur').toFixed(6)),x.word('brat'),x.word('psze'),x.word('pkub'),x.wide('doff')];
for (const [name, expected] of Object.entries(EXPECTED)) test(`AudioFile gives the packets and properties of ${name}`, async () => {
  const bytes = await fixture(name), packets = await packetsOf(name), x = await open(bytes); assert.equal(x.status,0);
  assert.deepEqual([tag4(x.word('ffmt')),x.format(),x.wide('pcnt')],[expected.type,expected.format,expected.count]);
  assert.deepEqual(x.list(),expected.list ?? [expected.format.slice(0,3)]);
  assert.equal(x.word('psze'),Math.max(...packets.map(packet => packet.length)));
  assert.deepEqual(facts(x),expected.apple);
  if (expected.counts) assert.deepEqual(x.counts(),expected.counts); else assert.equal(x.get('pnfo'),tag('pty?'));
  // Everything, then pieces that end inside a packet.
  const all = await x.packets(0,1000,0x18000); assert.equal(all.result,0); assert.deepEqual(all.packets,packets);
  const middle = await x.packets(5,9,packets[5].length + packets[6].length + 3); assert.deepEqual(middle.packets,packets.slice(5,7));
  assert.equal(middle.bytes,packets[5].length + packets[6].length);
  const last = await x.packets(expected.count - 1,4,5000,'ReadPackets'); assert.deepEqual(last.packets,packets.slice(-1));
  assert.equal((await x.packets(expected.count,1,5000)).result,-39);
  const offset = x.wide('doff'); write32(x.cpu,At.Count,16);
  assert.equal(await x.call('ReadBytes',x.file,0,0,0,At.Count,At.Data),0); assert.deepEqual(x.cpu.read(At.Data,16),bytes.slice(offset,offset + 16));
});
test('a constant MP3 bit rate is the one its frames name', async () => assert.equal((await open(await fixture('stereo.mp3'))).word('brat'),96000));
test('AudioFile gives the packets, cookie and gapless counts of MPEG-4 files', async () => {
  const x = await open(await fixture('stereo.m4a')); assert.equal(x.status,0);
  assert.deepEqual([tag4(x.word('ffmt')),x.format()],['m4af',['aac ',44100,1024,2]]);
  assert.deepEqual([x.wide('pcnt'),x.counts(),facts(x)],[41,[39998,1024,962],[11104,0.906984,93309,407,407,44]]); assert.equal(x.get('mgic')[0],3);
  const high = await open(await fixture('he.m4a')), adts = await packetsOf('he.aac');
  assert.deepEqual(high.format(),['aac ',22050,1024,2]);
  assert.deepEqual([high.wide('pcnt'),high.counts(),facts(high)],[23,[23552,0,0],[6248,1.068118,46796,400,400,44]]);
  assert.deepEqual((await high.packets(0,1000,0x18000)).packets,adts);
});
test('packets, frames and bytes translate into each other', async () => {
  const x = await open(await fixture('mono.aac')), packets = await packetsOf('mono.aac');
  const ask = (id,at,value,size) => { x.cpu.write(At.Value,new Uint8Array(24)); x.view.setBigInt64(At.Value + at,BigInt(value),true); return new DataView(x.get(id,size).buffer); };
  assert.equal(Number(ask('pkfr',8,7,20).getBigInt64(0,true)),7168);
  let v = ask('frpk',0,7170,20); assert.deepEqual([Number(v.getBigInt64(8,true)),v.getUint32(16,true)],[7,2]);
  const start = packets.slice(0,3).reduce((sum,packet) => sum + packet.length + 7,7);
  v = ask('pkby',8,3,24); assert.deepEqual([Number(v.getBigInt64(0,true)),v.getUint32(20,true)],[start,0]);
  v = ask('bypk',0,start + 5,24); assert.deepEqual([Number(v.getBigInt64(8,true)),v.getUint32(16,true)],[3,5]);
});
test('damage and tags around the frames of a file do not hide the others', async () => {
  const bytes = await fixture('stereo.mp3'), packets = await packetsOf('stereo.mp3'), at = packets.slice(0,4).reduce((sum,p) => sum + p.length,bytes.length - packets.reduce((sum,p) => sum + p.length,0));
  const tagged = new Uint8Array(bytes.length + 300 + 128); tagged.set(bytes.subarray(0,at)); tagged.fill(0x55,at,at + 300); tagged.set(bytes.subarray(at),at + 300); tagged.set(new TextEncoder().encode('TAG'),bytes.length + 300);
  const x = await open(tagged); assert.equal(x.wide('pcnt'),36); assert.deepEqual((await x.packets(0,100,0x18000)).packets,packets);
  const short = await open(bytes.subarray(0,bytes.length - 10)); assert.equal(short.wide('pcnt'),35);
});
test('files that are not what they seem give Core Audio errors', async () => {
  const m4a = await fixture('stereo.m4a'), cut = m4a.slice(0,400);
  assert.equal((await open(cut)).status,tag('dta?'));
  assert.equal((await open(Uint8Array.from({length:4000},(_,i) => i < 3 ? 'ID3'.charCodeAt(i) : 0))).status,tag('dta?'));
  assert.equal((await open(new Uint8Array(4000))).status,tag('typ?'));
});
test('opening and reading a long file never holds more than a small part of it', async () => {
  const [first, ...packets] = [await fixture('stereo.mp3'),...await packetsOf('stereo.mp3')], head = first.subarray(0,first.length - packets.reduce((sum,p) => sum + p.length,0));
  const rounds = 400, song = new Uint8Array(head.length + rounds * (first.length - head.length)); song.set(head);
  for (let round = 0; round < rounds; round++) song.set(first.subarray(head.length),head.length + round * (first.length - head.length));
  let largest = 0; const file = await inspectAudioFile(async (at,n) => (largest = Math.max(largest,n),song.subarray(at,at + n)),song.length);
  assert.equal(file.count,rounds * 36); assert.ok(largest <= 65536);
  assert.deepEqual((await readPacketList(file,36 * 399 + 3,2)),packets.slice(3,5));
});
