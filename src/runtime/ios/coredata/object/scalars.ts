import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../../abi/scalars";
import { AttributeType, BOOL_MASK } from "../constants";
import type { CdHost } from "../host";
import type { AttributeState } from "../model/state";
import type { GuestArguments } from "../../objc/host";

const REFERENCE_SECONDS = 978_307_200;
const Bits = { Char: 8, Short: 16, Word: 32, Wide: 64 } as const;
const WIDTHS: Readonly<Record<string, number>> = {
  ...{ c: Bits.Char, s: Bits.Short, i: Bits.Word, l: Bits.Word, q: Bits.Wide },
  B: Bits.Char,
};
const isUnsigned = (type: string): boolean => type === type.toUpperCase();
const widthOf = (type: string): number => WIDTHS[type] ?? WIDTHS[type.toLowerCase()] ?? Bits.Word;

/** The number behind an attribute's value; dates count seconds from the reference date. */
function numeric(host: CdHost, attribute: AttributeState, value: number): number | bigint {
  if (!value) return 0;
  if (attribute.type === AttributeType.Date) return host.ctx.late.dates.get().referenceTime(value);
  const number = host.ctx.state.numbers.get(value);
  return typeof number === "boolean" ? Number(number) : (number ?? 0);
}
/** What a getter returns for a property the app declares with a C type. */
export function scalarResult(
  host: CdHost,
  attribute: AttributeState,
  type: string,
  value: number,
): number | bigint {
  const number = numeric(host, attribute, value);
  if (type === "d") return doubleBits(Number(number));
  if (type === "f") return floatBits(Number(number));
  const whole = typeof number === "bigint" ? number : BigInt(Math.trunc(number)),
    bits = widthOf(type),
    result = isUnsigned(type) ? BigInt.asUintN(bits, whole) : BigInt.asIntN(bits, whole);
  return bits === Bits.Wide ? result : Number(result);
}
/** The value a setter of a C type is given, as an autoreleased object. */
export function scalarArgument(
  host: CdHost,
  attribute: AttributeState,
  type: string,
  args: GuestArguments,
): number {
  const [low, high] = [args(0), args(1)];
  if (type === "d") {
    const number = doubleFromBits(low, high);
    return attribute.type === AttributeType.Date
      ? host.ctx.h.date(number + REFERENCE_SECONDS)
      : host.number(number);
  }
  if (type === "f") return host.number(floatFromBits(low));
  if (attribute.type === AttributeType.Boolean) return host.number(Boolean(low & BOOL_MASK));
  const bits = widthOf(type);
  const word = BigInt(low >>> 0) | (BigInt(high >>> 0) << BigInt(Bits.Word)),
    whole = isUnsigned(type) ? BigInt.asUintN(bits, word) : BigInt.asIntN(bits, word);
  return host.number(bits === Bits.Wide ? whole : Number(whole));
}
