import { emitVectorFused } from "./emit-fused";
import { emitSimdShiftNarrow } from "./emit-simd-narrow";
import {
  emitSimdLogicImmediate,
  emitSimdMagnitude,
  emitSimdSwap,
  emitSimdTable,
  emitSimdUnary,
} from "./emit-simd-unary";
import { emitSimdHigh, emitSimdLong, emitSimdPair } from "./emit-simd-pair";
import { emitSimdShift, emitSimdShiftLong, emitSimdShiftRegister } from "./emit-simd-shift";
import { emitSimdAllLanes, emitSimdLane, emitSimdStructures } from "./emit-simd-structure";
import { emitUnsupported } from "./emit-state";
import type { Emitter } from "./emitter";
import type { Instruction } from "./instruction";

/** NEON operations on elements of any size. */
export function emitElementwise(e: Emitter, pc: number, i: Instruction): void {
  switch (i.kind) {
    case "vspair":
      return emitSimdPair(e, i);
    case "vslong":
      return emitSimdLong(e, i);
    case "vshigh":
      return emitSimdHigh(e, i);
    case "vsunary":
      return emitSimdUnary(e, i);
    case "vsshift":
      return emitSimdShift(e, i);
    case "vsshiftreg":
      return emitSimdShiftRegister(e, i);
    case "vsshiftnarrow":
      return emitSimdShiftNarrow(e, i);
    case "vsshiftlong":
      return emitSimdShiftLong(e, i);
    case "vstable":
      return emitSimdTable(e, i);
    case "vslogicimm":
      return emitSimdLogicImmediate(e, i);
    case "vsswap":
      return emitSimdSwap(e, i);
    case "vsmagnitude":
      return emitSimdMagnitude(e, i);
    case "vsfused":
      return emitVectorFused(e, i);
    case "vsstructures":
      return emitSimdStructures(e, pc, i);
    case "vslane":
      return emitSimdLane(e, pc, i);
    case "vsall":
      return emitSimdAllLanes(e, pc, i);
    default:
      return emitUnsupported(e, pc);
  }
}
