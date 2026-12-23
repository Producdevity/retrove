import { expect, test } from "vite-plus/test";
import { CodeWindows } from "./code-windows";

const First = 0x1001,
  Second = 0x2001,
  Slot = 4;

/** A translation from `start` that can run the instruction there. */
const translated = (start: number) => ({
  ...{ start, end: start + 1, exportName: "", labelAddress: 0 },
  labels: Int32Array.of(0),
  exits: [],
});

test("a window in the table slot of a dropped one is known by what it runs itself", () => {
  const entries = new Map<number, number>(),
    windows = new CodeWindows((pc) => entries.get(pc) ?? 0);
  const install = (start: number): void => {
    entries.set(start, Slot + 1);
    windows.record({ start, end: start + 1 }, [start], Slot + 1, translated(start));
  };
  install(First);
  expect(windows.runs(First)).toBe(true);
  entries.clear();
  windows.dropped([Slot]);
  expect(windows.has(First)).toBe(false);
  install(Second);
  expect(windows.runs(Second)).toBe(true);
  // Other code in that slot now covers the first window's start too.
  entries.set(First, Slot + 1);
  expect(windows.has(First)).toBe(false);
});
