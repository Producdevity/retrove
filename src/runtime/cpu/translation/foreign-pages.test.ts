import { expect, test } from "vite-plus/test";
import { ForeignPages } from "./foreign-pages";
import { ForeignProbes } from "./translate";

test("a removed page's position is used again, so pages come and go without filling the probes", () => {
  const view = new DataView(new ArrayBuffer(ForeignPages.bytes)),
    table = new ForeignPages(0, () => view);
  for (let round = 0; round < 2 * ForeignProbes; round++) {
    const page = 100 + round;
    expect(table.set(page, round)).toBe(true);
    expect(table.entry(page)).toBe(round + 1);
    expect(table.remove(page)).toBe(true);
    expect(table.entry(page)).toBe(0);
  }
  for (let page = 100; page < 100 + ForeignProbes; page++) expect(table.set(page, page)).toBe(true);
  expect(table.set(100, 7)).toBe(true);
  expect(table.entry(100)).toBe(8);
});
