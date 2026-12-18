import { ExceptionName, GuestRaise } from "../exceptions";
import { NOT_FOUND } from "../host/constants";
import type { FoundationContext } from "../host/types";

const MUTABLE_INDEX_SET = "NSMutableIndexSet";

/** The members of an NSIndexSet in ascending order. */
export async function indexList(ctx: FoundationContext, set: number): Promise<number[]> {
  if (!set) throw new GuestRaise(ExceptionName.InvalidArgument, "nil index set");
  const members: number[] = [];
  let next = Number(await ctx.send(set, "firstIndex"));
  while (next !== NOT_FOUND) {
    members.push(next);
    next = Number(await ctx.send(set, "indexGreaterThanIndex:", [next]));
  }
  return members;
}
/** An autoreleased NSIndexSet, or NSMutableIndexSet when `mutable`, holding `indexes`. */
export async function makeIndexSet(
  ctx: FoundationContext,
  indexes: readonly number[],
  mutable = false,
): Promise<number> {
  const builder = Number(await ctx.send(ctx.h.classPointer(MUTABLE_INDEX_SET), "indexSet"));
  for (const index of indexes) await ctx.send(builder, "addIndex:", [index]);
  if (mutable) return builder;
  const frozen = Number(await ctx.send(builder, "copyWithZone:", [0]));
  return ctx.autorelease(frozen);
}
