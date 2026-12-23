import {afterEach, beforeAll, describe, expect, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {Cond} from './arm.mjs';
import {count, enqueue, graph, KINDS, mutex, queue, start, unit} from './audio-app.mjs';

const CALLBACK_US = 30_000, QUIET_US = 60_000;
afterEach(() => vi.unstubAllGlobals());

let workers;
beforeAll(async () => { workers = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); }, 60_000);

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
