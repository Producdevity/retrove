import {Assembler, Cond} from './arm.mjs';
import {DATA, KINDS, SELECTORS} from './call-kinds.mjs';
import {CODE_OFFSET, PAGE, TEXT} from './program.mjs';

/**
 * A generated guest whose main thread runs one loop per kind of import: a warm-up, `_glFlush`, the
 * measured calls and `_glFlush` again, so the host sees where each kind begins and ends.
 */
const CONST_BYTES = 248, SELECTOR_BYTES = 4 * Object.keys(SELECTORS).length;
const SETUP = ['_objc_getClass', '_sel_registerName', '_objc_msgSend', '_objc_allocateClassPair', '_objc_registerClassPair', '_class_addMethod',
  '_pthread_mutex_init', '_pthread_cond_init', '_dispatch_queue_create', '_glFlush', '_glCreateProgram', '_glUseProgram',
  '_glGetUniformLocation', '_glGenBuffers', '_glBindBuffer', '_glBufferData', '_glEnableVertexAttribArray'];
const Gl = {ArrayBuffer: 0x8892, ElementArrayBuffer: 0x8893, StaticDraw: 0x88e4};

/** Offsets of the variables: selector pointers, their names, then `DATA`. */
function layoutData() {
  const offsets = {}, texts = [];
  let at = SELECTOR_BYTES;
  const place = (name, bytes) => { offsets[name] = at; at += bytes + 7 & ~7; };
  for (const [name, text] of Object.entries(SELECTORS)) { place(`selector ${name}`, text.length + 1); texts.push([`selector ${name}`, text]); }
  for (const [name, {text, bytes}] of Object.entries(DATA)) {
    place(name, bytes ?? text.length + 1);
    if (text) texts.push([name, text]);
  }
  return {offsets, texts, bytes: at};
}

/** What loop bodies emit through: r4 = variables, r5 = import slots, r8 = the loop's counter. */
function emitter(a, data, base) {
  const imports = new Set(SETUP), names = Object.keys(SELECTORS), fixups = [];
  const slot = (r, name) => { imports.add(name); a.ldr(r, 5, 4 * [...imports].indexOf(name)); };
  const address = (r, name) => {
    const offset = data.offsets[name];
    if (offset === undefined) throw new Error(`no variable ${name}`);
    a.li(r, base + offset);
  };
  return {
    a, imports, slot, address, fixups,
    call: name => { slot(12, name); a.blx(12); },
    load: (r, name) => { address(r, name); a.ldr(r, r); },
    store: (r, name) => { address(12, name); a.str(r, 12); },
    selector: (r, name) => a.ldr(r, 4, 4 * names.indexOf(name)),
  };
}

/** Registers the selectors, then makes the objects, class, queue and GL names the loops use. */
function setup(out) {
  const {a, call, address, store, load, selector} = out;
  Object.keys(SELECTORS).forEach((name, k) => { address(0, `selector ${name}`); call('_sel_registerName'); a.str(0, 4, 4 * k); });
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
  const textPages = 8, data = TEXT + textPages * PAGE, vars = data + CONST_BYTES + 8, layout = layoutData();
  const a = new Assembler(TEXT + CODE_OFFSET), out = emitter(a, layout, vars), counts = {};
  a.label('main').push(4, 5, 6, 7, 8, 9, 10, 11, 14).li(4, vars).li(5, data);
  setup(out);
  kinds.forEach((name, index) => {
    const kind = KINDS[name];
    if (!kind) throw new Error(`no kind of call named ${name}`);
    const {count = 1, body = kind} = kind, scaled = n => Math.max(1, Math.round(n * count));
    counts[name] = scaled(calls);
    a.li(8, scaled(warm)).bl(`kind${index}`);
    out.call('_glFlush');
    a.li(8, counts[name]).bl(`kind${index}`);
    out.call('_glFlush');
  });
  a.movImm(0, 0).pop(4, 5, 6, 7, 8, 9, 10, 11, 15);
  kinds.forEach((name, index) => {
    const {body = KINDS[name]} = KINDS[name];
    a.label(`kind${index}`).push(6, 14).label(`kind${index}.loop`);
    body(out);
    a.subsImm(8, 8, 1).b(`kind${index}.loop`, Cond.NE).pop(6, 15);
  });
  a.label('compare').ldr(0, 0).ldr(1, 1).sub(0, 0, 1).bxLr();
  a.label('leaf').bxLr();
  a.label('init').bxLr();
  const code = a.assemble(), imports = [...out.imports];
  if (CODE_OFFSET + code.length > textPages * PAGE) throw new Error('text estimate too small');
  if (4 * imports.length > CONST_BYTES) throw new Error('too many imports');
  const dataPages = Math.ceil((CONST_BYTES + 8 + layout.bytes) / PAGE), variables = new Uint8Array(dataPages * PAGE - CONST_BYTES - 8);
  for (const [name, text] of layout.texts) variables.set(new TextEncoder().encode(text + '\0'), layout.offsets[name]);
  return {code, textPages, dataPages, variables, init: a.address('init'), imports, constBytes: CONST_BYTES, kinds, counts};
}
