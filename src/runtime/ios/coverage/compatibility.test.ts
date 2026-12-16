import { expect, test } from "vite-plus/test";
import { parseReference, parseSurface } from "./api";
import { compatibility } from "./compatibility";
import { apiCoverage } from "./coverage";
import { percentage } from "./report";

const reference = parseReference({
  ios: "7.1",
  frameworks: [
    {
      name: "Foundation",
      group: "Core",
      classes: {
        NSObject: { parent: null, instance: "init", class: "alloc" },
        NSArray: { parent: "NSObject", instance: "count objectAtIndex: lastObject" },
      },
      functions: "NSLog",
      constants: "NSGenericException",
    },
    {
      name: "MapKit",
      group: "Device and apps",
      classes: {
        MKRoute: { parent: "NSObject", instance: "count distance" },
        NSArray: { instance: "mapItems" },
      },
    },
  ],
});
const surface = parseSurface({
  symbols: "_NSLog",
  classes: {
    NSObject: { parent: null, instance: "init", class: "alloc" },
    NSArray: { parent: "NSObject", instance: "count" },
  },
});
const usage = {
  libraries: ["/System/Library/Frameworks/Foundation.framework/Foundation"],
  classes: [],
  symbols: [],
  selectors: [],
};
const foundation = "/System/Library/Frameworks/Foundation.framework/Foundation";

test("coverage counts classes, methods, functions and constants", () => {
  const report = apiCoverage(reference, surface);
  const [core, maps] = report.frameworks;
  expect(core).toMatchObject({ name: "Foundation", implemented: 6, total: 9 });
  expect(maps).toMatchObject({ name: "MapKit", implemented: 0, total: 4 });
  expect(report).toMatchObject({ implemented: 6, total: 13 });
  expect(maps?.sections.map(({ kind, name, total }) => [kind, name, total])).toEqual([
    ["class", "MKRoute", 3],
    ["additions", "NSArray", 1],
  ]);
});

test("a method counts as implemented when a superclass provides it", () => {
  const inherits = parseSurface({
    symbols: "",
    classes: {
      NSObject: { parent: null, instance: "count", class: "" },
      NSArray: { parent: "NSObject" },
    },
  });
  const array = apiCoverage(reference, inherits).frameworks[0]?.sections.find(
    ({ name }) => name === "NSArray",
  );
  expect(array?.items.filter((item) => item.implemented).map((item) => item.name)).toEqual([
    "NSArray",
    "-count",
  ]);
});

test("only complete coverage reads as 100 percent", () => {
  expect(percentage({ implemented: 999, total: 1000 })).toBe(99);
  expect(percentage({ implemented: 1000, total: 1000 })).toBe(100);
  expect(percentage({ implemented: 0, total: 0 })).toBe(100);
});

test("a game is measured against the APIs it uses", () => {
  const result = compatibility(reference, surface, {
    ...usage,
    classes: [{ name: "NSArray", library: foundation, optional: false }],
    symbols: [
      { name: "_NSLog", library: foundation, optional: false },
      { name: "_NSGenericException", library: foundation, optional: true },
      { name: "_mystery", library: "/usr/lib/libSystem.B.dylib", optional: false },
    ],
    selectors: ["count", "lastObject", "gameDidEnd:"],
  });
  expect(result).toMatchObject({ implemented: 3, total: 6, unidentified: ["gameDidEnd:"] });
  expect(
    result.frameworks.map(({ name, implemented, total }) => [name, implemented, total]),
  ).toEqual([
    ["Foundation", 3, 5],
    ["C library", 0, 1],
  ]);
  const constants = result.frameworks[0]?.sections.find(({ kind }) => kind === "constants");
  expect(constants?.items).toEqual([
    { kind: "constant", name: "NSGenericException", implemented: false, optional: true },
  ]);
});

test("a method another class provides is reported for the class that lacks it", () => {
  const twoClasses = parseReference({
    ios: "7.1",
    frameworks: [
      {
        name: "UIKit",
        group: "Core",
        classes: {
          NSObject: { parent: null, instance: "init copy" },
          UIImageView: { parent: "NSObject", instance: "setImage:" },
          UIPasteboard: { parent: "NSObject", instance: "setImage:" },
        },
      },
    ],
  });
  const partial = parseSurface({
    symbols: "",
    classes: {
      NSObject: { parent: null, instance: "init" },
      UIImageView: { parent: "NSObject", instance: "setImage: copy" },
      UIPasteboard: { parent: "NSObject" },
    },
  });
  const uses = (...names: string[]) =>
    compatibility(twoClasses, partial, {
      ...usage,
      classes: names.map((name) => ({ name, library: foundation, optional: false })),
      selectors: ["setImage:", "copy", "init"],
    }).uncertain;
  expect(uses("UIImageView")).toEqual([]);
  expect(uses("UIImageView", "UIPasteboard")).toEqual([
    { name: "setImage:", classes: ["UIPasteboard"] },
  ]);
});

test("a selector is only attributed to frameworks the game links", () => {
  const selectors = ["distance"];
  expect(compatibility(reference, surface, { ...usage, selectors }).unidentified).toEqual(
    selectors,
  );
  const linked = compatibility(reference, surface, {
    ...usage,
    libraries: [foundation, "/System/Library/Frameworks/MapKit.framework/MapKit"],
    selectors,
  });
  expect(linked.frameworks.map(({ name, total }) => [name, total])).toEqual([["MapKit", 1]]);
});
