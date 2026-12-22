import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {extendedAudioFiles} from '../src/runtime/audio/files/extended-file.ts';
import {decodeIMA4} from '../src/runtime/audio/codecs/ima4.ts';
import {tag} from '../src/runtime/audio/files/audio-file.ts';
import {difference, fixture} from './audio-signal.mjs';
import {read32, write32} from '../src/runtime/memory/guest-memory.ts';

const Out = {File:32, Size:36, Value:64, Format:128, Frames:200, Tell:208, List:256, Data:4096, Second:8192};
const SIGNED = 12, PLANAR = 32, PARAMETER = -50;
function wave(channels, frames, sample) {
  const bytes = new Uint8Array(44 + frames * channels * 2), d = new DataView(bytes.buffer), name = (at, text) => bytes.set(new TextEncoder().encode(text), at);
  name(0,'RIFF'); d.setUint32(4,bytes.length - 8,true); name(8,'WAVEfmt '); d.setUint32(16,16,true); d.setUint16(20,1,true);
  d.setUint16(22,channels,true); d.setUint32(24,22050,true); d.setUint32(28,22050 * channels * 2,true); d.setUint16(32,channels * 2,true); d.setUint16(34,16,true);
  name(36,'data'); d.setUint32(40,frames * channels * 2,true);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) d.setInt16(44 + (frame * channels + channel) * 2, sample(frame, channel), true);
  return bytes;
}
function ima4(packets) {
  const bytes = new Uint8Array(68 + packets.length), d = new DataView(bytes.buffer), name = (at, text) => bytes.set(new TextEncoder().encode(text), at);
  name(0,'caff'); d.setUint16(4,1); name(8,'desc'); d.setBigInt64(12,32n); d.setFloat64(20,22050); name(28,'ima4');
  d.setUint32(36,34); d.setUint32(40,64); d.setUint32(44,1); name(52,'data'); d.setBigInt64(56,BigInt(packets.length + 4)); bytes.set(packets,68);
  return bytes;
}
function player(input) {
  const memory = new Uint8Array(1 << 18), cpu = {read:(p,n) => memory.slice(p,p + n), write:(p,v) => memory.set(v,p)};
  let next = 1 << 16, position = 0, closes = 0;
  const allocate = bytes => { const at = next; next += (bytes + 7) & ~7; return at; };
  const io = {path:async () => '/a', errno:() => 2, allocate, free:() => {}, string:text => allocate(text.length + 1), read:cpu.read, word:p => read32(cpu,p),
    invoke:async (name, a) => {
      if (name === '_open') return 42;
      if (name === '_close') { closes++; return 0; }
      if (name === '_fstat') { write32(cpu,a[1] + 60,input.length); write32(cpu,a[1] + 64,0); return 0; }
      if (name === '_lseek') { position = a[1]; return BigInt(position); }
      const bytes = input.subarray(position,position + a[2]); position += bytes.length; cpu.write(a[1],bytes); return bytes.length;
    }};
  const {funcs, close} = extendedAudioFiles(cpu,io), call = (name,...args) => funcs['_ExtAudioFile' + name](i => args[i] ?? 0);
  const word = p => read32(cpu,p), view = new DataView(memory.buffer);
  return {
    call, close, word, view, closes:() => closes,
    open:async () => { assert.equal(await call('OpenURL',1,Out.File),0); return word(Out.File); },
    client(file, rate, channels, flags = SIGNED) {
      const frame = flags & PLANAR ? 2 : channels * 2;
      view.setFloat64(Out.Format,rate,true);
      [tag('lpcm'),flags,frame,1,frame,channels,16].forEach((value,i) => write32(cpu,Out.Format + 8 + i * 4,value));
      return call('SetProperty',file,tag('cfmt'),40,Out.Format);
    },
    async read(file, frames, buffers = [[Out.Data,4096]]) {
      write32(cpu,Out.Frames,frames); write32(cpu,Out.List,buffers.length);
      buffers.forEach(([data,size],i) => { write32(cpu,Out.List + 8 + i * 12,size); write32(cpu,Out.List + 12 + i * 12,data); });
      assert.equal(await call('Read',file,Out.Frames,Out.List),0);
      return word(Out.Frames);
    },
    samples:(count, at = Out.Data) => Array.from({length:count},(_,i) => view.getInt16(at + i * 2,true)),
    tell(file) { assert.equal(call('Tell',file,Out.Tell),0); return view.getBigInt64(Out.Tell,true); },
  };
}
const ramp = (frame, channel) => channel ? -2000 : 1000 + frame;

