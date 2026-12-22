import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {inspectAudioFile} from '../src/runtime/audio/files/audio-file.ts';
import {decodePlayerAudio} from '../src/runtime/audio/player/decoder.ts';
import {measureLevels} from '../src/runtime/audio/player/meters.ts';
import {WebPlayerOutput} from '../src/runtime/audio/player/output.ts';
import {StreamedSound} from '../src/runtime/audio/player/streamed-sound.ts';
import {PlayerTransport} from '../src/runtime/audio/player/transport.ts';
import {CAF, cafOf, packetsOf} from './audio-signal.mjs';

const inspect = ({read,size}) => inspectAudioFile(read,size), turn = () => new Promise(done => setTimeout(done,0)), settle = async () => { for (let i = 0; i < 6; i++) await turn(); };
/** An audio context whose clock the test turns, and which mixes what its sources would play. */
function fakeContext(sampleRate = 100) {
  const sources = []; let most = 0;
  const node = () => ({connect() {},disconnect() {},gain:{value:1},pan:{value:0}});
  const context = {sampleRate,currentTime:0,state:'running',destination:node(),createGain:node,createStereoPanner:node,decodeAudioData() { throw new Error('the browser does not know CAF'); },
    createBuffer:(channels,length,rate) => { const data = Array.from({length:channels},() => new Float32Array(length)); return {length,sampleRate:rate,duration:length / rate,numberOfChannels:channels,getChannelData:i => data[i]}; },
    createBufferSource() { const source = {...node(),playbackRate:{value:1},onended:null,done:false,start(when,offset) { this.from = when; this.offset = offset; sources.push(this); },stop(at) { this.done ||= at === undefined; this.to = Math.min(this.to ?? Infinity,at ?? context.currentTime); }}; return source; }};
  return {context,sources,get most() { return most; },
    async advance(to) { while (context.currentTime < to) { context.currentTime = Math.min(to,context.currentTime + .25); for (const source of sources) if (!source.done && source.to <= context.currentTime) { source.done = true; source.onended?.(); } await settle(); most = Math.max(most,sources.filter(source => !source.done).length); } },
    /** The sample heard at each output frame, and how many sources gave one. */
    heard(from,to) { const result = []; for (let i = Math.round(from * sampleRate); i < Math.round(to * sampleRate); i++) { const t = i / sampleRate, on = sources.filter(s => s.from <= t + 1e-9 && t < s.to - 1e-9); result.push([on.length,on.length ? on[0].buffer.getChannelData(0)[Math.round((on[0].offset + (t - on[0].from) * on[0].playbackRate.value) * on[0].buffer.sampleRate)] : 0]); } return result; }};
}
/** Ten seconds in which every sample tells its frame. */
const reader = (frames = 1000, read) => { const log = {closed:0,reads:[]}; return {log,frames,format:{rate:100,channels:1},close() { log.closed++; },read:read ?? (async (at,n) => { assert.ok(at >= 0 && at + n <= frames); log.reads.push([at,n]); return Float32Array.from({length:n},(_,i) => at + i); })}; };
const player = async (file = reader()) => { const fake = fakeContext(), sound = await StreamedSound.open(file,fake.context); await fake.advance(1); return {fake,sound,file,player:new PlayerTransport(sound,new WebPlayerOutput(fake.context))}; };
const frames = (heard,first,step = 1) => { heard.forEach(([sources,value],i) => { assert.equal(sources,1,`${i}`); assert.equal(value,(first + i * step) % 1000,`${i}`); }); };

