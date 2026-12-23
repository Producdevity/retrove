import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DiagnosticOperation, failedOperation } from "../diagnostics/operations";
import { ArchiveKind } from "../domain/application";
import { BrowserArchives } from "./archive-repository";
import { FakeDisk, fakeWorker, streamWriter } from "./files/fake-files";
import type { FileWriter } from "./files/file-writer";
import { LibraryDatabase } from "./library-database";

const game = new File([new Uint8Array([1, 2, 3, 4])], "Game.ipa");
function repository(disk: FakeDisk, writer: FileWriter): BrowserArchives {
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal("navigator", { storage: { getDirectory: disk.root } });
  return new BrowserArchives(new LibraryDatabase(), navigator.storage, writer);
}
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ["a worker", (disk: FakeDisk) => fakeWorker(disk.root).writer],
  ["createWritable", streamWriter],
])("importing an archive through %s", (_, create) => {
  it("keeps the whole file under its own key", async () => {
    const disk = new FakeDisk();
    const archives = repository(disk, create(disk));
    const progress = vi.fn();
    const reference = await archives.write(game, progress, new AbortController().signal);
    expect(reference.kind).toBe(ArchiveKind.FileSystem);
    expect(disk.contents(`retrove-archives/${reference.key}`)).toEqual([1, 2, 3, 4]);
    expect((await archives.read(reference)).size).toBe(4);
    expect(progress).toHaveBeenLastCalledWith(4);
  });
  it("removes the partial file when the disk is full", async () => {
    const disk = new FakeDisk();
    disk.quota = 3;
    const failure: unknown = await repository(disk, create(disk))
      .write(game, vi.fn(), new AbortController().signal)
      .catch((error: unknown) => error);
    expect(failedOperation(failure, DiagnosticOperation.WriteArchive)).toBe(true);
    expect(failure).toMatchObject({ cause: { name: "QuotaExceededError" } });
    expect(disk.files.size).toBe(0);
  });
  it("removes the partial file when the import is cancelled", async () => {
    const disk = new FakeDisk();
    const failure = repository(disk, create(disk)).write(game, vi.fn(), AbortSignal.abort());
    await expect(failure).rejects.toMatchObject({ cause: { name: "AbortError" } });
    expect(disk.files.size).toBe(0);
  });
});
it("says so when the browser cannot write files", async () => {
  const disk = new FakeDisk();
  const none = Object.assign(streamWriter(), { open: async () => undefined });
  const failure: unknown = await repository(disk, none)
    .write(game, vi.fn(), new AbortController().signal)
    .catch((error: unknown) => error);
  expect(failedOperation(failure, DiagnosticOperation.WritableArchive)).toBe(true);
  expect(disk.files.size).toBe(0);
});
