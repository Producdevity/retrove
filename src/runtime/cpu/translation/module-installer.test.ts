import { expect, it } from "vite-plus/test";
import { CodeBudget } from "./code-budget";
import { FOREIGN_SLOTS } from "./foreign-pages";
import { GuestPages } from "./guest-pages";
import { LabelAreas } from "./label-areas";
import { PageBytes, stateLayout } from "./layout";
import { ModuleInstaller } from "./module-installer";
import { TableSlots } from "./table-slots";
import { emptyStatistics } from "./tier-statistics";
import { TierJobs } from "./tier-jobs";
import { runJob } from "./translation-job";
import { Translator } from "./translator";

const Span = 0x40000,
  MaxCode = 0x1000,
  MemoryPages = 160,
  Code = 0x10000,
  ADD_2 = 0xe2800002,
  RETURN = 0xe12fff1e;

function installer() {
  const memory = new WebAssembly.Memory({ initial: MemoryPages });
  let next = PageBytes;
  const heap = {
    get HEAPU8() {
      return new Uint8Array(memory.buffer);
    },
    _malloc(bytes: number) {
      const address = next;
      next += bytes;
      return address;
    },
    _free() {},
  };
  const pages = new GuestPages(heap, memory, Span, MaxCode),
    labels = new LabelAreas(pages.arena, pages.region),
    { arena, region } = pages,
    layout = {
      ...stateLayout(pages.mainState, pages, { base: arena + region.index, start: 0, end: 0 }),
      foreign: { base: arena + region.foreign, slots: FOREIGN_SLOTS },
    },
    table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    modules = new ModuleInstaller({
      memory,
      table,
      slots: new TableSlots(table),
      pages,
      layout: () => layout,
      labels,
      budget: new CodeBudget(undefined),
      statistics: emptyStatistics(),
      translator: new Translator((job) => runJob(job, (address) => pages.word(address))),
      options: {},
    });
  pages.map(Code, PageBytes);
  const words = new Uint8Array(8),
    view = new DataView(words.buffer);
  view.setUint32(0, ADD_2, true);
  view.setUint32(4, RETURN, true);
  pages.write(Code, words);
  const job = new TierJobs(
    () => layout,
    () => undefined,
    pages.shared,
  ).build(
    [{ start: Code, end: Code + PageBytes }],
    [Code],
    pages.snapshots(Code, Code + PageBytes),
  );
  return { modules, labels, job, first: arena + region.labels };
}

it("gives back the label block of a module compiled for code that went stale meanwhile", async () => {
  const { modules, job, first } = installer();
  expect(await modules.compile(job, () => false)).toBeUndefined();
  expect((await modules.compile(job, () => true))?.labels).toBe(first);
});

it("keeps a stale module's label block when every block was handed out again meanwhile", async () => {
  const { modules, labels, job, first } = installer();
  expect(
    await modules.compile(job, () => {
      labels.reset();
      expect(labels.allocate(1)).toBe(first);
      return false;
    }),
  ).toBeUndefined();
  expect((await modules.compile(job, () => true))?.labels).not.toBe(first);
});
