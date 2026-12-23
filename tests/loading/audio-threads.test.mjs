import {afterEach, beforeAll, describe, expect, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {Cond} from './arm.mjs';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {audioOutput} from './audio-output.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/** Apps whose sound callbacks wait, while the main thread holds what they wait for or stops the sound. */
const WORDS = ['mutex', 'record', 'graph', 'node', 'unit', 'queue', 'buffer', 'entered', 'inside', 'done', 'calls', 'self', 'other'];
const PCM = [...new Uint32Array(Float64Array.of(44_100).buffer), 0x6c70636d, 12, 4, 1, 4, 2, 16, 0], REMOTE_IO = [0x61756f75, 0x72696f63, 0x6170706c, 0, 0];
const RENDER_CALLBACK = 23, RECORD_BYTES = 128, BUFFER_BYTES = 4096, CALLBACK_US = 30_000, QUIET_US = 60_000;

afterEach(() => vi.unstubAllGlobals());

const record = (out, words) => { const {a, load} = out; load(1, 'record'); words.forEach((word, k) => a.li(0, word).str(0, 1, 4 * k)); };
/** The callback `render`, with the app's reference to it, at `record`. */
const callback = out => { const {a, load} = out; load(1, 'record'); a.la(0, 'render').str(0, 1, 0).movImm(0, 0).str(0, 1, 4); };
const unit = {
  open(out) {
    const {a, call, address, load} = out;
    record(out, REMOTE_IO); a.movImm(0, 0); call('_AudioComponentFindNext'); address(1, 'unit'); call('_AudioComponentInstanceNew');
    callback(out); a.subImm(13, 13, 8).str(1, 13, 0).movImm(0, 8).str(0, 13, 4); load(0, 'unit');
    a.movImm(1, RENDER_CALLBACK).movImm(2, 1).movImm(3, 0); call('_AudioUnitSetProperty'); a.addImm(13, 13, 8);
    load(0, 'unit'); call('_AudioUnitInitialize'); load(0, 'unit'); call('_AudioOutputUnitStart');
  },
  stop(out) { out.load(0, 'unit'); out.call('_AudioOutputUnitStop'); },
};
const graph = {
  open(out) {
    const {a, call, address, load} = out;
    address(0, 'graph'); call('_NewAUGraph'); record(out, REMOTE_IO); address(2, 'node'); load(0, 'graph'); call('_AUGraphAddNode');
    load(0, 'graph'); call('_AUGraphOpen'); callback(out); a.mov(3, 1); load(0, 'graph'); load(1, 'node'); a.movImm(2, 0); call('_AUGraphSetNodeInputCallback');
    for (const name of ['Initialize', 'Start']) { load(0, 'graph'); call(`_AUGraph${name}`); }
  },
  stop(out) { out.load(0, 'graph'); out.call('_AUGraphStop'); },
};
/** An audio queue with one buffer, whose callback comes on a thread of the queue's own or on the calling thread's run loop. */
const queue = (onLoop = false) => ({
  open(out) {
    const {a, call, address, load} = out;
    a.movImm(6, 0); if (onLoop) { call('_CFRunLoopGetCurrent'); a.mov(6, 0); }
    record(out, PCM); address(0, 'queue'); a.subImm(13, 13, 16).str(0, 13, 8).movImm(0, 0).str(0, 13, 0).str(0, 13, 4);
    a.mov(0, 1).la(1, 'render').movImm(2, 0).mov(3, 6); call('_AudioQueueNewOutput'); a.addImm(13, 13, 16);
    load(0, 'queue'); a.li(1, BUFFER_BYTES); address(2, 'buffer'); call('_AudioQueueAllocateBuffer');
    enqueue(out); load(0, 'queue'); a.movImm(1, 0); call('_AudioQueueStart');
  },
  stop(out) { out.load(0, 'queue'); out.a.movImm(1, 1); out.call('_AudioQueueStop'); },
});
const enqueue = out => {
  const {a, call, load} = out;
  load(1, 'buffer'); a.li(0, BUFFER_BYTES).str(0, 1, 8); load(0, 'queue'); a.movImm(2, 0).movImm(3, 0); call('_AudioQueueEnqueueBuffer');
};
const allocate = (out, word) => { out.a.li(0, RECORD_BYTES); out.call('_malloc'); out.store(0, word); };
const mutex = (out, name) => { out.load(0, 'mutex'); if (name === 'init') out.a.movImm(1, 0); out.call(`_pthread_mutex_${name}`); };
const count = out => { out.load(0, 'calls'); out.a.addImm(0, 0, 1); out.store(0, 'calls'); };
/** Runs an app that does `main` and whose sound callback does `render`; its exit status is its trail. */
async function start(main, render, bundle) {
  const program = appProgram({selectors: {string: 'stringWithUTF8String:'}, classes: ['NSString'], words: WORDS}, out => {
    allocate(out, 'mutex'); allocate(out, 'record'); mutex(out, 'init'); main(out); out.load(0, 'trail'); out.call('__exit');
  }, {functions: {render: out => { render(out); out.a.movImm(0, 0); }}});
  const app = ipa(macho({...program, libraries: [...LIBRARIES, '/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox']})), audio = audioOutput(0);
  return (await run(app, {timeoutMs: 6000, audioContext: () => audio, ...(bundle && {bundle})})).result.exitStatus;
}
let workers;
beforeAll(async () => { workers = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); }, 60_000);
const KINDS = [['an audio unit', unit], ['an audio graph', graph], ['an audio queue', queue()]];

