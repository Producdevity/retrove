import { expect, test } from "vite-plus/test";
import { apiReport, frameworkReport, section } from "../../../runtime/ios/coverage/report";
import { Filter, includesAny, search } from "./filter";
import { missingText } from "./missing-view";

const report = apiReport([
  frameworkReport("UIKit", "Core", [
    section("class", "UIView", [
      { kind: "class", name: "UIView", implemented: true },
      { kind: "method", name: "tintColor", implemented: false },
    ]),
    section("functions", "Functions", [
      { kind: "function", name: "UIGuidedAccessEnabled", implemented: false, optional: true },
    ]),
  ]),
  frameworkReport("OpenAL", "Audio", [
    section("functions", "Functions", [
      { kind: "function", name: "alGetError", implemented: true },
    ]),
  ]),
]);

test("the copied list names every missing API under its framework", () => {
  expect(
    missingText("Zippo", report, {
      unidentified: ["gameDidEnd:"],
      uncertain: [{ name: "setImage:", classes: ["UIPasteboard"] }],
    }),
  ).toBe(
    `Zippo: 2 of 4 iOS APIs implemented

UIKit
- UIView tintColor
- UIGuidedAccessEnabled (optional)

Possibly missing
- setImage: (UIPasteboard)

Not in the public iOS API
- gameDidEnd:
`,
  );
});

test("filters and search narrow the report", () => {
  expect(report.frameworks.filter((each) => includesAny(Filter.Missing, each))).toHaveLength(1);
  expect(search(report, Filter.All, "uiview").map(({ item }) => item.name)).toEqual(["UIView"]);
  expect(search(report, Filter.Missing, "ui").map(({ item }) => item.name)).toEqual([
    "UIGuidedAccessEnabled",
  ]);
});
