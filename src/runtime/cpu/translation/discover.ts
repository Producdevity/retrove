import { HalfBytes, WordBytes } from "./bits";
import type { Decoded, Emitter } from "./emitter";
import { Condition, DataOp, Register, type Instruction } from "./instruction";
import { computedTargets, switchCallTargets } from "./jump-tables";

export interface Discovery {
  readonly leaders: number[];
  readonly reachable: Set<number>;
  /** Thumb targets that decoding placed inside a 32-bit instruction. */
  readonly missed: Set<number>;
  /** Targets inside an IT block; only code that ran makes them leaders. */
  readonly conditional: Set<number>;
}

const Hex = 16;
const ByteShift = 8;
const HalfMask = 0xffff;

/** Halfword from a word reader. */
export const halfReader =
  (readWord: (address: number) => number | undefined) =>
  (address: number): number | undefined => {
    const w = readWord(address & ~(WordBytes - 1));
    return w === undefined
      ? undefined
      : address & HalfBytes
        ? w >>> (ByteShift * HalfBytes)
        : w & HalfMask;
  };

export const isBranchKind = (i: Instruction): boolean =>
  i.kind === "branch" ||
  i.kind === "bx" ||
  (i.kind === "data" && i.rd === Register.PC) ||
  (i.kind === "mem" && i.load && i.rd === Register.PC) ||
  (i.kind === "multiple" && i.load && i.registers.includes(Register.PC));

function instructionAt(e: Emitter, address: number): Decoded {
  const d = e.at.get(address);
  if (!d) throw new Error("No instruction at " + address.toString(Hex));
  return d;
}

/** Where a call made as `mov lr, pc` or `add lr, pc, #offset` and a jump returns to. */
function linkedReturn(e: Emitter, address: number, i: Instruction): number | undefined {
  if (e.thumb || i.kind !== "data" || i.rd !== Register.LR) return undefined;
  const { operand } = i,
    pc = e.pcValue(address);
  if (i.op === DataOp.ADD && i.rn === Register.PC && operand.kind === "imm")
    return pc + operand.value;
  const copied = operand.kind === "reg" && operand.rm === Register.PC && !operand.amount;
  return i.op === DataOp.MOV && copied ? pc : undefined;
}

/** Whether straight-line decoding stops after `i`: unconditional jumps, returns, tables and unsupported code. */
function endsBlock(i: Instruction): boolean {
  const always = i.cond === Condition.Always || i.cond === Condition.Unconditional;
  const call = (i.kind === "branch" && i.link) || (i.kind === "bx" && i.link);
  return always && ((isBranchKind(i) && !call) || i.kind === "unsupported" || i.kind === "table");
}

/** Recursive descent from the function's entries; literal pools and padding are never reached. */
export function discover(e: Emitter): Discovery {
  const reachable = new Set<number>(),
    missed = new Set<number>(),
    conditional = new Set<number>(),
    doubtful = new Set<number>(),
    roots = new Set<number>([e.base]),
    work = [e.base];
  const root = (address: number, absent = missed) => {
    if (!e.covers(address) || roots.has(address)) return;
    const decoded = e.at.get(address);
    if (!decoded) return absent.add(address);
    if (decoded.itStart !== undefined && !e.input.entries.includes(e.mode(address)))
      return (absent === doubtful ? doubtful : conditional).add(address);
    roots.add(address);
    return work.push(address);
  };
  const target = (pc: number) => {
    const { mask, value } = e.modeBits();
    if ((pc & mask) === value) root(pc - value);
  };
  const computed = (from: number, addresses: readonly number[]) => {
    for (const address of addresses) {
      root(address, doubtful);
      if (address <= from && roots.has(address)) e.jumpTargets.add(address);
    }
  };
  for (const entry of [...e.input.entries, e.input.stopPC]) target(entry);
  while (work.length) {
    for (
      let address = work.pop() ?? 0;
      e.at.has(address) && !reachable.has(address);
      address += instructionAt(e, address).size
    ) {
      reachable.add(address);
      const { instruction: i, size } = instructionAt(e, address);
      if (i.kind === "branch" && i.link) {
        const cases = switchCallTargets(e, address, i);
        if (cases) {
          computed(address, cases);
          break;
        }
        root(address + size);
        // Thumb-1 code reaches far places in the same function with BL.
        if (e.thumb) target(i.target);
      } else if (i.kind === "branch" || i.kind === "cbz") target(i.target);
      else if (i.kind === "bx" && i.link) root(address + size);
      else computed(address, computedTargets(e, address, i, reachable));
      const returned = linkedReturn(e, address, i);
      if (returned !== undefined) root(returned);
      if (endsBlock(i)) break;
    }
  }
  // A table may be read past its end, so its targets do not replace code that something else reaches.
  for (const address of doubtful) {
    const inBlock = e.at.has(address);
    if (!reachable.has(inBlock ? address : address - HalfBytes))
      (inBlock ? conditional : missed).add(address);
  }
  budgetPoints(e, roots, reachable);
  const leaders = [...roots].filter((a) => reachable.has(a)).sort((a, b) => a - b);
  return { leaders, reachable, missed, conditional };
}

/** Backward branch and jump-table targets check the budget, as does the function entry. */
function budgetPoints(e: Emitter, roots: Set<number>, reachable: Set<number>): void {
  for (const address of reachable) {
    const i = instructionAt(e, address).instruction;
    const target = i.kind === "branch" && !i.link ? e.local(i.target) : undefined;
    if (target !== undefined && target <= address) e.budgetPoints.add(target);
  }
  for (const address of roots)
    if (address !== e.base && !e.budgetPoints.has(address) && e.jumpTargets.has(address))
      e.budgetPoints.add(address);
  e.budgetPoints.add(e.base);
}
