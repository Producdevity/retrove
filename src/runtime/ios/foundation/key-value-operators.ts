import { doubleFromBigInt } from "../abi/scalars";
import type { HostResult } from "../objc/host";
import { ExceptionName } from "./exceptions";
import type { FoundationContext } from "./host/types";

/** The collection operators, by the name their NS…KeyValueOperator constants give them. */
export const CollectionOperator = {
  Average: "avg",
  Count: "count",
  DistinctUnionOfArrays: "distinctUnionOfArrays",
  DistinctUnionOfObjects: "distinctUnionOfObjects",
  DistinctUnionOfSets: "distinctUnionOfSets",
  Maximum: "max",
  Minimum: "min",
  Sum: "sum",
  UnionOfArrays: "unionOfArrays",
  UnionOfObjects: "unionOfObjects",
  UnionOfSets: "unionOfSets",
} as const;
const OPERATOR_MARK = "@";
const NESTED: readonly string[] = [
  CollectionOperator.DistinctUnionOfArrays,
  CollectionOperator.DistinctUnionOfSets,
  CollectionOperator.UnionOfArrays,
  CollectionOperator.UnionOfSets,
];
const DISTINCT: readonly string[] = [
  CollectionOperator.DistinctUnionOfArrays,
  CollectionOperator.DistinctUnionOfObjects,
  CollectionOperator.DistinctUnionOfSets,
];
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"] as const;
const isOperator = (name: string): boolean =>
  Object.values<string>(CollectionOperator).includes(name);
const isRaise = (result: HostResult): result is HostResult & object => typeof result === "object";

export const splitKeyPath = (path: string): readonly [key: string, rest: string | undefined] => {
  const split = path.indexOf(".");
  return split < 0 ? [path, undefined] : [path.slice(0, split), path.slice(split + 1)];
};
async function leaves(
  ctx: FoundationContext,
  collection: number,
  path: string,
): Promise<number[] | HostResult> {
  const values: number[] = [];
  for (const member of [...ctx.items(collection)]) {
    const value = await ctx.send(member, "valueForKeyPath:", [ctx.string(path)]);
    if (isRaise(value)) return value;
    values.push(typeof value === "number" ? value : 0);
  }
  return values;
}
async function total(ctx: FoundationContext, values: readonly number[]): Promise<number> {
  let sum = 0;
  for (const value of values) {
    const result = value ? await ctx.send(value, "doubleValue") : 0;
    if (typeof result === "bigint") sum += doubleFromBigInt(result);
  }
  return sum;
}
/** The first member no other member exceeds in the wanted direction; nil values do not take part. */
async function extreme(
  ctx: FoundationContext,
  values: readonly number[],
  direction: number,
): Promise<number> {
  let best = 0;
  for (const value of values) {
    if (!value) continue;
    const order = best ? await ctx.send(value, "compare:", [best]) : direction;
    if (typeof order === "number" && Math.sign(order | 0) === direction) best = value;
  }
  return best;
}
/** The members of every nested collection, or the exception for a member that is not one. */
async function nestedLeaves(
  ctx: FoundationContext,
  self: number,
  operator: string,
  path: string,
): Promise<number[] | HostResult> {
  const values: number[] = [];
  for (const member of [...ctx.items(self)]) {
    if (!COLLECTIONS.some((name) => ctx.isKind(member, name)))
      return ctx.h.raise(
        ExceptionName.InvalidArgument,
        `[${ctx.h.description(self)} valueForKeyPath:]: @${operator} needs a collection of collections`,
      );
    const found = await leaves(ctx, member, path);
    if (!Array.isArray(found)) return found;
    values.push(...found);
  }
  return values;
}
async function union(
  ctx: FoundationContext,
  self: number,
  operator: string,
  path: string,
): Promise<HostResult> {
  const values = NESTED.includes(operator)
    ? await nestedLeaves(ctx, self, operator, path)
    : await leaves(ctx, self, path);
  if (!Array.isArray(values)) return values;
  if (values.includes(0))
    return ctx.h.raise(
      ExceptionName.InvalidArgument,
      `[${ctx.h.description(self)} valueForKeyPath:]: @${operator} found a nil value for ${path}`,
    );
  const array = ctx.autorelease(ctx.array(values));
  const isSet = ctx.isKind(self, "NSSet");
  if (!isSet && !DISTINCT.includes(operator)) return array;
  const set = await ctx.send(ctx.h.classPointer("NSSet"), "setWithArray:", [array]);
  return isSet || typeof set !== "number" ? set : ctx.send(set, "allObjects");
}
async function operate(
  ctx: FoundationContext,
  self: number,
  operator: string,
  path: string | undefined,
): Promise<HostResult> {
  if (operator === CollectionOperator.Count) return ctx.h.number(ctx.items(self).length);
  if (path === undefined || !isOperator(operator))
    return ctx.h.raise(
      ExceptionName.InvalidArgument,
      `[${ctx.h.description(self)} valueForKeyPath:]: this class does not implement the ${operator} operation.`,
    );
  if (operator.includes("nion")) return union(ctx, self, operator, path);
  const values = await leaves(ctx, self, path);
  if (!Array.isArray(values)) return values;
  switch (operator) {
    case CollectionOperator.Maximum:
      return extreme(ctx, values, 1);
    case CollectionOperator.Minimum:
      return extreme(ctx, values, -1);
    default: {
      const sum = await total(ctx, values);
      const average = operator === CollectionOperator.Average && values.length > 0;
      return ctx.h.number(average ? sum / values.length : sum);
    }
  }
}
export function installKeyValueOperators(ctx: FoundationContext): void {
  for (const cls of COLLECTIONS)
    ctx.method(cls, false, "valueForKeyPath:", async (self, args) => {
      const path = ctx.text(args(0));
      const [key, rest] = splitKeyPath(path);
      if (key.startsWith(OPERATOR_MARK)) return operate(ctx, self, key.slice(1), rest);
      return followKeyPath(ctx, self, path);
    });
}
/** Reads the first key and lets its value answer the rest, so collections apply their operators. */
export async function followKeyPath(
  ctx: FoundationContext,
  self: number,
  path: string,
): Promise<HostResult> {
  const [key, rest] = splitKeyPath(path);
  const value = await ctx.send(self, "valueForKey:", [ctx.string(key)]);
  if (rest === undefined || typeof value !== "number" || !value) return value;
  return ctx.send(value, "valueForKeyPath:", [ctx.string(rest)]);
}
