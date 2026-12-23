import type { Fields } from "./encoding";
import { at, form, type Access, type Form, type FormOptions } from "./form";
import { compareWithUnicorn } from "./differential";
import { faultsLikeUnicorn } from "./fault-cases";

const SP = 13;
const PC = 15;
const HALF_WIDTHS = 16;
const WORD_BITS = 32;
const WORD_BYTES = 4;
const HEX = 16;
const NO_CONDITION = 14;
const THREE = 3;
const DataOps = new Set([0, 1, 2, 3, 4, 8, 10, 11, 13, 14]);
const Compares = new Set([0, 4, 8, 13]);
const Moves = new Set([2, 3]);
const Parallel = { Operations: new Set([0, 1, 2, 4, 5, 6]), Variants: 6 } as const;
const wide = (name: string, pattern: string, options?: FormOptions): Form =>
  form(name, true, pattern, options);

/** Rd = PC is a compare with S set; Rn = PC is a move for ORR and ORN and otherwise UNPREDICTABLE. */
function dataValid(f: Fields): boolean {
  const op = at(f, "o");
  if (!DataOps.has(op)) return false;
  if (at(f, "d") === PC && !(Compares.has(op) && at(f, "S"))) return false;
  return at(f, "n") !== PC || Moves.has(op);
}
const op = (f: Fields): string => at(f, "o").toString(HEX);
const dataOptions: FormOptions = { pc: "nd", valid: dataValid, label: op };
/** A repeated zero byte is UNPREDICTABLE. */
const expandable = (f: Fields): boolean => !(at(f, "R") && at(f, "R") < WORD_BYTES && !at(f, "i"));
const positive = (f: Fields): Access | undefined =>
  at(f, "n") === PC ? undefined : { base: at(f, "n"), delta: at(f, "i") };
const pairValid = (f: Fields): boolean =>
  (at(f, "p") || at(f, "w")) > 0 &&
  !(at(f, "l") && at(f, "t") === at(f, "u")) &&
  !(at(f, "w") && (at(f, "n") === at(f, "t") || at(f, "n") === at(f, "u")));
const listed = (f: Fields, register: number): boolean => ((at(f, "r") >>> register) & 1) === 1;
const listValid = (f: Fields): boolean =>
  at(f, "m") > 0 &&
  at(f, "m") < THREE &&
  !listed(f, SP) &&
  !listed(f, PC) &&
  at(f, "r").toString(2).replaceAll("0", "").length > 1 &&
  !(at(f, "w") && listed(f, at(f, "n")));

