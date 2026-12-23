import 'fake-indexeddb/auto';
import {beforeAll, describe, expect, test} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {Cond} from './arm.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/** Guest programs that give a host function a pointer to an unmapped page, `hole`. Each leaves a trail of digits, its exit status. */
const PAGE = 4096, SIGSEGV = 11, SA_SIGINFO = 0x40, MAP_FIXED_ANONYMOUS = 0x1012, MAP_ANONYMOUS = 0x1002, READ_WRITE = 3;
const Info = {Address: 24}, Context = {Machine: 28}, Machine = {Registers: 12, Lr: 68, Pc: 72};
const WORDS = ['hole', 'address', 'pc', 'lr', 'done', 'object', 'once', 'file'];

const mapHole = ({a, call, load}, flags) => {
  a.subImm(13, 13, 8).movImm(0, 0).str(0, 13, 4).li(0, 0xffffffff).str(0, 13, 0);
  if (flags === MAP_FIXED_ANONYMOUS) load(0, 'hole'); else a.movImm(0, 0);
  a.li(1, 2 * PAGE).movImm(2, READ_WRITE).li(3, flags); call('_mmap'); a.addImm(13, 13, 8);
};
const jump = out => { out.address(0, 'jump'); out.a.movImm(1, 3); out.call('_siglongjmp'); };
/** What a handler does with the siginfo in r6 and the machine context in r7. */
const HANDLERS = {
  /** Lets the function return 7. */
  skip: out => {
    const {a, store} = out;
    a.ldr(0, 6, Info.Address); store(0, 'address');
    a.ldr(0, 7, Machine.Pc); store(0, 'pc');
    a.ldr(0, 7, Machine.Lr); store(0, 'lr');
    a.str(0, 7, Machine.Pc).movImm(0, 7).str(0, 7, Machine.Registers);
  },
  jump,
  map: out => mapHole(out, MAP_FIXED_ANONYMOUS),
  nothing: () => {},
};
/** Goes on after `body` was left by siglongjmp, whose value becomes the next digit. */
const caught = (out, body) => {
  const {a, address, call} = out, at = a.pc;
  address(0, 'jump'); a.movImm(1, 1); call('_sigsetjmp'); a.cmpImm(0, 0).b(`caught${at}`, Cond.NE);
  body(); a.movImm(0, 9); a.label(`caught${at}`); out.digit();
};
const program = (handler, main, functions = {}) => appProgram({selectors: {string: 'stringWithUTF8String:', length: 'length'}, classes: ['NSString'], words: WORDS, texts: FILE, areas: {buffer: PAGE, action: 12, jump: 120}}, out => {
  const {a, call, load, store, address} = out;
  mapHole(out, MAP_ANONYMOUS); store(0, 'hole');
  a.li(1, 2 * PAGE); call('_munmap');
  if (handler) {
    address(1, 'action'); a.la(0, 'handler').str(0, 1, 0).movImm(0, 0).str(0, 1, 4).movImm(0, SA_SIGINFO).str(0, 1, 8);
    a.movImm(0, SIGSEGV).movImm(2, 0); call('_sigaction');
  }
  main(out);
}, {functions: {handler: out => { out.a.mov(6, 1).ldr(7, 2, Context.Machine); HANDLERS[handler ?? 'nothing'](out); }, ...functions}});
const start = async (handler, main, functions, options) => (await run(ipa(macho({...program(handler, main, functions), libraries: LIBRARIES})), {timeoutMs: 6000, ...options})).result.exitStatus;
/** Copies more from the hole than guest code would on its own. */
const copy = ({a, call, load, address}) => { address(0, 'buffer'); load(1, 'hole'); a.li(2, PAGE); call('_memcpy'); };
const length = ({call, load}) => { load(0, 'hole'); call('_strlen'); };
let workers;
beforeAll(async () => { workers = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution'); }, 60_000);

test('a handler finds the address, the function and its caller, and can let the function return', async () => {
  expect(await start('skip', out => {
    const {a, load, slot} = out;
    length(out); a.label('back'); out.digit();
    for (const [name, other] of [['address', () => load(0, 'hole')], ['pc', () => slot(0, '_strlen')], ['lr', () => a.la(0, 'back')]]) {
      const at = `other${a.pc}`; load(6, name); other(); a.mov(7, 0).movImm(0, 0).cmp(6, 7).b(at, Cond.NE).movImm(0, 1).label(at); out.digit();
    }
  })).toBe(7111);
});
test('a function goes on once the handler has mapped the page', async () => {
  expect(await start('map', out => {
    const {a, call, load} = out;
    load(0, 'hole'); a.movImm(1, 5).li(2, PAGE + 9); call('_memset');
    load(0, 'hole'); a.ldr(0, 0, 8).movImm(1, 7).and(0, 0, 1); out.digit();
  })).toBe(5);
});
/** Files in guest programs: `path` of `text`, opened as `file`. */
const FILE = {path: '/tmp/faults', text: 'abcdefgh', mode: 'w+'};
const opened = out => {
  const {a, call, load, store, address} = out;
  address(0, 'path'); address(1, 'mode'); call('_fopen'); store(0, 'file');
  address(0, 'text'); load(1, 'file'); call('_fputs'); load(0, 'file'); call('_rewind');
  /** The next character of the file, counted from `a` as 1. */
  out.next = () => { load(0, 'file'); call('_fgetc'); a.subImm(0, 0, 0x60); out.digit(); };
};
describe('a stream call that finds a bad pointer', () => {
  const read = ({a, call, load}, name, size) => { load(0, 'hole'); a.movImm(1, size).movImm(2, 1); load(3, 'file'); call(name); };
  test('leaves the stream as it was when the handler leaves it, and unlocked', async () => {
    expect(await start('jump', out => {
      const {a, call, load} = out;
      opened(out); out.next();
      load(1, 'file'); a.movImm(0, 0x61); call('_ungetc');
      caught(out, () => read(out, '_fread', 4)); out.next(); out.next();
      caught(out, () => { load(0, 'hole'); a.movImm(1, 9); load(2, 'file'); call('_fgets'); }); out.next();
      caught(out, () => read(out, '_fwrite', 4)); out.next();
      load(0, 'file'); call('_ferror'); out.digit();
      load(0, 'file'); call('_ftrylockfile'); out.digit();
    })).toBe(1312333400);
  });
  test('reads all it was to read once the handler has mapped the page', async () => {
    expect(await start('map', out => {
      const {a, load} = out;
      opened(out); read(out, '_fread', 4); out.digit(); load(0, 'hole'); a.ldr(0, 0, 0).movImm(1, 7).and(0, 0, 1); out.digit(); out.next();
    })).toBe(115);
  });
});
test('a system call answers a bad pointer with EFAULT and calls no handler', async () => {
  expect(await start('jump', out => {
    const {a, call, load, store, address} = out;
    opened(out); load(0, 'file'); call('_fileno'); store(0, 'object');
    for (const name of ['_read', '_write']) caught(out, () => {
      load(0, 'object'); load(1, 'hole'); a.movImm(2, 4); call(name); a.addImm(0, 0, 1); out.digit();
      call('___error'); a.ldr(0, 0, 0).subImm(0, 0, 10); out.digit();
    });
    out.next();
  })).toBe(490491);
});
describe.each([['the main thread', undefined], ['another thread', undefined], ['a thread on a worker', () => workers]])('on %s', (where, bundle) => {
  const on = (main, functions) => where === 'the main thread' ? start('jump', main, functions) : start('jump', out => {
    out.address(0, 'thread'); out.a.movImm(1, 0).la(2, 'body').movImm(3, 0); out.call('_pthread_create'); out.until('done');
  }, {...functions, body: out => { main(out); out.set('done'); }}, bundle && {bundle: bundle()});
  test('a handler can leave the function by siglongjmp, again and again', async () => {
    expect(await on(out => { caught(out, () => copy(out)); caught(out, () => length(out)); caught(out, () => copy(out)); })).toBe(333);
  });
  test('a message to memory that is no object can be survived', async () => {
    expect(await on(out => {
      const {load, store, address} = out;
      load(0, 'hole'); store(0, 'object');
      caught(out, () => { address(0, 'object'); out.send('length'); });
    })).toBe(3);
  });
  test('a handler can leave the host function that called the guest back', async () => {
    expect(await on(out => {
      const {a, address, call} = out;
      a.li(0, 0x30b1bcba); out.store(0, 'once');
      caught(out, () => { address(0, 'once'); a.la(1, 'faulting'); call('_pthread_once'); });
    }, {faulting: length})).toBe(3);
  });
});
test.each([['without a handler', null], ['when the handler repairs nothing', 'nothing']])('%s the run ends with the access that failed', async (_, handler) => {
  await expect(start(handler, length)).rejects.toThrow(/^Guest memory read failed: Invalid memory read \(unmapped\) at 0x[0-9a-f]+$/);
});
