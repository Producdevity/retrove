import { expect, test } from "vite-plus/test";
import { Gauge, Gauges } from "../../runtime/diagnostics/gauges";
import { OverlayItem, parseItems } from "./items";
import { overlayText } from "./text";

const figures = {
  ...{ fps: 29.8, cpu: 41.6, frames: [30, 40], peak: 3 * 1_048_576, heap: undefined },
  ...{ warnings: 2, errors: 1, latest: "[files] Save failed" },
};
test("stored items keep only known ones, and no choice means the defaults", () => {
  expect([...parseItems("graph,unknown,fps")]).toEqual([OverlayItem.Graph, OverlayItem.Fps]);
  expect(parseItems("").size).toBe(0);
  expect(parseItems(null).has(OverlayItem.Fps)).toBe(true);
  expect(parseItems(null).has(OverlayItem.Warnings)).toBe(false);
});
test("the overlay has the lines of the chosen items only", () => {
  const gauges = new Gauges();
  gauges.set(Gauge.WasmMemoryBytes, 2 * 1_048_576);
  gauges.set(Gauge.GuestThreads, 4);
  const lines = (...items: OverlayItem[]) =>
    overlayText(new Set(items), gauges, figures).split("\n");
  expect(lines(OverlayItem.Fps)).toEqual(["FPS          29.8"]);
  expect(lines(OverlayItem.Graph)).toEqual([""]);
  expect(lines(OverlayItem.Warnings)).toEqual(["Warnings 2  errors 1", "[files] Save failed"]);
  expect(lines(OverlayItem.Memory, OverlayItem.FrameTime, OverlayItem.Cpu)).toEqual([
    "Frame     35.0 ms  slowest 40.0 ms",
    "Game CPU      42%  threads 4",
    "Memory     2.0 MB  peak 3.0 MB",
  ]);
});
