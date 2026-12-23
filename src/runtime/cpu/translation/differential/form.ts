import { Encoding, type Fields } from "./encoding";

/** Where an instruction accesses memory: `base + delta` lands in the middle of the case's data. */
export interface Access {
  readonly base: number;
  readonly delta: number;
  /** Register whose value is part of `delta`. */
  readonly index?: { readonly register: number; readonly value: number };
  /** The address is aligned to 64 bytes: exclusives, and element accesses with an alignment hint. */
  readonly aligned?: boolean;
}

export interface FormOptions {
  /** Letters of core registers, which are never drawn as the PC. */
  readonly registers?: string;
  /** Letters that are the PC now and then, because the manual gives that a meaning. */
  readonly pc?: string;
  /** Contents of the vector registers. */
  readonly lanes?: "integer" | "single" | "double" | ((fields: Fields) => "single" | "double");
  /** Fields that repeat another field: `{ n: "m" }` where Rm is encoded twice. */
  readonly repeats?: Readonly<Record<string, string>>;
  /** False for encodings the manual calls UNPREDICTABLE, or that belong to another form. */
  readonly valid?: (fields: Fields) => boolean;
  /** `small` is a value for an index register. */
  readonly access?: (fields: Fields, small: number) => Access | undefined;
  /** Registers holding branch targets, so the case compares where execution continues. */
  readonly targets?: (fields: Fields) => readonly number[];
  /** Leaves the instruction after it: translated apart from the other cases and never put in an IT block. */
  readonly branches?: boolean;
  /** Splits a form into the instructions it covers, for reports. */
  readonly label?: (fields: Fields) => string;
}
export interface Form extends FormOptions {
  readonly name: string;
  readonly thumb: boolean;
  readonly encoding: Encoding;
}

export function form(
  name: string,
  thumb: boolean,
  pattern: string,
  options: FormOptions = {},
): Form {
  return { name, thumb, encoding: new Encoding(pattern), ...options };
}

const PATTERN_PREFIX = 8;
/** ARM prefixes of the unconditional vector encodings and their Thumb counterparts. */
const ThumbPrefixes: Readonly<Record<string, string>> = {
  "1111001u": "111u1111",
  "11110010": "11101111",
  "11110011": "11111111",
  "11110100": "11111001",
};
const CONDITION = "cccc";

/** VFP and Advanced SIMD instructions are encoded alike in both instruction sets, but for the first byte. */
export function thumbVector(arm: Form): Form {
  const pattern = arm.encoding.pattern.replace(/[ _]/g, ""),
    prefix = pattern.slice(0, PATTERN_PREFIX);
  const thumb = pattern.startsWith(CONDITION)
    ? "1110" + pattern.slice(CONDITION.length)
    : (ThumbPrefixes[prefix] ?? prefix) + pattern.slice(PATTERN_PREFIX);
  return { ...arm, name: "thumb " + arm.name, thumb: true, encoding: new Encoding(thumb) };
}

/** The value of field `letter`; a form reads only letters of its own pattern. */
export const at = (fields: Fields, letter: string): number => fields[letter] ?? 0;
