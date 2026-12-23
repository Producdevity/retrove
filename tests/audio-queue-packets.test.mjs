import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {audioQueues} from '../src/runtime/audio/queue/audio-queue.ts';
import {PacketStream} from '../src/runtime/audio/queue/audio-queue-packets.ts';
import {tag} from '../src/runtime/audio/files/audio-file-format.ts';
import {read32, write32} from '../src/runtime/memory/guest-memory.ts';
import {difference, packetsOf} from './audio-signal.mjs';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

const At = {Format:0x40, Float:0x80, Out:0xc0, Size:0xc4, Value:0x100};
const FORMATS = {'stereo.mp3':['.mp3',44100,1152,2],'mono.aac':['aac ',22050,1024,1],'he.aac':['aach',44100,2048,2]};
/** A queue whose buffers are rendered as fast as the test asks, with samples as floats. */
async function open(name, {offline = true, format = FORMATS[name]} = {}) {
  const memory = new Uint8Array(1 << 23), view = new DataView(memory.buffer), returned = [], nodes = []; let next = 0x1000;
  const cpu = {read:(p,n) => memory.slice(p,p + n),write:(p,v) => memory.set(v,p)};
  const heap = {alloc:n => (next += (n + 7) & ~7) - ((n + 7) & ~7),zero(n) { return this.alloc(n); },free:() => {}};
  const context = {currentTime:0,state:'running',destination:{},
    createBuffer:(channels,length,rate) => { const data = Array.from({length:channels},() => new Float32Array(length)); return {duration:length / rate,getChannelData:i => data[i],data}; },
    createGain:() => ({gain:{value:1},connect() {},disconnect() {}}),
    createBufferSource:() => { const node = {connect() {},disconnect() {},stop() {},start(at) { nodes.push({node,at}); }}; return node; }};
  const threads = pumpedThreads(), audio = audioQueues(cpu,heap,async (_,[, , buffer]) => { returned.push(buffer); return 0; },() => offline ? null : context,threads), call = (f,...args) => audio.funcs['_AudioQueue' + f](i => args[i] ?? 0);
  const [id, rate, frames, channels] = format, asbd = (at,words) => { view.setFloat64(at,rate,true); words.forEach((word,i) => write32(cpu,at + 8 + i * 4,word)); };
  asbd(At.Format,[tag(id),0,0,frames,0,channels,0,0]); asbd(At.Float,[tag('lpcm'),9,channels * 4,1,channels * 4,channels,32,0]);
  const status = await call('NewOutput',At.Format,1,2,0,0,0,At.Out), queue = read32(cpu,At.Out);
  if (status) return {status,queue,close:() => audio.close()};
  if (offline) assert.equal(call('SetOfflineRenderFormat',queue,At.Float,0),0);
  assert.equal(call('AllocateBuffer',queue,1 << 21,At.Out),0); const target = read32(cpu,At.Out);
  return {
    status, queue, call, audio, threads, context, nodes, returned, cpu, view, rate, channels, frames, close:() => audio.close(),
    /** A buffer that holds the packets, described in memory of its own or by the buffer. */
    buffer(packets, own = false) {
      const size = packets.reduce((sum,packet) => sum + packet.length,0), described = own ? packets.length : 0;
      assert.equal(call('AllocateBufferWithPacketDescriptions',queue,size,described,At.Out),0);
      const buffer = read32(cpu,At.Out), data = read32(cpu,buffer + 4), descriptions = own ? read32(cpu,buffer + 20) : heap.alloc(packets.length * 16); let at = 0;
      packets.forEach((packet,i) => { cpu.write(data + at,packet); view.setBigInt64(descriptions + i * 16,BigInt(at),true); write32(cpu,descriptions + i * 16 + 12,packet.length); at += packet.length; });
      write32(cpu,buffer + 8,size); if (own) write32(cpu,buffer + 24,packets.length);
      return {buffer, count:own ? 0 : packets.length, descriptions:own ? 0 : descriptions};
    },
    enqueue(packets, start = 0, end = 0, own = false) {
      const {buffer, count, descriptions} = this.buffer(packets,own);
      assert.equal(call('EnqueueBufferWithParameters',queue,buffer,count,descriptions,start,end,0,0,0,0),0); return buffer;
    },
    async render(frames) {
      assert.equal(await call('OfflineRender',queue,0,target,frames),0); const data = read32(cpu,target + 4);
      return Float32Array.from({length:read32(cpu,target + 8) / 4},(_,i) => view.getFloat32(data + i * 4,true));
    },
  };
}
const LIMIT = {'stereo.mp3':.02,'mono.aac':.01,'he.aac':.013}, DELAY = {'stereo.mp3':576,'mono.aac':1024,'he.aac':4095};
for (const name of Object.keys(FORMATS)) test(`AudioQueue plays ${name} across buffers as one stream`, async () => {
  const packets = await packetsOf(name), x = await open(name), {rate, channels, frames} = x; assert.equal(x.status,0);
  const buffers = [x.enqueue(packets.slice(0,5)),x.enqueue(packets.slice(5,6),0,0,true),x.enqueue(packets.slice(6))]; assert.equal(x.call('Flush',x.queue),0); assert.equal(x.call('Start',x.queue,0),0);
  const parts = []; for (const wanted of [1,4999,20000,1 << 17]) parts.push(...await x.render(wanted));
  assert.equal(parts.length,packets.length * frames * channels); assert.deepEqual(x.returned,buffers);
  const error = difference(Float32Array.from(parts).subarray(DELAY[name] * channels),{rate,channels,from:2000,to:38000 * rate / 44100}); assert.ok(error < LIMIT[name],`${error}`);
  assert.equal(x.call('Dispose',x.queue,1),0); x.close();
});
test('trimming priming and remainder makes a loop of compressed packets seamless', async () => {
  const packets = await packetsOf('stereo.mp3'), x = await open('stereo.mp3'), rounds = 3;
  for (let round = 0; round < rounds; round++) { x.enqueue(packets.slice(0,20),576); x.enqueue(packets.slice(20),0,896); }
  x.call('Start',x.queue,0); const samples = await x.render(1 << 17); assert.equal(samples.length,rounds * 40000 * 2);
  for (let round = 0; round < rounds; round++) assert.ok(difference(samples.subarray(round * 80000,(round + 1) * 80000),{rate:44100,channels:2,from:1200,to:39000}) < .02);
  x.close();
});
test('a new stream after a flush starts without what the last one left behind', async () => {
  const packets = await packetsOf('stereo.mp3'), x = await open('stereo.mp3'); x.enqueue(packets.slice(0,3)); x.enqueue(packets.slice(10,30)); assert.equal(x.call('Flush',x.queue),0); x.enqueue(packets.slice(0,3)); x.call('Flush',x.queue);
  // The last 529 frames of the first buffer already hold some of the packet after it.
  x.call('Start',x.queue,0); const samples = await x.render(1 << 17), size = 3 * 1152 * 2; assert.equal(samples.length,26 * 1152 * 2); assert.deepEqual(samples.subarray(-size,-529 * 2),samples.subarray(0,size - 529 * 2)); x.close();
});
test('long buffers are decoded only as they come due', async () => {
  const [packet] = await packetsOf('stereo.mp3'); let decoded = 0; const decoder = {channels:1,packetFrames:10,decode:() => new Float32Array(10).fill(++decoded),delay:0,reset:() => { decoded = 0; }};
  const items = new PacketStream(decoder).items(5,Array.from({length:1000},() => packet),{start:335,frames:9000,silence:2});
  assert.equal(items.reduce((sum,item) => sum + item.frames,0),9002); assert.deepEqual(items.filter(item => item.last),items.slice(-1)); assert.equal(decoded,0);
  const first = items[0].samples(), second = items[1].samples(); assert.equal(first.length,items[0].frames); assert.deepEqual([...first],[0,0]); assert.deepEqual([...second.subarray(0,6)],[34,34,34,34,34,35]);
  assert.equal(decoded,64); const rest = items.slice(1).flatMap(item => [...item.samples()]); assert.equal(rest.length,items.slice(1).reduce((sum,item) => sum + item.frames,0));
  assert.equal(rest.at(-1),934); assert.equal(decoded,1000);
});
test('AudioQueue schedules compressed parts one after the other and returns the buffer once', async () => {
  const packets = await packetsOf('stereo.mp3'), x = await open('stereo.mp3',{offline:false}); const buffer = x.enqueue([...packets,...packets]);
  assert.equal(x.call('Prime',x.queue,0,At.Value),0); assert.equal(read32(x.cpu,At.Value),72 * 1152 - 529,'the decoder holds the rest');
  x.call('Start',x.queue,0); await x.threads.pump(); assert.equal(x.nodes.length,1);
  while (x.nodes.length < 3) { x.context.currentTime += .1; await x.threads.pump(); }
  assert.deepEqual(x.nodes.map(({node}) => node.buffer.data[0].length),[32 * 1152 - 529,32 * 1152,8 * 1152]);
  for (const i of [1,2]) assert.ok(Math.abs(x.nodes[i].at - x.nodes[i - 1].at - x.nodes[i - 1].node.buffer.duration) < 1e-9);
  x.nodes[0].node.onended(); await x.threads.pump(); assert.deepEqual(x.returned,[]);
  x.nodes[1].node.onended(); x.nodes[2].node.onended(); await x.threads.pump(); assert.deepEqual(x.returned,[buffer]);
  x.close();
});
test('AudioQueue refuses what it cannot decode, with Core Audio errors', async () => {
  for (const format of [['aacp',44100,2048,2],['alac',44100,4096,2],['aac ',12345,1024,2]]) { const x = await open('',{format}); assert.deepEqual([x.status,x.queue],[-66673,0]); }
  const x = await open('mono.aac'), packets = await packetsOf('mono.aac'), {buffer} = x.buffer(packets.slice(0,2));
  assert.equal(x.call('EnqueueBuffer',x.queue,buffer,0,0),-66682,'packets nobody describes');
  x.cpu.write(At.Value,Uint8Array.of(0x13,0x88)); assert.equal(x.call('SetProperty',x.queue,tag('aqmc'),At.Value,2),0);
  x.cpu.write(At.Value,Uint8Array.of(0x0b,0x88)); assert.equal(x.call('SetProperty',x.queue,tag('aqmc'),At.Value,2),-66675);
  x.close();
});

