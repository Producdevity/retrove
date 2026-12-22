import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vite-plus/test";
import { fetchShipped } from "../src/runtime/cxx/library/shipped-files.ts";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";

// The programs in tests/cxx, compiled for ARMv7 against the libraries' real headers by
// tests/cxx-fixture.py. The expected text is what the same sources print when g++ builds them
// natively, with stdout unbuffered and stderr merged into it.
const RUN_LIMIT = 60_000;
const read = (path) => readFile(new URL(path, import.meta.url));

async function run(name) {
  let output = "";
  const ipa = await openIPA(new Blob([await read(`./fixtures/cxx-${name}.ipa`)]));
  const result = runGuest(ipa, {
    log: (text) => { output += text; },
    diagnostic: () => {},
    signal: AbortSignal.timeout(RUN_LIMIT),
  });
  return { result: await result.catch((error) => error), output: () => output };
}
async function expected(library) {
  const parts = await Promise.all([read("./cxx/expected.txt"), read(`./cxx/expected-${library}.txt`)]);
  return parts.join("");
}
beforeEach(() => vi.stubGlobal("fetch", fetchShipped));
afterEach(() => vi.unstubAllGlobals());

for (const cpu of ["own", "unicorn"])
  for (const [name, library] of [["libstdcxx", "gnu"], ["libcxx", "libcxx"]])
    test(`strings, streams, locales, containers and exceptions of ${name} match a native build on the ${cpu} CPU`, async () => {
      vi.stubGlobal("localStorage", { getItem: (key) => (key === "retrove.cpu" ? cpu : null), setItem() {}, removeItem() {} });
      const { result, output } = await run(name);
      assert.equal(output(), await expected(library));
      assert.equal(result.exitStatus, 0);
    }, RUN_LIMIT);

test("the library calls the app's own operator new, and an uncaught exception its terminate handler", async () => {
  const { result, output } = await run("replacing");
  assert.equal(output(), "copy.size() = 251\nallocations > 0 = 1\nallocations == releases = 1\nterminate handler\n");
  assert.match(result.message, /Uncaught guest C\+\+ exception of type Ss/);
});

test("a failed download stops the app before it runs and does not spoil the next start", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const failed = await run("libstdcxx");
  assert.equal(failed.result.name, "DownloadError");
  assert.match(failed.result.message, /^Could not download the C\+\+ library this app needs\. Check your connection/);
  assert.equal(failed.output(), "");
  vi.stubGlobal("fetch", fetchShipped);
  const { result } = await run("libstdcxx");
  assert.equal(result.exitStatus, 0);
}, RUN_LIMIT);
