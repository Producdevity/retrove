import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vite-plus/test";
import { fetchShipped } from "../src/runtime/cxx/library/shipped-files.ts";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";

// The programs in tests/c-libraries, compiled for ARMv7 against the upstream headers by
// tests/c-fixture.py. The expected text is what the same sources print in a native build.
const RUN_LIMIT = 60_000;
const read = (path) => readFile(new URL(path, import.meta.url));

async function run(name) {
  let output = "";
  const loaded = [];
  const ipa = await openIPA(new Blob([await read(`./fixtures/c-${name}.ipa`)]));
  const result = await runGuest(ipa, {
    log: (text) => { output += text; },
    diagnostic: (_level, _area, message) => { if (message.startsWith("Loading lib")) loaded.push(message); },
    signal: AbortSignal.timeout(RUN_LIMIT),
  });
  return { result, output, loaded };
}
beforeEach(() => vi.stubGlobal("fetch", fetchShipped));
afterEach(() => vi.unstubAllGlobals());

for (const cpu of ["own", "unicorn"])
  for (const name of ["libxml2", "libbz2"])
    test(`${name} gives the results of a native build on the ${cpu} CPU`, async () => {
      vi.stubGlobal("localStorage", { getItem: (key) => (key === "retrove.cpu" ? cpu : null), setItem() {}, removeItem() {} });
      const { result, output, loaded } = await run(name);
      assert.equal(output, (await read(`./c-libraries/expected-${name}.txt`)).toString());
      assert.equal(result.exitStatus, 0);
      assert.deepEqual(loaded, [`Loading ${name}`]);
    }, RUN_LIMIT);

test("a failed download names the library", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  await assert.rejects(run("libxml2"), /^DownloadError: Could not download the XML library this app needs\./);
});