const data: readonly Form[] = [
  wide("t32 data immediate", "11110 e 0 oooo S nnnn 0 RRR dddd iiii iiii", {
    ...dataOptions,
    registers: "nd",
    valid: (f) => dataValid(f) && (at(f, "e") === 1 || at(f, "R") >= WORD_BYTES || expandable(f)),
  }),
  wide("t32 data shifted", "11101 01 oooo S nnnn 0 iii dddd ii tt mmmm", {
    ...dataOptions,
    registers: "ndm",
  }),
  wide("t32 pack", "11101 01 0110 0 nnnn 0 iii dddd ii t0 mmmm", { registers: "ndm" }),
  wide("t32 add wide", "11110 i 10000 0 nnnn 0 iii dddd iiii iiii", { registers: "nd", pc: "n" }),
  wide("t32 sub wide", "11110 i 10101 0 nnnn 0 iii dddd iiii iiii", { registers: "nd", pc: "n" }),
  wide("t32 movw", "11110 i 100100 iiii 0 iii dddd iiii iiii", { registers: "d" }),
  wide("t32 movt", "11110 i 101100 iiii 0 iii dddd iiii iiii", { registers: "d" }),
  wide("t32 bitfield extract", "11110 0 11u100 nnnn 0 lll dddd ll 0 wwwww", {
    registers: "nd",
    valid: (f) => at(f, "l") + at(f, "w") < WORD_BITS,
  }),
  wide("t32 bitfield insert", "11110 0 110110 nnnn 0 lll dddd ll 0 wwwww", {
    registers: "nd",
    pc: "n",
    valid: (f) => at(f, "w") >= at(f, "l"),
  }),
  wide("t32 saturate", "11110 0 11u0t0 nnnn 0 lll dddd ll 0 wwwww", {
    registers: "nd",
    // An arithmetic shift by zero is SSAT16 or USAT16, whose width has one bit less.
    valid: (f) => !(at(f, "t") && !at(f, "l")) || at(f, "w") < HALF_WIDTHS,
  }),
  wide("t32 shift register", "11111010 0 tt S nnnn 1111 dddd 0000 mmmm", { registers: "ndm" }),
  wide("t32 extend", "11111010 0 ooo nnnn 1111 dddd 10 rr mmmm", {
    registers: "ndm",
    pc: "n",
    valid: (f) => at(f, "o") < Parallel.Variants,
    label: (f) => at(f, "o") + (at(f, "n") === PC ? "" : " add"),
  }),
  wide("t32 parallel", "11111010 1 ooo nnnn 1111 dddd 0 ppp mmmm", {
    registers: "ndm",
    valid: (f) =>
      Parallel.Operations.has(at(f, "o")) &&
      at(f, "p") <= Parallel.Variants &&
      at(f, "p") !== Parallel.Variants / 2,
    label: (f) => at(f, "o") + "-" + at(f, "p"),
  }),
  wide("t32 saturating add", "11111010 1000 nnnn 1111 dddd 10 oo mmmm", { registers: "ndm" }),
  wide("t32 sel", "11111010 1010 nnnn 1111 dddd 1000 mmmm", { registers: "ndm" }),
  wide("t32 reverse", "11111010 1001 nnnn 1111 dddd 10 oo mmmm", {
    registers: "dm",
    repeats: { n: "m" },
  }),
  wide("t32 clz", "11111010 1011 nnnn 1111 dddd 1000 mmmm", {
    registers: "dm",
    repeats: { n: "m" },
  }),
];

const multiply: readonly Form[] = [
  wide("t32 multiply", "11111011 0 ooo nnnn aaaa dddd 00 pq mmmm", {
    registers: "nadm",
    pc: "a",
    valid: multiplyValid,
    label: (f) => "" + at(f, "o") + at(f, "p"),
  }),
  wide("t32 long multiply", "11111011 1 ooo nnnn llll hhhh pppp mmmm", {
    registers: "nlhm",
    valid: (f) => at(f, "l") !== at(f, "h") && longValid(f),
    label: (f) => at(f, "o") + "-" + at(f, "p"),
  }),
  wide("t32 divide", "11111011 10 u 1 nnnn 1111 dddd 1111 mmmm", { registers: "ndm" }),
];
const MultiplyOp = { Plain: 0, Half: 1, Subtract: 6, Absolute: 7 } as const;
function multiplyValid(f: Fields): boolean {
  const o = at(f, "o");
  if (o === MultiplyOp.Half) return true;
  if (o === MultiplyOp.Plain) return !at(f, "p") && !(at(f, "q") && at(f, "a") === PC);
  if (o === MultiplyOp.Absolute) return !at(f, "p") && !at(f, "q");
  return !at(f, "p") && !(o === MultiplyOp.Subtract && at(f, "a") === PC);
}
const LongForms: Readonly<Record<number, ReadonlySet<number>>> = {
  0: new Set([0]),
  2: new Set([0]),
  4: new Set([0, 8, 9, 10, 11, 12, 13]),
  5: new Set([12, 13]),
  6: new Set([0, 6]),
};
const longValid = (f: Fields): boolean => LongForms[at(f, "o")]?.has(at(f, "p")) ?? false;

/** Loads to the PC and stores of it are separate forms or UNDEFINED. */
const single = (f: Fields): boolean =>
  at(f, "z") < THREE && (!at(f, "s") || (at(f, "l") === 1 && at(f, "z") < 2));
