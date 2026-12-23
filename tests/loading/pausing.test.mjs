import {afterEach, beforeAll, describe, expect, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {Cond} from './arm.mjs';
import {fakeGraphics} from './call-graphics.mjs';
import {guestProgram} from './guest-program.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';
import {DEMANDED} from '../../src/runtime/ios/frameworks/catalog.ts';

/**
 * Guest programs in which code that a host function calls back waits on one thread, while the main
 * thread uses the same host function. Each leaves a trail of digits, which is its exit status.
 */
const SELECTORS = {
  alloc: 'alloc', init: 'init', release: 'release', dealloc: 'dealloc', initialize: 'initialize', value: 'value', noted: 'noted:', isReady: 'isReady',
  string: 'stringWithUTF8String:', operate: 'addOperationWithBlock:', add: 'addOperation:', center: 'defaultCenter', post: 'postNotificationName:object:',
  observe: 'addObserver:selector:name:object:', observeBlock: 'addObserverForName:object:queue:usingBlock:', remove: 'removeObserver:',
  watch: 'addObserver:forKeyPath:options:context:', unwatch: 'removeObserver:forKeyPath:', seen: 'observeValueForKeyPath:ofObject:change:context:',
  will: 'willChangeValueForKey:', did: 'didChangeValueForKey:', launched: 'application:didFinishLaunchingWithOptions:', show: 'makeKeyAndVisible',
  link: 'displayLinkWithTarget:selector:', loop: 'mainRunLoop', schedule: 'addToRunLoop:forMode:', complete: 'setCompletionBlock:',
};
const CLASSES = ['NSObject', 'NSString', 'NSNotificationCenter', 'NSOperationQueue', 'NSOperation', 'UIWindow', 'MKMapView', 'CADisplayLink', 'NSRunLoop'];
const WORDS = ['trail', 'started', 'done', 'word', 'other', 'name', 'cls', 'sub', 'a', 'b', 'c', 'token', 'queue', 'second', 'operation', 'thread', 'count', 'link', 'weak', 'freed'];
const LIBRARIES = ['Foundation', 'UIKit'].map(name => `/System/Library/Frameworks/${name}.framework/${name}`);
const LONG = 60_000, SHORT = 1000, GLOBAL_BLOCK = 1 << 28;

/** `blocks` and `functions` map names to what the guest blocks and the functions of those names do. */
function program(main, {blocks = {}, functions = {}}) {
  const variables = {
    ...Object.fromEntries(WORDS.map(name => [name, {bytes: 4}])),
    ...Object.fromEntries(Object.keys(blocks).map(name => [`block ${name}`, {bytes: 20}])),
    ...Object.fromEntries([...CLASSES, 'Made', 'Sub', 'text', 'kCFRunLoopDefaultMode'].map(name => [name, {text: name}])),
    types: {text: 'i@:'},
  };
  return guestProgram({selectors: SELECTORS, variables}, out => {
    const {a, call, address, load, store, selector} = out;
    out.send = name => { selector(1, name); call('_objc_msgSend'); };
    out.cls = name => { address(0, name); call('_objc_getClass'); };
    /** The word r0 becomes the last digit of the trail. */
    out.digit = () => { a.mov(3, 0); load(0, 'trail'); a.movImm(1, 10).mul(2, 0, 1).add(0, 2, 3); store(0, 'trail'); };
    out.mark = value => { a.movImm(0, value); out.digit(); };
    out.set = (name, value = 1) => { a.movImm(0, value); store(0, name); };
    out.pause = microseconds => { a.li(0, microseconds); call('_usleep'); };
    /** Sleeps until another thread sets a word, or for so long that it never will. */
    out.until = name => {
      const at = a.pc;
      a.movImm(8, 200).label(`until${at}`); out.pause(SHORT); load(0, name);
      a.cmpImm(0, 0).b(`set${at}`, Cond.NE).subsImm(8, 8, 1).b(`until${at}`, Cond.NE);
      out.mark(8); a.label(`set${at}`);
    };
    /** Makes a class whose methods, or class methods, are functions. */
    out.define = (word, name, parent, methods, onClass = false) => {
      parent(); address(1, name); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, word);
      for (const [method, code] of Object.entries(methods)) {
        load(0, word); if (onClass) call('_object_getClass');
        selector(1, method); a.la(2, code); address(3, 'types'); call('_class_addMethod');
      }
      load(0, word); call('_objc_registerClassPair');
    };
    out.make = (from, word) => { from(); out.send('alloc'); out.send('init'); store(0, word); };
    out.onQueue = name => { out.make(() => out.cls('NSOperationQueue'), 'queue'); address(2, `block ${name}`); out.send('operate'); };
    /** Runs a function on a thread of its own, or in an operation. */
    out.spawn = (name, how) => {
      if (how === 'operation') { out.onQueue(name); return; }
      address(0, 'thread'); a.movImm(1, 0).la(2, `run ${name}`).movImm(3, 0); call('_pthread_create');
    };
    for (const name of Object.keys(blocks)) { address(1, `block ${name}`); a.li(0, GLOBAL_BLOCK).str(0, 1, 4).la(0, `run ${name}`).str(0, 1, 12); }
    out.cls('NSString'); address(2, 'text'); out.send('string'); store(0, 'name');
    main(out);
    load(0, 'trail');
    return () => {
      for (const [name, body] of Object.entries(blocks)) { out.enter(`run ${name}`); body(out); out.leave(); }
      for (const [name, body] of Object.entries(functions)) { out.enter(name); body(out); out.leave(); }
    };
  });
}
async function start(main, parts, bundle) {
  const app = ipa(macho({...program(main, parts), libraries: LIBRARIES}));
  return (await run(app, {timeoutMs: 15_000, ...(bundle && {bundle})})).result.exitStatus;
}

