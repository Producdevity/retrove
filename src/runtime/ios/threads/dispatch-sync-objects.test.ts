import { expect, test } from "vite-plus/test";
import { DispatchGroup } from "./dispatch-group";
import { groupWait, DispatchSemaphore, TIMED_OUT } from "./dispatch-semaphore";
import { TimerSchedule } from "./dispatch-timer";
import { TIME_FOREVER } from "./delayed-blocks";

const clockAt = (now: { value: bigint }) => () => now.value;

test("a group notifies when its enters and leaves balance, and at once when empty", () => {
  const group = new DispatchGroup(1);
  const order: string[] = [];
  group.enter();
  group.enter();
  group.notify(() => order.push("notified"));
  group.leave();
  expect(order).toEqual([]);
  group.leave();
  expect(order).toEqual(["notified"]);
  group.notify(() => order.push("immediate"));
  expect(order).toEqual(["notified", "immediate"]);
  expect(() => group.leave()).toThrow("Unbalanced");
});

test("a group wait succeeds when empty, times out otherwise and ends once the group empties", () => {
  const now = { value: 100n };
  const group = new DispatchGroup(1);
  expect(groupWait(() => group.empty, 0n, clockAt(now))).toBe(0);
  group.enter();
  expect(groupWait(() => group.empty, 0n, clockAt(now))).toBe(TIMED_OUT);
  const poll = groupWait(() => group.empty, undefined, clockAt(now));
  if (typeof poll === "number") throw new Error("expected a blocking wait");
  expect(poll()).toBeUndefined();
  group.leave();
  expect(poll()).toBe(0);
  group.enter();
  const timed = groupWait(() => group.empty, 200n, clockAt(now));
  if (typeof timed === "number") throw new Error("expected a blocking wait");
  expect(timed()).toBeUndefined();
  now.value = 200n;
  expect(timed()).toBe(TIMED_OUT);
});

test("semaphore waiters wake in arrival order and a timed out wait gives up its place", () => {
  const now = { value: 0n };
  const clock = clockAt(now);
  const semaphore = new DispatchSemaphore(1, 1);
  expect(semaphore.wait(undefined, clock)).toBe(0);
  const first = semaphore.wait(undefined, clock),
    second = semaphore.wait(undefined, clock),
    giveUp = semaphore.wait(5n, clock);
  if (typeof first === "number" || typeof second === "number" || typeof giveUp === "number")
    throw new Error("expected blocking waits");
  expect(semaphore.wait(0n, clock)).toBe(TIMED_OUT);
  now.value = 5n;
  expect(giveUp()).toBe(TIMED_OUT);
  expect(first()).toBeUndefined();
  expect(semaphore.signal()).toBe(true);
  expect(first()).toBe(0);
  expect(second()).toBeUndefined();
  expect(semaphore.signal()).toBe(true);
  expect(second()).toBe(0);
  expect(semaphore.signal()).toBe(false);
  expect(semaphore.wait(undefined, clock)).toBe(0);
});

test("a timer expires every interval, counting the intervals it missed", () => {
  const timer = new TimerSchedule();
  expect(timer.expire(10n)).toBe(0);
  timer.arm(100n, 10n);
  expect(timer.expire(99n)).toBe(0);
  expect(timer.expire(100n)).toBe(1);
  expect(timer.due).toBe(110n);
  expect(timer.expire(135n)).toBe(3);
  expect(timer.due).toBe(140n);
  timer.disarm();
  expect(timer.expire(1000n)).toBe(0);
});

test("a timer with a forever interval fires once", () => {
  const timer = new TimerSchedule();
  timer.arm(50n, TIME_FOREVER);
  expect(timer.expire(60n)).toBe(1);
  expect(timer.due).toBeUndefined();
  expect(timer.expire(600n)).toBe(0);
});
