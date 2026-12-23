import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "../objc/host";
import type { Timer } from "./timer-state";

export function installTimerTolerance(
  method: FoundationHost["method"],
  timer: (self: number) => Timer | undefined,
): void {
  method("NSTimer", false, "tolerance", (self) => doubleBits(timer(self)?.tolerance ?? 0));
  method("NSTimer", false, "setTolerance:", (self, args) => {
    const state = timer(self);
    if (state) state.tolerance = doubleFromBits(args(Argument.First), args(Argument.Second));
  });
}
