import type { Fields } from "./encoding";
import { at, form, type Access, type Form, type FormOptions, thumbVector } from "./form";
import { compareWithUnicorn } from "./differential";
import { faultsLikeUnicorn } from "./fault-cases";

const PC = 15;
const WORD_BYTES = 4;
const REGISTERS = 32;
const HALF_BITS = 16;
const MAX_DOUBLES = 16;
const UNDEFINED_SCALAR = 2;
const vfp = (name: string, pattern: string, options: FormOptions = {}): Form =>
  form(name, false, pattern, { lanes: width, ...options });
const width = (f: Fields): "single" | "double" => (at(f, "z") ? "double" : "single");
const both = (f: Fields): string => (at(f, "z") ? "f64" : "f32");
const fixedFraction = (f: Fields): number =>
  (at(f, "x") ? REGISTERS : HALF_BITS) - ((at(f, "i") << 1) | at(f, "I"));
/** The register list of VLDM and VSTM, and of FLDMX and FSTMX, whose odd count leaves a word unused. */
function listValid(f: Fields): boolean {
  const double = at(f, "z") === 1,
    imm = at(f, "i"),
    count = double ? imm >> 1 : imm;
  const first = double ? at(f, "D") * MAX_DOUBLES + at(f, "d") : at(f, "d") * 2 + at(f, "D");
  if (!count || first + count > REGISTERS || (double && count > MAX_DOUBLES)) return false;
  return at(f, "p") ? !at(f, "u") && at(f, "w") === 1 : at(f, "u") === 1;
}
const listAccess = (f: Fields): Access => ({ base: at(f, "n"), delta: 0 });

const data: readonly Form[] = [
  vfp("vfp arithmetic", "cccc 1110 0Doo nnnn dddd 101z NpM0 mmmm", {
    label: (f) => at(f, "o") + "" + at(f, "p") + both(f),
  }),
  vfp("vdiv", "cccc 1110 1D00 nnnn dddd 101z N0M0 mmmm", { label: both }),
  vfp("vfma", "cccc 1110 1D10 nnnn dddd 101z NpM0 mmmm", { label: both }),
  vfp("vfnma", "cccc 1110 1D01 nnnn dddd 101z NpM0 mmmm", { label: both }),
  vfp("vmov immediate", "cccc 1110 1D11 iiii dddd 101z 0000 iiii"),
  vfp("vmov vabs vneg vsqrt", "cccc 1110 1D11 000o dddd 101z p1M0 mmmm", {
    label: (f) => at(f, "o") + "" + at(f, "p") + both(f),
  }),
  vfp("vcmp", "cccc 1110 1D11 0100 dddd 101z e1M0 mmmm", { label: both }),
  vfp("vcmp zero", "cccc 1110 1D11 0101 dddd 101z e100 0000", { label: both }),
  vfp("vcvt precision", "cccc 1110 1D11 0111 dddd 101z 11M0 mmmm", { label: both }),
  vfp("vcvt from integer", "cccc 1110 1D11 1000 dddd 101z s1M0 mmmm", {
    lanes: "integer",
    label: both,
  }),
  vfp("vcvt to integer", "cccc 1110 1D11 110s dddd 101z t1M0 mmmm", {
    label: (f) => both(f) + (at(f, "t") ? "" : " rounded"),
  }),
  vfp("vcvt to fixed", "cccc 1110 1D11 111u dddd 101z x1I0 iiii", {
    valid: (f) => fixedFraction(f) >= 0,
    label: both,
  }),
  vfp("vcvt from fixed", "cccc 1110 1D11 101u dddd 101z x1I0 iiii", {
    lanes: "integer",
    valid: (f) => fixedFraction(f) >= 0,
    label: both,
  }),
];

const moves: readonly Form[] = [
  vfp("vmov core", "cccc 1110 000l nnnn tttt 1010 N001 0000", { registers: "t" }),
  vfp("vmrs", "cccc 1110 1111 0001 tttt 1010 0001 0000", { registers: "t", pc: "t" }),
  vfp("vmov pair", "cccc 1100 010l uuuu tttt 1011 00M1 mmmm", {
    registers: "ut",
    valid: (f) => !(at(f, "l") && at(f, "u") === at(f, "t")),
  }),
  vfp("vmov single pair", "cccc 1100 010l uuuu tttt 1010 00M1 mmmm", {
    registers: "ut",
    valid: (f) =>
      !(at(f, "l") && at(f, "u") === at(f, "t")) && at(f, "m") * 2 + at(f, "M") < REGISTERS - 1,
  }),
  vfp("vmov to scalar", "cccc 1110 0xx0 dddd tttt 1011 Dyy1 0000", {
    registers: "t",
    lanes: "integer",
    valid: (f) => at(f, "x") > 1 || at(f, "y") !== UNDEFINED_SCALAR,
  }),
  vfp("vmov from scalar", "cccc 1110 uxx1 nnnn tttt 1011 Nyy1 0000", {
    registers: "t",
    lanes: "integer",
    valid: (f) => at(f, "x") > 1 || (at(f, "y") & 1) === 1 || (!at(f, "y") && !at(f, "u")),
  }),
  vfp("vdup core", "cccc 1110 1BQ0 dddd tttt 1011 D0E1 0000", {
    registers: "t",
    valid: (f) => !(at(f, "Q") && at(f, "d") & 1) && !(at(f, "B") && at(f, "E")),
  }),
];

const memory: readonly Form[] = [
  vfp("vldr vstr", "cccc 1101 uD0l NNNN dddd 101z iiii iiii", {
    registers: "N",
    pc: "N",
    valid: (f) => at(f, "N") !== PC || at(f, "l") === 1,
    access: (f) =>
      at(f, "N") === PC
        ? undefined
        : { base: at(f, "N"), delta: (at(f, "u") ? WORD_BYTES : -WORD_BYTES) * at(f, "i") },
  }),
  vfp("vldm vstm", "cccc 110p uDwl nnnn dddd 101z iiii iiii", {
    registers: "n",
    valid: listValid,
    access: listAccess,
  }),
];

const vfpForms: readonly Form[] = [...data, ...moves, ...memory];

compareWithUnicorn("VFP instructions in ARM code", vfpForms);
compareWithUnicorn("VFP instructions in Thumb code", vfpForms.map(thumbVector));
faultsLikeUnicorn("VFP memory instructions", vfpForms);
