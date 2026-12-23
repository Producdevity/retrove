import { ByteBits, signExtend, WordBits, WordBytes } from "./bits";
import { decode } from "./decode-arm";
import type { Emitter } from "./emitter";
import {
  AccessBytes,
  Condition,
  DataOp,
  Register,
  type Instruction,
  type InstructionOf,
  type TransferSize,
} from "./instruction";
import {
  follow,
  loaded,
  readOperand,
  readRegister,
  sum,
  type Registers,
  type Value,
} from "./table-values";

/** Instructions before a computed jump that are searched for its table. */
const Window = 24;
const MaxTableEntries = 1024;
const ThumbBit = 1;
const Unsigned = { AtLeast: 2, Below: 3, Above: 8, AtMost: 9 } as const;

interface Table {
  readonly address: number;
  readonly bytes: TransferSize;
  readonly signed: boolean;
  readonly shift: number;
  /** Added to every shifted element. */
  readonly base: number;
}
/** Whether a jump selects the instruction set by bit 0 of its target; the others keep it. */
const interworks = (i: Instruction): boolean => i.kind === "bx" || i.kind === "mem";

/** Table element; the words of a table in Thumb code may lie across two aligned words. */
function element(e: Emitter, table: Table, index: number): number | undefined {
  const address = table.address + index * table.bytes,
    shift = (address % WordBytes) * ByteBits,
    bits = table.bytes * ByteBits;
  const low = e.input.readWord(address - (address % WordBytes));
  if (low === undefined) return undefined;
  let value = low >>> shift;
  if (shift + bits > WordBits) {
    const high = e.input.readWord(address - (address % WordBytes) + WordBytes);
    if (high === undefined) return undefined;
    value |= high << (WordBits - shift);
  }
  if (table.bytes === AccessBytes.Word) return value;
  return table.signed ? signExtend(value, bits) : value & ((1 << bits) - 1);
}

/** Address of a jump target in `e`'s instruction set, or undefined when the jump leaves for the other one. */
function sameMode(e: Emitter, target: number, exchange: boolean): number | undefined {
  if (!e.thumb) return target;
  return exchange && !(target & ThumbBit) ? undefined : (target & ~ThumbBit) >>> 0;
}
/**
 * Jump targets of a table, read until `count` elements, a target outside the function or the code after the table.
 */
function targets(e: Emitter, table: Table, count = MaxTableEntries, exchange = false): number[] {
  const found: number[] = [];
  let first = Number.MAX_SAFE_INTEGER;
  for (let k = 0; k < count && table.address + k * table.bytes < first; k++) {
    const value = element(e, table, k);
    if (value === undefined) break;
    const target = sameMode(e, ((value << table.shift) + table.base) >>> 0, exchange);
    if (target === undefined || !e.covers(target)) break;
    if (target > table.address) first = Math.min(first, target);
    found.push(target);
  }
  return found;
}

/** Unconditional branches of an `add pc, pc, index, lsl #2` table. */
function branches(e: Emitter, start: number, count = MaxTableEntries): number[] {
  const found: number[] = [];
  for (let k = 0; k < count; k++) {
    const address = start + WordBytes * k,
      i = e.at.get(address)?.instruction;
    if (i?.kind !== "branch" || i.link || i.cond !== Condition.Always) break;
    found.push(address);
  }
  return found;
}

/** Number of table elements a comparison allows once an unsigned condition on it holds or fails. */
function boundBy(cond: number, limit: number): number | undefined {
  if (cond === Unsigned.Above || cond === Unsigned.AtMost) return limit + 1;
  return cond === Unsigned.AtLeast || cond === Unsigned.Below ? limit : undefined;
}

