import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import { afterEach, test, vi } from "vite-plus/test";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";

// RETROVE_BENCH=1 npx vp test run tests/fault-checks-benchmark.test.mjs
// Prints how long each loop of tests/bench/fault-checks takes without and with fault checks.
const ROUNDS = 3;
const LIMIT = 600_000;
afterEach(() => vi.unstubAllGlobals());

async function run(checks) {
  const settings = { "retrove.faultChecks": checks };
  vi.stubGlobal("localStorage", { getItem: (key) => settings[key] ?? null, setItem() {}, removeItem() {} });
  const file = await readFile(new URL("./fixtures/fault-checks.ipa", import.meta.url));
  let output = "";
  await runGuest(await openIPA(new Blob([file])), {
    log: (text) => { output += text; },
    signal: AbortSignal.timeout(LIMIT),
  });
  return new Map([...output.matchAll(/(\w+) (\d+) ns/g)].map(([, name, ns]) => [name, Number(ns)]));
}

test.runIf(process.env.RETROVE_BENCH)("what fault checks cost", async () => {
  const best = { off: new Map(), on: new Map() };
  for (let round = 0; round < ROUNDS; round++)
    for (const checks of ["off", "on"])
      for (const [name, ns] of await run(checks))
        best[checks].set(name, Math.min(ns, best[checks].get(name) ?? Infinity));
  for (const [name, off] of best.off) {
    const on = best.on.get(name) ?? 0;
    process.stdout.write(`${name}: ${off} ns without, ${on} ns with checks (${((on / off - 1) * 100).toFixed(1)}%)\n`);
  }
}, LIMIT);
