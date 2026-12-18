import { expect, test } from "vite-plus/test";
import { initialOrientation, supportedOrientationMask } from "./screen";

test("initial orientation prefers the declared orientation, then the first supported one", () => {
  expect(
    initialOrientation({ UIInterfaceOrientation: "UIInterfaceOrientationLandscapeLeft" }),
  ).toBe(4);
  expect(
    initialOrientation({
      UISupportedInterfaceOrientations: ["UIInterfaceOrientationLandscapeRight"],
    }),
  ).toBe(3);
  expect(initialOrientation({ UIInterfaceOrientation: "constructor" })).toBe(1);
  expect(initialOrientation({})).toBe(1);
});

test("the supported orientation mask has one bit per declared orientation", () => {
  expect(supportedOrientationMask({})).toBe(2 | 8 | 16);
  expect(
    supportedOrientationMask({
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationLandscapeRight",
        "UIInterfaceOrientationLandscapeLeft",
        "bogus",
      ],
    }),
  ).toBe(8 | 16);
  expect(supportedOrientationMask({ UISupportedInterfaceOrientations: ["bogus"] })).toBe(
    2 | 8 | 16,
  );
});
