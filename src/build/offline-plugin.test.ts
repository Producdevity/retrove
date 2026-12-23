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
    "assets/player-1.js": { type: "chunk", name: "player", imports: ["assets/colors-1.js"] },
    "assets/speech-1.js": { type: "chunk", name: "speech", isDynamicEntry: true },
    "assets/colors-1.js": { type: "chunk", name: "colors" },
    "assets/framework-shapes-1.js": {
      ...{ type: "chunk", name: "shapes" },
      imports: ["assets/framework-lines-1.js"],
    },
    "assets/framework-lines-1.js": { type: "chunk", name: "lines" },
    "assets/framework-maps-1.js": {
      ...{ type: "chunk", name: "framework-maps", isDynamicEntry: true },
      imports: ["assets/colors-1.js", "assets/framework-shapes-1.js", "assets/player-1.js"],
    },
  });
  expect(files.shell).toEqual([
    "/assets/colors-1.js",
    "/assets/player-1.js",
    "/assets/speech-1.js",
    "/index.html",
  ]);
  expect(Object.keys(files.kept)).toEqual([...KEPT_FILES, "framework-maps.js"]);
  expect(files.kept["framework-maps.js"]).toEqual([
    "/assets/framework-maps-1.js",
    "/assets/framework-shapes-1.js",
    "/assets/framework-lines-1.js",
  ]);
  expect(files.kept["libcxx-armv7.bin"]).toEqual(["/assets/hashed-libcxx-armv7.bin"]);
});

test("a build without one of the kept files fails", () => {
  expect(() => offlineFiles({ "index.html": { type: "asset" } })).toThrow("The build lacks");
});

test("a build with a kept file that nothing asks for fails", () => {
  const stray = { "assets/framework-shapes-1.js": { type: "chunk", name: "shapes" } };
  expect(() => offlineFiles({ ...kept, ...stray })).toThrow("No framework loads");
});
