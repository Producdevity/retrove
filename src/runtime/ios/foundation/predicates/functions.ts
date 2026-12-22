import { doubleFromBigInt, doubleWords } from "../../abi/scalars";
import type { FoundationContext } from "../host/types";
import { castObject, elementAt } from "./function-objects";
import type { FunctionName } from "./function-names";
import { ask, askObject, invalid } from "./guest-calls";

/** The kinds of arithmetic NSNumber operands select, from narrowest to widest. */
const Rank = { Integer: 0, LongLong: 1, Double: 2 } as const;
type Amount = readonly [rank: number, value: number | bigint];
type Arguments = readonly number[];
type Body = (ctx: FoundationContext, args: Arguments) => number | Promise<number>;
const INTEGER_BITS = 32;
const LONG_LONG_BITS = 64;
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"] as const;

async function amount(ctx: FoundationContext, object: number): Promise<Amount> {
  if (!object || !ctx.isKind(object, "NSNumber")) throw invalid("arguments must be numbers");
  const type = String.fromCharCode(
    ctx.cpu.read(await askObject(ctx, object, "objCType"), 1)[0] ?? 0,
  );
  if (type === "d" || type === "f") return [Rank.Double, await real(ctx, object)];
  if (type === "q" || type === "Q")
    return [Rank.LongLong, BigInt(await ask(ctx, object, "longLongValue"))];
  return [Rank.Integer, Number(await ask(ctx, object, "integerValue")) | 0];
}
async function real(ctx: FoundationContext, object: number): Promise<number> {
  if (!object || !ctx.isKind(object, "NSNumber")) throw invalid("arguments must be numbers");
  const bits = await ask(ctx, object, "doubleValue");
  return typeof bits === "bigint" ? doubleFromBigInt(bits) : bits;
}
export function doubleNumber(ctx: FoundationContext, value: number): Promise<number> {
  return askObject(ctx, ctx.h.classPointer("NSNumber"), "numberWithDouble:", doubleWords(value));
}
const integerNumber = (ctx: FoundationContext, value: bigint): number =>
  ctx.h.number(Number(BigInt.asIntN(INTEGER_BITS, value)));

async function arithmetic(
  ctx: FoundationContext,
  left: number,
  right: number,
  whole: (a: bigint, b: bigint) => bigint,
  fractional: (a: number, b: number) => number,
): Promise<number> {
  const [leftRank, a] = await amount(ctx, left),
    [rightRank, b] = await amount(ctx, right),
    rank = Math.max(leftRank, rightRank);
  if (rank === Rank.Double) return doubleNumber(ctx, fractional(Number(a), Number(b)));
  const result = whole(BigInt(a), BigInt(b));
  return rank === Rank.Integer
    ? integerNumber(ctx, result)
    : ctx.h.number(BigInt.asIntN(LONG_LONG_BITS, result));
}
const binary =
  (whole: (a: bigint, b: bigint) => bigint, fractional: (a: number, b: number) => number): Body =>
  (ctx, [left = 0, right = 0]) =>
    arithmetic(ctx, left, right, whole, fractional);
const math =
  (operation: (...values: number[]) => number): Body =>
  async (ctx, args) => {
    const values: number[] = [];
    for (const object of args) values.push(await real(ctx, object));
    return doubleNumber(ctx, operation(...values));
  };
const bitwise =
  (operation: (a: number, b: number) => number): Body =>
  async (ctx, args) => {
    const words: number[] = [];
    for (const object of args)
      words.push(
        Number(
          BigInt.asIntN(INTEGER_BITS, BigInt(Math.trunc(Number((await amount(ctx, object))[1])))),
        ),
      );
    const [a = 0, b = 0] = words;
    return integerNumber(ctx, BigInt(operation(a, b)));
  };
const text =
  (selector: string): Body =>
  (ctx, [object = 0]) => {
    if (!object || !ctx.isKind(object, "NSString")) throw invalid("argument must be a string");
    return askObject(ctx, object, selector);
  };

