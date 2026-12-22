import { parsePlist } from "../../formats/plist/index";
import { writeArchiveFile } from "./archives/file-writer";
import { installDirectoryEnumerator } from "./directory-enumerator";
import { ERROR_INSTANCE_BYTES, installErrors } from "./errors";
import { installFileAttributeReader } from "./file-attribute-reader";
import { installFileAttributes } from "./file-attributes";
import { DEFAULT_PROTECTION } from "./file-protection";
import { installDataURLReaders } from "./file-url-readers";
import { archiveWriter, installDataReads, installDataWrites } from "./files/data-files";
import { installFileHandles } from "./files/file-handles";
import { installFileCoordinators } from "./files/file-coordinator-methods";
import { installFileWrappers } from "./files/file-wrapper-methods";
import { HostFiles } from "./files/host-files";
import { installMoveAndLinks } from "./files/manager-links";
import { installFileStreams } from "./files/stream-methods";
import { installDirectoryMethods } from "./files/manager-directories";
import { installItemMethods } from "./files/manager-items";
import { installManagerExtras } from "./files/manager-extras";
import { installPathMethods } from "./files/manager-paths";
import { installManagerUrls } from "./files/manager-urls";
import type { FileManagerHost, FileObjects } from "./files/types";
import { installPropertyListFiles } from "./files/property-list-files";
import { installUrlBookmarks } from "./files/url-bookmarks";
import { installUrlValues } from "./files/url-values";
import { installVolume } from "./files/volume";
import { installPropertyListSerialization } from "./property-list-serialization";
import {
  installInferredStringFiles,
  installStringFiles,
  installStringWrites,
} from "./string-files";

export type { FileManagerHost, FileObjects } from "./files/types";
const DATA_POINTER_OFFSET = 4;
const DATA_LENGTH_OFFSET = 8;

function installFileManager(files: HostFiles): void {
  const { host } = files;
  host.hostClass("NSFileManager", "NSObject");
  host.hostClass("NSError", "NSObject", ERROR_INSTANCE_BYTES);
  installErrors({
    ...host,
    send: (self, selector, args) => files.sendNumber(self, selector, args),
    dictionary: () => host.property({}),
  });
  host.method(
    "NSFileManager",
    true,
    "defaultManager",
    () => (files.manager ??= host.alloc(files.className("NSFileManager"))),
  );
}

function installAttributes(files: HostFiles): void {
  const { host } = files;
  installFileAttributes({
    ...host,
    error: files.makeError,
    setMetadata: (path, update) => host.sys.setMetadata(path, update),
  });
  installFileAttributeReader({
    ...host,
    error: files.makeError,
    stat: (path) => files.status(path),
    protection: async (path) => (await host.sys.protection(path)) ?? DEFAULT_PROTECTION,
  });
}

function installFileReaders(files: HostFiles): FileObjects["contents"] {
  const { host } = files;
  const { cpu, heap } = host;
  const writer = archiveWriter(files);
  const contents = (path: number): Promise<Uint8Array | undefined> => files.contents(path);
  const stringFiles = {
    ...host,
    contents,
    errno: () => files.errno(),
    decode: host.decodeText,
    initialize: (pointer: number, value: string) => host.makeString(value, pointer),
    error: files.makeError,
    writeFile: (path: string, bytes: Uint8Array) => writeArchiveFile(writer, path, bytes),
  };
  for (const install of [installStringFiles, installInferredStringFiles, installStringWrites])
    install(stringFiles);
  installDataURLReaders({
    ...stringFiles,
    initialize: (pointer, bytes) => {
      const block = heap.alloc(Math.max(1, bytes.length));
      try {
        cpu.write(block, bytes);
        return host.dataFrom(block, bytes.length, pointer);
      } finally {
        heap.free(block);
      }
    },
  });
  installPropertyListSerialization({
    ...host,
    error: files.makeError,
    parse: parsePlist,
    bytes: (pointer) => {
      if (!host.isKind(pointer, "NSData")) throw new Error("Expected NSData property list");
      return cpu.read(
        host.read(pointer + DATA_POINTER_OFFSET),
        host.read(pointer + DATA_LENGTH_OFFSET),
      );
    },
  });
  installPropertyListFiles({
    ...host,
    contents,
    parse: parsePlist,
    writeFile: (path, bytes) => writeArchiveFile(writer, host.text(path), bytes),
    send: (self, selector, args) => files.sendNumber(self, selector, args),
  });
  installDataReads(files);
  return contents;
}

/** NSFileManager and libc share one filesystem, including current directory and saves. */
export function fileManager(host: FileManagerHost): FileObjects {
  const files = new HostFiles(host);
  installFileManager(files);
  installAttributes(files);
  installPathMethods(files);
  installFileHandles(files);
  installFileStreams(files);
  installVolume(files);
  installUrlValues(files);
  installUrlBookmarks(files);
  installDirectoryMethods(files);
  installDirectoryEnumerator({
    ...host,
    list: (path) => files.listDirectory(path),
    classNamed: (name) => files.className(name),
  });
  const contents = installFileReaders(files);
  installItemMethods(files);
  installFileWrappers(files);
  installFileCoordinators(files);
  installMoveAndLinks(files);
  installManagerExtras(files);
  installManagerUrls(files);
  const writer = archiveWriter(files);
  installDataWrites(files, writer);
  return {
    contents,
    error: files.makeError,
    writeArchive: (path, bytes) => writeArchiveFile(writer, host.text(path), bytes),
  };
}
