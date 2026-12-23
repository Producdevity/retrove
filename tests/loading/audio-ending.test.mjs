import {afterEach, beforeAll, describe, expect, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {Cond} from './arm.mjs';
import {count, enqueue, KINDS, mutex, queue, start} from './audio-app.mjs';

/** Apps that end their sound in ways that race with its callback, or from within it. */
const FLICKER_MS = 45, RETURNS = 3, QUIET_US = 60_000, IS_RUNNING = 0x6171726e, DEALLOC = 'dealloc';
afterEach(() => vi.unstubAllGlobals());
let workers;
beforeAll(async () => { workers = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); }, 60_000);

/** The callback says that it is there and then wants the mutex the main thread holds. */
const wanting = out => { count(out); out.set('entered'); mutex(out, 'lock'); out.set('done'); mutex(out, 'unlock'); };
/** Runs the main run loop for a moment, some times. */
const turns = (out, times) => {
  const {a, call, load} = out;
  a.movImm(8, times).label('turn'); load(0, 'node'); a.movImm(1, 0).li(2, 0x3f847ae1).movImm(3, 0); call('_CFRunLoopRunInMode'); a.subsImm(8, 8, 1).b('turn', Cond.NE);
};
const modeName = out => { out.cls('NSString'); out.address(2, 'kCFRunLoopDefaultMode'); out.send('string'); out.store(0, 'node'); };

describe.each([['on one thread', () => undefined], ['with threads on workers', () => workers]])('%s', (_, bundle) => {
  test.each(KINDS)('%s stops while the caller holds the mutex its callback wants', async (_, sound) => {
    expect(await start(out => {
      mutex(out, 'lock'); sound.open(out); out.until('entered'); sound.stop(out); out.test(); mutex(out, 'unlock');
      out.until('done'); out.pause(QUIET_US); out.load(0, 'calls'); out.digit();
    }, wanting, bundle())).toBe(11);
  }, 10_000);
  test.each(KINDS)('%s starts again while the callback it did not wait for is still there', async (_, sound) => {
    expect(await start(out => {
      mutex(out, 'lock'); sound.open(out); out.until('entered'); sound.stop(out); sound.start(out); out.test(); mutex(out, 'unlock');
      out.set('done', 0); out.until('done'); out.until('inside'); out.mark(1);
    }, out => { wanting(out); out.load(0, 'calls'); out.a.cmpImm(0, 2).b('first', Cond.CC); out.set('inside'); out.a.label('first'); }, bundle())).toBe(11);
  }, 10_000);
  test.each(KINDS)('%s is disposed of while the caller holds the mutex its callback wants', async (_, sound) => {
    expect(await start(out => {
      mutex(out, 'lock'); sound.open(out); out.until('entered'); sound.dispose(out); out.test(); mutex(out, 'unlock');
      out.until('done'); out.pause(QUIET_US); out.load(0, 'calls'); out.digit();
    }, wanting, bundle())).toBe(11);
  }, 10_000);
  test.each(KINDS)('an app ends with a callback that %s left behind', async (_, sound) => {
    expect(await start(out => { mutex(out, 'lock'); sound.open(out); out.until('entered'); sound.dispose(out); out.mark(4); }, wanting, bundle())).toBe(4);
  }, 10_000);
  test.each(KINDS)('an app exits from the callback of %s', async (_, sound) => {
    expect(await start(out => { sound.open(out); out.until('never'); }, out => { out.a.movImm(0, 7); out.call('_exit'); }, bundle(), {words: ['never']})).toBe(7);
  }, 10_000);
  test.each(KINDS)('what the callback of %s autoreleases goes while it plays', async (_, sound) => {
    const setup = {selectors: {alloc: 'alloc', init: 'init', autorelease: 'autorelease', dealloc: DEALLOC}, classes: ['NSObject'], words: ['made', 'gone'], functions: {[DEALLOC]: out => { out.load(0, 'gone'); out.a.addImm(0, 0, 1); out.store(0, 'gone'); }}};
    expect(await start(out => {
      out.define('made', 'Made', () => out.cls('NSObject'), {dealloc: DEALLOC}); sound.open(out); out.until('gone'); out.mark(1);
    }, out => {
      if (sound === KINDS[2][1]) enqueue(out);
      out.load(0, 'made'); out.send('alloc'); out.send('init'); out.send('autorelease');
    }, bundle(), setup)).toBe(1);
  }, 10_000);
});

