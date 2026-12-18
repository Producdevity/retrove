import { expect, test } from "vite-plus/test";
import { write32 } from "../../memory/guest-memory";
import { dispatchHarness } from "./dispatch-harness";

const ONCE_SIGNATURE = 0x30b1bcba;
const EINVAL = 22;

test("pthread_once runs the routine once and rejects uninitialized controls", async () => {
  const h = dispatchHarness();
  const control = h.string("\0\0\0\0\0\0\0\0");
  const routine = h.guestFunction();
  expect(await h.call("_pthread_once", control, routine)).toBe(EINVAL);
  write32(h.cpu, control, ONCE_SIGNATURE);
  expect(await h.call("_pthread_once", control, routine)).toBe(0);
  expect(await h.call("_pthread_once", control, routine)).toBe(0);
  expect(h.calls).toHaveLength(1);
  expect(h.calls[0]?.args).toEqual([0]);
});
