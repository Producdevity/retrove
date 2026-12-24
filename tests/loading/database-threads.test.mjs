import 'fake-indexeddb/auto';
import {beforeAll, describe, expect, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {Cond} from './arm.mjs';
import {audioOutput} from './audio-output.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

vi.mock('../../web/vendor/sqlite3.mjs', () => import('../../web/vendor/sqlite3-node.mjs'));

/** Guest programs in which faults, signals and sound callbacks come while SQLite works or waits. Each leaves a trail of digits, its exit status. */
const SIGSEGV = 11, SIGUSR1 = 30, SA_SIGINFO = 0x40, HOLE = 0x100, UTF8 = 1, HOLD_US = 30_000, LONG_MS = 5000;
const REMOTE_IO = [0x61756f75, 0x72696f63, 0x6170706c, 0, 0], RENDER_CALLBACK = 23, RECORD_BYTES = 128;
const WORDS = ['first', 'second', 'statement', 'entered', 'done', 'record', 'unit'];
const TEXTS = {
  home: 'HOME', f: 'f', create: 'CREATE TABLE IF NOT EXISTS s (n)', two: 'INSERT INTO s VALUES (1), (2)', one: 'INSERT INTO s VALUES (3)',
  call: 'INSERT INTO s SELECT f(n) FROM s', count: 'SELECT count(*) FROM s', begin: 'BEGIN IMMEDIATE', commit: 'COMMIT', all: 'BEGIN EXCLUSIVE; COMMIT',
};
let files = 0;

/** Calls a function with words or, for more than four, some of them on the stack. */
const callWith = (out, name, ...args) => {
  const {a, call} = out, room = args.length > 4 ? args.length - 4 + 1 & ~1 : 0;
  if (room) a.subImm(13, 13, 4 * room);
  args.slice(4).forEach((arg, k) => { arg(0); a.str(0, 13, 4 * k); });
  args.slice(0, 4).forEach((arg, r) => arg(r));
  call(name);
  if (room) a.addImm(13, 13, 4 * room);
};
const helpers = out => {
  const {a, load, address} = out, word = name => r => load(r, name), at = name => r => address(r, name), value = n => r => a.li(r, n), code = name => r => a.la(r, name);
  const zero = value(0);
  const db = {
    open: name => callWith(out, '_sqlite3_open', at('file'), at(name)),
    exec: (name, sql, callback = zero) => callWith(out, '_sqlite3_exec', word(name), at(sql), callback, zero, zero),
    close: name => callWith(out, '_sqlite3_close', word(name)),
    patient: name => callWith(out, '_sqlite3_busy_timeout', word(name), value(LONG_MS)),
    /** The number of rows becomes the next digit. */
    rows: name => {
      callWith(out, '_sqlite3_prepare_v2', word(name), at('count'), value(0xffffffff), at('statement'), zero);
      callWith(out, '_sqlite3_step', word('statement'));
      callWith(out, '_sqlite3_column_int', word('statement'), zero); out.digit();
      callWith(out, '_sqlite3_finalize', word('statement'));
    },
  };
  const handle = (signal, name) => {
    address(1, 'action'); a.la(0, name).str(0, 1, 0).movImm(0, 0).str(0, 1, 4).movImm(0, SA_SIGINFO).str(0, 1, 8);
    a.movImm(0, signal).movImm(2, 0); out.call('_sigaction');
  };
  /** Goes on after `body` was left by siglongjmp, whose value becomes the next digit. */
  const caught = body => {
    const here = a.pc;
    address(0, 'jump'); a.movImm(1, 1); out.call('_sigsetjmp'); a.cmpImm(0, 0).b(`caught${here}`, Cond.NE);
    body(); a.movImm(0, 9); a.label(`caught${here}`); out.digit();
  };
  const thread = name => callWith(out, '_pthread_create', at('thread'), zero, code(name), zero);
  return {db, handle, caught, thread, word, at, value, code, zero};
};
const jump = out => callWith(out, '_siglongjmp', r => out.address(r, 'jump'), r => out.a.movImm(r, 3));

/** Starts an app with two connections to a database of its own, as often as `times` says. */
async function start(main, functions = {}, {bundle, times = 1, audio} = {}) {
  const wrapped = Object.fromEntries(Object.entries(functions).map(([name, body]) => [name, out => body(out, helpers(out))]));
  const program = appProgram({selectors: {string: 'stringWithUTF8String:'}, classes: ['NSString'], words: WORDS, areas: {action: 12, jump: 120},
    texts: {...TEXTS, file: `Documents/threads-${++files}.db`}}, out => {
    const use = helpers(out);
    callWith(out, '_getenv', use.at('home')); out.call('_chdir');
    for (const name of ['first', 'second']) use.db.open(name);
    use.db.exec('first', 'create');
    main(out, use); out.load(0, 'trail'); out.call('_exit');
  }, {functions: {jump, ...wrapped}});
  const app = ipa(macho({...program, libraries: [...LIBRARIES, '/usr/lib/libsqlite3.dylib', '/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox']}));
  const ends = [];
  for (let time = 0; time < times; time++)
    ends.push((await run(app, {timeoutMs: 8000, settings: {'retrove.faultChecks': 'on'}, ...(audio && {audioContext: () => audio}), ...(bundle && {bundle})})).result.exitStatus);
  return times === 1 ? ends[0] : ends;
}
/** Starts a sound whose callback is `render`. */
const play = (out, {at, word, value, zero}) => {
  const {a, load, store} = out, record = (...words) => { load(1, 'record'); words.forEach((put, k) => { put(0); a.str(0, 1, 4 * k); }); };
  callWith(out, '_malloc', value(RECORD_BYTES)); store(0, 'record'); record(...REMOTE_IO.map(value));
  callWith(out, '_AudioComponentFindNext', zero, word('record')); callWith(out, '_AudioComponentInstanceNew', () => {}, at('unit'));
  record(r => a.la(r, 'render'), zero);
  callWith(out, '_AudioUnitSetProperty', word('unit'), value(RENDER_CALLBACK), value(1), zero, word('record'), value(8));
  for (const name of ['_AudioUnitInitialize', '_AudioOutputUnitStart']) callWith(out, name, word('unit'));
};
let workers;
beforeAll(async () => { workers = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); }, 60_000);

