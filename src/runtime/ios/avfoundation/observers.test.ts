import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { BOUNDARY_POLL_MS, TimeObservers } from "./observers";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const FAKE = ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] as const;
beforeEach(() => void vi.useFakeTimers({ toFake: [...FAKE] }));
afterEach(() => void vi.useRealTimers());

function observers() {
  const clock = { now: 0 };
  return { clock, observers: new TimeObservers(() => clock.now) };
}

test("a periodic observer fires on start, on its interval and on stop", () => {
  const { clock, observers: set } = observers();
  const fired: number[] = [];
  set.addPeriodic(0.5, (seconds) => fired.push(seconds));
  set.started();
  expect(fired).toEqual([0]);
  clock.now = 0.5;
  vi.advanceTimersByTime(500);
  clock.now = 1;
  vi.advanceTimersByTime(500);
  set.stopped();
  expect(fired).toEqual([0, 0.5, 1, 1]);
  vi.advanceTimersByTime(2000);
  expect(fired).toHaveLength(4);
});

test("a periodic observer fires when playback jumps", () => {
  const { clock, observers: set } = observers();
  const fired: number[] = [];
  set.addPeriodic(1, (seconds) => fired.push(seconds));
  clock.now = 7;
  set.jumped();
  expect(fired).toEqual([7]);
});

test("a removed periodic observer stops firing", () => {
  const { observers: set } = observers();
  const fired: number[] = [];
  const id = set.addPeriodic(0.1, (seconds) => fired.push(seconds));
  set.started();
  expect(set.remove(id)).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(fired).toEqual([0]);
  expect(set.remove(id)).toBe(false);
});

test("a boundary observer fires once as playback crosses a time", () => {
  const { clock, observers: set } = observers();
  let count = 0;
  set.addBoundary([2, 4], () => count++);
  set.started();
  clock.now = 1.9;
  vi.advanceTimersByTime(BOUNDARY_POLL_MS);
  expect(count).toBe(0);
  clock.now = 2.1;
  vi.advanceTimersByTime(BOUNDARY_POLL_MS);
  expect(count).toBe(1);
  vi.advanceTimersByTime(BOUNDARY_POLL_MS);
  expect(count).toBe(1);
  clock.now = 4.5;
  vi.advanceTimersByTime(BOUNDARY_POLL_MS);
  expect(count).toBe(2);
});

test("a boundary observer ignores a backward jump and stays quiet while paused", () => {
  const { clock, observers: set } = observers();
  let count = 0;
  set.addBoundary([1], () => count++);
  set.started();
  clock.now = 5;
  set.jumped();
  vi.advanceTimersByTime(BOUNDARY_POLL_MS);
  expect(count).toBe(0);
  set.stopped();
  clock.now = 0;
  vi.advanceTimersByTime(1000);
  clock.now = 1.5;
  vi.advanceTimersByTime(1000);
  expect(count).toBe(0);
});

async function playing(x: Harness) {
  const pointer = Number(await x.callClass("AVPlayer", "playerWithURL:", x.bundleURL()));
  await x.settle();
  return pointer;
}

test("addPeriodicTimeObserver delivers CMTime values to its block on its queue", async () => {
  const x = setup();
  const pointer = await playing(x);
  const token = Number(
    await x.call(
      pointer,
      "addPeriodicTimeObserverForInterval:queue:usingBlock:",
      ...x.time(0.5),
      0x33,
      0x900,
    ),
  );
  expect(x.autoreleased).toContain(token);
  await x.call(pointer, "play");
  await x.settle();
  await x.settle();
  expect(x.invoked).toHaveLength(1);
  const [first] = x.invoked;
  expect(first).toMatchObject({ queue: 0x33, block: 0x900 + 0x10000 });
  expect(timeSeconds(readTime((i) => first?.args[i] ?? 0, 0))).toBe(0);
  x.videos[0]?.advance(0.5);
  await vi.advanceTimersByTimeAsync(500);
  await x.settle();
  const last = x.invoked.at(-1);
  expect(timeSeconds(readTime((i) => last?.args[i] ?? 0, 0))).toBeCloseTo(0.5);
});

test("removeTimeObserver: stops the callbacks", async () => {
  const x = setup();
  const pointer = await playing(x);
  const token = Number(
    await x.call(
      pointer,
      "addPeriodicTimeObserverForInterval:queue:usingBlock:",
      ...x.time(0.1),
      0,
      0x900,
    ),
  );
  await x.call(pointer, "removeTimeObserver:", token);
  await x.call(pointer, "play");
  await x.settle();
  await vi.advanceTimersByTimeAsync(1000);
  await x.settle();
  expect(x.invoked).toHaveLength(0);
});

test("addBoundaryTimeObserver fires its block with no arguments when time is crossed", async () => {
  const x = setup();
  const pointer = await playing(x);
  const times = x.array([x.timeValue(2)]);
  await x.call(pointer, "addBoundaryTimeObserverForTimes:queue:usingBlock:", times, 0, 0x910);
  await x.call(pointer, "play");
  await x.settle();
  x.videos[0]?.advance(2.5);
  await vi.advanceTimersByTimeAsync(BOUNDARY_POLL_MS);
  await x.settle();
  expect(x.invoked).toEqual([{ queue: 0, block: 0x910 + 0x10000, args: [] }]);
});
