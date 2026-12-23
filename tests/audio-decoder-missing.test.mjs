import {afterEach, expect, test, vi} from 'vite-plus/test';
import {audioConverters} from '../src/runtime/audio/converter/imports.ts';
import {inspectAudioFile, tag} from '../src/runtime/audio/files/audio-file.ts';
import {sampleReader} from '../src/runtime/audio/files/sample-reader.ts';
import {audioQueues} from '../src/runtime/audio/queue/audio-queue.ts';
import {prepareDecoder} from '../src/runtime/audio/codecs/decoder-modules.ts';
import {read32, write32} from '../src/runtime/memory/guest-memory.ts';
import {fixture} from './audio-signal.mjs';
import { pumpedThreads } from '../src/runtime/audio/testing/pumped-threads.ts';

const loads = vi.hoisted(() => ({count:0}));
vi.mock('../web/vendor/mpeg-audio.mjs',() => ({default:async () => { loads.count++; throw new Error('offline'); }}));
afterEach(() => vi.useRealTimers());

test('without the decoder module, games get errors at once and a later attempt loads it again', async () => {
  vi.useFakeTimers({toFake:['performance']});
  await prepareDecoder([{name:'_malloc'},{name:'_AudioFileOpenURL'}],['Payload/a.caf']); expect(loads.count).toBe(0);
  await prepareDecoder([{name:'_OBJC_CLASS_$_AVAudioPlayer'}],['Payload/a.mp3','Payload/caf']); expect(loads.count).toBe(0);
  await prepareDecoder([{name:'_malloc'},{name:'_AudioQueueNewOutput'}],[]); expect(loads.count).toBe(1);
  const memory = new Uint8Array(4096), view = new DataView(memory.buffer), cpu = {read:(p,n) => memory.slice(p,p + n),write:(p,v) => memory.set(v,p)}, heap = {alloc:() => 0,zero:() => 0,free() {}};
  const format = (at,words) => { view.setFloat64(at,44100,true); words.forEach((word,i) => write32(cpu,at + 8 + i * 4,word)); };
  format(64,[tag('.mp3'),0,0,1152,0,2,0]); format(128,[tag('lpcm'),12,4,1,4,2,16]); write32(cpu,16,5); write32(cpu,20,5);
  const guest = async () => 0, queues = audioQueues(cpu,heap,guest,() => null,pumpedThreads()), converters = audioConverters(cpu,heap,guest), create = () => converters._AudioConverterNew(i => [64,128,16][i] ?? 0);
  expect(await create()).toBe(tag('fmt?')); expect(read32(cpu,16)).toBe(0);
  expect(await queues.funcs._AudioQueueNewOutput(i => [64,1,0,0,0,0,20][i] ?? 0)).toBe(-66673); expect(loads.count).toBe(1);
  vi.advanceTimersByTime(29_000); await create(); expect(loads.count).toBe(1);
  vi.advanceTimersByTime(2_000); expect(await create()).toBe(tag('fmt?')); expect(loads.count).toBe(2);
  const bytes = await fixture('stereo.mp3'), file = await inspectAudioFile(async (at,n) => bytes.subarray(at,at + n),bytes.length);
  expect(file.count).toBe(36); expect(await sampleReader(file)).toBeUndefined(); expect(loads.count).toBe(2);
  vi.advanceTimersByTime(31_000); await prepareDecoder([{name:'_OBJC_CLASS_$_AVAudioPlayer'}],['Payload/a.mp3','Payload/Music.CAF']); expect(loads.count).toBe(3);
});
