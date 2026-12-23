import { at, form, type Access, type Form, type FormOptions } from "./form";
import { compareWithUnicorn } from "./differential";
import { faultsLikeUnicorn } from "./fault-cases";
import type { Fields } from "./encoding";

const PC = 15;
/** TPIDRURO; no system library reads the thread registers beside it. */
const THREAD_POINTER = 3;
const LR = 14;
const WORD_BITS = 32;
const Half = { High: 4, Unsigned: 0b01, LoadPair: 0b10 } as const;
const ShiftType = { Left: 0, Right: 1, Arithmetic: 2 } as const;

const arm = (name: string, pattern: string, options?: FormOptions): Form =>
  form(name, false, pattern, options);
const signed = (f: Fields, amount: number): number => (at(f, "u") ? amount : -amount);
const writes = (f: Fields): boolean => !at(f, "p") || at(f, "w") === 1;
/** Writeback excludes the PC and the data register. */
const indexed = (f: Fields): boolean =>
  !(writes(f) && (at(f, "n") === PC || at(f, "n") === at(f, "t"))) &&
  !(at(f, "n") === PC && !at(f, "l"));

/** Immediate shift of an index register; rotates are left to the register's own value. */
function shifted(value: number, type: number, amount: number): number | undefined {
  if (type === ShiftType.Left) return (value << amount) >>> 0;
  if (type === ShiftType.Right) return amount ? value >>> amount : 0;
  if (type === ShiftType.Arithmetic) return value >> (amount || WORD_BITS - 1);
  return amount ? ((value >>> amount) | (value << (WORD_BITS - amount))) >>> 0 : undefined;
}
function immediate(f: Fields, amount: number): Access | undefined {
  if (at(f, "n") === PC) return undefined;
  return { base: at(f, "n"), delta: at(f, "p") ? signed(f, amount) : 0 };
}
function register(f: Fields, small: number): Access | undefined {
  const offset = shifted(small, at(f, "s"), at(f, "i")) ?? small,
    index = { register: at(f, "m"), value: small };
  if (at(f, "n") === at(f, "m")) return undefined;
  return { base: at(f, "n"), delta: at(f, "p") ? signed(f, offset) : 0, index };
}
const indexRegister = (f: Fields): boolean =>
  indexed(f) && at(f, "n") !== PC && at(f, "m") !== at(f, "n") && !rotatesThroughCarry(f);
const rotatesThroughCarry = (f: Fields): boolean =>
  at(f, "s") > ShiftType.Arithmetic && at(f, "i") === 0;
const isPair = (f: Fields): boolean => !at(f, "l") && at(f, "h") !== Half.Unsigned;
const pairRegisters = (f: Fields): boolean =>
  !isPair(f) ||
  (!(at(f, "w") && !at(f, "p")) &&
    at(f, "t") % 2 === 0 &&
    at(f, "t") !== LR &&
    !(writes(f) && at(f, "n") === at(f, "t") + 1) &&
    at(f, "n") !== PC);
const halfLabel = (f: Fields): string => "" + at(f, "l") + at(f, "h");
const listed = (f: Fields, register: number): boolean => ((at(f, "r") >>> register) & 1) === 1;
/** A written-back base in the list is UNPREDICTABLE for loads and unknown unless lowest for stores. */
function listValid(f: Fields): boolean {
  const n = at(f, "n"),
    list = at(f, "r");
  if (!list || (at(f, "l") && listed(f, PC))) return false;
  if (!at(f, "w") || !listed(f, n)) return true;
  return !at(f, "l") && list % 2 ** n === 0;
}

const armMemoryForms: readonly Form[] = [
  arm("word immediate", "cccc 010p ubwl nnnn tttt iiii iiii iiii", {
    registers: "nt",
    pc: "n",
    valid: indexed,
    access: (f) => immediate(f, at(f, "i")),
  }),
  arm("word register", "cccc 011p ubwl nnnn tttt iiii iss0 mmmm", {
    registers: "ntm",
    valid: indexRegister,
    access: register,
  }),
  arm("half immediate", "cccc 000p u1wl nnnn tttt jjjj 1hh1 kkkk", {
    registers: "nt",
    pc: "n",
    valid: (f) => at(f, "h") > 0 && indexed(f) && pairRegisters(f),
    access: (f) => immediate(f, (at(f, "j") << Half.High) | at(f, "k")),
    label: halfLabel,
  }),
  arm("half register", "cccc 000p u0wl nnnn tttt 0000 1hh1 mmmm", {
    registers: "ntm",
    valid: (f) =>
      at(f, "h") > 0 &&
      indexRegister(f) &&
      pairRegisters(f) &&
      !(at(f, "h") === Half.LoadPair && isPair(f) && (at(f, "m") & ~1) === at(f, "t")),
    access: register,
    label: halfLabel,
  }),
  arm("multiple", "cccc 100p u0wl nnnn rrrr rrrr rrrr rrrr", {
    registers: "n",
    valid: listValid,
    access: (f) => ({ base: at(f, "n"), delta: 0 }),
  }),
  arm("swap", "cccc 0001 0b00 nnnn tttt 0000 1001 mmmm", {
    registers: "ntm",
    valid: (f) => at(f, "n") !== at(f, "t") && at(f, "n") !== at(f, "m"),
    access: (f) => ({ base: at(f, "n"), delta: 0, aligned: true }),
  }),
  arm("load exclusive", "cccc 0001 1zz1 nnnn tttt 1111 1001 1111", {
    registers: "nt",
    valid: (f) => at(f, "z") !== 1 || (at(f, "t") % 2 === 0 && at(f, "t") !== LR),
    access: (f) => ({ base: at(f, "n"), delta: 0, aligned: true }),
  }),
  arm("preload", "1111 0101 u101 nnnn 1111 iiii iiii iiii", { registers: "n" }),
  arm("barrier", "1111 0101 0111 1111 1111 0000 01oo iiii", { valid: (f) => at(f, "o") > 0 }),
  arm("cp15 barrier", "cccc 1110 0000 0111 tttt 1111 bbb1 mmmm", {
    registers: "t",
    valid: isBarrier,
  }),
  arm("cp15 thread register", "cccc 1110 0001 1101 tttt 1111 0oo1 0000", {
    registers: "t",
    valid: (f) => at(f, "o") === THREAD_POINTER,
  }),
  arm("load pc", "cccc 0101 u001 nnnn 1111 iiii iiii iiii", {
    registers: "n",
    access: (f) => ({ base: at(f, "n"), delta: signed(f, at(f, "i")) }),
    branches: true,
    targets: () => [],
  }),
  arm("load multiple pc", "cccc 1000 1011 nnnn 10rr rrrr rrrr rrrr", {
    registers: "n",
    valid: (f) => !listed(f, at(f, "n")),
    access: (f) => ({ base: at(f, "n"), delta: 0 }),
    branches: true,
    targets: () => [],
  }),
];

const Barrier = { Instruction: 5, DataSync: 10, SyncOp: 4, MemoryOp: 5 } as const;
/** Armv6 barriers: MCR p15, 0, Rt, c7, c5, 4 (ISB), c7, c10, 4 (DSB) and c7, c10, 5 (DMB). */
function isBarrier(f: Fields): boolean {
  const m = at(f, "m"),
    op = at(f, "b");
  if (m === Barrier.Instruction) return op === Barrier.SyncOp;
  return m === Barrier.DataSync && (op === Barrier.SyncOp || op === Barrier.MemoryOp);
}

compareWithUnicorn("ARM memory and system instructions", armMemoryForms);
faultsLikeUnicorn("ARM memory instructions", armMemoryForms);
