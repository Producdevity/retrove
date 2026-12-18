import { pointer } from "../operations/host";
import { BLOCK_INVOKE_OFFSET } from "../host/constants";
import type { FoundationContext } from "../host/types";

const BOOL_MASK = 0xff;
type Equality = Pick<FoundationContext, "send">;

/** The position of the first member equal to `object`, or -1. */
export async function positionOf(
  ctx: Equality,
  members: readonly number[],
  object: number,
): Promise<number> {
  for (const [index, member] of [...members].entries())
    if (member === object || (await ctx.send(member, "isEqual:", [object]))) return index;
  return -1;
}
export function invokeBlock(ctx: FoundationContext, block: number, args: number[]) {
  return ctx.callBlock(ctx.read(block + BLOCK_INVOKE_OFFSET), [block, ...args]);
}
/** Runs a block whose last argument is `BOOL *stop`; `visit` sees each result until it is set. */
export async function visitWithStop<T>(
  ctx: FoundationContext,
  block: number,
  entries: readonly T[],
  argumentsFor: (entry: T, index: number) => number[],
  visit: (entry: T, accepted: boolean) => boolean | undefined = () => undefined,
): Promise<void> {
  const stop = ctx.heap.zero(Uint32Array.BYTES_PER_ELEMENT);
  try {
    for (const [index, entry] of entries.entries()) {
      const result = await invokeBlock(ctx, block, [...argumentsFor(entry, index), stop]);
      const done = visit(entry, typeof result === "number" && (result & BOOL_MASK) !== 0);
      if (done || ctx.read(stop) & BOOL_MASK) return;
    }
  } finally {
    ctx.heap.free(stop);
  }
}
/** Owned copies of the objects, as the `copyItems:` initializers store them. */
export async function copies(ctx: Equality, objects: readonly number[]): Promise<number[]> {
  const result: number[] = [];
  for (const object of objects) result.push(pointer(await ctx.send(object, "copy")));
  return result;
}
