import type { ErrnoAddress } from "../bsd-errno";
import type { GuestMemory } from "../../../memory/guest-memory";
import { SaveStorage } from "../../../storage/save-storage";
import type { FileMetadata } from "../../foundation/file-attributes";
import type { GuestHeap, GuestImport } from "../guest-imports";
import { FIRST_FILE_DESCRIPTOR, Open } from "./constants";
import { closeDirectory, directoryImports } from "./directory-imports";
import { descriptorImports } from "./descriptor-imports";
import { duplicateImports } from "./duplicate-imports";
import { SavesInUse } from "../../../storage/saves-in-use";
import { FileError } from "./errno";
import { FileSystem } from "./file-system";
import { setMetadata, storedProtection } from "./namespace";
import { funopenImports } from "./funopen";
import { copyfileImports } from "./copyfile-imports";
import { directoryExtraImports } from "./directory-extras";
import { walkImports } from "./directory-walk";
import { globImports } from "./glob-imports";
import { lockImports } from "./lock-imports";
import { attributeImports, pathExtraImports } from "./path-extras-imports";
import { pipeImports } from "./pipe";
import { positionalImports } from "./positional-imports";
import { temporaryImports } from "./temporary-imports";
import { wideStreamImports } from "./wide-streams";
import { volumeImports } from "./volume-imports";
import { lineImports } from "./stream-lines";
import { streamMiscImports } from "./stream-misc-imports";
import { streamPositionImports } from "./stream-position";
import type { CallGuest } from "../system/types";
import { streamIoImports } from "./stream-io-imports";
import { streamLifecycleImports } from "./stream-imports";
import { installStandardStreams, writeBytes } from "./streams";
import { closeDescriptor } from "./transfer";
import {
  identifyFile,
  readFile,
  replaceFile,
  replaceFiles,
  type FileIdentity,
  type FileReplacement,
} from "./whole-files";
import type { BundleArchive, DescriptorDevice, DiagnosticSink, OpenFile } from "./types";

export type { BundleArchive, DescriptorDevice, DiagnosticSink, OpenFile } from "./types";

export interface DescriptorTable {
  get(fd: number): OpenFile | undefined;
  close(fd: number): Promise<number>;
  exists(fd: number): boolean;
  install(device: DescriptorDevice): number;
}
export interface FileServices {
  setMetadata(path: string, update: FileMetadata): Promise<number>;
  /** The data protection class recorded for a saved file, if one was. */
  protection(path: string): Promise<string | undefined>;
  writeBytes(fd: number, bytes: Uint8Array): Promise<number>;
  /** A whole file as one commit left it, or an errno. */
  readFile(path: string): Promise<Uint8Array | number>;
  /** Replaces a whole file, or none of it; returns an errno, 0 on success. */
  replaceFile(path: string, bytes: Uint8Array): Promise<number>;
  /** The errno `replaceFile` would return, 0 when the file can be written or created. */
  /** Which file a path leads to, or an errno; `create` makes an empty one where there is none. */
  identifyFile(path: string, create: boolean): Promise<FileIdentity | number>;
  /** Replaces files as one change; returns their versions, undefined for one that is gone, or an errno. */
  replaceFiles(files: readonly FileReplacement[]): Promise<(string | undefined)[] | number>;
  descriptors: DescriptorTable;
  /** Opens the saves before the guest needs them; fails while another tab keeps them. */
  openFiles(): Promise<void>;
  closeFiles(): Promise<void>;
}
export type FileImports = Record<string, GuestImport> & FileServices;

function hasServices(value: Record<string, GuestImport>): value is FileImports {
  return "closeFiles" in value;
}

function defaultStorage(ipa: BundleArchive): SaveStorage {
  const identifier = ipa.info?.CFBundleIdentifier;
  return new SaveStorage(
    typeof identifier === "string" && identifier ? identifier : ipa.bundlePath,
  );
}