// Channel mapping, positions and statuses below are what macOS's own ExtAudioFile returns for these files.
test('ExtAudioFile copies mono to both client channels and stops at the end of the file', async () => {
  const x = player(wave(1,100,ramp)), file = await x.open();
  assert.equal(x.client(file,22050,2),0);
  assert.equal(await x.read(file,10),10);
  assert.deepEqual(x.samples(6),[1000,1000,1001,1001,1002,1002]);
  assert.equal(x.word(Out.List + 8),40);
  assert.equal(x.tell(file),10n);
  assert.equal(await x.read(file,1000),90);
  assert.equal(x.tell(file),100n);
  assert.equal(await x.read(file,1000),0);
  assert.equal(await x.call('Dispose',file),0);
  assert.equal(x.closes(),1);
  assert.equal(await x.call('Dispose',file),PARAMETER);
});
test('ExtAudioFile keeps the first channel for a mono client and splits planar buffers', async () => {
  const x = player(wave(2,100,ramp)), file = await x.open();
  assert.equal(x.client(file,22050,1),0);
  await x.read(file,4);
  assert.deepEqual(x.samples(4),[1000,1001,1002,1003]);
  assert.equal(x.client(file,22050,2,SIGNED | PLANAR),0);
  assert.equal(await x.read(file,4,[[Out.Data,6],[Out.Second,6]]),3);
  assert.deepEqual(x.samples(3),[1004,1005,1006]);
  assert.deepEqual(x.samples(3,Out.Second),[-2000,-2000,-2000]);
});
test('ExtAudioFile resamples to the client rate while seek and tell stay in file frames', async () => {
  const x = player(wave(1,100,ramp)), file = await x.open();
  assert.equal(x.client(file,44100,1),0);
  assert.equal(await x.read(file,10),10);
  assert.deepEqual([x.samples(1,Out.Data)[0],x.samples(1,Out.Data + 4)[0],x.samples(1,Out.Data + 8)[0]],[1000,1001,1002]);
  assert.equal(x.tell(file),5n);
  assert.equal(await x.read(file,1000),190);
  assert.equal(x.call('Seek',file,50,0),0);
  assert.equal(await x.read(file,1),1);
  assert.deepEqual(x.samples(1),[1050]);
  assert.equal(x.call('Seek',file,101,0),0);
  assert.equal(x.tell(file),101n);
  assert.equal(await x.read(file,4),0);
  assert.equal(x.call('Seek',file,0xffffffff,0xffffffff),-66568);
});
test('ExtAudioFile reads IMA4 across packets exactly as a full decode does', async () => {
  const packets = Uint8Array.from({length:34 * 5},(_,i) => i % 34 < 2 ? [0,20][i % 34] : (i * 37) & 255);
  const expected = [...decodeIMA4(packets,1)].map(value => Math.round(value * 32768)), x = player(ima4(packets)), file = await x.open();
  assert.equal(x.client(file,22050,1),0);
  const heard = [];
  for (let count; (count = await x.read(file,50));) heard.push(...x.samples(count));
  assert.deepEqual(heard,expected);
});
test('ExtAudioFile reports its length and refuses unusable properties', async () => {
  const x = player(wave(1,100,ramp)), file = await x.open(), memory = x.view;
  memory.setUint32(Out.Size,16,true);
  assert.equal(x.call('GetProperty',file,tag('#frm'),Out.Size,Out.Value),0);
  assert.deepEqual([x.word(Out.Size),memory.getBigInt64(Out.Value,true)],[8,100n]);
  memory.setUint32(Out.Size,40,true);
  assert.equal(x.call('GetProperty',file,tag('ffmt'),Out.Size,Out.Value),0);
  assert.equal(memory.getFloat64(Out.Value,true),22050);
  assert.equal(x.call('GetProperty',file,tag('zzzz'),Out.Size,Out.Value),-66561);
  assert.equal(x.client(file,22050,1),0);
  memory.setUint32(Out.Format + 8,tag('ima4'),true);
  assert.equal(x.call('SetProperty',file,tag('cfmt'),40,Out.Format),-66563);
  await x.close();
  assert.equal(x.closes(),1);
});

