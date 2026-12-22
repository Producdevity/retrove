import { expect, test } from "vite-plus/test";
import type { BrowserPad } from "./browser-pads";
import { used } from "./standard-layout";

const pad = (axes: number[], ...pressed: number[]): BrowserPad => ({
  index: 0,
  id: "Pad",
  mapping: "standard",
  axes,
  buttons: Array.from({ length: 17 }, (_, index) => {
    const down = pressed.includes(index);
    return { pressed: down, value: Number(down) };
  }),
});

test("a controller is used when something on it changes, not while it stays as it is", () => {
  const counted: number[] = [];
  expect(used(pad([0.12, 0, 0, 0], 3), counted)).toBe(false);
  for (const drift of [0.12, 0.15, 0.09, 0.12])
    expect(used(pad([drift, 0, 0, 0], 3), counted)).toBe(false);
  expect(used(pad([0.12, 0, 0, 0]), counted)).toBe(true);
  expect(used(pad([0.12, 0, 0, 0]), counted)).toBe(false);
  expect(used(pad([0.12, 0, 0, 0], 16), counted)).toBe(true);
  expect(used(pad([0.12, 0, 0, -0.5], 16), counted)).toBe(true);
  expect(used(pad([0.12, 0, 0, -0.5], 16), counted)).toBe(false);
});

test("a stick that moves slowly counts once it has come far enough", () => {
  const counted: number[] = [];
  const uses = Array.from({ length: 41 }, (_, step) =>
    used(pad([step * 0.02, 0, 0, 0]), counted),
  ).filter(Boolean);
  expect(uses.length).toBeGreaterThanOrEqual(6);
  expect(uses.length).toBeLessThanOrEqual(8);
});