test('a streamed sound plays every frame once, with few parts waiting, and then ends', async () => {
  const x = await player(); assert.deepEqual([x.sound.duration,x.sound.length,x.sound.numberOfChannels],[10,1000,1]);
  assert.equal(x.player.play(),true); await settle(); await x.fake.advance(6); assert.equal(x.player.currentTime,5); assert.ok(x.fake.most <= 4);
  await x.fake.advance(10.75); assert.equal(x.player.completionPending,false); await x.fake.advance(11.25); assert.equal(x.player.takeCompletion(),true); assert.equal(x.player.playing,false); assert.equal(x.player.currentTime,0);
  // It starts a hundredth of a second late, but whole.
  frames(x.fake.heard(1.01,11.01),0); assert.equal(x.fake.heard(11.01,12).some(([sources]) => sources),false);
  x.player.close(); assert.equal(x.file.log.closed,1);
});
test('a streamed sound loops, seeks, pauses and changes its speed', async () => {
  const x = await player(); x.player.numberOfLoops = 1; x.player.play(); await settle(); await x.fake.advance(13); frames(x.fake.heard(1.01,13),0); assert.equal(x.player.currentTime,2);
  x.player.seek(9); await settle(); await x.fake.advance(13.5); frames(x.fake.heard(13.02,13.5),901); x.player.pause(); assert.equal(x.player.currentTime,9.5);
  await x.fake.advance(15); assert.equal(x.fake.heard(13.5,15).some(([sources]) => sources),false);
  x.player.enableRate = true; x.player.rate = 2; x.player.play(); await settle(); await x.fake.advance(15.2); frames(x.fake.heard(15.02,15.2),952,2);
  await x.fake.advance(16); assert.equal(x.player.takeCompletion(),true,'the loop was used up');
  x.player.numberOfLoops = -1; x.player.play(); await settle(); await x.fake.advance(40); assert.equal(x.player.playing,true); x.player.stop(); assert.equal(x.fake.sources.every(source => source.done),true);
});
test('a page that is busy for longer than the parts last goes on at the right place', async () => {
  const x = await player(reader(3000)); x.player.play(); await settle(); x.fake.context.currentTime = 15.5; await x.fake.advance(15.75); await x.fake.advance(18);
  x.fake.heard(16,18).forEach(([sources,value],i) => { assert.equal(sources,1); assert.equal(value,1499 + i); });
});
test('a sound that cannot be read on ends, and does not stop the game', async () => {
  const x = await player(reader(1000,async (at,n) => { if (at >= 400) throw new Error('read'); return new Float32Array(n); })); x.player.play(); await settle(); await x.fake.advance(6); assert.equal(x.player.takeCompletion(),true);
});
test('the meters follow a streamed sound', async () => {
  const x = await player(reader(1000,async (at,n) => Float32Array.from({length:n},(_,i) => at + i >= 500 ? .5 : 0))); x.player.play(); await settle(); await x.fake.advance(4);
  assert.equal(measureLevels(x.sound,x.player.currentTime,1)[0].peak,-160); await x.fake.advance(8); assert.ok(Math.abs(measureLevels(x.sound,x.player.currentTime,1)[0].peak + 6.02) < .01);
});
test('AVAudioPlayer plays minutes of music in a CAF file without decoding it first', async () => {
  const packets = await packetsOf('stereo.mp3'), many = Array.from({length:8000},(_,i) => packets[i % packets.length]), total = many.length * 1152, valid = total - 576;
  const {context} = fakeContext(44100), bytes = cafOf(many,{...CAF['stereo.mp3'],valid,remainder:0}); let made = 0, largest = 0;
  const create = context.createBuffer; context.createBuffer = (channels,length,rate) => { made++; largest = Math.max(largest,length); return create(channels,length,rate); };
  const sound = await decodePlayerAudio(bytes,context,inspect); assert.ok(sound instanceof StreamedSound); assert.equal(sound.length,valid); assert.ok(sound.duration > 200); assert.equal(made,1); assert.ok(largest < 100000);
  // The same packets come round every 36, so the sound does as well.
  const early = await sound.part(100000,() => true), at = early.start + 36 * 1152 * 100, late = await sound.part(at,() => true), shift = at - late.start, length = late.frames - shift; assert.ok(length > 1000);
  const [one, other] = [early,late].map(({buffer}) => buffer.getChannelData(1)); assert.ok(one.some(value => Math.abs(value) > .1));
  assert.ok(one.subarray(0,length).every((value,i) => Math.abs(value - other[shift + i]) < 1e-5)); sound.close();
});

test('a voice that starts again uses the parts that are decoded, and unchanged settings do not start one', async () => {
  const x = await player(), {log} = x.file; x.player.play(); await settle(); assert.deepEqual(log.reads.map(([at]) => at),[0,200,400,600]); const started = x.fake.sources.length;
  x.player.numberOfLoops = 0; x.player.rate = 1; x.player.enableRate = true; x.player.enableRate = false; x.player.rate = 2; x.player.rate = 1; await settle(); assert.equal(x.fake.sources.length,started);
  await x.fake.advance(1.5); x.player.numberOfLoops = 1; await settle(); x.player.seek(3); await settle(); x.player.pause(); x.player.play(); await settle();
  assert.deepEqual(log.reads.map(([at]) => at),[0,200,400,600,800],'only what the later place needs'); await x.fake.advance(3); frames(x.fake.heard(1.52,3),301);
});
test('the page gets a turn between parts, and a seek leaves out what the last one asked for', async () => {
  const x = await player(reader(6000)), {log} = x.file; x.player.play(); let most = 0, before = log.reads.length;
  for (let i = 0; i < 8; i++) { await turn(); most = Math.max(most,log.reads.length - before); before = log.reads.length; } assert.ok(most <= 1,`${most}`); assert.equal(log.reads.length,4);
  for (let at = 10; at < 50; at += 2) x.player.seek(at); await settle(); assert.deepEqual(log.reads.slice(4).map(([at]) => at),[4800,5000,5200,5400]);
});
test('what a page missed while it stood still is not decoded', async () => {
  const x = await player(reader(100000)), {log} = x.file; x.player.numberOfLoops = 1; x.player.play(); await settle(); const before = log.reads.length;
  x.fake.context.currentTime = 601; await x.fake.advance(601.25); await settle(); assert.deepEqual(log.reads.slice(before).map(([at]) => at),[60000,60200,60400,60600]);
  await x.fake.advance(603); x.fake.heard(601.5,603).forEach(([sources,value],i) => { assert.equal(sources,1); assert.equal(value,60049 + i); });
  x.fake.context.currentTime = 2500; await x.fake.advance(2500.25); assert.equal(x.player.takeCompletion(),true,'both rounds are over'); assert.ok(log.reads.length <= before + 5);
});
test('no part starts at an offset or time that a browser refuses, at any rate', async () => {
  for (const [rate, speed] of [[44100,1],[22050,1.1],[11025,.7]]) for (const offset of [.1,1.2345,3.9999]) {
    const fake = fakeContext(48000), sound = await StreamedSound.open({...reader(rate * 40,async (at,n) => new Float32Array(n)),format:{rate,channels:1}},fake.context); await fake.advance(.1);
    new WebPlayerOutput(fake.context).play(sound,.1 + offset / 3,offset,Infinity,speed,1,0,() => {}); await settle(); await fake.advance(5); const {sources} = fake; assert.ok(sources.length > 4);
    sources.forEach((source,i) => { assert.ok(source.offset >= 0 && source.from < source.to); if (i) assert.equal(source.from,sources[i - 1].to); });
  }
});
