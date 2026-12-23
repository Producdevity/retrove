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

async function run(name, { warnings = [], signal = AbortSignal.timeout(RUN_LIMIT) } = {}) {
  let output = "";
  const loaded = [];
  const ipa = await openIPA(new Blob([await read(`./fixtures/c-${name}.ipa`)]));
  const result = await runGuest(ipa, {
    log: (text) => { output += text; },
    diagnostic: (level, _area, message, detail) => {
      if (message.startsWith("Loading lib")) loaded.push(message);
      if (level === "warn") warnings.push([message, detail]);
    },
    signal,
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

test("an app starts without a library that cannot be downloaded and fails at its first call", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const warnings = [];
  await assert.rejects(run("libxml2", { warnings }), /Invalid instruction fetch \(unmapped\) \[_xmlCheckVersion\]/);
  assert.deepEqual(warnings, [["Starting without libxml2, whose functions fail", "DownloadError: Could not download the XML library this app needs. Check your connection, then try again."]]);
});

test("closing an app during the download of a library ends its start", async () => {
  const closing = new AbortController(), reason = new DOMException("App closed", "AbortError"), warnings = [];
  vi.stubGlobal("fetch", () => { closing.abort(reason); return Promise.reject(reason); });
  await assert.rejects(run("libxml2", { warnings, signal: closing.signal }), (error) => error === reason || error.name === "AbortError");
  assert.deepEqual(warnings, []);
});
