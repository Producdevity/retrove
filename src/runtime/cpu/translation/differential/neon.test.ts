import type { Fields } from "./encoding";
import { at, form, type Form, type FormOptions, thumbVector } from "./form";
import { compareWithUnicorn } from "./differential";
import { faultsLikeUnicorn } from "./fault-cases";

const PC = 15;
const REGISTERS = 32;
const EXTRA = 16;
const HEX = 16;
const FloatOps = { First: 0b1101 } as const;
const FULL_SIZE = 3;
const MISC_SHIFT = 3;
/** Quadword operands are even registers; `Q` is the quadword bit. */
const even = (f: Fields): boolean => !(at(f, "Q") && (at(f, "d") | at(f, "n") | at(f, "m")) & 1);
const neon = (name: string, pattern: string, options: FormOptions = {}): Form =>
  form(name, false, pattern, {
    lanes: "integer",
    ...options,
    valid: (f) => even(f) && (options.valid?.(f) ?? true),
  });
const label = (letters: string) => (f: Fields) =>
  Array.from(letters)
    .map((letter) => letter + at(f, letter).toString(HEX))
    .join(" ");
const lanesOf = (float: (f: Fields) => boolean) => (f: Fields) =>
  float(f) ? ("single" as const) : ("double" as const);
const first = (f: Fields): number => at(f, "D") * EXTRA + at(f, "d");

/** Element structures transfer `count` registers `step` apart per element type (bits 11:8). */
const Multiple: Readonly<Record<number, number>> = {
  0b0000: 4,
  0b0001: 7,
  0b0010: 4,
  0b0011: 4,
  0b0100: 3,
  0b0101: 5,
  0b0110: 3,
  0b0111: 1,
  0b1000: 2,
  0b1001: 3,
  0b1010: 2,
};

/**
 * Left out of the comparison, by opcode bits. Unicorn's VABS of 8 and 16-bit elements and its VABD and VABA of signed
 * words differ from the manual, and it runs VQDMULL and VQDMLAL with U set, which are UNDEFINED. The translator has no
 * polynomial multiply, unsigned estimates or half-precision conversion.
 */
const Same = { Difference: 7, Polynomial: 9, FloatMultiply: 0b1101 } as const;
const sameLength = (f: Fields): boolean =>
  !(at(f, "a") === Same.Difference && !at(f, "u") && at(f, "z") === 2) &&
  !(at(f, "a") === Same.Polynomial && at(f, "u") && at(f, "b")) &&
  !(at(f, "a") === Same.FloatMultiply && at(f, "u") && at(f, "b") && at(f, "z") > 1);
const Long = { Polynomial: 0b1110, Saturating: new Set([0b1001, 0b1011, 0b1101]) } as const;
const longer = (f: Fields): boolean =>
  at(f, "z") < FULL_SIZE &&
  at(f, "a") !== Long.Polynomial &&
  !(at(f, "u") && Long.Saturating.has(at(f, "a")));
const Unary = { Absolute: 6, Exchange: new Set([1, 2, 3]), Estimates: new Set([8, 9]) } as const;
const HalfPrecision = new Set([0b1100, 0b1110]);
/** Exchanging a register with itself leaves it UNKNOWN. */
const twoRegisters = (f: Fields): boolean => {
  const a = at(f, "a"),
    b = at(f, "b");
  if (b === 1) return a !== Unary.Absolute || at(f, "z") === 2;
  if (b === 2) {
    const same = at(f, "d") === at(f, "m") && at(f, "D") === at(f, "M");
    return !(Unary.Exchange.has(a) && same) && !HalfPrecision.has(a);
  }
  return b < FULL_SIZE || !Unary.Estimates.has(a);
};

/** Unicorn's build aborts on 16-bit element copies, so those are left to `half-elements.test.ts`. */
const HalfElement = { Mask: 3, Scalar: 2 } as const;

const neonForms: readonly Form[] = [
  neon("neon three same", "1111 001u 0Dzz nnnn dddd aaaa NQMb mmmm", {
    lanes: lanesOf((f) => at(f, "a") >= FloatOps.First),
    valid: sameLength,
    label: label("uabzQ"),
  }),
  neon("neon three different", "1111 001u 1Dzz nnnn dddd aaaa N0M0 mmmm", {
    valid: longer,
    label: label("uaz"),
  }),
  neon("neon scalar", "1111 001u 1Dzz nnnn dddd aaaa N1M0 mmmm", {
    valid: (f) => at(f, "z") < FULL_SIZE,
    lanes: lanesOf((f) => (at(f, "a") & 1) === 1),
    label: label("uaz"),
  }),
  neon("neon shift", "1111 001u 1Dii iiii dddd aaaa LQM1 mmmm", {
    lanes: lanesOf((f) => at(f, "a") >= FloatOps.First),
    valid: (f) => at(f, "L") === 1 || at(f, "i") >> MISC_SHIFT > 0,
    label: label("uaL"),
  }),
  neon("neon immediate", "1111 001u 1D00 0iii dddd aaaa 0Qo1 iiii", { label: label("ao") }),
  neon("neon two registers", "1111 0011 1D11 zzbb dddd 0aaa aQM0 mmmm", {
    lanes: lanesOf((f) => at(f, "b") === FULL_SIZE || (at(f, "b") === 1 && at(f, "a") >= 1)),
    valid: twoRegisters,
    label: label("bazQ"),
  }),
  neon("vext", "1111 0010 1D11 nnnn dddd iiii NQM0 mmmm"),
  neon("vtbl", "1111 0011 1D11 nnnn dddd 10ll NxM0 mmmm", {
    valid: (f) => at(f, "N") * EXTRA + at(f, "n") + at(f, "l") < REGISTERS,
  }),
  // The scalar's register `s` may be odd even when the destination is a quadword.
  neon("vdup scalar", "1111 0011 1D11 iiii dddd 1100 0QM0 ssss", {
    valid: (f) => (at(f, "i") & HalfElement.Mask) !== HalfElement.Scalar,
  }),
  neon("neon multiple structures", "1111 0100 0Dl0 nnnn dddd tttt zzaa mmmm", {
    registers: "nm",
    pc: "m",
    valid: (f) =>
      at(f, "z") !== 1 &&
      first(f) + (Multiple[at(f, "t")] ?? REGISTERS) <= REGISTERS &&
      at(f, "n") !== at(f, "m"),
    access: (f, small) => element(f, small),
    label: label("ltz"),
  }),
  neon("neon one structure", "1111 0100 1Dl0 nnnn dddd zzkk xxxx mmmm", {
    registers: "nm",
    pc: "m",
    valid: (f) =>
      at(f, "z") !== 1 && first(f) + 2 * FULL_SIZE < REGISTERS && at(f, "n") !== at(f, "m"),
    access: (f, small) => element(f, small),
    label: label("lzk"),
  }),
];

const SP = 13;
function element(f: Fields, small: number) {
  const m = at(f, "m"),
    access = { base: at(f, "n"), delta: 0, aligned: true };
  return m === PC || m === SP ? access : { ...access, index: { register: m, value: small } };
}

compareWithUnicorn("NEON instructions in ARM code", neonForms);
compareWithUnicorn("NEON instructions in ARM code without WebAssembly SIMD", neonForms, false);
compareWithUnicorn("NEON instructions in Thumb code", neonForms.map(thumbVector));
faultsLikeUnicorn("NEON memory instructions", neonForms);