describe.each([['the main thread', undefined], ['another thread', undefined], ['a thread on a worker', () => workers]])('on %s', (where, bundle) => {
  const on = (main, functions = {}) => where === 'the main thread' ? start(main, functions) : start((out, use) => { use.thread('body'); out.until('done'); }, {
    ...functions, body: (out, use) => { main(out, use); out.set('done'); },
  }, bundle && {bundle: bundle()});
  const fault = out => { out.a.li(0, HOLE).ldr(0, 0); };
  const setup = (out, {db, handle, code, value, word, at, zero}) => {
    handle(SIGSEGV, 'jump'); db.exec('first', 'two');
    callWith(out, '_sqlite3_create_function', word('first'), at('f'), value(1), value(UTF8), zero, code('faulting'), zero, zero);
  };
  test.each([
    ['its own code', fault], ['a host function', out => callWith(out, '_strlen', r => out.a.li(r, HOLE))],
  ])('a handler can leave SQLite after a fault of a callback in %s', async (_, faulting) => {
    expect(await on((out, use) => {
      const {db, caught} = use;
      setup(out, use);
      caught(() => db.exec('first', 'call')); caught(() => db.exec('first', 'call'));
      db.exec('second', 'one'); out.digit(); db.rows('first'); db.close('first'); out.digit(); db.exec('second', 'all'); out.digit();
    }, {faulting})).toBe(330300);
  });
  test('a handler can leave SQLite after a bad pointer', async () => {
    expect(await on((out, use) => {
      const {db, caught, word, at, value, zero} = use, hole = value(HOLE);
      setup(out, use);
      caught(() => callWith(out, '_sqlite3_exec', word('first'), hole, zero, zero, zero));
      caught(() => callWith(out, '_sqlite3_open', at('file'), hole));
      caught(() => callWith(out, '_sqlite3_prepare_v2', word('first'), at('count'), value(0xffffffff), at('statement'), hole));
      db.close('first'); out.digit(); db.exec('second', 'all'); out.digit();
    }, {faulting: fault})).toBe(33300);
  });
  test('a handler can leave a script from the callback for its rows', async () => {
    expect(await on((out, use) => {
      const {db, caught, code} = use;
      setup(out, use);
      caught(() => db.exec('first', 'count', code('faulting')));
      db.exec('second', 'all'); out.digit(); db.close('first'); out.digit();
    }, {faulting: fault})).toBe(300);
  });
});

