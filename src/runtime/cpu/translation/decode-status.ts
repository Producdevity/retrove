import { bit, field, flag, ror } from "./bits";
import { ArmField } from "./decode-fields";
import {
  AccessBytes,
  Register,
  sync,
  unsupported,
  type Instruction,
  type Operand,
} from "./instruction";

const Arm = {
  ReadMask: 0x0fff0fff,
  Read: 0x010f0000,
  WriteRegisterMask: 0x0ff0fff0,
  WriteRegister: 0x0120f000,
  WriteImmediateMask: 0x0ff0f000,
  WriteImmediate: 0x0320f000,
  SwapMask: 0x0fb00ff0,
  Swap: 0x01000090,
  BarrierMask: 0x0fff0fff,
} as const;
/** MCR p15, 0, Rt, c7 before the barrier instructions existed: c5, 4 and c10, 4 and c10, 5. */
const Barrier = { Instruction: 0x0e070f95, DataSync: 0x0e070f9a, DataMemory: 0x0e070fba } as const;
const Barriers: ReadonlySet<number> = new Set(Object.values(Barrier));
const Thumb = {
  Read: 0xf3ef,
  ReadSecondMask: 0xf0ff,
  ReadSecond: 0x8000,
  WriteMask: 0xfff0,
  Write: 0xf380,
  Rn: { shift: 0, width: 4 },
  Rd: { shift: 8, width: 4 },
  Fields: { shift: 8, width: 4 },
} as const;
const Fields = { Flags: 3, Extension: 2 } as const;
const BYTE_BIT = 22;
const ROTATE_SCALE = 2;

/** User mode writes N, Z, C, V and Q through the flags field and GE through the extension field. */
function write(cond: number, fields: number, operand: Operand): Instruction {
  return {
    cond,
    kind: "msr",
    flags: flag(fields, Fields.Flags),
    ge: flag(fields, Fields.Extension),
    operand,
  };
}
const plain = (rm: number): Operand => ({ kind: "reg", rm, shift: 0, amount: 0 });

/** MRS, MSR, SWP and the coprocessor barriers of ARMv6, or undefined for other encodings. */
export function decodeArmStatus(w: number, cond: number): Instruction | undefined {
  const rd = field(w, ArmField.Rd),
    rm = field(w, ArmField.Rm),
    fields = field(w, ArmField.Rn);
  if ((w & Arm.ReadMask) === Arm.Read && rd !== Register.PC) return { cond, kind: "mrs", rd };
  if ((w & Arm.WriteRegisterMask) === Arm.WriteRegister && rm !== Register.PC)
    return write(cond, fields, plain(rm));
  if ((w & Arm.WriteImmediateMask) === Arm.WriteImmediate && fields) {
    const value = ror(field(w, ArmField.Imm8), field(w, ArmField.Rs) * ROTATE_SCALE);
    return write(cond, fields, { kind: "imm", value, carry: undefined });
  }
  if ((w & Arm.SwapMask) === Arm.Swap) {
    const rn = field(w, ArmField.Rn),
      size = bit(w, BYTE_BIT) ? AccessBytes.Byte : AccessBytes.Word;
    if ([rn, rd, rm].includes(Register.PC)) return unsupported(cond);
    return { cond, kind: "swap", size, rn, rd, rm };
  }
  return undefined;
}

export function decodeCoprocessorBarrier(w: number, cond: number): Instruction | undefined {
  return Barriers.has(w & Arm.BarrierMask) ? { ...sync(false), cond } : undefined;
}

/** Thumb MRS and MSR. */
export function decodeThumbStatus(h1: number, h2: number, cond: number): Instruction | undefined {
  if ((h2 & Thumb.ReadSecondMask) !== Thumb.ReadSecond) return undefined;
  if (h1 === Thumb.Read) return { cond, kind: "mrs", rd: field(h2, Thumb.Rd) };
  if ((h1 & Thumb.WriteMask) !== Thumb.Write) return undefined;
  return write(cond, field(h2, Thumb.Fields), plain(field(h1, Thumb.Rn)));
}