/** The members a statistic covers: those of its one collection, or the arguments themselves. */
function members(ctx: FoundationContext, args: Arguments): Arguments {
  const [only = 0] = args;
  const collection = args.length === 1 && COLLECTIONS.some((name) => ctx.isKind(only, name));
  return collection ? [...ctx.items(only)] : args;
}
async function reals(ctx: FoundationContext, args: Arguments): Promise<number[]> {
  const values: number[] = [];
  for (const object of members(ctx, args)) values.push(await real(ctx, object));
  return values;
}
const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
async function sum(ctx: FoundationContext, args: Arguments): Promise<number> {
  let total = ctx.h.number(0);
  for (const object of members(ctx, args))
    total = await arithmetic(
      ctx,
      total,
      object,
      (a, b) => a + b,
      (a, b) => a + b,
    );
  return total;
}
const extreme =
  (name: string, direction: number): Body =>
  async (ctx, args) => {
    const [first, ...rest] = members(ctx, args);
    if (first === undefined) throw invalid(`${name} on zero elements is prohibited`);
    let best = first;
    for (const object of rest) {
      const order = Number(await ask(ctx, object, "compare:", [best])) | 0;
      if (Math.sign(order) === direction) best = object;
    }
    return best;
  };
async function median(ctx: FoundationContext, args: Arguments): Promise<number> {
  const values = (await reals(ctx, args)).sort((a, b) => a - b),
    middle = values.length >> 1,
    upper = values[middle];
  if (upper === undefined) throw invalid("median on zero elements is prohibited");
  return doubleNumber(ctx, values.length & 1 ? upper : mean([values[middle - 1] ?? upper, upper]));
}
/** Every most frequent value, in order of first appearance. */
async function mode(ctx: FoundationContext, args: Arguments): Promise<number> {
  const counts = new Map<number, [object: number, count: number]>();
  for (const object of members(ctx, args)) {
    const value = await real(ctx, object),
      [first, count] = counts.get(value) ?? [object, 0];
    counts.set(value, [first, count + 1]);
  }
  const most = Math.max(0, ...[...counts.values()].map(([, count]) => count));
  return ctx.autorelease(
    ctx.array([...counts.values()].filter(([, count]) => count === most).map(([object]) => object)),
  );
}
async function deviation(ctx: FoundationContext, args: Arguments): Promise<number> {
  const values = await reals(ctx, args),
    average = mean(values);
  return doubleNumber(
    ctx,
    Math.sqrt(mean(values.map((value) => (value - average) * (value - average)))),
  );
}
async function distance(ctx: FoundationContext, [to = 0, from = 0]: Arguments): Promise<number> {
  const bits = await ask(ctx, to, "distanceFromLocation:", [from]);
  return doubleNumber(ctx, typeof bits === "bigint" ? doubleFromBigInt(bits) : bits);
}

/** Integer division by zero yields 0, as the ARM divide instruction and runtime helpers do. */
const quotient = (a: bigint, b: bigint): bigint => (b ? a / b : b);
export const FUNCTIONS: Readonly<Record<FunctionName, Body>> = {
  "abs:": math(Math.abs),
  "add:to:": binary(
    (a, b) => a + b,
    (a, b) => a + b,
  ),
  "average:": async (ctx, args) => doubleNumber(ctx, mean(await reals(ctx, args))),
  "bitwiseAnd:with:": bitwise((a, b) => a & b),
  "bitwiseOr:with:": bitwise((a, b) => a | b),
  "bitwiseXor:with:": bitwise((a, b) => a ^ b),
  "castObject:toType:": castObject,
  "ceiling:": math(Math.ceil),
  "count:": (ctx, args) => ctx.h.number(members(ctx, args).length),
  "distanceToLocation:fromLocation:": distance,
  "divide:by:": binary(quotient, (a, b) => a / b),
  "exp:": math(Math.exp),
  "floor:": math(Math.floor),
  "from:subtract:": binary(
    (a, b) => a - b,
    (a, b) => a - b,
  ),
  "leftshift:by:": bitwise((a, b) => a << b),
  "ln:": math(Math.log),
  "log:": math(Math.log10),
  "lowercase:": text("lowercaseString"),
  "max:": extreme("max", 1),
  "median:": median,
  "min:": extreme("min", -1),
  "mode:": mode,
  "modulus:by:": bitwise((a, b) => (b ? a % b : a)),
  "multiply:by:": binary(
    (a, b) => a * b,
    (a, b) => a * b,
  ),
  "noindex:": (_ctx, [object = 0]) => object,
  now: (ctx) => askObject(ctx, ctx.h.classPointer("NSDate"), "date"),
  "objectFrom:withIndex:": elementAt,
  "onesComplement:": bitwise((a) => ~a),
  "raise:toPower:": math(Math.pow),
  "rightshift:by:": bitwise((a, b) => a >> b),
  "sqrt:": math(Math.sqrt),
  "stddev:": deviation,
  "sum:": sum,
  "trunc:": math(Math.trunc),
  "uppercase:": text("uppercaseString"),
};