describe.each([['on one CPU', () => undefined], ['with workers', () => workers]])('a thread that waits for a lock %s', (_, bundle) => {
  /** The main thread holds the lock while `waiting` runs on another thread, and signals that one. */
  const interrupted = (handler, waiting) => start((out, use) => {
    const {db, handle, thread, word, value, zero} = use;
    handle(SIGUSR1, handler); db.patient('second'); db.exec('first', 'begin'); db.exec('first', 'two');
    thread('waiting'); out.until('entered'); out.pause(HOLD_US);
    callWith(out, '_pthread_kill', word('thread'), value(SIGUSR1)); callWith(out, '_pthread_join', word('thread'), zero);
    db.exec('first', 'commit'); out.digit(); db.exec('first', 'all'); out.digit(); db.rows('second'); db.close('second'); out.digit();
  }, {waiting, leave: out => callWith(out, '_pthread_exit', r => out.a.movImm(r, 0))}, {bundle: bundle()});

  test('can leave SQLite by siglongjmp', async () => {
    expect(await interrupted('jump', (out, {db, caught}) => { caught(() => { out.set('entered'); db.exec('second', 'one'); }); })).toBe(30020);
  });
  test('can end', async () => {
    expect(await interrupted('leave', (out, {db}) => { out.set('entered'); db.exec('second', 'one'); out.mark(9); })).toBe(20);
  });
});

const render = (out, {db}) => { out.set('entered'); db.exec('second', 'one'); out.digit(); out.set('done'); callWith(out, '_pause'); };
test.each([['on one CPU', () => undefined], ['with workers', () => workers]])('a thread can end in a function that SQLite calls %s', async (_, bundle) => {
  expect(await start((out, {db, thread, word, zero}) => {
    db.exec('first', 'two'); thread('ending'); callWith(out, '_pthread_join', word('thread'), zero);
    db.exec('first', 'one'); out.digit(); db.rows('second'); db.close('second'); out.digit();
  }, {
    ending: (out, {db, code, value, word, at, zero}) => {
      callWith(out, '_sqlite3_create_function', word('second'), at('f'), value(1), value(UTF8), zero, code('leave'), zero, zero);
      db.exec('second', 'call'); out.mark(9);
    },
    leave: out => callWith(out, '_pthread_exit', r => out.a.movImm(r, 0)),
  }, {bundle: bundle()})).toBe(30);
});
test('a sound callback waits for a lock that the main thread holds', async () => {
  expect(await start((out, use) => {
    const {db, word} = use;
    db.patient('second'); db.exec('first', 'begin'); play(out, use); out.until('entered'); out.pause(HOLD_US);
    out.load(0, 'done'); out.digit(); db.exec('first', 'commit'); out.until('done'); db.rows('first');
    callWith(out, '_AudioOutputUnitStop', word('unit')); out.digit();
  }, {render: (out, {db}) => {
    const {a, load} = out;
    load(0, 'done'); a.cmpImm(0, 0).b('again', Cond.NE); out.set('entered'); db.exec('second', 'one'); out.digit(); out.set('done'); a.label('again').movImm(0, 0);
  }}, {audio: audioOutput(0)})).toBe(10);
});
test('an app that ends while a sound callback waits for a lock keeps what it committed', async () => {
  expect(await start((out, use) => {
    const {db} = use;
    db.rows('first'); db.exec('first', 'one'); db.patient('second'); db.exec('first', 'begin'); play(out, use); out.until('entered'); out.pause(HOLD_US);
    db.exec('first', 'two');
  }, {render}, {audio: audioOutput(0), times: 3})).toEqual([0, 1, 2]);
});
