import { write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { Argument } from "./float-words";
import { i64 } from "./float-words";
import type { GuestImport } from "./guest-imports";
import { exactDivide } from "./pure-math";
import type { Finalizer } from "./system/types";

const WIDE_BITS = 64;
const WORD_BITS = 32n;
const WORD_MASK = 0xffff_ffffn;
const ZERO = 0n;
const WIDE_WORDS = 2;
const PAGE_BYTES = 4096;
/** Hidden result pointer, then the operands; 64-bit operands start on even words. */
const Div = { Result: 0, Numerator: 1, Denominator: 2 } as const;
const WideDiv = { Result: 0, Numerator: 2, Denominator: 4 } as const;

function writeWide(cpu: GuestMemory, address: number, value: bigint): void {
  const unsigned = BigInt.asUintN(WIDE_BITS, value);
  write32(cpu, address, Number(unsigned & WORD_MASK));
  write32(cpu, address + WORD_BYTES, Number(unsigned >> WORD_BITS));
}

function wideDivide(cpu: GuestMemory): GuestImport {
  return (a: Argument) => {
    const numerator = i64(a, WideDiv.Numerator),
      denominator = i64(a, WideDiv.Denominator);
    if (!denominator) throw new Error("Guest integer division by zero");
    const out = a(WideDiv.Result);
    writeWide(cpu, out, numerator / denominator);
    writeWide(cpu, out + WORD_BYTES * WIDE_WORDS, numerator % denominator);
    return out;
  };
}

/** Integer helpers of stdlib.h and inttypes.h, and atexit. Structure results go through the hidden pointer. */
export function stdlibImports(
  cpu: GuestMemory,
  finalizers: Finalizer[],
): Record<string, GuestImport> {
  const wordDivide: GuestImport = (a) => {
    const numerator = a(Div.Numerator) | 0,
      denominator = a(Div.Denominator) | 0,
      quotient = exactDivide(numerator, denominator);
    write32(cpu, a(Div.Result), quotient);
    write32(cpu, a(Div.Result) + WORD_BYTES, numerator - quotient * denominator);
    return a(Div.Result);
  };
  const abs: GuestImport = (a) => Math.abs(a(0) | 0);
  const wideAbs: GuestImport = (a) => {
    const value = i64(a, 0);
    return BigInt.asUintN(WIDE_BITS, value < ZERO ? -value : value);
  };
  return {
    _abs: abs,
    _labs: abs,
    _llabs: wideAbs,
    _imaxabs: wideAbs,
    _div: wordDivide,
    _ldiv: wordDivide,
    _lldiv: wideDivide(cpu),
    _imaxdiv: wideDivide(cpu),
    _getpagesize: () => PAGE_BYTES,
    _atexit: (a) => {
      finalizers.push({ pc: a(0), arg: 0, image: 0 });
      return 0;
    },
  };
}
