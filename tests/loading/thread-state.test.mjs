import {afterEach, expect, test, vi} from 'vite-plus/test';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {Cond} from './arm.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/** Guest programs whose threads have state of their own on iOS. Each leaves a trail of digits, its exit status. */
const SELECTORS = {
  string: 'stringWithUTF8String:', alloc: 'alloc', init: 'init', autorelease: 'autorelease', dealloc: 'dealloc', count: 'progressWithTotalUnitCount:',
  current: 'currentProgress', become: 'becomeCurrentWithPendingUnitCount:', resign: 'resignCurrent',
  begin: 'begin', commit: 'commit', completion: 'setCompletionBlock:', disable: 'setDisableActions:', disabled: 'disableActions',
  standard: 'defaultDecimalNumberHandler', behavior: 'defaultBehavior', behave: 'setDefaultBehavior:',
  noted: 'noted', after: 'performSelector:withObject:afterDelay:',
  launched: 'application:didFinishLaunchingWithOptions:',
};
const program = (main, parts) => appProgram({selectors: SELECTORS, classes: ['NSObject', 'NSString', 'NSProgress', 'NSDecimalNumber', 'NSDecimalNumberHandler', 'CATransaction'],
  words: ['mode', 'cls', 'progress', 'ready', 'freed', 'object']}, main, parts);
const start = async (main, parts) => (await run(ipa(macho({...program(main, parts), libraries: [...LIBRARIES, '/System/Library/Frameworks/QuartzCore.framework/QuartzCore']})), {timeoutMs: 15_000})).result.exitStatus;
/** Runs an app of UIApplicationMain, whose delegate is `launched`; its code ends it by exit(). */
const launch = async parts => {
  const refreshes = [];
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('requestAnimationFrame', callback => { refreshes.push(setTimeout(() => callback(performance.now()), 16)); return 1; });
  return start(out => {
    const {a, call, load} = out;
    out.define('cls', 'Made', () => out.cls('NSObject'), {launched: 'launched', ...(parts.functions.noted && {noted: 'noted'})});
    load(0, 'cls'); call('_NSStringFromClass'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
  }, parts).finally(() => refreshes.forEach(clearTimeout));
};
const exit = (out, status) => { if (status !== undefined) out.a.movImm(0, status); out.call('__exit'); };
afterEach(() => vi.unstubAllGlobals());

test('a progress is current only on the thread that made it so', async () => {
  expect(await start(out => {
    const {a, load, store} = out;
    out.cls('NSProgress'); a.movImm(2, 9).movImm(3, 0); out.send('count'); store(0, 'progress');
    a.movImm(2, 1).movImm(3, 0); out.send('become');
    out.spawn('other'); out.until('ready');
    load(0, 'progress'); out.send('resign');
    out.cls('NSProgress'); out.send('current'); out.test();
  }, {functions: {'run other': out => {
    out.cls('NSProgress'); out.send('current'); out.test(); out.set('ready');
  }}})).toBe(11);
});
test('a thread that chooses how decimal numbers round chooses it for itself', async () => {
  expect(await start(out => {
    const {a, load, store} = out;
    out.cls('NSDecimalNumberHandler'); out.send('standard'); store(0, 'object');
    out.spawn('other'); out.until('ready');
    out.cls('NSDecimalNumber'); out.send('behavior'); load(1, 'object'); a.sub(0, 0, 1); out.test();
  }, {functions: {'run other': out => {
    out.make(() => out.cls('NSObject'), 'progress'); out.cls('NSDecimalNumber'); out.load(2, 'progress'); out.send('behave'); out.set('ready');
  }}})).toBe(1);
});
test('a thread that chooses a default allocator chooses its own', async () => {
  // The thread sees its own, which is not NULL, and the main thread none.
  expect(await start(out => {
    const {call} = out;
    out.spawn('other'); out.until('ready');
    call('_CFAllocatorGetDefault'); out.test();
  }, {functions: {'run other': out => {
    const {a, slot, call} = out;
    slot(0, '_kCFAllocatorMalloc'); a.ldr(0, 0); call('_CFAllocatorSetDefault'); call('_CFAllocatorGetDefault'); out.test(); out.set('ready');
  }}})).toBe(1);
});
test('the main run loop ends no transaction of another thread', async () => {
  expect(await launch({functions: {
    launched: out => { out.spawn('other'); out.a.movImm(0, 1); },
    'run other': out => {
      out.cls('CATransaction'); out.a.movImm(2, 1); out.send('disable'); out.pause(200_000);
      out.cls('CATransaction'); out.send('disabled'); exit(out);
    },
  }})).toBe(1);
});
test('the main run loop commits what is set outside any transaction, with its completion block', async () => {
  expect(await launch({blocks: {done: out => exit(out, 1)}, functions: {
    launched: out => {
      out.cls('CATransaction'); out.address(2, 'block done'); out.send('completion'); out.spawn('late'); out.a.movImm(0, 1);
    },
    'run late': out => { out.pause(1_000_000); exit(out, 9); },
  }})).toBe(1);
});
/** Runs the current run loop in its default mode for a tenth of a second at a time, until a word is set or ten turns pass. */
const turns = (out, word) => {
  const {a, load, call} = out, at = a.pc;
  a.movImm(9, 10).label(`turn${at}`); load(0, 'mode'); a.li(1, 0x9999999a).li(2, 0x3fb99999).movImm(3, 0); call('_CFRunLoopRunInMode');
  load(0, word); a.cmpImm(0, 0).b(`turned${at}`, Cond.NE).subsImm(9, 9, 1).b(`turn${at}`, Cond.NE); a.label(`turned${at}`);
};
const completing = out => { out.cls('CATransaction'); out.address(2, 'block done'); out.send('completion'); };
/** Leaves a timer on the current run loop, which else has nothing to run for. */
const later = out => {
  const {a, call, selector} = out;
  out.cls('NSString'); out.address(2, 'kCFRunLoopDefaultMode'); out.send('string'); out.store(0, 'mode');
  out.make(() => out.load(0, 'cls'), 'object'); a.subImm(13, 13, 8);
  out.load(0, 'object'); selector(2, 'noted'); a.movImm(3, 0).li(1, 0x9999999a).str(1, 13, 0).li(1, 0x3fb99999).str(1, 13, 4);
  selector(1, 'after'); call('_objc_msgSend'); a.addImm(13, 13, 8);
};
test.each(['launched', 'run other'])('a loop that %s runs itself commits what was set outside any transaction', async where => {
  const looping = out => { later(out); completing(out); turns(out, 'freed'); out.load(0, 'freed'); exit(out); };
  expect(await launch({blocks: {done: out => out.set('freed', 5)}, functions: {
    launched: out => { if (where === 'launched') looping(out); else out.spawn('other'); out.a.movImm(0, 1); },
    'run other': looping, noted: () => {},
  }})).toBe(5);
});
test('what a thread autoreleases without a pool goes when the thread ends', async () => {
  expect(await start(out => {
    const {a, load, call} = out;
    out.define('cls', 'Made', () => out.cls('NSObject'), {dealloc: 'dealloc'});
    out.address(0, 'thread'); a.movImm(1, 0).la(2, 'other').movImm(3, 0); call('_pthread_create');
    load(0, 'thread'); a.movImm(1, 0); call('_pthread_join');
    load(0, 'freed'); out.digit();
  }, {functions: {
    other: out => { out.make(() => out.load(0, 'cls'), 'object'); out.send('autorelease'); out.load(0, 'freed'); out.digit(); },
    dealloc: out => out.set('freed', 2),
  }})).toBe(2);
});
