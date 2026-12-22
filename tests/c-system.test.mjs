import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vite-plus/test";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";

// The programs in tests/c-system, compiled for ARMv7 by tests/c-fixture.py. They print each check
// that fails and exit with the count.
const RUN_LIMIT = 60_000;
const LOGGED = [
  "engine <Error>: code 7%",
  "loader <Notice>: ready",
  "engine <Debug>: shown",
  "loader <Warning>: sent",
  "daemon <Warning>: open: No such file or directory",
];
afterEach(() => vi.unstubAllGlobals());

for (const cpu of ["own", "unicorn"])
  test(`libSystem calls behave as documented on the ${cpu} CPU`, async () => {
    vi.stubGlobal("localStorage", { getItem: (key) => (key === "retrove.cpu" ? cpu : null), setItem() {}, removeItem() {} });
    const file = await readFile(new URL("./fixtures/c-system.ipa", import.meta.url));
    let output = "";
    const logged = [];
    const result = await runGuest(await openIPA(new Blob([file])), {
      log: (text) => { output += text; },
      diagnostic: (_level, area, message) => { if (area === "guest-output") logged.push(message); },
      signal: AbortSignal.timeout(RUN_LIMIT),
    });
    assert.equal(output, "");
    assert.equal(result.exitStatus, 0);
    assert.deepEqual(logged, LOGGED);
  }, RUN_LIMIT);
