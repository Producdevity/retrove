import {Assembler, Cond} from './arm.mjs';

/**
 * A generated game-like guest: threads that each call a slice of many new functions once ("level
 * load"), a slice every thread calls, then frames that call common imports. Functions come in short
 * chains of direct BL calls, and some have a never-taken path to a function that never runs.
 */
export const TEXT = 0x8000, CODE_OFFSET = 0x800, PAGE = 4096;
export const IMPORTS = [
  '_pthread_create', '_pthread_join', '_pthread_mutex_init', '_pthread_mutex_lock', '_pthread_mutex_unlock',
  '_pthread_cond_init', '_pthread_cond_signal', '_CFAbsoluteTimeGetCurrent', '___sincosf_stret',
  '_OSAtomicCompareAndSwap32Barrier', '_snprintf', '_qsort', '_objc_getClass', '_sel_registerName',
  '_objc_msgSend', '_malloc', '_free',
];
const slot = name => 4 * IMPORTS.indexOf(name);
/** Offsets inside the variables area of __data. */
const Vars = {Mutex: 0, Cond: 64, Class: 128, Selector: 132, Format: 140, ClassName: 160, SelectorName: 176,
  Handles: 192, Results: 256, Scratch: 512, Table: 4096};
const SCRATCH_SHIFT = 7;
export const CONST_BYTES = 120, VARS_OFFSET = 128;
const SCRATCH_REGISTERS = [0, 1, 2, 3, 6];

function random(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state;
  };
}

function ops(a, next, count) {
  for (let k = 0; k < count; k++) {
    const pick = registers => registers[next() % registers.length];
    const rd = pick(SCRATCH_REGISTERS), rn = pick([...SCRATCH_REGISTERS, 4]), rm = pick([...SCRATCH_REGISTERS, 4]);
    switch (next() % 7) {
      case 0: a.add(rd, rn, rm); break;
      case 1: a.eor(rd, rn, rm, next() % 8); break;
      case 2: a.sub(rd, rn, rm); break;
      case 3: a.orr(rd, rn, rm); break;
      case 4: a.mul(rd, rn, rm); break;
      case 5: a.addImm(rd, rn, next() % 256); break;
      default: a.eorImm(rd, rn, next() % 256);
    }
  }
}

/** One generated function: r0 in, r0 out, pure. */
function generated(a, name, next, {size, callee, cold}) {
  a.label(name).push(4, 5, 6, 14).mov(4, 0).mov(6, 0).mov(1, 0).eorImm(2, 0, next() % 256).addImm(3, 0, next() % 256);
  const head = 1 + next() % Math.max(1, size / 3), body = 1 + next() % Math.max(1, size / 4), tail = Math.max(1, size - head - body);
  ops(a, next, head);
  a.movImm(5, 2 + next() % 3).label(`${name}.loop`);
  ops(a, next, body);
  a.subsImm(5, 5, 1).b(`${name}.loop`, Cond.NE);
  if (cold) a.addImm(12, 4, 1).cmp(4, 12).b(`${name}.warm`, Cond.NE).mov(0, 6).bl(cold).label(`${name}.warm`);
  if (callee) a.mov(0, 6).bl(callee).add(6, 6, 0);
  ops(a, next, tail);
  a.eor(0, 6, 1).pop(4, 5, 6, 15);
}

function callImport(a, name) { a.ldr(12, 5, slot(name)).blx(12); }

