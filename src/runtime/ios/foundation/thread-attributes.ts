import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "../objc/host";
import { ExceptionName, GuestRaise } from "./exceptions";

const CLASS = "NSThread";
export const DEFAULT_PRIORITY = 0.5;
export const DEFAULT_STACK_BYTES = 524_288;
const MINIMUM_PRIORITY = 0;
const MAXIMUM_PRIORITY = 1;
const MINIMUM_STACK_BYTES = 16_384;
const STACK_ALIGNMENT = 4096;

export interface ThreadAttributes {
  state: "new" | "executing" | "finished";
  cancelled: boolean;
  priority: number;
  stackSize: number;
}

/** The scheduler and the worker stacks are fixed, so these attributes are only recorded. */
export function installThreadAttributes(
  host: FoundationHost,
  attributes: (self: number) => ThreadAttributes,
): void {
  host.method(CLASS, false, "init", (self) => {
    attributes(self);
    return self;
  });
  host.method(CLASS, false, "cancel", (self) => {
    attributes(self).cancelled = true;
  });
  host.method(CLASS, false, "isCancelled", (self) => Number(attributes(self).cancelled));
  host.method(CLASS, false, "isExecuting", (self) =>
    Number(attributes(self).state === "executing"),
  );
  host.method(CLASS, false, "isFinished", (self) => Number(attributes(self).state === "finished"));
  host.method(CLASS, false, "threadPriority", (self) => doubleBits(attributes(self).priority));
  host.method(CLASS, false, "setThreadPriority:", (self, args) => {
    const requested = doubleFromBits(args(Argument.First), args(Argument.Second));
    attributes(self).priority = Number.isNaN(requested)
      ? MINIMUM_PRIORITY
      : Math.min(MAXIMUM_PRIORITY, Math.max(MINIMUM_PRIORITY, requested));
  });
  host.method(CLASS, false, "stackSize", (self) => attributes(self).stackSize);
  host.method(CLASS, false, "setStackSize:", (self, args) => {
    const bytes = args(Argument.First);
    if (bytes < MINIMUM_STACK_BYTES)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `Can't set stack size to a value lower than ${MINIMUM_STACK_BYTES} (requested ${bytes})`,
      );
    if (bytes % STACK_ALIGNMENT)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `Can't set stack size to ${bytes} (it must be a multiple of the system page size and greater than ${MINIMUM_STACK_BYTES})`,
      );
    attributes(self).stackSize = bytes;
  });
}
