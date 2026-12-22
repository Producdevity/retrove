import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {audioConverters} from '../src/runtime/audio/converter/imports.ts';
import {tag} from '../src/runtime/audio/files/audio-file-format.ts';
import {read32, write32} from '../src/runtime/memory/guest-memory.ts';
import {difference, packetsOf} from './audio-signal.mjs';

const At = {Source:0x40, Target:0x80, Out:0xc0, Size:0xc4, Count:0xc8, Value:0x100, List:0x140, Descriptions:0x1000, Packets:0x10000, Data:0x40000};
const PROC = 7, FLOAT = 9, SHORT = 12;
/** A converter whose input proc hands over `packets`, at most `most` at a time. */
async function converter(from, to, packets, {most = Infinity, describe = true} = {}) {
  const memory = new Uint8Array(1 << 21), view = new DataView(memory.buffer), asked = []; let next = 0, fail = 0, scratch = 0;
  const cpu = {read:(p,n) => memory.slice(p,p + n),write:(p,v) => memory.set(v,p)};
  const heap = {alloc:() => 0,zero:n => { scratch++; memory.fill(0,0x200,0x200 + n); return 0x200; },free:() => { scratch--; }};
  const guest = async (proc,[ref, count, list, described, user]) => {
    assert.deepEqual([proc,user],[PROC,99]); const wanted = read32(cpu,count); asked.push(wanted);
    if (fail) { write32(cpu,count,0); return fail; }
    const given = packets.slice(next,next + Math.min(most,wanted)); let at = 0; next += given.length; assert.equal(ref,1);
    given.forEach((packet,i) => { cpu.write(At.Packets + at,packet); view.setBigInt64(At.Descriptions + i * 16,BigInt(at),true); write32(cpu,At.Descriptions + i * 16 + 8,0); write32(cpu,At.Descriptions + i * 16 + 12,packet.length); at += packet.length; });
    write32(cpu,count,given.length); write32(cpu,list + 8,at); write32(cpu,list + 12,At.Packets); if (describe) write32(cpu,described,At.Descriptions);
    return 0;
  };
  const describeFormat = (at,[id, rate, frames, channels, flags = 0]) => {
    const bits = id === 'lpcm' ? flags === FLOAT ? 32 : 16 : 0, frame = bits / 8 * channels;
    view.setFloat64(at,rate,true); [tag(id),flags,frame,frames,frame,channels,bits,0].forEach((word,i) => write32(cpu,at + 8 + i * 4,word));
  };
  const api = audioConverters(cpu,heap,guest), call = (name,...args) => api['_AudioConverter' + name](i => args[i] ?? 0);
  describeFormat(At.Source,from); describeFormat(At.Target,to);
  const status = await call('New',At.Source,At.Target,At.Out), ref = read32(cpu,At.Out), [, , , channels, flags] = to, bytes = flags === FLOAT ? 4 : 2;
  return {
    status, ref, call, asked, view, cpu, rewind:(at = 0) => { next = at; }, failWith:value => { fail = value; }, scratch:() => scratch,
    async fill(frames) {
      write32(cpu,At.Count,frames); write32(cpu,At.List,1); write32(cpu,At.List + 4,channels); write32(cpu,At.List + 8,frames * channels * bytes); write32(cpu,At.List + 12,At.Data);
      const result = await call('FillComplexBuffer',ref,PROC,99,At.Count,At.List,0), got = read32(cpu,At.Count);
      assert.equal(read32(cpu,At.List + 8),got * channels * bytes);
      return {status:result, samples:Float32Array.from({length:got * channels},(_,i) => bytes === 4 ? view.getFloat32(At.Data + i * 4,true) : view.getInt16(At.Data + i * 2,true) / 32768)};
    },
    async all(sizes) {
      const parts = []; for (let i = 0;; i++) { const {status:result, samples} = await this.fill(sizes[i % sizes.length]); assert.equal(result,0); if (!samples.length) break; parts.push(...samples); }
      return Float32Array.from(parts);
    },
    set(id,words) { const data = words instanceof Uint8Array ? words : new Uint8Array(Uint32Array.from(words).buffer); cpu.write(At.Value,data); return call('SetProperty',ref,tag(id),data.length,At.Value); },
    get(id,size = 40,value = 0) { write32(cpu,At.Size,size); write32(cpu,At.Value,value); const result = call('GetProperty',ref,tag(id),At.Size,At.Value); return result || Array.from({length:read32(cpu,At.Size) / 4},(_,i) => read32(cpu,At.Value + i * 4)); },
  };
}
const MP3 = ['.mp3',44100,1152,2], AAC = ['aac ',22050,1024,1], HE = ['aach',44100,2048,2];

