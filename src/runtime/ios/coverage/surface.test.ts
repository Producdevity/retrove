import { readFile } from "node:fs/promises";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { openIPA } from "../package/ipa";
import { parseReference, type ApiReference } from "./api";
import { fetchShipped } from "../../cxx/library/shipped-files";
import { libraryExports, runtimeSurface } from "./surface";

const SMOKE = new URL("../../../../tests/fixtures/smoke.ipa", import.meta.url);

async function reference(): Promise<ApiReference> {
  const text = await readFile(new URL("./ios-api.json", import.meta.url), "utf8");
  return parseReference(JSON.parse(text));
}

afterEach(() => vi.unstubAllGlobals());

// Run `vp test -u src/runtime/ios/coverage` after adding or removing an API.
test("the published API list matches what the runtime implements", async () => {
  vi.stubGlobal("fetch", fetchShipped);
  const { frameworks } = await reference();
  const ipa = await openIPA(new Blob([await readFile(SMOKE)]));
  const surface = await runtimeSurface(ipa, [
    ...frameworks.flatMap(({ functions, constants }) =>
      [...functions, ...constants].map((name) => `_${name}`),
    ),
  ]);
  const classes = Object.fromEntries(
    surface.classes
      .toSorted((left, right) => (left.name < right.name ? -1 : 1))
      .map((entry) => [
        entry.name,
        {
          parent: entry.parent,
          instance: entry.instance.join(" "),
          class: entry.class.join(" "),
        },
      ]),
  );
  const libraries = Object.fromEntries(
    [...(await libraryExports())].map(([name, symbols]) => [name, symbols.join(" ")]),
  );
  const contents = { symbols: surface.symbols.join(" "), classes, libraries };
  const text = JSON.stringify(contents, null, 2);
  await expect(`${text}\n`).toMatchFileSnapshot("./implemented-api.json");
});