/** Index of the instruction at `address`; decoded instructions are in address order. */
function position(e: Emitter, address: number): number {
  let low = 0,
    high = e.decoded.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((e.decoded[middle]?.address ?? address) < address) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Register values and the index bound just before the instruction at position `at`. */
function before(e: Emitter, at: number, reachable: ReadonlySet<number>) {
  const registers: Registers = new Map();
  let limit: number | undefined,
    bound: number | undefined,
    skipped = -1;
  for (const { address, size, instruction: i } of e.decoded.slice(
    Math.max(0, at - Window),
    at + 1,
  )) {
    if (limit !== undefined) bound = boundBy(i.cond, limit) ?? bound;
    if (address === e.decoded[at]?.address) break;
    if (!reachable.has(address) || (endsFlow(i) && address !== skipped)) {
      registers.clear();
      limit = undefined;
      continue;
    }
    if (i.kind === "branch" && i.cond < Condition.Always) skipped = address + size;
    if (i.kind === "data" && i.op === DataOp.CMP)
      limit = i.operand.kind === "imm" ? i.operand.value : undefined;
    follow(e, registers, address, i);
  }
  return { registers, bound };
}
const endsFlow = (i: Instruction): boolean =>
  i.cond === Condition.Always &&
  ((i.kind === "branch" && !i.link) || (i.kind === "bx" && !i.link) || i.kind === "table");

/** The value an instruction puts in the PC, for jumps that are not returns. */
function jumpValue(e: Emitter, registers: Registers, pc: number, i: Instruction): Value {
  if (i.kind === "bx") return readRegister(e, registers, pc, i.rm);
  if (i.kind === "mem") return loaded(e, registers, pc, i);
  if (i.kind !== "data") return undefined;
  const operand = readOperand(e, registers, pc, i.operand);
  if (i.op === DataOp.MOV) return operand;
  return i.op === DataOp.ADD ? sum(readRegister(e, registers, pc, i.rn), operand) : undefined;
}

const jumps = (i: Instruction): boolean =>
  (i.kind === "bx" && !i.link && i.rm !== Register.LR) ||
  (i.kind === "data" && i.rd === Register.PC) ||
  (i.kind === "mem" && i.load && i.rd === Register.PC && i.rn !== Register.SP);

function tableBranch(i: InstructionOf<"table">, registers: Registers): Table | undefined {
  const table = i.rn === Register.PC ? i.base : registers.get(i.rn);
  const address = typeof table === "number" ? table : table?.kind === "known" ? table.value : -1;
  if (address < 0) return undefined;
  const bytes = i.half ? AccessBytes.Half : AccessBytes.Byte;
  return { address, bytes, signed: false, shift: 1, base: i.base };
}

/** Targets inside the function of the computed jump at `address`, empty when its table is not recognised. */
export function computedTargets(
  e: Emitter,
  address: number,
  i: Instruction,
  reachable: ReadonlySet<number>,
): readonly number[] {
  if (i.kind !== "table" && !jumps(i)) return [];
  const { registers, bound } = before(e, position(e, address), reachable);
  if (i.kind === "table") {
    const table = tableBranch(i, registers);
    return table ? targets(e, table, bound) : [];
  }
  const value = jumpValue(e, registers, address, i);
  if (value?.kind === "known") return [sameMode(e, value.value, interworks(i)) ?? []].flat();
  if (value?.kind === "entry")
    return targets(e, { ...value, address: value.table }, bound, interworks(i));
  return value?.kind === "element" && !e.thumb ? branches(e, value.table, bound) : [];
}

/** Instructions of a `__switch` helper: it loads the count first and jumps last. */
const HelperLength = 10;
const IntraCallScratch = 12;

/** The table a `__switch` helper reads after a call that returns to `link`, or undefined for other functions. */
function helperTable(e: Emitter, helper: number, link: number): Table | undefined {
  const code: Instruction[] = [];
  for (let k = 0; k < HelperLength; k++) {
    const word = e.input.readWord(helper + WordBytes * k);
    if (word === undefined) return undefined;
    const i = decode(word, helper + WordBytes * k);
    if (i.kind === "bx") break;
    code.push(i);
  }
  const [count, compare, ...rest] = code,
    load = rest.find((i) => i.kind === "mem"),
    label = rest.at(-1);
  if (count?.kind !== "mem" || count.rn !== Register.LR || count.rd !== IntraCallScratch)
    return undefined;
  if (count.add || count.offset.kind !== "imm" || count.offset.value !== ThumbBit) return undefined;
  if (compare?.kind !== "data" || compare.op !== DataOp.CMP || load?.kind !== "mem")
    return undefined;
  if (label?.kind !== "data" || label.op !== DataOp.ADD || label.rn !== Register.LR)
    return undefined;
  if (label.operand.kind !== "reg" || load.size !== count.size) return undefined;
  const { size: bytes, signed } = load;
  return { address: link + bytes, bytes, signed, shift: label.operand.amount, base: link };
}

/**
 * Targets of a call to one of the `__switch` helpers of Apple's Thumb-1 compilers, or undefined for other calls. The
 * number of elements, the elements relative to LR and one more for the default case follow the call. Stripped
 * executables name no helpers, so their code identifies them.
 */
export function switchCallTargets(
  e: Emitter,
  address: number,
  i: InstructionOf<"branch">,
): readonly number[] | undefined {
  if (!e.thumb || !i.link || i.cond !== Condition.Always || i.target & ThumbBit) return undefined;
  const link = address + WordBytes,
    table = helperTable(e, i.target, link);
  const count = table && element(e, { ...table, address: link, signed: false }, 0);
  return table && count !== undefined ? targets(e, table, count + 1) : undefined;
}
