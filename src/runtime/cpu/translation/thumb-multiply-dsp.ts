import { field, flag } from "./bits";
import {
  dualLongMultiply,
  dualMultiply,
  halfLongMultiply,
  halfMultiply,
  optionalAccumulator,
  unsignedMultiplyAccumulate2,
  wordMultiply,
  type Operands,
  type PairOperands,
} from "./decode-multiply-dsp";
import { unsupported, type Instruction } from "./instruction";

const Field = {
  Op1: { shift: 4, width: 3 },
  Rn: { shift: 0, width: 4 },
  Ra: { shift: 12, width: 4 },
  Rd: { shift: 8, width: 4 },
  Rm: { shift: 0, width: 4 },
  /** Bits 7:6 of the halfword multiplies, bits 7:5 of the dual and word multiplies. */
  HalfReserved: { shift: 6, width: 2 },
  DualReserved: { shift: 5, width: 3 },
  LongOp2: { shift: 4, width: 4 },
  LongHigh: { shift: 6, width: 2 },
  LongDual: { shift: 5, width: 3 },
} as const;
const Bit = { M: 4, N: 5 } as const;
/** Multiply group (op2 = 0b00) op1 values. */
const MultiplyOp = { Half: 0b001, DualAdd: 0b010, Word: 0b011, DualSubtract: 0b100 } as const;
/** Long multiply group (op2 = 0b00) op1 values. */
const LongOp = { Accumulate: 0b100, DualSubtract: 0b101, Unsigned: 0b110 } as const;
const LongForm = { Half: 0b10, Dual: 0b110, Accumulate2: 0b0110 } as const;

const operands = (h1: number, h2: number): Operands => ({
  rd: field(h2, Field.Rd),
  rn: field(h1, Field.Rn),
  rm: field(h2, Field.Rm),
  ra: optionalAccumulator(field(h2, Field.Ra)),
});

const pair = (h1: number, h2: number): PairOperands => ({
  lo: field(h2, Field.Ra),
  hi: field(h2, Field.Rd),
  rn: field(h1, Field.Rn),
  rm: field(h2, Field.Rm),
});

/** Thumb-2 SMUL/SMLA, SMUAD/SMLAD, SMULW/SMLAW and SMUSD/SMLSD in the multiply group; undefined for the rest. */
export function decodeThumbDspMultiply(
  h1: number,
  h2: number,
  cond: number,
): Instruction | undefined {
  const op = field(h1, Field.Op1),
    m = flag(h2, Bit.M);
  switch (op) {
    case MultiplyOp.Half:
      if (field(h2, Field.HalfReserved) !== 0) return unsupported(cond);
      return halfMultiply(cond, operands(h1, h2), flag(h2, Bit.N), m);
    case MultiplyOp.DualAdd:
    case MultiplyOp.DualSubtract:
      if (field(h2, Field.DualReserved) !== 0) return unsupported(cond);
      return dualMultiply(cond, operands(h1, h2), m, op === MultiplyOp.DualSubtract);
    case MultiplyOp.Word:
      if (field(h2, Field.DualReserved) !== 0) return unsupported(cond);
      return wordMultiply(cond, operands(h1, h2), m);
    default:
      return undefined;
  }
}

/** Thumb-2 SMLALxy, SMLALD, SMLSLD and UMAAL in the long multiply group; undefined for the rest. */
export function decodeThumbDspLongMultiply(
  h1: number,
  h2: number,
  cond: number,
): Instruction | undefined {
  const op = field(h1, Field.Op1),
    op2 = field(h2, Field.LongOp2),
    exchange = flag(h2, Bit.M);
  const registers = pair(h1, h2);
  if (op === LongOp.Accumulate && field(h2, Field.LongHigh) === LongForm.Half)
    return halfLongMultiply(cond, registers, flag(h2, Bit.N), exchange);
  const dual = field(h2, Field.LongDual) === LongForm.Dual;
  if (dual && (op === LongOp.Accumulate || op === LongOp.DualSubtract))
    return dualLongMultiply(cond, registers, exchange, op === LongOp.DualSubtract);
  if (op === LongOp.Unsigned && op2 === LongForm.Accumulate2)
    return unsignedMultiplyAccumulate2(cond, registers);
  return undefined;
}
