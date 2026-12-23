import { expect, test } from "vite-plus/test";
import { allClockFunctions } from "./clocks/index";
import { dataFunctions } from "./data-functions";
import { CLOCK_NAMES, DATA_NAMES, QUEUE_NAMES, TAP_NAMES } from "./deferred-names";
import { mediaParts } from "./media-functions";
import { queueFunctions } from "./queues/index";
import { tapFunctions } from "./taps/tap-functions";
import { inertHost } from "./testing/test-host";

test("the names known at start are the functions that the code loaded later provides", async () => {
  const parts = mediaParts(inertHost()),
    { host, clocks, taps } = parts;
  const sorted = (names: readonly string[]) => names.toSorted();
  const provided = (functions: object) => sorted(Object.keys(functions));
  expect(sorted(QUEUE_NAMES)).toEqual(provided(queueFunctions(parts)));
  expect(sorted(CLOCK_NAMES)).toEqual(provided(allClockFunctions(host, await clocks.get())));
  expect(sorted(DATA_NAMES)).toEqual(provided(dataFunctions(parts)));
  expect(sorted(TAP_NAMES)).toEqual(provided(tapFunctions(host, await taps.get())));
});
