import {Cond} from './arm.mjs';
import {guestProgram} from './guest-program.mjs';

const SHORT = 1000, GLOBAL_BLOCK = 1 << 28, OWN_WORDS = ['trail', 'name', 'thread', 'queue'];
const linked = name => `/System/Library/Frameworks/${name}.framework/${name}`;
export const LIBRARIES = ['Foundation', 'UIKit'].map(linked);

/**
 * An app of Objective-C classes that leaves a trail of digits, which is its exit status. `selectors`, `classes` and
 * `words` name what its code uses, `areas` the bytes and `texts` the strings it needs. `blocks` and `functions` map names to what the guest blocks
 * and the functions of those names do.
 */
export function appProgram({selectors, classes, words, areas = {}, texts = {}}, main, {blocks = {}, functions = {}}) {
  const variables = {
    ...Object.fromEntries([...OWN_WORDS, ...words].map(name => [name, {bytes: 4}])),
    ...Object.fromEntries(Object.entries(areas).map(([name, bytes]) => [name, {bytes}])),
    ...Object.fromEntries(Object.keys(blocks).map(name => [`block ${name}`, {bytes: 20}])),
    ...Object.fromEntries([...classes, 'Made', 'Sub', 'text', 'kCFRunLoopDefaultMode'].map(name => [name, {text: name}])),
    ...Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, {text}])),
    types: {text: 'i@:'}, 'object types': {text: '@@:'},
  };
  return guestProgram({selectors, variables}, out => {
    const {a, call, address, load, store, selector} = out;
    out.send = name => { selector(1, name); call('_objc_msgSend'); };
    out.cls = name => { address(0, name); call('_objc_getClass'); };
    /** The word r0 becomes the last digit of the trail. */
    out.digit = () => { a.mov(3, 0); load(0, 'trail'); a.movImm(1, 10).mul(2, 0, 1).add(0, 2, 3); store(0, 'trail'); };
    /** Whether r0 is zero becomes the last digit. */
    out.test = () => { const at = a.pc; a.mov(6, 0).movImm(0, 1).cmpImm(6, 0).b(`zero${at}`, Cond.EQ).movImm(0, 0).label(`zero${at}`); out.digit(); };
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
    /** Makes a class whose methods, or class methods, are functions that return an integer, or with `object types` an object. */
    out.define = (word, name, parent, methods, onClass = false, types = 'types') => {
      parent(); address(1, name); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, word);
      for (const [method, code] of Object.entries(methods)) {
        load(0, word); if (onClass) call('_object_getClass');
        selector(1, method); a.la(2, code); address(3, types); call('_class_addMethod');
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
