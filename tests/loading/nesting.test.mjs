import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {Cond} from './arm.mjs';
import {guestProgram} from './guest-program.mjs';
import {ipa, macho} from './package.mjs';

/** Far more levels than fit on the JavaScript stack when each keeps its frames there. */
const LEVELS = 4000;
const SELECTORS = {alloc: 'alloc', init: 'init', release: 'release', dealloc: 'dealloc', step: 'step', add: 'addObject:',
  perform: 'performSelector:'};
const VARIABLES = {
  count: {bytes: 4}, linkClass: {bytes: 4}, arrayClass: {bytes: 4}, objects: {bytes: 4 * LEVELS},
  NSObject: {text: 'NSObject'}, NSMutableArray: {text: 'NSMutableArray'}, Link: {text: 'Link'}, types: {text: 'v@:'},
};

/** Defines Link, whose dealloc and step are the guest functions of those names, then runs `body`; exits with 0 after `LEVELS` levels. */
const nested = (body, functions) => guestProgram({selectors: SELECTORS, variables: VARIABLES}, out => {
  const {a, call, address, load, store, selector} = out;
  const send = (name, receiver) => { load(0, receiver); selector(1, name); call('_objc_msgSend'); };
  out.create = cls => { send('alloc', cls); selector(1, 'init'); call('_objc_msgSend'); };
  /** Counts a level into r0 and leaves the function after the last one. */
  out.level = () => {
    load(0, 'count'); a.addImm(0, 0, 1); store(0, 'count');
    a.li(1, LEVELS).cmp(0, 1).b(`end${a.pc}`, Cond.EQ);
    return `end${a.pc - 4}`;
  };
  address(0, 'NSMutableArray'); call('_objc_getClass'); store(0, 'arrayClass');
  address(0, 'NSObject'); call('_objc_getClass'); address(1, 'Link'); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, 'linkClass');
  for (const name of ['dealloc', 'step']) {
    load(0, 'linkClass'); selector(1, name); a.la(2, name); address(3, 'types'); call('_class_addMethod');
  }
  load(0, 'linkClass'); call('_objc_registerClassPair');
  body(out);
  load(0, 'count'); a.li(1, LEVELS).sub(0, 0, 1);
  return () => {
    for (const name of ['dealloc', 'step']) {
      out.enter(name);
      const end = functions[name]?.(out);
      if (end) a.label(end);
      out.leave();
    }
  };
});

/** r0 = objects[r6], released. */
const releaseObject = ({a, call, address, selector}) => { address(1, 'objects'); a.ldrIndex(0, 1, 6); selector(1, 'release'); call('_objc_msgSend'); };
/** Fills `objects` with arrays, each holding what `element` puts into r0. */
const fillObjects = (out, element) => {
  const {a, call, address, selector} = out;
  a.movImm(6, 0).label('fill');
  out.create('arrayClass'); a.mov(7, 0); element();
  a.mov(8, 0).cmpImm(8, 0).b('filled', Cond.EQ);
  a.mov(2, 8).mov(0, 7); selector(1, 'add'); call('_objc_msgSend');
  a.mov(0, 8); selector(1, 'release'); call('_objc_msgSend');
  a.label('filled'); address(1, 'objects'); a.strIndex(7, 1, 6).addImm(6, 6, 1).li(1, LEVELS).cmp(6, 1).b('fill', Cond.NE);
};

const PROGRAMS = {
  'an array releasing an object whose dealloc releases the next array': nested(out => {
    fillObjects(out, () => out.create('linkClass'));
    out.a.movImm(6, 0);
    releaseObject(out);
  }, {dealloc: out => { const end = out.level(); out.a.mov(6, 0); releaseObject(out); return end; }}),
  'an array releasing the array it holds': nested(out => {
    const {a, address, store} = out;
    fillObjects(out, () => {
      a.movImm(0, 0).cmpImm(6, 0).b('first', Cond.EQ);
      address(1, 'objects'); a.subImm(2, 6, 1).ldrIndex(0, 1, 2).label('first');
    });
    a.li(6, LEVELS - 1); releaseObject(out);
    a.li(0, LEVELS); store(0, 'count');
  }, {}),
  'an autorelease pool releasing an object whose dealloc empties a pool': nested(out => {
    const {a, address} = out;
    a.movImm(6, 0).label('fill');
    out.create('linkClass'); address(1, 'objects'); a.strIndex(0, 1, 6).addImm(6, 6, 1).li(1, LEVELS).cmp(6, 1).b('fill', Cond.NE);
    a.movImm(6, 0); releaseObject(out);
  }, {dealloc: out => {
    const {a, call, address} = out, end = out.level();
    a.mov(6, 0); call('_objc_autoreleasePoolPush'); a.mov(7, 0);
    address(1, 'objects'); a.ldrIndex(0, 1, 6); call('_objc_autorelease');
    a.mov(0, 7); call('_objc_autoreleasePoolPop');
    return end;
  }}),
  'performSelector: calling performSelector:': nested(out => {
    const {selector, call} = out;
    out.create('linkClass'); selector(1, 'perform'); selector(2, 'step'); call('_objc_msgSend');
  }, {step: out => {
    const {a, selector, call} = out;
    a.mov(6, 0); const end = out.level();
    a.mov(0, 6); selector(1, 'perform'); selector(2, 'step'); call('_objc_msgSend');
    return end;
  }}),
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test.each(Object.entries(PROGRAMS))(`%s nests ${LEVELS} levels`, async (_, program) => {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  // With the clock stopped, the runner never breaks a chain up because a thread or a timer is due.
  vi.spyOn(performance, 'now').mockReturnValue(1000);
  const result = await runGuest(await openIPA(ipa(macho(program))), {signal: AbortSignal.timeout(60_000)});
  expect(result.exitStatus).toBe(0);
}, 90_000);