/** Runs an app whose delegate is `launched`, and counts the frames until it exits. */
async function framesOf({blocks, functions}, bundle) {
  let frames = 0, refresh;
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // The renderer has its own requests for frames, so the event loop's are told by their function.
  vi.stubGlobal('requestAnimationFrame', callback => { if (callback.name !== 'finish') return 1; frames++; refresh = setTimeout(() => callback(performance.now()), 16); return 1; });
  const app = ipa(macho({...program(out => {
    const {a, call, load} = out;
    out.define('cls', 'Made', () => object(out), Object.fromEntries(Object.keys(functions).map(name => [name, name])));
    load(0, 'cls'); call('_NSStringFromClass'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
  }, {blocks, functions}), libraries: LIBRARIES}));
  const {result} = await run(app, {timeoutMs: 15_000, graphics: () => fakeGraphics(() => {}), ...(bundle && {bundle})}).finally(() => clearTimeout(refresh));
  return {frames, status: result.exitStatus};
}

let worker;
beforeAll(async () => { worker = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); });
afterEach(() => vi.unstubAllGlobals());

const center = (out, step) => { out.cls('NSNotificationCenter'); out.send('center'); step(); };
const notify = out => center(out, () => { out.load(2, 'name'); out.a.movImm(3, 0); out.send('post'); });
const observe = (out, word) => center(out, () => {
  const {a, load, selector} = out;
  a.mov(6, 0).subImm(13, 13, 8).movImm(0, 0).str(0, 13, 4); load(0, 'name'); a.str(0, 13, 0);
  a.mov(0, 6); load(2, word); selector(3, 'noted'); out.send('observe'); a.addImm(13, 13, 8);
});
const unobserve = (out, word) => center(out, () => { out.load(2, word); out.send('remove'); });
const release = (out, word) => { out.load(0, word); out.send('release'); };
/** Leaves a digit that tells which of the objects a method runs on. */
const which = (out, self) => {
  const {a, load} = out, end = `which${a.pc}`;
  a.mov(6, self).movImm(7, 1); load(0, 'a'); a.cmp(0, 6).b(end, Cond.EQ);
  a.movImm(7, 2); load(0, 'b'); a.cmp(0, 6).b(end, Cond.EQ); a.movImm(7, 3).label(end).mov(0, 7);
};
const object = out => out.cls('NSObject'), made = out => () => out.load(0, 'cls');

