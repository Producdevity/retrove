import {describe, expect, test} from 'vite-plus/test';
import {Cond} from './arm.mjs';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/** Guest programs that change operations and observed objects on one thread while another waits. Each leaves a trail of digits. */
const SELECTORS = {
  string: 'stringWithUTF8String:', alloc: 'alloc', init: 'init', release: 'release', dealloc: 'dealloc', main: 'main', isFinished: 'isFinished',
  add: 'addOperation:', wait: 'waitUntilAllOperationsAreFinished', depend: 'addDependency:', independ: 'removeDependency:', cancel: 'cancel',
  complete: 'setCompletionBlock:', operate: 'addOperationWithBlock:', begin: 'start',
  child: 'child', watch: 'addObserver:forKeyPath:options:context:', seen: 'observeValueForKeyPath:ofObject:change:context:',
  will: 'willChangeValueForKey:', did: 'didChangeValueForKey:',
};
const CLASSES = ['NSObject', 'NSString', 'NSOperation', 'NSOperationQueue', 'child', 'value', 'child.value'];
const WORDS = ['started', 'done', 'cls', 'first', 'second', 'root', 'held', 'slow', 'key', 'leaf', 'path'];
const TIMEOUT_MS = 5000, LONG = 60_000;
const start = async (main, parts) => {
  const program = appProgram({selectors: SELECTORS, classes: CLASSES, words: WORDS}, main, parts);
  return (await run(ipa(macho({...program, libraries: LIBRARIES})), {timeoutMs: TIMEOUT_MS})).result.exitStatus;
};
const send = (out, word, selector, argument) => { out.load(0, word); if (argument) out.load(2, argument); out.send(selector); };

describe('operations that another thread changes', () => {
  /** A queue whose operation `second` depends on `first`, which nobody starts. */
  const waiting = (out, methods = {}) => {
    out.define('cls', 'Made', () => out.cls('NSOperation'), {main: 'work', ...methods});
    out.make(() => out.cls('NSOperationQueue'), 'queue');
    for (const word of ['first', 'second']) out.make(() => out.load(0, 'cls'), word);
    send(out, 'second', 'depend', 'first');
  };
  const work = out => out.mark(1);
  test.each([
    ['its last dependency is removed', 1, out => send(out, 'second', 'independ', 'first')],
    ['it is cancelled', 0, out => send(out, 'second', 'cancel')],
    ['its dependency is started by hand', 11, out => send(out, 'first', 'begin')],
  ])('one that waits in a queue goes on when %s', async (_, trail, change) => {
    expect(await start(out => {
      waiting(out); send(out, 'queue', 'add', 'second'); out.spawn('changing'); send(out, 'queue', 'wait'); out.pause(LONG);
    }, {functions: {work, 'run changing': out => { out.pause(LONG); change(out); }}})).toBe(trail);
  }, 20_000);
  test('one starts when its dependency has finished, whatever the completion block of that waits for', async () => {
    expect(await start(out => {
      waiting(out); out.load(0, 'first'); out.address(2, 'block finishing'); out.send('complete');
      send(out, 'queue', 'add', 'first'); send(out, 'queue', 'add', 'second'); send(out, 'queue', 'wait'); out.until('started');
    }, {
      blocks: {finishing: out => { out.until('done'); out.mark(5); out.set('started'); }},
      functions: {work: out => {
        const {a, load, store} = out;
        out.mark(1); load(0, 'slow'); store(0, 'done'); a.movImm(0, 1); store(0, 'slow');
      }},
    })).toBe(115);
  }, 20_000);
  test('a dependency lives while it is asked whether it has finished', async () => {
    expect(await start(out => {
      waiting(out, {isFinished: 'finished', dealloc: 'dealloc'}); out.spawn('adding'); out.until('started');
      send(out, 'first', 'release'); send(out, 'second', 'independ', 'first'); out.until('done'); out.mark(9);
    }, {functions: {
      work: out => { out.mark(1); out.set('done'); }, dealloc: out => out.mark(4),
      'run adding': out => send(out, 'queue', 'add', 'second'),
      finished: out => {
        const {a, load, store} = out;
        a.mov(9, 0); load(1, 'first'); a.cmp(9, 1).movImm(0, 0).b('asked', Cond.NE);
        out.set('started'); out.pause(LONG); out.mark(3); a.movImm(0, 0).label('asked');
      },
    }})).toBe(3419);
  }, 20_000);
  test('a queue that was released runs what it still holds', async () => {
    expect(await start(out => {
      out.make(() => out.cls('NSOperationQueue'), 'queue');
      for (const name of ['slow', 'next']) { out.load(0, 'queue'); out.address(2, `block ${name}`); out.send('operate'); }
      send(out, 'queue', 'release'); out.until('done'); out.mark(9);
    }, {blocks: {slow: out => out.pause(LONG), next: out => { out.pause(LONG); out.mark(1); out.set('done'); }}})).toBe(19);
  }, 20_000);
});

test('an observer hears of the object that takes the place of one while that is read', async () => {
  const change = (out, word, key, act = () => {}) => { send(out, word, 'will', key); act(); send(out, word, 'did', key); };
  expect(await start(out => {
    const {a, load, store, address} = out;
    out.define('cls', 'Made', () => out.cls('NSObject'), {child: 'read child', seen: 'seen'}, false, 'object types');
    out.make(() => load(0, 'cls'), 'root');
    for (const word of ['first', 'second']) out.make(() => out.cls('NSObject'), word);
    for (const [word, text] of [['key', 'child'], ['leaf', 'value'], ['path', 'child.value']]) {
      out.cls('NSString'); address(2, text); out.send('string'); store(0, word);
    }
    load(0, 'first'); store(0, 'held'); out.set('slow'); out.spawn('changing');
    a.subImm(13, 13, 8).movImm(0, 0).str(0, 13, 0).str(0, 13, 4); load(0, 'root'); a.mov(2, 0); load(3, 'path'); out.send('watch'); a.addImm(13, 13, 8);
    change(out, 'first', 'leaf'); out.mark(5); change(out, 'second', 'leaf'); out.mark(6);
  }, {functions: {
    'run changing': out => {
      out.until('started'); change(out, 'root', 'key', () => { out.load(0, 'second'); out.store(0, 'held'); }); out.set('done');
    },
    'read child': out => {
      const {a, load} = out;
      load(9, 'held'); load(0, 'slow'); a.cmpImm(0, 0).b('read', Cond.EQ);
      out.set('slow', 0); out.set('started'); out.until('done'); a.label('read').mov(0, 9);
    },
    seen: out => out.mark(1),
  }})).toBe(1516);
}, 20_000);
