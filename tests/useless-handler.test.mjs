import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vite-plus/test";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";

// The program in tests/useless-handler, compiled for ARMv7 by tests/c-fixture.py. Its handler of a
// wild jump just returns. iOS repeats the jump forever; here the run ends with the fault.
const RUN_LIMIT = 10_000;
afterEach(() => vi.unstubAllGlobals());

for (const cpu of ["own", "unicorn"])
  test(`a fault its handler never repairs is reported on the ${cpu} CPU`, async () => {
    vi.stubGlobal("localStorage", { getItem: (key) => (key === "retrove.cpu" ? cpu : null), setItem() {}, removeItem() {} });
    const file = await readFile(new URL("./fixtures/useless-handler.ipa", import.meta.url));
    let output = "";
    const run = runGuest(await openIPA(new Blob([file])), {
      log: (text) => { output += text; },
      signal: AbortSignal.timeout(RUN_LIMIT),
    });
    await assert.rejects(run, /Guest CPU fault at 0x7ffffff0\b[^]*fetch/);
    assert.doesNotMatch(output, /returned/);
  }, 2 * RUN_LIMIT);
