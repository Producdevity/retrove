import type { Fields } from "./encoding";
import { at, form, type Form, type FormOptions } from "./form";
import { compareWithUnicorn } from "./differential";

const PC = 15;
const WORD_BITS = 32;
const COMPARE = 8;
const COMPARE_END = 11;
const MOV = 13;
const MVN = 15;
const OPCODES = "and eor sub rsb add adc sbc rsc tst teq cmp cmn orr mov bic mvn".split(" ");
const Parallel = { Reserved: new Set([0, 4]), Forms: new Set([0, 1, 2, 3, 4, 7]) } as const;
const ExtendReserved = new Set([1, 5]);

const arm = (name: string, pattern: string, options?: FormOptions): Form =>
  form(name, false, pattern, options);
const isCompare = (f: Fields): boolean => at(f, "o") >= COMPARE && at(f, "o") <= COMPARE_END;
const isMove = (f: Fields): boolean => at(f, "o") === MOV || at(f, "o") === MVN;
/** Compares have no Rd and moves no Rn; compares without the S bit encode other instructions. */
const dataOptions: FormOptions = {
  pc: "nm",
  valid: (f) => !(isCompare(f) && (!at(f, "S") || at(f, "d"))) && !(isMove(f) && at(f, "n")),
  label: (f) => OPCODES[at(f, "o")] ?? "",
};

const data: readonly Form[] = [
  arm("data immediate", "cccc 001o oooS nnnn dddd rrrr iiii iiii", {
    ...dataOptions,
    registers: "nd",
  }),
  arm("data shifted", "cccc 000o oooS nnnn dddd iiii itt0 mmmm", {
    ...dataOptions,
    registers: "ndm",
  }),
  arm("data register-shifted", "cccc 000o oooS nnnn dddd ssss 0tt1 mmmm", {
    ...dataOptions,
    registers: "ndsm",
    pc: "",
  }),
  arm("movw", "cccc 0011 0000 iiii dddd iiii iiii iiii", { registers: "d" }),
  arm("movt", "cccc 0011 0100 iiii dddd iiii iiii iiii", { registers: "d" }),
  arm("clz", "cccc 0001 0110 1111 dddd 1111 0001 mmmm", { registers: "dm" }),
  arm("rev", "cccc 0110 1o11 1111 dddd 1111 p011 mmmm", {
    registers: "dm",
    label: (f) => "" + at(f, "o") + at(f, "p"),
  }),
  arm("extend", "cccc 0110 1ooo nnnn dddd rr00 0111 mmmm", {
    registers: "ndm",
    pc: "n",
    valid: (f) => !ExtendReserved.has(at(f, "o")),
    label: (f) => at(f, "o") + (at(f, "n") === PC ? "" : " add"),
  }),
  arm("bitfield extract", "cccc 0111 1u1w wwww dddd llll l101 nnnn", {
    registers: "dn",
    valid: (f) => at(f, "l") + at(f, "w") < WORD_BITS,
  }),
  arm("bitfield insert", "cccc 0111 110w wwww dddd llll l001 nnnn", {
    registers: "dn",
    pc: "n",
    valid: (f) => at(f, "w") >= at(f, "l"),
  }),
  arm("pack", "cccc 0110 1000 nnnn dddd iiii iT01 mmmm", { registers: "ndm" }),
  arm("sel", "cccc 0110 1000 nnnn dddd 1111 1011 mmmm", { registers: "ndm" }),
  arm("parallel", "cccc 0110 0ppp nnnn dddd 1111 ooo1 mmmm", {
    registers: "ndm",
    valid: (f) => !Parallel.Reserved.has(at(f, "p")) && Parallel.Forms.has(at(f, "o")),
    label: (f) => at(f, "p") + "-" + at(f, "o"),
  }),
  arm("saturating add", "cccc 0001 0oo0 nnnn dddd 0000 0101 mmmm", { registers: "ndm" }),
  arm("saturate", "cccc 0110 1u1i iiii dddd aaaa at01 nnnn", { registers: "dn" }),
  arm("saturate16", "cccc 0110 1u10 iiii dddd 1111 0011 nnnn", { registers: "dn" }),
  arm("mrs", "cccc 0001 0000 1111 dddd 0000 0000 0000", { registers: "d" }),
  arm("msr", "cccc 0001 0010 ff00 1111 0000 0000 nnnn", { registers: "n" }),
  arm("msr immediate", "cccc 0011 0010 ff00 1111 rrrr iiii iiii", { valid: (f) => at(f, "f") > 0 }),
  arm("hint", "cccc 0011 0010 0000 1111 0000 0000 0000"),
];

