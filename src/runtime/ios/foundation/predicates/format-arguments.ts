import { doubleFromBits, WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { invalid } from "./guest-calls";
import { PredicateSyntaxError, type FormatArguments } from "./tokens";

const WORD_BITS = 32n;
const WIDE_BITS = 64;

/** Reads 32-bit argument words in order, as a variadic call or a va_list supplies them. */
function wordArguments(ctx: FoundationContext, word: () => number): FormatArguments {
  return {
    object: word,
    keyPath: () => ctx.text(word()),
    number: (conversion) => {
      const low = word();
      if (/[feg]$/iu.test(conversion))
        return { kind: "literal", value: doubleFromBits(low, word()), real: true };
      const unsigned = /[ux]$/u.test(conversion);
      if (/^(?:ll|q)/u.test(conversion)) {
        const wide = (BigInt(word() >>> 0) << WORD_BITS) | BigInt(low >>> 0);
        return { kind: "literal", value: unsigned ? wide : BigInt.asIntN(WIDE_BITS, wide) };
      }
      return { kind: "literal", value: unsigned ? low >>> 0 : low | 0 };
    },
  };
}
/** The variadic arguments after the format string. */
export function variadicArguments(ctx: FoundationContext, args: GuestArguments): FormatArguments {
  let next = 1;
  return wordArguments(ctx, () => args(next++));
}
export function listArguments(ctx: FoundationContext, list: number): FormatArguments {
  let next = 0;
  return wordArguments(ctx, () => ctx.read(list + next++ * WORD_BYTES));
}
/** An NSArray of arguments, whose numbers stand for %d and its relatives as they are. */
export function arrayArguments(ctx: FoundationContext, array: number): FormatArguments {
  const values = array ? [...ctx.items(array)] : [];
  const object = (): number => {
    const value = values.shift();
    if (value === undefined) throw invalid("Too few arguments for the format");
    return value;
  };
  return {
    object,
    keyPath: () => ctx.text(object()),
    number: () => ({ kind: "object", pointer: object() }),
  };
}

/** Parses with a parser from syntax.ts, raising what NSPredicate raises for a bad format. */
export function parsedFormat<T>(
  ctx: FoundationContext,
  parse: (format: string, args: FormatArguments) => T,
  format: number,
  args: FormatArguments,
): T {
  try {
    return parse(ctx.text(format), args);
  } catch (error) {
    if (error instanceof PredicateSyntaxError) throw invalid(error.message);
    throw error;
  }
}