/** r4 = variables, r5 = import slots, r6 = workload index, r10 = this workload's scratch. */
function frame(a, vars) {
  a.label('frame').push(4, 5, 6, 7, 8, 9, 10, 11, 14);
  callImport(a, '_CFAbsoluteTimeGetCurrent');
  a.mov(0, 10).movw(1, 0).movt(1, 0x3f00);
  callImport(a, '___sincosf_stret');
  a.ldr(0, 10, 8).addImm(1, 0, 1).addImm(2, 10, 8);
  callImport(a, '_OSAtomicCompareAndSwap32Barrier');
  a.addImm(0, 10, 16).movImm(1, 32).li(2, vars + Vars.Format).mov(3, 6).subImm(13, 13, 8).str(8, 13, 0);
  callImport(a, '_snprintf');
  a.addImm(13, 13, 8).mov(0, 4);
  callImport(a, '_pthread_mutex_lock');
  a.addImm(0, 4, Vars.Cond);
  callImport(a, '_pthread_cond_signal');
  a.mov(0, 4);
  callImport(a, '_pthread_mutex_unlock');
  for (let k = 0; k < 8; k++) a.movImm(0, 8 - k).str(0, 10, 48 + 4 * k);
  a.addImm(0, 10, 48).movImm(1, 8).movImm(2, 4).la(3, 'compare');
  callImport(a, '_qsort');
  a.ldr(0, 4, Vars.Class).ldr(1, 4, Vars.Selector);
  callImport(a, '_objc_msgSend');
  a.movImm(0, 24);
  callImport(a, '_malloc');
  callImport(a, '_free');
  a.pop(4, 5, 6, 7, 8, 9, 10, 11, 15);
  a.label('compare').ldr(0, 0).ldr(1, 1).sub(0, 0, 1).bxLr();
}

function callLoop(a, label, table, count) {
  if (!count) return;
  a.li(7, table).li(8, count).label(label).ldrPost(12, 7).mov(0, 8).blx(12).add(11, 11, 0).subsImm(8, 8, 1).b(label, Cond.NE);
}

/** Scratch words of a workload that hold its place between rounds. */
const Round = {Next: 96, Left: 100};

/**
 * `rounds` > 0: every round calls the shared slice (the code in use all along) and then the next part
 * of this workload's own slice (new code), as a game that keeps running while it loads levels.
 */
function rounds(a, table, {perThread, shared, workers, rounds: count}) {
  const perRound = Math.ceil(perThread / count);
  a.li(12, perThread * 4).mul(7, 6, 12).add(7, 7, 9).str(7, 10, Round.Next).li(8, count).str(8, 10, Round.Left);
  a.label('round');
  callLoop(a, 'hot', table + 4 * perThread * (workers + 1), shared);
  a.ldr(7, 10, Round.Next).li(8, perRound).label('fresh').ldrPost(12, 7).mov(0, 8).blx(12).add(11, 11, 0)
    .subsImm(8, 8, 1).b('fresh', Cond.NE).str(7, 10, Round.Next);
  a.ldr(8, 10, Round.Left).subsImm(8, 8, 1).str(8, 10, Round.Left).b('round', Cond.NE);
}

/** r0 = workload index: its own slice of heads, the shared slice, then frames. */
function workload(a, layout, options) {
  const {vars, slots, table} = layout, {perThread, shared, workers, frames} = options;
  a.label('workload').push(4, 5, 6, 7, 8, 9, 10, 11, 14).mov(6, 0).li(4, vars).li(5, slots).li(9, table)
    .li(10, vars + Vars.Scratch).add(10, 10, 6, SCRATCH_SHIFT).movImm(11, 0);
  if (options.rounds) rounds(a, table, options);
  else if (perThread) {
    a.li(12, perThread * 4).mul(7, 6, 12).add(7, 7, 9).li(8, perThread).label('own').ldrPost(12, 7).mov(0, 8).blx(12)
      .add(11, 11, 0).subsImm(8, 8, 1).b('own', Cond.NE);
  }
  if (!options.rounds) callLoop(a, 'shared', table + 4 * perThread * (workers + 1), shared);
  a.li(12, vars + Vars.Results).strIndex(11, 12, 6);
  if (frames) a.li(8, frames).label('frames').bl('frame').subsImm(8, 8, 1).b('frames', Cond.NE);
  a.movImm(0, 0).pop(4, 5, 6, 7, 8, 9, 10, 11, 15);
}

