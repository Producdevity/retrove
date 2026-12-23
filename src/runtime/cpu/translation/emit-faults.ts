import { ExitKind, Word } from "./emit-constants";
import type { Emitter } from "./emitter";
import { Register, type Instruction } from "./instruction";
import { StopState, stateOffset } from "./layout";
import { BlockType, Op } from "./wasm-opcodes";

/** Guest addresses below this are never mapped: iOS keeps page zero empty in every 32-bit app. */
export const UNMAPPED_BYTES = 0x1000;

/** A fault's exit kind holds the IT state above the kind itself. */
const ItShift = 8;
const KindMask = 0xff;

/** The register and offset an access starts at, where one instruction decides both. */
interface Base {
  readonly register: number;
  readonly offset: number;
}

function multipleStart(i: {
  readonly increment: boolean;
  readonly before: boolean;
  readonly registers: readonly number[];
}): number {
  if (i.increment) return i.before ? Word.Bytes : 0;
  return -Word.Bytes * (i.registers.length - (i.before ? 0 : 1));
}
function baseOf(i: Instruction): Base | undefined {
  switch (i.kind) {
    case "mem":
    case "pair": {
      if (!i.pre) return { register: i.rn, offset: 0 };
      if (i.offset.kind !== "imm") return undefined;
      return { register: i.rn, offset: i.add ? i.offset.value : -i.offset.value };
    }
    case "multiple":
      return { register: i.rn, offset: multipleStart(i) };
    case "vmem":
    case "exclusive":
      return { register: i.rn, offset: i.offset };
    case "vmulti":
      return { register: i.rn, offset: i.increment ? 0 : -i.span };
    default:
      return undefined;
  }
}
const writes = (i: Instruction): boolean => ("load" in i ? !i.load : i.kind === "swap");
/** Accesses beside the stack pointer or the PC never are near zero. */
const anchored = (i: Instruction): boolean =>
  "rn" in i && (i.rn === Register.SP || i.rn === Register.PC);

/**
 * Checks before memory accesses that nothing can be mapped at: near zero, as through a null
 * pointer, or past the guest's address span. The check comes before the instruction changes
 * anything, so the guest state at the fault is exact. An access through a register that an earlier
 * one in the same block checked at the same or a lower offset needs none.
 *
 * Without checks such accesses wrap around the span and read zeros near null. WebAssembly has no
 * traps for pages, so finding them costs a comparison each: `tests/fault-checks-benchmark.test.mjs`
 * measured 2-11% for a list walk, float fields and matrices, 15% for a heap sort, 24-32% for
 * bounds-checked arrays, and 31% and 42% for loops of nothing but byte accesses or virtual calls.
 * The code grows by 6-13%.
 * They are therefore on only for apps that need them; see `hasManagedCode`. Holes between mappings
 * and `mprotect` are not checked.
 */
export class FaultChecks {
  /** Register local to the lowest offset checked since it was written. */
  readonly #checked = new Map<number, number>();
  /** The instruction being emitted, until its first access. */
  #next: { readonly instruction: Instruction; readonly conditional: boolean } | undefined;
  begin(instruction: Instruction, conditional: boolean): void {
    this.#next = anchored(instruction) ? undefined : { instruction, conditional };
  }
  /** Other code can arrive here, which checked nothing. */
  join(): void {
    this.#checked.clear();
  }
  written(local: number): void {
    if (this.#checked.size) this.#checked.delete(local);
  }
  /**
   * Checks the guest address in local `address`, the lowest one the instruction accesses; false when nothing
   * was left to check. It is one branch to the shared epilogue, so it adds little code.
   */
  access(e: Emitter, address: number): boolean {
    if (!this.#next) return false;
    const { instruction, conditional } = this.#next,
      base = baseOf(instruction);
    this.#next = undefined;
    if (base) {
      const local = e.register(base.register);
      if (base.offset >= (this.#checked.get(local) ?? Infinity)) return false;
      if (!conditional) this.#checked.set(local, base.offset);
    }
    const { c, L } = e;
    c.i32(e.mode(e.debugPC)).set(e.exitPC);
    const kind = writes(instruction) ? ExitKind.WriteFault : ExitKind.ReadFault;
    c.i32((e.it << ItShift) | kind).set(e.exitKind);
    c.get(address).tee(e.hostTemp).i32(UNMAPPED_BYTES).op(Op.I32Sub);
    c.i32(L.mask + 1 - UNMAPPED_BYTES)
      .op(Op.I32GeU)
      .brIf("exit");
    return true;
  }
}

/** Records the access a check left at, whose address it kept, and the IT state there. */
export function emitFaultExit(e: Emitter): void {
  const { c, L } = e;
  c.get(e.exitKind).i32(ExitKind.ReadFault).op(Op.I32GeU).op(Op.If, BlockType.Empty);
  c.state().i32(StopState.Fault).memory(Op.I32Store, stateOffset(L, L.stopped));
  c.state().get(e.hostTemp).memory(Op.I32Store, stateOffset(L, L.faultAddress));
  c.state().get(e.exitKind).i32(KindMask).op(Op.I32And).i32(ExitKind.WriteFault).op(Op.I32Eq);
  c.memory(Op.I32Store, stateOffset(L, L.faultWrite));
  c.state().get(e.exitKind).i32(ItShift).op(Op.I32ShrU);
  c.memory(Op.I32Store, stateOffset(L, L.it)).op(Op.End);
}