const multiply: readonly Form[] = [
  arm("mul", "cccc 0000 000S dddd 0000 ssss 1001 mmmm", { registers: "dsm" }),
  arm("mla", "cccc 0000 001S dddd aaaa ssss 1001 mmmm", { registers: "dasm" }),
  arm("mls", "cccc 0000 0110 dddd aaaa ssss 1001 mmmm", { registers: "dasm" }),
  arm("umaal", "cccc 0000 0100 hhhh llll ssss 1001 mmmm", {
    registers: "hlsm",
    valid: (f) => at(f, "h") !== at(f, "l"),
  }),
  arm("long multiply", "cccc 0000 1uaS hhhh llll ssss 1001 mmmm", {
    registers: "hlsm",
    valid: (f) => at(f, "h") !== at(f, "l"),
    label: (f) => "" + at(f, "u") + at(f, "a") + (at(f, "S") ? " flags" : ""),
  }),
  arm("smlaxy", "cccc 0001 0000 dddd aaaa ssss 1yx0 mmmm", { registers: "dasm" }),
  arm("smlawy", "cccc 0001 0010 dddd aaaa ssss 1y00 mmmm", { registers: "dasm" }),
  arm("smulwy", "cccc 0001 0010 dddd 0000 ssss 1y10 mmmm", { registers: "dsm" }),
  arm("smulxy", "cccc 0001 0110 dddd 0000 ssss 1yx0 mmmm", { registers: "dsm" }),
  arm("smlalxy", "cccc 0001 0100 hhhh llll ssss 1yx0 mmmm", {
    registers: "hlsm",
    valid: (f) => at(f, "h") !== at(f, "l"),
  }),
  arm("dual multiply", "cccc 0111 0000 dddd aaaa ssss 0ox1 mmmm", { registers: "dasm", pc: "a" }),
  arm("dual long multiply", "cccc 0111 0100 hhhh llll ssss 0ox1 mmmm", {
    registers: "hlsm",
    valid: (f) => at(f, "h") !== at(f, "l"),
  }),
  arm("smmla", "cccc 0111 0101 dddd aaaa ssss 00r1 mmmm", { registers: "dasm", pc: "a" }),
  arm("smmls", "cccc 0111 0101 dddd aaaa ssss 11r1 mmmm", { registers: "dasm" }),
  arm("usada8", "cccc 0111 1000 dddd aaaa ssss 0001 mmmm", { registers: "dasm", pc: "a" }),
  arm("divide", "cccc 0111 00u1 dddd 1111 ssss 0001 mmmm", { registers: "dsm" }),
];

const control: readonly Form[] = [
  arm("b", "cccc 101l iiii iiii iiii iiii iiii iiii", { branches: true }),
  arm("blx immediate", "1111 101h iiii iiii iiii iiii iiii iiii", { branches: true }),
  arm("bx", "cccc 0001 0010 1111 1111 1111 00l1 mmmm", {
    registers: "m",
    branches: true,
    targets: (f) => [at(f, "m")],
  }),
  arm("mov pc", "cccc 0001 1010 0000 1111 0000 0000 mmmm", {
    registers: "m",
    branches: true,
    targets: (f) => [at(f, "m")],
  }),
];

const armForms: readonly Form[] = [...data, ...multiply, ...control];

compareWithUnicorn("ARM data processing, multiplies and branches", armForms);
