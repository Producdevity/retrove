import type { Fields } from "./encoding";
import { at, form, type Access, type Form, type FormOptions } from "./form";
import { compareWithUnicorn } from "./differential";
import { faultsLikeUnicorn } from "./fault-cases";

const SP = 13;
const WORD_BYTES = 4;
const HIGH = 8;
const STORES = 3;
const RegisterForms = "str strh strb ldrsb ldr ldrh ldrb ldrsh".split(" ");
const AluForms = "and eor lsl lsr asr adc sbc ror tst rsb cmp cmn orr mul bic mvn".split(" ");
const thumb = (name: string, pattern: string, options?: FormOptions): Form =>
  form(name, true, pattern, options);
const offset =
  (scale: (f: Fields) => number) =>
  (f: Fields): Access => ({ base: at(f, "n"), delta: at(f, "i") * scale(f) });
const stack = (f: Fields): Access => ({ base: SP, delta: at(f, "i") * WORD_BYTES });
const highRegister = (f: Fields): number => at(f, "D") * HIGH + at(f, "d");
/** A stored base must be the lowest register of the list; its written-back value is unknown otherwise. */
const listValid = (f: Fields): boolean =>
  at(f, "r") > 0 &&
  (at(f, "l") === 1 ||
    ((at(f, "r") >> at(f, "n")) & 1) === 0 ||
    at(f, "r") % 2 ** at(f, "n") === 0);

/** 16-bit Thumb instructions, the whole of Thumb-1. */
const thumbForms: readonly Form[] = [
  thumb("t16 shift immediate", "000t tiii iimm mddd", { valid: (f) => at(f, "t") < STORES }),
  thumb("t16 add register", "0001 10om mmnn nddd"),
  thumb("t16 add immediate", "0001 11oi iinn nddd"),
  thumb("t16 immediate", "001o oddd iiii iiii"),
  thumb("t16 alu", "0100 00oo oomm mddd", { label: (f) => AluForms[at(f, "o")] ?? "" }),
  thumb("t16 add high", "0100 0100 Dmmm mddd", {
    registers: "m",
    pc: "m",
    valid: (f) => highRegister(f) < SP,
  }),
  thumb("t16 cmp high", "0100 0101 Dmmm mddd", {
    registers: "m",
    valid: (f) => highRegister(f) < SP && (highRegister(f) >= HIGH || at(f, "m") >= HIGH),
  }),
  thumb("t16 mov high", "0100 0110 Dmmm mddd", {
    registers: "m",
    pc: "m",
    valid: (f) => highRegister(f) < SP,
  }),
  thumb("t16 load literal", "0100 1ttt iiii iiii"),
  thumb("t16 memory register", "0101 ooom mmnn nttt", {
    valid: (f) => at(f, "m") !== at(f, "n"),
    access: (f, small) => ({
      base: at(f, "n"),
      delta: small,
      index: { register: at(f, "m"), value: small },
    }),
    label: (f) => RegisterForms[at(f, "o")] ?? "",
  }),
  thumb("t16 memory immediate", "011b liii iinn nttt", {
    access: offset((f) => (at(f, "b") ? 1 : WORD_BYTES)),
  }),
  thumb("t16 half immediate", "1000 liii iinn nttt", { access: offset(() => 2) }),
  thumb("t16 stack memory", "1001 lttt iiii iiii", { access: stack }),
  thumb("t16 adr", "1010 0ddd iiii iiii"),
  thumb("t16 add stack", "1010 1ddd iiii iiii"),
  thumb("t16 adjust stack", "1011 0000 oiii iiii"),
  thumb("t16 extend", "1011 0010 oomm mddd"),
  thumb("t16 reverse", "1011 1010 oomm mddd", { valid: (f) => at(f, "o") !== 2 }),
  thumb("t16 push", "1011 010l rrrr rrrr", {
    valid: (f) => at(f, "r") + at(f, "l") > 0,
    access: () => ({ base: SP, delta: 0 }),
  }),
  thumb("t16 pop", "1011 1100 rrrr rrrr", {
    valid: (f) => at(f, "r") > 0,
    access: () => ({ base: SP, delta: 0 }),
  }),
  thumb("t16 multiple", "1100 lnnn rrrr rrrr", {
    valid: listValid,
    access: (f) => ({ base: at(f, "n"), delta: 0 }),
  }),
  thumb("t16 hint", "1011 1111 0hhh 0000", { valid: (f) => at(f, "h") <= 1 }),
  thumb("t16 pop pc", "1011 1101 rrrr rrrr", {
    access: () => ({ base: SP, delta: 0 }),
    branches: true,
    targets: () => [],
  }),
  thumb("t16 branch exchange", "0100 0111 lmmm m000", {
    registers: "m",
    branches: true,
    targets: (f) => [at(f, "m")],
  }),
  thumb("t16 mov pc", "0100 0110 1mmm m111", { registers: "m", branches: true }),
  thumb("t16 add pc", "0100 0100 1mmm m111", { registers: "m", branches: true }),
  thumb("t16 branch", "1110 0iii iiii iiii", { branches: true }),
  thumb("t16 branch conditional", "1101 kkkk iiii iiii", {
    valid: (f) => at(f, "k") <= SP,
    branches: true,
  }),
  thumb("t16 compare branch", "1011 o0i1 iiii innn", { branches: true }),
];

compareWithUnicorn("16-bit Thumb instructions", thumbForms);
faultsLikeUnicorn("16-bit Thumb memory instructions", thumbForms);