function errnoOf(error: unknown): number {
  if (error instanceof FileError) return error.errno;
  throw error;
}

function services(fs: FileSystem): FileServices {
  return {
    async setMetadata(path, update) {
      const pointer = fs.heap.string(path);
      try {
        await setMetadata(fs, pointer, update);
        return 0;
      } catch (error) {
        return errnoOf(error);
      } finally {
        fs.heap.free(pointer);
      }
    },
    async protection(path) {
      const pointer = fs.heap.string(path);
      try {
        const { home } = fs.locate(pointer);
        return home ? await storedProtection(fs, home) : undefined;
      } finally {
        fs.heap.free(pointer);
      }
    },
    writeBytes: (fd, bytes) => writeBytes(fs, fd, bytes),
    readFile: (path) => readFile(fs, path).catch(errnoOf),
    replaceFile: (path, bytes) => replaceFile(fs, path, bytes).then(() => 0, errnoOf),
    identifyFile: (path, create) => identifyFile(fs, path, create).catch(errnoOf),
    replaceFiles: (files) => replaceFiles(fs, files).catch(errnoOf),
    descriptors: {
      get: (fd) => fs.fds.get(fd),
      close: (fd) => closeDescriptor(fs, fd),
      exists: (fd) => fs.fds.has(fd) || (fd < FIRST_FILE_DESCRIPTOR && !fs.closedStandard.has(fd)),
      install: (device) => {
        const fd = fs.allocateDescriptor();
        fs.fds.set(fd, { device, mode: Open.ReadWrite, offset: 0, append: false });
        return fd;
      },
    },
    async openFiles() {
      try {
        await fs.storage.database();
      } catch (error) {
        // Any other failure stays an input/output error of the calls that meet it.
        if (error instanceof SavesInUse) throw error;
      }
    },
    async closeFiles() {
      try {
        for (const fd of [...fs.fds.keys()]) if (fs.fds.has(fd)) await closeDescriptor(fs, fd);
        for (const handle of fs.directoryStreams.keys()) closeDirectory(fs, handle);
      } finally {
        await fs.storage.close();
      }
    },
  };
}

/** libc file and stdio imports over the bundle, the save storage and the guest descriptor table. */
export function fileImports(
  cpu: GuestMemory,
  ipa: BundleArchive,
  heap: GuestHeap,
  errno: ErrnoAddress,
  log: (message: string) => void,
  storage: SaveStorage = defaultStorage(ipa),
  diagnostic?: DiagnosticSink,
  missingAsset?: (path: string) => void,
  data?: Map<string, number>,
  callGuest?: CallGuest,
): FileImports {
  const fs = new FileSystem(cpu, ipa, heap, errno, log, storage, diagnostic, missingAsset);
  if (data) installStandardStreams(fs, data);
  const funcs: Record<string, GuestImport> = {
    ...descriptorImports(fs),
    ...duplicateImports(fs),
    ...pipeImports(fs),
    ...directoryImports(fs),
    ...streamLifecycleImports(fs),
    ...streamIoImports(fs),
    ...wideStreamImports(fs),
    ...streamPositionImports(fs),
    ...lineImports(fs),
    ...streamMiscImports(fs),
    ...positionalImports(fs),
    ...pathExtraImports(fs),
    ...attributeImports(fs),
    ...temporaryImports(fs),
    ...volumeImports(fs),
    ...lockImports(fs),
    ...copyfileImports(fs),
    ...directoryExtraImports(fs, callGuest),
    ...globImports(fs, callGuest),
    ...(callGuest ? walkImports(fs, callGuest) : {}),
    ...(callGuest ? funopenImports(fs, callGuest) : {}),
  };
  for (const [name, value] of Object.entries(services(fs)))
    Object.defineProperty(funcs, name, { value });
  if (!hasServices(funcs)) throw new Error("File services were not installed.");
  return funcs;
}
