import { expect, test } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";

const FENCE = 0x9117;
const STATUS = 0x9114;
const Wait = { Already: 0x911a, Expired: 0x911b, Satisfied: 0x911c, Failed: 0x911d } as const;
const ANY = 0x8c2f;
const CONSERVATIVE = 0x8d6a;
const Query = { Current: 0x8865, Result: 0x8866, Available: 0x8867 } as const;

/** A driver whose GPU finishes when the test says so. */
function gpu(webgl2 = true) {
  const state = { finished: false, passed: true };
  const x = guestDriver({
    webgl2,
    answers: {
      fenceSync: () => ({}),
      getSyncParameter: () => (state.finished ? "SIGNALED" : "UNSIGNALED"),
      getQueryParameter: (_query, name) =>
        name === "QUERY_RESULT_AVAILABLE" ? state.finished : state.passed,
    },
  });
  return { ...x, state };
}

test("the first look at a fence never waits, and a repeated one waits a single turn", async () => {
  const x = gpu(),
    fence = Number(x.call("FenceSyncAPPLE", FENCE, 0));
  expect(x.call("IsSyncAPPLE", fence)).toBe(1);
  expect(x.call("ClientWaitSyncAPPLE", fence, 0, 0, 0)).toBe(Wait.Expired);
  const second = x.call("ClientWaitSyncAPPLE", fence, 0, 0, 0);
  expect(second).toBeInstanceOf(Promise);
  expect(await second).toBe(Wait.Expired);
  x.state.finished = true;
  expect(x.call("ClientWaitSyncAPPLE", fence, 0, 0, 0)).toBe(Wait.Already);
  const asked = x.driver("getSyncParameter").length;
  expect(x.integers("GetSyncivAPPLE", [fence, STATUS, 1, 0])).toEqual([0x9119]);
  expect(x.driver("getSyncParameter")).toHaveLength(asked);
});

test("glClientWaitSyncAPPLE flushes, then waits until the fence or the timeout", async () => {
  const x = gpu(),
    fence = Number(x.call("FenceSyncAPPLE", FENCE, 0));
  expect(await x.call("ClientWaitSyncAPPLE", fence, 1, 1_000_000, 0)).toBe(Wait.Expired);
  expect(x.driver("flush")).toHaveLength(1);
  const waiting = x.call("ClientWaitSyncAPPLE", fence, 0, 0, 100);
  x.state.finished = true;
  expect(await waiting).toBe(Wait.Satisfied);
});

test("glWaitSyncAPPLE and the sync queries check their arguments", () => {
  const x = gpu(),
    fence = Number(x.call("FenceSyncAPPLE", FENCE, 0));
  x.call("WaitSyncAPPLE", fence, 0, 0xffffffff, 0xffffffff);
  x.call("DeleteSyncAPPLE", 0);
  expect(x.error()).toBe(0);
  const errors = (name: string, ...args: number[]) => (x.call(name, ...args), x.error());
  expect(errors("WaitSyncAPPLE", fence, 0, 5, 0)).toBe(Gles.InvalidValue);
  expect(errors("FenceSyncAPPLE", 1, 0)).toBe(Gles.InvalidEnum);
  expect(errors("FenceSyncAPPLE", FENCE, 1)).toBe(Gles.InvalidValue);
  expect(errors("GetSyncivAPPLE", fence, 1, 1, 0, 64)).toBe(Gles.InvalidEnum);
  expect(errors("DeleteSyncAPPLE", 999)).toBe(Gles.InvalidValue);
  expect(x.call("ClientWaitSyncAPPLE", 999, 0, 0, 0)).toBe(Wait.Failed);
  expect(x.error()).toBe(Gles.InvalidValue);
  x.call("DeleteSyncAPPLE", fence);
  expect(x.call("IsSyncAPPLE", fence)).toBe(0);
});

test("an occlusion query answers at once while the result is open, and its result waits", async () => {
  const x = gpu(),
    query = x.generate("QueriesEXT");
  expect(x.call("IsQueryEXT", query)).toBe(0);
  x.call("BeginQueryEXT", ANY, query);
  expect(x.integers("GetQueryivEXT", [ANY, Query.Current])).toEqual([query]);
  expect(x.integers("GetQueryivEXT", [CONSERVATIVE, Query.Current])).toEqual([0]);
  x.call("GetQueryObjectuivEXT", query, Query.Result, 64);
  expect(x.error()).toBe(Gles.InvalidOperation);
  x.call("EndQueryEXT", ANY);
  expect(x.call("IsQueryEXT", query)).toBe(1);
  expect(x.integers("GetQueryObjectuivEXT", [query, Query.Available])).toEqual([0]);
  const pending = x.call("GetQueryObjectuivEXT", query, Query.Result, 64);
  x.state.finished = true;
  await pending;
  expect(x.view.getUint32(64, true)).toBe(1);
  expect(x.integers("GetQueryObjectuivEXT", [query, Query.Available])).toEqual([1]);
  expect(x.error()).toBe(0);
});

test("one occlusion query runs at a time, on the target it first had", () => {
  const x = gpu(),
    [first, second] = [x.generate("QueriesEXT"), x.generate("QueriesEXT")];
  const errors = (name: string, ...args: number[]) => (x.call(name, ...args), x.error());
  expect(errors("BeginQueryEXT", 1, first)).toBe(Gles.InvalidEnum);
  expect(errors("BeginQueryEXT", ANY, 0)).toBe(Gles.InvalidOperation);
  expect(errors("EndQueryEXT", ANY)).toBe(Gles.InvalidOperation);
  expect(errors("BeginQueryEXT", ANY, first)).toBe(0);
  expect(errors("BeginQueryEXT", CONSERVATIVE, second)).toBe(Gles.InvalidOperation);
  expect(errors("EndQueryEXT", ANY)).toBe(0);
  expect(errors("BeginQueryEXT", CONSERVATIVE, first)).toBe(Gles.InvalidOperation);
});

test("without WebGL 2 there are no fences or queries, and the calls are GL errors", () => {
  const x = gpu(false);
  expect(x.call("FenceSyncAPPLE", FENCE, 0)).toBe(0);
  expect(x.error()).toBe(Gles.InvalidOperation);
  x.call("GenQueriesEXT", 1, 64);
  expect(x.error()).toBe(Gles.InvalidOperation);
});
