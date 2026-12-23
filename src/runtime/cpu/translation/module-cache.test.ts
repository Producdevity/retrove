import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { stateLayout } from "./layout";
import { ModuleCache } from "./module-cache";
import { buildJob, CodeMemory } from "./translation-job";
import { TranslationDatabase } from "./translation-store";

beforeEach(() => {
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const job = (simd: boolean, faults = false) =>
  buildJob({
    functions: [{ start: 0, end: 8 }],
    entries: [],
    pages: [],
    layout: stateLayout(0, { arena: 0, mask: 0xffff }, { base: 0, start: 0, end: 0 }),
    stopPC: 1,
    code: undefined,
    cacheKey: "app/0",
    shared: false,
    simd,
    faults,
  });
// vqadd.u8 q0, q0, q1; bx lr
const words = Uint32Array.of(0xf3000052, 0xe12fff1e, 0, 0);

test("modules with and without SIMD are kept side by side", async () => {
  const database = new TranslationDatabase(new IDBFactory()),
    stored = vi.spyOn(database, "put"),
    cache = new ModuleCache(database, "1");
  const code = new CodeMemory();
  code.add({ start: 0, bytes: new Uint8Array(words.buffer) });
  const run = (simd: boolean, faults = false) =>
    cache.run(job(simd, faults), (address) => code.word(address));
  const first = [await run(true), await run(false)];
  await vi.waitFor(() => expect(stored.mock.settledResults).toHaveLength(2));
  const again = [await run(true), await run(false)];
  expect(first.map(({ cached }) => cached)).toEqual([false, false]);
  expect(again.map(({ cached }) => cached)).toEqual([true, true]);
  const wasm = (results: typeof first) => results.map(({ translation }) => [...translation.wasm]);
  expect(wasm(again)).toEqual(wasm(first));
  expect(wasm(again)[0]).not.toEqual(wasm(again)[1]);
  expect((await run(true, true)).cached).toBe(false);
});
