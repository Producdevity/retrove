import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import type { UndoState } from "./model";

const UNDO = "NSUndoManager";
const PROXY = "_NSUndoManagerProxy";
export const inconsistent = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InternalInconsistency, reason);

/** prepareWithInvocationTarget:, whose proxy records the next message instead of sending it. */
export function installInvocationProxy(
  ctx: FoundationContext,
  stateOf: (manager: number) => UndoState,
  register: (manager: number, target: number, invocation: number) => Promise<void>,
): void {
  const { method } = ctx;
  ctx.hostClass(PROXY, "NSProxy");
  const managers = new Map<number, number>();
  method(UNDO, false, "prepareWithInvocationTarget:", (self, args) => {
    const state = stateOf(self);
    state.prepared = args(Argument.First);
    if (!state.proxy) {
      state.proxy = ctx.alloc(ctx.h.classPointer(PROXY));
      managers.set(state.proxy, self);
    }
    return state.proxy;
  });
  method(PROXY, false, "methodSignatureForSelector:", (proxy, args) => {
    const { prepared } = stateOf(managers.get(proxy) ?? 0);
    if (!prepared)
      throw inconsistent("prepareWithInvocationTarget: must be called before a message");
    return ctx.send(prepared, "methodSignatureForSelector:", [args(Argument.First)]);
  });
  method(PROXY, false, "forwardInvocation:", async (proxy, args) => {
    const manager = managers.get(proxy) ?? 0,
      invocation = args(Argument.First);
    const state = stateOf(manager);
    const target = state.prepared;
    state.prepared = 0;
    // Retaining the arguments retains the target, which an undo manager must not do.
    await ctx.send(invocation, "setTarget:", [0]);
    await ctx.send(invocation, "retainArguments");
    await register(manager, target, invocation);
  });
  method(PROXY, false, "dealloc", (proxy) => {
    managers.delete(proxy);
    ctx.destroy(proxy);
  });
}
