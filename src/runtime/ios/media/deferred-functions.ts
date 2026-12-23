import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { deferredFunctions } from "../objc/deferred";
import { CLOCK_NAMES, DATA_NAMES, QUEUE_NAMES, TAP_NAMES } from "./deferred-names";
import type { MediaParts } from "./media-functions";

/** The functions few games use, whose code is downloaded with the first call. */
export const deferredMediaFunctions = (
  parts: MediaParts,
): Record<string, CoreFoundationFunction> => ({
  ...deferredFunctions(QUEUE_NAMES, async () =>
    (await import("./queues/index")).queueFunctions(parts),
  ),
  ...deferredFunctions(CLOCK_NAMES, async () =>
    (await import("./clocks/index")).allClockFunctions(parts.host, await parts.clocks.get()),
  ),
  ...deferredFunctions(DATA_NAMES, async () =>
    (await import("./data-functions")).dataFunctions(parts),
  ),
  ...deferredFunctions(TAP_NAMES, async () =>
    (await import("./taps/tap-functions")).tapFunctions(parts.host, await parts.taps.get()),
  ),
});
