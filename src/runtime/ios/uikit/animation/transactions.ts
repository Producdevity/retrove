import { doubleBits, doubleFromBits } from "../../abi/scalars";
import type { FoundationHost } from "../../objc/host";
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
}
interface TransactionHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "retain" | "release"
> {
  thread(): number;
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
      previous = state.completion;
    state.completion = args(0) ? await host.copyBlock(args(0)) : 0;
    if (previous) await host.releaseBlock(previous);
  });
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
      value = { duration: DEFAULT_DURATION, disabled: false, timingFunction: 0, completion: 0 };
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
      },
      thread = host.thread();
    let stack = stacks.get(thread);
    if (!stack) {
      stack = [];
      stacks.set(thread, stack);
    }
    stack.push(state);
  });
  // Animations are not tracked per transaction, so the block runs once the transaction commits.
  host.method(TRANSACTION_CLASS, true, "commit", async () => {
    const thread = host.thread(),
      stack = stacks.get(thread);
    const explicit = stack?.length ? stack.pop() : undefined;
    if (stack && !stack.length) stacks.delete(thread);
    const finished = explicit ?? implicit.get(thread);
    if (!explicit) implicit.delete(thread);
    if (!finished) return;
    try {
      if (finished.completion) await host.callBlock(finished.completion, []);
    } finally {
      if (finished.completion) await host.releaseBlock(finished.completion);
      if (finished.timingFunction) await host.release(finished.timingFunction);
    }
  });
  // The lock guards the layer tree, which only this runtime's host thread touches.
  for (const selector of ["lock", "unlock"])
    host.method(TRANSACTION_CLASS, true, selector, () => undefined);
  host.method(TRANSACTION_CLASS, true, "flush", () => {
    implicit.clear();
  });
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
    context() {
      const value = current();
      return value.disabled
        ? undefined
        : { duration: value.duration, delay: 0, curve: DEFAULT_CURVE, start: host.now() };
    },
    flush() {
      implicit.clear();
    },
  };
}

export function currentMediaTime(now = performance.now()): bigint {
  return doubleBits(now / MILLISECONDS_PER_SECOND);
}
