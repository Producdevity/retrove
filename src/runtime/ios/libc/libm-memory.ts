import { write32, type GuestMemory } from "../../memory/guest-memory";
import { doubleWide, f32, f64, floatWord, type Argument } from "./float-words";
import { remquo } from "./libm-exact";
import { lgamma } from "./libm-special";

type MemoryMath = (a: Argument) => number | bigint;

/** Argument words: a float is one word, a double two, and the stack starts at word 4. */
const Word = { Second: 1, Third: 2, Fifth: 4 } as const;

/** libm functions that report through guest memory: remquo's quotient bits and lgamma's sign. */
export function libmMemoryImports(
  cpu: GuestMemory,
  heap: { zero(size: number): number },
): { readonly funcs: Record<string, MemoryMath>; readonly data: Map<string, number> } {
  const signgam = heap.zero(Uint32Array.BYTES_PER_ELEMENT);
  const funcs: Record<string, MemoryMath> = {};
  const remquoDouble: MemoryMath = (a) => {
    const { value, quotient: bits } = remquo(f64(a, 0), f64(a, Word.Third));
    write32(cpu, a(Word.Fifth), bits);
    return doubleWide(value);
  };
  funcs["_remquo"] = remquoDouble;
  funcs["_remquol"] = remquoDouble;
  funcs["_remquof"] = (a) => {
    const { value, quotient: bits } = remquo(f32(a, 0), f32(a, Word.Second));
    write32(cpu, a(Word.Third), bits);
    return floatWord(value);
  };
  const gamma =
    (read: (a: Argument) => number, encode: (n: number) => number | bigint): MemoryMath =>
    (a) => {
      const { value, sign } = lgamma(read(a));
      write32(cpu, signgam, sign);
      return encode(value);
    };
  const lgammaDouble = gamma((a) => f64(a, 0), doubleWide);
  funcs["_lgamma"] = lgammaDouble;
  funcs["_lgammal"] = lgammaDouble;
  funcs["_lgammaf"] = gamma((a) => f32(a, 0), floatWord);
  // The reentrant forms store the sign through their last argument instead.
  const lgammaInto: MemoryMath = (a) => {
    const { value, sign } = lgamma(f64(a, 0));
    write32(cpu, a(Word.Third), sign);
    return doubleWide(value);
  };
  funcs["_lgamma_r"] = lgammaInto;
  funcs["_lgammal_r"] = lgammaInto;
  funcs["_lgammaf_r"] = (a) => {
    const { value, sign } = lgamma(f32(a, 0));
    write32(cpu, a(Word.Second), sign);
    return floatWord(value);
  };
  return { funcs, data: new Map([["_signgam", signgam]]) };
}
