import { doubleBits, doubleFromBits } from "../../abi/scalars";
import type { FoundationHost } from "../../objc/host";
import { swapHeld } from "../../objc/swap-held";
const TRANSACTION_CLASS = "CATransaction";
const MILLISECONDS_PER_SECOND = 1000;
const DEFAULT_DURATION = 0.25;
const DEFAULT_CURVE = "ease-in-out";
interface Transaction {
  duration: number;
  disabled: boolean;
  /** A retained CAMediaTimingFunction, or 0. */
  timingFunction: number;
  /** A copied block, or 0. */
  completion: number;
  /** Animations added in this transaction that have not ended. */
  pending: number;
  committed: boolean;
}
interface TransactionHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "retain" | "release"
> {
  thread(): number;
  onThreadExit(listener: (thread: number) => Promise<void>): void;
  now(): number;
  copyBlock(block: number): Promise<number>;
  releaseBlock(block: number): Promise<void>;
  callBlock(block: number, args: number[]): Promise<unknown>;
}
/** The timing function and completion block a transaction holds on to. */
function installHeldObjects(host: TransactionHost, current: () => Transaction): void {
  host.method(TRANSACTION_CLASS, true, "animationTimingFunction", () => current().timingFunction);
  host.method(TRANSACTION_CLASS, true, "setAnimationTimingFunction:", async (_, args) => {
    const state = current(),
      previous = state.timingFunction;
    state.timingFunction = args(0) ? host.retain(args(0)) : 0;
    if (previous) await host.release(previous);
  });
  host.method(TRANSACTION_CLASS, true, "completionBlock", () => current().completion);
  host.method(TRANSACTION_CLASS, true, "setCompletionBlock:", async (_, args) => {
    const state = current(),
      block = args(0) ? await host.copyBlock(args(0)) : 0;
    await swapHeld(state, "completion", block, (old) => host.releaseBlock(old));
  });
}

const fresh = (): Transaction => ({
  duration: DEFAULT_DURATION,
  disabled: false,
  timingFunction: 0,
  completion: 0,
  pending: 0,
  committed: false,
});

/** Commits transactions; a completion block waits for every animation added while it was open. */
function installCompletion(
  host: TransactionHost,
  stacks: Map<number, Transaction[]>,
  implicit: Map<number, Transaction>,
  current: () => Transaction,
): { readonly track: () => () => Promise<void>; readonly flush: () => Promise<void> | undefined } {
  /** The completion block runs once the transaction is committed and its animations ended. */
  const finish = async (state: Transaction): Promise<void> => {
    if (!state.committed || state.pending) return;
    const block = state.completion;
    state.completion = 0;
    if (!block) return;
    try {
      await host.callBlock(block, []);
    } finally {
      await host.releaseBlock(block);
    }
  };
  const end = async (state: Transaction): Promise<void> => {
    state.committed = true;
    try {
      await finish(state);
    } finally {
      if (state.timingFunction) await host.release(state.timingFunction);
      state.timingFunction = 0;
    }
  };
  host.method(TRANSACTION_CLASS, true, "commit", async () => {
    const thread = host.thread(),
      stack = stacks.get(thread);
    const explicit = stack?.length ? stack.pop() : undefined;
    if (stack && !stack.length) stacks.delete(thread);
    const finished = explicit ?? implicit.get(thread);
    if (!explicit) implicit.delete(thread);
    if (finished) await end(finished);
  });
  /**
   * Commits what the thread changed outside any transaction, as its run loop does before it waits;
   * not while a transaction it began is open.
   */
  const flush = (): Promise<void> | undefined => {
    const thread = host.thread(),
      state = implicit.get(thread);
    if (!state || stacks.has(thread)) return undefined;
    implicit.delete(thread);
    if (state.completion || state.timingFunction) return end(state);
    state.committed = true;
    return undefined;
  };
  /** Counts an animation against every open transaction; the result marks it ended, once. */
  const track = (): (() => Promise<void>) => {
    const open = [...(stacks.get(host.thread()) ?? [current()])];
    for (const state of open) state.pending++;
    let settled = false;
    return async () => {
      if (settled) return;
      settled = true;
      for (const state of open.reverse()) {
        state.pending--;
        await finish(state);
      }
    };
  };
  return { track, flush };
}

export function installTransactions(host: TransactionHost) {
  const stacks = new Map<number, Transaction[]>(),
    implicit = new Map<number, Transaction>();
  const current = () => {
    const thread = host.thread(),
      explicit = stacks.get(thread)?.at(-1);
    if (explicit) return explicit;
    let value = implicit.get(thread);
    if (!value) {
      value = fresh();
      implicit.set(thread, value);
    }
    return value;
  };
  host.hostClass(TRANSACTION_CLASS, "NSObject");
  host.method(TRANSACTION_CLASS, true, "begin", () => {
    const state = {
        ...current(),
        timingFunction: current().timingFunction ? host.retain(current().timingFunction) : 0,
        completion: 0,
        pending: 0,
        committed: false,
      },
      thread = host.thread();
    let stack = stacks.get(thread);
    if (!stack) {
      stack = [];
      stacks.set(thread, stack);
    }
    stack.push(state);
  });
  // As on a device, what a thread did not commit goes with it: no completion block runs.
  host.onThreadExit(async (thread) => {
    const left = implicit.get(thread),
      open = [...(stacks.get(thread) ?? []), ...(left ? [left] : [])];
    implicit.delete(thread);
    stacks.delete(thread);
    for (const { timingFunction, completion } of open) {
      if (timingFunction) await host.release(timingFunction);
      if (completion) await host.releaseBlock(completion);
    }
  });
  const { track, flush } = installCompletion(host, stacks, implicit, current);
  // The lock guards the layer tree, which only this runtime's host thread touches.
  for (const selector of ["lock", "unlock"])
    host.method(TRANSACTION_CLASS, true, selector, () => undefined);
  host.method(TRANSACTION_CLASS, true, "flush", flush);
  host.method(TRANSACTION_CLASS, true, "animationDuration", () => doubleBits(current().duration));
  host.method(TRANSACTION_CLASS, true, "setAnimationDuration:", (_, args) => {
    const value = doubleFromBits(args(0), args(1));
    if (!Number.isFinite(value) || value < 0) throw new Error("Invalid Core Animation duration.");
    current().duration = value;
  });
  installHeldObjects(host, current);
  host.method(TRANSACTION_CLASS, true, "disableActions", () => Number(current().disabled));
  host.method(TRANSACTION_CLASS, true, "setDisableActions:", (_, args) => {
    current().disabled = Boolean(args(0));
  });
  return {
    track,
    context() {
      const value = current();
      return value.disabled
        ? undefined
        : { duration: value.duration, delay: 0, curve: DEFAULT_CURVE, start: host.now() };
    },
    flush,
  };
}

export function currentMediaTime(now = performance.now()): bigint {
  return doubleBits(now / MILLISECONDS_PER_SECOND);
}
