import { expect, test } from "vite-plus/test";
import { KEPT_FILES } from "../pwa/kept-files";
import { offlineFiles } from "./offline-plugin";

const kept = Object.fromEntries(
  KEPT_FILES.map((name) => [`assets/hashed-${name}`, { type: "asset", names: [name] }]),
);

test("the app shell leaves out the worker and the files kept on first use", () => {
  const files = offlineFiles({
    ...kept,
    "sw.js": { type: "chunk" },
    "index.html": { type: "asset", names: [] },
    "assets/player-1.js": {
      ...{ type: "chunk", name: "player", isEntry: true },
      imports: ["assets/colors-1.js"],
      dynamicImports: ["assets/framework-maps-1.js", "assets/speech-1.js"],
    },
    "assets/speech-1.js": { type: "chunk", name: "speech" },
    "assets/colors-1.js": { type: "chunk", name: "colors" },
    "assets/shapes-1.js": { type: "chunk", name: "shapes" },
    "assets/framework-maps-1.js": {
      ...{ type: "chunk", name: "framework-maps" },
      imports: ["assets/colors-1.js", "assets/shapes-1.js", "assets/player-1.js"],
    },
  });
  expect(files.shell).toEqual([
    "/assets/colors-1.js",
    "/assets/player-1.js",
    "/assets/speech-1.js",
    "/index.html",
  ]);
  expect(Object.keys(files.kept)).toEqual([...KEPT_FILES, "shapes.js", "framework-maps.js"]);
  expect(files.kept["libcxx-armv7.bin"]).toBe("/assets/hashed-libcxx-armv7.bin");
});

test("a build without one of the kept files fails", () => {
  expect(() => offlineFiles({ "index.html": { type: "asset" } })).toThrow("The build lacks");
});
