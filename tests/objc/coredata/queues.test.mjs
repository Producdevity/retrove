import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../../src/runtime/ios/runtime/runtime.ts';
import {Cond} from '../../loading/arm.mjs';
import {guestProgram} from '../../loading/guest-program.mjs';
import {ipa, macho} from '../../loading/package.mjs';

/**
 * Guest programs on the real threads and dispatch queues. Each leaves a trail of digits, which is
 * its exit status: 2 is what ran on the main thread, 1 what ran on another.
 */
const SELECTORS = {
  alloc: 'alloc', init: 'init', concurrency: 'initWithConcurrencyType:', wait: 'performBlockAndWait:', perform: 'performBlock:',
  setName: 'setName:', setEntities: 'setEntities:', arrayWith: 'arrayWithObject:', withModel: 'initWithManagedObjectModel:',
  setCoordinator: 'setPersistentStoreCoordinator:', setParent: 'setParentContext:', insert: 'insertNewObjectForEntityForName:inManagedObjectContext:',
  save: 'save:', center: 'defaultCenter', observe: 'addObserver:selector:name:object:', string: 'stringWithUTF8String:', noted: 'noted:',
};
const CLASSES = ['NSObject', 'NSManagedObjectContext', 'NSEntityDescription', 'NSArray', 'NSManagedObjectModel', 'NSPersistentStoreCoordinator', 'NSNotificationCenter', 'NSString'];
const OBJECTS = ['a', 'b', 'm', 'model', 'entity', 'watcher', 'name', 'mode', 'trail', 'started', 'done'];
const Kind = {Private: 1, Main: 2};
const LIBRARIES = ['/System/Library/Frameworks/Foundation.framework/Foundation', '/System/Library/Frameworks/CoreData.framework/CoreData'];
const SHORT_PAUSE = 1000, LONG_PAUSE = 50_000;

/** Runs `main`, then ends with the trail; `blocks` maps the names of blocks to what they do. */
async function trail(main, blocks) {
  const variables = {
    ...Object.fromEntries(OBJECTS.map(name => [name, {bytes: 4}])),
    ...Object.fromEntries(Object.keys(blocks).map(name => [`block ${name}`, {bytes: 20}])),
    ...Object.fromEntries(CLASSES.map(name => [name, {text: name}])),
    Watcher: {text: 'Watcher'}, types: {text: 'v@:@'}, entityName: {text: 'Thing'}, modeName: {text: 'kCFRunLoopDefaultMode'},
    changed: {text: 'NSObjectsChangedInManagingContextNotification'}, saved: {text: 'NSManagingContextDidSaveChangesNotification'},
  };
  const program = guestProgram({selectors: SELECTORS, variables}, out => {
    const {a, call, address, load, store, selector} = out;
    out.cls = name => { address(0, name); call('_objc_getClass'); };
    out.send = name => { selector(1, name); call('_objc_msgSend'); };
    /** The word r0 becomes the last digit of the trail. */
    out.digit = () => { a.mov(3, 0); load(0, 'trail'); a.movImm(1, 10).mul(2, 0, 1).add(0, 2, 3); store(0, 'trail'); };
    out.mark = value => { a.movImm(0, value); out.digit(); };
    out.where = () => { call('_pthread_main_np'); a.addImm(0, 0, 1); out.digit(); };
    out.set = name => { a.movImm(0, 1); store(0, name); };
    out.block = (context, name, how = 'wait') => { load(0, context); address(2, `block ${name}`); out.send(how); };
    out.context = (name, kind) => { out.cls('NSManagedObjectContext'); out.send('alloc'); a.movImm(2, kind); out.send('concurrency'); store(0, name); };
    out.make = (cls, name) => { out.cls(cls); out.send('alloc'); out.send('init'); store(0, name); };
    out.text = (text, name) => { out.cls('NSString'); address(2, text); out.send('string'); store(0, name); };
    out.pause = microseconds => { a.li(0, microseconds); call('_usleep'); };
    /** Waits for a word another thread sets, blocked or in the run loop. */
    out.until = (name, step) => { const again = `until${a.pc}`; a.label(again); step(); load(0, name); a.cmpImm(0, 0).b(again, Cond.EQ); };
    out.runLoop = () => { load(0, 'mode'); a.li(1, 0x47ae147b).li(2, 0x3f847ae1).movImm(3, 0); call('_CFRunLoopRunInMode'); };
    out.insert = context => { out.cls('NSEntityDescription'); load(2, 'name'); load(3, context); out.send('insert'); };
    out.save = context => { load(0, context); a.movImm(2, 0); out.send('save'); out.digit(); };
    /** Has the watcher add where it was told to the trail. */
    out.observe = (context, note) => {
      out.text(note, 'started'); out.cls('NSNotificationCenter'); out.send('center');
      a.mov(6, 0); load(1, context); a.subImm(13, 13, 8).str(1, 13, 4); load(1, 'started'); a.str(1, 13, 0);
      a.mov(0, 6); load(2, 'watcher'); selector(3, 'noted'); out.send('observe');
      a.addImm(13, 13, 8).movImm(0, 0); store(0, 'started');
    };
    for (const name of Object.keys(blocks)) { address(1, `block ${name}`); a.li(0, 1 << 28).str(0, 1, 4).la(0, `run ${name}`).str(0, 1, 12); }
    out.context('a', Kind.Private); out.context('b', Kind.Private); out.context('m', Kind.Main);
    out.text('modeName', 'mode'); out.text('entityName', 'name');
    out.cls('NSObject'); address(1, 'Watcher'); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, 'watcher');
    selector(1, 'noted'); a.la(2, 'noted'); address(3, 'types'); call('_class_addMethod');
    load(0, 'watcher'); call('_objc_registerClassPair'); load(0, 'watcher'); out.send('alloc'); out.send('init'); store(0, 'watcher');
    main(out);
    load(0, 'trail');
    return () => {
      for (const [name, body] of Object.entries(blocks)) { out.enter(`run ${name}`); body(out); out.leave(); }
      out.enter('noted'); out.where(); out.leave();
    };
  });
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  const {exitStatus} = await runGuest(await openIPA(ipa(macho({...program, libraries: LIBRARIES}))), {signal: AbortSignal.timeout(15_000)});
  return exitStatus;
}
/** Gives `parent` a coordinator without stores, and makes it the parent of `child`. */
const family = (out, parent, child) => {
  const {a, load, store} = out;
  out.make('NSEntityDescription', 'entity'); load(2, 'name'); out.send('setName');
  out.cls('NSArray'); load(2, 'entity'); out.send('arrayWith'); a.mov(6, 0);
  out.make('NSManagedObjectModel', 'model'); a.mov(2, 6); out.send('setEntities');
  out.cls('NSPersistentStoreCoordinator'); out.send('alloc'); load(2, 'model'); out.send('withModel');
  a.mov(2, 0); load(0, parent); out.send('setCoordinator');
  load(0, child); load(2, parent); out.send('setParent');
};
const slow = out => { out.set('started'); out.pause(LONG_PAUSE); out.mark(5); };

