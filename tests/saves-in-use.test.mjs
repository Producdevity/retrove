import { readFile } from "node:fs/promises";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { openIPA } from "../src/runtime/ios/package/ipa.ts";
import { runGuest } from "../src/runtime/ios/runtime/runtime.ts";
import { LET_GO_LIMIT_MS } from "../src/runtime/storage/cache-right.ts";
import { SaveDatabase } from "../src/runtime/storage/names.ts";
import { SavesInUse } from "../src/runtime/storage/saves-in-use.ts";

afterEach(() => { vi.unstubAllGlobals(); });

/** A small app whose saves another tab, which reacts to nothing, still keeps. */
async function blocked() {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const ipa = await openIPA(new Blob([await readFile(new URL("./fixtures/smoke.ipa", import.meta.url))]));
  const namespace = ipa.info?.CFBundleIdentifier ?? ipa.bundlePath;
  let end, held;
  await new Promise((ready) => {
    held = navigator.locks.request(SaveDatabase.CachePrefix + namespace, () => {
      ready();
      return new Promise((resolve) => (end = resolve));
    });
  });
  const waiting = async () => (await navigator.locks.query()).pending.some(({ name }) => name === SaveDatabase.CachePrefix + namespace);
  return { ipa, namespace, waiting, end: async () => { end(); await held; } };
}

test("a game whose saves a frozen tab keeps does not start, and starts once the tab is gone", async () => {
  const { ipa, end } = await blocked(), phases = [], { setTimeout: later } = globalThis;
  vi.stubGlobal("setTimeout", (run, ms, ...args) => later(run, ms === LET_GO_LIMIT_MS ? 20 : ms, ...args));
  const report = (state) => phases.push(state.phase);
  await expect(runGuest(ipa, { report })).rejects.toBeInstanceOf(SavesInUse);
  expect(phases.some((phase) => phase.startsWith("Application entry"))).toBe(false);
  await end();
  await runGuest(ipa, { report }).catch(() => undefined);
  expect(phases.some((phase) => phase.startsWith("Application entry"))).toBe(true);
});

test("leaving a game that waits for its saves does not take the whole wait", async () => {
  const { ipa, waiting, end } = await blocked(), leave = new AbortController(), reason = new Error("Left");
  const ended = expect(runGuest(ipa, { signal: leave.signal })).rejects.toBe(reason);
  await vi.waitFor(async () => expect(await waiting()).toBe(true), { timeout: 3000 });
  const left = performance.now();
  leave.abort(reason);
  await ended;
  expect(performance.now() - left).toBeLessThan(1000);
  await end();
});
