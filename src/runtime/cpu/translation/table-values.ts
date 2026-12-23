import { WordBits, WordBytes } from "./bits";
import type { Emitter } from "./emitter";
import {
  AccessBytes,
  DataOp,
  Register,
  ShiftType,
  type Instruction,
  type InstructionOf,
  type Operand,
  type TransferSize,
} from "./instruction";

/** What is known about a register just before a computed jump. */
export type Value =
  | { readonly kind: "known"; readonly value: number }
  /** A constant plus an index nobody knows: the address of some element of a table. */
  | { readonly kind: "element"; readonly table: number }
  /** An element loaded from `table`, shifted left and added to a constant. */
  | {
      readonly kind: "entry";
      readonly table: number;
      readonly bytes: TransferSize;
      readonly signed: boolean;
      readonly shift: number;
      readonly base: number;
    }
  | undefined;
export type Registers = Map<number, Value>;

const Half = { Mask: 0xffff, Bits: 16 } as const;
const LastArgument = 3;
const IntraCallScratch = 12;
const known = (value: number): Value => ({ kind: "known", value: value >>> 0 });
/** AAPCS registers a call may change. */
const callClobbers = (register: number): boolean =>
  register <= LastArgument || register === IntraCallScratch || register === Register.LR;

export function readRegister(
  e: Emitter,
  registers: Registers,
  pc: number,
  register: number,
): Value {
  return register === Register.PC ? known(e.pcValue(pc)) : registers.get(register);
}

function shifted(value: Value, shift: number, amount: number): Value {
  if (!amount) return shift === ShiftType.LSL ? value : undefined;
  if (shift !== ShiftType.LSL || amount >= WordBits) return undefined;
  if (value?.kind === "known") return known(value.value << amount);
  if (value?.kind !== "entry") return undefined;
  return { ...value, shift: value.shift + amount, base: (value.base << amount) >>> 0 };
}

export function readOperand(e: Emitter, registers: Registers, pc: number, operand: Operand): Value {
  if (operand.kind === "imm") return known(operand.value);
  if (operand.kind === "rshift") return undefined;
  return shifted(readRegister(e, registers, pc, operand.rm), operand.shift, operand.amount);
}

/** Sum of two registers; a constant plus something unknown is taken for a table and its index. */
export function sum(a: Value, b: Value): Value {
  if (a?.kind !== "known") return b?.kind === "known" ? sum(b, a) : undefined;
  if (!b) return { kind: "element", table: a.value };
  if (b.kind === "known") return known(a.value + b.value);
  if (b.kind === "element") return { ...b, table: (a.value + b.table) >>> 0 };
  return { ...b, base: (a.value + b.base) >>> 0 };
}

const offsetBy = (value: Value, offset: number): Value => value && sum(value, known(offset));

function data(e: Emitter, registers: Registers, pc: number, i: InstructionOf<"data">): Value {
  const operand = readOperand(e, registers, pc, i.operand),
    first = readRegister(e, registers, pc, i.rn);
  if (i.op === DataOp.MOV) return operand;
  if (i.op === DataOp.ADD)
    return i.operand.kind === "imm" ? offsetBy(first, i.operand.value) : sum(first, operand);
  return i.op === DataOp.SUB && operand?.kind === "known"
    ? offsetBy(first, -operand.value)
    : undefined;
}

/** The value a load puts in its register. */
export function loaded(
  e: Emitter,
  registers: Registers,
  pc: number,
  i: InstructionOf<"mem">,
): Value {
  const base =
    i.rn === Register.PC ? known(e.literalBase(pc)) : readRegister(e, registers, pc, i.rn);
  const { offset } = i;
  if (offset.kind === "reg" && !i.add) return undefined;
  const address = !i.pre
    ? base
    : offset.kind === "imm"
      ? offsetBy(base, i.add ? offset.value : -offset.value)
      : sum(base, shifted(readRegister(e, registers, pc, offset.rm), offset.shift, offset.amount));
  if (address?.kind === "known") {
    if (i.size !== AccessBytes.Word || address.value % WordBytes) return undefined;
    const word = e.input.readWord(address.value);
    return word === undefined ? undefined : known(word);
  }
  if (!address) return undefined;
  // The index may itself come from a table.
  const table = address.kind === "element" ? address.table : address.base,
    { size: bytes, signed } = i;
  return { kind: "entry", table, bytes, signed, shift: 0, base: 0 };
}

/** Registers an instruction writes, or may write, beside those whose value is followed. */
function written(i: Instruction): readonly (number | undefined)[] {
  const base = "writeback" in i && i.writeback ? i.rn : undefined;
  if ("load" in i && !i.load) return [base];
  return [
    base,
    "rd" in i ? i.rd : undefined,
    "rt" in i ? i.rt : undefined,
    "rt2" in i ? i.rt2 : undefined,
    "lo" in i ? i.lo : undefined,
    "hi" in i ? i.hi : undefined,
    ...(i.kind === "multiple" && i.load ? i.registers : []),
  ];
}

/** Follows one instruction, forgetting every register whose new value has no known form. */
export function follow(e: Emitter, registers: Registers, pc: number, i: Instruction): void {
  let value: Value, target: number | undefined;
  if ((i.kind === "branch" || i.kind === "bx") && i.link) {
    for (const register of [...registers.keys()])
      if (callClobbers(register)) registers.delete(register);
    return;
  }
  if (i.kind === "data") {
    if (i.op >= DataOp.TST && i.op <= DataOp.CMN) return;
    value = data(e, registers, pc, i);
    target = i.rd;
  } else if (i.kind === "mem" && i.load) {
    value = loaded(e, registers, pc, i);
    target = i.rd;
  } else if (i.kind === "movw") {
    value = known(i.value);
    target = i.rd;
  } else if (i.kind === "movt") {
    const low = registers.get(i.rd);
    value =
      low?.kind === "known" ? known((low.value & Half.Mask) | (i.value << Half.Bits)) : undefined;
    target = i.rd;
  }
  for (const register of written(i)) if (register !== undefined) registers.delete(register);
  if (target !== undefined && value) registers.set(target, value);
}
