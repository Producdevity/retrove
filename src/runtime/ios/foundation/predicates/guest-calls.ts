import type { HostResult } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";

/** Carries an exception a guest method raised, or another non-value result, out of an evaluation. */
class Unwound extends Error {
  constructor(readonly result: HostResult) {
    super("A guest method left the evaluation.");
  }
}
export const invalid = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InvalidArgument, reason);
export type Scalar = number | bigint;
/** Sends a message whose exception ends the evaluation instead of passing for a value. */
export async function ask(
  ctx: FoundationContext,
  self: number,
  selector: string,
  args: number[] = [],
): Promise<Scalar> {
  const result = await ctx.send(self, selector, args);
  if (typeof result === "object") throw new Unwound(result);
  return result ?? 0;
}
export async function askObject(
  ctx: FoundationContext,
  self: number,
  selector: string,
  args: number[] = [],
): Promise<number> {
  return Number(await ask(ctx, self, selector, args));
}
/** Runs a host method body, handing back whatever result unwound it. */
export async function settled(body: () => Promise<HostResult>): Promise<HostResult> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof Unwound) return error.result;
    throw error;
  }
}
