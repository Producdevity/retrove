import { bit, field, flag } from "./bits";
import { ArmBit, ArmField } from "./decode-fields";
import { AccessBytes, Condition, unsupported, type Instruction } from "./instruction";

const cond = Condition.Unconditional;
const Field = {
  Type: { shift: 8, width: 4 },
  ElementSize: { shift: 6, width: 2 },
  LaneSize: { shift: 10, width: 2 },
  Count: { shift: 8, width: 2 },
  Align: { shift: 4, width: 4 },
} as const;
const DOUBLE_SIZE = 3;
const MOST_ELEMENTS = 4;
const ALL_LANES = 3;
const SPACED_BIT = 5;
interface StructureForm {
  /** Elements per structure. */
  readonly count: number;
  /** Distance between the registers of a structure. */
  readonly step: number;
  /** Registers per element of the structure. */
  readonly repeat?: number;
}
/** Structure forms by the type field. */
const Multiple: Partial<Record<number, StructureForm>> = {
  0b0000: { count: 4, step: 1 },
  0b0001: { count: 4, step: 2 },
  0b0011: { count: 2, step: 2, repeat: 2 },
  0b0100: { count: 3, step: 1 },
  0b0101: { count: 3, step: 2 },
  0b1000: { count: 2, step: 1 },
  0b1001: { count: 2, step: 2 },
};

const common = (w: number, d: number) => ({
  cond,
  load: flag(w, ArmBit.Writeback),
  d,
  rn: field(w, ArmField.Rn),
  rm: field(w, ArmField.Rm),
});

/** VLD2-VLD4 and VST2-VST4 (multiple structures). */
export function decodeStructures(w: number, d: number): Instruction {
  const form = Multiple[field(w, Field.Type)],
    size = field(w, Field.ElementSize);
  if (!form || size === DOUBLE_SIZE) return unsupported(cond);
  const { count, step, repeat = 1 } = form;
  return { ...common(w, d), kind: "vsstructures", bytes: 1 << size, count, step, repeat };
}

/** VLD1-VLD4 and VST1-VST4 of one structure, to one lane or to all of them. */
export function decodeStructureLane(w: number, d: number): Instruction {
  const size = field(w, Field.LaneSize),
    count = field(w, Field.Count) + 1,
    shared = common(w, d);
  if (size === ALL_LANES) {
    const element = field(w, Field.ElementSize),
      spaced = bit(w, SPACED_BIT) + 1,
      // VLD4 of words has a second encoding, for an address aligned to all four of them.
      aligned = element === DOUBLE_SIZE && count === MOST_ELEMENTS && flag(w, ArmBit.Register);
    if (!shared.load || (element === DOUBLE_SIZE && !aligned)) return unsupported(cond);
    const registers = count === 1 ? spaced : 1,
      bytes = aligned ? AccessBytes.Word : 1 << element;
    return { ...shared, kind: "vsall", bytes, count, step: spaced, registers };
  }
  const align = field(w, Field.Align),
    index = align >> (size + 1),
    step = 1 + (size && (align >> size) & 1);
  return { ...shared, kind: "vslane", bytes: 1 << size, count, step, index };
}
