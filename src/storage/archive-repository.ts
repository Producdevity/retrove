import { DiagnosticOperation, observed } from "../diagnostics/operations";
import { ArchiveKind, type ArchiveReference } from "../domain/application";
import type { ArchiveRepository } from "../library/contracts";
import { fileWriter, type FileWriter } from "./files/file-writer";
import type { LibraryDatabase } from "./library-database";

import type { ArchiveInventory } from "./archive-maintenance";
import { ARCHIVE_DIRECTORY, OWNED_ARCHIVE, assetDirectoryName } from "./inflated-assets";
export class BrowserArchives implements ArchiveRepository, ArchiveInventory {
  constructor(
    private readonly db: LibraryDatabase,
    private readonly storage: StorageManager = navigator.storage,
    private readonly files: Pick<FileWriter, "open"> = fileWriter,
  ) {}

  private async directory(): Promise<FileSystemDirectoryHandle | undefined> {
    if (!this.storage.getDirectory) return undefined;
    return observed(DiagnosticOperation.FileStorage, async () => {
      const root = await this.storage.getDirectory();
      return root.getDirectoryHandle(ARCHIVE_DIRECTORY, { create: true });
    });
  }

  async write(
    file: File,
    progress: (bytes: number) => void,
    signal: AbortSignal,
  ): Promise<ArchiveReference> {
    const key = crypto.randomUUID();
    const directory = await this.directory();
    if (!directory) {
      signal.throwIfAborted();
      const reference = await this.db.storeArchive(file, key);
      progress(file.size);
      return reference;
    }
    try {
      const handle = await observed(DiagnosticOperation.CreateArchive, () =>
        directory.getFileHandle(key, { create: true }),
      );
      const destination = await observed(DiagnosticOperation.WritableArchive, async () => {
        const sink = await this.files.open([ARCHIVE_DIRECTORY, key], handle);
        if (!sink) throw new Error("This browser cannot write files to its storage.");
        return sink;
      });
      const stored = await observed(DiagnosticOperation.WriteArchive, () =>
        destination.write(file, { progress, signal }),
      );
      if (stored !== file.size)
        throw new Error("The IPA was not saved completely. Add the app again.");
      return { kind: ArchiveKind.FileSystem, key };
    } catch (error) {
      try {
        await directory.removeEntry(key);
      } catch (cleanupError) {
        if (!(cleanupError instanceof DOMException) || cleanupError.name !== "NotFoundError") {
          throw new AggregateError(
            [error, cleanupError],
            "The import failed and its files could not be removed. Use Remove unfinished imports in Settings.",
          );
        }
      }
      throw error;
    }
  }

  async read(reference: ArchiveReference): Promise<Blob> {
    if (reference.kind === ArchiveKind.Database) return this.db.archive(reference.key);
    const directory = await this.directory();
    if (!directory) throw new Error("File storage is unavailable in this browser.");
    return (await directory.getFileHandle(reference.key)).getFile();
  }

  async list(): Promise<ArchiveReference[]> {
    const archives: ArchiveReference[] = (await this.db.archiveKeys())
      .filter((key) => OWNED_ARCHIVE.test(key))
      .map((key) => ({ kind: ArchiveKind.Database, key }));
    const directory = await this.directory();
    if (directory)
      for await (const [key, handle] of directory.entries())
        if (handle.kind === "file" && OWNED_ARCHIVE.test(key))
          archives.push({ kind: ArchiveKind.FileSystem, key });
    return archives;
  }

  async clearFiles(): Promise<void> {
    if (!this.storage.getDirectory) return;
    const root = await this.storage.getDirectory();
    try {
      await root.removeEntry(ARCHIVE_DIRECTORY, { recursive: true });
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
  }
  async remove(reference: ArchiveReference): Promise<void> {
    if (reference.kind === ArchiveKind.Database) return this.db.removeArchive(reference.key);
    const directory = await this.directory();
    if (!directory) throw new Error("File storage is unavailable in this browser.");
    for (const [name, options] of [
      [reference.key, {}],
      [assetDirectoryName(reference.key), { recursive: true }],
    ] as const)
      try {
        await directory.removeEntry(name, options);
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
  }
}
