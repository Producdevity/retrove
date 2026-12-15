import { expect, test } from "vite-plus/test";
import { TapTracker } from "./tap-tracker";

const HERE = [100, 100] as const;

function tap(tracker: TapTracker, time: number, point: readonly [number, number] = HERE): boolean {
  tracker.begin(1, point, time);
  return tracker.end(1, point, time + 0.05);
}

test("one quick touch is a tap", () => {
  expect(tap(new TapTracker(), 1)).toBe(true);
});

test("a touch that is held or moves away is not a tap", () => {
  const held = new TapTracker();
  held.begin(1, HERE, 1);
  expect(held.end(1, HERE, 2)).toBe(false);

  const moved = new TapTracker();
  moved.begin(1, HERE, 1);
  moved.move(1, [200, 100]);
  expect(moved.end(1, HERE, 1.1)).toBe(false);
});

test("a double tap needs two taps close in time and place", () => {
  const tracker = new TapTracker();
  tracker.taps = 2;
  expect(tap(tracker, 1)).toBe(false);
  expect(tap(tracker, 1.2)).toBe(true);

  expect(tap(tracker, 5)).toBe(false);
  expect(tap(tracker, 6)).toBe(false);
  expect(tap(tracker, 6.2, [250, 100])).toBe(false);
});

test("a two-finger tap ends with the last finger and reports the middle", () => {
  const tracker = new TapTracker();
  tracker.touches = 2;
  expect(tap(tracker, 1)).toBe(false);
  tracker.begin(1, [100, 100], 2);
  tracker.begin(2, [200, 100], 2.02);
  expect(tracker.end(1, [100, 100], 2.1)).toBe(false);
  expect(tracker.end(2, [200, 100], 2.12)).toBe(true);
  expect(tracker.location()).toEqual([150, 100]);
});

test("an extra finger or a cancelled touch fails the tap, not the next one", () => {
  const tracker = new TapTracker();
  tracker.begin(1, HERE, 1);
  tracker.begin(2, HERE, 1);
  tracker.end(1, HERE, 1.05);
  expect(tracker.end(2, HERE, 1.06)).toBe(false);
  tracker.begin(1, HERE, 2);
  tracker.cancel(1);
  expect(tap(tracker, 3)).toBe(true);
});
