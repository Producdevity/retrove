import { field } from "./bits";
import { ArmField } from "./decode-fields";
import {
  Register,
  unsupported,
  type Instruction,
  type ParallelForm,
  type ParallelMode,
} from "./instruction";

/** How an encoding's prefix field selects signedness and the saturating or halving variant. */
export interface ParallelPrefix {
  readonly signed: boolean;
  readonly mode: ParallelMode;
}
export interface RegisterTriple {
  readonly rd: number;
  readonly rn: number;
  readonly rm: number;
}

const usesPC = (...registers: readonly number[]): boolean => registers.includes(Register.PC);

/** Register PC operands of the parallel, SEL and USAD8 groups are UNPREDICTABLE. */
export function parallelInstruction(
  cond: number,
  form: ParallelForm,
  prefix: ParallelPrefix,
  { rd, rn, rm }: RegisterTriple,
): Instruction {
  if (usesPC(rd, rn, rm)) return unsupported(cond);
  return { cond, kind: "parallel", form, mode: prefix.mode, signed: prefix.signed, rd, rn, rm };
}

export function selectInstruction(cond: number, { rd, rn, rm }: RegisterTriple): Instruction {
  if (usesPC(rd, rn, rm)) return unsupported(cond);
  return { cond, kind: "sel", rd, rn, rm };
}

/** USAD8 has `ra` = PC (0b1111) in its encoding; any other register makes it USADA8. */
export function sumAbsoluteInstruction(
  cond: number,
  { rd, rn, rm }: RegisterTriple,
  ra: number,
): Instruction {
  if (usesPC(rd, rn, rm)) return unsupported(cond);
  return ra === Register.PC
    ? { cond, kind: "usad8", rd, rn, rm }
    : { cond, kind: "usad8", rd, rn, rm, ra };
}

const Encoding = {
  ParallelMask: 0x0f800010,
  Parallel: 0x06000010,
  SelectMask: 0x0ff00ff0,
  Select: 0x06800fb0,
  SumAbsoluteMask: 0x0ff000f0,
  SumAbsolute: 0x07800010,
} as const;
const Field = { Op2: { shift: 5, width: 3 } } as const;
const Prefixes: Partial<Record<number, ParallelPrefix>> = {
  0b001: { signed: true, mode: "plain" },
  0b010: { signed: true, mode: "saturate" },
  0b011: { signed: true, mode: "halve" },
  0b101: { signed: false, mode: "plain" },
  0b110: { signed: false, mode: "saturate" },
  0b111: { signed: false, mode: "halve" },
};
const Forms: Partial<Record<number, ParallelForm>> = {
  0b000: "add16",
  0b001: "asx",
  0b010: "sax",
  0b011: "sub16",
  0b100: "add8",
  0b111: "sub8",
};

/** ARM (A1) parallel add/subtract, SEL and USAD8/USADA8; undefined for any other media encoding. */
export function decodeArmParallel(w: number, cond: number): Instruction | undefined {
  const registers = {
    rd: field(w, ArmField.Rd),
    rn: field(w, ArmField.Rn),
    rm: field(w, ArmField.Rm),
  };
  if ((w & Encoding.ParallelMask) === Encoding.Parallel) {
    const prefix = Prefixes[field(w, ArmField.MediaOp)],
      form = Forms[field(w, Field.Op2)];
    return prefix && form ? parallelInstruction(cond, form, prefix, registers) : undefined;
  }
  if ((w & Encoding.SelectMask) === Encoding.Select) return selectInstruction(cond, registers);
  if ((w & Encoding.SumAbsoluteMask) === Encoding.SumAbsolute) {
    // USAD8 places Rd in bits 19:16 and Ra in bits 15:12, unlike the other groups.
    const operands = { rd: registers.rn, rn: registers.rm, rm: field(w, ArmField.Rs) };
    return sumAbsoluteInstruction(cond, operands, registers.rd);
  }
  return undefined;
}