/** Turns the page away and back, over and over, until the run ends. */
async function flickering(running) {
  const page = Object.assign(new EventTarget(), {hidden: false});
  vi.stubGlobal('document', page);
  const timer = setInterval(() => { page.hidden = !page.hidden; page.dispatchEvent(new Event('visibilitychange')); }, FLICKER_MS);
  try { return await running(); } finally { clearInterval(timer); }
}
const RESIGN = 'applicationWillResignActive:', ACTIVE = 'applicationDidBecomeActive:', LAUNCHED = 'application:didFinishLaunchingWithOptions:';
describe.each([['stops its sound', true], ['lets its sound play', false]])('an app that %s in the background', (_, stops) => {
  describe.each([['on one thread', () => undefined], ['with threads on workers', () => workers]])('%s', (_, bundle) => {
    test.each(KINDS)('hears %s again each time it returns', async (_, sound) => {
      const functions = {
        launched: out => { sound.open(out); out.a.movImm(0, 1); },
        // The callback is in its sleep, with the mutex, or wants it.
        resign: out => { if (stops) { mutex(out, 'lock'); sound.stop(out); mutex(out, 'unlock'); } out.set('done'); },
        active: out => {
          out.load(0, 'done'); out.a.cmpImm(0, 0).b('launching', Cond.EQ); if (stops) sound.start(out);
          out.load(0, 'returns'); out.a.addImm(0, 0, 1); out.store(0, 'returns'); out.a.label('launching');
        },
      };
      const setup = {selectors: {launch: LAUNCHED, resign: RESIGN, active: ACTIVE}, classes: ['NSObject'], words: ['returns', 'app'], functions};
      expect(await flickering(() => start(out => {
        const {a, address, call} = out;
        out.define('app', 'Made', () => out.cls('NSObject'), {launch: 'launched', resign: 'resign', active: 'active'});
        out.cls('NSString'); address(2, 'Made'); out.send('string'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
      }, out => {
        mutex(out, 'lock'); out.pause(3000); mutex(out, 'unlock'); if (sound === KINDS[2][1]) enqueue(out);
        out.load(0, 'returns'); out.a.cmpImm(0, RETURNS).b('early', Cond.CC); out.call('_exit'); out.a.label('early');
      }, bundle(), setup))).toBe(RETURNS);
    }, 10_000);
  });
});

const DISPOSER = {words: ['told', 'dead']};
/** An app whose callback disposes of the queue; its listener must not hear of a queue that is gone. */
const listening = onLoop => start(out => {
  const {a, call, load} = out;
  modeName(out); queue(onLoop).open(out); load(0, 'queue'); a.li(1, IS_RUNNING).la(2, 'heard').movImm(3, 0); call('_AudioQueueAddPropertyListener');
  if (onLoop) turns(out, 20); else out.until('done');
  out.pause(QUIET_US); load(0, 'dead'); out.digit(); out.mark(1);
}, out => { queue().stop(out); queue().dispose(out); out.set('done'); }, undefined, {...DISPOSER, functions: {
  heard: out => { out.load(0, 'done'); out.a.cmpImm(0, 0).b('alive', Cond.EQ); out.set('dead'); out.a.label('alive'); },
}});
test.each([['its own thread', false], ['a run loop', true]])('a queue disposed of in its callback on %s tells its listener nothing more', async (_, onLoop) => {
  expect(await listening(onLoop)).toBe(1);
}, 10_000);