describe.each([['on one CPU', () => undefined], ['with workers', () => worker]])('while app code waits in a host call %s', (_, bundle) => {
  const trail = (main, parts) => start(main, parts, bundle());

  test.each(['thread', 'operation'])('+initialize ends on its %s before others send to the class', async how => {
    const value = out => { out.load(0, 'cls'); out.send('value'); out.digit(); };
    expect(await trail(out => {
      out.define('cls', 'Made', () => object(out), {initialize: 'initialize', value: 'value'}, true);
      out.spawn('first', how); out.until('started'); value(out); out.until('done');
      // The other thread may go on before this one or after it.
    }, {
      blocks: {first: out => { value(out); out.set('done'); }},
      functions: {
        initialize: out => { out.set('started'); out.pause(LONG); value(out); out.set('word', 7); },
        value: out => out.load(0, 'word'),
      },
    })).toBe(77);
  }, 20_000);
  test('a class is not ready before its superclass is', async () => {
    expect(await trail(out => {
      out.define('cls', 'Made', () => object(out), {initialize: 'initialize', value: 'value'}, true);
      out.define('sub', 'Sub', made(out), {initialize: 'nothing'}, true);
      out.spawn('first', 'thread'); out.until('started'); out.load(0, 'sub'); out.send('value'); out.digit(); out.until('done');
    }, {
      blocks: {first: out => { out.load(0, 'cls'); out.send('value'); out.set('done'); }},
      functions: {
        initialize: out => { out.load(0, 'sub'); out.send('value'); out.set('started'); out.pause(LONG); out.set('word', 7); },
        value: out => out.load(0, 'word'), nothing: () => {},
      },
    })).toBe(7);
  }, 20_000);

  test('an observer that was removed and released gets no notification', async () => {
    expect(await trail(out => {
      out.define('cls', 'Made', () => object(out), {noted: 'noted'});
      for (const word of ['a', 'b']) { out.make(made(out), word); observe(out, word); }
      out.spawn('posting', 'thread'); out.until('started');
      unobserve(out, 'b'); release(out, 'b'); out.until('done'); out.mark(9);
    }, {
      blocks: {posting: out => { notify(out); out.set('done'); }},
      functions: {noted: out => { which(out, 0); out.digit(); out.set('started'); out.pause(LONG); }},
    })).toBe(19);
  }, 20_000);
  test('an observer lives until its method returns', async () => {
    expect(await trail(out => {
      out.define('cls', 'Made', () => object(out), {noted: 'noted', dealloc: 'dealloc'});
      out.make(made(out), 'a'); observe(out, 'a');
      out.spawn('posting', 'thread'); out.until('started');
      unobserve(out, 'a'); release(out, 'a'); out.until('done'); out.mark(9);
    }, {
      blocks: {posting: out => { notify(out); out.set('done'); }},
      functions: {noted: out => { out.set('started'); out.pause(LONG); out.mark(3); }, dealloc: out => out.mark(4)},
    })).toBe(349);
  }, 20_000);
  test('observers that the first one removes get no notification', async () => {
    expect(await trail(out => {
      const {a, load, address, store} = out;
      out.define('cls', 'Made', () => object(out), {noted: 'noted'});
      for (const word of ['a', 'b']) { out.make(made(out), word); observe(out, word); }
      center(out, () => {
        a.mov(6, 0).subImm(13, 13, 8); address(0, 'block told'); a.str(0, 13, 0).mov(0, 6); load(2, 'name'); a.movImm(3, 0);
        out.send('observeBlock'); a.addImm(13, 13, 8); store(0, 'token');
      });
      notify(out); out.mark(9);
    }, {
      blocks: {told: out => out.mark(5)},
      functions: {noted: out => { which(out, 0); out.digit(); unobserve(out, 'b'); unobserve(out, 'token'); }},
    })).toBe(19);
  }, 20_000);

  test('a key-value observer that was removed and released hears of no change', async () => {
    const watch = (out, word) => {
      const {a, load} = out;
      a.subImm(13, 13, 8).movImm(0, 0).str(0, 13, 0).str(0, 13, 4); load(0, 'c'); load(2, word); load(3, 'name'); out.send('watch'); a.addImm(13, 13, 8);
    };
    const change = (out, name) => { out.load(0, 'c'); out.load(2, 'name'); out.send(name); };
    expect(await trail(out => {
      out.define('cls', 'Made', () => object(out), {seen: 'seen'});
      out.make(() => object(out), 'c');
      for (const word of ['a', 'b']) { out.make(made(out), word); watch(out, word); }
      out.spawn('changing', 'thread'); out.until('started');
      out.load(0, 'c'); out.load(2, 'b'); out.load(3, 'name'); out.send('unwatch'); release(out, 'b'); out.until('done');
      out.load(0, 'c'); out.load(2, 'a'); out.load(3, 'name'); out.send('unwatch'); out.mark(9);
    }, {
      blocks: {changing: out => { change(out, 'will'); change(out, 'did'); out.set('done'); }},
      functions: {seen: out => { which(out, 0); out.digit(); out.set('started'); out.pause(LONG); }},
    })).toBe(19);
  }, 20_000);

  test.each(['queue', 'second'])('an operation starts that is added to the %s meanwhile', async word => {
    expect(await trail(out => {
      const {address, load} = out;
      out.define('cls', 'Made', () => out.cls('NSOperation'), {isReady: 'isReady'});
      // The queue made first is looked at first.
      for (const queue of ['queue', 'second']) {
        out.make(() => out.cls('NSOperationQueue'), queue); address(2, 'block nothing'); out.send('operate');
      }
      out.pause(LONG); out.make(made(out), 'operation');
      address(0, 'thread'); out.a.movImm(1, 0).la(2, 'run adding').movImm(3, 0); out.call('_pthread_create');
      out.until('started'); load(0, word); address(2, 'block added'); out.send('operate'); out.until('done');
    }, {
      blocks: {
        nothing: () => {}, added: out => { out.mark(1); out.set('done'); },
        adding: out => { out.load(0, 'second'); out.load(2, 'operation'); out.send('add'); },
      },
      functions: {isReady: out => { out.set('started'); out.pause(LONG); out.a.movImm(0, 0); }},
    })).toBe(1);
  }, 20_000);

  describe.each([
    ['sleeps', out => out.pause(LONG)],
    ['computes', ({a}) => { a.li(7, 5_000_000).label('spin').subsImm(7, 7, 1).b('spin', Cond.NE); }],
  ])('while the completion block of an operation %s', (_, linger) => {
    test.each(['the main thread adds an operation', 'another operation ends'])('%s and it lives on', async meanwhile => {
      const adds = meanwhile.startsWith('the main');
      expect(await trail(out => {
        const {address, load} = out;
        out.define('cls', 'Made', () => out.cls('NSOperation'), {dealloc: 'dealloc'});
        out.make(() => out.cls('NSOperationQueue'), 'queue');
        if (!adds) { address(2, 'block other'); out.send('operate'); }
        out.make(made(out), 'operation'); out.a.mov(1, 0); address(0, 'weak'); out.call('_objc_storeWeak');
        load(0, 'operation'); address(2, 'block finishing'); out.send('complete');
        load(0, 'queue'); load(2, 'operation'); out.send('add'); release(out, 'operation'); out.until('started');
        if (adds) { load(0, 'queue'); address(2, 'block other'); out.send('operate'); }
        out.until('freed'); out.mark(9);
      }, {
        blocks: {
          other: out => out.until('started'),
          finishing: out => {
            const {a, address, call} = out;
            out.set('started'); linger(out); address(0, 'weak'); call('_objc_loadWeakRetained');
            a.mov(8, 0).cmpImm(0, 0).movImm(0, 1).b('alive', Cond.NE); a.movImm(0, 2).label('alive'); out.digit(); a.mov(0, 8); call('_objc_release');
          },
        },
        functions: {dealloc: out => { out.mark(4); out.set('freed'); }},
      })).toBe(149);
    }, 20_000);
  });

  test.each(['thread', 'operation'])('a sleep in the %s ends on time while the main thread is busy', async how => {
    // Of 100 sleeps of a millisecond each, main counts how many end in 200 ms of its own work.
    expect(await trail(out => {
      const {a, call, load, store, address} = out;
      const now = word => { call('_mach_absolute_time'); address(2, word); a.str(0, 2, 0); };
      out.spawn('sleeping', how); out.until('started'); now('token');
      a.label('busy'); call('_CFRunLoopRun'); call('_mach_absolute_time'); load(1, 'token'); a.sub(0, 0, 1).li(1, 200_000_000).cmp(0, 1).b('busy', Cond.CC);
      load(0, 'count'); a.cmpImm(0, 70).movImm(0, 1).b('enough', Cond.CS); a.movImm(0, 2).label('enough'); store(0, 'trail'); out.set('done');
    }, {
      blocks: {sleeping: ({a, load, store, set, pause}) => {
        set('started'); a.label('sleep'); pause(SHORT); load(0, 'count'); a.addImm(0, 0, 1); store(0, 'count'); load(0, 'done'); a.cmpImm(0, 0).b('sleep', Cond.EQ);
      }},
    })).toBe(1);
  }, 20_000);
  test.each([
    ['a sleep', 'thread', out => out.pause(SHORT)], ['a sleep', 'operation', out => out.pause(SHORT)],
    ['a semaphore\'s timeout', 'thread', ({a, address, load, call}) => {
      address(1, 'word'); a.movImm(0, 0).movImm(2, 0).movImm(3, 0); call('_semaphore_create');
      load(0, 'word'); a.movImm(1, 0).li(2, SHORT * 1000); call('_semaphore_timedwait');
    }],
    ['thread_switch', 'operation', ({a, call}) => { a.movImm(0, 0).movImm(1, 2).movImm(2, 1); call('_thread_switch'); }],
    ['a yield', 'thread', out => out.call('_pthread_yield_np')], ['a yield', 'operation', out => out.call('_swtch_pri')],
    ['sched_yield', 'thread', out => out.call('_sched_yield')],
  ])('%s in the %s ends between two frames of an idle app', async (_, how, wait) => {
    const SLEEPS = 60;
    const {frames, status} = await framesOf({
      blocks: {sleeping: out => {
        const {a, call} = out;
        a.movImm(8, SLEEPS).label('sleep'); wait(out); a.subsImm(8, 8, 1).b('sleep', Cond.NE).movImm(0, 5); call('__exit');
      }},
      functions: {launched: out => { out.make(() => out.cls('UIWindow'), 'a'); out.send('show'); out.spawn('sleeping', how); out.a.movImm(0, 1); }},
    }, bundle());
    expect(status).toBe(5);
    // One sleep per frame takes more frames than there are sleeps.
    expect(frames).toBeLessThan(SLEEPS * 0.75);
  }, 20_000);
  test.each(['thread', 'operation'])('the app draws while its %s computes', async how => {
    const {frames, status} = await framesOf({
      blocks: {computing: out => {
        const {a, call, load, address} = out;
        call('_mach_absolute_time'); address(2, 'token'); a.str(0, 2, 0);
        a.label('chunk').li(7, 100_000).label('spin').subsImm(7, 7, 1).b('spin', Cond.NE);
        call('_mach_absolute_time'); load(1, 'token'); a.sub(0, 0, 1).li(1, 1_000_000_000).cmp(0, 1).b('chunk', Cond.CC); a.movImm(0, 5); call('__exit');
      }},
      functions: {
        launched: out => {
          const {a, load, store, selector, address} = out;
          out.make(() => out.cls('UIWindow'), 'a'); out.send('show'); out.make(made(out), 'b');
          out.cls('CADisplayLink'); load(2, 'b'); selector(3, 'noted'); out.send('link'); store(0, 'link');
          out.cls('NSString'); address(2, 'kCFRunLoopDefaultMode'); out.send('string'); store(0, 'word');
          out.cls('NSRunLoop'); out.send('loop'); a.mov(2, 0); load(3, 'word'); load(0, 'link'); out.send('schedule');
          out.spawn('computing', how); a.movImm(0, 1);
        },
        noted: out => { const {a} = out; a.movImm(8, 30).label('post'); notify(out); a.subsImm(8, 8, 1).b('post', Cond.NE); },
      },
    }, bundle());
    expect(status).toBe(5);
    // Beside a thread there are 30 frames or more. Turns of 8 ms left 4 of them beside an operation, or 8 with workers.
    expect(frames).toBeGreaterThan(14);
  }, 20_000);
  test('two threads take turns in functions that host calls call back', async () => {
    const TURNS = 200, words = ['a', 'b'];
    // Each waits for the other's count, which takes a turn of 8 ms unless the yield ends it.
    const taking = (own, other, ahead) => out => {
      const {a, call, load, store} = out;
      a.movImm(8, TURNS).label(`turn ${own}`).label(`wait ${own}`); call('_pthread_yield_np'); load(0, own); a.mov(7, 0); load(0, other);
      a.addImm(7, 7, ahead).cmp(0, 7).b(`wait ${own}`, Cond.CC); load(0, own); a.addImm(0, 0, 1); store(0, own); a.subsImm(8, 8, 1).b(`turn ${own}`, Cond.NE);
      load(0, 'done'); a.addImm(0, 0, 1); store(0, 'done');
    };
    const started = performance.now();
    expect(await trail(out => {
      const {a, load} = out;
      for (const name of words) out.spawn(name, 'operation');
      a.label('both'); out.pause(SHORT); load(0, 'done'); a.cmpImm(0, 2).b('both', Cond.NE); out.mark(1);
    }, {blocks: {a: taking('a', 'b', 0), b: taking('b', 'a', 1)}})).toBe(1);
    expect(performance.now() - started).toBeLessThan(TURNS * 8);
  }, 20_000);
});

test('other threads go on while objc_getClass downloads a framework', async () => {
  const maps = DEMANDED.find(({name}) => name === 'MapKit'), {load} = maps;
  const slow = vi.spyOn(maps, 'load').mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 100)); return load(); });
  try {
    expect(await start(out => {
      out.spawn('meanwhile', 'thread'); out.cls('MKMapView'); out.store(0, 'cls');
      out.load(0, 'done'); out.digit();
      out.load(0, 'cls'); out.a.cmpImm(0, 0).b('missing', Cond.EQ); out.mark(2); out.a.label('missing');
    }, {blocks: {meanwhile: out => out.set('done')}})).toBe(12);
    expect(slow).toHaveBeenCalledTimes(1);
  } finally {
    slow.mockRestore();
  }
}, 20_000);
