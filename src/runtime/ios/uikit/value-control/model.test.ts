import { expect, test } from "vite-plus/test";
import { clampValue, stepValue, thumbLeft, valueAtCentre } from "./model";

const span = { minimum: 0, maximum: 10 };
test("a slider thumb maps both ways between value and position", () => {
  expect(thumbLeft(5, span, 0, 128, 28)).toBe(50);
  expect(valueAtCentre(64, span, 0, 128, 28)).toBe(5);
  expect(valueAtCentre(-20, span, 0, 128, 28)).toBe(0);
  expect(valueAtCentre(500, span, 0, 128, 28)).toBe(10);
  expect(clampValue(Number.NaN, span)).toBe(0);
});
test("a stepper clamps at its ends and wraps only when asked", () => {
  expect(stepValue(9.5, 1, 1, span, false)).toBe(10);
  expect(stepValue(10, 1, 1, span, false)).toBe(10);
  expect(stepValue(10, 1, 1, span, true)).toBe(0);
  expect(stepValue(0, -1, 1, span, true)).toBe(10);
  expect(stepValue(3, -1, 2, span, true)).toBe(1);
});
