import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { deferredFunctions } from "../frameworks/deferred";
import type { HostResult } from "../objc/host";
import { CLOCK_NAMES, DATA_NAMES, QUEUE_NAMES, TAP_NAMES } from "./deferred-names";
import type { MediaParts } from "./media-functions";
import { offlineAnswer } from "./offline-answers";

/** The functions few games use, whose code is downloaded with the first call. */
export function deferredMediaFunctions(parts: MediaParts): Record<string, CoreFoundationFunction> {
  const { host } = parts;
  const functions = (
    names: readonly string[],
    load: () => Promise<Readonly<Record<string, CoreFoundationFunction>>>,
  ) =>
    deferredFunctions<HostResult>(
      names,
      { name: "a part of CoreMedia", load, offline: ({ message }) => host.warn(message) },
      (name, args) => offlineAnswer(host, name, args),
    );
  return {
    ...functions(QUEUE_NAMES, async () => (await import("./queues/index")).queueFunctions(parts)),
    ...functions(CLOCK_NAMES, async () =>
      (await import("./clocks/index")).allClockFunctions(host, await parts.clocks.get()),
    ),
    ...functions(DATA_NAMES, async () => (await import("./data-functions")).dataFunctions(parts)),
    ...functions(TAP_NAMES, async () =>
      (await import("./taps/tap-functions")).tapFunctions(host, await parts.taps.get()),
    ),
  };
}
