import { expect, test } from "vite-plus/test";
import { contentModeGravity, layerGravityMode } from "./content-gravity";

// Measured on Apple's UIKit: each content mode and the gravity its layer reports.
const MEASURED: readonly (readonly [number, string])[] = [
  [0, "resize"],
  [1, "resizeAspect"],
  [2, "resizeAspectFill"],
  [4, "center"],
  [5, "bottom"],
  [6, "top"],
  [7, "left"],
  [8, "right"],
  [9, "bottomLeft"],
  [10, "bottomRight"],
  [11, "topLeft"],
  [12, "topRight"],
];
test("layer gravity is vertically flipped against the view content mode", () => {
  for (const [mode, gravity] of MEASURED) {
    expect(contentModeGravity(mode)).toBe(gravity);
    expect(layerGravityMode(gravity)).toBe(mode);
  }
  expect(() => layerGravityMode("middle")).toThrow("Unsupported");
});
