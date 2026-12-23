import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { afterEach, beforeAll, test, vi } from "vite-plus/test";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";
import { bundleNodeWorker, nodeExecutionPort } from "../src/runtime/cpu/worker/testing/node-port.ts";
import { configureWorkerThreads } from "../src/runtime/cpu/worker/worker-host.ts";

// The app fetches SQLite's code; tests read the build made for Node.
vi.mock("../web/vendor/sqlite3.mjs", () => import("../web/vendor/sqlite3-node.mjs"));

// The program in tests/managed-runtime, compiled for ARMv7 by tests/c-fixture.py: what Mono and the
// Boehm collector do with threads, signals and memory. It prints each check that fails.
const RUN_LIMIT = 60_000;
const CHECKS = /\w+\.c:\d+: [^\n]*/g;
const WORKER_SETTINGS = ["retrove.sharedMemory", "retrove.workerThreads"];
let bundle = "";
beforeAll(async () => {
  const core = new URL("../src/runtime/cpu/worker/serve-execution.ts", import.meta.url);
  bundle = await bundleNodeWorker(core, "serveExecution");
}, RUN_LIMIT);
afterEach(() => {
  vi.unstubAllGlobals();
  configureWorkerThreads({ place: () => false });
});

/** An audio output that plays in real time and keeps nothing. */
function silentOutput() {
  const began = performance.now();
  return {
    state: "running", sampleRate: 44_100, destination: {},
    get currentTime() { return (performance.now() - began) / 1000; },
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => ({ connect() {}, disconnect() {}, start() {}, stop() {} }),
  };
}

async function run(settings, name = "managed-runtime") {
  vi.stubGlobal("localStorage", { getItem: (key) => settings[key] ?? null, setItem() {}, removeItem() {} });
  const file = await readFile(new URL(`./fixtures/${name}.ipa`, import.meta.url));
  let output = "";
  const audio = silentOutput();
  const result = await runGuest(await openIPA(new Blob([file])), {
    audioContext: () => audio,
    log: (text) => { output += text; },
    signal: AbortSignal.timeout(RUN_LIMIT),
  });
  assert.deepEqual(output.match(CHECKS) ?? [], []);
  assert.equal(result.exitStatus, 0);
  return output;
}
/** The program in tests/shared-database, whose second run finds the database of the first. */
async function runDatabase(settings) {
  assert.doesNotMatch(await run(settings, "shared-database"), /found/);
  assert.match(await run(settings, "shared-database"), /found/);
}

for (const cpu of ["own", "unicorn"])
  test(`a managed runtime works with cooperative threads on the ${cpu} CPU`, async () => {
    await run({ "retrove.cpu": cpu });
  }, RUN_LIMIT);

for (const cpu of ["own", "unicorn"])
  test(`cooperative threads share a database on the ${cpu} CPU`, async () => {
    await runDatabase({ "retrove.cpu": cpu });
  }, RUN_LIMIT);

test("threads on execution workers share a database", async () => {
  vi.stubGlobal("crossOriginIsolated", true);
  let placed = 0;
  configureWorkerThreads({ place: () => (placed++, true), spawn: () => nodeExecutionPort(bundle) });
  await runDatabase(Object.fromEntries(WORKER_SETTINGS.map((name) => [name, "on"])));
  assert.ok(placed > 0);
}, RUN_LIMIT);

test("a managed runtime works with its threads on execution workers", async () => {
  vi.stubGlobal("crossOriginIsolated", true);
  let placed = 0;
  configureWorkerThreads({ place: () => (placed++, true), spawn: () => nodeExecutionPort(bundle) });
  await run(Object.fromEntries(WORKER_SETTINGS.map((name) => [name, "on"])));
  assert.ok(placed > 0);
}, RUN_LIMIT);