test('a loop of HE-AAC packets is seamless, though its decoder is late', async () => {
  // Core Audio starts this signal at frame 4095, so one more frame is played here. A small remainder makes the end of a round come with the next one.
  const packets = await packetsOf('he.aac'), x = await open('he.aac'), rounds = 3, end = 300, length = 47104 - 4094 - end;
  for (let round = 0; round < rounds; round++) { x.enqueue(packets.slice(0,1),2047); x.enqueue(packets.slice(1,12),2047);  x.enqueue(packets.slice(12),0,end); }
  assert.equal(x.call('Stop',x.queue,0),0); x.call('Start',x.queue,0);
  const samples = await x.render(1 << 18); assert.equal(samples.length,rounds * length * 2);
  for (let round = 0; round < rounds; round++) { const error = difference(samples.subarray((round * length + 1) * 2),{rate:44100,channels:2,from:1500,to:38000}); assert.ok(error < .013,`${round}: ${error}`); }
  assert.equal(x.returned.length,9); x.close();
});
test('a stopping queue plays what its decoder still holds before it stops', async () => {
  const x = await open('he.aac',{offline:false}), buffer = x.enqueue((await packetsOf('he.aac')).slice(0,4)); x.call('Start',x.queue,0); assert.equal(x.call('Stop',x.queue,0),0);
  await x.threads.pump(); while (x.nodes.length < 2) { x.context.currentTime += .05; await x.threads.pump(); }
  assert.deepEqual(x.nodes.map(({node}) => node.buffer.data[0].length),[4 * 2048 - 962,962]); assert.equal(x.call('Dispose',x.queue,0),0);
  x.nodes[0].node.onended(); await x.threads.pump(); assert.deepEqual(x.returned,[buffer]); assert.notEqual(x.call('Flush',x.queue),-66682,'the queue is still there');
  x.nodes[1].node.onended(); await x.threads.pump(); assert.equal(x.call('Flush',x.queue),-66682);
});

