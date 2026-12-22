import type { Emitter } from "./emitter";
import type { Instruction, InstructionOf } from "./instruction";
import { stateOffset } from "./layout";
import { BlockType, Op } from "./wasm-opcodes";

/** VFP data-processing instructions that FPSCR.LEN and FPSCR.STRIDE repeat over a bank of registers. */
type Repeatable = InstructionOf<"varith" | "vunary" | "vmovimm">;
const Length = { Shift: 16, Mask: 7 } as const;
/** STRIDE is 0 for every register and 3 for every second one. */
const Mode = 0x37_0000;
const StrideMask = 0x30_0000;
const WideStride = 2;
const SingleBank = { size: 8, period: 32 } as const;
/** D16 to D19 are a scalar bank like D0 to D3. */
const DoubleBank = { size: 4, period: 16 } as const;

const bankOf = (i: Repeatable) => (i.double ? DoubleBank : SingleBank);
const start = (register: number, size: number): number => register - (register % size);

/** A destination in a scalar bank makes the whole operation scalar. */
function repeatable(i: Instruction): i is Repeatable {
  if (i.kind !== "varith" && i.kind !== "vunary" && i.kind !== "vmovimm") return false;
  const { size, period } = bankOf(i);
  return i.d % period >= size;
}

/** The instruction for vector element `k`; registers wrap around in their bank. */
function elementAt(i: Repeatable, k: number, stride: number): Repeatable {
  const { size, period } = bankOf(i);
  const step = (register: number) => start(register, size) + ((register + k * stride) % size);
  const d = step(i.d);
  if (i.kind === "vmovimm") return { ...i, d };
  // A second operand in a scalar bank stays the same for every element.
  const m = i.m % period < size ? i.m : step(i.m);
  return i.kind === "varith" ? { ...i, d, n: step(i.n), m } : { ...i, d, m };
}

/** The instruction itself and every other element it can operate on. */
export function vectorElements(i: Instruction): readonly Instruction[] {
  if (!repeatable(i)) return [i];
  return Array.from({ length: bankOf(i).size }, (_, k) => elementAt(i, k, 1));
}

/**
 * Emits a VFP operation in a function that writes FPSCR, where ARMv6 code turns on short vectors. Functions without
 * such a write are taken to run with the length the ABI requires, 1.
 */
export function emitRepeated(
  e: Emitter,
  i: Repeatable,
  emit: (e: Emitter, i: Repeatable) => void,
): void {
  if (!e.shortVectors || !repeatable(i)) return emit(e, i);
  const { c } = e,
    { size } = bankOf(i);
  const mode = () => c.state().memory(Op.I32Load, stateOffset(e.L, e.L.fpscr));
  const elements = (count: number, stride: number) => {
    for (let k = 0; k < count; k++) {
      mode().i32(Length.Shift).op(Op.I32ShrU).i32(Length.Mask).op(Op.I32And);
      c.i32(k).op(Op.I32GeU).op(Op.If, BlockType.Empty);
      emit(e, elementAt(i, k, stride));
      c.op(Op.End);
    }
  };
  mode().i32(Mode).op(Op.I32And, Op.I32Eqz).op(Op.If, BlockType.Empty);
  emit(e, i);
  c.op(Op.Else);
  mode().i32(StrideMask).op(Op.I32And, Op.I32Eqz).op(Op.If, BlockType.Empty);
  elements(size, 1);
  c.op(Op.Else);
  elements(size / WideStride, WideStride);
  c.op(Op.End).op(Op.End);
}
