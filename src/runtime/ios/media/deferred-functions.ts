import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { deferredFunctions } from "../objc/deferred";
import { QUEUE_NAMES } from "./deferred-names";
import type { MediaParts } from "./media-functions";

/** The functions few games use, whose code is downloaded with the first call. */
export const deferredMediaFunctions = (
  parts: MediaParts,
): Record<string, CoreFoundationFunction> => ({
  ...deferredFunctions(QUEUE_NAMES, async () =>
    (await import("./queues/index")).queueFunctions(parts),
  ),
});
