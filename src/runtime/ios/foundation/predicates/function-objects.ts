import { doubleFromBigInt, doubleWords } from "../../abi/scalars";
import type { FoundationContext } from "../host/types";
import type { Element } from "./nodes";
import { ask, askObject, invalid } from "./guest-calls";

const SEQUENCES = ["NSArray", "NSOrderedSet"] as const;
const LONG_LONG_TEXT = /^\s*[+-]?\d+/u;
const LONG_LONG_BITS = 64;

/** collection[index]: a position, a dictionary key or a set member. */
export async function elementAt(
  ctx: FoundationContext,
  [container = 0, index = 0]: readonly number[],
): Promise<number> {
  if (!container) return 0;
  if (SEQUENCES.some((name) => ctx.isKind(container, name))) {
    if (!index || !ctx.isKind(index, "NSNumber")) throw invalid("An array index must be a number");
    const position = Number(await ask(ctx, index, "integerValue"));
    return askObject(ctx, container, "objectAtIndex:", [position]);
  }
  if (ctx.isKind(container, "NSDictionary"))
    return askObject(ctx, container, "objectForKey:", [index]);
  if (ctx.isKind(container, "NSSet")) return askObject(ctx, container, "member:", [index]);
  throw invalid("Only a collection can be indexed");
}
/** collection[FIRST], [LAST] and [SIZE]; a set answers any member for the first two. */
export function namedElement(ctx: FoundationContext, container: number, name: Element): number {
  if (!container) return 0;
  const dictionary = ctx.isKind(container, "NSDictionary");
  if (!dictionary && ![...SEQUENCES, "NSSet"].some((kind) => ctx.isKind(container, kind)))
    throw invalid("Only a collection can be indexed");
  const members = dictionary
    ? ctx.h.entries(container).map(([, value]) => value)
    : ctx.items(container);
  if (name === "SIZE") return ctx.h.number(members.length);
  return members.at(name === "FIRST" ? 0 : -1) ?? 0;
}

async function numberFrom(ctx: FoundationContext, object: number): Promise<number | undefined> {
  if (ctx.isKind(object, "NSNumber")) return object;
  if (ctx.isKind(object, "NSDate")) {
    const bits = await ask(ctx, object, "timeIntervalSinceReferenceDate");
    if (typeof bits !== "bigint") return undefined;
    const words = doubleWords(doubleFromBigInt(bits));
    return askObject(ctx, ctx.h.classPointer("NSNumber"), "numberWithDouble:", words);
  }
  if (!ctx.isKind(object, "NSString")) return undefined;
  const text = ctx.text(object);
  if (text.includes(".")) return decimalFrom(ctx, object);
  const digits = LONG_LONG_TEXT.exec(text)?.[0] ?? "0";
  return ctx.h.number(BigInt.asIntN(LONG_LONG_BITS, BigInt(digits.trim().replace("+", ""))));
}
function decimalFrom(ctx: FoundationContext, object: number): Promise<number> {
  const decimals = ctx.h.classPointer("NSDecimalNumber");
  return askObject(ctx, object, "description").then((text) =>
    askObject(ctx, decimals, "decimalNumberWithString:", [text]),
  );
}
/** CAST(value, "NSNumber" | "NSString" | "NSDate" | "NSDecimalNumber" | "Class"). */
export async function castObject(
  ctx: FoundationContext,
  [object = 0, type = 0]: readonly number[],
): Promise<number> {
  if (!object || !type) return object;
  const name = ctx.text(type);
  const cast = async (): Promise<number | undefined> => {
    switch (name) {
      case "NSString":
        return askObject(ctx, object, "description");
      case "NSNumber":
        return numberFrom(ctx, object);
      case "NSDecimalNumber":
        return decimalFrom(ctx, object);
      case "Class":
        return ctx.names.get(ctx.text(object));
      case "NSDate": {
        if (ctx.isKind(object, "NSDate")) return object;
        if (!ctx.isKind(object, "NSNumber")) return undefined;
        const bits = await ask(ctx, object, "doubleValue");
        const words = doubleWords(typeof bits === "bigint" ? doubleFromBigInt(bits) : bits);
        const dates = ctx.h.classPointer("NSDate");
        return askObject(ctx, dates, "dateWithTimeIntervalSinceReferenceDate:", words);
      }
      default:
        return undefined;
    }
  };
  const result = await cast();
  if (result === undefined)
    throw invalid(`Don't know how to cast ${ctx.h.description(object)} to ${name}`);
  return result;
}