const lengthOf = x => { write32({write:(p,v) => new Uint8Array(x.view.buffer).set(v,p)},Out.Size,8); return x.view; };
async function song(name, rate, channels) {
  const x = player(await fixture(name)), file = await x.open();
  assert.equal(x.client(file,rate,channels),0); lengthOf(x);
  assert.equal(x.call('GetProperty',file,tag('#frm'),Out.Size,Out.Value),0);
  const pcm = async (sizes, limit = Infinity) => {
    const parts = [];
    for (let at = 0; parts.length * channels < limit * channels; at++) {
      const got = await x.read(file,sizes[at % sizes.length],[[Out.Data,40000]]); if (!got) break;
      for (const value of x.samples(got * channels)) parts.push(value / 32768);
      if (parts.length >= limit * channels) break;
    }
    return Float32Array.from(parts);
  };
  return {x,file,pcm,frames:Number(x.view.getBigInt64(Out.Value,true))};
}
// Without counts in the file, Core Audio takes 2112 frames of AAC for priming; these encoders used fewer or more.
for (const [name, rate, channels, frames, first, limit] of [
  ['stereo.mp3',44100,2,40000,0,.02],['mono-vbr.mp3',22050,1,20000,0,.02],['stereo.m4a',44100,2,40000,0,.025],['mono.aac',22050,1,21 * 1024 - 2112,1088,.009],
  ['he.aac',44100,2,23 * 2048 - 4224,-833,.013],
]) test(`ExtAudioFile plays ${name} without its padding, in reads of odd sizes`, async () => {
  const {x,file,pcm,frames:length} = await song(name,rate,channels); assert.equal(length,frames);
  const samples = await pcm([4096,1,777,1153,9000]); assert.equal(samples.length,frames * channels);
  const signal = {rate,channels,from:2000,to:Math.min(frames,39000 * rate / 44100) - 2000}, error = difference(samples,{...signal,first}); assert.ok(error < limit,`${error}`);
  // A seek gives what reading on would have given.
  for (const frame of [15000,3,frames - 700,9216,0]) {
    assert.equal(x.call('Seek',file,frame,0),0); const part = await pcm([500],500), whole = samples.subarray(frame * channels,(frame + part.length / channels) * channels);
    assert.ok(part.every((value,i) => Math.abs(value - whole[i]) < .002),`frame ${frame} of ${name}`);
  }
  assert.equal(x.call('Seek',file,frames,0),0); assert.equal(await x.read(file,100),0);
  assert.equal(await x.call('Dispose',file),0);
});
test('ExtAudioFile resamples and mixes compressed files for the client', async () => {
  const {pcm} = await song('stereo.mp3',22050,1), samples = await pcm([1000]);
  assert.equal(samples.length,20000); assert.ok(difference(samples,{rate:22050,channels:1,from:1000,to:19000}) < .03);
});
test('ExtAudioFile keeps silence in place of damaged packets', async () => {
  const bytes = await fixture('stereo.m4a'), start = bytes.length >> 1; bytes.fill(0xff,start,start + 300);
  const x = player(bytes), file = await x.open(); assert.equal(x.client(file,44100,2),0);
  let total = 0; for (let got; (got = await x.read(file,3000,[[Out.Data,40000]])); ) total += got;
  assert.equal(total,40000);
});
