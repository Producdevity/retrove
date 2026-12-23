import { expect, test } from "vite-plus/test";
import { dispatchHarness } from "./dispatch-harness";

test("host objects recognize timer sources and own them", async () => {
  const h = dispatchHarness(),
    timers = h.dispatch.sourceTimers,
    type = h.data("__dispatch_source_type_timer");
  const source = Number(await h.call("_dispatch_source_create", type, 0, 0, h.mainQueue()));
  expect(timers.isTimer(source)).toBe(true);
  expect(timers.isTimer(h.mainQueue())).toBe(false);
  timers.retain(source);
  await h.call("_dispatch_release", source);
  expect(timers.isTimer(source)).toBe(true);
  await h.call("_dispatch_resume", source);
  await h.call("_dispatch_source_cancel", source);
  expect(timers.isTimer(source)).toBe(false);
  await timers.release(source);
  expect(timers.isTimer(source)).toBe(false);
});
