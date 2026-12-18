import { field } from "./bits";
import {
  parallelInstruction,
  selectInstruction,
  sumAbsoluteInstruction,
  type ParallelPrefix,
} from "./decode-parallel";
import type { Instruction, ParallelForm } from "./instruction";

const Field = {
  Rn: { shift: 0, width: 4 },
  Rd: { shift: 8, width: 4 },
  Rm: { shift: 0, width: 4 },
  Ra: { shift: 12, width: 4 },
  Op1: { shift: 4, width: 4 },
  Op2: { shift: 4, width: 4 },
} as const;
/** Data processing (register) op1 with bit 3 set: parallel add/subtract, SEL, CLZ and the REV group. */
const Op1 = { Parallel: 0b1000, FormMask: 0b0111, Select: 0b1010 } as const;
const Op2 = { Select: 0b1000 } as const;
const Prefixes: Partial<Record<number, ParallelPrefix>> = {
  0b0000: { signed: true, mode: "plain" },
  0b0001: { signed: true, mode: "saturate" },
  0b0010: { signed: true, mode: "halve" },
  0b0100: { signed: false, mode: "plain" },
  0b0101: { signed: false, mode: "saturate" },
  0b0110: { signed: false, mode: "halve" },
};
const Forms: Partial<Record<number, ParallelForm>> = {
  0b000: "add8",
  0b001: "add16",
  0b010: "asx",
  0b100: "sub8",
  0b101: "sub16",
  0b110: "sax",
};

/** Thumb-2 parallel add/subtract and SEL (data processing, register, op1 = 1xxx); undefined for the other forms. */
export function decodeThumbParallel(h1: number, h2: number, cond: number): Instruction | undefined {
  const op1 = field(h1, Field.Op1),
    op2 = field(h2, Field.Op2);
  if (!(op1 & Op1.Parallel)) return undefined;
  const registers = {
    rd: field(h2, Field.Rd),
    rn: field(h1, Field.Rn),
    rm: field(h2, Field.Rm),
  };
  if (op1 === Op1.Select && op2 === Op2.Select) return selectInstruction(cond, registers);
  const prefix = Prefixes[op2],
    form = Forms[op1 & Op1.FormMask];
  return prefix && form ? parallelInstruction(cond, form, prefix, registers) : undefined;
}

/** USAD8 and USADA8 share the multiply group's op1 = 0b111 with Ra in bits 15:12 of the second halfword. */
export function decodeThumbSumAbsolute(h1: number, h2: number, cond: number): Instruction {
  const registers = {
    rd: field(h2, Field.Rd),
    rn: field(h1, Field.Rn),
    rm: field(h2, Field.Rm),
  };
  return sumAbsoluteInstruction(cond, registers, field(h2, Field.Ra));
}