/** `mainWork`: 'load' runs a workload like the other threads, 'frames' only runs frames, 'wait' only joins. */
function main(a, layout, workers, mainWork, mainFrames) {
  const {vars} = layout;
  a.label('main').push(4, 5, 6, 7, 8, 9, 10, 11, 14).li(4, vars).li(5, layout.slots).mov(0, 4).movImm(1, 0);
  callImport(a, '_pthread_mutex_init');
  a.addImm(0, 4, Vars.Cond).movImm(1, 0);
  callImport(a, '_pthread_cond_init');
  a.li(0, vars + Vars.ClassName);
  callImport(a, '_objc_getClass');
  a.str(0, 4, Vars.Class).li(0, vars + Vars.SelectorName);
  callImport(a, '_sel_registerName');
  a.str(0, 4, Vars.Selector);
  for (let t = 0; t < workers; t++) {
    a.li(0, vars + Vars.Handles + 4 * t).movImm(1, 0).la(2, 'workload').movImm(3, t);
    callImport(a, '_pthread_create');
  }
  if (mainWork === 'load') a.movImm(0, workers).bl('workload');
  if (mainWork === 'frames') {
    a.li(10, vars + Vars.Scratch + (workers << SCRATCH_SHIFT)).li(6, workers).li(8, mainFrames).label('main.frames').bl('frame')
      .subsImm(8, 8, 1).b('main.frames', Cond.NE);
  }
  for (let t = 0; t < workers; t++) {
    a.ldr(0, 4, Vars.Handles + 4 * t).movImm(1, 0);
    callImport(a, '_pthread_join');
  }
  a.movImm(0, 0);
  for (let t = 0; t <= workers; t++) a.ldr(1, 4, Vars.Results + 4 * t).add(0, 0, 1);
  a.aluImm(0, 0, 0, 0x7f).pop(4, 5, 6, 7, 8, 9, 10, 11, 15);
  a.label('init').bxLr();
}

/**
 * Builds the program. `perThread` chains per workload (workers + the main thread), `shared` chains
 * every workload calls, `chain` functions per chain, `size` instructions per function on average.
 */
export function program({workers = 3, perThread = 200, shared = 100, chain = 3, size = 40, coldShare = 0.3, frames = 0,
  mainWork = 'load', mainFrames = 0, rounds = 0, seed = 7} = {}) {
  const next = random(seed), heads = perThread * (workers + 1) + shared;
  const options = {perThread, shared, workers, frames, rounds};
  if (rounds && perThread % rounds) throw new Error('perThread must split evenly into rounds');
  const sizes = Array.from({length: heads * chain}, () => Math.max(6, Math.round(size * (0.25 + 1.5 * (next() % 1000) / 1000))));
  const codeEstimate = CODE_OFFSET + 4 * (sizes.reduce((sum, n) => sum + n + 24, 0) * (1 + coldShare) + 2048);
  const textPages = Math.ceil(codeEstimate / PAGE) + 1, data = TEXT + textPages * PAGE;
  const tableBytes = 4 * heads, dataPages = Math.ceil((VARS_OFFSET + Vars.Table + tableBytes) / PAGE);
  const vars = data + VARS_OFFSET, layout = {slots: data, vars, table: vars + Vars.Table};
  const a = new Assembler(TEXT + CODE_OFFSET);
  main(a, layout, workers, mainWork, mainFrames);
  workload(a, layout, options);
  frame(a, vars);
  let cold = 0;
  for (let head = 0; head < heads; head++)
    for (let link = 0; link < chain; link++) {
      const index = head * chain + link, hasCold = (next() % 1000) / 1000 < coldShare;
      generated(a, `f${index}`, next, {size: sizes[index] ?? size, callee: link + 1 < chain ? `f${index + 1}` : undefined,
        cold: hasCold ? `c${cold}` : undefined});
      if (hasCold) generated(a, `c${cold++}`, next, {size: sizes[index] ?? size});
    }
  const code = a.assemble();
  if (CODE_OFFSET + code.length > textPages * PAGE) throw new Error('text estimate too small');
  const variables = new Uint8Array(dataPages * PAGE - VARS_OFFSET), view = new DataView(variables.buffer);
  const text = (offset, value) => variables.set(new TextEncoder().encode(value + '\0'), offset);
  text(Vars.Format, '%d %d');
  text(Vars.ClassName, 'NSObject');
  text(Vars.SelectorName, 'class');
  for (let head = 0; head < heads; head++) view.setUint32(Vars.Table + 4 * head, a.address(`f${head * chain}`), true);
  return {code, textPages, dataPages, variables, init: a.address('init'), functions: heads * chain + cold, instructions: code.length / 4};
}