describe.each([['on one thread', () => undefined], ['with threads on workers', () => workers]])('%s', (_, bundle) => {
test.each(KINDS)('a callback of %s waits for a mutex that the main thread holds', async (_, sound) => {
  expect(await start(out => { mutex(out, 'lock'); sound.open(out); out.until('entered'); mutex(out, 'unlock'); out.until('done'); out.mark(1); },
    out => { out.set('entered'); mutex(out, 'lock'); out.set('done'); mutex(out, 'unlock'); }, bundle())).toBe(1);
}, 10_000);
test.each(KINDS)('%s calls back on a thread of its own', async (_, sound) => {
  expect(await start(out => {
    const {a, call, load} = out;
    sound.open(out); out.until('done'); load(6, 'self'); load(0, 'other'); a.cmp(0, 6).b('same', Cond.EQ); out.mark(2); a.label('same'); out.mark(1);
    call('_pthread_self'); a.cmp(0, 6).b('apart', Cond.NE); out.mark(3); a.label('apart');
  }, out => {
    const {a, call, load, store} = out;
    if (sound !== unit && sound !== graph) enqueue(out);
    call('_pthread_self'); a.mov(6, 0); load(0, 'self'); a.cmpImm(0, 0).b('again', Cond.NE).mov(0, 6); store(0, 'self'); a.b('out');
    a.label('again').mov(0, 6); store(0, 'other'); out.set('done'); a.label('out');
  }, bundle())).toBe(1);
}, 10_000);
test.each(KINDS)('stopping %s waits for the callback that runs and there are no more', async (_, sound) => {
  expect(await start(out => {
    out.mark(1); sound.open(out); out.until('inside'); sound.stop(out); out.digit(); out.load(0, 'inside'); out.digit();
    out.load(0, 'calls'); out.digit(); out.pause(QUIET_US); out.load(0, 'calls'); out.digit();
  }, out => { count(out); out.set('inside'); out.pause(CALLBACK_US); out.set('inside', 0); }, bundle())).toBe(10011);
}, 10_000);
});
test('an audio queue takes no buffer while it stops', async () => {
  expect(await start(out => {
    queue().open(out); out.until('inside'); queue().stop(out); out.load(0, 'other'); out.a.li(1, -66632 >>> 0).cmp(0, 1).b('told', Cond.EQ); out.mark(9);
    out.a.label('told'); enqueue(out); out.a.cmpImm(0, 0).b('taken', Cond.EQ); out.mark(9); out.a.label('taken'); out.mark(1);
  }, out => { out.set('inside'); out.pause(CALLBACK_US); enqueue(out); out.store(0, 'other'); })).toBe(1);
}, 10_000);
test('an audio queue calls back on the run loop it was given', async () => {
  expect(await start(out => {
    const {a, call, address, load} = out;
    out.cls('NSString'); address(2, 'kCFRunLoopDefaultMode'); out.send('string'); out.store(0, 'node');
    out.mark(1); queue(true).open(out); out.pause(QUIET_US); load(0, 'calls'); out.digit();
    a.movImm(8, 50).label('turn'); load(0, 'node'); a.movImm(1, 0).li(2, 0x3f847ae1).movImm(3, 0); call('_CFRunLoopRunInMode');
    load(0, 'done'); a.cmpImm(0, 0).b('over', Cond.NE).subsImm(8, 8, 1).b('turn', Cond.NE); out.mark(8); a.label('over');
    call('_pthread_self'); load(1, 'self'); a.cmp(0, 1).b('own', Cond.EQ); out.mark(9); a.label('own'); load(0, 'calls'); out.digit();
  }, out => { count(out); out.call('_pthread_self'); out.store(0, 'self'); out.set('done'); })).toBe(101);
}, 10_000);
test('a render callback that fails is heard as silence', async () => {
  const program = out => { unit.open(out); out.until('done'); out.mark(1); };
  expect(await start(program, out => { count(out); out.load(0, 'calls'); out.a.cmpImm(0, 3).b('more', Cond.CC); out.set('done'); out.a.label('more').movImm(0, 5).addImm(13, 13, 4).pop(4, 5, 6, 7, 8, 9, 10, 11, 15); })).toBe(1);
}, 10_000);
