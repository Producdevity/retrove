import { hex } from "./encoding";
import type { Random } from "./random";

export const CoreRegisters = 15;
export const LaneCount = 64;
export const DataBytes = 1024;
/** Guest address of the memory every case reads and writes; its middle is where addresses point. */
export const DataStart = 0x20_0000;
export const DataMiddle = 0x20_0200;
/** N, Z, C, V, Q and GE[3:0]. */
export const CpsrFlags = 0xf80f_0000;
/**
 * N, Z, C and V. The cumulative saturation bit QC is compared nowhere: translated code never sets it, because finding
 * out whether an element saturated would slow down every saturating instruction. `saturation.test.ts` records this.
 */
export const FpFlags = 0xf000_0000;
export const FpSaturationShift = 27;
const GE_AND_FLAGS_SHIFT = 16;
const WORD_BYTES = 4;
const QUARTER = 4;
const SMALL = 64;

/** What an instruction can read or change; both CPUs start from the same one. */
export interface CpuState {
  readonly core: Uint32Array<ArrayBuffer>;
  readonly lanes: Uint32Array<ArrayBuffer>;
  readonly data: Uint8Array<ArrayBuffer>;
  cpsr: number;
  fpscr: number;
}
export interface Outcome extends CpuState {
  /** Continuation address with the Thumb bit; -1 when the CPU refused the instruction. */
  readonly pc: number;
  /** FPSCR.QC; a known difference that `differences` does not report. */
  readonly saturated: boolean;
  /** The address of an access that translated code with fault checks stopped at. */
  readonly fault?: number | undefined;
}

const HEX = 16;
/** Reads a list of hexadecimal words. */
const words = (text: string): readonly number[] =>
  text.split(" ").map((word) => Number.parseInt(word, HEX));
const Integers = words(
  "0 1 2 7f 80 ff 7fff 8000 ffff 10000 7fffffff 80000000 80000001 fffffffe ffffffff 7fff8000 " +
    "80007fff 7f80807f ffff00 20 21",
);
const Singles = words(
  "0 80000000 3f800000 bf800000 7f800000 ff800000 7fc00000 7f800001 ffc12345 1 807fffff " +
    "800000 80800000 800001 7f7fffff ff7fffff 4b000000 4b000001 3f000000 3fc00000 40200000 " +
    "bf000000 4f000000 cf000000 4f800000 4effffff 34000000 33800000",
);
const DoubleHighs = words(
  "0 80000000 3ff00000 bff00000 7ff00000 fff00000 7ff80000 7ff00001 fffff 100000 80100000 " +
    "7fefffff 3fe00000 3ff80000 41dfffff 41e00000 c1e00000 41efffff 38000000 38100000 380fffff " +
    "47efffff 36900000 36a00000",
);
const SingleRange = { Base: 0x3b00_0000, Span: 0x0900_0000, Sign: 0x8000_0000 } as const;
const DoubleRange = { Base: 0x3f00_0000, Span: 0x0240_0000 } as const;

export function integer(random: Random): number {
  if (random.coin()) return random.word();
  return random.chance(QUARTER) ? random.below(SMALL) : random.pick(Integers);
}
function single(random: Random): number {
  if (random.chance(QUARTER)) return random.pick(Singles);
  if (random.chance(QUARTER)) return random.word();
  const sign = random.coin() ? SingleRange.Sign : 0;
  return (SingleRange.Base + random.below(SingleRange.Span) + sign) >>> 0;
}
function doubleHigh(random: Random): number {
  if (random.chance(QUARTER)) return random.pick(DoubleHighs);
  if (random.chance(QUARTER)) return random.word();
  const sign = random.coin() ? SingleRange.Sign : 0;
  return (DoubleRange.Base + random.below(DoubleRange.Span) + sign) >>> 0;
}

/** `double` fills the vector registers with interesting doubles, otherwise with singles or integers. */
export function randomState(random: Random, lanes: "integer" | "single" | "double"): CpuState {
  const state: CpuState = {
    core: Uint32Array.from({ length: CoreRegisters }, () => integer(random)),
    lanes: new Uint32Array(LaneCount),
    data: new Uint8Array(DataBytes),
    cpsr: (random.word() & CpsrFlags) >>> 0,
    fpscr: (random.word() & FpFlags) >>> 0,
  };
  const memory = new Uint32Array(state.data.buffer);
  const value = lanes === "integer" ? integer : single;
  for (let index = 0; index < LaneCount; index++)
    state.lanes[index] =
      lanes !== "double" ? value(random) : index & 1 ? doubleHigh(random) : integer(random);
  for (let index = 0; index < DataBytes / WORD_BYTES; index++)
    memory[index] = lanes === "integer" ? random.word() : value(random);
  return state;
}

function flagText(cpsr: number): string {
  return "nzcvq/ge " + hex(cpsr >>> GE_AND_FLAGS_SHIFT);
}

/** Differences of `actual` from `expected`, one line each. */
export function differences(expected: Outcome, actual: Outcome, data: number): string[] {
  const lines: string[] = [];
  const word = (name: string, a: number, b: number) => {
    if (a !== b) lines.push(`${name} expected ${hex(a)} got ${hex(b)}`);
  };
  word("pc", expected.pc, actual.pc);
  expected.core.forEach((value, n) => word("r" + n, value, actual.core[n] ?? 0));
  expected.lanes.forEach((value, n) => word("s" + n, value, actual.lanes[n] ?? 0));
  if (expected.cpsr !== actual.cpsr)
    lines.push(`${flagText(expected.cpsr)} got ${flagText(actual.cpsr)}`);
  word("fpscr", expected.fpscr, actual.fpscr);
  expected.data.forEach((value, at) => word("byte " + hex(data + at), value, actual.data[at] ?? 0));
  return lines;
}
