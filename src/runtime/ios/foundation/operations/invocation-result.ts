import { readString } from "../../../memory/guest-memory";
import type { FoundationContext } from "../host/types";

const VOID_TYPE = /^[rnNoORV]*v/u;
const OBJECT_TYPE = /^[rnNoORV]*[@#]/u;

/** What an invoked NSInvocation returned: an object, other values as NSValue; undefined for void. */
export async function invocationResult(
  ctx: FoundationContext,
  invocation: number,
): Promise<number | undefined> {
  const ask = async (receiver: number, selector: string, args?: number[]): Promise<number> => {
    const value = await ctx.send(receiver, selector, args);
    return typeof value === "number" ? value : 0;
  };
  const signature = await ask(invocation, "methodSignature");
  const type = await ask(signature, "methodReturnType");
  const encoding = readString(ctx.cpu, type);
  if (VOID_TYPE.test(encoding)) return undefined;
  const length = await ask(signature, "methodReturnLength");
  const buffer = ctx.heap.zero(length);
  try {
    await ctx.send(invocation, "getReturnValue:", [buffer]);
    if (OBJECT_TYPE.test(encoding)) return ctx.read(buffer);
    return await ask(ctx.h.classPointer("NSValue"), "valueWithBytes:objCType:", [buffer, type]);
  } finally {
    ctx.heap.free(buffer);
  }
}
