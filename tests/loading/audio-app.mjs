import {appProgram, LIBRARIES} from './app-program.mjs';
import {audioOutput} from './audio-output.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/** Apps whose sound callbacks wait, while the main thread holds what they wait for or stops the sound. */
const WORDS = ['mutex', 'record', 'graph', 'node', 'unit', 'queue', 'buffer', 'entered', 'inside', 'done', 'calls', 'self', 'other'];
const PCM = [...new Uint32Array(Float64Array.of(44_100).buffer), 0x6c70636d, 12, 4, 1, 4, 2, 16, 0], REMOTE_IO = [0x61756f75, 0x72696f63, 0x6170706c, 0, 0];
const RENDER_CALLBACK = 23, RECORD_BYTES = 128, BUFFER_BYTES = 4096;

const record = (out, words) => { const {a, load} = out; load(1, 'record'); words.forEach((word, k) => a.li(0, word).str(0, 1, 4 * k)); };
/** The callback `render`, with the app's reference to it, at `record`. */
const callback = out => { const {a, load} = out; load(1, 'record'); a.la(0, 'render').str(0, 1, 0).movImm(0, 0).str(0, 1, 4); };
export const unit = {
  open(out) {
    const {a, call, address, load} = out;
    record(out, REMOTE_IO); a.movImm(0, 0); call('_AudioComponentFindNext'); address(1, 'unit'); call('_AudioComponentInstanceNew');
    callback(out); a.subImm(13, 13, 8).str(1, 13, 0).movImm(0, 8).str(0, 13, 4); load(0, 'unit');
    a.movImm(1, RENDER_CALLBACK).movImm(2, 1).movImm(3, 0); call('_AudioUnitSetProperty'); a.addImm(13, 13, 8);
    load(0, 'unit'); call('_AudioUnitInitialize'); load(0, 'unit'); call('_AudioOutputUnitStart');
  },
  start(out) { out.load(0, 'unit'); out.call('_AudioOutputUnitStart'); },
  stop(out) { out.load(0, 'unit'); out.call('_AudioOutputUnitStop'); },
  dispose(out) { out.load(0, 'unit'); out.call('_AudioComponentInstanceDispose'); },
};
export const graph = {
  open(out) {
    const {a, call, address, load} = out;
    address(0, 'graph'); call('_NewAUGraph'); record(out, REMOTE_IO); address(2, 'node'); load(0, 'graph'); call('_AUGraphAddNode');
    load(0, 'graph'); call('_AUGraphOpen'); callback(out); a.mov(3, 1); load(0, 'graph'); load(1, 'node'); a.movImm(2, 0); call('_AUGraphSetNodeInputCallback');
    for (const name of ['Initialize', 'Start']) { load(0, 'graph'); call(`_AUGraph${name}`); }
  },
  start(out) { out.load(0, 'graph'); out.call('_AUGraphStart'); },
  stop(out) { out.load(0, 'graph'); out.call('_AUGraphStop'); },
  dispose(out) { out.load(0, 'graph'); out.call('_DisposeAUGraph'); },
};
/** An audio queue with one buffer, whose callback comes on a thread of the queue's own or on the calling thread's run loop. */
export const queue = (onLoop = false) => ({
  open(out) {
    const {a, call, address, load} = out;
    a.movImm(6, 0); if (onLoop) { call('_CFRunLoopGetCurrent'); a.mov(6, 0); }
    record(out, PCM); address(0, 'queue'); a.subImm(13, 13, 16).str(0, 13, 8).movImm(0, 0).str(0, 13, 0).str(0, 13, 4);
    a.mov(0, 1).la(1, 'render').movImm(2, 0).mov(3, 6); call('_AudioQueueNewOutput'); a.addImm(13, 13, 16);
    load(0, 'queue'); a.li(1, BUFFER_BYTES); address(2, 'buffer'); call('_AudioQueueAllocateBuffer');
    enqueue(out); load(0, 'queue'); a.movImm(1, 0); call('_AudioQueueStart');
  },
  start(out) { enqueue(out); out.load(0, 'queue'); out.a.movImm(1, 0); out.call('_AudioQueueStart'); },
  stop(out) { out.load(0, 'queue'); out.a.movImm(1, 1); out.call('_AudioQueueStop'); },
  dispose(out) { out.load(0, 'queue'); out.a.movImm(1, 1); out.call('_AudioQueueDispose'); },
});
export const enqueue = out => {
  const {a, call, load} = out;
  load(1, 'buffer'); a.li(0, BUFFER_BYTES).str(0, 1, 8); load(0, 'queue'); a.movImm(2, 0).movImm(3, 0); call('_AudioQueueEnqueueBuffer');
};
export const allocate = (out, word) => { out.a.li(0, RECORD_BYTES); out.call('_malloc'); out.store(0, word); };
export const mutex = (out, name) => { out.load(0, 'mutex'); if (name === 'init') out.a.movImm(1, 0); out.call(`_pthread_mutex_${name}`); };
export const count = out => { out.load(0, 'calls'); out.a.addImm(0, 0, 1); out.store(0, 'calls'); };
/** Runs an app that does `main` and whose sound callback does `render`; its exit status is its trail. */
export async function start(main, render, bundle, {selectors = {}, classes = [], words = [], functions = {}, settings} = {}) {
  const program = appProgram({selectors: {string: 'stringWithUTF8String:', ...selectors}, classes: ['NSString', ...classes], words: [...WORDS, ...words]}, out => {
    allocate(out, 'mutex'); allocate(out, 'record'); mutex(out, 'init'); main(out); out.load(0, 'trail'); out.call('__exit');
  }, {functions: {...functions, render: out => { render(out); out.a.movImm(0, 0); }}});
  const app = ipa(macho({...program, libraries: [...LIBRARIES, '/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox']})), audio = audioOutput(0);
  return (await run(app, {timeoutMs: 6000, audioContext: () => audio, settings, ...(bundle && {bundle})})).result.exitStatus;
}
export const KINDS = [['an audio unit', unit], ['an audio graph', graph], ['an audio queue', queue()]];