test('AudioConverter decodes MP3 packets in fills of odd sizes', async () => {
  const packets = await packetsOf('stereo.mp3'), x = await converter(MP3,['lpcm',44100,1,2,FLOAT],packets); assert.equal(x.status,0);
  const samples = await x.all([1000,1,4097,333]); assert.equal(samples.length,36 * 1152 * 2);
  assert.deepEqual(x.get('prim'),[0,0]); assert.ok(difference(samples.subarray(576 * 2),{rate:44100,channels:2,from:2000,to:38000}) < .02);
  assert.equal(x.asked[0],2); assert.equal(x.scratch(),0);
  assert.equal(x.call('Reset',x.ref),0); x.rewind();
  const small = await converter(MP3,['lpcm',44100,1,2,FLOAT],packets,{most:1}); assert.deepEqual(await small.all([8192]),samples); assert.deepEqual(await x.all([5000]),samples);
  assert.equal(x.call('Dispose',x.ref),0); assert.equal(x.call('Dispose',x.ref),-50);
});
test('AudioConverter leaves out the priming it is told about and nothing else, as on macOS', async () => {
  const packets = await packetsOf('mono.aac'), to = ['lpcm',22050,1,1,SHORT], x = await converter(AAC,to,packets);
  assert.deepEqual(x.get('prim'),[0,0]);
  const usual = await x.all([700]); assert.equal(usual.length,21504);
  assert.ok(difference(usual.subarray(1024),{rate:22050,channels:1,from:2000,to:19000}) < .01);
  assert.equal(x.set('prim',[1024,480]),0); assert.equal(x.call('Reset',x.ref),0); x.rewind();
  const exact = await x.all([1111]); assert.deepEqual([exact.length,x.get('prim')],[20480,[1024,480]]); assert.ok(difference(exact,{rate:22050,channels:1,from:2000,to:19000}) < .01);
  const late = await converter(AAC,to,packets); late.set('prim',[2112,0]); assert.equal((await late.all([4096])).length,19392);
  const mp3 = await converter(MP3,['lpcm',44100,1,2,FLOAT],await packetsOf('stereo.mp3')); mp3.set('prim',[576,896]); const song = await mp3.all([999]);
  assert.equal(song.length,40896 * 2); assert.ok(difference(song,{rate:44100,channels:2,from:2000,to:39000}) < .02);
  const half = await converter(['.mp3',22050,576,1],to,await packetsOf('mono-vbr.mp3')), voice = await half.all([999]); assert.equal(voice.length,21312); assert.ok(difference(voice.subarray(576),{rate:22050,channels:1,from:2000,to:19000}) < .02);
  const none = await converter(AAC,to,packets); none.set('prim',[1024,0]); assert.equal(none.set('prmm',[2]),0); assert.equal((await none.all([4096])).length,21 * 1024);
});
test('AudioConverter decodes HE-AAC, and resamples what it decodes', async () => {
  const x = await converter(HE,['lpcm',22050,1,1,SHORT],await packetsOf('he.aac')); assert.equal(x.status,0);
  assert.deepEqual(x.get('prim'),[0,0]); const samples = await x.all([3000]);
  assert.equal(samples.length,23 * 2048 / 2);
});
test('AudioConverter gives HE-AAC where Core Audio does, to the last frame', async () => {
  const packets = await packetsOf('he.aac'), to = ['lpcm',44100,1,2,FLOAT];
  for (const [prime, most] of [[[0,0],9],[[4095,0],1],[[4095,500],9],[[4095,3000],2]]) {
    const x = await converter(HE,to,packets,{most}); assert.equal(x.set('prim',prime),0); const samples = await x.all([1000,4097]);
    assert.equal(samples.length,(47104 - prime[0]) * 2);
    const error = difference(samples.subarray((4095 - prime[0]) * 2),{rate:44100,channels:2,from:2000,to:38000}); assert.ok(error < .013,`${prime}: ${error}`);
    x.rewind(); assert.equal(x.call('Reset',x.ref),0); assert.deepEqual(await x.all([3000]),samples);
  }
});
test('compressed converters have the properties of a decoder', async () => {
  const x = await converter(AAC,['lpcm',22050,1,1,SHORT],await packetsOf('mono.aac')), descriptor = Uint8Array.of(0x13,0x88);
  assert.equal(x.set('dmgc',descriptor),0); assert.equal((await x.fill(100)).samples.length,100);
  assert.equal(x.set('dmgc',Uint8Array.of(0x0b,0x88)),tag('fmt?'));
  assert.equal(x.set('prim',[1]),tag('!siz')); assert.equal(x.set('prmm',[3]),-50); assert.equal(x.set('cmgc',[1]),tag('prop'));
  assert.deepEqual([x.get('xips'),x.get('xops'),x.get('cibs',4,4096),x.get('cobs',4,4096)],[[768],[2],[1536],tag('prop')]);
  assert.equal(x.get('acid')[2],tag('aac ')); assert.equal(x.call('ConvertBuffer',x.ref,768,At.Packets,At.Size,At.Data),tag('op??'));
});
test('an input proc can stop a conversion, and must describe packets', async () => {
  const packets = await packetsOf('stereo.mp3'), to = ['lpcm',44100,1,2,SHORT], x = await converter(MP3,to,packets);
  assert.equal((await x.fill(1500)).samples.length,3000); x.failWith(-1234);
  const cut = await x.fill(4000); assert.deepEqual([cut.status,cut.samples.length],[-1234,(2304 - 529 - 1500) * 2]);
  x.failWith(0); assert.equal((await x.fill(4000)).samples.length,8000);
  const bare = await converter(MP3,to,packets,{describe:false}); assert.equal((await bare.fill(5000)).status,tag('!pkd'));
  assert.equal((await bare.fill(100)).samples.length,200,'a single packet needs no description');
});
test('damaged packets do not end a conversion or shift what follows', async () => {
  const packets = await packetsOf('stereo.mp3'); packets[9] = Uint8Array.from(packets[9],value => value ^ 0x5a);
  const x = await converter(MP3,['lpcm',44100,1,2,FLOAT],packets), samples = await x.all([4096]);
  assert.equal(samples.length,36 * 1152 * 2); assert.ok(difference(samples.subarray(576 * 2),{rate:44100,channels:2,from:15 * 1152,to:38000}) < .02);
});
test('formats without a decoder are refused', async () => {
  for (const from of [['aacp',44100,2048,2],['alac',44100,4096,2],['aac ',0,1024,2],['.mp3',44100,1152,3]])
    assert.equal((await converter(from,['lpcm',44100,1,2,SHORT],[])).status,tag('fmt?'));
  assert.equal((await converter(['lpcm',44100,1,2,SHORT],['aac ',44100,1024,2],[])).status,tag('fmt?'));
});
