import {Cond} from './arm.mjs';
import {DATA, KINDS, SELECTORS} from './call-kinds.mjs';
import {guestProgram} from './guest-program.mjs';

/**
 * A generated guest whose main thread runs one loop per kind of import: a warm-up, `_glFlush`, the
 * measured calls and `_glFlush` again, so the host sees where each kind begins and ends.
 */
const Gl = {ArrayBuffer: 0x8892, ElementArrayBuffer: 0x8893, StaticDraw: 0x88e4};

/** Makes the objects, class, queue and GL names the loops use. */
function setup(out) {
  const {a, call, address, store, load, selector} = out;
  const create = (cls, variable) => { selector(1, 'alloc'); cls(); call('_objc_msgSend'); selector(1, 'init'); call('_objc_msgSend'); store(0, variable); };
  const named = name => () => { address(0, name); call('_objc_getClass'); selector(1, 'alloc'); };
  create(named('NSObject'), 'object');
  address(0, 'NSObject'); call('_objc_getClass'); address(1, 'GuestClass'); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, 'guestClass');
  selector(1, 'step'); a.la(2, 'leaf'); address(3, 'types'); call('_class_addMethod');
  load(0, 'guestClass'); call('_objc_registerClassPair');
  create(named('GuestClass'), 'guestObject');
  named('EAGLContext')(); call('_objc_msgSend'); selector(1, 'initWithAPI'); a.movImm(2, 2); call('_objc_msgSend'); store(0, 'context');
  address(0, 'EAGLContext'); call('_objc_getClass'); selector(1, 'setCurrentContext'); load(2, 'context'); call('_objc_msgSend');
  address(0, 'mutex'); a.movImm(1, 0); call('_pthread_mutex_init');
  address(0, 'condition'); a.movImm(1, 0); call('_pthread_cond_init');
  address(0, 'queueName'); a.movImm(1, 0); call('_dispatch_queue_create'); store(0, 'queue');
  call('_glCreateProgram'); a.mov(7, 0); call('_glUseProgram');
  a.mov(0, 7); address(1, 'uniform'); call('_glGetUniformLocation');
  for (const target of [Gl.ArrayBuffer, Gl.ElementArrayBuffer]) {
    a.movImm(0, 1); address(1, 'word'); call('_glGenBuffers'); a.li(0, target); load(1, 'word'); call('_glBindBuffer');
    a.li(0, target).li(1, 1024); address(2, 'scratch'); a.li(3, Gl.StaticDraw); call('_glBufferData');
  }
  a.movImm(0, 0); call('_glEnableVertexAttribArray');
}

/** Builds the app for `kinds` (names in `KINDS`, all by default); each loop runs `warm` then `calls` times. */
export function callProgram({kinds = Object.keys(KINDS), warm = 20_000, calls = 20_000} = {}) {
  const counts = {};
  const built = guestProgram({selectors: SELECTORS, variables: DATA}, out => {
    const {a} = out;
    setup(out);
    kinds.forEach((name, index) => {
      const kind = KINDS[name];
      if (!kind) throw new Error(`no kind of call named ${name}`);
      const {count = 1} = kind, scaled = n => Math.max(1, Math.round(n * count));
      counts[name] = scaled(calls);
      a.li(8, scaled(warm)).bl(`kind${index}`);
      out.call('_glFlush');
      a.li(8, counts[name]).bl(`kind${index}`);
      out.call('_glFlush');
    });
    a.movImm(0, 0);
    return () => {
      kinds.forEach((name, index) => {
        const {body = KINDS[name]} = KINDS[name];
        a.label(`kind${index}`).push(6, 14).label(`kind${index}.loop`);
        body(out);
        a.subsImm(8, 8, 1).b(`kind${index}.loop`, Cond.NE).pop(6, 15);
      });
      a.label('compare').ldr(0, 0).ldr(1, 1).sub(0, 0, 1).bxLr();
      a.label('leaf').bxLr();
    };
  });
  return {...built, kinds, counts};
}
