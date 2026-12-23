import { expect, test } from "vite-plus/test";
import { downloadedFirst, nameLoneChunks, PlayerScript } from "./chunk-plugin";

test("chunks are downloaded before they are imported", () => {
  const code = downloadedFirst("export const __vitePreload = function preload() {}");
  expect(code).toContain("const loadNow = function preload() {}");
  expect(code).toContain("export const __vitePreload = (load, files, importer) =>");
  expect(() => downloadedFirst("export const other = 1")).toThrow("another way");
});

test("another page keeps the chunks of the player and does not run them", () => {
  const code = downloadedFirst("export const __vitePreload = 1");
  expect(code).toContain("downloadChunks(addresses).then(() => loadNow(load, files, importer))");
  expect(code).toContain(": keepChunks(addresses)");
});

test("an import of a single file names that file", () => {
  expect(
    nameLoneChunks("l(async()=>{let{a:e}=await import(`./q-1.js`);return{a:e}},[])", "assets/"),
  ).toBe('l(async()=>{let{a:e}=await import(`./q-1.js`);return{a:e}},["assets/q-1.js"])');
  const complete = "l(()=>import(`./a.js`),m([0,1]))";
  expect(nameLoneChunks(complete, "assets/")).toBe(complete);
});

test("the player's script holds what no other page ever needs", () => {
  const atStart: Readonly<Record<string, readonly string[]>> = {
      player: ["runtime", "shared", "archive"],
      runtime: ["deep"],
      library: ["shared"],
      importer: ["archive"],
    },
    onDemand: Readonly<Record<string, readonly string[]>> = {
      runtime: ["optional"],
      library: ["importer"],
    },
    script = new PlayerScript();
  script.find(
    "player",
    ["library"],
    (id) => atStart[id] ?? [],
    (id) => onDemand[id] ?? [],
  );
  const modules = ["player", "runtime", "deep", "shared", "library", "archive", "optional"];
  expect(modules.filter(script.has)).toEqual(["player", "runtime", "deep"]);
});
