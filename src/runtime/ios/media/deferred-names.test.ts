import { expect, test } from "vite-plus/test";
import { QUEUE_NAMES } from "./deferred-names";
import { mediaParts } from "./media-functions";
import { queueFunctions } from "./queues/index";
import { inertHost } from "./testing/test-host";

test("the names known at start are the functions that the code loaded later provides", () => {
  const parts = mediaParts(inertHost());
  const sorted = (names: readonly string[]) => names.toSorted();
  const provided = (functions: object) => sorted(Object.keys(functions));
  expect(sorted(QUEUE_NAMES)).toEqual(provided(queueFunctions(parts)));
});