const memory: readonly Form[] = [
  wide("t32 memory immediate", "1111100 s 1 zz l nnnn tttt iiii iiii iiii", {
    registers: "nt",
    pc: "n",
    valid: (f) => single(f) && !(at(f, "n") === PC && !at(f, "l")),
    access: positive,
  }),
  wide("t32 memory indexed", "1111100 s 0 zz l nnnn tttt 1 p u w iiii iiii", {
    registers: "nt",
    valid: (f) =>
      single(f) &&
      (at(f, "p") || at(f, "w")) > 0 &&
      !(at(f, "p") && at(f, "u") && !at(f, "w")) &&
      !(at(f, "w") && at(f, "n") === at(f, "t")),
    access: (f) => ({
      base: at(f, "n"),
      delta: at(f, "p") ? (at(f, "u") ? at(f, "i") : -at(f, "i")) : 0,
    }),
  }),
  wide("t32 memory register", "1111100 s 0 zz l nnnn tttt 000000 ii mmmm", {
    registers: "ntm",
    valid: (f) => single(f) && at(f, "n") !== at(f, "m"),
    access: (f, small) => ({
      base: at(f, "n"),
      delta: small << at(f, "i"),
      index: { register: at(f, "m"), value: small },
    }),
  }),
  wide("t32 memory pair", "1110100 p U 1 w l nnnn tttt uuuu iiii iiii", {
    registers: "ntu",
    valid: pairValid,
    access: (f) => ({
      base: at(f, "n"),
      delta: at(f, "p") ? (at(f, "U") ? WORD_BYTES : -WORD_BYTES) * at(f, "i") : 0,
    }),
  }),
  wide("t32 memory pair literal", "1110100 1 U 1 0 1 1111 tttt uuuu iiii iiii", {
    registers: "tu",
    valid: (f) => at(f, "t") !== at(f, "u"),
  }),
  wide("t32 multiple", "1110100 mm 0 w l nnnn rrrr rrrr rrrr rrrr", {
    registers: "n",
    valid: listValid,
    access: (f) => ({ base: at(f, "n"), delta: 0 }),
  }),
  wide("t32 load exclusive", "11101000 0101 nnnn tttt 1111 iiii iiii", {
    registers: "nt",
    access: (f) => ({ base: at(f, "n"), delta: at(f, "i") * WORD_BYTES, aligned: true }),
  }),
  wide("t32 preload", "1111100 s 1 0 w 1 nnnn 1111 iiii iiii iiii", {
    registers: "n",
    valid: (f) => !(at(f, "s") && at(f, "w")),
  }),
];

const control: readonly Form[] = [
  wide("t32 branch", "11110 s iiiiiiiiii 10 j 1 k iiiiiiiiiii", { branches: true }),
  wide("t32 branch conditional", "11110 s kkkk iiiiii 10 j 0 J iiiiiiiiiii", {
    valid: (f) => at(f, "k") < NO_CONDITION,
    branches: true,
  }),
  wide("t32 bl", "11110 s iiiiiiiiii 11 j x k iiiiiiiiii 0", { branches: true }),
  wide("t32 load pc", "11111000 1101 nnnn 1111 iiii iiii iiii", {
    registers: "n",
    access: positive,
    branches: true,
    targets: () => [],
  }),
  wide("t32 pop pc", "11101000 1011 1101 10 0 rrrr rrrr rrrrr", {
    valid: (f) => at(f, "r") > 0,
    access: () => ({ base: SP, delta: 0 }),
    branches: true,
    targets: () => [],
  }),
  wide("t32 mrs", "11110011 1110 1111 1000 dddd 0000 0000", { registers: "d" }),
  wide("t32 msr", "11110011 1000 nnnn 1000 ff 00 0000 0000", {
    registers: "n",
    valid: (f) => at(f, "f") > 0,
  }),
  wide("t32 barrier", "11110011 1011 1111 1000 1111 01 oo 1111", {
    valid: (f) => at(f, "o") < THREE,
  }),
];

/** 32-bit Thumb-2 instructions outside the VFP and Advanced SIMD space. */
const thumb2Forms: readonly Form[] = [...data, ...multiply, ...memory, ...control];

compareWithUnicorn("32-bit Thumb instructions", thumb2Forms);
faultsLikeUnicorn("32-bit Thumb memory instructions", thumb2Forms);
