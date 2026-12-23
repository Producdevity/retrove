import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { doubleWide } from "../../libc/float-words";
import { uptime } from "../../threads/delayed-blocks";

/** mach_absolute_time counts nanoseconds here. */
const TICKS_PER_SECOND = 1_000_000_000;

/** CoreVideo's names for the host's clock. */
export const hostTimeFunctions: Readonly<Record<string, CoreFoundationFunction>> = {
  _CVGetCurrentHostTime: uptime,
  _CVGetHostClockFrequency: () => doubleWide(TICKS_PER_SECOND),
  _CVGetHostClockMinimumTimeDelta: () => 1,
};