afterEach(() => vi.unstubAllGlobals());

test('waits for blocks of several contexts inside each other', async () => {
  expect(await trail(out => { out.block('a', 'first'); out.mark(9); }, {
    first: out => { out.where(); out.block('m', 'second'); out.mark(3); },
    second: out => { out.where(); out.block('a', 'third'); out.mark(4); },
    third: out => { out.where(); out.block('b', 'fourth'); },
    fourth: out => { out.where(); out.block('a', 'fifth'); },
    fifth: out => out.where(),
  })).toBe(22222439);
}, 20_000);
test('takes its turn on a busy context without leaving the thread', async () => {
  expect(await trail(out => {
    out.block('a', 'slow', 'perform'); out.until('started', () => out.pause(SHORT_PAUSE));
    out.block('a', 'first'); out.block('a', 'last'); out.mark(9);
  }, {slow, first: out => { out.where(); out.block('m', 'last'); }, last: out => out.where()})).toBe(52229);
}, 20_000);
test('runs a block of the main context on the main thread for others', async () => {
  expect(await trail(out => { out.block('a', 'first', 'perform'); out.until('done', out.runLoop); out.mark(9); }, {
    first: out => { out.where(); out.block('b', 'second'); out.block('m', 'last'); out.where(); out.set('done'); },
    second: out => out.where(), last: out => out.where(),
  })).toBe(11219);
}, 20_000);
test('saves into the main context on the main thread', async () => {
  expect(await trail(out => {
    family(out, 'm', 'a'); out.observe('m', 'changed'); out.observe('a', 'saved');
    out.block('a', 'saving', 'perform'); out.until('done', out.runLoop); out.mark(9);
  }, {saving: out => { out.insert('a'); out.save('a'); out.where(); out.set('done'); }})).toBe(21119);
}, 20_000);
test('saves into a busy private context when its turn has come', async () => {
  expect(await trail(out => {
    family(out, 'a', 'm'); out.observe('a', 'changed'); out.observe('m', 'saved');
    out.block('a', 'slow', 'perform'); out.until('started', () => out.pause(SHORT_PAUSE));
    out.insert('m'); out.save('m'); out.mark(9);
  }, {slow})).toBe(52219);
}, 20_000);
