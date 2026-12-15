import { expect, test } from "vite-plus/test";
import { activeDuration, interpolate, pictureAt, progressAt, type Schedule } from "./progress";
import { ease, LINEAR } from "./timing-functions";

const schedule = (change: Partial<Schedule>): Schedule => ({
  duration: 1,
  speed: 1,
  repeatCount: 0,
  autoreverses: false,
  curve: LINEAR,
  ...change,
});

test("an animation ends where its last cycle ends", () => {
  expect(progressAt(schedule({}), 5)).toBe(1);
  expect(progressAt(schedule({ autoreverses: true }), 5)).toBe(0);
  expect(progressAt(schedule({ autoreverses: true }), 1.25)).toBe(0.75);
  expect(progressAt(schedule({ repeatCount: 2.5 }), 5)).toBe(0.5);
  expect(activeDuration(schedule({ repeatCount: 3, autoreverses: true, speed: 2 }))).toBe(3);
  expect(activeDuration(schedule({ speed: 0 }))).toBe(Infinity);
  expect(progressAt(schedule({ speed: 0 }), 5)).toBe(0);
});

test("key times place frames, and pictures change without blending", () => {
  expect(interpolate([0, 10, 20], [], 0.75)).toBe(15);
  expect(interpolate([0, 10, 20], [0, 0.8, 1], 0.4)).toBe(5);
  expect(pictureAt([1, 2, 3, 4], [], 0.49)).toBe(2);
  expect(pictureAt([1, 2, 3, 4], [], 1)).toBe(4);
  expect(pictureAt([1, 2], [0, 0.8], 0.7)).toBe(1);
});

test("timing curves follow cubic Béziers", () => {
  expect(ease([0.42, 0, 0.58, 1], 0.5)).toBeCloseTo(0.5, 5);
  expect(ease([0.42, 0, 1, 1], 0.5)).toBeLessThan(0.4);
  expect(ease([0, 0, 0.58, 1], 0.5)).toBeGreaterThan(0.6);
});
