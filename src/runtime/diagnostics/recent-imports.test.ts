import { expect, test } from "vite-plus/test";
import { RecentImports } from "./recent-imports";

test("the last twelve call sites are listed oldest first", () => {
  const recent = new RecentImports();
  expect(recent.snapshot()).toEqual([]);
  recent.record(1, "_malloc", 0x1000, 7);
  recent.record(1, "_malloc", 0x1000, 7);
  recent.record(1, "_malloc", 0x1004, 7);
  expect(recent.snapshot()).toEqual(["_malloc ← 0x1000 (thread 7)", "_malloc ← 0x1004 (thread 7)"]);
  for (let call = 0; call < 13; call++) recent.record(2, "_free", call, 7);
  const listed = recent.snapshot();
  expect(listed).toHaveLength(12);
  expect(listed[0]).toBe("_free ← 0x1 (thread 7)");
  expect(listed.at(-1)).toBe("_free ← 0xc (thread 7)");
});
