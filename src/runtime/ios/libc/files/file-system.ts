import { UnmappedAccess } from "../../../memory/unmapped-access";
import type { ErrnoAddress } from "../bsd-errno";
import { Gauge, gauges } from "../../../diagnostics/gauges";
import { readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import { BundleBlocks } from "../../../storage/bundle-blocks";
import type { SaveStorage } from "../../../storage/save-storage";
import type { SaveStores } from "../../../storage/stores";
import type { HostResult } from "../../objc/host";
import type { GuestHeap, GuestImport } from "../guest-imports";
import { buildBundleIndex, type BundleDirectories } from "./bundle-index";
import {
  FIRST_FILE_DESCRIPTOR,
  LOOKUP_PATH_LIMIT,
  LOOKUP_SAMPLE_LIMIT,
  SAVE_ROOTS,
} from "./constants";
import { Errno, FileError, raise } from "./errno";
import { SavesInUse } from "../../../storage/saves-in-use";
import { recover, type Eventually } from "./eventually";
import { parentPath, resolvePath } from "./paths";
import type {
  BundleArchive,
  DiagnosticSink,
  DirectoryStream,
  FileLock,
  GuestStream,
  LargeAsset,
  Located,
  OpenFile,
} from "./types";

export type FileHandler = GuestImport;

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const { message } = error;
    if (typeof message === "string" && message) return message;
  }
  return String(error);
}

function isQuotaError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "QuotaExceededError"
  );
}

/** The descriptor tables, working directory and save storage shared by every libc file call. */
export class FileSystem {
  readonly fds = new Map<number, OpenFile>();
  readonly streams = new Map<number, GuestStream>();
  readonly directoryStreams = new Map<number, DirectoryStream>();
  readonly largeAssets = new Map<string, LargeAsset>();
  readonly closedStandard = new Set<number>();
  readonly locks = new Map<OpenFile, FileLock>();
  readonly blocks = new BundleBlocks((delta) => gauges.add(Gauge.FileCacheBytes, delta));
  readonly bundleDirectory: string;
  currentDirectory: string;
  /** The `stdin` FILE, once the standard streams exist. */
  stdin = 0;
  #nextDescriptor = FIRST_FILE_DESCRIPTOR;
  temporaryName = 0;
  #bundleDirectories: BundleDirectories | undefined;
  readonly #seenLookups = new Set<string>();

  constructor(
    readonly cpu: GuestMemory,
    readonly ipa: BundleArchive,
    readonly heap: GuestHeap,
    readonly errno: ErrnoAddress,
    readonly log: (message: string) => void,
    readonly storage: SaveStorage,
    readonly diagnostic: DiagnosticSink | undefined,
    readonly missingAsset: ((path: string) => void) | undefined,
  ) {
    this.bundleDirectory = `/${ipa.bundlePath}`;
    this.currentDirectory = this.bundleDirectory;
  }

  setErrno(code: number): void {
    write32(this.cpu, this.errno(), code);
  }

  fail(code: number, result: number | bigint = -1): number | bigint {
    this.setErrno(code);
    return result;
  }

  async run<Result>(
    mode: IDBTransactionMode,
    action: (stores: SaveStores) => Promise<Result>,
    durability?: IDBTransactionDurability,
  ): Promise<Result> {
    return recover(() => this.storage.run(mode, action, durability), this.#storageFailed);
  }

  /** Reads a saved file at an offset into guest memory and returns the count. */
  readSaved(inode: number, offset: number, pointer: number, count: number): Eventually<number> {
    return recover(
      () =>
        this.storage.read(inode, offset, count, (done, bytes) => {
          this.cpu.write(pointer + done, bytes);
        }),
      this.#storageFailed,
    );
  }
  readonly #storageFailed = (error: unknown): never => {
    if (
      error instanceof FileError ||
      error instanceof SavesInUse ||
      error instanceof UnmappedAccess
    )
      throw error;
    if (isQuotaError(error)) raise(Errno.NoSpace);
    this.log(`Save storage error: ${errorMessage(error)}`);
    return raise(Errno.Io);
  };

  private recordLookup(operation: string, address: number, code: number): void {
    if (this.#seenLookups.size >= LOOKUP_SAMPLE_LIMIT) return;
    let path: string;
    try {
      path = readString(this.cpu, address).slice(0, LOOKUP_PATH_LIMIT);
    } catch {
      path = "<unreadable path>";
    }
    const key = `${operation}:${code}:${path}`;
    if (this.#seenLookups.has(key)) return;
    this.#seenLookups.add(key);
    this.diagnostic?.("debug", "files", "Guest file lookup failed", {
      operation,
      path,
      errno: code,
    });
    if (this.#seenLookups.size === LOOKUP_SAMPLE_LIMIT)
      this.diagnostic?.(
        "info",
        "files",
        `Reached the ${LOOKUP_SAMPLE_LIMIT} distinct lookup failure sample limit`,
      );
  }

  /** `checked` for a call of the kernel, which answers EFAULT to a bad pointer. */
  systemCall(fn: FileHandler): GuestImport {
    const badPointer = (error: unknown): never => {
      throw error instanceof UnmappedAccess ? new FileError(Errno.Fault) : error;
    };
    return this.checked((a) => recover(() => fn(a), badPointer));
  }
  /** Runs a guest call, turning file errors into errno and the fallback result. */
  checked(fn: FileHandler, fallback: number | bigint = -1, operation?: string): GuestImport {
    return (a) =>
      recover<HostResult>(
        () => fn(a),
        (error) => {
          if (!(error instanceof FileError)) throw error;
          if (this.diagnostic && operation) this.recordLookup(operation, a(0), error.errno);
          return this.fail(error.errno, fallback);
        },
      );
  }

  resolve(path: string): Located {
    return resolvePath(path, this.ipa, this.currentDirectory, this.bundleDirectory);
  }

  locate(address: number): Located {
    return this.resolve(readString(this.cpu, address));
  }

  writable(address: number): string {
    const located = this.locate(address);
    if (located.home === undefined) raise(Errno.ReadOnly);
    if (!located.home || SAVE_ROOTS.has(located.home)) raise(Errno.Perm);
    return located.home;
  }

  async requireParent(paths: SaveStores["paths"], path: string): Promise<void> {
    const item = await paths.get(parentPath(path));
    if (!item) raise(Errno.NoEntry);
    if (!item.dir) raise(Errno.NotDirectory);
  }

  bundleIndex(): BundleDirectories {
    this.#bundleDirectories ??= buildBundleIndex(this.ipa);
    return this.#bundleDirectories;
  }

  bundleIsDir(path: string): boolean {
    return this.bundleIndex().has(path);
  }

  missingBundlePath(path: string): never {
    this.missingAsset?.(path);
    return raise(Errno.NoEntry);
  }

  fdFor(fd: number): OpenFile {
    return this.fds.get(fd) ?? raise(Errno.BadDescriptor);
  }

  streamFor(pointer: number): GuestStream {
    return this.streams.get(pointer) ?? raise(Errno.BadDescriptor);
  }

  /** Numbers rise rather than reuse closed ones; dup2 can claim any number ahead of the counter. */
  allocateDescriptor(): number {
    while (this.fds.has(this.#nextDescriptor)) this.#nextDescriptor++;
    return this.#nextDescriptor++;
  }

  isStandard(fd: number): boolean {
    return fd < FIRST_FILE_DESCRIPTOR && !this.fds.has(fd) && !this.closedStandard.has(fd);
  }
}
