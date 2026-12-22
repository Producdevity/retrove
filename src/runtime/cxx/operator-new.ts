import type { GuestHeap } from "../ios/libc/guest-imports";
import type { GuestArguments } from "../ios/objc/host";
import type { GuestLandingPad } from "./landing-pad";
import type { SjljExceptions } from "./sjlj";

const BAD_ALLOC = "St9bad_alloc";

type Allocation = number | GuestLandingPad;
type AllocationImport = (a: GuestArguments) => Allocation | Promise<Allocation>;

/** operator new and delete over the guest heap, with new handlers and bad_alloc. */
export function operatorNewImports(
  heap: Pick<GuestHeap, "alloc" | "free">,
  exceptions: SjljExceptions | undefined,
): Record<string, AllocationImport | ((a: GuestArguments) => void)> {
  const allocate = (a: GuestArguments): number => heap.alloc(Math.max(1, a(0)));
  async function retry(a: GuestArguments, failed: () => Allocation): Promise<Allocation> {
    for (;;) {
      const handler = exceptions?.newHandler();
      if (!exceptions || !handler) return failed();
      await exceptions.callHandler(handler);
      const pointer = allocate(a);
      if (pointer) return pointer;
    }
  }
  const operator =
    (failed: () => Allocation): AllocationImport =>
    (a) => {
      const pointer = allocate(a);
      if (pointer) return pointer;
      if (!exceptions?.newHandler()) return failed();
      const bytes = a(0);
      return retry(() => bytes, failed);
    };
  const throwing = operator(() => {
    if (exceptions) return exceptions.raiseStandard(BAD_ALLOC);
    throw new Error("C++ operator new exhausted guest memory (bad_alloc unwinding unsupported)");
  });
  const quiet = operator(() => 0);
  const release = (a: GuestArguments): void => heap.free(a(0));
  return {
    __Znwm: throwing,
    __Znam: throwing,
    __ZnwmRKSt9nothrow_t: quiet,
    __ZnamRKSt9nothrow_t: quiet,
    __ZdlPvRKSt9nothrow_t: release,
    __ZdaPvRKSt9nothrow_t: release,
  };
}
