import { expect, test } from "vite-plus/test";
import { chunkName, type ModuleGraph } from "./chunks";

/** Static imports as [importer, imported]; the pages and `lazy` modules start files of their own. */
function graph(
  imports: readonly (readonly [string, string])[],
  lazy: readonly string[],
): ModuleGraph {
  return {
    getModuleInfo: (id) => ({
      isEntry: id.endsWith(".html"),
      importers: imports.filter(([, imported]) => imported === id).map(([importer]) => importer),
      dynamicImporters: lazy.includes(id) ? ["/src/runtime/ios/frameworks/catalog.ts"] : [],
    }),
  };
}
const MAPS = "/src/mapkit/framework-mapkit.ts",
  PDF = "/src/pdf/framework-pdf.ts",
  INSPECTOR = "/src/inspector.ts";
const modules = graph(
  [
    ["/player.html", "/src/player/main.ts"],
    ["/index.html", "/src/library/ui/main.ts"],
    ["/src/player/main.ts", "/src/runtime.ts"],
    ["/src/runtime.ts", "/src/layers.ts"],
    ["/src/runtime.ts", "/src/archive.ts"],
    ["/src/runtime.ts", "/src/colors.ts"],
    ["/src/library/ui/main.ts", "/src/colors.ts"],
    [INSPECTOR, "/src/archive.ts"],
    [MAPS, "/src/layers.ts"],
    [MAPS, "/src/fonts.ts"],
    [PDF, "/src/fonts.ts"],
    [PDF, "/src/pages.ts"],
  ],
  [MAPS, PDF, INSPECTOR],
);

test("the player has what only it and frameworks use in one file", () => {
  for (const id of ["/src/player/main.ts", "/src/runtime.ts", "/src/layers.ts"])
    expect(chunkName(id, modules)).toBe("runtime");
  expect(chunkName("/src/runtime/ios/frameworks/helpers.ts", modules)).toBe("runtime");
});
test("what other pages use, or parts they load, stays out of it", () => {
  for (const id of ["/src/colors.ts", "/src/archive.ts", "/src/library/ui/main.ts"])
    expect(chunkName(id, modules)).toBeNull();
});
test("what only frameworks share is a file that is kept on first use", () => {
  expect(chunkName("/src/fonts.ts", modules)).toBe("framework-mapkit-pdf");
  expect(chunkName("/src/pages.ts", modules)).toBeNull();
});
