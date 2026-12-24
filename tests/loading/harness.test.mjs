import {expect, test, vi} from 'vite-plus/test';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {fakeGraphics} from './call-graphics.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

const SELECTORS = {alloc: 'alloc', init: 'init', string: 'stringWithUTF8String:', launched: 'application:didFinishLaunchingWithOptions:', show: 'makeKeyAndVisible'};

test('an app that a thread ends between two frames leaves nothing that waits for the next one', async () => {
  const waiting = new Map();
  let requests = 0;
  const cancel = frame => { clearTimeout(waiting.get(frame)); waiting.delete(frame); };
  vi.stubGlobal('cancelAnimationFrame', cancel);
  vi.stubGlobal('requestAnimationFrame', callback => {
    // The renderer has its own requests for frames, so the event loop's are told by their function.
    if (callback.name !== 'finish') return 0;
    const frame = ++requests;
    waiting.set(frame, setTimeout(() => { waiting.delete(frame); callback(performance.now()); }, 16));
    return frame;
  });
  const program = appProgram({selectors: SELECTORS, classes: ['NSObject', 'NSString', 'UIWindow'], words: ['delegate', 'window']}, out => {
    const {a, call, load} = out;
    out.define('delegate', 'Made', () => out.cls('NSObject'), {launched: 'launched'});
    load(0, 'delegate'); call('_NSStringFromClass'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
  }, {
    blocks: {ending: out => { out.pause(40_000); out.a.movImm(0, 5); out.call('__exit'); }},
    functions: {launched: out => { out.make(() => out.cls('UIWindow'), 'window'); out.send('show'); out.spawn('ending', 'thread'); out.a.movImm(0, 1); }},
  });
  try {
    const {result} = await run(ipa(macho({...program, libraries: LIBRARIES})), {timeoutMs: 15_000, graphics: () => fakeGraphics(() => {})});
    expect(result.exitStatus).toBe(5);
    expect(requests).toBeGreaterThan(0);
    expect(waiting.size).toBe(0);
  } finally {
    for (const frame of [...waiting.keys()]) cancel(frame);
  }
}, 20_000);