for (const name of ['stereo.mp3','he.aac']) test(`a queue of ${name} that plays no more is disposed of without its tail`, async () => {
  const gone = x => x.call('Flush',x.queue) === -66682, played = async options => {
    const x = await open(name,options); x.enqueue((await packetsOf(name)).slice(0,4)); x.call('Start',x.queue,0); if (options.offline) { await x.render(1 << 15); return x; }
    await x.threads.pump(); x.nodes[0].node.onended(); await x.threads.pump(); assert.equal(x.returned.length,1); return x;
  };
  const paused = await played({offline:false}); paused.call('Pause',paused.queue); assert.equal(paused.call('Dispose',paused.queue,0),0); assert.ok(gone(paused));
  const silent = await played({offline:false}); silent.context.state = 'suspended'; silent.call('Dispose',silent.queue,0); assert.ok(gone(silent));
  const offline = await played({offline:true}); offline.call('Dispose',offline.queue,0); assert.ok(gone(offline));
  // One that runs plays its tail first, unless it is paused before that has ended.
  const running = await played({offline:false}); running.call('Dispose',running.queue,0); assert.ok(!gone(running)); running.context.currentTime = .1; await running.threads.pump(); assert.equal(running.nodes.length,2); running.call('Pause',running.queue); await running.threads.pump(); assert.ok(gone(running));
  const waiting = await open(name,{offline:false}); waiting.enqueue((await packetsOf(name)).slice(0,4)); waiting.call('Dispose',waiting.queue,0); assert.ok(!gone(waiting),'its buffer has yet to play'); waiting.close();
});
